/* Admin portal. Each page is a function that loads its data and returns markup. */
const $ = (s, r = document) => r.querySelector(s);
const app = $('#app'), dlg = $('#dlg'), toastEl = $('#toast');

/* ---- helpers ---- */
class Safe { constructor(s) { this.s = s; } }
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const str = v => v instanceof Safe ? v.s : Array.isArray(v) ? v.map(str).join('') : v == null || v === false || v === true ? '' : String(v).replace(/[&<>"']/g, c => ESC[c]);
const html = (p, ...v) => new Safe(p.reduce((s, x, i) => s + str(v[i - 1]) + x));
const on = (c, word) => c ? new Safe(word) : '';
const rs = p => (p < 0 ? '−₹' : '₹') + (Math.abs(p) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const when = t => t ? new Date(t * 1000).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: '2-digit', hour: 'numeric', minute: '2-digit' }) : '';
let me, timer, handlers = {};
function toast(t) { toastEl.textContent = t; toastEl.classList.add('on'); clearTimeout(timer); timer = setTimeout(() => toastEl.classList.remove('on'), 4000); }

async function api(method, url, body) {
  const isFile = body instanceof Blob;
  let r;
  try {
    r = await fetch('/admin/api' + url, { method, headers: { 'X-Shop': '1', 'Content-Type': isFile ? body.type : 'application/json' }, body: method === 'GET' ? undefined : isFile ? body : JSON.stringify(body ?? {}) });
  } catch { throw new Error('Cannot reach the server. Is it running?'); }
  const d = await r.json().catch(() => ({}));
  if (r.status === 401 && me) { me = null; start(); }
  if (!r.ok) throw new Error(d.error || 'Something went wrong. Please try again.');
  return d;
}
const load = u => api('GET', u);

// Phone photos are large: shrink to 1600px before uploading.
async function upload(file) {
  let blob = file;
  try {
    const bmp = await createImageBitmap(file), k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
    blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.86));
  } catch { throw new Error(`"${file.name}" is not a photo this browser can read. Use JPG, PNG or WebP.`); }
  return (await api('POST', '/upload', blob)).path;
}

const table = (cols, rows, empty) => rows.length
  ? html`<div class="scroll"><table><thead><tr>${cols.map(c => html`<th class="${on(c.startsWith('#'), 'num')}">${c.replace('#', '')}</th>`)}</tr></thead><tbody>${rows}</tbody></table></div>`
  : html`<div class="panel none">${empty}</div>`;
const head = (title, extra) => html`<div class="head"><h1>${title}</h1>${extra}</div>`;
const findBox = html`<input type="search" placeholder="Filter this table" aria-label="Filter this table" data-filter>`;
const status = s => html`<span class="${on(['Cancelled', 'Open'].includes(s), 'bad') || on(['Delivered', 'Collected', 'Answered'].includes(s), 'good')}">${s}</span>`;
const f = (name, label, value, o = {}) => html`<label class="f">${label}<input name="${name}" type="${o.type || 'text'}" value="${value}" ${on(!o.optional, 'required')} ${o.min != null && html`min="${o.min}"`} ${o.max && html`max="${o.max}"`} ${o.step && html`step="${o.step}"`} autocomplete="${o.ac || 'off'}" ${on(o.readonly, 'readonly')}></label>`;
const pick = (name, label, value, opts) => html`<label class="f">${label}<select name="${name}">${opts.map(([v, l]) => html`<option value="${v}" ${on(v === value, 'selected')}>${l}</option>`)}</select></label>`;
const check = (name, label, v) => html`<label class="check"><input type="checkbox" name="${name}" ${on(v, 'checked')}> ${label}</label>`;
const acts = label => html`<p class="error" role="alert"></p><div class="acts"><button class="btn dark">${label}</button><button type="button" class="btn" data-do="close">Cancel</button></div>`;
const values = form => { const d = Object.fromEntries(new FormData(form)); form.querySelectorAll('input[type=checkbox][name]').forEach(c => d[c.name] = c.checked); return d; };

// Open a dialog holding a form; save() runs on submit.
function openForm(content, save) {
  dlg.innerHTML = str(html`<form class="stack">${content}</form>`);
  dlg.firstChild.onsubmit = e => submit(e, async form => { await save(values(form), form); dlg.close(); toast('Saved'); await render(); });
  dlg.showModal();
}
async function submit(e, fn) {
  e.preventDefault();
  const btn = $('.btn.dark', e.target), err = $('.error', e.target);
  btn.disabled = true; err.textContent = '';
  try { await fn(e.target); } catch (x) { err.textContent = x.message; err.scrollIntoView({ block: 'center' }); }
  btn.disabled = false;
}

const soldTable = rows => table(['Period', '#Shop counter', '#Online', '#Total'], rows.map(r => html`<tr><td>${r.label}</td><td class="num">${rs(r.counter)}</td><td class="num">${rs(r.online)}</td><td class="num"><b>${rs(r.total)}</b></td></tr>`), '');

/* ---- pages ---- */
const pages = {
  async home() {
    const d = await load('/dashboard');
    handlers.sampleOk = async () => { await api('POST', '/sample-ok'); render(); };
    handlers.addSale = saleForm;
    return html`${head('Overview', html`<button class="btn dark" data-do="addSale">Add sale</button>`)}
      ${d.sample && html`<div class="note"><span><b>Prices and stock are samples.</b> Set the real ones under Items and Inventory. On the live website, orders stay closed until you press the button.</span><button class="btn" data-do="sampleOk">I have set them</button></div>`}
      ${!d.mailReady && html`<div class="note"><span><b>Email is not set up.</b> Verification codes only show in the server window until the SMTP settings are filled in.</span></div>`}
      <div class="stats"><a href="#/orders"><b>${d.open}</b>Open orders</a><a href="#/orders"><b>${rs(d.sales)}</b>Ordered in the last 30 days</a><a href="#/support"><b>${d.tickets}</b>Questions to answer</a><a href="#/customers"><b>${d.customers}</b>Verified customers</a></div>
      <h2>Sales</h2>${soldTable(d.sold)}<p><a href="#/sales">See all sales</a></p>
      <h2>Low stock</h2>${table(['Item', 'Size', 'Colour', '#Stock', '#Alert at'], d.low.map(l => html`<tr class="low"><td>${l.name}</td><td>${l.size}</td><td>${l.color}</td><td class="num bad">${l.stock}</td><td class="num">${l.low_stock_at}</td></tr>`), 'Every size is above its alert level.')}
      ${d.low.length > 0 && html`<p><a href="#/inventory?low">Update low stock</a></p>`}
      <h2>Latest orders</h2>${table(['Order', 'Placed', 'Customer', 'Status', '#Total'], d.recent.map(o => html`<tr><td><a href="#/orders/${o.id}">${o.id}</a></td><td>${when(o.created)}</td><td>${o.recipient}</td><td>${status(o.status)}</td><td class="num">${rs(o.total)}</td></tr>`), 'No orders yet.')}`;
  },

  async sales(_id, query) {
    const { totals, list } = await load('/sales'), rows = query ? list.filter(s => s.channel === query) : list;
    handlers.addSale = saleForm;
    handlers.cancelSale = async id => {
      if (!confirm('Cancel this sale? The items go back into stock and it no longer counts.')) return;
      await api('POST', `/sales/${id}/cancel`); toast('Sale cancelled'); render();
    };
    const item = i => html`<div>${i.qty} × ${i.name}, ${i.size}${i.color !== 'As shown' && `, ${i.color}`}</div>`;
    return html`${head('Sales', html`${findBox}<button class="btn dark" data-do="addSale">Add sale</button>`)}
      ${soldTable(totals)}<p class="muted" style="margin:10px 0 18px">Website orders are added here by themselves, as online sales, when you mark them Collected. Don't add them again.</p>
      <nav class="tabs" aria-label="Show">${[['', 'All'], ['counter', 'Shop counter'], ['online', 'Online']].map(([q, l]) => html`<a href="#/sales${q && '?' + q}" ${on((query || '') === q, 'aria-current="page"')}>${l}</a>`)}</nav>
      ${table(['Sold on', 'Items', 'Sold at', 'Added by', '#Total', ''], rows.map(s => html`<tr class="${on(s.cancelled, 'gone')}"><td class="nowrap">${when(s.created)}</td><td><div>${s.items.map(item)}</div></td><td>${s.channel === 'counter' ? 'Shop counter' : 'Online'}</td><td>${s.website ? 'Website order' : s.admin}</td><td class="num">${rs(s.total)}</td><td class="nowrap">${s.website ? html`<a href="#/orders/${s.id}">Open order</a>` : s.cancelled ? 'Cancelled' : html`<button class="link red" data-do="cancelSale" data-id="${s.id}">Cancel sale</button>`}</td></tr>`), 'No sales here yet.')}`;
  },

  async notifications() {
    const { list } = await load('/notifications');
    await api('POST', '/notifications/read');
    return html`${head('Notifications')}${table(['When', 'What happened', ''], list.map(n => html`<tr><td class="nowrap">${when(n.created)}</td><td>${!n.read ? html`<b>${n.message}</b>` : n.message}</td><td><a href="${n.link}">Open</a></td></tr>`), 'Low stock, new orders and customer questions will show here.')}`;
  },

  async items() {
    const [list, cats, types] = await Promise.all([load('/products'), load('/categories'), load('/types')]);
    handlers.add = () => itemForm(null, cats, types);
    handlers.edit = async id => itemForm(await load('/products/' + id), cats, types);
    handlers.addColor = async id => itemForm(null, cats, types, await load('/products/' + id));
    handlers.del = async id => {
      if (!confirm(`Delete "${list.find(p => p.id === id).name}"? It will disappear from the website.`)) return;
      await api('DELETE', '/products/' + id); toast('Item deleted'); render();
    };
    return html`${head('Items', html`${findBox}<button class="btn dark" data-do="add">Add item</button>`)}
      ${table(['Photo', 'Name', 'Colour', 'SKU', 'Category', 'Type', '#Price', '#Discount', '#Stock', 'On website', ''], list.map(p => html`<tr><td>${p.image ? html`<img class="thumb" src="${p.image}" alt="">` : 'None'}</td><td>${p.name}</td><td>${p.color}</td><td class="skus">${p.skus.map(s => html`<span>${s}</span>`)}</td><td>${p.category}</td><td>${p.type}</td><td class="num">${rs(p.price)}</td><td class="num">${p.percent ? p.percent + '%' : ''}</td><td class="num ${on(!p.stock, 'bad')}">${p.stock}</td>
      <td><input type="checkbox" data-toggle="/products/${p.id}" aria-label="Show ${p.name} on website" ${on(p.visible, 'checked')}></td><td class="nowrap"><button class="link" data-do="edit" data-id="${p.id}">Edit</button> &nbsp; <button class="link" data-do="addColor" data-id="${p.id}">Add colour</button> &nbsp; <button class="link red" data-do="del" data-id="${p.id}">Delete</button></td></tr>`), 'No items yet. Add your first one.')}`;
  },

  async inventory(_id, query) {
    const all = await load('/inventory'), low = query === 'low', list = low ? all.filter(i => i.stock <= i.low_stock_at) : all;
    handlers.saveStock = async (sku, btn) => {
      const row = btn.closest('tr');
      await api('PUT', '/inventory/' + encodeURIComponent(sku), { stock: $('[name=stock]', row).value, low_stock_at: $('[name=low]', row).value, stock_was: list.find(i => i.sku === sku).stock });
      toast('Stock saved'); render();
    };
    return html`${head('Inventory', html`${findBox}<a class="btn" href="#/inventory${low ? '' : '?low'}">${low ? 'Show all' : 'Show low stock only'}</a>`)}
      <p class="muted" style="margin-bottom:12px">You get a notification when a size falls to its “Alert at” number.</p>
      <div class="inv">${table(['SKU', 'Item', 'Category', 'Size', 'Colour', 'Stock', 'Alert at', 'Updated', ''], list.map(i => html`<tr class="${on(i.stock <= i.low_stock_at, 'low')}"><td class="nowrap">${i.sku}</td><td>${i.name}</td><td>${i.category}</td><td>${i.size}</td><td>${i.color}</td><td><input type="number" min="0" name="stock" value="${i.stock}" aria-label="Stock"></td><td><input type="number" min="0" name="low" value="${i.low_stock_at}" aria-label="Alert at"></td><td class="nowrap">${when(i.updated)}</td><td><button class="link" data-do="saveStock" data-id="${i.sku}">Save</button></td></tr>`), low ? 'Nothing is low right now.' : 'Add an item first.')}</div>`;
  },

  async categories() {
    const [list, types] = await Promise.all([load('/categories'), load('/types')]);
    const typeForm = t => openForm(html`<h1>${t ? 'Edit type' : 'Add type'}</h1>${t ? html`<p class="muted">In ${t.category}</p>` : pick('category_id', 'Category', '', list.map(c => [c.id, c.name]))}${f('name', 'Name, such as Shirts', t?.name)}${f('position', 'Position in the list (1 is first)', t?.position ?? 1, { type: 'number', min: 0 })}${check('visible', 'Show in the menu', t ? t.visible : true)}${acts('Save type')}`, d => api(t ? 'PUT' : 'POST', '/types' + (t ? '/' + t.id : ''), d));
    handlers.addType = () => typeForm();
    handlers.editType = id => typeForm(types.find(t => t.id === id));
    handlers.delType = async id => { if (confirm('Delete this type? Its items stay in the category.')) { await api('DELETE', '/types/' + id); toast('Type deleted'); render(); } };
    const form = c => {
      let cover = c?.cover || '';
      openForm(html`<h1>${c ? 'Edit category' : 'Add category'}</h1>${f('name', 'Name', c?.name)}${f('position', 'Position in the menu (1 is first)', c?.position ?? list.length + 1, { type: 'number', min: 0 })}
        <label class="f">Cover photo<input type="file" accept="image/*" id="cover"></label><div class="photos" id="coverBox">${cover && html`<img src="${cover}" alt="">`}</div>${check('visible', 'Show on website', c ? c.visible : true)}${acts('Save category')}`,
      d => api(c ? 'PUT' : 'POST', '/categories' + (c ? '/' + c.id : ''), { ...d, cover }));
      $('#cover').onchange = async e => { if (e.target.files[0]) try { cover = await upload(e.target.files[0]); $('#coverBox').innerHTML = str(html`<img src="${cover}" alt="">`); } catch (x) { $('.error', dlg).textContent = x.message; } };
    };
    handlers.add = () => form();
    handlers.edit = id => form(list.find(c => c.id === id));
    handlers.del = async id => { if (confirm('Delete this category?')) { await api('DELETE', '/categories/' + id); toast('Category deleted'); render(); } };
    return html`${head('Categories', html`<button class="btn dark" data-do="add">Add category</button>`)}
      ${table(['Cover', 'Name', '#Position', '#Items', 'On website', ''], list.map(c => html`<tr><td>${c.cover ? html`<img class="thumb" src="${c.cover}" alt="">` : 'None'}</td><td>${c.name}</td><td class="num">${c.position}</td><td class="num">${c.products}</td><td><input type="checkbox" data-toggle="/website/categories/${c.id}" aria-label="Show ${c.name} on website" ${on(c.visible, 'checked')}></td><td class="nowrap"><button class="link" data-do="edit" data-id="${c.id}">Edit</button> &nbsp; <button class="link red" data-do="del" data-id="${c.id}">Delete</button></td></tr>`), 'No categories yet.')}
      <div class="head" style="margin:34px 0 6px"><h1>Types in the drop-down menu</h1><button class="btn dark" data-do="addType">Add type</button></div><p class="muted" style="margin-bottom:12px">Choose an item's type when you add or edit the item. A type shows in the menu once it has an item, using that item's photo.</p>
      ${table(['Category', 'Type', '#Position', '#Items', 'In menu', ''], types.map(t => html`<tr><td>${t.category}</td><td>${t.name}</td><td class="num">${t.position}</td><td class="num">${t.products}</td><td><input type="checkbox" data-toggle="/types/${t.id}" aria-label="Show ${t.name} in menu" ${on(t.visible, 'checked')}></td><td class="nowrap"><button class="link" data-do="editType" data-id="${t.id}">Edit</button> &nbsp; <button class="link red" data-do="delType" data-id="${t.id}">Delete</button></td></tr>`), 'No types yet.')}`;
  },

  async discounts() {
    const [list, cats, items] = await Promise.all([load('/discounts'), load('/categories'), load('/products')]);
    const local = t => t ? new Date(t * 1000 - new Date(t * 1000).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
    const form = d => {
      openForm(html`<h1>${d ? 'Edit discount' : 'Add discount'}</h1>${f('name', 'Name (only you see this)', d?.name)}${f('percent', 'Percent off', d?.percent, { type: 'number', min: 1, max: 90 })}
        ${pick('scope', 'Applies to', d?.scope || 'all', [['all', 'Everything'], ['category', 'One category'], ['product', 'One item']])}
        <div data-for="category">${pick('category_id', 'Category', d?.category_id, cats.map(c => [c.id, c.name]))}</div><div data-for="product">${pick('product_id', 'Item', d?.product_id, items.map(p => [p.id, p.color && p.color !== 'As shown' ? `${p.name}, ${p.color}` : p.name]))}</div>
        <div class="two">${f('starts', 'Starts (empty means now)', local(d?.starts), { type: 'datetime-local', optional: true })}${f('ends', 'Ends (empty means never)', local(d?.ends), { type: 'datetime-local', optional: true })}</div>${check('active', 'Switched on', d ? d.active : true)}${acts('Save discount')}`,
      v => { for (const k of ['starts', 'ends']) v[k] = v[k] ? Math.floor(new Date(v[k]) / 1000) : null; return api(d ? 'PUT' : 'POST', '/discounts' + (d ? '/' + d.id : ''), v); });
      const sync = () => dlg.querySelectorAll('[data-for]').forEach(x => x.hidden = x.dataset.for !== $('[name=scope]', dlg).value);
      $('[name=scope]', dlg).onchange = sync; sync();
    };
    handlers.add = () => form();
    handlers.edit = id => form(list.find(d => d.id === id));
    handlers.del = async id => { if (confirm('Delete this discount?')) { await api('DELETE', '/discounts/' + id); toast('Discount deleted'); render(); } };
    return html`${head('Discounts', html`<button class="btn dark" data-do="add">Add discount</button>`)}<p class="muted" style="margin-bottom:12px">A running discount shows the old and new price on its items. If two apply, the bigger one is used.</p>
      ${table(['Name', '#Percent', 'Applies to', 'Starts', 'Ends', 'Now', ''], list.map(d => html`<tr><td>${d.name}</td><td class="num">${d.percent}%</td><td>${d.target}</td><td>${when(d.starts) || 'At once'}</td><td>${when(d.ends) || 'Never'}</td><td>${d.running ? html`<span class="good">Running</span>` : d.active ? 'Not running' : 'Off'}</td><td class="nowrap"><button class="link" data-do="edit" data-id="${d.id}">Edit</button> &nbsp; <button class="link red" data-do="del" data-id="${d.id}">Delete</button></td></tr>`), 'No discounts. The website shows normal prices.')}`;
  },

  async orders(id) {
    if (!id) {
      const list = await load('/orders');
      return html`${head('Orders', findBox)}${table(['Order', 'Placed', 'Customer', 'Phone', 'Collect or deliver', '#Items', '#Total', 'Status'], list.map(o => html`<tr><td class="nowrap"><a href="#/orders/${o.id}">${o.id}</a></td><td class="nowrap">${when(o.created)}</td><td>${o.recipient}</td><td>${o.phone}</td><td>${o.street ? `Deliver to ${o.city}` : 'Collect'}</td><td class="num">${o.items}</td><td class="num">${rs(o.total)}</td><td>${status(o.status)}</td></tr>`), 'No orders yet.')}`;
    }
    const o = await load('/orders/' + id);
    handlers.setStatus = async () => {
      const s = $('#st').value;
      if (s === 'Cancelled' && !confirm('Cancel this order? The items go back into stock and it cannot be reopened.')) return;
      await api('POST', `/orders/${id}/status`, { status: s }); toast('Status updated'); render();
    };
    return html`${head('Order ' + o.id, html`<a class="btn" href="#/orders">All orders</a>`)}<div class="cols"><div>
      ${table(['Photo', 'Item', 'SKU', 'Size', 'Colour', '#Qty', '#Price', '#Amount'], o.items.map(i => html`<tr><td>${i.image && html`<img class="thumb" src="${i.image}" alt="">`}</td><td>${i.name}</td><td>${i.sku}</td><td>${i.size}</td><td>${i.color}</td><td class="num">${i.qty}</td><td class="num">${rs(i.unit_price)}</td><td class="num">${rs(i.unit_price * i.qty)}</td></tr>`), '')}
      <h2>Payment</h2><div class="scroll"><table>${[['Subtotal', o.subtotal], ...(o.street ? [['Delivery', o.shipping]] : []), ['Tax', o.tax], ['Discount', -o.discount], ['Total', o.total]].map(([l, v]) => html`<tr><td>${l}</td><td class="num">${rs(v)}</td></tr>`)}<tr><td>Method</td><td class="num">${o.payment}</td></tr></table></div></div>
      <div><div class="panel"><h2>Status: ${o.status}</h2>${o.status !== 'Cancelled' && html`<div class="acts"><select id="st" aria-label="New status">${o.statuses.map(s => html`<option ${on(s === o.status, 'selected')}>${s}</option>`)}</select><button class="btn dark" data-do="setStatus">Update</button></div>`}<h2>History</h2>${o.events.map(e => html`<p>${e.status} <span class="muted">${when(e.created)}</span></p>`)}</div>
      <div class="panel"><h2>${o.street ? 'Deliver to' : 'Collecting from the shop'}</h2><p>${o.recipient}${o.street && html`<br>${o.street}<br>${o.city}, ${o.state} ${o.zip}`}</p><p><a href="tel:+91${o.phone}">${o.phone}</a><br><a href="mailto:${o.email}">${o.email}</a></p><p><a href="#/customers/${o.customer_id}">Customer details</a></p></div></div></div>`;
  },

  async customers(id) {
    if (!id) {
      const list = await load('/customers');
      return html`${head('Customers', findBox)}${table(['Name', 'Email', 'Phone', 'Joined', '#Orders', '#Spent', '#Wishlist', 'Account'], list.map(c => html`<tr><td><a href="#/customers/${c.id}">${c.name || (c.verified ? 'No name yet' : 'Guest')}</a></td><td>${c.email}</td><td>${c.phone}</td><td class="nowrap">${when(c.created)}</td><td class="num">${c.orders}</td><td class="num">${rs(c.spent)}</td><td class="num">${c.wishlist}</td><td>${c.verified ? 'Verified' : 'Guest'}</td></tr>`), 'Customers appear here when they log in or save an item.')}`;
    }
    const c = await load('/customers/' + id);
    return html`${head(c.name || (c.verified ? c.email : 'Guest'), html`<a class="btn" href="#/customers">All customers</a>`)}
      <div class="panel"><p>Email: ${c.email || 'Not given'}<br>Phone: ${c.phone || 'Not given'}<br>Joined: ${when(c.created)}<br>Account: ${c.verified ? 'Verified by code' : 'Guest, not logged in'}</p></div>
      <h2>Orders</h2>${table(['Order', 'Placed', 'Status', '#Total'], c.orders.map(o => html`<tr><td><a href="#/orders/${o.id}">${o.id}</a></td><td>${when(o.created)}</td><td>${status(o.status)}</td><td class="num">${rs(o.total)}</td></tr>`), 'No orders.')}
      <h2>In the bag now</h2>${table(['Item', 'Size', '#Qty'], c.cart.map(l => html`<tr><td>${l.name}</td><td>${l.size}</td><td class="num">${l.qty}</td></tr>`), 'Bag is empty.')}
      <h2>Wishlist</h2>${table(['Item', 'Saved'], c.wishlist.map(w => html`<tr><td>${w.name}</td><td>${when(w.created)}</td></tr>`), 'Wishlist is empty.')}
      <h2>Support</h2>${table(['Subject', 'Status', 'Updated'], c.tickets.map(t => html`<tr><td><a href="#/support/${t.id}">${t.subject}</a></td><td>${status(t.status)}</td><td>${when(t.updated)}</td></tr>`), 'No questions.')}`;
  },

  async wishlists() {
    const d = await load('/wishlists');
    return html`${head('Wishlists', findBox)}<h2>Most saved items</h2>${table(['Item', '#Times saved'], d.popular.map(p => html`<tr><td>${p.name}</td><td class="num">${p.saves}</td></tr>`), 'Nothing saved yet.')}
      <h2>All saved items</h2>${table(['Customer', 'Email', 'Phone', 'Item', 'Saved'], d.list.map(w => html`<tr><td><a href="#/customers/${w.customer_id}">${w.customer || w.email || 'Guest'}</a></td><td>${w.email}</td><td>${w.phone}</td><td>${w.name}</td><td class="nowrap">${when(w.created)}</td></tr>`), 'Nothing saved yet.')}`;
  },

  async support(id) {
    if (!id) {
      const list = await load('/support');
      return html`${head('Customer support', findBox)}${table(['Subject', 'Name', 'Email', 'Updated', 'Status'], list.map(t => html`<tr><td><a href="#/support/${t.id}">${t.subject}</a></td><td>${t.name}</td><td>${t.email}</td><td class="nowrap">${when(t.updated)}</td><td>${status(t.status)}</td></tr>`), 'No questions yet.')}`;
    }
    const t = await load('/support/' + id);
    handlers.ticket = async s => { await api('POST', `/support/${id}/status`, { status: s }); toast(s === 'Closed' ? 'Conversation closed' : 'Conversation reopened'); render(); };
    handlers.onReply = async form => { await api('POST', `/support/${id}/reply`, values(form)); toast('Reply sent'); await render(); };
    return html`${head(t.subject, html`<button class="btn" data-do="ticket" data-id="${t.status === 'Closed' ? 'Open' : 'Closed'}">${t.status === 'Closed' ? 'Reopen' : 'Close conversation'}</button><a class="btn" href="#/support">All questions</a>`)}
      <p class="muted" style="margin-bottom:14px">${t.name}, ${t.email}. ${status(t.status)}. <a href="#/customers/${t.customer_id}">Customer details</a></p>
      <ol class="chat">${t.messages.map(m => html`<li class="${m.sender}"><b>${m.sender === 'admin' ? m.admin || 'Admin' : t.name}</b> <span class="muted">${when(m.created)}</span><p>${m.body}</p></li>`)}</ol>
      ${t.status !== 'Closed' && html`<form class="stack" data-form="onReply"><label class="f">Your reply<textarea name="body" rows="4" maxlength="2000" required></textarea></label><p class="error" role="alert"></p><div><button class="btn dark">Send reply</button></div></form>`}`;
  },

  async website() {
    const d = await load('/website');
    handlers.onSettings = async form => { await api('PUT', '/settings', values(form)); toast('Settings saved'); await render(); };
    const list = (kind, rows) => html`<div class="panel toggles">${rows.map(s => html`<label>${s.name}<input type="checkbox" data-toggle="/website/${kind}/${s.id}" ${on(s.visible, 'checked')}></label>`)}</div>`;
    return html`${head('Website', html`<a class="btn" href="/" target="_blank">Open website</a>`)}<p class="muted">Switch anything off to hide it from the website. Nothing is deleted.</p>
      <div class="cols"><div><h2>Sections</h2>${list('sections', d.sections)}<h2>Categories</h2>${list('categories', d.categories)}<p class="muted" style="margin-top:8px">To hide a single item, use the switch under <a href="#/items">Items</a>.</p></div>
      ${me.role === 'owner' && html`<div><h2>Settings</h2><form class="panel stack" data-form="onSettings">${f('announcement', 'Top message', d.settings.announcement, { optional: true })}${f('alert_email', 'Send low stock and order alerts to', d.settings.alert_email, { type: 'email', optional: true })}${!d.mailReady && html`<p class="muted">Alerts show in this portal. They are also emailed once email is set up on the server.</p>`}<p class="error" role="alert"></p><button class="btn dark">Save settings</button></form></div>`}</div>`;
  },

  async admins() {
    const list = await load('/admins');
    const form = a => openForm(html`<h1>${a ? 'Edit admin' : 'Add admin'}</h1>${f('id', 'Admin ID (used to log in)', a?.id, { readonly: a })}${f('name', 'Full name', a?.name)}${f('email', 'Email', a?.email, { type: 'email' })}${f('phone', 'Phone', a?.phone, { optional: true })}
      ${pick('role', 'Role', a?.role || 'staff', [['staff', 'Staff: everything except admins, settings and database'], ['owner', 'Owner: full access']])}${f('password', a ? 'New password (leave empty to keep)' : 'Password (10 characters or more)', '', { type: 'password', optional: a, ac: 'new-password' })}${a && check('active', 'Can log in', a.active)}${acts('Save admin')}`,
    d => api(a ? 'PUT' : 'POST', '/admins' + (a ? '/' + a.id : ''), d));
    handlers.add = () => form();
    handlers.edit = id => form(list.find(a => a.id === id));
    return html`${head('Admins', html`<button class="btn dark" data-do="add">Add admin</button>`)}${table(['Admin ID', 'Name', 'Email', 'Phone', 'Role', 'Added', 'Access', ''], list.map(a => html`<tr><td>${a.id}</td><td>${a.name}</td><td>${a.email}</td><td>${a.phone}</td><td>${a.role === 'owner' ? 'Owner' : 'Staff'}</td><td>${when(a.created)}</td><td>${a.active ? html`<span class="good">Active</span>` : html`<span class="bad">Off</span>`}</td><td><button class="link" data-do="edit" data-id="${a.id}">Edit</button></td></tr>`), '')}`;
  },

  async database(id) {
    if (!id) return html`${head('Database', html`${findBox}<a class="btn" href="/admin/api/backup" download>Download backup</a>`)}<p class="muted" style="margin-bottom:12px">Every table behind the shop. This view is read only. The backup holds customers, orders, items and stock, but not photos or passwords. Download one often and keep it private.</p>${table(['Table', '#Rows'], (await load('/database')).map(t => html`<tr><td><a href="#/database/${t.name}">${t.name}</a></td><td class="num">${t.rows}</td></tr>`), '')}`;
    const t = await load('/database/' + id), yes = v => v ? 'Yes' : 'No';
    return html`${head(t.name, html`<a class="btn" href="#/database">All tables</a>`)}<h2>Structure</h2><div class="db">${table(['Table', '#', 'Column', 'Type', 'Nullable', 'Default', 'Primary key', 'References', 'Index'], t.columns.map(c => html`<tr><td>${t.name}</td><td>${c.n}</td><td>${c.name}</td><td>${c.type}</td><td>${yes(c.nullable)}</td><td>${c.default}</td><td>${yes(c.pk)}</td><td>${c.references}</td><td>${c.index}</td></tr>`), '')}</div>
      <h2>Latest rows</h2><div class="db">${table(t.columns.map(c => c.name), t.rows.map(r => html`<tr>${t.columns.map(c => html`<td title="${r[c.name]}">${r[c.name]}</td>`)}</tr>`), 'This table is empty.')}</div>`;
  },
};

/* ---- sale form ---- */
async function saleForm() {
  const items = await load('/sales/items'), today = new Date(Date.now() + 19800e3).toISOString().slice(0, 10);
  const label = i => `${i.name}, ${i.size}${i.color === 'As shown' ? '' : `, ${i.color}`}`;
  openForm(html`<h1>Add sale</h1>
    <fieldset class="ways"><legend>How was it sold?</legend><label><input type="radio" name="channel" value="counter" checked><span>Shop counter</span></label><label><input type="radio" name="channel" value="online"><span>Online</span></label></fieldset>
    <label class="f">Find an item by name or SKU<input type="search" id="findItem" autocomplete="off" placeholder="Shirt, or BG-001-M"></label><div id="hits"></div>
    <div id="lines"></div><p id="sum" role="status"></p>
    ${f('date', 'Date of sale', today, { type: 'date', max: today })}${acts('Save sale')}`,
  d => api('POST', '/sales', { channel: d.channel, date: d.date, lines: lines().map(r => ({ sku: r.dataset.sku, qty: $('[name=qty]', r).value, price: $('[name=price]', r).value })) }));
  const find = $('#findItem'), hits = $('#hits'), box = $('#lines'), lines = () => [...box.children];
  const search = () => {
    const words = find.value.toLowerCase().split(/\s+/).filter(Boolean);
    return words.length ? items.filter(i => words.every(w => `${i.sku} ${label(i)}`.toLowerCase().includes(w))).slice(0, 8) : [];
  };
  const sum = () => { $('#sum').innerHTML = str(lines().length ? html`Total: <b>${rs(lines().reduce((n, r) => n + Math.round($('[name=price]', r).value * 100) * $('[name=qty]', r).value, 0))}</b>` : html`<span class="muted">No items added yet.</span>`); };
  const add = i => {
    if (i.stock < 1) { $('.error', dlg).textContent = `${label(i)} has no stock. If you have it, correct the number under Inventory first.`; return; }
    $('.error', dlg).textContent = '';
    const had = lines().find(r => r.dataset.sku === i.sku);
    if (had) { const q = $('[name=qty]', had); q.value = Math.min(Number(q.value) + 1, i.stock); }
    else box.insertAdjacentHTML('beforeend', str(html`<div class="sline" data-sku="${i.sku}"><span>${label(i)}<small>${i.sku}, ${i.stock} in stock</small></span><label>Qty<input name="qty" type="number" min="1" max="${i.stock}" value="1" required></label><label>Price each (₹)<input name="price" type="number" min="1" step="0.01" value="${i.price / 100}" required></label><button type="button" class="link red" data-off aria-label="Remove ${label(i)}">Remove</button></div>`));
    find.value = ''; hits.innerHTML = ''; find.focus(); sum();
  };
  find.oninput = () => { const found = search(); hits.innerHTML = str(found.length ? found.map(i => html`<button type="button" data-hit="${i.sku}"><span>${label(i)} <small>${i.sku}</small></span><span class="${on(i.stock < 1, 'bad')}">${i.stock} left</span></button>`) : find.value.trim() ? html`<p class="muted">Nothing found.</p>` : ''); };
  // Enter picks the item instead of saving, which also suits a barcode scanner.
  find.onkeydown = e => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const hit = items.find(i => i.sku.toLowerCase() === find.value.trim().toLowerCase()) || (search().length === 1 && search()[0]);
    if (hit) add(hit);
  };
  dlg.firstChild.onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.hit) add(items.find(i => i.sku === b.dataset.hit));
    if ('off' in b.dataset) { b.closest('.sline').remove(); sum(); }
  };
  box.oninput = sum; sum(); find.focus();
}

/* ---- item form ---- */
// base: the item that the new one is another colour of.
function itemForm(p, cats, types, base) {
  let images = p ? p.images.map(i => i.path) : [], link = null, typeId = p?.subcategory_id, looking, turn = 0;
  const named = c => c && c.toLowerCase() !== 'as shown';
  // Older items can hold several colours in one. They keep a colour for each size.
  const mixed = p && new Set(p.variants.map(v => v.color)).size > 1;
  const row = v => html`<div class="vrow" data-sku="${v?.sku}" data-was="${v?.sku && v.stock}"><input name="v_sku" value="${v?.sku}" maxlength="40" aria-label="SKU" placeholder="Automatic"><input name="v_size" value="${v?.size}" required aria-label="Size" placeholder="M">${mixed && html`<input name="v_color" value="${v?.color ?? 'As shown'}" required aria-label="Colour">`}<input name="v_stock" type="number" min="0" value="${v ? v.stock : 0}" required aria-label="Stock"><input name="v_low" type="number" min="0" value="${v?.low_stock_at ?? 3}" required aria-label="Alert at"><button type="button" class="link red" data-row aria-label="Remove size">Remove</button></div>`;
  const rows = p ? p.variants : base ? base.variants.filter((v, i, a) => a.findIndex(x => x.size === v.size) === i).map(v => ({ size: v.size, low_stock_at: v.low_stock_at })) : [null];
  const others = p ? p.colors.filter(c => c.id !== p.id) : [];
  const sizes = html`<h2>Colour, sizes, SKU and stock</h2><p class="muted">${p || base ? 'Each size has its own SKU and its own line in Inventory. Leave SKU empty to get one automatically.' : 'If the item may already be in the shop, enter its SKU and size first. Its details fill in, and what you add becomes another colour of it. Leave SKU empty to get one automatically.'}</p>
    ${!mixed && f('color', 'Colour', p ? p.variants[0]?.color : 'As shown')}${others.length > 0 && html`<p class="muted">Also in the shop in ${others.map(c => c.color).join(', ')}. Edit those from the Items list.</p>`}
    <div id="rows" class="${on(!mixed, 'plain')}"><div class="vrow vhead"><span>SKU</span><span>Size</span>${mixed && html`<span>Colour</span>`}<span>Stock</span><span>Alert at</span><span></span></div>${rows.map(row)}</div><div id="link" role="status"></div><div><button type="button" class="link" id="addRow">Add another size</button></div>`;
  openForm(html`<h1>${p ? 'Edit item' : base ? `Add a colour of ${base.name}` : 'Add item'}</h1>${!p && sizes}${!p && html`<h2>Details</h2>`}${f('name', 'Name', p?.name)}<div class="two">${pick('category_id', 'Category', p?.category_id, cats.map(c => [c.id, c.name]))}${f('price', 'Price (₹)', p ? p.price / 100 : '', { type: 'number', min: 1, step: '0.01' })}</div>
    <label class="f">Type, for the drop-down menu<select name="subcategory_id"></select></label>
    <label class="f">Description<textarea name="description" rows="3">${p?.description}</textarea></label>
    <h2>Photos</h2>${!p && html`<p class="muted">Use photos of this colour.</p>`}<div class="photos" id="photos"></div><label class="f">Add photos (the first one is the main photo)<input type="file" accept="image/*" multiple id="files"></label>
    ${p && sizes}
    ${check('visible', 'Show on website', p ? p.visible : true)}${acts('Save item')}`,
  async (d, form) => {
    const before = link?.id;
    await looking;
    if (link?.id !== before) throw new Error('This item is already in the shop. Check the details that were filled in, then save again.');
    return api(p ? 'PUT' : 'POST', '/products' + (p ? '/' + p.id : ''), {
      name: d.name, category_id: d.category_id, subcategory_id: d.subcategory_id, price: d.price, description: d.description, visible: d.visible, images, color_of: link?.id, base_color: d.base_color,
      variants: [...form.querySelectorAll('.vrow:not(.vhead)')].map(r => ({ sku_was: r.dataset.sku || null, sku: $('[name=v_sku]', r).value, stock_was: r.dataset.was || null, size: $('[name=v_size]', r).value, color: mixed ? $('[name=v_color]', r).value : d.color, stock: $('[name=v_stock]', r).value, low_stock_at: $('[name=v_low]', r).value })),
    });
  });
  const cat = $('[name=category_id]', dlg), listTypes = () => $('[name=subcategory_id]', dlg).innerHTML = str(html`<option value="">No type</option>${types.filter(t => t.category_id === cat.value).map(t => html`<option value="${t.id}" ${on(t.id === typeId, 'selected')}>${t.name}</option>`)}`);
  cat.onchange = listTypes; listTypes();
  const note = (...text) => { $('#link').innerHTML = text.length ? str(html`<div class="note">${text}</div>`) : ''; };
  // Make the new item another colour of x, and copy what has not been typed in yet.
  function linkTo(x) {
    link = x;
    const field = n => $(`[name=${n}]`, dlg);
    if (!named(field('color').value)) field('color').value = '';
    for (const [n, v] of [['name', x.name], ['price', x.price / 100], ['description', x.description]]) if (!field(n).value.trim()) field(n).value = v;
    cat.value = x.category_id; typeId = x.subcategory_id; listTypes();
    const have = x.colors.filter(c => named(c.color)).map(c => c.color).join(', ');
    note(html`<span><b>${x.name} is already in the shop${have && `, in ${have}`}.</b> This will be added as another colour of it. Enter the new colour above.</span>`, !x.variants.some(v => named(v.color)) && f('base_color', 'Colour of the one already in the shop'));
  }
  async function look() {
    const mine = ++turn;
    let hit = null, other = null, asked = false;
    for (const r of dlg.querySelectorAll('.vrow:not(.vhead)')) {
      const sku = $('[name=v_sku]', r).value.trim(), size = $('[name=v_size]', r).value.trim();
      if (!sku || !size) continue;
      const d = await load(`/lookup?sku=${encodeURIComponent(sku)}&size=${encodeURIComponent(size)}`);
      if (mine !== turn || !dlg.open) return;
      asked = true; hit ??= d.item; other ??= d.other && { sku, ...d.other };
    }
    if (hit) { if (hit.id !== link?.id) linkTo(hit); return; }
    link = null;
    const color = $('[name=color]', dlg);
    if (!color.value.trim()) color.value = 'As shown';
    if (other) note(html`<span>SKU ${other.sku} is ${other.name} in size ${other.size}. Enter that size to add another colour of it, or use a different SKU.</span>`);
    else if (asked) note(html`<span>This SKU is not in the shop yet, so this will be a new item.</span>`);
    else note();
  }
  const lookAgain = () => { if (!p && !base) looking = look().catch(x => note(html`<span class="bad">${x.message}</span>`)); };
  if (base) linkTo(base);
  $('#rows').onchange = e => { if (['v_sku', 'v_size'].includes(e.target.name)) lookAgain(); };
  const draw = () => $('#photos').innerHTML = str(images.map((s, i) => html`<div><img src="${s}" alt="">${i > 0 && html`<button type="button" class="link" data-main="${i}">Make main</button> `}<button type="button" class="link red" data-drop="${i}">Remove</button></div>`));
  draw();
  $('#files').onchange = async e => {
    const err = $('.error', dlg), save = $('.btn.dark', dlg);
    save.disabled = true; err.textContent = '';
    try { for (const file of e.target.files) { images.push(await upload(file)); draw(); } } catch (x) { err.textContent = x.message; }
    save.disabled = false; e.target.value = '';
  };
  dlg.firstChild.onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.id === 'addRow') $('#rows').insertAdjacentHTML('beforeend', str(row()));
    if ('row' in b.dataset) { b.closest('.vrow').remove(); lookAgain(); }
    if (b.dataset.drop) { images.splice(b.dataset.drop, 1); draw(); }
    if (b.dataset.main) { images.unshift(...images.splice(b.dataset.main, 1)); draw(); }
  };
}

/* ---- frame and routing ---- */
// On phones, wide tables show each row as a card: name every cell after its column. The layout is in admin.css.
function cards(main) {
  main.querySelectorAll('table').forEach(t => {
    const cols = [...t.querySelectorAll('thead th')].map(h => h.textContent);
    if (cols.length < 5 || t.closest('.db')) return;
    t.classList.add('cards');
    const title = Math.max(0, cols.indexOf(['Subject', 'Name', 'Item', 'Type'].find(n => cols.includes(n))));
    t.querySelectorAll('tbody tr').forEach(r => [...r.cells].forEach((c, i) => {
      if (i === title) c.classList.add('title');
      else if (['Photo', 'Cover'].includes(cols[i])) { c.classList.add('pic'); r.classList.add('haspic'); }
      else if (cols[i]) c.dataset.label = cols[i];
      else c.classList.add('do');
    }));
  });
}
function menu(open) {
  $('.shell')?.classList.toggle('open', open);
  $('.burger')?.setAttribute('aria-expanded', open);
  document.body.classList.toggle('still', open);
}
const MENU = [['', 'Overview'], ['notifications', 'Notifications'], ['sales', 'Sales'], ['orders', 'Orders'], ['items', 'Items'], ['inventory', 'Inventory'], ['categories', 'Categories'], ['discounts', 'Discounts'], ['customers', 'Customers'], ['wishlists', 'Wishlists'], ['support', 'Customer support'], ['website', 'Website'], ['admins', 'Admins', 1], ['database', 'Database', 1]];
let turn = 0;
async function render() {
  const mine = ++turn, [route, query] = location.hash.replace(/^#\/?/, '').split('?'), [name, id] = route.split('/').map(decodeURIComponent);
  handlers = {};
  const main = $('main');
  try {
    const body = await (Object.hasOwn(pages, name || 'home') ? pages[name || 'home'] : pages.home)(id, query);
    if (mine !== turn) return;
    main.innerHTML = str(body);
    cards(main);
    document.querySelectorAll('.side a').forEach(a => a.classList.toggle('on', a.dataset.p === name));
    refreshBadge();
  } catch (e) { if (me && mine === turn) main.innerHTML = str(html`<p class="error">${e.message}</p>`); }
}
const refreshBadge = async () => { try { const { unread } = await load('/notifications'), b = $('#unread'); if (b) for (const x of [b, $('#unreadBar')]) { x.textContent = unread; x.hidden = !unread; } } catch { /* shown on next page load */ } };
setInterval(() => { if (me) refreshBadge(); }, 30000);

function frame() {
  app.innerHTML = str(html`<div class="shell"><header class="bar"><button class="burger" data-do="menu" aria-expanded="false" aria-controls="side"><span class="lines"></span>Menu<i id="unreadBar" hidden></i></button><a href="#/"><img src="/images/logo-light.png" alt="Bansal Garments"></a></header><div class="shade" data-do="menu"></div><nav class="side" id="side" aria-label="Admin"><img src="/images/logo-light.png" alt="Bansal Garments">${MENU.filter(m => !m[2] || me.role === 'owner').map(([p, l]) => html`<a href="#/${p}" data-p="${p}">${l}${p === 'notifications' && html`<i id="unread" hidden></i>`}</a>`)}
    <div class="who">${me.name}<br><button class="link" data-do="password">Change password</button><br><button class="link" data-do="logout">Log out</button></div></nav><main></main></div>`);
  render();
}
async function start() {
  const s = await load('/me');
  me = s.admin;
  if (me) return frame();
  app.innerHTML = str(html`<form class="auth stack"><img src="/images/logo-dark.png" alt="Bansal Garments"><h1>${s.setup ? 'Create the first admin' : 'Admin login'}</h1>
    ${s.setup && html`<p class="muted">On your computer, the setup code is printed in the window where the server is running.</p>${f('code', 'Setup code')}${f('name', 'Full name')}${f('email', 'Email', '', { type: 'email' })}`}
    ${f('id', 'Admin ID', '', { ac: 'username' })}${f('password', s.setup ? 'Password (10 characters or more)' : 'Password', '', { type: 'password', ac: s.setup ? 'new-password' : 'current-password' })}<p class="error" role="alert"></p><button class="btn dark">${s.setup ? 'Create admin' : 'Log in'}</button></form>`);
  $('form', app).onsubmit = e => submit(e, async form => { await api('POST', s.setup ? '/setup' : '/login', values(form)); await start(); });
}
const common = {
  close: () => dlg.close(),
  menu: () => menu(!$('.shell').classList.contains('open')),
  logout: async () => { await api('POST', '/logout'); menu(false); me = null; location.hash = ''; start(); },
  password: () => { menu(false); openForm(html`<h1>Change password</h1>${f('current', 'Current password', '', { type: 'password', ac: 'current-password' })}${f('password', 'New password (10 characters or more)', '', { type: 'password', ac: 'new-password' })}${acts('Change password')}`, d => api('POST', '/password', d)); },
};
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-do]'); if (!b) return;
  try { await (handlers[b.dataset.do] || common[b.dataset.do])?.(b.dataset.id, b); } catch (x) { toast(x.message); }
});
document.addEventListener('click', e => { if (e.target.closest('.side a')) menu(false); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('.shell.open')) { menu(false); $('.burger').focus(); } });
document.addEventListener('submit', e => { const n = e.target.dataset.form; if (n) submit(e, handlers[n]); });
document.addEventListener('change', async e => {
  const t = e.target; if (!t.dataset.toggle) return;
  try { await api('PATCH', t.dataset.toggle, { visible: t.checked }); toast(t.checked ? 'Now showing on the website' : 'Hidden from the website'); } catch (x) { t.checked = !t.checked; toast(x.message); }
});
document.addEventListener('input', e => {
  if (!('filter' in e.target.dataset)) return;
  const q = e.target.value.toLowerCase();
  document.querySelectorAll('main tbody tr').forEach(r => r.hidden = !r.textContent.toLowerCase().includes(q));
});
addEventListener('hashchange', () => { if (dlg.open) dlg.close(); menu(false); scrollTo(0, 0); if (me) render(); });
start().catch(e => { app.textContent = e.message; });
