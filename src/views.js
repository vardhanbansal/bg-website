import { html, raw, rupees, date } from './html.js';
import { salePrice, isNamed } from './shop.js';

export const SITE = (process.env.SITE_URL || process.env.RENDER_EXTERNAL_URL || 'https://bansalgarments.vercel.app').replace(/\/$/, '');
const icon = d => raw(`<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`);
const I = {
  search: icon('<circle cx="10.5" cy="10.5" r="6.5"/><path d="m20 20-4.8-4.8"/>'),
  user: icon('<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.500 8 6.500"/>'),
  heart: icon('<path d="M12 20.500S3.500 15.500 3.500 9.300A4.600 4.600 0 0 1 12 6.800a4.600 4.600 0 0 1 8.500 2.500c0 6.200-8.500 11.200-8.500 11.200z"/>'),
  bag: icon('<path d="M5 8h14l1 13H4z"/><path d="M8.500 10V7a3.500 3.500 0 0 1 7 0v3"/>'),
  menu: icon('<path d="M3 7h18M3 12h18M3 17h18"/>'),
  prev: icon('<path d="m14.500 5-7 7 7 7"/>'),
  next: icon('<path d="m9.500 5 7 7-7 7"/>'),
  close: icon('<path d="m5 5 14 14M19 5 5 19"/>'),
};
export const PHONES = [['Vinod Kumar Bansal', '+919416215060', '94162 15060'], ['Harsh Bansal', '+919354033746', '93540 33746']];
export const MAP = 'https://www.google.com/maps/search/?api=1&query=Bansal+Garments+Main+Bazaar+Farrukhnagar+Gurugram+122506';
export const INSTA = 'https://www.instagram.com/bg_bansal_garments_';

// Drop-down panel: item types on the left, sliding photo cards on the right.
const mega = c => c.types.length > 0 && html`<div class="mega" id="mega-${c.id}" hidden>
  <p class="mega-title">${c.name}</p>
  <ul class="mega-links"><li><a href="/c/${c.id}">All ${c.name}</a></li>${c.types.map(t => html`<li><a href="/c/${c.id}/${t.id}">${t.name}</a></li>`)}</ul>
  <div class="mega-cards"><div class="arrows"><button data-slide="-1" aria-label="Previous photos">${I.prev}</button><button data-slide="1" aria-label="More photos">${I.next}</button></div>
  <div class="track-x">${c.types.filter(t => t.image).map(t => html`<a href="/c/${c.id}/${t.id}" tabindex="-1"><img src="${t.image}" alt="" loading="lazy"><span>${t.name}</span></a>`)}</div></div></div>`;

export function layout(ctx, { title, description, path, body, noindex, jsonld, image = '/images/share.jpg' }) {
  const { cats, show, user, bag, announcement, active } = ctx;
  const nav = cats.map(c => html`<a href="/c/${c.id}" ${active === c.id && raw('aria-current="page"')}>${c.name}</a>`);
  return '<!DOCTYPE html>\n' + html`<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
${description && html`<meta name="description" content="${description}">`}
${noindex ? raw('<meta name="robots" content="noindex">') : html`<link rel="canonical" href="${SITE}${path}">
<meta property="og:type" content="website"><meta property="og:title" content="${title}">
<meta property="og:description" content="${description}"><meta property="og:image" content="${SITE}${image}">
<meta name="twitter:card" content="summary_large_image">
<meta property="og:url" content="${SITE}${path}">`}
<link rel="icon" href="/images/favicon.png">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Jost:wght@400;500;600&display=swap">
<link rel="stylesheet" href="/css/store.css">
${jsonld && raw(`<script type="application/ld+json">${JSON.stringify(jsonld).replace(/</g, '\\u003c')}</script>`)}
<script src="/js/store.js" defer></script>
</head><body>
<a class="skip" href="#main">Skip to content</a>
${show.announcement && announcement && html`<p class="notice-bar">${announcement}</p>`}
<header class="top">
  <button class="icon burger" data-open="menu" aria-label="Open menu">${I.menu}</button>
  <nav class="nav" aria-label="Categories">${cats.map(c => html`<a href="/c/${c.id}" ${active === c.id && raw('aria-current="page"')} ${c.types.length > 0 && html`data-mega="mega-${c.id}" aria-expanded="false" aria-controls="mega-${c.id}"`}>${c.name}</a>${mega(c)}`)}</nav>
  <a class="logo" href="/"><img src="/images/logo-dark.png" width="900" height="450" alt="Bansal Garments, home"></a>
  <div class="tools">
    ${show.contact && html`<a class="contact-link" href="/#contact">Contact us</a>`}
    <a class="icon" href="/search" aria-label="Search">${I.search}</a>
    <a class="icon" href="${user ? '/account' : '/login'}" aria-label="${user ? 'My account' : 'Log in'}">${I.user}</a>
    ${show.wishlist && html`<a class="icon" href="/wishlist" aria-label="Wishlist">${I.heart}</a>`}
    <a class="icon" href="/cart" aria-label="Shopping bag">${I.bag}<span class="count" id="bagCount" ${!bag && raw('hidden')}>${bag}</span></a>
  </div>
</header>
<div class="shade"></div>
<dialog class="drawer" id="menu" aria-label="Menu">
  <button class="icon" data-close aria-label="Close menu">${I.close}</button>
  <nav>${cats.map(c => c.types.length ? html`<details name="cats"><summary>${c.name}</summary><a href="/c/${c.id}">All ${c.name}</a>${c.types.map(t => html`<a href="/c/${c.id}/${t.id}">${t.name}</a>`)}</details>` : html`<a href="/c/${c.id}">${c.name}</a>`)}</nav>
  <nav class="minor"><a href="${user ? '/account' : '/login'}">${user ? 'My account' : 'Log in'}</a>
  ${show.wishlist && html`<a href="/wishlist">Wishlist</a>`}${show.support && html`<a href="/support">Customer support</a>`}${show.contact && html`<a href="/#contact">Contact us</a>`}</nav>
</dialog>
<main id="main">${body}</main>
<footer class="foot">
  <div class="foot-in">
    <img src="/images/logo-light.png" width="900" height="450" alt="Bansal Garments" loading="lazy">
    <div><h2>Shop</h2>${nav}</div>
    <div><h2>Help</h2>${show.support && html`<a href="/support">Customer support</a>`}${show.faq && html`<a href="/#faq">Questions and answers</a>`}<a href="/account">My orders</a><a href="/cart">Shopping bag</a></div>
    <div><h2>Visit us</h2><p>Main Bazaar, Farrukhnagar<br>Gurugram, Haryana 122506</p><p>Open daily, 9 AM to 8 PM</p><a href="${MAP}" target="_blank" rel="noopener">Get directions</a></div>
    <div><h2>Contact</h2>${PHONES.map(([n, t, d]) => html`<a href="tel:${t}">${d}<small>${n}</small></a>`)}<a href="${INSTA}" target="_blank" rel="noopener">Instagram</a></div>
  </div>
  <p class="copy">© ${new Date().getFullYear()} Bansal Garments</p>
</footer>
<dialog class="sheet" id="quick" aria-labelledby="quickTitle"></dialog>
<div class="toast" id="toast" role="status"></div>
</body></html>`;
}

const price = p => p.percent
  ? html`<span class="price"><s>${rupees(p.price)}</s> <b class="sale">${rupees(salePrice(p))}</b> <span class="off">${p.percent}% off</span></span>`
  : html`<span class="price">${rupees(p.price)}</span>`;

const heartBtn = (ctx, id) => ctx.show.wishlist && html`<button class="heart" data-wish="${id}" aria-pressed="${ctx.wished.has(id) ? 'true' : 'false'}" aria-label="Save to wishlist">${I.heart}</button>`;

const sizeText = l => `Size ${l.size}${isNamed(l.color) ? `, ${l.color}` : ''}`;

export const tile = ctx => p => html`<article class="tile">
  <a class="tile-img" href="/p/${p.id}" tabindex="-1" aria-hidden="true">${p.image ? html`<img src="${p.image}" alt="" loading="lazy">` : html`<span class="noimg">Photo coming soon</span>`}</a>
  ${heartBtn(ctx, p.id)}
  ${p.stock > 0 ? html`<button class="add" data-quick="${p.id}" aria-label="Add ${p.name}${isNamed(p.color) && `, ${p.color},`} to bag">Add to bag</button>` : html`<span class="add out">Sold out</span>`}
  <h3><a href="/p/${p.id}">${p.name}</a></h3>
  ${isNamed(p.color) && html`<p class="muted">${p.color}</p>`}
  ${price(p)}
</article>`;
const grid = (ctx, list) => html`<div class="grid">${list.map(tile(ctx))}</div>`;

// Shown on the home page and given to search engines and AI assistants, so both always match.
export const faqs = cats => [
  ['Where is Bansal Garments?', 'Bansal Garments is in Main Bazaar, Farrukhnagar, Gurugram, Haryana 122506. The shop is open daily, 9 AM to 8 PM.'],
  ['What does Bansal Garments sell?', `We sell clothes for men, girls and kids. Our online categories are ${andList(cats.map(c => c.name))}.`],
  ['Do you deliver?', 'Delivery is not available at the moment. You can order online and collect your order from our shop in Main Bazaar, Farrukhnagar.'],
  ['How do I order online?', 'Add items to your bag, log in with your email address and place your order. Your order page shows when it is ready to collect.'],
  ['How do I pay?', 'Pay at the shop when you collect your order.'],
  ['Can I return or exchange an item?', 'Items can be exchanged at our shop within 3 days of collecting them. We do not offer refunds. For help with an exchange, call 94162 15060.'],
].filter(([q]) => cats.length || !q.startsWith('What does'));

export function home(ctx, { fresh, faqs }) {
  const { show, cats } = ctx;
  const has = id => cats.some(c => c.id === id);
  const link = id => has(id) ? `/c/${id}` : '/search';
  return html`
${show.hero ? html`<section class="hero">
  <a href="${link('girls')}"><img src="/images/1544022613-e87ca75a784a.jpg" alt="Woman in an olive utility jacket" fetchpriority="high"></a>
  <a href="${link('men')}"><img src="/images/1622519407650-3df9883f76a5.jpg" alt="Man in a black t-shirt and jeans"></a>
  <div class="hero-text"><h1>Clothes for the whole family</h1>
    <p class="hero-links">${has('girls') && html`<a class="btn light" href="/c/girls">Shop girls</a>`}${has('men') && html`<a class="btn light" href="/c/men">Shop men</a>`}</p></div>
</section>` : html`<h1 class="skip">Bansal Garments, clothing shop in Farrukhnagar</h1>`}
${show.categories && html`<section class="block"><h2>Shop by category</h2><div class="cats">${cats.map(c => html`<a href="/c/${c.id}">${c.cover && html`<img src="${c.cover}" alt="" loading="lazy">`}<span>${c.name}</span></a>`)}</div></section>`}
${show.new_arrivals && fresh.length > 0 && html`<section class="block"><h2>New arrivals</h2>${grid(ctx, fresh)}</section>`}
${show.season && (has('kids-winter') || has('kids-summer')) && html`<section class="pair">
  ${has('kids-winter') && html`<a href="/c/kids-winter"><img src="/images/1519238263530-99bdd11df2ea.jpg" alt="Boy in a navy cardigan" loading="lazy"><span><b>Kids' winter</b>Cardigans, sweaters and jackets</span></a>`}
  ${has('kids-summer') && html`<a href="/c/kids-summer"><img src="/images/1518831959646-742c3a14ebf7.jpg" alt="Girl in a polka dot top" loading="lazy"><span><b>Kids' summer</b>Light cotton t-shirts and tops</span></a>`}
</section>`}
${show.about && html`<section class="about"><img src="/images/monogram-dark.png" width="480" height="341" alt="" loading="lazy"><div><h2>A family shop in Main Bazaar</h2>
  <p>Bansal Garments sells men's, girls' and kids' wear in Farrukhnagar, with new stock every season and fair prices for every budget.</p></div></section>`}
${faqs.length > 0 && html`<section class="block faq" id="faq"><h2>Questions and answers</h2>${faqs.map(([q, a]) => html`<details><summary>${q}</summary><p>${a}</p></details>`)}</section>`}
${show.contact && html`<section class="block visit" id="contact"><h2>Contact us</h2><div class="visit-in">
  <div><p>Main Bazaar, Farrukhnagar<br>Gurugram, Haryana 122506</p><p>Open daily, 9 AM to 8 PM</p><a class="btn" href="${MAP}" target="_blank" rel="noopener">Get directions</a> <a class="btn" href="${INSTA}" target="_blank" rel="noopener">Instagram</a></div>
  ${PHONES.map(([n, t, d]) => html`<div><p><b>${n}</b><br>${d}</p><a class="btn" href="tel:${t}">Call</a> <a class="btn" href="https://wa.me/${t.slice(1)}" target="_blank" rel="noopener">WhatsApp</a></div>`)}
</div></section>`}`;
}

// One or two plain sentences about a category, for visitors, search engines and AI assistants.
const andList = a => a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a.at(-1)}` : a[0];
export function about(cat, type, list) {
  const range = `${cat.name.toLowerCase()} range`;
  const what = type ? `${type.name} from our ${range} at Bansal Garments in Farrukhnagar, Gurugram.`
    : `The ${range} at Bansal Garments in Farrukhnagar, Gurugram${cat.types.length ? ` includes ${andList(cat.types.map(t => t.name.toLowerCase()))}` : ' changes every season'}.`;
  return what + (list.length ? ` Prices start at ${rupees(Math.min(...list.map(salePrice)))}.` : '');
}
export const listing = (ctx, { cat, type, list, sort }) => html`<section class="block page">
  <div class="list-head"><h1>${type ? type.name : cat.name}</h1><span>${list.length} ${list.length === 1 ? 'item' : 'items'}</span>
  <form action="/c/${cat.id}${type && `/${type.id}`}"><label>Sort by <select name="sort" data-autosubmit>${[['new', 'Newest'], ['low', 'Price: low to high'], ['high', 'Price: high to low']].map(([v, l]) => html`<option value="${v}" ${v === sort && raw('selected')}>${l}</option>`)}</select></label></form></div>
  <p class="intro">${about(cat, type, list)} Order online and pay when you collect from our shop in Main Bazaar, open daily from 9 AM to 8 PM.</p>
  ${cat.types.length > 0 && html`<nav class="chips" aria-label="Types"><a href="/c/${cat.id}" ${!type && raw('aria-current="page"')}>All</a>${cat.types.map(t => html`<a href="/c/${cat.id}/${t.id}" ${type?.id === t.id && raw('aria-current="page"')}>${t.name}</a>`)}</nav>`}
  ${list.length ? grid(ctx, list) : html`<p class="empty">There is nothing in this category yet. New stock arrives every season.</p>`}
</section>`;

export const search = (ctx, { q, list }) => html`<section class="block page">
  <form class="search" action="/search"><label for="q">Search the shop</label><div><input id="q" name="q" type="search" value="${q}" maxlength="80" placeholder="Shirts, jeans, jackets" autofocus><button class="btn dark">Search</button></div></form>
  ${q && html`<p class="muted">${list.length ? `${list.length} found for “${q}”` : `Nothing found for “${q}”. Try a shorter word.`}</p>`}
  ${grid(ctx, list)}</section>`;

const sizes = p => {
  const many = new Set(p.variants.map(v => v.color)).size > 1;
  return html`<fieldset class="sizes"><legend>${many ? 'Size and colour' : 'Size'}</legend>${p.variants.map(v => html`<label><input type="radio" name="sku" value="${v.sku}" data-size="${v.size}" required ${!v.stock && raw('disabled')}><span>${v.size}${many && `, ${v.color}`}</span></label>`)}</fieldset>`;
};
// The other colours of the item: links on its page, buttons in the "Add to bag" window.
const colors = (p, inWindow) => (p.colors.length > 1 || isNamed(p.color)) && html`<div class="colors"><p>Colour: <b>${isNamed(p.color) ? p.color : 'As shown'}</b></p>${p.colors.length > 1 && html`<ul>${p.colors.map(c => {
  const face = html`${c.image ? html`<img src="${c.image}" alt="">` : html`<span class="noimg"></span>`}<span class="face"><b>${c.color}</b>${rupees(salePrice(c))}${c.percent > 0 && html`<s>${rupees(c.price)}</s><i>${c.percent}% off</i>`}${c.stock <= 0 && html`<small>Sold out</small>`}</span>`, here = c.id === p.id && raw('aria-current="true"');
  return html`<li>${inWindow ? html`<button type="button" data-quick="${c.id}" ${here}>${face}</button>` : html`<a href="/p/${c.id}" ${here}>${face}</a>`}</li>`;
})}</ul>`}</div>`;
export const quick = p => html`<button class="icon" data-close aria-label="Close">${I.close}</button>
<form data-cart><h2 id="quickTitle">${p.name}</h2>${price(p)}${sizes(p)}${colors(p, true)}${p.stock > 0 ? html`<button class="btn dark wide">Add to bag</button>` : html`<p class="empty">Sold out in every size.</p>`}</form>`;

export const product = (ctx, p, related) => html`<div class="pdp">
  <div class="shots">${p.images.length ? p.images.map((i, n) => html`<img src="${i.path}" alt="${n ? '' : p.name}">`) : html`<span class="noimg">Photo coming soon</span>`}</div>
  <div class="buy"><nav class="crumb"><a href="/">Home</a> / <a href="/c/${p.category_id}">${p.category}</a>${p.type_visible === 1 && html` / <a href="/c/${p.category_id}/${p.subcategory_id}">${p.type}</a>`}</nav>
    <h1>${p.name}</h1>${price(p)}
    <form data-cart>${sizes(p)}${colors(p)}
      ${p.stock > 0 ? html`<button class="btn dark wide">Add to bag</button>` : html`<p class="empty">Sold out in every size.</p>`}
    </form>
    ${ctx.show.wishlist && html`<button class="btn wide" data-wish="${p.id}" data-text aria-pressed="${ctx.wished.has(p.id) ? 'true' : 'false'}">${ctx.wished.has(p.id) ? 'Saved to wishlist' : 'Save to wishlist'}</button>`}
    ${p.description && html`<h2>Details</h2><p class="desc">${p.description}</p>`}
    <h2>Collection and payment</h2><p>Order online, then collect and pay at our shop in Main Bazaar, Farrukhnagar. Delivery is not available at the moment.</p>
    <h2>Exchanges</h2><p>Items can be exchanged at our shop within 3 days of collecting them. We do not offer refunds.</p>
  </div></div>
  ${related.length > 0 && html`<section class="block"><h2>More in ${p.category}</h2>${grid(ctx, related)}</section>`}`;

export const wishlist = (ctx, list) => html`<section class="block page"><h1>Wishlist</h1>
  ${!ctx.user && list.length > 0 && html`<p class="muted"><a href="/login?next=/wishlist">Log in</a> to keep this list on all your devices.</p>`}
  ${list.length ? grid(ctx, list) : html`<p class="empty">Nothing saved yet. Tap the heart on any item to keep it here.</p><a class="btn dark" href="/">Browse the shop</a>`}</section>`;

const totals = c => html`<dl class="totals"><div><dt>Subtotal</dt><dd>${rupees(c.subtotal)}</dd></div>
  ${c.discount > 0 && html`<div><dt>Discount</dt><dd>−${rupees(c.discount)}</dd></div>`}
  ${c.shipping > 0 && html`<div><dt>Delivery</dt><dd>${rupees(c.shipping)}</dd></div>`}
  <div class="sum"><dt>Total</dt><dd>${rupees(c.total)}</dd></div></dl>`;

export const cart = (ctx, c) => html`<section class="block page narrow"><h1>Shopping bag</h1>
  ${c.lines.length ? html`<div class="split"><ul class="lines">${c.lines.map(l => html`<li>${l.image ? html`<img src="${l.image}" alt="">` : html`<span class="noimg"></span>`}
    <div><h2><a href="/p/${l.product_id}">${l.name}</a></h2><p class="muted">${sizeText(l)}</p>
    ${!l.available && html`<p class="error">${l.stock > 0 && l.price ? `Only ${l.stock} left. Lower the quantity.` : 'Sold out. Remove it to continue.'}</p>`}
    <p class="line-tools"><label>Qty <select data-qty="${l.sku}">${Array.from({ length: Math.max(Math.min(l.stock, 10), l.qty) }, (_, i) => html`<option ${i + 1 === l.qty && raw('selected')}>${i + 1}</option>`)}</select></label>
    ${ctx.show.wishlist && html`<button class="link" data-to-wishlist="${l.sku}" aria-label="Move ${l.name}, ${sizeText(l)}, to wishlist">Move to wishlist</button>`}
    <button class="link" data-remove="${l.sku}">Remove</button></p></div>
    <p class="price">${l.sale < l.price && html`<s>${rupees(l.price * l.qty)}</s> `}${rupees(l.sale * l.qty)}</p></li>`)}</ul>
  <aside>${totals(c)}${c.problem ? html`<p class="error">Fix the items marked in your bag to continue.</p>` : html`<a class="btn dark wide" href="/checkout">Check out</a>`}</aside></div>`
  : html`<p class="empty">Your bag is empty.</p><a class="btn dark" href="/">Browse the shop</a>`}</section>`;

const field = (name, label, o = {}) => html`<label class="f">${label}<input name="${name}" type="${o.type || 'text'}" value="${o.value}" autocomplete="${o.ac || 'off'}" maxlength="${o.max || 120}" ${o.mode && html`inputmode="${o.mode}"`} ${o.pattern && html`pattern="${o.pattern}" title="${o.hint}"`} ${!o.optional && raw('required')}></label>`;
const PHONE = { type: 'tel', ac: 'tel', max: 16, mode: 'tel' };

export const login = (ctx, { next, reason }) => html`<section class="auth"><img src="/images/monogram-dark.png" width="480" height="341" alt="">
  <h1>Log in or sign up</h1><p>${reason === 'cart' ? 'Log in to add items to your bag. ' : ''}We'll email you a 6-digit code. There is no password to remember.</p>
  <form id="askCode" data-next="${next}">${field('email', 'Email address', { type: 'email', ac: 'email', max: 200 })}<button class="btn dark wide">Send code</button><p class="error" role="alert"></p></form>
  <form id="checkCode" hidden><p>Enter the code sent to <b id="sentTo"></b></p>${field('code', '6-digit code', { ac: 'one-time-code', mode: 'numeric', max: 6, pattern: '[0-9]{6}', hint: 'The 6 digits from the email' })}
    <button class="btn dark wide">Verify and log in</button><p class="error" role="alert"></p><button type="button" class="link" id="again">Use another email or get a new code</button></form></section>`;

export const checkout = (ctx, c) => html`<section class="block page narrow"><h1>Check out</h1><div class="split">
  <form id="checkout" class="stack" data-total="${c.total}"><h2>Your details</h2>
    ${field('recipient', 'Full name', { value: ctx.user.name, ac: 'name' })}
    ${field('phone', 'Mobile number', { ...PHONE, value: ctx.user.phone })}
    <h2>Collect from our shop</h2><p>Bansal Garments, Main Bazaar, Farrukhnagar<br>Gurugram, Haryana 122506<br>Open daily, 9 AM to 8 PM</p>
    <p>Pay at the shop when you collect. Items can be exchanged within 3 days of collecting them, but not refunded.</p><button class="btn dark wide">Place order, ${rupees(c.total)}</button><p class="error" role="alert"></p></form>
  <aside><ul class="mini">${c.lines.map(l => html`<li>${l.qty} × ${l.name}, ${sizeText(l).replace('Size', 'size')}<span>${rupees(l.price * l.qty)}</span></li>`)}</ul>${totals(c)}</aside></div></section>`;

export const account = (ctx, { orders }) => html`<section class="block page narrow"><h1>My account</h1><div class="split">
  <div><h2>Orders</h2>${orders.length ? html`<ul class="rows">${orders.map(o => html`<li><a href="/orders/${o.id}"><b>${o.id}</b><span>${date(o.created)}</span><span>${o.status}</span><span>${rupees(o.total)}</span></a></li>`)}</ul>` : html`<p class="empty">You haven't ordered anything yet.</p>`}</div>
  <aside><h2>Your details</h2><form id="profile" class="stack"><p class="muted">${ctx.user.email}</p>${field('name', 'Full name', { value: ctx.user.name, ac: 'name' })}${field('phone', 'Mobile number', { ...PHONE, value: ctx.user.phone })}
  <button class="btn dark wide">Save details</button><p class="error" role="alert"></p></form><button class="link" id="logout">Log out</button></aside></div></section>`;

export const order = (ctx, o, isNew) => html`<section class="block page narrow">
  <h1>${isNew ? 'Thank you, your order is placed' : `Order ${o.id}`}</h1><p class="muted">Order ${o.id}, placed ${date(o.created)}</p><div class="split">
  <div><h2>Status: ${o.status}</h2><ol class="track">${o.events.map(e => html`<li><b>${e.status}</b> ${date(e.created)}</li>`)}</ol>
  <h2>Items</h2><ul class="lines">${o.items.map(i => html`<li>${i.image ? html`<img src="${i.image}" alt="">` : html`<span class="noimg"></span>`}<div><h3>${i.name}</h3><p class="muted">${sizeText(i)}, quantity ${i.qty}</p></div><p class="price">${rupees(i.unit_price * i.qty)}</p></li>`)}</ul></div>
  <aside>${totals(o)}<p>${o.payment}</p>${o.street ? html`<h2>Delivery to</h2><p>${o.recipient}<br>${o.street}<br>${o.city}, ${o.state} ${o.zip}<br>${o.phone}</p>`
    : html`<h2>Collect from our shop</h2><p>We'll show “Ready to collect” here once your order is ready.</p><p>Main Bazaar, Farrukhnagar<br>Gurugram, Haryana 122506<br>Open daily, 9 AM to 8 PM</p><p><a class="link" href="${MAP}" target="_blank" rel="noopener">Get directions</a></p><h2>Collected by</h2><p>${o.recipient}<br>${o.phone}</p>`}</aside></div></section>`;

export const support = (ctx, tickets) => html`<section class="block page narrow"><h1>Customer support</h1><div class="split">
  <div><h2>Ask us a question</h2><form id="newTicket" class="stack">${field('name', 'Your name', { value: ctx.user?.name, ac: 'name' })}${field('email', 'Email address', { type: 'email', value: ctx.user?.email, ac: 'email', max: 200 })}${field('subject', 'What is it about?')}
  <label class="f">Your message<textarea name="body" rows="5" maxlength="2000" required></textarea></label><button class="btn dark">Send message</button><p class="error" role="alert"></p></form></div>
  <aside><h2>Your messages</h2>${tickets.length ? html`<ul class="rows">${tickets.map(t => html`<li><a href="/support/${t.id}"><b>${t.subject}</b><span>${t.status}</span></a></li>`)}</ul>` : html`<p class="muted">Our replies will appear here.</p>`}
  <h2>Prefer to call?</h2>${PHONES.map(([n, t, d]) => html`<p>${n}<br><a href="tel:${t}">${d}</a></p>`)}</aside></div></section>`;

export const ticket = (ctx, t, messages) => html`<section class="block page narrow"><nav class="crumb"><a href="/support">Customer support</a></nav><h1>${t.subject}</h1><p class="muted">${t.status}</p>
  <ol class="chat">${messages.map(m => html`<li class="${m.sender}"><b>${m.sender === 'admin' ? 'Bansal Garments' : 'You'}</b><p>${m.body}</p><small>${date(m.created)}</small></li>`)}</ol>
  ${t.status === 'Closed' ? html`<p>This conversation is closed. <a href="/support">Start a new one</a> if you need more help.</p>` : html`<form id="reply" class="stack" data-ticket="${t.id}"><label class="f">Your reply<textarea name="body" rows="4" maxlength="2000" required></textarea></label><button class="btn dark">Send reply</button><p class="error" role="alert"></p></form>`}</section>`;

export const message = (title, text) => html`<section class="block page"><h1>${title}</h1><p class="empty">${text}</p><a class="btn dark" href="/">Go to the shop</a></section>`;
