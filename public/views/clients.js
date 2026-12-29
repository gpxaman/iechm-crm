import { html, icon, money, date, chip, empty, initials, state, byId, wire, act, api } from '../ui.js';
import { clientForm, contactForm, dealForm, activityForm } from '../forms.js';
import { activityList, activityActions } from './tasks.js';
import { docTable } from './billing.js';
import { round2, STATES } from '../shared/calc.js';

let search = '';

/** What a client is worth, in INR. */
function value(clientId) {
  const { deals, documents, settings } = state.data;
  const open = new Set(settings.stages.filter((s) => s.kind === 'open').map((s) => s.name));
  const invoices = documents.filter((d) => d.client_id === clientId && d.type === 'invoice' && d.status === 'issued');
  const all = documents.filter((d) => d.client_id === clientId);
  const sum = (list, f) => round2(list.reduce((a, x) => a + f(x), 0));
  return {
    pipeline: sum(deals.filter((d) => d.client_id === clientId && open.has(d.stage)), (d) => d.value * d.fx_rate),
    billed: sum(invoices, (d) => d.totals.total * d.fx_rate),
    received: sum(all, (d) => sum(d.payments, (p) => p.amount * d.fx_rate)),
    outstanding: sum(invoices, (d) => Math.max(0, d.balance) * d.fx_rate),
  };
}

const latestStage = (clientId) => state.data.deals.find((d) => d.client_id === clientId)?.stage;

export function clients(root) {
  root.innerHTML = String(html`
    <div class="head"><h1>Clients</h1>
      <input type="search" placeholder="Search name, phone, email, GSTIN, tag…" value="${search}" style="width:280px" aria-label="Search clients">
      <a class="button" href="/api/export/clients">${icon('download')} CSV</a>
      <button class="primary" data-do="add">${icon('plus')} New client</button></div>
    <section class="card scroll" id="list"></section>`);

  const draw = () => {
    const q = search.toLowerCase();
    const list = state.data.clients.filter((c) => [c.name, c.contact_person, c.phone, c.email, c.gstin, c.tags, c.city, c.country]
      .join(' ').toLowerCase().includes(q));
    root.querySelector('#list').innerHTML = String(list.length ? html`<table>
      <tr><th>Client</th><th>Phone / email</th><th>Stage</th><th class="num">Open pipeline</th><th class="num">Billed</th><th class="num">Outstanding</th></tr>
      ${list.map((c) => {
      const v = value(c.id);
      return html`<tr data-href="#/clients/${c.id}">
          <td><div class="who"><span class="avatar" aria-hidden="true">${initials(c.name)}</span>
            <div><a href="#/clients/${c.id}"><b>${c.name}</b></a><div class="muted">${c.contact_person}</div></div></div></td>
          <td>${c.phone}<div class="muted">${c.email}</div></td>
          <td>${latestStage(c.id) ? chip(latestStage(c.id)) : ''}</td>
          <td class="num">${money(v.pipeline)}</td><td class="num">${money(v.billed)}</td><td class="num">${money(v.outstanding)}</td></tr>`;
    })}</table>` : search ? empty('No match', 'No client matches that search.')
      : empty('No clients yet', 'Add the first company you are building with.', html`<button class="primary" data-do="add">${icon('plus')} New client</button>`));
  };
  draw();
  root.querySelector('input[type=search]').oninput = (e) => { search = e.target.value; draw(); };
  wire(root, { add: () => clientForm() });
}

export function client(root, id) {
  const c = byId(state.data.clients, id);
  if (!c) { root.innerHTML = '<div class="empty">Client not found.</div>'; return; }
  const { deals, contacts, activities, files, documents } = state.data;
  const mine = (list) => list.filter((x) => x.client_id === c.id);
  const v = value(c.id);
  const detail = (label, text) => (text ? html`<div><span class="muted">${label}</span><br>${text}</div>` : '');

  root.innerHTML = String(html`
    <div class="head"><h1>${c.name}</h1>
      <button data-do="edit">${icon('pencil')} Edit</button>
      <button data-do="addActivity">${icon('calendar-plus')} Follow-up</button>
      <button data-do="addDeal">${icon('plus')} Deal</button>
      <a class="button primary" href="#/billing/new?client=${c.id}">${icon('file-plus')} Billing document</a></div>
    <div class="grid">
      ${[['Open pipeline', v.pipeline], ['Billed', v.billed], ['Received', v.received], ['Outstanding', v.outstanding]]
    .map(([l, n]) => html`<div class="card kpi"><span>${l}</span><b>${money(n)}</b></div>`)}
    </div>
    <section class="card grid">
      ${detail('Contact person', c.contact_person)}${detail('Phone', c.phone)}${detail('Email', c.email)}
      ${detail('Website', c.website)}${detail('GSTIN', c.gstin)}
      ${detail('Address', [c.address, c.city, c.pincode, STATES[c.state_code], c.country].filter(Boolean).join(', '))}
      ${detail('Source', c.source)}${detail('Tags', c.tags)}${detail('Notes', c.notes)}
    </section>
    <div class="cols">
      <div>
        <section class="card"><h2>Deals</h2>
          ${mine(deals).map((d) => html`<div class="item"><div><b>${d.title}</b>
            <div class="muted">${money(d.value, d.currency)} · ${d.probability}%</div></div>${chip(d.stage)}
            <button class="link" data-do="editDeal" data-id="${d.id}">Edit</button></div>`)}
          ${mine(deals).length ? '' : html`<div class="empty">No deals yet.</div>`}
        </section>
        <section class="card"><h2>People</h2>
          ${mine(contacts).map((p) => html`<div class="item"><div><b>${p.name}</b> <span class="muted">${p.role}</span>
            <div class="muted">${[p.phone, p.email].filter(Boolean).join(' · ')}</div></div>
            <button class="link" data-do="editContact" data-id="${p.id}">Edit</button></div>`)}
          <div class="actions"><button data-do="addContact">${icon('user-plus')} Add person</button></div>
        </section>
        <section class="card"><h2>Files</h2>
          ${mine(files).map((f) => html`<div class="item"><div><a href="/api/files/${f.id}">${f.name}</a>
            <div class="muted">${Math.ceil(f.size / 1024)} KB · ${date(f.created_at)}</div></div>
            <button class="link" data-do="removeFile" data-id="${f.id}">Remove</button></div>`)}
          <label>Attach a drawing, spec or PO (max 25 MB)<input type="file" id="upload"></label>
        </section>
      </div>
      <section class="card"><h2>History and follow-ups</h2>
        ${mine(activities).length ? activityList(mine(activities)) : empty('No history yet', 'Log a call or set a follow-up.')}
      </section>
    </div>
    <section class="card scroll"><h2>Quotations and invoices</h2>${docTable(mine(documents))}</section>`);

  wire(root, {
    ...activityActions,
    edit: () => clientForm(c),
    addDeal: () => dealForm(null, c.id),
    editDeal: (dealId) => dealForm(byId(deals, dealId), c.id),
    addContact: () => contactForm(null, c.id),
    editContact: (contactId) => contactForm(byId(contacts, contactId), c.id),
    addActivity: () => activityForm(null, c.id),
    removeFile: (fileId) => confirm('Remove this file?') && act(() => api('DELETE', `files/${fileId}`)),
  });
  root.querySelector('#upload').onchange = (e) => {
    const file = e.target.files[0];
    if (file) act(() => api('POST', `files?client_id=${c.id}&name=${encodeURIComponent(file.name)}`, file), 'File attached');
  };
}
