import express from 'express';
import path from 'node:path';
import { HttpError, get, init } from './db.js';
import { store, messagePage } from './store.js';
import { admin } from './admin.js';
import { production } from './mailer.js';

const root = process.cwd();
export const app = express();
app.disable('x-powered-by');
if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY) || 1);

// Hosts behind Cloudflare put the visitor's real address in a header of their own.
const ipHeader = process.env.CLIENT_IP_HEADER;
if (ipHeader) app.use((req, _res, next) => {
  const ip = req.get(ipHeader);
  if (ip) Object.defineProperty(req, 'ip', { value: ip });
  next();
});
app.get('/healthz', async (_req, res) => { await get('SELECT 1'); res.send('ok'); });

app.use((_req, res, next) => {
  res.set({
    'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' blob: data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'DENY',
  });
  if (production) res.set('Strict-Transport-Security', 'max-age=31536000');
  next();
});

// Used on your own computer. Online, Netlify serves these files itself.
app.use('/images', express.static(path.join(root, 'images'), { maxAge: '7d' }));
app.use(express.static(path.join(root, 'public'), { index: false, redirect: false }));
app.get('/googlefc4ca630c34176a2.html', (_req, res) => res.sendFile(path.join(root, 'googlefc4ca630c34176a2.html')));

app.get('/admin', (_req, res) => res.set('Cache-Control', 'no-cache').sendFile(path.join(root, 'public/admin/index.html')));

app.use(async (_req, _res, next) => { await init(); next(); }); // makes sure the tables exist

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

app.use(async (err, req, res, _next) => {
  const known = err instanceof HttpError || (err.expose && err.status < 500);
  if (!known) console.error(err);
  const status = known ? err.status : 500;
  const text = known ? err.message : 'Something went wrong on our side. Please try again.';
  res.status(status);
  if (/^\/(admin\/)?api\//.test(req.path) || req.method !== 'GET') return res.json({ error: text });
  try { await messagePage(req, res, status === 404 ? 'Page not found' : 'Sorry', text); } catch { res.type('text').send(text); }
});
