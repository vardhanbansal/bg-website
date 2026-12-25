import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
if (fs.existsSync(path.join(root, '.env'))) process.loadEnvFile(path.join(root, '.env'));

// Loaded after .env so every module sees the settings.
const { default: express } = await import('express');
const { UPLOAD_DIR, HttpError, run, get, backup } = await import('./src/db.js');
const { store, messagePage } = await import('./src/store.js');
const { admin, printSetupCode } = await import('./src/admin.js');
const { mailReady, production } = await import('./src/mailer.js');

const app = express();
app.disable('x-powered-by');
if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY) || 1);

// Hosts behind Cloudflare put the visitor's real address in a header of their own.
const ipHeader = process.env.CLIENT_IP_HEADER;
if (ipHeader) app.use((req, _res, next) => {
  const ip = req.get(ipHeader);
  if (ip) Object.defineProperty(req, 'ip', { value: ip });
  next();
});
app.get('/healthz', (_req, res) => { get('SELECT 1'); res.send('ok'); });

app.use((_req, res, next) => {
  res.set({
    'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' blob: data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'DENY',
  });
  if (production) res.set('Strict-Transport-Security', 'max-age=31536000');
  next();
});

app.use('/images', express.static(path.join(root, 'images'), { maxAge: '7d' }));
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '30d', index: false }));
app.use(express.static(path.join(root, 'public'), { index: false, redirect: false }));
app.get('/googlefc4ca630c34176a2.html', (_req, res) => res.sendFile(path.join(root, 'googlefc4ca630c34176a2.html')));

// Browsers cannot send this header from another website, which blocks cross-site requests.
app.use((req, _res, next) => {
  if (!['GET', 'HEAD'].includes(req.method) && req.get('X-Shop') !== '1') throw new HttpError(403, 'Request blocked.');
  next();
});
app.use(express.json({ limit: '100kb' }));
app.use((req, _res, next) => { req.body ??= {}; next(); });
app.use('/admin', admin);
app.use(store);
app.use(() => { throw new HttpError(404, 'We could not find that page.'); });

app.use((err, req, res, _next) => {
  const known = err instanceof HttpError || (err.expose && err.status < 500);
  if (!known) console.error(err);
  const status = known ? err.status : 500;
  const text = known ? err.message : 'Something went wrong on our side. Please try again.';
  res.status(status);
  if (/^\/(admin\/)?api\//.test(req.path) || req.method !== 'GET') return res.json({ error: text });
  try { messagePage(req, res, status === 404 ? 'Page not found' : 'Sorry', text); } catch { res.type('text').send(text); }
});

const tryBackup = () => { try { backup(); } catch (e) { console.error('Backup failed:', e.message); } };
tryBackup();
setInterval(() => {
  tryBackup();
  run('DELETE FROM sessions WHERE expires < unixepoch()');
  // Guests whose session ended and who left nothing behind
  run(`DELETE FROM customers WHERE verified = 0 AND created < unixepoch() - 5184000 AND id NOT IN (SELECT customer_id FROM support_tickets)
    AND id NOT IN (SELECT customer_id FROM sessions WHERE customer_id IS NOT NULL)`);
}, 3600_000).unref();

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => {
  console.log(`Website:      http://localhost:${port}\nAdmin portal: http://localhost:${port}/admin`);
  if (!mailReady) console.log(production ? 'WARNING: email is not set up, so customers cannot log in.' : 'Test mode: verification codes are printed here until email is set up in .env.');
  printSetupCode();
});
