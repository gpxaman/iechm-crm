import { html, icon, state, options, stateOptions, wire, act, api, toast } from '../ui.js';

const COMPANY = [['legalName', 'Legal name'], ['address', 'Address'], ['city', 'City'], ['pincode', 'PIN code'],
  ['gstin', 'GSTIN'], ['lutNumber', 'LUT ARN (for export invoices)'], ['signatory', 'Signatory name'], ['designation', 'Signatory designation']];

export function settings(root) {
  const s = state.data.settings;
  const stages = s.stages.map((x) => ({ ...x, was: x.name }));
  const area = (name, label, value, hint = '') => html`<label>${label}<textarea name="${name}" placeholder="${hint}">${value}</textarea></label>`;

  root.innerHTML = String(html`
    <div class="head"><h1>Settings</h1>
      <button data-do="backup">${icon('database-backup')} Back up now</button>
      <button class="primary" data-do="save">${icon('save')} Save</button></div>
    <section class="card"><h2>Google Drive folder</h2><div class="fields">
      <label class="wide">Full path of a folder inside your Google Drive, for example G:\\My Drive\\IECHM CRM
        <input name="driveFolder" value="${s.driveFolder || ''}" placeholder="Leave empty to keep documents on this PC"></label>
    </div><p class="muted">Each client gets a folder there with their uploaded documents, quotations, pro formas and invoices. Database backups are saved there too.</p></section>
    <section class="card"><h2>Company on documents</h2><div class="fields">
      ${COMPANY.map(([k, l]) => html`<label>${l}<input data-company="${k}" value="${s.company[k]}"></label>`)}
      <label>State<select data-company="stateCode">${options(stateOptions, s.company.stateCode)}</select></label>
      <label>Default GST % on new lines<input name="defaultGst" type="number" min="0" step="any" value="${s.defaultGst}"></label>
    </div></section>
    <section class="card"><h2>Bank details printed on documents</h2><div class="fields">
      ${area('bankInr', 'For INR documents', s.bankInr, 'Account name\nBank and branch\nAccount number\nIFSC\nUPI ID')}
      ${area('bankForeign', 'For foreign-currency documents', s.bankForeign, 'Beneficiary\nBank\nAccount number\nRouting / SWIFT / IBAN')}
    </div></section>
    <section class="card"><h2>Default terms</h2><div class="fields">
      ${area('quote', 'Quotation', s.terms.quote)}${area('proforma', 'Pro forma invoice', s.terms.proforma)}
      ${area('invoice', 'Tax invoice', s.terms.invoice)}
    </div></section>
    <section class="card"><h2>Pipeline stages</h2><div id="stages"></div>
      <div class="actions"><button class="spacer" data-do="addStage">${icon('plus')} Add stage</button></div></section>`);

  const drawStages = () => {
    root.querySelector('#stages').innerHTML = String(html`<table>
      <tr><th>Stage</th><th>Probability %</th><th>Counts as</th><th></th></tr>
      ${stages.map((x, i) => html`<tr>
        <td><input data-stage="${i}" data-key="name" value="${x.name}" aria-label="Stage name"></td>
        <td><input data-stage="${i}" data-key="probability" type="number" min="0" max="100" value="${x.probability}" aria-label="Probability"></td>
        <td><select data-stage="${i}" data-key="kind" aria-label="Counts as">${options([['open', 'In progress'], ['won', 'Won'], ['lost', 'Lost']], x.kind)}</select></td>
        <td><button class="link" data-do="removeStage" data-id="${i}">Remove</button></td></tr>`)}</table>`);
  };
  drawStages();
  root.oninput = (e) => {
    const { stage, key } = e.target.dataset;
    if (stage !== undefined) stages[stage][key] = e.target.value;
  };

  wire(root, {
    addStage: () => { stages.push({ name: '', probability: 0, kind: 'open', was: '' }); drawStages(); },
    removeStage: (i) => { stages.splice(Number(i), 1); drawStages(); },
    backup: async () => {
      try { toast(`Backup saved to ${(await api('POST', 'backup')).path}`); } catch (e) { toast(e.message); }
    },
    save: () => {
      const value = (name) => root.querySelector(`[name="${name}"]`).value;
      act(() => api('PUT', 'settings', {
        company: Object.fromEntries([...root.querySelectorAll('[data-company]')].map((el) => [el.dataset.company, el.value.trim()])),
        bankInr: value('bankInr'), bankForeign: value('bankForeign'), defaultGst: value('defaultGst'), driveFolder: value('driveFolder').trim().replace(/^"|"$/g, ''),
        terms: { quote: value('quote'), proforma: value('proforma'), invoice: value('invoice') },
        stages,
      }), 'Settings saved');
    },
  });
}
