// Runs the whole shop on Netlify. Netlify serves the files built by scripts/build.mjs itself: see excludedPath below.
import '../settings.mjs';
import serverless from 'serverless-http';
import { app } from '../../src/app.js';

const handle = serverless(app, { binary: ['image/*'] });

// Netlify speaks Request and Response; serverless-http speaks Lambda events. This converts between them.
export default async (req, context) => {
  const url = new URL(req.url), query = {};
  for (const [k, v] of url.searchParams) (query[k] ??= []).push(v);
  const out = await handle({
    httpMethod: req.method, path: url.pathname, multiValueQueryStringParameters: query,
    headers: { ...Object.fromEntries(req.headers), 'x-nf-client-connection-ip': context.ip },
    body: Buffer.from(await req.arrayBuffer()).toString('base64'), isBase64Encoded: true,
  }, {});
  const headers = new Headers(out.headers);
  for (const [k, list] of Object.entries(out.multiValueHeaders ?? {})) { headers.delete(k); for (const v of list) headers.append(k, v); }
  const empty = req.method === 'HEAD' || [204, 304].includes(out.statusCode);
  return new Response(empty ? null : Buffer.from(out.body ?? '', out.isBase64Encoded ? 'base64' : 'utf8'), { status: out.statusCode, headers });
};
export const config = {
  path: '/*',
  excludedPath: ['/images/*', '/css/*', '/js/*', '/admin', '/admin/', '/admin/admin.css', '/admin/admin.js', '/googlefc4ca630c34176a2.html'],
};
