// Admin portal API. Every route after the login block needs an active admin session.
import express, { Router } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { randomInt } from 'node:crypto';
import { all, get, run, tx, newId, setting, setSetting, HttpError, ROOT, UPLOAD_DIR } from './db.js';
import * as auth from './auth.js';
import * as shop from './shop.js';
import { text } from './store.js';
import { sendNotice, mailReady } from './mailer.js';

export const admin = Router();
const noAdmins = () => !get('SELECT 1 FROM admins');
const setupCode = String(randomInt(10000000, 100000000));
export const printSetupCode = () => { if (noAdmins()) console.log(`\nNo admin yet. Open the admin portal and use this setup code: ${setupCode}\n`); };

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

admin.get('/', (_req, res) => res.set('Cache-Control', 'no-cache').sendFile(path.join(ROOT, 'public/admin/index.html')));

/* ---- login ---- */
admin.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
const adminFields = b => {
  const id = String(b.id ?? '').trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,30}$/.test(id)) throw new HttpError(400, 'Admin ID needs 3 to 30 letters, numbers, dots or dashes.');
  return { id, name: text(b.name, 'Name'), email: auth.normEmail(b.email), phone: b.phone ? text(b.phone, 'Phone', 20) : null };
};
const addAdmin = async (b, role) => {
  const f = adminFields(b), hash = await auth.hashPassword(b.password);
  if (get('SELECT 1 FROM admins WHERE id = ? OR email = ?', f.id, f.email)) throw new HttpError(409, 'That admin ID or email is already used.');
  run('INSERT INTO admins (id, name, email, phone, password_hash, role) VALUES (?, ?, ?, ?, ?, ?)', f.id, f.name, f.email, f.phone, hash, role);
  return f.id;
};
admin.get('/api/me', (req, res) => res.json({ admin: auth.loadAdmin(req) || null, setup: noAdmins() }));
admin.post('/api/setup', async (req, res) => {
  auth.limit('setup:' + req.ip, 10, 900);
  if (!noAdmins()) throw new HttpError(403, 'Setup is already done. Please log in.');
  if (String(req.body.code).trim() !== setupCode) throw new HttpError(403, 'Wrong setup code. It is printed in the window where the server is running.');
  const id = await addAdmin(req.body, 'owner');
  if (!setting('alert_email')) setSetting('alert_email', auth.normEmail(req.body.email));
  auth.startSession(req, res, 'bg_admin', 'admin_id', id);
  res.json({ ok: true });
});
admin.post('/api/login', async (req, res) => {
  const id = String(req.body.id ?? '').trim().toLowerCase();
  auth.limit('admin-ip:' + req.ip, 20, 900);
  auth.limit('admin-id:' + id, 10, 900);
  const a = get('SELECT * FROM admins WHERE id = ? AND active = 1', id);
  if (!await auth.checkPassword(req.body.password, a?.password_hash)) throw new HttpError(401, 'Wrong admin ID or password.');
  auth.startSession(req, res, 'bg_admin', 'admin_id', a.id);
  res.json({ ok: true });
});
admin.post('/api/logout', (req, res) => { auth.endSession(req, res, 'bg_admin'); res.json({ ok: true }); });

const api = Router();
admin.use('/api', (req, _res, next) => {
  req.admin = auth.loadAdmin(req);
  if (!req.admin) throw new HttpError(401, 'Please log in.');
  next();
}, api);
const owner = (req, _res, next) => { if (req.admin.role !== 'owner') throw new HttpError(403, 'Only an owner can do this.'); next(); };

/* ---- dashboard and notifications ---- */
const LOW = `SELECT v.sku, p.id AS product_id, p.name, c.name AS category, v.size, v.color, n.stock, n.low_stock_at, n.updated FROM inventory n
  JOIN variants v USING (sku) JOIN products p ON p.id = v.product_id JOIN categories c ON c.id = p.category_id WHERE p.archived = 0`;
api.get('/dashboard', (_req, res) => res.json({
  open: get("SELECT COUNT(*) n FROM orders WHERE status NOT IN ('Delivered','Cancelled')").n,
  sales: get("SELECT COALESCE(SUM(total), 0) n FROM orders WHERE status <> 'Cancelled' AND created > unixepoch() - 2592000").n,
  tickets: get("SELECT COUNT(*) n FROM support_tickets WHERE status = 'Open'").n,
  customers: get('SELECT COUNT(*) n FROM customers WHERE verified = 1').n,
  low: all(`${LOW} AND n.stock <= n.low_stock_at ORDER BY n.stock, p.name LIMIT 10`),
  recent: all('SELECT id, created, recipient, status, total FROM orders ORDER BY created DESC LIMIT 8'),
  sample: setting('sample_data') === '1', mailReady,
}));
api.post('/sample-ok', (_req, res) => { setSetting('sample_data', '0'); res.json({ ok: true }); });
api.get('/notifications', (_req, res) => res.json({
  unread: get('SELECT COUNT(*) n FROM notifications WHERE read = 0').n,
  list: all('SELECT * FROM notifications ORDER BY created DESC, rowid DESC LIMIT 100'),
}));
api.post('/notifications/read', (_req, res) => { run('UPDATE notifications SET read = 1 WHERE read = 0'); res.json({ ok: true }); });

/* ---- products ---- */
api.get('/products', (_req, res) => res.json(shop.adminProducts()));
api.get('/products/:id', (req, res) => res.json(found(shop.getProduct(req.params.id, { live: false }))));
const removeFile = p => { if (p.startsWith('/uploads/') && !get('SELECT 1 FROM product_images WHERE path = ?', p) && !get('SELECT 1 FROM categories WHERE cover = ?', p)) fs.rmSync(path.join(UPLOAD_DIR, path.basename(p)), { force: true }); };
const okImage = p => {
  if (typeof p !== 'string' || !/^\/(uploads|images)\/[\w.-]+$/.test(p)) throw new HttpError(400, 'That photo could not be used.');
  return p;
};
function saveProduct(id, b) {
  const name = text(b.name, 'Name'), price = paise(b.price, 'price'), desc = String(b.description ?? '').trim().slice(0, 3000);
  if (!get('SELECT 1 FROM categories WHERE id = ?', String(b.category_id))) throw new HttpError(400, 'Choose a category.');
  const type = b.subcategory_id ? String(b.subcategory_id) : null;
  if (type && !get('SELECT 1 FROM subcategories WHERE id = ? AND category_id = ?', type, b.category_id)) throw new HttpError(400, 'That type belongs to another category. Choose the type again.');
  const images = (Array.isArray(b.images) ? b.images : []).slice(0, 10).map(okImage);
  const rows = (Array.isArray(b.variants) ? b.variants : []).map(v => ({
    sku: v.sku ? String(v.sku) : null, size: text(v.size, 'Size', 30), color: text(v.color, 'Colour', 40),
    stock: int(v.stock, 'Stock', 0, 100000), low: int(v.low_stock_at, 'Alert level', 0, 100000),
  }));
  if (!rows.length) throw new HttpError(400, 'Add at least one size.');
  if (new Set(rows.map(r => `${r.size}|${r.color}`.toLowerCase())).size < rows.length) throw new HttpError(400, 'The same size and colour is listed twice.');
  const isNew = !id;
  let oldImages = [];
  tx(() => {
    if (isNew) {
      id = newId('p_');
      run('INSERT INTO products (id, category_id, subcategory_id, name, description, price, visible) VALUES (?, ?, ?, ?, ?, ?, ?)', id, b.category_id, type, name, desc, price, flag(b.visible));
    } else run('UPDATE products SET category_id = ?, subcategory_id = ?, name = ?, description = ?, price = ?, visible = ? WHERE id = ?', b.category_id, type, name, desc, price, flag(b.visible), id);

    oldImages = all('SELECT path FROM product_images WHERE product_id = ?', id).map(i => i.path);
    run('DELETE FROM product_images WHERE product_id = ?', id);
    images.forEach((p, i) => run('INSERT INTO product_images (id, product_id, path, position) VALUES (?, ?, ?, ?)', newId('i_'), id, p, i));

    const old = all('SELECT sku, size FROM variants WHERE product_id = ?', id);
    for (const r of rows) if (r.sku && !old.some(o => o.sku === r.sku)) throw new HttpError(409, 'The sizes changed in another window. Reload and try again.');
    for (const o of old) if (!rows.some(r => r.sku === o.sku)) {
      if (get('SELECT 1 FROM order_items WHERE sku = ?', o.sku)) throw new HttpError(409, `Size ${o.size} is part of past orders, so it can't be removed. Set its stock to 0 instead.`);
      run('DELETE FROM variants WHERE sku = ?', o.sku);
    }
    // Park existing sizes first so two of them can swap names without clashing.
    run("UPDATE variants SET size = size || '~' || sku WHERE product_id = ?", id);
    rows.forEach((r, i) => {
      if (r.sku) {
        run('UPDATE variants SET size = ?, color = ?, position = ? WHERE sku = ?', r.size, r.color, i, r.sku);
        // Orders may have come in while the form was open: only touch stock the admin really edited.
        const v = b.variants[i], cur = get('SELECT stock FROM inventory WHERE sku = ?', r.sku).stock;
        setChecked(r.sku, r.stock === Number(v.stock_was) ? cur : r.stock, r.low, v.stock_was);
      } else {
        const sku = `BG-${newId().slice(0, 6).toUpperCase()}-${r.size.replace(/[^\w-]/g, '')}`;
        run('INSERT INTO variants (sku, product_id, size, color, position) VALUES (?, ?, ?, ?, ?)', sku, id, r.size, r.color, i);
        run('INSERT INTO inventory (sku, stock, low_stock_at) VALUES (?, ?, ?)', sku, r.stock, r.low);
      }
    });
  });
  oldImages.forEach(removeFile);
  return id;
}
// Refuse to overwrite stock that changed since the admin loaded the page.
function setChecked(sku, stock, low, was) {
  const cur = found(get('SELECT stock FROM inventory WHERE sku = ?', sku)).stock;
  if (stock !== cur && was != null && Number(was) !== cur) throw new HttpError(409, `Stock changed to ${cur} while you were editing, probably from an order. Reload and try again.`);
  shop.setStock(sku, stock, low);
}
api.post('/products', (req, res) => res.json({ id: saveProduct(null, req.body) }));
api.put('/products/:id', (req, res) => { found(shop.getProduct(req.params.id, { live: false })); res.json({ id: saveProduct(req.params.id, req.body) }); });
api.patch('/products/:id', (req, res) => { found(run('UPDATE products SET visible = ? WHERE id = ?', flag(req.body.visible), req.params.id).changes); res.json({ ok: true }); });
api.delete('/products/:id', (req, res) => {
  const p = found(shop.getProduct(req.params.id, { live: false }));
  if (get('SELECT 1 FROM order_items JOIN variants USING (sku) WHERE product_id = ?', p.id)) {
    run('UPDATE products SET archived = 1, visible = 0 WHERE id = ?', p.id); // past orders still need it
  } else {
    run('DELETE FROM products WHERE id = ?', p.id);
    p.images.forEach(i => removeFile(i.path));
  }
  res.json({ ok: true });
});

const TYPES = [
  ['jpg', b => b.readUIntBE(0, 3) === 0xffd8ff],
  ['png', b => b.readUInt32BE(0) === 0x89504e47],
  ['webp', b => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP'],
];
api.post('/upload', express.raw({ type: 'image/*', limit: '8mb' }), (req, res) => {
  const ext = Buffer.isBuffer(req.body) && req.body.length > 12 && TYPES.find(([, t]) => t(req.body))?.[0];
  if (!ext) throw new HttpError(400, 'Use a JPG, PNG or WebP photo.');
  const file = `${newId()}.${ext}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, file), req.body);
  res.json({ path: `/uploads/${file}` });
});

/* ---- inventory ---- */
api.get('/inventory', (_req, res) => res.json(all(`${LOW} ORDER BY p.name, p.rowid, v.position`)));
api.put('/inventory/:sku', (req, res) => {
  const stock = int(req.body.stock, 'Stock', 0, 100000), low = int(req.body.low_stock_at, 'Alert level', 0, 100000);
  tx(() => setChecked(req.params.sku, stock, low, req.body.stock_was));
  res.json({ ok: true });
});

/* ---- categories ---- */
api.get('/categories', (_req, res) => res.json(all('SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id AND p.archived = 0) AS products FROM categories c ORDER BY position, name')));
const catFields = b => [text(b.name, 'Name', 40), int(b.position, 'Position', 0, 999), flag(b.visible), b.cover ? okImage(b.cover) : null];
api.post('/categories', (req, res) => {
  const f = catFields(req.body), id = slug(f[0]);
  if (!id) throw new HttpError(400, 'Use English letters or numbers in the name.');
  if (get('SELECT 1 FROM categories WHERE id = ?', id)) throw new HttpError(409, 'A category with this name already exists.');
  run('INSERT INTO categories (id, name, position, visible, cover) VALUES (?, ?, ?, ?, ?)', id, ...f);
  res.json({ id });
});
api.put('/categories/:id', (req, res) => {
  const old = found(get('SELECT * FROM categories WHERE id = ?', req.params.id));
  run('UPDATE categories SET name = ?, position = ?, visible = ?, cover = ? WHERE id = ?', ...catFields(req.body), old.id);
  if (old.cover) removeFile(old.cover);
  res.json({ ok: true });
});
api.delete('/categories/:id', (req, res) => {
  const c = found(get('SELECT * FROM categories WHERE id = ?', req.params.id));
  if (get('SELECT 1 FROM products WHERE category_id = ? AND archived = 0', c.id)) throw new HttpError(409, 'Move or delete the items in this category first, or hide it instead.');
  if (get('SELECT 1 FROM products WHERE category_id = ?', c.id)) throw new HttpError(409, 'Past orders include items from this category, so it can only be hidden.');
  run('DELETE FROM categories WHERE id = ?', c.id);
  if (c.cover) removeFile(c.cover);
  res.json({ ok: true });
});

/* ---- item types, shown in the website's drop-down menu ---- */
api.get('/types', (_req, res) => res.json(all(`SELECT t.*, c.name AS category, (SELECT COUNT(*) FROM products p WHERE p.subcategory_id = t.id AND p.archived = 0) AS products
  FROM subcategories t JOIN categories c ON c.id = t.category_id ORDER BY c.position, c.name, t.position, t.name`)));
const typeFields = b => [text(b.name, 'Name', 40), int(b.position, 'Position', 0, 999), flag(b.visible)];
api.post('/types', (req, res) => {
  const f = typeFields(req.body), cat = String(req.body.category_id);
  if (!get('SELECT 1 FROM categories WHERE id = ?', cat)) throw new HttpError(400, 'Choose a category.');
  if (!slug(f[0])) throw new HttpError(400, 'Use English letters or numbers in the name.');
  const id = `${cat}-${slug(f[0])}`;
  if (get('SELECT 1 FROM subcategories WHERE id = ?', id)) throw new HttpError(409, 'This category already has a type with that name.');
  run('INSERT INTO subcategories (id, category_id, name, position, visible) VALUES (?, ?, ?, ?, ?)', id, cat, ...f);
  res.json({ id });
});
api.put('/types/:id', (req, res) => { found(run('UPDATE subcategories SET name = ?, position = ?, visible = ? WHERE id = ?', ...typeFields(req.body), req.params.id).changes); res.json({ ok: true }); });
api.patch('/types/:id', (req, res) => { found(run('UPDATE subcategories SET visible = ? WHERE id = ?', flag(req.body.visible), req.params.id).changes); res.json({ ok: true }); });
api.delete('/types/:id', (req, res) => { found(run('DELETE FROM subcategories WHERE id = ?', req.params.id).changes); res.json({ ok: true }); }); // its items stay, without a type

/* ---- discounts ---- */
api.get('/discounts', (_req, res) => res.json(all(`SELECT d.*, COALESCE(c.name, p.name, 'Everything') AS target,
  (d.active = 1 AND (d.starts IS NULL OR d.starts <= unixepoch()) AND (d.ends IS NULL OR d.ends > unixepoch())) AS running
  FROM discounts d LEFT JOIN categories c ON c.id = d.category_id LEFT JOIN products p ON p.id = d.product_id ORDER BY d.created DESC`)));
const discountFields = b => {
  const scope = ['all', 'category', 'product'].includes(b.scope) ? b.scope : 'all';
  const cat = scope === 'category' ? String(b.category_id) : null, prod = scope === 'product' ? String(b.product_id) : null;
  if (cat && !get('SELECT 1 FROM categories WHERE id = ?', cat)) throw new HttpError(400, 'Choose a category.');
  if (prod && !get('SELECT 1 FROM products WHERE id = ? AND archived = 0', prod)) throw new HttpError(400, 'Choose an item.');
  const time = v => v ? int(v, 'Date', 1, 1e11) : null;
  const starts = time(b.starts), ends = time(b.ends);
  if (starts && ends && ends <= starts) throw new HttpError(400, 'The end must be after the start.');
  return [text(b.name, 'Name'), int(b.percent, 'Discount percent', 1, 90), scope, cat, prod, starts, ends, flag(b.active)];
};
api.post('/discounts', (req, res) => { run('INSERT INTO discounts (id, name, percent, scope, category_id, product_id, starts, ends, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', newId('d_'), ...discountFields(req.body)); res.json({ ok: true }); });
api.put('/discounts/:id', (req, res) => { found(run('UPDATE discounts SET name = ?, percent = ?, scope = ?, category_id = ?, product_id = ?, starts = ?, ends = ?, active = ? WHERE id = ?', ...discountFields(req.body), req.params.id).changes); res.json({ ok: true }); });
api.delete('/discounts/:id', (req, res) => { found(run('DELETE FROM discounts WHERE id = ?', req.params.id).changes); res.json({ ok: true }); });

/* ---- orders, customers, wishlists ---- */
api.get('/orders', (_req, res) => res.json(all('SELECT o.*, (SELECT SUM(qty) FROM order_items i WHERE i.order_id = o.id) AS items FROM orders o ORDER BY created DESC LIMIT 1000')));
api.get('/orders/:id', (req, res) => res.json({ ...found(shop.getOrder(req.params.id)), statuses: shop.STATUSES }));
api.post('/orders/:id/status', (req, res) => {
  const before = found(get('SELECT * FROM orders WHERE id = ?', req.params.id));
  shop.setOrderStatus(before.id, req.body.status);
  if (before.status !== req.body.status) sendNotice(before.email, `Order ${before.id}: ${req.body.status}`, `Hello ${before.recipient},\n\nYour Bansal Garments order ${before.id} is now: ${req.body.status}.`);
  res.json({ ok: true });
});
api.get('/customers', (_req, res) => res.json(all(`SELECT c.*,
  (SELECT COUNT(*) FROM orders o WHERE o.customer_id = c.id) AS orders,
  (SELECT COALESCE(SUM(total), 0) FROM orders o WHERE o.customer_id = c.id AND status <> 'Cancelled') AS spent,
  (SELECT COUNT(*) FROM wishlist_items w WHERE w.customer_id = c.id) AS wishlist FROM customers c ORDER BY created DESC LIMIT 2000`)));
const WISHES = `SELECT w.created, w.customer_id, c.name AS customer, c.email, c.phone, p.id AS product_id, p.name FROM wishlist_items w
  JOIN customers c ON c.id = w.customer_id JOIN products p ON p.id = w.product_id`;
api.get('/customers/:id', (req, res) => {
  const c = found(get('SELECT * FROM customers WHERE id = ?', req.params.id));
  res.json({ ...c,
    orders: all('SELECT id, created, status, total FROM orders WHERE customer_id = ? ORDER BY created DESC', c.id),
    wishlist: all(`${WISHES} WHERE w.customer_id = ? ORDER BY w.created DESC`, c.id), cart: shop.cartOf(c.id).lines,
    tickets: all('SELECT id, subject, status, updated FROM support_tickets WHERE customer_id = ? ORDER BY updated DESC', c.id),
  });
});
api.get('/wishlists', (_req, res) => res.json({
  popular: all('SELECT p.id, p.name, COUNT(*) AS saves FROM wishlist_items w JOIN products p ON p.id = w.product_id GROUP BY p.id ORDER BY saves DESC, p.name LIMIT 10'),
  list: all(`${WISHES} ORDER BY w.created DESC LIMIT 1000`),
}));

/* ---- support ---- */
api.get('/support', (_req, res) => res.json(all("SELECT * FROM support_tickets ORDER BY status = 'Open' DESC, updated DESC LIMIT 1000")));
api.get('/support/:id', (req, res) => res.json({
  ...found(get('SELECT * FROM support_tickets WHERE id = ?', req.params.id)),
  messages: all('SELECT m.*, a.name AS admin FROM support_messages m LEFT JOIN admins a ON a.id = m.admin_id WHERE ticket_id = ? ORDER BY m.created, m.rowid', req.params.id),
}));
api.post('/support/:id/reply', (req, res) => {
  const t = found(get('SELECT * FROM support_tickets WHERE id = ?', req.params.id)), body = text(req.body.body, 'Reply', 2000);
  tx(() => {
    run("INSERT INTO support_messages (id, ticket_id, sender, admin_id, body) VALUES (?, ?, 'admin', ?, ?)", newId('m_'), t.id, req.admin.id, body);
    run("UPDATE support_tickets SET status = 'Answered', updated = unixepoch() WHERE id = ?", t.id);
  });
  sendNotice(t.email, `Reply from Bansal Garments: ${t.subject}`, `Hello ${t.name},\n\n${body}\n\nYou can answer from the Customer support page on our website.`);
  res.json({ ok: true });
});
api.post('/support/:id/status', (req, res) => {
  if (!['Open', 'Closed'].includes(req.body.status)) throw new HttpError(400, 'Unknown status.');
  found(run('UPDATE support_tickets SET status = ?, updated = unixepoch() WHERE id = ?', req.body.status, req.params.id).changes);
  res.json({ ok: true });
});

/* ---- website visibility and settings ---- */
api.get('/website', (_req, res) => res.json({
  sections: all('SELECT * FROM site_sections ORDER BY position'), categories: all('SELECT id, name, visible FROM categories ORDER BY position, name'),
  settings: { announcement: setting('announcement'), shipping_fee: setting('shipping_fee'), alert_email: setting('alert_email') }, mailReady,
}));
api.patch('/website/:kind/:id', (req, res) => {
  const table = { sections: 'site_sections', categories: 'categories' }[req.params.kind];
  if (!table) throw new HttpError(404, 'Not found.');
  found(run(`UPDATE ${table} SET visible = ? WHERE id = ?`, flag(req.body.visible), req.params.id).changes);
  res.json({ ok: true });
});
api.put('/settings', owner, (req, res) => {
  const b = req.body, fee = paise(b.shipping_fee, 'delivery charge', 0), mail = b.alert_email ? auth.normEmail(b.alert_email) : '';
  setSetting('announcement', String(b.announcement ?? '').trim().slice(0, 160));
  setSetting('shipping_fee', fee);
  setSetting('alert_email', mail);
  res.json({ ok: true });
});

/* ---- admins (owner only) ---- */
api.get('/admins', owner, (_req, res) => res.json(all('SELECT id, created, name, email, phone, role, active FROM admins ORDER BY created')));
const role = r => r === 'owner' ? 'owner' : 'staff';
api.post('/admins', owner, async (req, res) => res.json({ id: await addAdmin(req.body, role(req.body.role)) }));
api.put('/admins/:id', owner, async (req, res) => {
  const a = found(get('SELECT * FROM admins WHERE id = ?', req.params.id)), f = adminFields({ ...req.body, id: a.id });
  const hash = req.body.password ? await auth.hashPassword(req.body.password) : a.password_hash;
  if (get('SELECT 1 FROM admins WHERE email = ? AND id <> ?', f.email, a.id)) throw new HttpError(409, 'That email is already used.');
  tx(() => {
    run('UPDATE admins SET name = ?, email = ?, phone = ?, role = ?, active = ?, password_hash = ? WHERE id = ?', f.name, f.email, f.phone, role(req.body.role), flag(req.body.active), hash, a.id);
    if (!get("SELECT 1 FROM admins WHERE role = 'owner' AND active = 1")) throw new HttpError(409, 'There must be at least one active owner.');
    if (req.body.password || !req.body.active) run('DELETE FROM sessions WHERE admin_id = ?', a.id);
  });
  if (req.body.password && a.id === req.admin.id) auth.startSession(req, res, 'bg_admin', 'admin_id', a.id);
  res.json({ ok: true });
});
api.post('/password', async (req, res) => {
  auth.limit('admin-pw:' + req.admin.id, 10, 900);
  const a = get('SELECT password_hash FROM admins WHERE id = ?', req.admin.id);
  if (!await auth.checkPassword(req.body.current, a.password_hash)) throw new HttpError(400, 'Your current password is not right.');
  const hash = await auth.hashPassword(req.body.password);
  run('UPDATE admins SET password_hash = ? WHERE id = ?', hash, req.admin.id);
  run('DELETE FROM sessions WHERE admin_id = ?', req.admin.id);
  auth.startSession(req, res, 'bg_admin', 'admin_id', req.admin.id);
  res.json({ ok: true });
});

/* ---- database viewer (owner only, read only) ---- */
const SECRET = new Set(['password_hash', 'code_hash', 'token_hash']);
const tables = () => all("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
api.get('/database', owner, (_req, res) => res.json(tables().map(t => ({ name: t.name, rows: get(`SELECT COUNT(*) n FROM "${t.name}"`).n }))));
api.get('/database/:table', owner, (req, res) => {
  const t = found(tables().find(x => x.name === req.params.table)).name;
  const fks = Object.fromEntries(all(`PRAGMA foreign_key_list("${t}")`).map(f => [f.from, `${f.table}.${f.to}`]));
  const uniq = {};
  for (const i of all(`PRAGMA index_list("${t}")`)) if (i.origin !== 'pk') {
    const cols = all(`PRAGMA index_info("${i.name}")`).map(c => c.name);
    for (const c of cols) (uniq[c] ??= []).push((i.unique ? 'unique: ' : '') + cols.join(', '));
  }
  res.json({
    name: t,
    columns: all(`PRAGMA table_info("${t}")`).map(c => ({ n: c.cid + 1, name: c.name, type: c.type, nullable: !c.notnull, default: c.dflt_value, pk: c.pk > 0, references: fks[c.name], index: uniq[c.name]?.join('; ') })),
    rows: all(`SELECT * FROM "${t}" ORDER BY rowid DESC LIMIT 100`).map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, SECRET.has(k) ? '(hidden)' : v]))),
  });
});
