import { html, icon, date, empty, state, clientName, byId, wire, act, api } from '../ui.js';
import { activityForm } from '../forms.js';
import { todayISO } from '../shared/calc.js';

const ICON = { task: 'square-check', call: 'phone', email: 'mail', meeting: 'users', note: 'sticky-note', stage: 'arrow-right' };

export const activityList = (list, showClient) => list.map((a) => html`
  <div class="item ${a.done && a.type === 'task' ? 'done' : ''}">
    ${a.type === 'stage' ? icon(ICON.stage) : html`<input type="checkbox" data-do="toggle" data-id="${a.id}"
      aria-label="Mark done" ${a.done ? 'checked' : ''}>`}
    <div><span class="subject">${a.subject}</span>
      <div class="muted">${icon(ICON[a.type] || 'circle')} ${a.type}
        ${showClient ? html` · <a href="#/clients/${a.client_id}">${clientName(a.client_id)}</a>` : ''}
        ${a.due_date ? html` · due ${date(a.due_date)}` : ''}
        ${!a.done && a.due_date && a.due_date < todayISO() ? html` <span class="chip hot">overdue</span>` : ''}
      </div>
      ${a.details ? html`<div class="muted">${a.details}</div>` : ''}
    </div>
    ${a.type === 'stage' ? '' : html`<button class="link" data-do="editActivity" data-id="${a.id}">Edit</button>`}
  </div>`);

export const activityActions = {
  toggle: (id, el) => act(() => api('PUT', `activities/${id}`, { done: el.checked })),
  editActivity: (id) => {
    const a = byId(state.data.activities, id);
    activityForm(a, a.client_id);
  },
};

let filter = 'open';

export function tasks(root) {
  const list = state.data.activities
    .filter((a) => a.type !== 'stage' && (filter === 'all' || (filter === 'done' ? a.done : !a.done)))
    .sort((a, b) => (a.due_date || '9999').localeCompare(b.due_date || '9999'));
  root.innerHTML = String(html`
    <div class="head"><h1>Follow-ups</h1>
      ${['open', 'done', 'all'].map((f) => html`<button data-do="filter" data-id="${f}" aria-pressed="${f === filter}"
        ${f === filter ? html`style="border-color:var(--ink)"` : ''}>${f[0].toUpperCase() + f.slice(1)}</button>`)}
      <button class="primary" data-do="add">${icon('plus')} Add follow-up</button></div>
    <section class="card">${list.length ? activityList(list, true) : empty('Nothing here', 'Your follow-ups will line up here.')}</section>`);
  wire(root, {
    ...activityActions,
    add: () => activityForm(),
    filter: (f) => { filter = f; state.render(); },
  });
}
