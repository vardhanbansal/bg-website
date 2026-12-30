// Sales: those an admin types in, plus website orders that were collected and so paid for.
import { all, get, run, tx, newId, now, HttpError } from './db.js';
import * as shop from './shop.js';

const SOLD = `SELECT created, channel, total FROM sales WHERE cancelled = 0
  UNION ALL SELECT COALESCE((SELECT MAX(e.created) FROM order_events e WHERE e.order_id = o.id AND e.status = 'Delivered'), o.created), 'online', o.total
  FROM orders o WHERE o.status = 'Delivered'`;

// Days start at midnight in India.
const day = t => new Date((t + 19800) * 1000).toISOString().slice(0, 10);
const midnight = d => Date.parse(`${d}T00:00:00+05:30`) / 1000;
export async function totals() {
  const today = midnight(day(now()));
  const periods = [['Today', today], ['Last 7 days', today - 6 * 86400], ['Last 30 days', today - 29 * 86400]];
  return await Promise.all(periods.map(async ([label, from]) => ({ label, ...await get(`SELECT COALESCE(SUM(total), 0) AS total, COUNT(*) AS count,
    COALESCE(SUM(CASE WHEN channel = 'counter' THEN total END), 0) AS counter, COALESCE(SUM(CASE WHEN channel = 'online' THEN total END), 0) AS online
    FROM (${SOLD}) WHERE created >= ?`, from) })));
}

const ITEMS = (table, key, id) => `(SELECT json_group_array(json_object('name', name, 'size', size, 'color', color, 'qty', qty)) FROM ${table} WHERE ${key} = ${id})`;
export const list = async () => (await all(`SELECT s.id, s.created, s.channel, s.total, s.cancelled, 0 AS website, a.name AS admin, ${ITEMS('sale_items', 'sale_id', 's.id')} AS items
    FROM sales s LEFT JOIN admins a ON a.id = s.admin_id
  UNION ALL SELECT o.id, COALESCE((SELECT MAX(e.created) FROM order_events e WHERE e.order_id = o.id AND e.status = 'Delivered'), o.created), 'online', o.total, 0, 1, NULL, ${ITEMS('order_items', 'order_id', 'o.id')}
    FROM orders o WHERE o.status = 'Delivered' ORDER BY 2 DESC LIMIT 1000`)).map(s => ({ ...s, items: JSON.parse(s.items) }));

// Everything that can be sold, including items hidden from the website, at today's price.
export async function sellable() {
  const [products, variants] = await Promise.all([shop.adminProducts(), all('SELECT v.sku, v.product_id, v.size, v.color, n.stock FROM variants v JOIN inventory n USING (sku) ORDER BY v.position')]);
  const by = new Map(products.map(p => [p.id, p]));
  return variants.filter(v => by.has(v.product_id)).map(({ product_id, ...v }) => ({ ...v, name: by.get(product_id).name, price: shop.salePrice(by.get(product_id)) }));
}

// lines: [{ sku, qty, price }], price in paise for one piece. date is empty or YYYY-MM-DD.
export async function add(adminId, channel, date, lines) {
  if (!['counter', 'online'].includes(channel)) throw new HttpError(400, 'Choose how the sale was made: shop counter or online.');
  if (!lines.length) throw new HttpError(400, 'Add at least one item.');
  if (new Set(lines.map(l => l.sku)).size < lines.length) throw new HttpError(400, 'The same item is listed twice. Change its quantity instead.');
  const today = day(now());
  if (date && !(/^\d{4}-\d\d-\d\d$/.test(date) && Number.isFinite(midnight(date)))) throw new HttpError(400, 'Enter a valid date.');
  if (date > today) throw new HttpError(400, 'The date cannot be in the future.');
  const created = !date || date === today ? now() : midnight(date) + 43200;
  const id = newId('s_');
  await tx(async () => {
    await run('INSERT INTO sales (id, created, channel, total, admin_id) VALUES (?, ?, ?, ?, ?)', id, created, channel, lines.reduce((n, l) => n + l.price * l.qty, 0), adminId);
    for (const l of lines) {
      const v = await get('SELECT v.sku, v.size, v.color, p.name, n.stock FROM variants v JOIN products p ON p.id = v.product_id JOIN inventory n USING (sku) WHERE v.sku = ? AND p.archived = 0', l.sku);
      if (!v) throw new HttpError(409, `${l.sku} is no longer in the shop. Remove it and add it again.`);
      if (v.stock < l.qty) throw new HttpError(409, `Only ${v.stock} of ${v.name}, size ${v.size}, in stock. If you have more, correct the number under Inventory first.`);
      await run('INSERT INTO sale_items (id, sale_id, sku, name, size, color, qty, unit_price) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', newId('si_'), id, v.sku, v.name, v.size, v.color, l.qty, l.price);
      await shop.setStock(v.sku, v.stock - l.qty);
    }
  });
  return id;
}

// For mistakes and returns: the sale stops counting and the pieces go back into stock.
export async function cancel(id) {
  await tx(async () => {
    if (!(await run('UPDATE sales SET cancelled = 1 WHERE id = ? AND cancelled = 0', id)).changes) throw new HttpError(409, 'This sale was already cancelled.');
    for (const i of await all('SELECT i.sku, i.qty, n.stock FROM sale_items i JOIN inventory n USING (sku) WHERE i.sale_id = ?', id)) await shop.setStock(i.sku, i.stock + i.qty);
  });
}
