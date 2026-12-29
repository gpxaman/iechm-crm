import { html, icon, money, date, state, clientName, byId, wire, act, api } from '../ui.js';
import { dealForm } from '../forms.js';
import { meter } from './dashboard.js';
import { round2 } from '../shared/calc.js';

export function pipeline(root) {
  const { deals, settings } = state.data;
  root.innerHTML = String(html`
    <div class="head"><h1>Pipeline</h1>
      <span class="muted">Drag a deal to move it to another stage.</span>
      <button class="primary" data-do="add">${icon('plus')} New deal</button></div>
    <div class="board">
      ${settings.stages.map((s) => {
    const list = deals.filter((d) => d.stage === s.name);
    return html`<section class="column" data-stage="${s.name}">
          <header><span>${s.name}</span><span class="muted">${list.length}</span></header>
          <small>${money(round2(list.reduce((a, d) => a + d.value * d.fx_rate, 0)))}</small>
          ${meter(s.probability / 100)}
          ${list.map((d) => html`<button class="deal" draggable="true" data-do="edit" data-id="${d.id}">
            <b>${d.title}</b><span class="muted">${clientName(d.client_id)}</span>
            <span class="worth">${money(d.value, d.currency)}</span>
            ${d.expected_close ? html`<span class="muted">Close ${date(d.expected_close)}</span>` : ''}
          </button>`)}
          ${list.length ? '' : html`<div class="none">DROP HERE</div>`}
        </section>`;
  })}
    </div>`);

  wire(root, { add: () => dealForm(), edit: (id) => dealForm(byId(deals, id)) });

  for (const card of root.querySelectorAll('.deal')) {
    card.ondragstart = (e) => e.dataTransfer.setData('text/plain', card.dataset.id);
  }
  for (const column of root.querySelectorAll('.column')) {
    column.ondragover = (e) => { e.preventDefault(); column.classList.add('over'); };
    column.ondragleave = () => column.classList.remove('over');
    column.ondrop = (e) => {
      e.preventDefault();
      column.classList.remove('over');
      const deal = byId(deals, e.dataTransfer.getData('text/plain'));
      if (deal && deal.stage !== column.dataset.stage) {
        act(() => api('PUT', `deals/${deal.id}`, { stage: column.dataset.stage }), `Moved to ${column.dataset.stage}`);
      }
    };
  }
}
