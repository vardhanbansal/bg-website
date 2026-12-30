// Admin portal API. Every route after the login block needs an active admin session.
import express, { Router } from 'express';
import { randomInt } from 'node:crypto';
import { all, get, run, tx, newId, setting, setSetting, HttpError } from './db.js';
import * as auth from './auth.js';
import * as shop from './shop.js';
import * as sales from './sales.js';
import { text } from './store.js';
import { sendNotice, mailReady, production } from './mailer.js';

export const admin = Router();
const noAdmins = async () => !await get('SELECT 1 FROM admins');
// Online the code comes from the SETUP_CODE setting; locally a new one is printed at each start.
const setupCode = process.env.SETUP_CODE || (production ? null : String(randomInt(10000000, 100000000)));
export const printSetupCode = async () => { if (await noAdmins()) console.log(`\nNo admin yet. Open the admin portal and use this setup code: ${setupCode}\n`); };

const flag = v => v ? 1 : 0;
const int = (v, label, min, max) => {
  const n = Number(v);
  if (v === '' || v == null || !Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `${label} must be a whole number from ${min} to ${max}.`);
  return n;
};
const paise = (v, label, min = 1) => {
  const n = Math.round(Number(v) * 100);
  if (v === '' || v == null || !Number.isFinite(n) || n < min || n > 1e9) throw new HttpError(400, `Enter a valid ${label}.`);
  return n;
};
const found = row => { if (!row) throw new HttpError(404, 'Not found. It may have been deleted.'); return row; };
const slug = s => s.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

/* ---- login ---- */
admin.use('/api', async (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
const adminFields = b => {
  const id = String(b.id ?? '').trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,30}$/.test(id)) throw new HttpError(400, 'Admin ID needs 3 to 30 letters, numbers, dots or dashes.');
  return { id, name: text(b.name, 'Name'), email: auth.normEmail(b.email), phone: b.phone ? text(b.phone, 'Phone', 20) : null };
};
const addAdmin = async (b, role) => {
  const f = adminFields(b), hash = await auth.hashPassword(b.password);
  if (await get('SELECT 1 FROM admins WHERE id = ? OR email = ?', f.id, f.email)) throw new HttpError(409, 'That admin ID or email is already used.');
  await run('INSERT INTO admins (id, name, email, phone, password_hash, role) VALUES (?, ?, ?, ?, ?, ?)', f.id, f.name, f.email, f.phone, hash, role);
  return f.id;
};
admin.get('/api/me', async (req, res) => res.json({ admin: await auth.loadAdmin(req) || null, setup: await noAdmins() }));
admin.post('/api/setup', async (req, res) => {
  await auth.limit('setup:' + req.ip, 10, 900);
  if (!await noAdmins()) throw new HttpError(403, 'Setup is already done. Please log in.');
  if (!setupCode || String(req.body.code).trim() !== setupCode) throw new HttpError(403, 'Wrong setup code.');
  const id = await addAdmin(req.body, 'owner');
  if (!await setting('alert_email')) await setSetting('alert_email', auth.normEmail(req.body.email));
  await auth.startSession(req, res, 'bg_admin', 'admin_id', id);
  res.json({ ok: true });
});
admin.post('/api/login', async (req, res) => {
  const id = String(req.body.id ?? '').trim().toLowerCase();
  await auth.limit('admin-ip:' + req.ip, 20, 900);
  await auth.limit('admin-id:' + id, 10, 900);
  const a = await get('SELECT * FROM admins WHERE id = ? AND active = 1', id);
  if (!await auth.checkPassword(req.body.password, a?.password_hash)) throw new HttpError(401, 'Wrong admin ID or password.');
  await auth.startSession(req, res, 'bg_admin', 'admin_id', a.id);
  res.json({ ok: true });
});
admin.post('/api/logout', async (req, res) => { await auth.endSession(req, res, 'bg_admin'); res.json({ ok: true }); });

const api = Router();
admin.use('/api', async (req, _res, next) => {
  req.admin = await auth.loadAdmin(req);
  if (!req.admin) throw new HttpError(401, 'Please log in.');
  next();
}, api);
const owner = async (req, _res, next) => { if (req.admin.role !== 'owner') throw new HttpError(403, 'Only an owner can do this.'); next(); };

/* ---- dashboard and notifications ---- */
const LOW = `SELECT v.sku, p.id AS product_id, p.name, c.name AS category, v.size, v.color, n.stock, n.low_stock_at, n.updated FROM inventory n
  JOIN variants v USING (sku) JOIN products p ON p.id = v.product_id JOIN categories c ON c.id = p.category_id WHERE p.archived = 0`;
api.get('/dashboard', async (_req, res) => res.json({
  open: (await get("SELECT COUNT(*) n FROM orders WHERE status NOT IN ('Delivered','Cancelled')")).n,
  sales: (await get("SELECT COALESCE(SUM(total), 0) n FROM orders WHERE status <> 'Cancelled' AND created > unixepoch() - 2592000")).n,
  tickets: (await get("SELECT COUNT(*) n FROM support_tickets WHERE status = 'Open'")).n,
  customers: (await get('SELECT COUNT(*) n FROM customers WHERE verified = 1')).n,
  low: await all(`${LOW} AND n.stock <= n.low_stock_at ORDER BY n.stock, p.name LIMIT 10`),
  recent: (await all('SELECT id, created, recipient, status, street, total FROM orders ORDER BY created DESC LIMIT 8')).map(shop.shown),
  sold: await sales.totals(),
  sample: await setting('sample_data') === '1', mailReady,
}));
api.post('/sample-ok', async (_req, res) => { await setSetting('sample_data', '0'); res.json({ ok: true }); });
api.get('/notifications', async (_req, res) => res.json({
  unread: (await get('SELECT COUNT(*) n FROM notifications WHERE read = 0')).n,
  list: await all('SELECT * FROM notifications ORDER BY created DESC, rowid DESC LIMIT 100'),
}));
api.post('/notifications/read', async (_req, res) => { await run('UPDATE notifications SET read = 1 WHERE read = 0'); res.json({ ok: true }); });

/* ---- sales ---- */
api.get('/sales', async (_req, res) => { const [totals, list] = await Promise.all([sales.totals(), sales.list()]); res.json({ totals, list }); });
api.get('/sales/items', async (_req, res) => res.json(await sales.sellable()));
api.post('/sales', async (req, res) => {
  const lines = (Array.isArray(req.body.lines) ? req.body.lines : []).slice(0, 100).map(l => ({ sku: String(l.sku), qty: int(l.qty, 'Quantity', 1, 1000), price: paise(l.price, 'price') }));
  res.json({ id: await sales.add(req.admin.id, req.body.channel, String(req.body.date ?? ''), lines) });
});
api.post('/sales/:id/cancel', async (req, res) => { await sales.cancel(req.params.id); res.json({ ok: true }); });

/* ---- products ---- */
api.get('/products', async (_req, res) => res.json(await shop.adminProducts()));
const withColours = async p => ({ ...p, colors: await shop.coloursOf(p, { live: false }) });
api.get('/products/:id', async (req, res) => res.json(await withColours(found(await shop.getProduct(req.params.id, { live: false })))));
// Is this SKU and size in the shop already? The item form asks while a new item is typed in.
api.get('/lookup', async (req, res) => {
  const v = await get('SELECT v.product_id, v.size FROM variants v JOIN products p ON p.id = v.product_id WHERE UPPER(v.sku) = ? AND p.archived = 0', cleanSku(req.query.sku));
  const p = v && await shop.getProduct(v.product_id, { live: false });
  if (!p) return res.json({ item: null });
  const same = v.size.toLowerCase() === String(req.query.size ?? '').trim().toLowerCase();
  res.json(same ? { item: await withColours(p) } : { item: null, other: { name: p.name, size: v.size } });
});
const removeFile = async p => { if (p.startsWith('/uploads/') && !await get('SELECT 1 FROM product_images WHERE path = ?', p) && !await get('SELECT 1 FROM categories WHERE cover = ?', p)) await run('DELETE FROM uploads WHERE name = ?', p.slice(9)); };
const okImage = p => {
  if (typeof p !== 'string' || !/^\/(uploads|images)\/[\w.-]+$/.test(p)) throw new HttpError(400, 'That photo could not be used.');
  return p;
};
const cleanSku = v => {
  const s = String(v ?? '').trim().toUpperCase();
  if (s && !/^[A-Z0-9][A-Z0-9._-]{0,39}$/.test(s)) throw new HttpError(400, `SKU "${s.slice(0, 40)}" can only use letters, numbers, dots, dashes and underscores, up to 40 characters.`);
  return s;
};
// For sizes saved without an SKU: BG-023-M, using the item's own number or the next free one.
// Another colour of an item gets that item's SKU with the colour added: BG-023-M-BLACK.
async function autoSku(productId, size, color, like) {
  const taken = await all('SELECT sku, product_id FROM variants'), used = new Set(taken.map(t => t.sku.toUpperCase()));
  const number = t => Number(/^BG-(\d{1,6})-/.exec(t.sku)?.[1] ?? 0);
  const n = taken.filter(t => t.product_id === productId).map(number).find(Boolean) || Math.max(0, ...taken.map(number)) + 1;
  const part = s => s.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 14) || 'X';
  const base = `BG-${String(n).padStart(3, '0')}-${part(size)}`;
  const tries = like ? [`${like.toUpperCase().slice(0, 25)}-${part(color)}`] : [base, `${base}-${part(color)}`];
  for (const s of tries) if (!used.has(s)) return s;
  return `${tries[0].slice(0, 34)}-${newId().slice(0, 5).toUpperCase()}`;
}
async function saveProduct(id, b) {
  const name = text(b.name, 'Name'), price = paise(b.price, 'price'), desc = String(b.description ?? '').trim().slice(0, 3000);
  if (!await get('SELECT 1 FROM categories WHERE id = ?', String(b.category_id))) throw new HttpError(400, 'Choose a category.');
  const type = b.subcategory_id ? String(b.subcategory_id) : null;
  if (type && !await get('SELECT 1 FROM subcategories WHERE id = ? AND category_id = ?', type, b.category_id)) throw new HttpError(400, 'That type belongs to another category. Choose the type again.');
  const images = (Array.isArray(b.images) ? b.images : []).slice(0, 10).map(okImage);
  const rows = (Array.isArray(b.variants) ? b.variants : []).map(v => ({
    was: v.sku_was ? String(v.sku_was) : null, sku: cleanSku(v.sku), size: text(v.size, 'Size', 30), color: text(v.color, 'Colour', 40),
    stock: int(v.stock, 'Stock', 0, 100000), low: int(v.low_stock_at, 'Alert level', 0, 100000),
  }));
  if (!rows.length) throw new HttpError(400, 'Add at least one size.');
  if (new Set(rows.map(r => `${r.size}|${r.color}`.toLowerCase())).size < rows.length) throw new HttpError(400, 'The same size and colour is listed twice.');
  const typed = rows.map(r => r.sku).filter(Boolean);
  if (new Set(typed).size < typed.length) throw new HttpError(400, 'Each size needs its own SKU. One is listed twice.');
  const isNew = !id;
  let oldImages = [];
  await tx(async () => {
    const base = isNew && b.color_of ? await shop.getProduct(String(b.color_of), { live: false }) : null;
    if (isNew && b.color_of && !base) throw new HttpError(409, 'The item you are adding a colour to was deleted. Close this form and start again.');
    if (base) {
      if (!rows.every(r => shop.isNamed(r.color))) throw new HttpError(400, 'Enter the colour, such as Black.');
      if (!base.variants.some(v => shop.isNamed(v.color))) { // customers need a name for the first colour too
        const first = text(b.base_color, 'The colour of the item already in the shop', 40);
        if (!shop.isNamed(first)) throw new HttpError(400, 'Enter the colour of the item already in the shop, such as Blue.');
        await run('UPDATE variants SET color = ? WHERE product_id = ?', first, base.id);
      }
    }
    const style = base ? shop.styleOf(base) : isNew ? null : shop.styleOf(await get('SELECT id, style_id FROM products WHERE id = ?', id));
    const others = style ? await all('SELECT v.sku, v.size, v.color, p.archived FROM variants v JOIN products p ON p.id = v.product_id WHERE COALESCE(p.style_id, p.id) = ? AND p.id <> ? ORDER BY LENGTH(v.sku)', style, id ?? '') : [];
    const lower = s => s.toLowerCase();
    // "m" becomes "M", as in the other colours.
    for (const r of rows) if (!r.was) r.size = others.find(o => lower(o.size) === lower(r.size))?.size ?? r.size;
    const twin = rows.find(r => others.some(o => !o.archived && lower(o.color) === lower(r.color)));
    if (twin) throw new HttpError(409, `This item is already in the shop in ${twin.color}. Edit that one instead, or enter a different colour.`);
    if (isNew) {
      id = newId('p_');
      await run('INSERT INTO products (id, category_id, subcategory_id, name, description, price, visible, style_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, b.category_id, type, name, desc, price, flag(b.visible), style);
    } else await run('UPDATE products SET category_id = ?, subcategory_id = ?, name = ?, description = ?, price = ?, visible = ? WHERE id = ?', b.category_id, type, name, desc, price, flag(b.visible), id);

    oldImages = (await all('SELECT path FROM product_images WHERE product_id = ?', id)).map(i => i.path);
    await run('DELETE FROM product_images WHERE product_id = ?', id);
    for (const [i, p] of images.entries()) await run('INSERT INTO product_images (id, product_id, path, position) VALUES (?, ?, ?, ?)', newId('i_'), id, p, i);

    const old = await all('SELECT sku, size FROM variants WHERE product_id = ?', id);
    for (const r of rows) if (r.was && !old.some(o => o.sku === r.was)) throw new HttpError(409, 'The sizes changed in another window. Reload and try again.');
    for (const o of old) if (!rows.some(r => r.was === o.sku)) {
      if (await get('SELECT 1 FROM order_items WHERE sku = ? UNION ALL SELECT 1 FROM sale_items WHERE sku = ?', o.sku, o.sku)) throw new HttpError(409, `Size ${o.size} is part of past orders or sales, so it can't be removed. Set its stock to 0 instead.`);
      await run('DELETE FROM variants WHERE sku = ?', o.sku);
    }
    for (const r of rows) if (r.sku && r.sku !== r.was?.toUpperCase()) {
      // The same SKU and size in another colour is fine: it gets the colour added when it is saved.
      if (!r.was && others.some(o => o.sku.toUpperCase() === r.sku && lower(o.size) === lower(r.size))) { r.like = r.sku; r.sku = ''; continue; }
      const other = await get('SELECT p.name, p.archived FROM variants v JOIN products p ON p.id = v.product_id WHERE UPPER(v.sku) = ?', r.sku);
      if (other) throw new HttpError(409, `SKU ${r.sku} is already used by ${other.name}${other.archived ? ' (deleted, but in past orders or sales)' : ''}.`);
    }
    // Park existing sizes first so two of them can swap names without clashing.
    await run("UPDATE variants SET size = size || '~' || sku WHERE product_id = ?", id);
    for (const [i, r] of rows.entries()) {
      if (r.was) {
        let sku = r.was;
        if (r.sku && r.sku !== r.was.toUpperCase()) { // renamed: move stock, bags and past orders to the new SKU
          sku = r.sku;
          await run('INSERT INTO variants (sku, product_id, size, color, position) VALUES (?, ?, ?, ?, ?)', sku, id, r.size, r.color, i);
          for (const table of ['inventory', 'cart_items', 'order_items', 'sale_items']) await run(`UPDATE ${table} SET sku = ? WHERE sku = ?`, sku, r.was);
          await run('DELETE FROM variants WHERE sku = ?', r.was);
        } else await run('UPDATE variants SET size = ?, color = ?, position = ? WHERE sku = ?', r.size, r.color, i, sku);
        // Orders may have come in while the form was open: only touch stock the admin really edited.
        const v = b.variants[i], cur = (await get('SELECT stock FROM inventory WHERE sku = ?', sku)).stock;
        await setChecked(sku, r.stock === Number(v.stock_was) ? cur : r.stock, r.low, v.stock_was);
      } else {
        const sku = r.sku || await autoSku(id, r.size, r.color, r.like || others.find(o => lower(o.size) === lower(r.size))?.sku);
        await run('INSERT INTO variants (sku, product_id, size, color, position) VALUES (?, ?, ?, ?, ?)', sku, id, r.size, r.color, i);
        await run('INSERT INTO inventory (sku, stock, low_stock_at) VALUES (?, ?, ?)', sku, r.stock, r.low);
      }
    }
  });
  for (const p of oldImages) await removeFile(p);
  return id;
}
// Refuse to overwrite stock that changed since the admin loaded the page.
async function setChecked(sku, stock, low, was) {
  const cur = found(await get('SELECT stock FROM inventory WHERE sku = ?', sku)).stock;
  if (stock !== cur && was != null && Number(was) !== cur) throw new HttpError(409, `Stock changed to ${cur} while you were editing, probably from an order. Reload and try again.`);
  await shop.setStock(sku, stock, low);
}
api.post('/products', async (req, res) => res.json({ id: await saveProduct(null, req.body) }));
api.put('/products/:id', async (req, res) => { found(await shop.getProduct(req.params.id, { live: false })); res.json({ id: await saveProduct(req.params.id, req.body) }); });
api.patch('/products/:id', async (req, res) => { found((await run('UPDATE products SET visible = ? WHERE id = ?', flag(req.body.visible), req.params.id)).changes); res.json({ ok: true }); });
api.delete('/products/:id', async (req, res) => {
  const p = found(await shop.getProduct(req.params.id, { live: false }));
  if (await get('SELECT 1 FROM variants v WHERE v.product_id = ? AND (v.sku IN (SELECT sku FROM order_items) OR v.sku IN (SELECT sku FROM sale_items))', p.id)) {
    await run('UPDATE products SET archived = 1, visible = 0 WHERE id = ?', p.id); // past orders and sales still need it
  } else {
    await run('DELETE FROM products WHERE id = ?', p.id);
    for (const i of p.images) await removeFile(i.path);
  }
  res.json({ ok: true });
});

const TYPES = [
  ['jpg', b => b.readUIntBE(0, 3) === 0xffd8ff],
  ['png', b => b.readUInt32BE(0) === 0x89504e47],
  ['webp', b => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP'],
];
api.post('/upload', express.raw({ type: 'image/*', limit: '4mb' }), async (req, res) => {
  const ext = Buffer.isBuffer(req.body) && req.body.length > 12 && TYPES.find(([, t]) => t(req.body))?.[0];
  if (!ext) throw new HttpError(400, 'Use a JPG, PNG or WebP photo.');
  const file = `${newId()}.${ext}`;
  await run('INSERT INTO uploads (name, type, data) VALUES (?, ?, ?)', file, ext === 'jpg' ? 'image/jpeg' : `image/${ext}`, req.body);
  res.json({ path: `/uploads/${file}` });
});

/* ---- inventory ---- */
api.get('/inventory', async (_req, res) => res.json(await all(`${LOW} ORDER BY p.name, p.rowid, v.position`)));
api.put('/inventory/:sku', async (req, res) => {
  const stock = int(req.body.stock, 'Stock', 0, 100000), low = int(req.body.low_stock_at, 'Alert level', 0, 100000);
  await tx(async () => await setChecked(req.params.sku, stock, low, req.body.stock_was));
  res.json({ ok: true });
});

/* ---- categories ---- */
api.get('/categories', async (_req, res) => res.json(await all('SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id AND p.archived = 0) AS products FROM categories c ORDER BY position, name')));
const catFields = b => [text(b.name, 'Name', 40), int(b.position, 'Position', 0, 999), flag(b.visible), b.cover ? okImage(b.cover) : null];
api.post('/categories', async (req, res) => {
  const f = catFields(req.body), id = slug(f[0]);
  if (!id) throw new HttpError(400, 'Use English letters or numbers in the name.');
  if (await get('SELECT 1 FROM categories WHERE id = ?', id)) throw new HttpError(409, 'A category with this name already exists.');
  await run('INSERT INTO categories (id, name, position, visible, cover) VALUES (?, ?, ?, ?, ?)', id, ...f);
  res.json({ id });
});
api.put('/categories/:id', async (req, res) => {
  const old = found(await get('SELECT * FROM categories WHERE id = ?', req.params.id));
  await run('UPDATE categories SET name = ?, position = ?, visible = ?, cover = ? WHERE id = ?', ...catFields(req.body), old.id);
  if (old.cover) await removeFile(old.cover);
  res.json({ ok: true });
});
api.delete('/categories/:id', async (req, res) => {
  const c = found(await get('SELECT * FROM categories WHERE id = ?', req.params.id));
  if (await get('SELECT 1 FROM products WHERE category_id = ? AND archived = 0', c.id)) throw new HttpError(409, 'Move or delete the items in this category first, or hide it instead.');
  if (await get('SELECT 1 FROM products WHERE category_id = ?', c.id)) throw new HttpError(409, 'Past orders or sales include items from this category, so it can only be hidden.');
  await run('DELETE FROM categories WHERE id = ?', c.id);
  if (c.cover) await removeFile(c.cover);
  res.json({ ok: true });
});

/* ---- item types, shown in the website's drop-down menu ---- */
api.get('/types', async (_req, res) => res.json(await all(`SELECT t.*, c.name AS category, (SELECT COUNT(*) FROM products p WHERE p.subcategory_id = t.id AND p.archived = 0) AS products
  FROM subcategories t JOIN categories c ON c.id = t.category_id ORDER BY c.position, c.name, t.position, t.name`)));
const typeFields = b => [text(b.name, 'Name', 40), int(b.position, 'Position', 0, 999), flag(b.visible)];
api.post('/types', async (req, res) => {
  const f = typeFields(req.body), cat = String(req.body.category_id);
  if (!await get('SELECT 1 FROM categories WHERE id = ?', cat)) throw new HttpError(400, 'Choose a category.');
  if (!slug(f[0])) throw new HttpError(400, 'Use English letters or numbers in the name.');
  const id = `${cat}-${slug(f[0])}`;
  if (await get('SELECT 1 FROM subcategories WHERE id = ?', id)) throw new HttpError(409, 'This category already has a type with that name.');
  await run('INSERT INTO subcategories (id, category_id, name, position, visible) VALUES (?, ?, ?, ?, ?)', id, cat, ...f);
  res.json({ id });
});
api.put('/types/:id', async (req, res) => { found((await run('UPDATE subcategories SET name = ?, position = ?, visible = ? WHERE id = ?', ...typeFields(req.body), req.params.id)).changes); res.json({ ok: true }); });
api.patch('/types/:id', async (req, res) => { found((await run('UPDATE subcategories SET visible = ? WHERE id = ?', flag(req.body.visible), req.params.id)).changes); res.json({ ok: true }); });
api.delete('/types/:id', async (req, res) => { found((await run('DELETE FROM subcategories WHERE id = ?', req.params.id)).changes); res.json({ ok: true }); }); // its items stay, without a type

/* ---- discounts ---- */
api.get('/discounts', async (_req, res) => res.json(await all(`SELECT d.*, COALESCE(c.name, p.name, 'Everything') AS target,
  (d.active = 1 AND (d.starts IS NULL OR d.starts <= unixepoch()) AND (d.ends IS NULL OR d.ends > unixepoch())) AS running
  FROM discounts d LEFT JOIN categories c ON c.id = d.category_id LEFT JOIN products p ON p.id = d.product_id ORDER BY d.created DESC`)));
const discountFields = async b => {
  const scope = ['all', 'category', 'product'].includes(b.scope) ? b.scope : 'all';
  const cat = scope === 'category' ? String(b.category_id) : null, prod = scope === 'product' ? String(b.product_id) : null;
  if (cat && !await get('SELECT 1 FROM categories WHERE id = ?', cat)) throw new HttpError(400, 'Choose a category.');
  if (prod && !await get('SELECT 1 FROM products WHERE id = ? AND archived = 0', prod)) throw new HttpError(400, 'Choose an item.');
  const time = v => v ? int(v, 'Date', 1, 1e11) : null;
  const starts = time(b.starts), ends = time(b.ends);
  if (starts && ends && ends <= starts) throw new HttpError(400, 'The end must be after the start.');
  return [text(b.name, 'Name'), int(b.percent, 'Discount percent', 1, 90), scope, cat, prod, starts, ends, flag(b.active)];
};
api.post('/discounts', async (req, res) => { await run('INSERT INTO discounts (id, name, percent, scope, category_id, product_id, starts, ends, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', newId('d_'), ...await discountFields(req.body)); res.json({ ok: true }); });
api.put('/discounts/:id', async (req, res) => { found((await run('UPDATE discounts SET name = ?, percent = ?, scope = ?, category_id = ?, product_id = ?, starts = ?, ends = ?, active = ? WHERE id = ?', ...await discountFields(req.body), req.params.id)).changes); res.json({ ok: true }); });
api.delete('/discounts/:id', async (req, res) => { found((await run('DELETE FROM discounts WHERE id = ?', req.params.id)).changes); res.json({ ok: true }); });

/* ---- orders, customers, wishlists ---- */
api.get('/orders', async (_req, res) => res.json((await all('SELECT o.*, (SELECT SUM(qty) FROM order_items i WHERE i.order_id = o.id) AS items FROM orders o ORDER BY created DESC LIMIT 1000')).map(shop.shown)));
api.get('/orders/:id', async (req, res) => {
  const o = found(await shop.getOrder(req.params.id));
  res.json({ ...shop.shown(o), statuses: shop.statusChoices(o) });
});
api.post('/orders/:id/status', async (req, res) => {
  const before = shop.shown(found(await get('SELECT * FROM orders WHERE id = ?', req.params.id)));
  await shop.setOrderStatus(before.id, req.body.status);
  if (before.status !== req.body.status) await sendNotice(before.email, `Order ${before.id}: ${req.body.status}`, `Hello ${before.recipient},\n\nYour Bansal Garments order ${before.id} is now: ${req.body.status}.${req.body.status === 'Ready to collect' ? '\n\nCollect it and pay at Bansal Garments, Main Bazaar, Farrukhnagar. We are open daily, 9 AM to 8 PM.' : ''}`);
  res.json({ ok: true });
});
api.get('/customers', async (_req, res) => res.json(await all(`SELECT c.*,
  (SELECT COUNT(*) FROM orders o WHERE o.customer_id = c.id) AS orders,
  (SELECT COALESCE(SUM(total), 0) FROM orders o WHERE o.customer_id = c.id AND status <> 'Cancelled') AS spent,
  (SELECT COUNT(*) FROM wishlist_items w WHERE w.customer_id = c.id) AS wishlist FROM customers c ORDER BY created DESC LIMIT 2000`)));
const WISHES = `SELECT w.created, w.customer_id, c.name AS customer, c.email, c.phone, p.id AS product_id, p.name FROM wishlist_items w
  JOIN customers c ON c.id = w.customer_id JOIN products p ON p.id = w.product_id`;
api.get('/customers/:id', async (req, res) => {
  const c = found(await get('SELECT * FROM customers WHERE id = ?', req.params.id));
  res.json({ ...c,
    orders: (await all('SELECT id, created, status, street, total FROM orders WHERE customer_id = ? ORDER BY created DESC', c.id)).map(shop.shown),
    wishlist: await all(`${WISHES} WHERE w.customer_id = ? ORDER BY w.created DESC`, c.id), cart: (await shop.cartOf(c.id)).lines,
    tickets: await all('SELECT id, subject, status, updated FROM support_tickets WHERE customer_id = ? ORDER BY updated DESC', c.id),
  });
});
api.get('/wishlists', async (_req, res) => res.json({
  popular: await all('SELECT p.id, p.name, COUNT(*) AS saves FROM wishlist_items w JOIN products p ON p.id = w.product_id GROUP BY p.id ORDER BY saves DESC, p.name LIMIT 10'),
  list: await all(`${WISHES} ORDER BY w.created DESC LIMIT 1000`),
}));

/* ---- support ---- */
api.get('/support', async (_req, res) => res.json(await all("SELECT * FROM support_tickets ORDER BY status = 'Open' DESC, updated DESC LIMIT 1000")));
api.get('/support/:id', async (req, res) => res.json({
  ...found(await get('SELECT * FROM support_tickets WHERE id = ?', req.params.id)),
  messages: await all('SELECT m.*, a.name AS admin FROM support_messages m LEFT JOIN admins a ON a.id = m.admin_id WHERE ticket_id = ? ORDER BY m.created, m.rowid', req.params.id),
}));
api.post('/support/:id/reply', async (req, res) => {
  const t = found(await get('SELECT * FROM support_tickets WHERE id = ?', req.params.id)), body = text(req.body.body, 'Reply', 2000);
  await tx(async () => {
    await run("INSERT INTO support_messages (id, ticket_id, sender, admin_id, body) VALUES (?, ?, 'admin', ?, ?)", newId('m_'), t.id, req.admin.id, body);
    await run("UPDATE support_tickets SET status = 'Answered', updated = unixepoch() WHERE id = ?", t.id);
  });
  await sendNotice(t.email, `Reply from Bansal Garments: ${t.subject}`, `Hello ${t.name},\n\n${body}\n\nYou can answer from the Customer support page on our website.`);
  res.json({ ok: true });
});
api.post('/support/:id/status', async (req, res) => {
  if (!['Open', 'Closed'].includes(req.body.status)) throw new HttpError(400, 'Unknown status.');
  found((await run('UPDATE support_tickets SET status = ?, updated = unixepoch() WHERE id = ?', req.body.status, req.params.id)).changes);
  res.json({ ok: true });
});

/* ---- website visibility and settings ---- */
api.get('/website', async (_req, res) => res.json({
  sections: await all('SELECT * FROM site_sections ORDER BY position'), categories: await all('SELECT id, name, visible FROM categories ORDER BY position, name'),
  settings: { announcement: await setting('announcement'), alert_email: await setting('alert_email') }, mailReady,
}));
api.patch('/website/:kind/:id', async (req, res) => {
  const table = { sections: 'site_sections', categories: 'categories' }[req.params.kind];
  if (!table) throw new HttpError(404, 'Not found.');
  found((await run(`UPDATE ${table} SET visible = ? WHERE id = ?`, flag(req.body.visible), req.params.id)).changes);
  res.json({ ok: true });
});
api.put('/settings', owner, async (req, res) => {
  const b = req.body, mail = b.alert_email ? auth.normEmail(b.alert_email) : '';
  await setSetting('announcement', String(b.announcement ?? '').trim().slice(0, 160));
  await setSetting('alert_email', mail);
  res.json({ ok: true });
});

/* ---- admins (owner only) ---- */
api.get('/admins', owner, async (_req, res) => res.json(await all('SELECT id, created, name, email, phone, role, active FROM admins ORDER BY created')));
const role = r => r === 'owner' ? 'owner' : 'staff';
api.post('/admins', owner, async (req, res) => res.json({ id: await addAdmin(req.body, role(req.body.role)) }));
api.put('/admins/:id', owner, async (req, res) => {
  const a = found(await get('SELECT * FROM admins WHERE id = ?', req.params.id)), f = adminFields({ ...req.body, id: a.id });
  const hash = req.body.password ? await auth.hashPassword(req.body.password) : a.password_hash;
  if (await get('SELECT 1 FROM admins WHERE email = ? AND id <> ?', f.email, a.id)) throw new HttpError(409, 'That email is already used.');
  await tx(async () => {
    await run('UPDATE admins SET name = ?, email = ?, phone = ?, role = ?, active = ?, password_hash = ? WHERE id = ?', f.name, f.email, f.phone, role(req.body.role), flag(req.body.active), hash, a.id);
    if (!await get("SELECT 1 FROM admins WHERE role = 'owner' AND active = 1")) throw new HttpError(409, 'There must be at least one active owner.');
    if (req.body.password || !req.body.active) await run('DELETE FROM sessions WHERE admin_id = ?', a.id);
  });
  if (req.body.password && a.id === req.admin.id) await auth.startSession(req, res, 'bg_admin', 'admin_id', a.id);
  res.json({ ok: true });
});
api.post('/password', async (req, res) => {
  await auth.limit('admin-pw:' + req.admin.id, 10, 900);
  const a = await get('SELECT password_hash FROM admins WHERE id = ?', req.admin.id);
  if (!await auth.checkPassword(req.body.current, a.password_hash)) throw new HttpError(400, 'Your current password is not right.');
  const hash = await auth.hashPassword(req.body.password);
  await run('UPDATE admins SET password_hash = ? WHERE id = ?', hash, req.admin.id);
  await run('DELETE FROM sessions WHERE admin_id = ?', req.admin.id);
  await auth.startSession(req, res, 'bg_admin', 'admin_id', req.admin.id);
  res.json({ ok: true });
});

/* ---- database viewer (owner only, read only) ---- */
const SECRET = new Set(['password_hash', 'code_hash', 'token_hash']);
const tables = async () => await all("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
api.get('/database', owner, async (_req, res) => res.json(await Promise.all((await tables()).map(async t => ({ name: t.name, rows: (await get(`SELECT COUNT(*) n FROM "${t.name}"`)).n })))));
api.get('/backup', owner, async (_req, res) => {
  const out = {};
  for (const { name } of await tables()) {
    if (['sessions', 'otp_codes', 'rate_limits', 'uploads'].includes(name)) continue;
    out[name] = (await all(`SELECT * FROM "${name}"`)).map(({ password_hash, ...r }) => r);
  }
  res.attachment(`bansal-garments-${new Date().toISOString().slice(0, 10)}.json`).send(JSON.stringify(out, null, 1));
});
api.get('/database/:table', owner, async (req, res) => {
  const t = found((await tables()).find(x => x.name === req.params.table)).name;
  const fks = Object.fromEntries((await all(`SELECT * FROM pragma_foreign_key_list('${t}')`)).map(f => [f.from, `${f.table}.${f.to}`]));
  const uniq = {};
  for (const i of await all(`SELECT * FROM pragma_index_list('${t}')`)) if (i.origin !== 'pk') {
    const cols = (await all(`SELECT * FROM pragma_index_info('${i.name}')`)).map(c => c.name);
    for (const c of cols) (uniq[c] ??= []).push((i.unique ? 'unique: ' : '') + cols.join(', '));
  }
  res.json({
    name: t,
    columns: (await all(`SELECT * FROM pragma_table_info('${t}')`)).map(c => ({ n: c.cid + 1, name: c.name, type: c.type, nullable: !c.notnull, default: c.dflt_value, pk: c.pk > 0, references: fks[c.name], index: uniq[c.name]?.join('; ') })),
    rows: (await all(`SELECT * FROM "${t}" ORDER BY rowid DESC LIMIT 100`)).map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, SECRET.has(k) ? '(hidden)' : v instanceof ArrayBuffer ? '(photo)' : v]))),
  });
});
