// Tagged template that escapes every value unless it is itself html``.
class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const out = v => v instanceof Safe ? v.s
  : Array.isArray(v) ? v.map(out).join('')
  : v == null || v === false || v === true ? ''
  : String(v).replace(/[&<>"']/g, c => ESC[c]);
export const html = (parts, ...vals) => new Safe(parts.reduce((s, p, i) => s + out(vals[i - 1]) + p));
export const raw = s => new Safe(s);
export const rupees = p => '₹' + (p / 100).toLocaleString('en-IN', { minimumFractionDigits: p % 100 ? 2 : 0 });
export const date = t => new Date(t * 1000).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
