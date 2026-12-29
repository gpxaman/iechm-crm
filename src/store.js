// All business rules live here. Every mutation throws AppError with a message the user can act on.
import { getSettings, transaction } from './schema.js';
import {
  computeTotals, supplyType, isExport, financialYear, todayISO, round2, DOC_TYPES, CURRENCIES,
} from '../public/shared/calc.js';

export class AppError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const must = (cond, message, status) => { if (!cond) throw new AppError(message, status); };
const text = (v) => (v == null ? '' : String(v).trim());
const num = (v, fallback = 0) => (v === '' || v == null || Number.isNaN(Number(v)) ? fallback : Number(v));
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '');

const TABLES = {
  clients: ['name', 'contact_person', 'phone', 'email', 'website', 'gstin', 'address', 'city',
    'state_code', 'pincode', 'country', 'currency', 'source', 'tags', 'notes'],
  contacts: ['client_id', 'name', 'role', 'phone', 'email'],
  deals: ['client_id', 'title', 'stage', 'value', 'currency', 'fx_rate', 'probability',
    'expected_close', 'notes', 'lost_reason'],
  activities: ['client_id', 'deal_id', 'type', 'subject', 'details', 'due_date', 'done'],
};

const row = (db, table, id) => {
  const r = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
  must(r, 'That record no longer exists.', 404);
  return r;
};

function insert(db, table, values) {
  const keys = Object.keys(values);
  const r = db.prepare(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`)
    .run(...keys.map((k) => values[k]));
  return Number(r.lastInsertRowid);
}

function update(db, table, id, values) {
  const keys = Object.keys(values);
  if (!keys.length) return;
  db.prepare(`UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(',')} WHERE id = ?`)
    .run(...keys.map((k) => values[k]), id);
}

/* ---------- clients, contacts, deals, activities ---------- */

function clean(db, table, body, current) {
  const out = {};
  for (const k of TABLES[table]) if (k in body) out[k] = typeof body[k] === 'string' ? body[k].trim() : body[k];
  const v = { ...current, ...out };
  if (table === 'clients') {
    must(text(v.name), 'Client name is required.');
    if ('gstin' in out) out.gstin = text(out.gstin).toUpperCase();
    must(!out.gstin || /^\d{2}[A-Z0-9]{13}$/.test(out.gstin), 'GSTIN must be 15 characters, starting with the state code.');
    if (out.gstin && !out.state_code && !v.state_code) out.state_code = out.gstin.slice(0, 2);
  } else {
    must(v.client_id, 'Choose a client.');
    row(db, 'clients', v.client_id);
  }
  if (table === 'contacts') must(text(v.name), 'Contact name is required.');
  if (table === 'deals') {
    must(text(v.title), 'Deal title is required.');
    const stage = getSettings(db).stages.find((s) => s.name === v.stage);
    must(stage, 'Choose a valid stage.');
    if ('value' in out) out.value = num(out.value);
    if ('fx_rate' in out) out.fx_rate = num(out.fx_rate, 0);
    must(num(out.value ?? v.value) >= 0, 'Deal value cannot be negative.');
    must((v.currency || 'INR') === 'INR' || num(out.fx_rate ?? v.fx_rate) > 0, 'Enter the exchange rate to INR.');
    if ((v.currency || 'INR') === 'INR') out.fx_rate = 1;
    if (!current || v.stage !== current.stage) out.probability = stage.probability;
    else if ('probability' in out) out.probability = Math.min(100, Math.max(0, num(out.probability)));
  }
  if (table === 'activities') {
    must(text(v.subject), 'Write what happened or what to do.');
    must(text(v.type), 'Choose an activity type.');
    if ('done' in out) out.done = out.done ? 1 : 0;
    if ('deal_id' in out) out.deal_id = out.deal_id || null;
  }
  return out;
}

export function createRecord(db, table, body) {
  must(TABLES[table], 'Unknown record type.', 404);
  return transaction(db, () => insert(db, table, clean(db, table, body)));
}

export function updateRecord(db, table, id, body) {
  must(TABLES[table], 'Unknown record type.', 404);
  return transaction(db, () => {
    const current = row(db, table, id);
    const values = clean(db, table, body, current);
    if (table === 'deals' && values.stage && values.stage !== current.stage) {
      values.stage_changed_at = new Date().toISOString().slice(0, 19).replace('T', ' ');
      insert(db, 'activities', {
        client_id: current.client_id, deal_id: current.id, type: 'stage', done: 1,
        subject: `${current.title}: ${current.stage} → ${values.stage}`,
      });
    }
    update(db, table, id, values);
    return Number(id);
  });
}

export function deleteRecord(db, table, id) {
  must(TABLES[table], 'Unknown record type.', 404);
  row(db, table, id);
  if (table === 'clients') {
    must(!db.prepare('SELECT 1 FROM documents WHERE client_id = ?').get(id),
      'This client has billing documents, so it cannot be deleted. Delete the drafts first; issued documents must be kept.', 409);
  }
  db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
}

/* ---------- billing documents ---------- */

function cleanDocument(db, body) {
  const client = row(db, 'clients', body.client_id);
  const settings = getSettings(db);
  must(DOC_TYPES[body.type], 'Choose a document type.');
  must(isDate(body.date), 'Enter the document date.');
  const currency = body.currency || client.currency || 'INR';
  must(CURRENCIES.includes(currency), 'Unsupported currency.');
  const fx = currency === 'INR' ? 1 : num(body.fx_rate);
  must(fx >= 0, 'Exchange rate cannot be negative.');
  const items = (Array.isArray(body.items) ? body.items : []).map((it) => ({
    description: text(it.description), hsn: text(it.hsn), unit: text(it.unit),
    qty: num(it.qty), rate: num(it.rate), discount: num(it.discount),
    gst: it.gst === '' || it.gst == null ? '' : num(it.gst),
  }));
  must(items.length, 'Add at least one line item.');
  for (const it of items) {
    must(it.qty >= 0 && it.rate >= 0, 'Quantity and rate cannot be negative.');
    must(it.discount >= 0 && it.discount <= 100, 'Discount must be between 0 and 100%.');
    must(it.gst === '' || (it.gst >= 0 && it.gst <= 100), 'GST rate must be between 0 and 100%.');
  }
  return {
    type: body.type, client_id: client.id, deal_id: body.deal_id || null, date: body.date,
    due_date: isDate(body.due_date) ? body.due_date : null, currency, fx_rate: fx,
    place_of_supply: isExport(client.country) ? '' : body.place_of_supply || client.state_code || '',
    export_mode: body.export_mode === 'igst' ? 'igst' : 'lut',
    reverse_charge: body.reverse_charge ? 1 : 0, round_off: body.round_off === false || body.round_off === 0 ? 0 : 1,
    items: JSON.stringify(items), notes: text(body.notes), terms: text(body.terms),
  };
}

export function createDocument(db, body) {
  return transaction(db, () => insert(db, 'documents', cleanDocument(db, body)));
}

export function updateDocument(db, id, body) {
  return transaction(db, () => {
    const doc = row(db, 'documents', id);
    must(doc.status === 'draft', 'Issued documents are locked. Cancel it and raise a new one.', 409);
    update(db, 'documents', id, cleanDocument(db, { ...body, type: doc.type }));
    return doc.id;
  });
}

export function deleteDocument(db, id) {
  const doc = row(db, 'documents', id);
  must(doc.status === 'draft', 'Only drafts can be deleted. Cancel an issued document instead.', 409);
  db.prepare('DELETE FROM documents WHERE id = ?').run(id);
}

/** Full view of a document: party details (frozen once issued), totals and money received. */
export function expandDocument(db, doc, settings = getSettings(db)) {
  const items = JSON.parse(doc.items);
  const snap = doc.snapshot
    ? JSON.parse(doc.snapshot)
    : {
      client: db.prepare('SELECT * FROM clients WHERE id = ?').get(doc.client_id),
      company: settings.company,
      bank: doc.currency === 'INR' ? settings.bankInr : settings.bankForeign,
    };
  const supply = supplyType(snap.client.country, doc.place_of_supply, snap.company.stateCode);
  const totals = computeTotals(items, {
    supply, exportMode: doc.export_mode, currency: doc.currency, roundOff: !!doc.round_off,
  });
  const payments = db.prepare('SELECT * FROM payments WHERE document_id = ? ORDER BY date, id').all(doc.id);
  // Advances taken on an earlier pro forma or quotation count towards the invoice raised from it.
  let advance = 0;
  const seen = new Set([doc.id]);
  for (let s = doc.source_id; s && !seen.has(s);) {
    seen.add(s);
    advance += db.prepare('SELECT COALESCE(SUM(amount), 0) t FROM payments WHERE document_id = ?').get(s).t;
    s = db.prepare('SELECT source_id FROM documents WHERE id = ?').get(s)?.source_id;
  }
  const paid = round2(advance + payments.reduce((a, p) => a + p.amount, 0));
  const balance = round2(totals.total - paid);
  let state = doc.status;
  if (doc.status === 'issued' && doc.type !== 'quote') {
    if (balance <= 0) state = 'paid';
    else if (doc.due_date && doc.due_date < todayISO()) state = 'overdue';
    else if (paid > 0) state = 'part paid';
  }
  return { ...doc, items, client: snap.client, company: snap.company, bank: snap.bank, supply, totals,
    payments, advance: round2(advance), paid, balance, state };
}

function issueProblems(doc) {
  const out = [];
  const { client, company, items, supply } = doc;
  if (!text(company.address)) out.push('your company address (Settings)');
  if (!text(client.address)) out.push('the client billing address');
  if (supply !== 'export' && !doc.place_of_supply) out.push('the place of supply (client state)');
  if (doc.currency !== 'INR' && !(doc.fx_rate > 0)) out.push('the exchange rate to INR');
  items.forEach((it, i) => {
    const n = `line ${i + 1}`;
    if (!it.description) out.push(`a description on ${n}`);
    if (!(it.qty > 0)) out.push(`a quantity on ${n}`);
    const zeroRated = supply === 'export' && doc.export_mode === 'lut';
    if (!zeroRated && it.gst === '') out.push(`the GST rate on ${n}`);
    if (doc.type === 'invoice' && !it.hsn) out.push(`the HSN/SAC code on ${n}`);
  });
  return out;
}

const PREFIX = { quote: 'IECHM/QT/', proforma: 'IECHM/PI/', invoice: 'IECHM/' };

function nextNumber(db, type, date) {
  const fy = financialYear(date);
  const key = `${type}:${fy}`;
  const { last } = db.prepare(`INSERT INTO sequences (key, last) VALUES (?, 1)
    ON CONFLICT(key) DO UPDATE SET last = last + 1 RETURNING last`).get(key);
  const number = `${PREFIX[type]}${fy}/${String(last).padStart(3, '0')}`;
  // GST rule 46(b): a tax invoice number is at most 16 characters.
  must(type !== 'invoice' || number.length <= 16, 'The invoice series for this year is full.');
  return number;
}

/** Assigns the serial number and freezes party details. */
export function issueDocument(db, id) {
  return transaction(db, () => {
    const doc = row(db, 'documents', id);
    must(doc.status === 'draft', 'This document has already been issued.', 409);
    const full = expandDocument(db, doc);
    const problems = issueProblems(full);
    must(!problems.length, `Before issuing, add: ${problems.join(', ')}.`);
    if (doc.type === 'invoice') {
      const latest = db.prepare(`SELECT MAX(date) d FROM documents WHERE type = 'invoice' AND number LIKE ?`)
        .get(`${PREFIX.invoice}${financialYear(doc.date)}/%`).d;
      must(!latest || doc.date >= latest,
        `Invoice numbers must follow date order. The last invoice is dated ${latest}.`);
    }
    update(db, 'documents', id, {
      status: 'issued', number: nextNumber(db, doc.type, doc.date),
      snapshot: JSON.stringify({ client: full.client, company: full.company, bank: full.bank }),
    });
    return doc.id;
  });
}

export function cancelDocument(db, id) {
  const doc = row(db, 'documents', id);
  must(doc.status === 'issued', 'Only an issued document can be cancelled.', 409);
  must(!db.prepare('SELECT 1 FROM payments WHERE document_id = ?').get(id),
    'Remove the recorded payments before cancelling.', 409);
  update(db, 'documents', id, { status: 'cancelled' });
}

/** Quotation -> Pro forma / Invoice, or Pro forma -> Invoice, as a new draft. */
export function convertDocument(db, id, type) {
  return transaction(db, () => {
    const doc = row(db, 'documents', id);
    const allowed = { quote: ['proforma', 'invoice'], proforma: ['invoice'], invoice: [] };
    must(allowed[doc.type].includes(type), 'That conversion is not allowed.');
    must(doc.status === 'issued', 'Issue the document before converting it.', 409);
    must(!db.prepare(`SELECT 1 FROM documents WHERE source_id = ? AND status != 'cancelled'`).get(id),
      'This document has already been converted.', 409);
    const { id: _i, number: _n, status: _s, snapshot: _p, created_at: _c, ...copy } = doc;
    return insert(db, 'documents', { ...copy, type, source_id: doc.id, date: todayISO(), due_date: null });
  });
}

export function addPayment(db, documentId, body) {
  return transaction(db, () => {
    const doc = expandDocument(db, row(db, 'documents', documentId));
    must(doc.status === 'issued' && doc.type !== 'quote', 'Payments go on an issued invoice or pro forma.', 409);
    const billed = db.prepare(`SELECT number FROM documents WHERE source_id = ? AND status = 'issued'`).get(doc.id);
    must(!billed, `Record this payment on invoice ${billed?.number} instead.`, 409);
    const amount = round2(num(body.amount));
    must(amount > 0, 'Enter the amount received.');
    must(amount <= doc.balance, `Only ${doc.balance} ${doc.currency} is outstanding.`);
    must(isDate(body.date), 'Enter the payment date.');
    return insert(db, 'payments', {
      document_id: doc.id, date: body.date, amount, mode: text(body.mode), reference: text(body.reference),
    });
  });
}

export function deletePayment(db, id) {
  row(db, 'payments', id);
  db.prepare('DELETE FROM payments WHERE id = ?').run(id);
}

/* ---------- settings and the whole-app snapshot ---------- */

export function saveSettings(db, body) {
  return transaction(db, () => {
    const current = getSettings(db);
    const next = { ...current };
    for (const k of ['bankInr', 'bankForeign', 'defaultGst', 'driveFolder']) if (k in body) next[k] = text(body[k]);
    if (body.company) next.company = { ...current.company, ...body.company };
    if (body.terms) next.terms = { ...current.terms, ...body.terms };
    if (body.stages) {
      const stages = body.stages.map((s) => ({
        name: text(s.name), was: text(s.was), kind: ['won', 'lost'].includes(s.kind) ? s.kind : 'open',
        probability: Math.min(100, Math.max(0, num(s.probability))),
      }));
      must(stages.length && stages.every((s) => s.name), 'Every stage needs a name.');
      must(new Set(stages.map((s) => s.name)).size === stages.length, 'Stage names must be different.');
      const kept = new Set(stages.map((s) => s.was).filter(Boolean));
      for (const s of current.stages) {
        must(kept.has(s.name) || !db.prepare('SELECT 1 FROM deals WHERE stage = ?').get(s.name),
          `Move the deals out of "${s.name}" before removing it.`, 409);
      }
      // Two passes so that swapping two names cannot merge their deals.
      stages.forEach((s, i) => s.was && db.prepare('UPDATE deals SET stage = ? WHERE stage = ?').run(`\u0001${i}`, s.was));
      stages.forEach((s, i) => db.prepare('UPDATE deals SET stage = ? WHERE stage = ?').run(s.name, `\u0001${i}`));
      next.stages = stages.map(({ was, ...s }) => s);
    }
    db.prepare('UPDATE settings SET json = ? WHERE id = 1').run(JSON.stringify(next));
  });
}

export function snapshot(db) {
  const all = (sql) => db.prepare(sql).all();
  const settings = getSettings(db);
  return {
    settings,
    clients: all('SELECT * FROM clients ORDER BY name COLLATE NOCASE'),
    contacts: all('SELECT * FROM contacts ORDER BY name COLLATE NOCASE'),
    deals: all('SELECT * FROM deals ORDER BY stage_changed_at DESC, id DESC'),
    activities: all('SELECT * FROM activities ORDER BY created_at DESC, id DESC'),
    files: all('SELECT id, client_id, name, size, created_at FROM files ORDER BY id DESC'),
    documents: all('SELECT * FROM documents ORDER BY date DESC, id DESC').map((d) => expandDocument(db, d, settings)),
  };
}

/* ---------- CSV export ---------- */

function csv(rows) {
  const cell = (v) => {
    let s = v == null ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s) && Number.isNaN(Number(s))) s = `'${s}`; // no spreadsheet formulas
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '\uFEFF' + rows.map((r) => r.map(cell).join(',')).join('\r\n');
}

export function exportCsv(db, kind) {
  const data = snapshot(db);
  if (kind === 'clients') {
    const cols = TABLES.clients;
    return csv([cols, ...data.clients.map((c) => cols.map((k) => c[k]))]);
  }
  must(kind === 'invoices', 'Unknown export.', 404);
  return csv([
    ['Number', 'Date', 'Status', 'Client', 'GSTIN', 'Place of supply', 'Supply', 'Currency', 'Rate to INR',
      'Taxable', 'CGST', 'SGST', 'IGST', 'Round off', 'Total', 'Received', 'Balance'],
    ...data.documents.filter((d) => d.type === 'invoice' && d.status !== 'draft').reverse().map((d) => [
      d.number, d.date, d.state, d.client.name, d.client.gstin, d.place_of_supply, d.supply, d.currency, d.fx_rate,
      d.totals.taxable, d.totals.cgst, d.totals.sgst, d.totals.igst, d.totals.roundOff, d.totals.total,
      d.paid, d.balance,
    ]),
  ]);
}
