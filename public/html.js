class Html { constructor(s) { this.s = s; } toString() { return this.s; } }
const escape = (v) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const part = (v) => (v == null || v === false ? '' : Array.isArray(v) ? v.map(part).join('')
  : v instanceof Html ? v.s : escape(v));
/** Every interpolated value is escaped unless it came from html`` itself. */
export const html = (strings, ...values) =>
  new Html(strings.reduce((out, s, i) => out + s + (i < values.length ? part(values[i]) : ''), ''));
