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

/* ---- rate limiting (in memory) ---- */
const hits = new Map();
export function limit(key, max, seconds) {
  const t = now();
  if (hits.size > 10000) for (const [k, v] of hits) if (v.until < t) hits.delete(k);
  let h = hits.get(key);
  if (!h || h.until < t) hits.set(key, h = { n: 0, until: t + seconds });
  if (++h.n > max) throw new HttpError(429, 'Too many tries. Please wait a few minutes and try again.');
}

/* ---- sessions ---- */
const readCookie = (req, name) =>
  (req.headers.cookie || '').split(';').map(c => c.trim()).find(c => c.startsWith(name + '='))?.slice(name.length + 1);

const cookieOpts = name => ({ httpOnly: true, sameSite: name === 'bg_admin' ? 'strict' : 'lax', secure: production, path: '/' });

export function startSession(req, res, name, column, id) {
  endSession(req, res, name);
  const token = randomBytes(32).toString('hex');
  run(`INSERT INTO sessions (token_hash, ${column}, expires) VALUES (?, ?, ?)`, sha(token), id, now() + LIFE[name]);
  res.cookie(name, token, { ...cookieOpts(name), maxAge: LIFE[name] * 1000 });
}
export function endSession(req, res, name) {
  const t = readCookie(req, name);
  if (t) run('DELETE FROM sessions WHERE token_hash = ?', sha(t));
  res.clearCookie(name, cookieOpts(name));
}

export function loadCustomer(req, _res, next) {
  const t = readCookie(req, 'bg_sid');
  req.customer = t ? get(`SELECT c.* FROM sessions s JOIN customers c ON c.id = s.customer_id
    WHERE s.token_hash = ? AND s.expires > unixepoch()`, sha(t)) : undefined;
  req.user = req.customer?.verified ? req.customer : undefined;
  next();
}
export function loadAdmin(req) {
  const t = readCookie(req, 'bg_admin');
  return t && get(`SELECT a.id, a.name, a.email, a.phone, a.role FROM sessions s JOIN admins a ON a.id = s.admin_id
    WHERE s.token_hash = ? AND s.expires > unixepoch() AND a.active = 1`, sha(t));
}

// Guests get a customer row the first time they save something.
export function ensureCustomer(req, res) {
  if (req.customer) return req.customer;
  limit('guest:' + req.ip, 30, 3600);
  const id = newId('c_');
  run('INSERT INTO customers (id) VALUES (?)', id);
  startSession(req, res, 'bg_sid', 'customer_id', id);
  return req.customer = get('SELECT * FROM customers WHERE id = ?', id);
}

/* ---- one-time codes ---- */
export async function requestCode(email, ip) {
  limit('otp-ip:' + ip, 15, 3600);
  const last = get('SELECT created FROM otp_codes WHERE email = ? ORDER BY created DESC LIMIT 1', email);
  if (last && now() - last.created < 45) throw new HttpError(429, 'A code was just sent. Please wait a moment before asking again.');
  limit('otp-mail:' + email, 6, 3600);
  run('DELETE FROM otp_codes WHERE created < unixepoch() - 86400');
  run('UPDATE otp_codes SET used = 1 WHERE email = ?', email);
  const code = String(randomInt(1000000)).padStart(6, '0');
  const id = newId('o_');
  run('INSERT INTO otp_codes (id, email, code_hash, expires) VALUES (?, ?, ?, ?)', id, email, sha(id + code), now() + 600);
  try {
    await sendCode(email, code);
  } catch (e) {
    console.error('Could not send code:', e.message);
    run('DELETE FROM otp_codes WHERE id = ?', id);
    throw new HttpError(503, 'We could not send the code just now. Please try again later or call the shop.');
  }
}

export function verifyCode(req, res, email, code) {
  limit('otp-try:' + req.ip, 40, 3600);
  const row = get('SELECT * FROM otp_codes WHERE email = ? AND used = 0 AND expires > unixepoch() ORDER BY created DESC LIMIT 1', email);
  if (!row || row.attempts >= 5) throw new HttpError(400, 'This code has expired. Ask for a new one.');
  if (sha(row.id + String(code ?? '').trim()) !== row.code_hash) {
    run('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?', row.id);
    throw new HttpError(400, 'That code is not right. Check it and try again.');
  }
  const guest = req.customer && !req.customer.verified ? req.customer : null;
  const id = tx(() => {
    run('UPDATE otp_codes SET used = 1 WHERE id = ?', row.id);
    const known = get('SELECT id FROM customers WHERE email = ?', email);
    if (!known) {
      if (guest) {
        run('UPDATE customers SET email = ?, verified = 1 WHERE id = ?', email, guest.id);
        return guest.id;
      }
      const fresh = newId('c_');
      run('INSERT INTO customers (id, email, verified) VALUES (?, ?, 1)', fresh, email);
      return fresh;
    }
    if (guest) { // carry the guest's wishlist and support chats into the account
      run('INSERT OR IGNORE INTO wishlist_items (customer_id, product_id, created) SELECT ?, product_id, created FROM wishlist_items WHERE customer_id = ?', known.id, guest.id);
      run('UPDATE support_tickets SET customer_id = ? WHERE customer_id = ?', known.id, guest.id);
      run('DELETE FROM customers WHERE id = ?', guest.id);
    }
    return known.id;
  });
  startSession(req, res, 'bg_sid', 'customer_id', id);
  return get('SELECT * FROM customers WHERE id = ?', id);
}
