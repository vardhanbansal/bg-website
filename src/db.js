// Database: SQLite, stored in data/shop.db.
// Conventions: ids are TEXT, times are unix seconds (UTC), money is INTEGER paise (Rs 1 = 100).
import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { seed, seedTypes } from './seed.js';

export const ROOT = path.resolve(import.meta.dirname, '..');
export const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

export const db = new DatabaseSync(path.join(DATA_DIR, 'shop.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

db.exec(`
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
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0,1))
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
`);

// Databases made before item types existed
if (!db.prepare('PRAGMA table_info(products)').all().some(c => c.name === 'subcategory_id')) {
  db.exec('ALTER TABLE products ADD COLUMN subcategory_id TEXT REFERENCES subcategories(id) ON DELETE SET NULL');
}

const cache = new Map();
const stmt = sql => {
  let s = cache.get(sql);
  if (!s) cache.set(sql, s = db.prepare(sql));
  return s;
};
export const all = (sql, ...p) => stmt(sql).all(...p);
export const get = (sql, ...p) => stmt(sql).get(...p);
export const run = (sql, ...p) => stmt(sql).run(...p);

export const newId = (prefix = '') => prefix + randomBytes(8).toString('hex');
export const now = () => Math.floor(Date.now() / 1000);

export function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export const setting = key => get('SELECT value FROM settings WHERE key = ?', key)?.value ?? '';
export const setSetting = (key, value) =>
  run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, String(value));

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

seed({ get, run, tx, newId });
seedTypes({ get, run, tx });

// Daily copy of the database, one file per weekday, kept beside it in data/backups.
export function backup() {
  const dir = path.join(DATA_DIR, 'backups'), file = path.join(dir, `shop-${new Date().getUTCDay()}.db`);
  fs.mkdirSync(dir, { recursive: true });
  if (fs.existsSync(file) && Date.now() - fs.statSync(file).mtimeMs < 2 * 86400_000) return;
  fs.rmSync(file + '.tmp', { force: true });
  db.prepare('VACUUM INTO ?').run(file + '.tmp');
  fs.renameSync(file + '.tmp', file);
}
