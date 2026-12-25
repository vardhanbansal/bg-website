import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { get, run, tx, newId, now, HttpError } from './db.js';
import { sendCode, production } from './mailer.js';

const scryptAsync = promisify(scrypt);
const sha = s => createHash('sha256').update(s).digest('hex');
const DAY = 86400;
const LIFE = { bg_sid: 60 * DAY, bg_admin: DAY / 2 };

export const normEmail = v => {
  const e = String(v ?? '').trim().toLowerCase();
  if (e.length > 200 || !/^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(e)) throw new HttpError(400, 'Enter a valid email address.');
  return e;
};

/* ---- passwords ---- */
export async function hashPassword(pw) {
  if (typeof pw !== 'string' || pw.length < 10 || pw.length > 200) throw new HttpError(400, 'Use a password of at least 10 characters.');
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await scryptAsync(pw, salt, 64)).toString('hex')}`;
}
const DUMMY = `${'00'.repeat(16)}:${'00'.repeat(64)}`;
export async function checkPassword(pw, stored) {
  const [salt, hash] = (stored || DUMMY).split(':').map(h => Buffer.from(h, 'hex'));
  return timingSafeEqual(await scryptAsync(String(pw ?? '').slice(0, 200), salt, 64), hash) && Boolean(stored);
}

/* ---- rate limiting (in the database, because the site may run as several copies) ---- */
export async function limit(key, max, seconds) {
  const { hits } = await get(`INSERT INTO rate_limits (key, hits, until) VALUES (?, 1, unixepoch() + ?) ON CONFLICT(key) DO UPDATE SET
    hits = CASE WHEN until < unixepoch() THEN 1 ELSE hits + 1 END, until = CASE WHEN until < unixepoch() THEN excluded.until ELSE until END RETURNING hits`, key, seconds);
  if (hits > max) throw new HttpError(429, 'Too many tries. Please wait a few minutes and try again.');
}

/* ---- sessions ---- */
const readCookie = (req, name) =>
  (req.headers.cookie || '').split(';').map(c => c.trim()).find(c => c.startsWith(name + '='))?.slice(name.length + 1);

const cookieOpts = name => ({ httpOnly: true, sameSite: name === 'bg_admin' ? 'strict' : 'lax', secure: production, path: '/' });

export async function startSession(req, res, name, column, id) {
  await endSession(req, res, name);
  const token = randomBytes(32).toString('hex');
  await run(`INSERT INTO sessions (token_hash, ${column}, expires) VALUES (?, ?, ?)`, sha(token), id, now() + LIFE[name]);
  res.cookie(name, token, { ...cookieOpts(name), maxAge: LIFE[name] * 1000 });
}
export async function endSession(req, res, name) {
  const t = readCookie(req, name);
  if (t) await run('DELETE FROM sessions WHERE token_hash = ?', sha(t));
  res.clearCookie(name, cookieOpts(name));
}

export async function loadCustomer(req, _res, next) {
  const t = readCookie(req, 'bg_sid');
  req.customer = t ? await get(`SELECT c.* FROM sessions s JOIN customers c ON c.id = s.customer_id
    WHERE s.token_hash = ? AND s.expires > unixepoch()`, sha(t)) : undefined;
  req.user = req.customer?.verified ? req.customer : undefined;
  next();
}
export async function loadAdmin(req) {
  const t = readCookie(req, 'bg_admin');
  return t && await get(`SELECT a.id, a.name, a.email, a.phone, a.role FROM sessions s JOIN admins a ON a.id = s.admin_id
    WHERE s.token_hash = ? AND s.expires > unixepoch() AND a.active = 1`, sha(t));
}

// Guests get a customer row the first time they save something.
export async function ensureCustomer(req, res) {
  if (req.customer) return req.customer;
  await limit('guest:' + req.ip, 30, 3600);
  const id = newId('c_');
  await run('INSERT INTO customers (id) VALUES (?)', id);
  await startSession(req, res, 'bg_sid', 'customer_id', id);
  return req.customer = await get('SELECT * FROM customers WHERE id = ?', id);
}

/* ---- one-time codes ---- */
export async function requestCode(email, ip) {
  await limit('otp-ip:' + ip, 15, 3600);
  const last = await get('SELECT created FROM otp_codes WHERE email = ? ORDER BY created DESC LIMIT 1', email);
  if (last && now() - last.created < 45) throw new HttpError(429, 'A code was just sent. Please wait a moment before asking again.');
  await limit('otp-mail:' + email, 6, 3600);
  await run('DELETE FROM otp_codes WHERE created < unixepoch() - 86400');
  await run('UPDATE otp_codes SET used = 1 WHERE email = ?', email);
  const code = String(randomInt(1000000)).padStart(6, '0');
  const id = newId('o_');
  await run('INSERT INTO otp_codes (id, email, code_hash, expires) VALUES (?, ?, ?, ?)', id, email, sha(id + code), now() + 600);
  try {
    await sendCode(email, code);
  } catch (e) {
    console.error('Could not send code:', e.message);
    await run('DELETE FROM otp_codes WHERE id = ?', id);
    throw new HttpError(503, 'We could not send the code just now. Please try again later or call the shop.');
  }
}

export async function verifyCode(req, res, email, code) {
  await limit('otp-try:' + req.ip, 40, 3600);
  const row = await get('SELECT * FROM otp_codes WHERE email = ? AND used = 0 AND expires > unixepoch() ORDER BY created DESC LIMIT 1', email);
  if (!row || row.attempts >= 5) throw new HttpError(400, 'This code has expired. Ask for a new one.');
  if (sha(row.id + String(code ?? '').trim()) !== row.code_hash) {
    await run('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?', row.id);
    throw new HttpError(400, 'That code is not right. Check it and try again.');
  }
  const guest = req.customer && !req.customer.verified ? req.customer : null;
  const id = await tx(async () => {
    await run('UPDATE otp_codes SET used = 1 WHERE id = ?', row.id);
    const known = await get('SELECT id FROM customers WHERE email = ?', email);
    if (!known) {
      if (guest) {
        await run('UPDATE customers SET email = ?, verified = 1 WHERE id = ?', email, guest.id);
        return guest.id;
      }
      const fresh = newId('c_');
      await run('INSERT INTO customers (id, email, verified) VALUES (?, ?, 1)', fresh, email);
      return fresh;
    }
    if (guest) { // carry the guest's wishlist and support chats into the account
      await run('INSERT OR IGNORE INTO wishlist_items (customer_id, product_id, created) SELECT ?, product_id, created FROM wishlist_items WHERE customer_id = ?', known.id, guest.id);
      await run('UPDATE support_tickets SET customer_id = ? WHERE customer_id = ?', known.id, guest.id);
      await run('DELETE FROM customers WHERE id = ?', guest.id);
    }
    return known.id;
  });
  await startSession(req, res, 'bg_sid', 'customer_id', id);
  return await get('SELECT * FROM customers WHERE id = ?', id);
}
