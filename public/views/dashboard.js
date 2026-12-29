import { html, icon, money, date, chip, state, wire } from '../ui.js';
import { financialYear, todayISO, round2 } from '../shared/calc.js';
import { activityList, activityActions } from './tasks.js';
import { clientForm, dealForm } from '../forms.js';

const short = (n) => (n >= 1e7 ? `${+(n / 1e7).toFixed(1)}Cr` : n >= 1e5 ? `${+(n / 1e5).toFixed(1)}L`
  : n >= 1e3 ? `${+(n / 1e3).toFixed(1)}K` : `${Math.round(n)}`);

/** Ten slanted segments showing a share from 0 to 1. */
export const meter = (share) => {
  const on = share > 0 ? Math.max(1, Math.round(share * 10)) : 0;
  return html`<div class="meter" aria-hidden="true">${Array.from({ length: 10 }, (_, i) =>
    html`<i class="${i < on ? 'on' : ''}"></i>`)}</div>`;
};

function lastSixMonths() {
  const now = new Date();
  return Array.from({ length: 6 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - 5 + i, 1);
    return { key: todayISO(d).slice(0, 7), label: d.toLocaleDateString('en-IN', { month: 'short' }) };
  });
}

export function dashboard(root) {
  const { deals, documents, activities, settings, clients } = state.data;
  const kind = Object.fromEntries(settings.stages.map((s) => [s.name, s.kind]));
  const open = deals.filter((d) => kind[d.stage] === 'open');
  const sum = (list, f) => round2(list.reduce((a, x) => a + f(x), 0));
  const worth = (d) => d.value * d.fx_rate;
  const fy = financialYear(todayISO());
  const invoices = documents.filter((d) => d.type === 'invoice' && d.status === 'issued');
  const payments = documents.flatMap((d) => d.payments.map((p) => ({ date: p.date, inr: p.amount * d.fx_rate })));
  const invoiced = sum(invoices.filter((d) => financialYear(d.date) === fy), (d) => d.totals.total * d.fx_rate);
  const received = sum(payments.filter((p) => financialYear(p.date) === fy), (p) => p.inr);
  const due = invoices.filter((d) => d.balance > 0);
  const outstanding = sum(due, (d) => d.balance * d.fx_rate);
  const overdue = due.filter((d) => d.state === 'overdue');
  const overdueSum = sum(overdue, (d) => d.balance * d.fx_rate);
  const followUps = activities.filter((a) => !a.done && a.due_date && a.due_date <= todayISO())
    .sort((a, b) => a.due_date.localeCompare(b.due_date));

  const months = lastSixMonths().map((m) => ({
    ...m,
    invoiced: sum(invoices.filter((d) => d.date.startsWith(m.key)), (d) => d.totals.total * d.fx_rate),
    received: sum(payments.filter((p) => p.date.startsWith(m.key)), (p) => p.inr),
  }));
  const peak = Math.max(1, ...months.flatMap((m) => [m.invoiced, m.received]));
  const bar = (value, colour, label, month) => html`<div class="bar" style="height:${(value / peak) * 82}%;background:${colour}"
    title="${label} in ${month}: ${money(value)}">${value ? html`<em>${short(value)}</em>` : ''}</div>`;
  // Tiles drop the paise so that large amounts stay readable at a glance.
  const rupees = (n) => `₹${Math.round(n).toLocaleString('en-IN')}`;
  const kpi = (label, value, note, focus) => html`<div class="card kpi ${focus ? 'focus' : ''}">
    <span>${label}</span><b title="${money(value)}">${rupees(value)}</b><span>${note}</span></div>`;
  const stages = settings.stages.filter((s) => s.kind === 'open').map((s) => {
    const list = open.filter((d) => d.stage === s.name);
    return { name: s.name, count: list.length, value: sum(list, worth) };
  });
  const top = Math.max(1, ...stages.map((s) => s.value));
  const quiet = (text) => html`<div class="empty">${text}</div>`;

  root.innerHTML = String(html`
    <div class="head"><h1>Dashboard</h1>
      <button data-do="addClient">${icon('user-plus')} New client</button>
      <button data-do="addDeal">${icon('plus')} New deal</button>
      <a class="button primary" href="#/billing/new">${icon('file-plus')} New invoice</a></div>

    <div class="grid kpis">
      ${kpi('Open pipeline', sum(open, worth), `${open.length} ${open.length === 1 ? 'deal' : 'deals'} · weighted ${rupees(sum(open, (d) => (worth(d) * d.probability) / 100))}`)}
      ${kpi(`Invoiced FY ${fy}`, invoiced, 'Including GST')}
      ${kpi(`Received FY ${fy}`, received, 'Advances included')}
      ${kpi('Outstanding', outstanding, `${overdue.length} overdue · ${rupees(overdueSum)}`, true)}
    </div>

    <div class="cols">
      <section class="card"><h2>Invoiced and received</h2>
        <div class="legend"><span><i style="background:var(--neutral)"></i>Invoiced</span><span><i style="background:var(--accent)"></i>Received</span></div>
        <div class="chart">${months.map((m) => html`<div class="month"><div class="plot">
          ${bar(m.invoiced, 'var(--neutral)', 'Invoiced', m.label)}${bar(m.received, 'var(--accent)', 'Received', m.label)}
        </div><span>${m.label}</span></div>`)}</div>
      </section>
      <section class="card"><h2>Pipeline by stage</h2>
        ${stages.map((s) => html`<a class="stage-row" href="#/pipeline"><span>${s.name}</span><span class="muted">${s.count}</span>
          <span class="rail"><i style="width:${(s.value / top) * 100}%"></i></span><span class="num">₹${short(s.value)}</span></a>`)}
      </section>
    </div>

    <div class="cols">
      <section class="card"><h2>Follow-ups due</h2>
        ${followUps.length ? activityList(followUps.slice(0, 3), true) : quiet('Nothing due today.')}
        ${followUps.length > 3 ? html`<a class="more" href="#/tasks">View all ${followUps.length}</a>` : ''}
      </section>
      <section class="card"><h2>Money to collect</h2>
        ${due.length ? html`<div class="scroll"><table><tr><th>Invoice</th><th>Client</th><th>Due</th><th class="num">Balance</th></tr>
          ${[...due].sort((a, b) => (a.due_date || '9').localeCompare(b.due_date || '9')).slice(0, 4).map((d) => html`
            <tr data-href="#/billing/${d.id}"><td>${d.number}</td><td>${d.client.name}</td>
            <td>${d.state === 'overdue' ? chip('overdue') : date(d.due_date)}</td>
            <td class="num">${money(d.balance, d.currency)}</td></tr>`)}</table></div>`
    : quiet('No unpaid invoices.')}
        ${due.length > 4 ? html`<a class="more" href="#/billing">View all ${due.length}</a>` : ''}
      </section>
    </div>`);
  wire(root, { ...activityActions, addClient: () => clientForm(), addDeal: () => (clients.length ? dealForm() : clientForm()) });
}
