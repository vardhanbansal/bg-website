// Public website: pages and customer API.
import { Router } from 'express';
import { all, get, run, tx, newId, setting, HttpError } from './db.js';
import * as auth from './auth.js';
import * as shop from './shop.js';
import * as V from './views.js';
import { rupees } from './html.js';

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
const needSection = async id => { if (!(await shop.sections())[id]) throw new HttpError(404, 'This page is not available.'); };

const withTypes = async cats => { const types = await shop.menuTypes(); return (await cats).map(c => ({ ...c, types: types.filter(t => t.category_id === c.id) })); };
async function context(req, active) {
  const [cats, show, bag, announcement, wished] = await Promise.all([withTypes(shop.visibleCategories()), shop.sections(), shop.cartCount(req.user?.id), setting('announcement'),
    req.customer ? all('SELECT product_id FROM wishlist_items WHERE customer_id = ?', req.customer.id) : []]);
  return { active, cats, show, user: req.user, bag, announcement, wished: new Set(wished.map(w => w.product_id)) };
}
const page = async (req, res, ctx, opts) => {
  res.set('Cache-Control', 'no-store');
  res.send(V.layout(ctx, { path: req.path, ...opts, noindex: opts.noindex || await shop.notOpenYet() }));
};
export const messagePage = async (req, res, title, body) => await page(req, res, await context(req), { title: `${title} | Bansal Garments`, noindex: true, body: V.message(title, body) });
// Tells search engines where a page sits in the shop.
const crumbs = (...steps) => ({
  '@context': 'https://schema.org', '@type': 'BreadcrumbList',
  itemListElement: [['Home', '/'], ...steps].map(([name, path], i) => ({ '@type': 'ListItem', position: i + 1, name, item: V.SITE + path })),
});
const toLogin = async (req, res) => res.redirect('/login?next=' + encodeURIComponent(req.path));

/* ---- pages ---- */
store.get('/', async (req, res) => {
  const [ctx, fresh, range] = await Promise.all([context(req), shop.listProducts({ max: 8 }), shop.priceRange()]);
  const faqs = ctx.show.faq ? V.faqs(ctx.cats) : [];
  await page(req, res, ctx, {
    title: "Bansal Garments | Clothing shop in Farrukhnagar, Gurugram",
    description: "Men's, girls' and kids' wear from Bansal Garments in Main Bazaar, Farrukhnagar, Gurugram. Shop shirts, jeans, tops and jackets online or call 94162 15060.",
    body: V.home(ctx, { fresh, faqs }),
    jsonld: [{
      '@context': 'https://schema.org', '@type': 'ClothingStore', '@id': V.SITE + '/#shop', name: 'Bansal Garments',
      image: V.SITE + '/images/share.jpg', logo: V.SITE + '/images/logo-dark.png', url: V.SITE + '/', telephone: '+91-94162-15060',
      address: { '@type': 'PostalAddress', streetAddress: 'Main Bazaar', addressLocality: 'Farrukhnagar', addressRegion: 'Haryana', postalCode: '122506', addressCountry: 'IN' },
      openingHours: 'Mo-Su 09:00-20:00', areaServed: ['Farrukhnagar', 'Gurugram'], sameAs: [V.INSTA], hasMap: V.MAP,
      contactPoint: V.PHONES.map(([name, telephone]) => ({ '@type': 'ContactPoint', name, telephone, contactType: 'customer service' })),
      currenciesAccepted: 'INR', ...(range.low && { priceRange: `${rupees(range.low)} to ${rupees(range.high)}` }),
    }, ...(faqs.length ? [{
      '@context': 'https://schema.org', '@type': 'FAQPage',
      mainEntity: faqs.map(([name, answer]) => ({ '@type': 'Question', name, acceptedAnswer: { '@type': 'Answer', text: answer } })),
    }] : [])],
  });
});
store.get(['/c/:id', '/c/:id/:type'], async (req, res) => {
  const ctx = await context(req, req.params.id);
  const cat = ctx.cats.find(c => c.id === req.params.id);
  if (!cat) throw new HttpError(404, 'This category is not available.');
  const type = req.params.type ? cat.types.find(t => t.id === req.params.type) : null;
  if (req.params.type && !type) throw new HttpError(404, 'There is nothing of this type right now.');
  const sort = String(req.query.sort || 'new'), name = type ? `${cat.name}: ${type.name}` : cat.name;
  const list = await shop.listProducts({ category: cat.id, type: type?.id, sort });
  await page(req, res, ctx, {
    title: `${name} | Bansal Garments, Farrukhnagar`, description: `${V.about(cat, type, list)} Order online and collect from the shop.`,
    body: V.listing(ctx, { cat, type, list, sort }), image: list.find(p => p.image)?.image,
    jsonld: crumbs([cat.name, `/c/${cat.id}`], ...(type ? [[type.name, `/c/${cat.id}/${type.id}`]] : [])),
  });
});
store.get('/p/:id', async (req, res) => {
  const p = await shop.getProduct(req.params.id);
  if (!p) throw new HttpError(404, 'This item is no longer available.');
  const ctx = await context(req, p.category_id);
  p.colors = await shop.coloursOf(p);
  const name = shop.isNamed(p.color) ? `${p.name}, ${p.color}` : p.name;
  await page(req, res, ctx, {
    title: `${name} | Bansal Garments`, description: `${p.description} Available at Bansal Garments, Farrukhnagar.`.trim(),
    body: V.product(ctx, p, (await shop.listProducts({ category: p.category_id, max: 20 })).filter(x => shop.styleOf(x) !== shop.styleOf(p)).slice(0, 4)),
    image: p.images[0]?.path,
    jsonld: [crumbs([p.category, `/c/${p.category_id}`], ...(p.type_visible === 1 ? [[p.type, `/c/${p.category_id}/${p.subcategory_id}`]] : []), [p.name, `/p/${p.id}`]), {
      '@context': 'https://schema.org', '@type': 'Product', name, ...(shop.isNamed(p.color) && { color: p.color }), description: p.description, image: p.images.map(i => V.SITE + i.path),
      offers: { '@type': 'Offer', priceCurrency: 'INR', price: (shop.salePrice(p) / 100).toFixed(2), availability: `https://schema.org/${p.stock > 0 ? 'InStock' : 'OutOfStock'}`, url: `${V.SITE}/p/${p.id}`, availableDeliveryMethod: 'https://schema.org/OnSitePickup', seller: { '@id': V.SITE + '/#shop' } },
    }],
  });
});
store.get('/search', async (req, res) => {
  const ctx = await context(req);
  const q = String(req.query.q ?? '').trim().slice(0, 80);
  await page(req, res, ctx, { title: 'Search | Bansal Garments', noindex: true, body: V.search(ctx, { q, list: await shop.listProducts({ q, max: 60 }) }) });
});
store.get('/wishlist', async (req, res) => {
  await needSection('wishlist');
  const ctx = await context(req);
  await page(req, res, ctx, { title: 'Wishlist | Bansal Garments', noindex: true, body: V.wishlist(ctx, req.customer ? await shop.listProducts({ wishlistOf: req.customer.id }) : []) });
});
store.get('/login', async (req, res) => {
  const n = String(req.query.next ?? '');
  const next = /^\/(?![/\\])[\w\-/.]*$/.test(n) ? n : '/account'; // only pages on this site
  if (req.user) return res.redirect(next);
  const ctx = await context(req);
  await page(req, res, ctx, { title: 'Log in | Bansal Garments', noindex: true, body: V.login(ctx, { next, reason: req.query.reason }) });
});
store.get('/cart', async (req, res) => {
  if (!req.user) return toLogin(req, res);
  const ctx = await context(req);
  await page(req, res, ctx, { title: 'Shopping bag | Bansal Garments', noindex: true, body: V.cart(ctx, await shop.cartOf(req.user.id)) });
});
store.get('/checkout', async (req, res) => {
  if (!req.user) return toLogin(req, res);
  const cart = await shop.cartOf(req.user.id);
  if (!cart.lines.length || cart.problem) return res.redirect('/cart');
  const ctx = await context(req);
  await page(req, res, ctx, { title: 'Check out | Bansal Garments', noindex: true, body: V.checkout(ctx, cart) });
});
store.get('/account', async (req, res) => {
  if (!req.user) return toLogin(req, res);
  const ctx = await context(req);
  await page(req, res, ctx, { title: 'My account | Bansal Garments', noindex: true, body: V.account(ctx, { orders: (await all('SELECT * FROM orders WHERE customer_id = ? ORDER BY created DESC', req.user.id)).map(shop.shown) }) });
});
store.get('/orders/:id', async (req, res) => {
  if (!req.user) return toLogin(req, res);
  const o = shop.shown(await shop.getOrder(req.params.id));
  if (!o || o.customer_id !== req.user.id) throw new HttpError(404, 'We could not find that order.');
  const ctx = await context(req);
  await page(req, res, ctx, { title: `Order ${o.id} | Bansal Garments`, noindex: true, body: V.order(ctx, o, 'new' in req.query) });
});
const ownTicket = async req => {
  const t = req.customer && await get('SELECT * FROM support_tickets WHERE id = ? AND customer_id = ?', req.params.id, req.customer.id);
  if (!t) throw new HttpError(404, 'We could not find that conversation.');
  return t;
};
store.get('/support', async (req, res) => {
  await needSection('support');
  const ctx = await context(req);
  await page(req, res, ctx, {
    title: 'Customer support | Bansal Garments', description: 'Ask Bansal Garments about sizes, orders or stock.',
    body: V.support(ctx, req.customer ? await all('SELECT * FROM support_tickets WHERE customer_id = ? ORDER BY updated DESC', req.customer.id) : []),
  });
});
store.get('/support/:id', async (req, res) => {
  await needSection('support');
  const t = await ownTicket(req), ctx = await context(req);
  await page(req, res, ctx, { title: 'Customer support | Bansal Garments', noindex: true, body: V.ticket(ctx, t, await all('SELECT * FROM support_messages WHERE ticket_id = ? ORDER BY created, rowid', t.id)) });
});
store.get('/sitemap.xml', async (_req, res) => {
  const urls = ['/', ...(await withTypes(shop.visibleCategories())).flatMap(c => [`/c/${c.id}`, ...c.types.map(t => `/c/${c.id}/${t.id}`)]), ...(await shop.listProducts({ max: 5000 })).map(p => `/p/${p.id}`)];
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map(u => `<url><loc>${V.SITE}${encodeURI(u)}</loc></url>`).join('')}</urlset>`);
});
store.get('/robots.txt', async (_req, res) => res.type('text/plain').send(`User-agent: *\nDisallow: /admin\nDisallow: /account\nDisallow: /cart\nSitemap: ${V.SITE}/sitemap.xml\n`));

store.get('/uploads/:name', async (req, res) => {
  const f = await get('SELECT type, data FROM uploads WHERE name = ?', req.params.name);
  if (!f) throw new HttpError(404, 'Photo not found.');
  // Names are never reused, so browsers and the host can keep photos for good.
  res.set({ 'Content-Type': f.type, 'Cache-Control': 'public, max-age=31536000, immutable', 'Netlify-CDN-Cache-Control': 'public, durable, max-age=31536000, immutable' });
  res.send(Buffer.from(f.data));
});

/* ---- customer API ---- */
store.get('/api/quick/:id', async (req, res) => {
  const p = await shop.getProduct(req.params.id);
  if (!p) throw new HttpError(404, 'This item is no longer available.');
  p.colors = await shop.coloursOf(p);
  res.send(String(V.quick(p)));
});
store.post('/api/login/code', async (req, res) => {
  await auth.requestCode(auth.normEmail(req.body.email), req.ip);
  res.json({ ok: true });
});
store.post('/api/login/verify', async (req, res) => {
  const user = await auth.verifyCode(req, res, auth.normEmail(req.body.email), req.body.code);
  // The item the customer was adding when we asked them to log in.
  let added = false;
  if (req.body.sku) try { await shop.putInCart(user.id, req.body.sku, 1, { add: true }); added = true; } catch (e) { if (!(e instanceof HttpError)) throw e; }
  res.json({ ok: true, added });
});
store.post('/api/logout', async (req, res) => { await auth.endSession(req, res, 'bg_sid'); res.json({ ok: true }); });
store.post('/api/profile', async (req, res) => {
  await run('UPDATE customers SET name = ?, phone = ? WHERE id = ?', text(req.body.name, 'Your name'), phone(req.body.phone), needUser(req).id);
  res.json({ ok: true });
});
store.post('/api/cart', async (req, res) => {
  await shop.putInCart(needUser(req).id, req.body.sku, 1, { add: true });
  res.json({ count: await shop.cartCount(req.user.id) });
});
store.put('/api/cart', async (req, res) => {
  await shop.putInCart(needUser(req).id, req.body.sku, Number(req.body.qty));
  res.json({ count: await shop.cartCount(req.user.id) });
});
store.delete('/api/cart', async (req, res) => {
  await run('DELETE FROM cart_items WHERE customer_id = ? AND sku = ?', needUser(req).id, String(req.body.sku));
  res.json({ count: await shop.cartCount(req.user.id) });
});
// Saves the item to the wishlist and takes it out of the bag, both or neither.
store.post('/api/cart/to-wishlist', async (req, res) => {
  const user = needUser(req), sku = String(req.body.sku);
  await needSection('wishlist');
  const line = await get('SELECT v.product_id FROM cart_items c JOIN variants v ON v.sku = c.sku WHERE c.customer_id = ? AND c.sku = ?', user.id, sku);
  if (!line) throw new HttpError(404, 'This item is no longer in your bag.');
  if (!await shop.getProduct(line.product_id)) throw new HttpError(404, 'This item is no longer available.');
  await tx(async () => {
    await run('INSERT INTO wishlist_items (customer_id, product_id) VALUES (?, ?) ON CONFLICT DO NOTHING', user.id, line.product_id);
    await run('DELETE FROM cart_items WHERE customer_id = ? AND sku = ?', user.id, sku);
  });
  res.json({ count: await shop.cartCount(user.id) });
});
store.post('/api/wishlist', async (req, res) => {
  await needSection('wishlist');
  const p = await shop.getProduct(String(req.body.id));
  if (!p) throw new HttpError(404, 'This item is no longer available.');
  const c = await auth.ensureCustomer(req, res);
  const gone = (await run('DELETE FROM wishlist_items WHERE customer_id = ? AND product_id = ?', c.id, p.id)).changes;
  if (!gone) await run('INSERT INTO wishlist_items (customer_id, product_id) VALUES (?, ?)', c.id, p.id);
  res.json({ saved: !gone });
});
store.post('/api/orders', async (req, res) => {
  const b = req.body, user = needUser(req);
  await auth.limit('order:' + user.id, 10, 3600);
  const id = await shop.placeOrder(user, { recipient: text(b.recipient, 'Full name'), phone: phone(b.phone) }, Number(b.total));
  res.json({ id });
});
store.post('/api/support', async (req, res) => {
  await needSection('support');
  await auth.limit('support:' + req.ip, 10, 3600);
  const b = req.body, name = text(b.name, 'Your name'), email = auth.normEmail(b.email), subject = text(b.subject, 'Subject'), body = text(b.body, 'Message', 2000);
  const c = await auth.ensureCustomer(req, res), id = newId('t_');
  await tx(async () => {
    await run('INSERT INTO support_tickets (id, customer_id, name, email, subject) VALUES (?, ?, ?, ?, ?)', id, c.id, name, email, subject);
    await run("INSERT INTO support_messages (id, ticket_id, sender, body) VALUES (?, ?, 'customer', ?)", newId('m_'), id, body);
    await shop.notify('support', `New question from ${name}: ${subject}`, `#/support/${id}`);
  });
  res.json({ id });
});
store.post('/api/support/:id', async (req, res) => {
  await needSection('support');
  const t = await ownTicket(req), body = text(req.body.body, 'Message', 2000);
  await auth.limit('support:' + req.ip, 30, 3600);
  if (t.status === 'Closed') throw new HttpError(409, 'This conversation is closed.');
  await tx(async () => {
    await run("INSERT INTO support_messages (id, ticket_id, sender, body) VALUES (?, ?, 'customer', ?)", newId('m_'), t.id, body);
    await run("UPDATE support_tickets SET status = 'Open', updated = unixepoch() WHERE id = ?", t.id);
    await shop.notify('support', `${t.name} replied: ${t.subject}`, `#/support/${t.id}`);
  });
  res.json({ ok: true });
});
