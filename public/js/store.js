const $ = s => document.querySelector(s);
const quick = $('#quick'), toastEl = $('#toast'), bag = $('#bagCount');

async function api(method, url, body) {
  let r;
  try {
    r = await fetch(url, { method, headers: { 'Content-Type': 'application/json', 'X-Shop': '1' }, body: JSON.stringify(body ?? {}) });
  } catch { throw new Error('No connection. Check your internet and try again.'); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || 'Something went wrong. Please try again.'), { status: r.status });
  return data;
}
let timer;
function toast(text) {
  toastEl.textContent = text;
  toastEl.classList.add('on');
  clearTimeout(timer);
  timer = setTimeout(() => toastEl.classList.remove('on'), 3500);
}
// Carry one message across a page change.
const later = sessionStorage.getItem('toast');
if (later) { sessionStorage.removeItem('toast'); toast(later); }

// Remember the last shop page, so saving account details can return to it.
if (!/^\/(login|account)\b/.test(location.pathname)) sessionStorage.setItem('lastPage', location.pathname + location.search);

// Changing colour keeps the size that was chosen, if the other colour has it.
const chosenSize = root => root.querySelector('[name=sku]:checked')?.dataset.size;
const chooseSize = (root, size) => { const r = [...root.querySelectorAll('[name=sku]:enabled')].find(i => i.dataset.size === size); if (r) r.checked = true; };
const keptSize = sessionStorage.getItem('size');
sessionStorage.removeItem('size');
if (keptSize && $('.buy')) chooseSize($('.buy'), keptSize);
document.querySelectorAll('.buy .colors a').forEach(a => a.addEventListener('click', () => { const s = chosenSize($('.buy')); if (s) sessionStorage.setItem('size', s); }));

const setBag = n => { bag.textContent = n; bag.hidden = !n; };

document.addEventListener('click', async e => {
  const t = e.target.closest('button, dialog');
  if (!t) return;
  try {
    if (t.matches('dialog')) { if (e.target === t) t.close(); }
    else if (t.dataset.open) $('#' + t.dataset.open).showModal();
    else if ('close' in t.dataset) t.closest('dialog').close();
    else if (t.dataset.wish) {
      const { saved } = await api('POST', '/api/wishlist', { id: t.dataset.wish });
      document.querySelectorAll(`[data-wish="${t.dataset.wish}"]`).forEach(b => {
        b.setAttribute('aria-pressed', saved);
        if ('text' in b.dataset) b.textContent = saved ? 'Saved to wishlist' : 'Save to wishlist';
      });
      toast(saved ? 'Saved to your wishlist' : 'Removed from your wishlist');
    } else if (t.dataset.quick) {
      const r = await fetch('/api/quick/' + t.dataset.quick);
      if (!r.ok) throw new Error('This item is no longer available.');
      const markup = await r.text(), size = quick.open && chosenSize(quick);
      quick.innerHTML = markup;
      if (size) chooseSize(quick, size);
      if (quick.open) quick.querySelector('.colors [aria-current]')?.focus(); else quick.showModal();
    } else if (t.dataset.remove) { await api('DELETE', '/api/cart', { sku: t.dataset.remove }); location.reload(); }
    else if (t.dataset.toWishlist) {
      await api('POST', '/api/cart/to-wishlist', { sku: t.dataset.toWishlist });
      sessionStorage.setItem('toast', 'Moved to your wishlist');
      location.reload();
    }
    else if (t.id === 'logout') { await api('POST', '/api/logout'); location.href = '/'; }
    else if (t.id === 'again') { $('#checkCode').hidden = true; $('#askCode').hidden = false; $('#askCode').email.focus(); }
  } catch (err) { toast(err.message); }
});

// On the home page "Contact us" only scrolls, so the phone menu has to be closed.
$('#menu').addEventListener('click', e => { if (e.target.closest('a[href="/#contact"]')) $('#menu').close(); });

document.addEventListener('change', async e => {
  const t = e.target;
  if ('autosubmit' in t.dataset) t.form.submit();
  if (t.dataset.qty) {
    try { await api('PUT', '/api/cart', { sku: t.dataset.qty, qty: Number(t.value) }); location.reload(); }
    catch (err) { toast(err.message); }
  }
});

const go = (url, note) => { if (note) sessionStorage.setItem('toast', note); location.href = url; };
const forms = {
  async askCode(f, d) {
    await api('POST', '/api/login/code', d);
    $('#sentTo').textContent = d.email;
    f.hidden = true;
    const c = $('#checkCode');
    c.hidden = false; c.reset(); c.code.focus();
  },
  async checkCode(f, d) {
    const sku = sessionStorage.getItem('pendingSku');
    const { added } = await api('POST', '/api/login/verify', { email: $('#sentTo').textContent, code: d.code, sku });
    sessionStorage.removeItem('pendingSku');
    go(sku && added ? '/cart' : $('#askCode').dataset.next, sku ? (added ? 'Added to your bag' : 'You are logged in, but that size just sold out') : 'You are logged in');
  },
  async checkout(f, d) { const { id } = await api('POST', '/api/orders', { ...d, total: Number(f.dataset.total) }); location.replace(`/orders/${id}?new`); },
  async profile(f, d) { await api('POST', '/api/profile', d); go(sessionStorage.getItem('lastPage') || '/', 'Details saved'); },
  async newTicket(f, d) { const { id } = await api('POST', '/api/support', d); go('/support/' + id, 'Message sent. We will reply here.'); },
  async reply(f, d) { await api('POST', '/api/support/' + f.dataset.ticket, d); location.reload(); },
};
document.addEventListener('submit', async e => {
  const f = e.target, isCart = 'cart' in f.dataset;
  if (!isCart && !Object.hasOwn(forms, f.id)) return;
  e.preventDefault();
  const btn = f.querySelector('.btn'), err = f.querySelector('.error'), data = Object.fromEntries(new FormData(f));
  btn.disabled = true;
  if (err) err.textContent = '';
  try {
    if (isCart) {
      setBag((await api('POST', '/api/cart', { sku: data.sku })).count);
      if (quick.open) quick.close();
      toast('Added to your bag');
    } else await forms[f.id](f, data);
  } catch (x) {
    if (isCart && x.status === 401) { // cart needs an account: remember the item and add it after login
      sessionStorage.setItem('pendingSku', data.sku);
      location.href = '/login?reason=cart&next=' + encodeURIComponent(location.pathname);
    } else if (err) err.textContent = x.message;
    else toast(x.message);
  }
  btn.disabled = false;
});
// An item is only added after a login that was started by adding to the bag.
if (location.pathname === '/login' && !new URLSearchParams(location.search).has('reason')) sessionStorage.removeItem('pendingSku');

/* ---- drop-down menu: hover with a mouse, tap on touch, Down and Esc on a keyboard ---- */
const topBar = $('.top'), shade = $('.shade'), megaLinks = [...document.querySelectorAll('[data-mega]')];
let menuTimer;
const arrows = p => {
  const x = $('#' + p.id + ' .track-x'), [prev, next] = p.querySelectorAll('[data-slide]');
  prev.disabled = x.scrollLeft < 4;
  next.disabled = x.scrollLeft + x.clientWidth > x.scrollWidth - 4;
  prev.parentNode.style.visibility = prev.disabled && next.disabled ? 'hidden' : '';
};
function showMenu(link) {
  clearTimeout(menuTimer);
  for (const l of megaLinks) {
    l.setAttribute('aria-expanded', l === link);
    $('#' + l.dataset.mega).hidden = l !== link;
  }
  shade.classList.toggle('on', Boolean(link));
  if (link) arrows($('#' + link.dataset.mega));
}
const menuSoon = (link, ms) => { clearTimeout(menuTimer); menuTimer = setTimeout(showMenu, ms, link); };
const mouse = e => e.pointerType === 'mouse';
topBar.addEventListener('pointerover', e => {
  if (!mouse(e)) return;
  const link = e.target.closest('.nav > a');
  if (link) menuSoon(link.dataset.mega ? link : null, 90);
  else if (e.target.closest('.mega')) clearTimeout(menuTimer);
  else menuSoon(null, 200);
});
topBar.addEventListener('pointerleave', e => { if (mouse(e)) menuSoon(null, 200); });
for (const link of megaLinks) {
  const panel = $('#' + link.dataset.mega), track = panel.querySelector('.track-x');
  let touch = false;
  link.addEventListener('pointerdown', e => { touch = !mouse(e); });
  link.addEventListener('click', e => { // first tap opens the menu, second tap opens the page
    if (touch && panel.hidden) { e.preventDefault(); showMenu(link); }
    touch = false;
  });
  link.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); showMenu(link); panel.querySelector('a').focus(); }
  });
  track.addEventListener('scroll', () => arrows(panel), { passive: true });
  panel.querySelectorAll('[data-slide]').forEach(b => b.addEventListener('click', () =>
    track.scrollBy({ left: b.dataset.slide * (track.firstElementChild.offsetWidth + 14), behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' })));
}
document.addEventListener('keydown', e => {
  const open = megaLinks.find(l => l.getAttribute('aria-expanded') === 'true');
  if (e.key === 'Escape' && open) { if ($('#' + open.dataset.mega).contains(document.activeElement)) open.focus(); showMenu(null); }
});
topBar.addEventListener('focusout', e => { if (e.relatedTarget && !e.relatedTarget.closest('.mega')) showMenu(null); });
document.addEventListener('pointerdown', e => { if (!topBar.contains(e.target)) showMenu(null); });
