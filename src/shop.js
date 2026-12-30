// Shared shop rules: product queries, discounts, stock, orders.
import { randomInt } from 'node:crypto';
import { all, get, run, tx, afterCommit, newId, now, setting, HttpError } from './db.js';
import { sendNotice, production } from './mailer.js';

export const STATUSES = ['Received', 'Ready to Ship', 'Shipped', 'On Transit', 'Delivered', 'Cancelled'];
// Orders are collected from the shop and have no address. The database keeps its original status names;
// people see these instead. Older orders with a delivery address are shown unchanged.
const PICKUP = { 'Ready to Ship': 'Ready to collect', Delivered: 'Collected' };
const PICKUP_STATUSES = ['Received', 'Ready to Ship', 'Delivered', 'Cancelled'];
export const isPickup = o => !o.street;
export const statusName = (o, s = o.status) => isPickup(o) && PICKUP[s] || s;
export const statusChoices = o => (isPickup(o) ? PICKUP_STATUSES : STATUSES).map(s => statusName(o, s));
export const shown = o => o && { ...o, status: statusName(o), ...(o.events && { events: o.events.map(e => ({ ...e, status: statusName(o, e.status) })) }) };

// Best running discount for each product, worked out in SQL so every page agrees.
const SELECT = `SELECT p.*, c.name AS category, t.name AS type, t.visible AS type_visible,
  (SELECT path FROM product_images i WHERE i.product_id = p.id ORDER BY position, i.rowid LIMIT 1) AS image,
  (SELECT REPLACE(GROUP_CONCAT(DISTINCT v.color), ',', ', ') FROM variants v WHERE v.product_id = p.id) AS color,
  (SELECT COALESCE(SUM(stock), 0) FROM variants v JOIN inventory n USING (sku) WHERE v.product_id = p.id) AS stock,
  COALESCE((SELECT MAX(percent) FROM discounts d WHERE d.active = 1
    AND (d.starts IS NULL OR d.starts <= unixepoch()) AND (d.ends IS NULL OR d.ends > unixepoch())
    AND (d.scope = 'all' OR (d.scope = 'category' AND d.category_id = p.category_id)
      OR (d.scope = 'product' AND d.product_id = p.id))), 0) AS percent
  FROM products p JOIN categories c ON c.id = p.category_id LEFT JOIN subcategories t ON t.id = p.subcategory_id`;
const LIVE = 'p.archived = 0 AND p.visible = 1 AND c.visible = 1';

// Each colour of an item is a product of its own, with its own photos, price and stock. They share a style.
export const styleOf = p => p.style_id || p.id;
export const coloursOf = async (p, { live = true } = {}) => (await all(`${SELECT} WHERE COALESCE(p.style_id, p.id) = ? AND ${live ? LIVE : 'p.archived = 0'} ORDER BY p.created, p.rowid`, styleOf(p)))
  .map(c => ({ id: c.id, color: c.color, image: c.image, stock: c.stock, price: c.price, percent: c.percent }));
// "As shown" is the default for items whose colour nobody typed in, so visitors don't see it.
export const isNamed = color => Boolean(color) && color.trim().toLowerCase() !== 'as shown';

export const salePrice = p => p.price - Math.round(p.price * p.percent / 100);

const SORTS = { new: 'p.created DESC, p.rowid', low: 'p.price', high: 'p.price DESC' };
export async function listProducts({ category, type, q, sort = 'new', max = 200, wishlistOf } = {}) {
  const where = [LIVE], args = [];
  if (category) { where.push('p.category_id = ?'); args.push(category); }
  if (type) { where.push('p.subcategory_id = ?'); args.push(type); }
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    where.push("(p.name LIKE ? ESCAPE '\\' OR p.description LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\' OR t.name LIKE ? ESCAPE '\\')");
    args.push(like, like, like, like);
  }
  if (wishlistOf) { where.push('p.id IN (SELECT product_id FROM wishlist_items WHERE customer_id = ?)'); args.push(wishlistOf); }
  return await all(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY ${SORTS[sort] || SORTS.new} LIMIT ?`, ...args, max);
}
export const priceRange = async () => await get(`SELECT MIN(p.price) AS low, MAX(p.price) AS high FROM products p JOIN categories c ON c.id = p.category_id WHERE ${LIVE}`);
export async function adminProducts() {
  const [list, skus] = await Promise.all([all(`${SELECT} WHERE p.archived = 0 ORDER BY p.created DESC, p.rowid DESC`), all('SELECT product_id, sku FROM variants ORDER BY position')]);
  return list.map(p => ({ ...p, skus: skus.filter(s => s.product_id === p.id).map(s => s.sku) }));
}

export async function getProduct(id, { live = true } = {}) {
  const p = await get(`${SELECT} WHERE p.id = ? AND p.archived = 0 ${live ? 'AND ' + LIVE : ''}`, id);
  if (!p) return;
  p.images = await all('SELECT id, path FROM product_images WHERE product_id = ? ORDER BY position, rowid', id);
  p.variants = await all('SELECT v.sku, v.size, v.color, n.stock, n.low_stock_at FROM variants v JOIN inventory n USING (sku) WHERE v.product_id = ? ORDER BY v.position', id);
  return p;
}
export const visibleCategories = async () => await all('SELECT * FROM categories WHERE visible = 1 ORDER BY position, name');
// Types for the drop-down menu. A type only shows once it has an item on the website.
export const menuTypes = async () => await all(`SELECT t.id, t.name, t.category_id,
  (SELECT i.path FROM products p JOIN product_images i ON i.product_id = p.id WHERE p.subcategory_id = t.id AND p.archived = 0 AND p.visible = 1
    ORDER BY p.created DESC, p.rowid, i.position, i.rowid LIMIT 1) AS image
  FROM subcategories t WHERE t.visible = 1
    AND EXISTS (SELECT 1 FROM products p WHERE p.subcategory_id = t.id AND p.archived = 0 AND p.visible = 1) ORDER BY t.position, t.name`);
export const sections = async () => Object.fromEntries((await all('SELECT id, visible FROM site_sections')).map(s => [s.id, !!s.visible]));

/* ---- notifications and stock ---- */
export async function notify(kind, message, link, email = true) {
  await run('INSERT INTO notifications (id, kind, message, link) VALUES (?, ?, ?, ?)', newId('n_'), kind, message, link);
  if (email) await afterCommit(async () => sendNotice(await setting('alert_email'), `Bansal Garments: ${message}`, `${message}\n\nOpen the admin portal to see more.`));
}

// The only place stock changes. Alerts once, when a size drops to its alert level.
export async function setStock(sku, stock, lowAt) {
  const before = await get(`SELECT n.stock, n.low_stock_at, v.size, v.color, p.name FROM inventory n JOIN variants v USING (sku)
    JOIN products p ON p.id = v.product_id WHERE n.sku = ?`, sku);
  if (!before) throw new HttpError(404, 'That stock line no longer exists.');
  lowAt ??= before.low_stock_at;
  if (stock === before.stock && lowAt === before.low_stock_at) return;
  await run('UPDATE inventory SET stock = ?, low_stock_at = ?, updated = unixepoch() WHERE sku = ?', stock, lowAt, sku);
  if (stock <= lowAt && before.stock > before.low_stock_at) {
    await notify('low_stock', `Low stock: ${before.name}, size ${before.size}${isNamed(before.color) ? `, ${before.color}` : ''} (${stock} left)`, '#/inventory?low');
  }
}

/* ---- cart ---- */
export async function cartOf(customerId) {
  const lines = await all(`SELECT ci.sku, ci.qty, v.size, v.color, v.product_id, n.stock FROM cart_items ci
    JOIN variants v USING (sku) JOIN inventory n USING (sku) WHERE ci.customer_id = ? ORDER BY ci.created, ci.rowid`, customerId);
  const cart = { lines: [], count: 0, subtotal: 0, discount: 0, shipping: 0, total: 0, problem: false };
  for (const l of lines) {
    const p = await getProduct(l.product_id);
    const line = { ...l, name: p?.name ?? 'Item no longer available', image: p?.image, price: p?.price ?? 0, sale: p ? salePrice(p) : 0, available: Boolean(p) && l.stock >= l.qty };
    cart.lines.push(line);
    cart.count += l.qty;
    cart.subtotal += line.price * l.qty;
    cart.discount += (line.price - line.sale) * l.qty;
    if (!line.available) cart.problem = true;
  }
  cart.total = cart.subtotal + cart.shipping - cart.discount;
  return cart;
}
export const cartCount = async id => id ? (await get('SELECT COALESCE(SUM(qty), 0) AS n FROM cart_items WHERE customer_id = ?', id)).n : 0;

export async function putInCart(customerId, sku, qty, { add = false } = {}) {
  const v = await get(`SELECT v.product_id, n.stock FROM variants v JOIN inventory n USING (sku) WHERE v.sku = ?`, String(sku));
  if (!v || !await getProduct(v.product_id)) throw new HttpError(404, 'This item is no longer available.');
  if (!Number.isInteger(qty) || qty < 1 || qty > 20) throw new HttpError(400, 'Choose a quantity from 1 to 20.');
  const had = add ? (await get('SELECT qty FROM cart_items WHERE customer_id = ? AND sku = ?', customerId, sku))?.qty ?? 0 : 0;
  const want = had + qty;
  if (want > v.stock) throw new HttpError(409, v.stock ? `Only ${v.stock} left in this size.` : 'This size is sold out.');
  await run('INSERT INTO cart_items (customer_id, sku, qty) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET qty = excluded.qty', customerId, sku, want);
}

/* ---- orders ---- */
// On the live site nobody can order, and Google is kept out, until an admin confirms the sample prices.
export const notOpenYet = async () => production && await setting('sample_data') === '1';

export async function placeOrder(user, contact, seenTotal) {
  if (await notOpenYet()) throw new HttpError(503, 'Online orders are not open yet. Please call the shop on 94162 15060.');
  const id = await tx(async () => {
    const cart = await cartOf(user.id);
    if (!cart.lines.length) throw new HttpError(400, 'Your bag is empty.');
    if (cart.problem) throw new HttpError(409, 'Some items in your bag are sold out. Please review your bag.');
    if (cart.total !== seenTotal) throw new HttpError(409, 'Prices changed while you were checking out. Reload the page to see the new total.');
    const d = new Date((now() + 19800) * 1000).toISOString().slice(2, 10).replaceAll('-', '');
    let id;
    do id = `BG-${d}-${randomInt(10000, 100000)}`; while (await get('SELECT 1 FROM orders WHERE id = ?', id));
    await run(`INSERT INTO orders (id, customer_id, subtotal, shipping, tax, discount, total, email, phone, recipient, street, city, state, zip, payment)
      VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?, '', '', '', '', 'Pay at the shop')`, id, user.id, cart.subtotal, cart.shipping, cart.discount, cart.total,
      user.email, contact.phone, contact.recipient);
    for (const l of cart.lines) {
      await run('INSERT INTO order_items (id, order_id, sku, name, size, color, qty, unit_price) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        newId('oi_'), id, l.sku, l.name, l.size, l.color, l.qty, l.price);
      await setStock(l.sku, l.stock - l.qty);
    }
    await run("INSERT INTO order_events (id, order_id, status) VALUES (?, ?, 'Received')", newId('e_'), id);
    await run('DELETE FROM cart_items WHERE customer_id = ?', user.id);
    await run('UPDATE customers SET name = COALESCE(name, ?), phone = COALESCE(phone, ?) WHERE id = ?', contact.recipient, contact.phone, user.id);
    await notify('order', `New order ${id} from ${contact.recipient}`, `#/orders/${id}`);
    return id;
  });
  return id;
}

export async function getOrder(id) {
  const o = await get('SELECT * FROM orders WHERE id = ?', id);
  if (!o) return;
  o.items = await all(`SELECT oi.*, v.product_id, (SELECT path FROM product_images i WHERE i.product_id = v.product_id ORDER BY position, i.rowid LIMIT 1) AS image
    FROM order_items oi JOIN variants v USING (sku) WHERE order_id = ? ORDER BY oi.rowid`, id);
  o.events = await all('SELECT status, created FROM order_events WHERE order_id = ? ORDER BY created, rowid', id);
  return o;
}

// Takes the status as people see it.
export async function setOrderStatus(id, name) {
  await tx(async () => {
    const o = await getOrder(id);
    if (!o) throw new HttpError(404, 'Order not found.');
    const status = STATUSES.find(s => statusName(o, s) === name && statusChoices(o).includes(name));
    if (!status) throw new HttpError(400, 'Unknown status.');
    if (o.status === status) return;
    if (o.status === 'Cancelled') throw new HttpError(409, 'A cancelled order cannot be reopened.');
    if (o.status === 'Delivered' && status === 'Cancelled') throw new HttpError(409, `${isPickup(o) ? 'A collected' : 'A delivered'} order cannot be cancelled.`);
    await run('UPDATE orders SET status = ? WHERE id = ?', status, id);
    await run('INSERT INTO order_events (id, order_id, status) VALUES (?, ?, ?)', newId('e_'), id, status);
    if (status === 'Cancelled') for (const i of o.items) {
      await setStock(i.sku, (await get('SELECT stock FROM inventory WHERE sku = ?', i.sku)).stock + i.qty);
    }
  });
}
