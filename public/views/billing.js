import { html, icon, money, date, chip, state, byId, wire, act, api, options, toast, refresh, formDialog,
  clientOptions, currencyOptions, stateOptions, empty } from '../ui.js';
import { pdfPreview } from '../platform.js';
import { computeTotals, supplyType, isExport, amountInWords, todayISO, DOC_TYPES } from '../shared/calc.js';

export const docTable = (list) => (list.length ? html`<table>
  <tr><th>Number</th><th>Type</th><th>Client</th><th>Date</th><th>Status</th><th class="num">Total</th><th class="num">Balance</th></tr>
  ${list.map((d) => html`<tr data-href="#/billing/${d.id}">
    <td><a href="#/billing/${d.id}">${d.number || 'Draft'}</a></td><td>${DOC_TYPES[d.type]}</td><td>${d.client.name}</td>
    <td>${date(d.date)}</td><td>${chip(d.state)}</td><td class="num">${money(d.totals.total, d.currency)}</td>
    <td class="num">${d.type !== 'quote' && d.status === 'issued' ? money(d.balance, d.currency) : ''}</td></tr>`)}
  </table>` : empty('No documents yet', 'Quotations, pro formas and tax invoices land here, on your letterhead.'));

let tab = 'all';

export function billing(root) {
  const list = state.data.documents.filter((d) => tab === 'all' || d.type === tab);
  root.innerHTML = String(html`
    <div class="head"><h1>Billing</h1>
      <a class="button" href="/api/export/invoices">${icon('download')} Invoice register (CSV)</a>
      <a class="button primary" href="#/billing/new?type=${tab === 'all' ? 'invoice' : tab}">${icon('file-plus')} New document</a></div>
    <div class="head">${[['all', 'All'], ['quote', 'Quotations'], ['proforma', 'Pro formas'], ['invoice', 'Tax invoices']]
    .map(([k, l]) => html`<button data-do="tab" data-id="${k}" aria-pressed="${k === tab}"
      ${k === tab ? html`style="border-color:var(--ink)"` : ''}>${l}</button>`)}</div>
    <section class="card scroll">${docTable(list)}</section>`);
  wire(root, { tab: (k) => { tab = k; state.render(); } });
}

const blankItem = () => ({ description: '', hsn: '', qty: 1, unit: 'Nos', rate: 0, discount: 0, gst: state.data.settings.defaultGst });

/** New document or a draft being edited. */
export function editor(root, doc, params) {
  const clients = state.data.clients;
  const preset = byId(clients, params.get('client'));
  const model = doc ? { ...doc, items: doc.items.map((i) => ({ ...i })) } : {
    type: params.get('type') || 'invoice', client_id: preset?.id || '', deal_id: '', date: todayISO(), due_date: '',
    currency: preset?.currency || 'INR', fx_rate: '', place_of_supply: preset?.state_code || '', export_mode: 'lut',
    reverse_charge: 0, round_off: 1, items: [blankItem()], notes: '', terms: '',
  };
  if (!doc) model.terms = state.data.settings.terms[model.type] || '';

  if (!clients.length) {
    root.innerHTML = String(html`<div class="head"><h1>New document</h1></div>
      <div class="card empty">Add a client first. <a href="#/clients">Go to Clients</a></div>`);
    return;
  }

  const input = (name, label, type = 'text', extra = '') => html`<label>${label}
    <input name="${name}" type="${type}" value="${model[name] || ''}" ${extra}></label>`;
  const select = (name, label, list, extra = '') => html`<label>${label}
    <select name="${name}" ${extra}>${options(list, model[name])}</select></label>`;

  const draw = () => {
    const client = byId(clients, model.client_id);
    const exporting = client ? isExport(client.country) : false;
    const deals = state.data.deals.filter((d) => d.client_id === Number(model.client_id));
    root.innerHTML = String(html`
      <div class="head"><h1>${doc ? 'Edit draft' : 'New document'}</h1>
        <a class="button" href="${doc ? `#/billing/${doc.id}` : '#/billing'}">Cancel</a>
        <button class="primary" data-do="save">${icon('save')} Save draft</button></div>
      <form class="card grid">
        ${select('type', 'Document', Object.entries(DOC_TYPES), doc ? 'disabled' : '')}
        ${select('client_id', 'Client', clientOptions())}
        ${select('deal_id', 'Deal (optional)', [['', 'None'], ...deals.map((d) => [d.id, d.title])])}
        ${input('date', 'Date', 'date')}
        ${input('due_date', model.type === 'quote' ? 'Valid until' : 'Due date', 'date')}
        ${select('currency', 'Currency', currencyOptions)}
        ${model.currency !== 'INR' ? input('fx_rate', `Rate: 1 ${model.currency} in INR`, 'number', 'step="any" min="0"') : ''}
        ${exporting ? select('export_mode', 'Export GST', [['lut', 'Without IGST (under LUT/bond)'], ['igst', 'With IGST paid']])
    : select('place_of_supply', 'Place of supply', stateOptions)}
        <label class="check"><input type="checkbox" name="round_off" ${model.round_off ? 'checked' : ''}> Round total to rupee</label>
        ${model.type === 'invoice' ? html`<label class="check"><input type="checkbox" name="reverse_charge" ${model.reverse_charge ? 'checked' : ''}> Reverse charge</label>` : ''}
      </form>
      <section class="card scroll"><table class="items">
        <tr><th style="width:32%">Description</th><th>HSN/SAC</th><th>Qty</th><th>Unit</th><th>Rate</th><th>Disc %</th><th>GST %</th><th class="num">Amount</th><th></th></tr>
        ${model.items.map((it, i) => html`<tr data-row="${i}">
          ${['description', 'hsn', 'qty', 'unit', 'rate', 'discount', 'gst'].map((k) => html`<td>
            <input data-key="${k}" value="${it[k]}" aria-label="${k} line ${i + 1}"
            ${['qty', 'rate', 'discount', 'gst'].includes(k) ? html`type="number" step="any" min="0"` : ''}></td>`)}
          <td class="num" data-amount></td>
          <td><button class="link" data-do="removeLine" data-id="${i}" aria-label="Remove line">✕</button></td></tr>`)}
        </table>
        <div class="actions"><button class="spacer" data-do="addLine">${icon('plus')} Add line</button></div>
        <table class="totals" id="totals"></table>
      </section>
      <section class="card fields">
        <label>Terms and conditions<textarea name="terms">${model.terms}</textarea></label>
        <label>Notes<textarea name="notes">${model.notes}</textarea></label>
      </section>`);
    totals();
  };

  const totals = () => {
    const client = byId(clients, model.client_id);
    const supply = supplyType(client?.country, model.place_of_supply, state.data.settings.company.stateCode);
    const t = computeTotals(model.items, { supply, exportMode: model.export_mode, currency: model.currency, roundOff: !!model.round_off });
    root.querySelectorAll('[data-amount]').forEach((el, i) => { el.textContent = money(t.lines[i].taxable, model.currency); });
    const rows = [['Taxable value', t.taxable],
      ...(supply === 'intra' ? [['CGST', t.cgst], ['SGST', t.sgst]] : [['IGST', t.igst]]),
      ...(t.roundOff ? [['Round off', t.roundOff]] : [])];
    root.querySelector('#totals').innerHTML = String(html`
      ${rows.map(([l, n]) => html`<tr><td class="muted">${l}</td><td class="num">${money(n, model.currency)}</td></tr>`)}
      <tr class="strong"><td>Total</td><td class="num">${money(t.total, model.currency)}</td></tr>
      <tr><td colspan="2" class="muted right">${amountInWords(t.total, model.currency)}</td></tr>`);
  };

  draw();
  root.oninput = (e) => {
    const el = e.target;
    if (el.dataset.key) model.items[el.closest('tr').dataset.row][el.dataset.key] = el.value;
    else if (el.name) model[el.name] = el.type === 'checkbox' ? el.checked : el.value;
    else return;
    totals();
  };
  root.onchange = (e) => {
    const name = e.target.name;
    if (name === 'client_id') {
      const c = byId(clients, model.client_id);
      model.currency = c?.currency || 'INR';
      model.place_of_supply = c?.state_code || '';
      model.deal_id = '';
    }
    if (name === 'type' && !doc) model.terms = state.data.settings.terms[model.type] || '';
    if (['client_id', 'type', 'currency'].includes(name)) draw();
  };
  wire(root, {
    addLine: () => { model.items.push(blankItem()); draw(); },
    removeLine: (i) => { model.items.splice(Number(i), 1); if (!model.items.length) model.items.push(blankItem()); draw(); },
    save: async (_, button) => {
      if (!model.client_id) return toast('Choose a client.');
      button.disabled = true;
      try {
        const out = doc ? await api('PUT', `documents/${doc.id}`, model) : await api('POST', 'documents', model);
        location.hash = `#/billing/${doc?.id || out.id}`;
        await refresh();
        toast('Draft saved');
      } catch (e) {
        button.disabled = false;
        toast(e.message);
      }
    },
  });
}

/** Saved document: PDF preview and the actions allowed in its current status. */
export function viewer(root, doc) {
  const billedOn = state.data.documents.find((d) => d.source_id === doc.id && d.status !== 'cancelled');
  const source = byId(state.data.documents, doc.source_id);
  const canPay = doc.status === 'issued' && doc.type !== 'quote' && doc.balance > 0 && billedOn?.status !== 'issued';
  const convert = doc.status === 'issued' && !billedOn
    ? { quote: ['proforma', 'invoice'], proforma: ['invoice'], invoice: [] }[doc.type] : [];
  const link = (d) => html`<a href="#/billing/${d.id}">${d.number || `draft ${DOC_TYPES[d.type].toLowerCase()}`}</a>`;

  root.innerHTML = String(html`
    <div class="head"><h1>${DOC_TYPES[doc.type]} ${doc.number || '(draft)'} ${chip(doc.state)}</h1>
      ${doc.status === 'draft' ? html`
        <a class="button" href="#/billing/${doc.id}/edit">${icon('pencil')} Edit</a>
        <button data-do="remove">${icon('trash-2')} Delete draft</button>
        <button class="primary" data-do="issue">${icon('stamp')} Issue</button>` : html`
        <a class="button primary" href="/api/documents/${doc.id}/pdf?download">${icon('download')} Download PDF</a>`}
      ${convert.map((t) => html`<button data-do="convert" data-id="${t}">${icon('copy')} Make ${DOC_TYPES[t].toLowerCase()}</button>`)}
      ${doc.status === 'issued' ? html`<button data-do="cancel">${icon('ban')} Cancel</button>` : ''}
    </div>
    <div class="card">
      <a href="#/clients/${doc.client_id}">${doc.client.name}</a> · ${date(doc.date)} · <b>${money(doc.totals.total, doc.currency)}</b>
      ${source ? html` · from ${link(source)}` : ''}${billedOn ? html` · converted to ${link(billedOn)}` : ''}
      ${doc.status === 'draft' ? html`<div class="muted">The number is assigned when you press Issue. After that the document is locked.</div>` : ''}
    </div>
    ${doc.type !== 'quote' && doc.status === 'issued' ? html`<section class="card"><h2>Payments</h2>
      ${doc.advance ? html`<div class="item"><div>Advance received on earlier document</div>${money(doc.advance, doc.currency)}</div>` : ''}
      ${doc.payments.map((p) => html`<div class="item"><div>${date(p.date)} <span class="muted">${p.mode} ${p.reference}</span></div>
        ${money(p.amount, doc.currency)} <button class="link" data-do="unpay" data-id="${p.id}">Remove</button></div>`)}
      <div class="item"><div><b>Balance due</b></div><b>${money(doc.balance, doc.currency)}</b></div>
      ${canPay ? html`<div class="actions"><button data-do="pay">${icon('indian-rupee')} Record payment</button></div>` : ''}
    </section>` : ''}
    ${pdfPreview(doc)}`);

  const go = (action, question, done) => confirm(question) && act(() => api('POST', `documents/${doc.id}/${action}`), done);
  wire(root, {
    issue: () => go('issue', 'Issue this document? It gets the next serial number and can no longer be edited.', 'Issued'),
    cancel: () => go('cancel', 'Cancel this document? Its number stays in the series, marked cancelled.', 'Cancelled'),
    remove: () => confirm('Delete this draft?') && act(async () => {
      await api('DELETE', `documents/${doc.id}`);
      location.hash = '#/billing';
    }),
    convert: (type) => act(async () => {
      const out = await api('POST', `documents/${doc.id}/convert`, { type });
      location.hash = `#/billing/${out.id}`;
    }, 'Draft created. Check it, then issue.'),
    pay: () => formDialog({
      title: `Record payment (${doc.currency})`,
      fields: [
        { name: 'date', label: 'Date received', type: 'date', default: todayISO(), required: true },
        { name: 'amount', label: 'Amount', type: 'number', default: doc.balance, required: true },
        { name: 'mode', label: 'Mode', type: 'select', options: ['Bank transfer', 'UPI', 'Cheque', 'Cash', 'Card'].map((m) => [m, m]) },
        { name: 'reference', label: 'Reference / UTR' },
      ],
      onSubmit: (v) => api('POST', `documents/${doc.id}/payments`, v),
    }),
    unpay: (id) => confirm('Remove this payment?') && act(() => api('DELETE', `payments/${id}`)),
  });
}
