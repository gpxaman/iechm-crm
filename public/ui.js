// Small helpers: safe HTML templating, API calls, dialogs and shared app state.
import { formatMoney, STATES, CURRENCIES } from './shared/calc.js';
import { html } from './html.js';
import { api, iconUrl } from './platform.js';

export { html, api };

export const state = { data: null, render: () => {} };

export const icon = (name) => html`<span class="icon" style="--icon:url(${iconUrl(name)})" aria-hidden="true"></span>`;
export const money = (n, currency = 'INR') => `${currency === 'INR' ? '₹' : `${currency} `}${formatMoney(n, currency)}`;
export const date = (iso) => (iso ? new Date(`${iso.slice(0, 10)}T00:00`).toLocaleDateString('en-IN',
  { day: '2-digit', month: 'short', year: 'numeric' }) : '');
export const chip = (label) => {
  const tone = { overdue: 'hot', 'part paid': 'hot', paid: 'solid', draft: 'off', cancelled: 'off' }[label] || '';
  return html`<span class="chip ${tone}">${label}</span>`;
};
export const empty = (title, note = '', action = '') => html`<div class="empty">
  <img src="/assets/gear.svg" alt=""><b>${title}</b>${note}<br>${action}</div>`;
export const initials = (name) => name.split(/\s+/).filter((w) => /^[\p{L}\p{N}]/u.test(w)).slice(0, 2)
  .map((w) => w[0]).join('').toUpperCase();
export const byId = (list, id) => list.find((x) => x.id === Number(id));
export const clientName = (id) => byId(state.data.clients, id)?.name || '';

export const stateOptions = [['', 'Select state'], ...Object.entries(STATES).map(([k, v]) => [k, `${k} - ${v}`])];
export const currencyOptions = CURRENCIES.map((c) => [c, c]);
export const clientOptions = () => [['', 'Select client'], ...state.data.clients.map((c) => [c.id, c.name])];

export const options = (list, selected) => list.map(([v, l]) =>
  html`<option value="${v}" ${String(v) === String(selected ?? '') ? 'selected' : ''}>${l}</option>`);

let toastTimer;
export function toast(message) {
  const el = document.querySelector('#toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 4500);
}

export async function refresh() {
  state.data = await api('GET', 'data');
  state.render();
}

/** Run a change, show any error, redraw. */
export async function act(fn, done) {
  try {
    const out = await fn();
    await refresh();
    if (out?.warning || done) toast(out?.warning || done);
    return true;
  } catch (e) {
    toast(e.message);
    return false;
  }
}

function field(f, value) {
  const attrs = html`name="${f.name}" ${f.required ? 'required' : ''}`;
  const v = value ?? f.default ?? '';
  let control;
  if (f.type === 'select') control = html`<select ${attrs}>${options(f.options, v)}</select>`;
  else if (f.type === 'textarea') control = html`<textarea ${attrs}>${v}</textarea>`;
  else if (f.type === 'checkbox') {
    return html`<label class="check ${f.wide ? 'wide' : ''}"><input type="checkbox" ${attrs} ${v ? 'checked' : ''}> ${f.label}</label>`;
  } else {
    control = html`<input type="${f.type || 'text'}" ${attrs} value="${v}" ${f.type === 'number' ? 'step="any" min="0"' : ''}>`;
  }
  return html`<label class="${f.wide ? 'wide' : ''}">${f.label}${control}</label>`;
}

/** Modal form. Stays open and shows the message if saving fails. */
export function formDialog({ title, fields, values = {}, submit = 'Save', onSubmit, onDelete }) {
  const dialog = document.createElement('dialog');
  dialog.innerHTML = String(html`<form><h2>${title}</h2>
    <div class="fields">${fields.map((f) => field(f, values[f.name]))}</div>
    <div class="error" hidden></div>
    <div class="actions">
      ${onDelete ? html`<button type="button" class="spacer" data-delete>Delete</button>` : ''}
      <button type="button" data-cancel>Cancel</button>
      <button class="primary">${submit}</button>
    </div></form>`);
  document.body.append(dialog);
  const form = dialog.querySelector('form');
  let busy = false;
  const run = async (fn) => {
    if (busy) return; // a double click must not save twice
    busy = true;
    const error = dialog.querySelector('.error');
    try {
      await fn();
      dialog.close();
      await refresh();
    } catch (e) {
      error.textContent = e.message;
      error.hidden = false;
    } finally {
      busy = false;
    }
  };
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const out = Object.fromEntries(new FormData(form));
    for (const f of fields) if (f.type === 'checkbox') out[f.name] = form.elements[f.name].checked;
    run(() => onSubmit(out));
  });
  dialog.querySelector('[data-cancel]').onclick = () => dialog.close();
  if (onDelete) {
    dialog.querySelector('[data-delete]').onclick = () => confirm('Delete this permanently?') && run(onDelete);
  }
  dialog.addEventListener('close', () => dialog.remove());
  dialog.showModal();
}

/** Delegated clicks: <button data-do="name" data-id="1"> calls handlers.name(id, element). */
export function wire(root, handlers) {
  root.onclick = (e) => {
    const el = e.target.closest('[data-do]');
    if (el) return handlers[el.dataset.do]?.(el.dataset.id, el);
    const row = e.target.closest('tr[data-href]');
    if (row && !e.target.closest('a,button,input')) location.hash = row.dataset.href;
  };
}
