// Database: Turso (hosted SQLite) when TURSO_DATABASE_URL is set, otherwise the file data/shop.db.
// Conventions: ids are TEXT, times are unix seconds (UTC), money is INTEGER paise (Rs 1 = 100).
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { seed, seedTypes } from './seed.js';

const remote = process.env.TURSO_DATABASE_URL;
// The web client is plain JavaScript. The other one needs a program file per system, which only local files require.
const { createClient } = await (remote ? import('@libsql/client/web') : import('@libsql/client'));
function localUrl() {
  const dir = path.resolve(process.env.DATA_DIR || 'data');
  fs.mkdirSync(dir, { recursive: true });
  return pathToFileURL(path.join(dir, 'shop.db')).href.replace('file:///', 'file:');
}
const client = createClient({ url: remote || localUrl(), authToken: process.env.TURSO_AUTH_TOKEN, intMode: 'number' });

const SCHEMA = `
CREATE TABLE IF NOT EXISTS admins (
  id TEXT NOT NULL PRIMARY KEY,
  created INTEGER NOT NULL DEFAULT (unixepoch()),
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('owner','staff')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1))
);
CREATE TABLE IF NOT EXISTS categories (
  id TEXT NOT NULL PRIMARY KEY,
  name TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  visible INTEGER NOT NULL DEFAULT 1 CHECK (visible IN (0,1)),
  cover TEXT
);
CREATE TABLE IF NOT EXISTS subcategories (
  id TEXT NOT NULL PRIMARY KEY,
  category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  visible INTEGER NOT NULL DEFAULT 1 CHECK (visible IN (0,1))
);
CREATE TABLE IF NOT EXISTS products (
  id TEXT NOT NULL PRIMARY KEY,
  created INTEGER NOT NULL DEFAULT (unixepoch()),
  category_id TEXT NOT NULL REFERENCES categories(id),
  subcategory_id TEXT REFERENCES subcategories(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price INTEGER NOT NULL CHECK (price > 0),
  visible INTEGER NOT NULL DEFAULT 1 CHECK (visible IN (0,1)),
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0,1)),
  style_id TEXT -- shared by the colours of one item: the id of the first colour. Empty means it has no other colours.
);
CREATE INDEX IF NOT EXISTS products_category ON products(category_id, created);
CREATE TABLE IF NOT EXISTS product_images (
  id TEXT NOT NULL PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS product_images_product ON product_images(product_id, position);
CREATE TABLE IF NOT EXISTS variants (
  sku TEXT NOT NULL PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  size TEXT NOT NULL,
  color TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  UNIQUE (product_id, size, color)
);
CREATE TABLE IF NOT EXISTS inventory (
  sku TEXT NOT NULL PRIMARY KEY REFERENCES variants(sku) ON DELETE CASCADE,
  stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
  low_stock_at INTEGER NOT NULL DEFAULT 3 CHECK (low_stock_at >= 0),
  updated INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE TABLE IF NOT EXISTS discounts (
  id TEXT NOT NULL PRIMARY KEY,
  created INTEGER NOT NULL DEFAULT (unixepoch()),
  name TEXT NOT NULL,
  percent INTEGER NOT NULL CHECK (percent BETWEEN 1 AND 90),
  scope TEXT NOT NULL CHECK (scope IN ('all','category','product')),
  category_id TEXT REFERENCES categories(id) ON DELETE CASCADE,
  product_id TEXT REFERENCES products(id) ON DELETE CASCADE,
  starts INTEGER,
  ends INTEGER,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1))
);
CREATE TABLE IF NOT EXISTS customers (
  id TEXT NOT NULL PRIMARY KEY,
  created INTEGER NOT NULL DEFAULT (unixepoch()),
  name TEXT,
  email TEXT UNIQUE,
  phone TEXT,
  verified INTEGER NOT NULL DEFAULT 0 CHECK (verified IN (0,1))
);
CREATE TABLE IF NOT EXISTS cart_items (
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  sku TEXT NOT NULL REFERENCES variants(sku) ON DELETE CASCADE,
  qty INTEGER NOT NULL CHECK (qty > 0),
  created INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (customer_id, sku)
);
CREATE TABLE IF NOT EXISTS wishlist_items (
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  created INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (customer_id, product_id)
);
CREATE TABLE IF NOT EXISTS orders (
  id TEXT NOT NULL PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  created INTEGER NOT NULL DEFAULT (unixepoch()),
  status TEXT NOT NULL DEFAULT 'Received'
    CHECK (status IN ('Received','Ready to Ship','Shipped','On Transit','Delivered','Cancelled')),
  currency TEXT NOT NULL DEFAULT 'INR',
  subtotal INTEGER NOT NULL,
  shipping INTEGER NOT NULL,
  tax INTEGER NOT NULL,
  discount INTEGER NOT NULL,
  total INTEGER NOT NULL CHECK (total = subtotal + shipping + tax - discount),
  email TEXT NOT NULL,
  phone TEXT NOT NULL,
  recipient TEXT NOT NULL,
  street TEXT NOT NULL,
  city TEXT NOT NULL,
  state TEXT NOT NULL,
  zip TEXT NOT NULL,
  payment TEXT NOT NULL DEFAULT 'Cash on delivery'
);
CREATE INDEX IF NOT EXISTS orders_customer ON orders(customer_id, created);
CREATE TABLE IF NOT EXISTS order_items (
  id TEXT NOT NULL PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id),
  sku TEXT NOT NULL REFERENCES variants(sku),
  name TEXT NOT NULL,
  size TEXT NOT NULL,
  color TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  unit_price INTEGER NOT NULL,
  UNIQUE (order_id, sku)
);
CREATE TABLE IF NOT EXISTS order_events (
  id TEXT NOT NULL PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id),
  status TEXT NOT NULL,
  created INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS order_events_order ON order_events(order_id, created);
-- Sales typed in by an admin. Website orders are not copied here: they count as online sales once collected.
CREATE TABLE IF NOT EXISTS sales (
  id TEXT NOT NULL PRIMARY KEY,
  created INTEGER NOT NULL DEFAULT (unixepoch()),
  channel TEXT NOT NULL CHECK (channel IN ('counter','online')),
  total INTEGER NOT NULL,
  admin_id TEXT REFERENCES admins(id) ON DELETE SET NULL,
  cancelled INTEGER NOT NULL DEFAULT 0 CHECK (cancelled IN (0,1))
);
CREATE INDEX IF NOT EXISTS sales_created ON sales(created);
CREATE TABLE IF NOT EXISTS sale_items (
  id TEXT NOT NULL PRIMARY KEY,
  sale_id TEXT NOT NULL REFERENCES sales(id),
  sku TEXT NOT NULL REFERENCES variants(sku),
  name TEXT NOT NULL,
  size TEXT NOT NULL,
  color TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  unit_price INTEGER NOT NULL,
  UNIQUE (sale_id, sku)
);
CREATE TABLE IF NOT EXISTS support_tickets (
  id TEXT NOT NULL PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  created INTEGER NOT NULL DEFAULT (unixepoch()),
  updated INTEGER NOT NULL DEFAULT (unixepoch()),
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  subject TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Open' CHECK (status IN ('Open','Answered','Closed'))
);
CREATE TABLE IF NOT EXISTS support_messages (
  id TEXT NOT NULL PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  created INTEGER NOT NULL DEFAULT (unixepoch()),
  sender TEXT NOT NULL CHECK (sender IN ('customer','admin')),
  admin_id TEXT REFERENCES admins(id) ON DELETE SET NULL,
  body TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS support_messages_ticket ON support_messages(ticket_id, created);
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT NOT NULL PRIMARY KEY,
  created INTEGER NOT NULL DEFAULT (unixepoch()),
  kind TEXT NOT NULL CHECK (kind IN ('low_stock','order','support')),
  message TEXT NOT NULL,
  link TEXT NOT NULL,
  read INTEGER NOT NULL DEFAULT 0 CHECK (read IN (0,1))
);
CREATE TABLE IF NOT EXISTS site_sections (
  id TEXT NOT NULL PRIMARY KEY,
  name TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  visible INTEGER NOT NULL DEFAULT 1 CHECK (visible IN (0,1))
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT NOT NULL PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS otp_codes (
  id TEXT NOT NULL PRIMARY KEY,
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  created INTEGER NOT NULL DEFAULT (unixepoch()),
  expires INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  used INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS otp_codes_email ON otp_codes(email, created);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT NOT NULL PRIMARY KEY,
  customer_id TEXT REFERENCES customers(id) ON DELETE CASCADE,
  admin_id TEXT REFERENCES admins(id) ON DELETE CASCADE,
  created INTEGER NOT NULL DEFAULT (unixepoch()),
  expires INTEGER NOT NULL,
  CHECK ((customer_id IS NULL) <> (admin_id IS NULL))
);
CREATE TABLE IF NOT EXISTS uploads (
  name TEXT NOT NULL PRIMARY KEY,
  created INTEGER NOT NULL DEFAULT (unixepoch()),
  type TEXT NOT NULL,
  data BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT NOT NULL PRIMARY KEY,
  hits INTEGER NOT NULL,
  until INTEGER NOT NULL
);
`;
const VERSION = '5'; // raise this whenever SCHEMA changes

// Inside tx() every query joins the open transaction by itself.
const current = new AsyncLocalStorage();

// A local file allows one writer, so local work queues up. Turso does this on its side.
let queue = Promise.resolve();
const inLine = fn => {
  if (remote) return fn();
  const p = queue.then(fn);
  queue = p.catch(() => {});
  return p;
};
async function query(sql, args) {
  const t = current.getStore();
  return t ? t.on.execute({ sql, args }) : inLine(() => client.execute({ sql, args }));
}
const plain = r => r.rows.map(row => Object.fromEntries(r.columns.map((c, i) => [c, row[i]])));
export const all = async (sql, ...args) => plain(await query(sql, args));
export const get = async (sql, ...args) => plain(await query(sql, args))[0];
export const run = async (sql, ...args) => ({ changes: (await query(sql, args)).rowsAffected });

export async function tx(fn) {
  if (current.getStore()) return fn();
  const after = [];
  const out = await inLine(async () => {
    const on = await client.transaction('write');
    try {
      const v = await current.run({ on, after }, fn);
      await on.commit();
      return v;
    } finally { on.close(); } // rolls back if it was not committed
  });
  for (const f of after) await f();
  return out;
}
// Slow side effects such as email wait until the transaction is saved.
export async function afterCommit(fn) {
  const t = current.getStore();
  if (t) t.after.push(fn); else await fn();
}

export const newId = (prefix = '') => prefix + randomBytes(8).toString('hex');
export const now = () => Math.floor(Date.now() / 1000);

export const setting = async key => (await get('SELECT value FROM settings WHERE key = ?', key))?.value ?? '';
export const setSetting = (key, value) =>
  run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, String(value));

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// Creates or upgrades the tables, once per version. Runs before the first request.
let ready;
export const init = () => ready ??= (async () => {
  const v = await setting('schema_version').catch(() => '');
  if (v === VERSION) return;
  await client.executeMultiple(SCHEMA);
  const columns = (await all("SELECT name FROM pragma_table_info('products')")).map(c => c.name);
  if (!columns.includes('style_id')) await run('ALTER TABLE products ADD COLUMN style_id TEXT');
  if (!columns.includes('subcategory_id')) {
    await run('ALTER TABLE products ADD COLUMN subcategory_id TEXT REFERENCES subcategories(id) ON DELETE SET NULL');
  }
  await seed({ get, run, tx, newId });
  await seedTypes({ get, run, tx });
  // Version 3: the shop does not deliver, so orders are collected.
  await run("INSERT INTO site_sections (id, name, position) VALUES ('faq', 'Questions and answers', 9) ON CONFLICT DO NOTHING");
  await run("UPDATE settings SET value = 'Order online and collect from our shop in Farrukhnagar' WHERE key = 'announcement' AND value = 'Cash on delivery available'");
  await setSetting('schema_version', VERSION);
})().catch(e => { ready = undefined; throw e; });

// Daily clean-up. Running it also keeps the free database from being archived as unused.
export async function tidy() {
  await init();
  await run('DELETE FROM sessions WHERE expires < unixepoch()');
  await run('DELETE FROM otp_codes WHERE created < unixepoch() - 86400');
  await run('DELETE FROM rate_limits WHERE until < unixepoch()');
  // Guests whose session ended and who left nothing behind
  await run(`DELETE FROM customers WHERE verified = 0 AND created < unixepoch() - 5184000 AND id NOT IN (SELECT customer_id FROM support_tickets)
    AND id NOT IN (SELECT customer_id FROM sessions WHERE customer_id IS NOT NULL)`);
  // Photos that were uploaded but never saved with an item
  await run(`DELETE FROM uploads WHERE created < unixepoch() - 86400 AND '/uploads/' || name NOT IN (SELECT path FROM product_images)
    AND '/uploads/' || name NOT IN (SELECT cover FROM categories WHERE cover IS NOT NULL)`);
  await setSetting('last_tidy', now());
}
