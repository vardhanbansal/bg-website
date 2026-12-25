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
      quick.innerHTML = await r.text();
      quick.showModal();
    } else if (t.dataset.remove) { await api('DELETE', '/api/cart', { sku: t.dataset.remove }); location.reload(); }
    else if (t.id === 'logout') { await api('POST', '/api/logout'); location.href = '/'; }
    else if (t.id === 'again') { $('#checkCode').hidden = true; $('#askCode').hidden = false; $('#askCode').email.focus(); }
  } catch (err) { toast(err.message); }
});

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
  async profile(f, d) { await api('POST', '/api/profile', d); toast('Details saved'); },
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
