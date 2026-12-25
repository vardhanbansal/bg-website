// Public website: pages and customer API.
import { Router } from 'express';
import { all, get, run, tx, newId, setting, HttpError } from './db.js';
import * as auth from './auth.js';
import * as shop from './shop.js';
import * as V from './views.js';

export const store = Router();
store.use(auth.loadCustomer);

/* ---- input helpers ---- */
export const text = (v, label, max = 120) => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s) throw new HttpError(400, `${label} is required.`);
  if (s.length > max) throw new HttpError(400, `${label} is too long.`);
  return s;
};
const phone = v => {
  const m = /^(?:\+?91|0)?([6-9]\d{9})$/.exec(String(v ?? '').replace(/[\s-]/g, ''));
  if (!m) throw new HttpError(400, 'Enter a 10-digit Indian mobile number.');
  return m[1];
};
const needUser = req => { if (!req.user) throw new HttpError(401, 'Please log in first.'); return req.user; };
const needSection = id => { if (!shop.sections()[id]) throw new HttpError(404, 'This page is not available.'); };

const withTypes = cats => { const types = shop.menuTypes(); return cats.map(c => ({ ...c, types: types.filter(t => t.category_id === c.id) })); };
const context = (req, active) => ({
  active, cats: withTypes(shop.visibleCategories()), show: shop.sections(), user: req.user,
  bag: shop.cartCount(req.user?.id), announcement: setting('announcement'),
  wished: new Set(req.customer ? all('SELECT product_id FROM wishlist_items WHERE customer_id = ?', req.customer.id).map(w => w.product_id) : []),
});
const page = (req, res, ctx, opts) => {
  res.set('Cache-Control', 'no-store');
  res.send(V.layout(ctx, { path: req.path, ...opts, noindex: opts.noindex || shop.notOpenYet() }));
};
export const messagePage = (req, res, title, body) => page(req, res, context(req), { title: `${title} | Bansal Garments`, noindex: true, body: V.message(title, body) });
const toLogin = (req, res) => res.redirect('/login?next=' + encodeURIComponent(req.path));

/* ---- pages ---- */
store.get('/', (req, res) => {
  const ctx = context(req);
  page(req, res, ctx, {
    title: "Bansal Garments | Clothing shop in Farrukhnagar, Gurugram",
    description: "Men's, girls' and kids' wear from Bansal Garments in Main Bazaar, Farrukhnagar, Gurugram. Shop shirts, jeans, tops and jackets online or call 94162 15060.",
    body: V.home(ctx, { fresh: shop.listProducts({ max: 8 }) }),
    jsonld: {
      '@context': 'https://schema.org', '@type': 'ClothingStore', name: 'Bansal Garments',
      image: V.SITE + '/images/logo.png', url: V.SITE + '/', telephone: '+91-94162-15060',
      address: { '@type': 'PostalAddress', streetAddress: 'Main Bazaar', addressLocality: 'Farrukhnagar', addressRegion: 'Haryana', postalCode: '122506', addressCountry: 'IN' },
      openingHours: 'Mo-Su 09:00-20:00', areaServed: ['Farrukhnagar', 'Gurugram'], sameAs: ['https://www.instagram.com/bg_bansal_garments_'],
    },
  });
});
store.get(['/c/:id', '/c/:id/:type'], (req, res) => {
  const ctx = context(req, req.params.id);
  const cat = ctx.cats.find(c => c.id === req.params.id);
  if (!cat) throw new HttpError(404, 'This category is not available.');
  const type = req.params.type ? cat.types.find(t => t.id === req.params.type) : null;
  if (req.params.type && !type) throw new HttpError(404, 'There is nothing of this type right now.');
  const sort = String(req.query.sort || 'new'), name = type ? `${cat.name}: ${type.name}` : cat.name;
  page(req, res, ctx, {
    title: `${name} | Bansal Garments, Farrukhnagar`, description: `Shop ${name.toLowerCase()} at Bansal Garments, Main Bazaar, Farrukhnagar, Gurugram.`,
    body: V.listing(ctx, { cat, type, list: shop.listProducts({ category: cat.id, type: type?.id, sort }), sort }),
  });
});
store.get('/p/:id', (req, res) => {
  const p = shop.getProduct(req.params.id);
  if (!p) throw new HttpError(404, 'This item is no longer available.');
  const ctx = context(req, p.category_id);
  page(req, res, ctx, {
    title: `${p.name} | Bansal Garments`, description: `${p.description} Available at Bansal Garments, Farrukhnagar.`.trim(),
    body: V.product(ctx, p, shop.listProducts({ category: p.category_id, max: 5 }).filter(x => x.id !== p.id).slice(0, 4)),
    jsonld: {
      '@context': 'https://schema.org', '@type': 'Product', name: p.name, description: p.description, image: p.images.map(i => V.SITE + i.path),
      offers: { '@type': 'Offer', priceCurrency: 'INR', price: (shop.salePrice(p) / 100).toFixed(2), availability: `https://schema.org/${p.stock > 0 ? 'InStock' : 'OutOfStock'}` },
    },
  });
});
store.get('/search', (req, res) => {
  const ctx = context(req);
  const q = String(req.query.q ?? '').trim().slice(0, 80);
  page(req, res, ctx, { title: 'Search | Bansal Garments', noindex: true, body: V.search(ctx, { q, list: shop.listProducts({ q, max: 60 }) }) });
});
store.get('/wishlist', (req, res) => {
  needSection('wishlist');
  const ctx = context(req);
  page(req, res, ctx, { title: 'Wishlist | Bansal Garments', noindex: true, body: V.wishlist(ctx, req.customer ? shop.listProducts({ wishlistOf: req.customer.id }) : []) });
});
store.get('/login', (req, res) => {
  const n = String(req.query.next ?? '');
  const next = /^\/(?![/\\])[\w\-/.]*$/.test(n) ? n : '/account'; // only pages on this site
  if (req.user) return res.redirect(next);
  const ctx = context(req);
  page(req, res, ctx, { title: 'Log in | Bansal Garments', noindex: true, body: V.login(ctx, { next, reason: req.query.reason }) });
});
store.get('/cart', (req, res) => {
  if (!req.user) return toLogin(req, res);
  const ctx = context(req);
  page(req, res, ctx, { title: 'Shopping bag | Bansal Garments', noindex: true, body: V.cart(ctx, shop.cartOf(req.user.id)) });
});
store.get('/checkout', (req, res) => {
  if (!req.user) return toLogin(req, res);
  const cart = shop.cartOf(req.user.id);
  if (!cart.lines.length || cart.problem) return res.redirect('/cart');
  const ctx = context(req);
  page(req, res, ctx, { title: 'Check out | Bansal Garments', noindex: true, body: V.checkout(ctx, cart) });
});
store.get('/account', (req, res) => {
  if (!req.user) return toLogin(req, res);
  const ctx = context(req);
  page(req, res, ctx, { title: 'My account | Bansal Garments', noindex: true, body: V.account(ctx, { orders: all('SELECT * FROM orders WHERE customer_id = ? ORDER BY created DESC', req.user.id) }) });
});
store.get('/orders/:id', (req, res) => {
  if (!req.user) return toLogin(req, res);
  const o = shop.getOrder(req.params.id);
  if (!o || o.customer_id !== req.user.id) throw new HttpError(404, 'We could not find that order.');
  const ctx = context(req);
  page(req, res, ctx, { title: `Order ${o.id} | Bansal Garments`, noindex: true, body: V.order(ctx, o, 'new' in req.query) });
});
const ownTicket = req => {
  const t = req.customer && get('SELECT * FROM support_tickets WHERE id = ? AND customer_id = ?', req.params.id, req.customer.id);
  if (!t) throw new HttpError(404, 'We could not find that conversation.');
  return t;
};
store.get('/support', (req, res) => {
  needSection('support');
  const ctx = context(req);
  page(req, res, ctx, {
    title: 'Customer support | Bansal Garments', description: 'Ask Bansal Garments about sizes, orders or stock.',
    body: V.support(ctx, req.customer ? all('SELECT * FROM support_tickets WHERE customer_id = ? ORDER BY updated DESC', req.customer.id) : []),
  });
});
store.get('/support/:id', (req, res) => {
  needSection('support');
  const t = ownTicket(req), ctx = context(req);
  page(req, res, ctx, { title: 'Customer support | Bansal Garments', noindex: true, body: V.ticket(ctx, t, all('SELECT * FROM support_messages WHERE ticket_id = ? ORDER BY created, rowid', t.id)) });
});
store.get('/sitemap.xml', (_req, res) => {
  const urls = ['/', ...withTypes(shop.visibleCategories()).flatMap(c => [`/c/${c.id}`, ...c.types.map(t => `/c/${c.id}/${t.id}`)]), ...shop.listProducts({ max: 5000 }).map(p => `/p/${p.id}`)];
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map(u => `<url><loc>${V.SITE}${encodeURI(u)}</loc></url>`).join('')}</urlset>`);
});
store.get('/robots.txt', (_req, res) => res.type('text/plain').send(`User-agent: *\nDisallow: /admin\nDisallow: /account\nDisallow: /cart\nSitemap: ${V.SITE}/sitemap.xml\n`));

/* ---- customer API ---- */
store.get('/api/quick/:id', (req, res) => {
  const p = shop.getProduct(req.params.id);
  if (!p) throw new HttpError(404, 'This item is no longer available.');
  res.send(String(V.quick(p)));
});
store.post('/api/login/code', async (req, res) => {
  await auth.requestCode(auth.normEmail(req.body.email), req.ip);
  res.json({ ok: true });
});
store.post('/api/login/verify', (req, res) => {
  const user = auth.verifyCode(req, res, auth.normEmail(req.body.email), req.body.code);
  // The item the customer was adding when we asked them to log in.
  let added = false;
  if (req.body.sku) try { shop.putInCart(user.id, req.body.sku, 1, { add: true }); added = true; } catch (e) { if (!(e instanceof HttpError)) throw e; }
  res.json({ ok: true, added });
});
store.post('/api/logout', (req, res) => { auth.endSession(req, res, 'bg_sid'); res.json({ ok: true }); });
store.post('/api/profile', (req, res) => {
  run('UPDATE customers SET name = ?, phone = ? WHERE id = ?', text(req.body.name, 'Your name'), phone(req.body.phone), needUser(req).id);
  res.json({ ok: true });
});
store.post('/api/cart', (req, res) => {
  shop.putInCart(needUser(req).id, req.body.sku, 1, { add: true });
  res.json({ count: shop.cartCount(req.user.id) });
});
store.put('/api/cart', (req, res) => {
  shop.putInCart(needUser(req).id, req.body.sku, Number(req.body.qty));
  res.json({ count: shop.cartCount(req.user.id) });
});
store.delete('/api/cart', (req, res) => {
  run('DELETE FROM cart_items WHERE customer_id = ? AND sku = ?', needUser(req).id, String(req.body.sku));
  res.json({ count: shop.cartCount(req.user.id) });
});
store.post('/api/wishlist', (req, res) => {
  needSection('wishlist');
  const p = shop.getProduct(String(req.body.id));
  if (!p) throw new HttpError(404, 'This item is no longer available.');
  const c = auth.ensureCustomer(req, res);
  const gone = run('DELETE FROM wishlist_items WHERE customer_id = ? AND product_id = ?', c.id, p.id).changes;
  if (!gone) run('INSERT INTO wishlist_items (customer_id, product_id) VALUES (?, ?)', c.id, p.id);
  res.json({ saved: !gone });
});
store.post('/api/orders', (req, res) => {
  const b = req.body, user = needUser(req);
  auth.limit('order:' + user.id, 10, 3600);
  const zip = String(b.zip ?? '').trim();
  if (!/^[1-9]\d{5}$/.test(zip)) throw new HttpError(400, 'Enter a 6-digit PIN code.');
  const id = shop.placeOrder(user, {
    recipient: text(b.recipient, 'Full name'), phone: phone(b.phone), street: text(b.street, 'Address', 250),
    city: text(b.city, 'City'), state: text(b.state, 'State'), zip,
  }, Number(b.total));
  res.json({ id });
});
store.post('/api/support', (req, res) => {
  needSection('support');
  auth.limit('support:' + req.ip, 10, 3600);
  const b = req.body, name = text(b.name, 'Your name'), email = auth.normEmail(b.email), subject = text(b.subject, 'Subject'), body = text(b.body, 'Message', 2000);
  const c = auth.ensureCustomer(req, res), id = newId('t_');
  tx(() => {
    run('INSERT INTO support_tickets (id, customer_id, name, email, subject) VALUES (?, ?, ?, ?, ?)', id, c.id, name, email, subject);
    run("INSERT INTO support_messages (id, ticket_id, sender, body) VALUES (?, ?, 'customer', ?)", newId('m_'), id, body);
    shop.notify('support', `New question from ${name}: ${subject}`, `#/support/${id}`);
  });
  res.json({ id });
});
store.post('/api/support/:id', (req, res) => {
  needSection('support');
  const t = ownTicket(req), body = text(req.body.body, 'Message', 2000);
  auth.limit('support:' + req.ip, 30, 3600);
  if (t.status === 'Closed') throw new HttpError(409, 'This conversation is closed.');
  tx(() => {
    run("INSERT INTO support_messages (id, ticket_id, sender, body) VALUES (?, ?, 'customer', ?)", newId('m_'), t.id, body);
    run("UPDATE support_tickets SET status = 'Open', updated = unixepoch() WHERE id = ?", t.id);
    shop.notify('support', `${t.name} replied: ${t.subject}`, `#/support/${t.id}`);
  });
  res.json({ ok: true });
});
