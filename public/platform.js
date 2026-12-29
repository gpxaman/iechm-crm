// How the screens talk to the server.
import { html } from './html.js';

export const iconUrl = (name) => `/icons/${name}.svg`;

export const pdfPreview = (doc) => html`<iframe title="PDF preview" src="/api/documents/${doc.id}/pdf?v=${Date.now()}"
  style="width:100%;height:85vh;border:1px solid var(--line);border-radius:10px"></iframe>`;

export async function api(method, path, body) {
  const raw = body instanceof Blob;
  const res = await fetch(`/api/${path}`, {
    method,
    headers: { 'x-crm': '1', ...(body && !raw ? { 'Content-Type': 'application/json' } : {}) },
    body: raw ? body : body && JSON.stringify(body),
  }).catch(() => { throw new Error('Cannot reach the CRM server. Is the server window still open?'); });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error || 'Request failed.');
  return out;
}
