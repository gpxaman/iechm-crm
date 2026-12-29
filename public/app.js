import { html, icon, state, byId, refresh } from './ui.js';
import { dashboard } from './views/dashboard.js';
import { pipeline } from './views/pipeline.js';
import { clients, client } from './views/clients.js';
import { tasks } from './views/tasks.js';
import { billing, editor, viewer } from './views/billing.js';
import { settings } from './views/settings.js';

const NAV = [['dashboard', 'Dashboard', 'layout-dashboard'], ['pipeline', 'Pipeline', 'square-kanban'],
  ['clients', 'Clients', 'building-2'], ['tasks', 'Follow-ups', 'calendar-check'],
  ['billing', 'Billing', 'receipt-indian-rupee'], ['settings', 'Settings', 'settings']];

function route(root) {
  const [path, query] = location.hash.replace(/^#\//, '').split('?');
  const [page = 'dashboard', id, action] = path.split('/');
  const params = new URLSearchParams(query);
  document.querySelector('#nav').innerHTML = String(html`${NAV.map(([key, label, glyph]) =>
    html`<a href="#/${key}" class="${key === (page || 'dashboard') ? 'active' : ''}">${icon(glyph)} ${label}</a>`)}`);

  if (page === 'clients') return id ? client(root, id) : clients(root);
  if (page === 'billing') {
    if (id === 'new') return editor(root, null, params);
    if (!id) return billing(root);
    const doc = byId(state.data.documents, id);
    if (!doc) { root.innerHTML = '<div class="empty">Document not found.</div>'; return; }
    return action === 'edit' && doc.status === 'draft' ? editor(root, doc, params) : viewer(root, doc);
  }
  const views = { pipeline, tasks, settings, dashboard };
  return (views[page] || dashboard)(root);
}

const EYEBROW = { pipeline: 'Lead to delivery', clients: 'Partners we build with', tasks: 'Keep it moving',
  billing: 'Quotations and invoices', settings: 'Calibration' };
let shown;

state.render = () => {
  const root = document.querySelector('#view');
  root.classList.toggle('enter', shown !== location.hash);
  shown = location.hash;
  root.onclick = root.oninput = root.onchange = null;
  route(root);
  const title = root.querySelector('.head h1');
  if (title && !title.dataset.eyebrow) title.dataset.eyebrow = EYEBROW[location.hash.split('/')[1]?.split('?')[0]] || 'IECHM';
};
addEventListener('hashchange', () => {
  document.querySelectorAll('dialog').forEach((d) => d.close());
  if (state.data) state.render();
});
refresh().catch((e) => { document.querySelector('#view').textContent = e.message; });
