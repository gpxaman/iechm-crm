import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, readdirSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server.js';
import { computeTotals, amountInWords, financialYear, todayISO } from '../public/shared/calc.js';

let dir, app, base;
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'crm-'));
  app = createApp({ dataDir: dir });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(() => {
  app.server.close();
  app.db.close();
  rmSync(dir, { recursive: true, force: true });
});

async function call(method, path, body) {
  const res = await fetch(`${base}/api/${path}`, {
    method, headers: { 'x-crm': '1' }, body: body && JSON.stringify(body),
  });
  return { status: res.status, ...(await res.json()) };
}
const data = () => call('GET', 'data');
const doc = async (id) => (await data()).documents.find((d) => d.id === id);
const today = todayISO(), fy = financialYear(today);
const line = { description: 'CNC bracket', hsn: '8487', qty: 3, rate: 999.99, gst: 18, unit: 'Nos' };

test('GST split, rounding, export and words', () => {
  const intra = computeTotals([line], { supply: 'intra' });
  assert.equal(intra.taxable, 2999.97);
  assert.equal(intra.cgst, 270);
  assert.equal(intra.sgst, 270);
  assert.equal(intra.total, 3540);
  assert.equal(intra.roundOff, 0.03);
  assert.equal(computeTotals([line], { supply: 'inter' }).igst, 539.99);
  assert.equal(computeTotals([line], { supply: 'export', currency: 'USD' }).total, 2999.97);
  assert.equal(computeTotals([{ qty: 1, rate: 100, discount: 10, gst: 18 }], { supply: 'inter' }).total, 106);
  assert.equal(amountInWords(12345678.5), 'Rupees One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight and Fifty Paise Only');
  assert.equal(amountInWords(1500000, 'USD'), 'US Dollars One Million Five Hundred Thousand Only');
  assert.equal(financialYear('2026-03-31'), '25-26');
  assert.equal(financialYear('2026-04-01'), '26-27');
});

test('quotation to pro forma to invoice, with an advance carried through', async () => {
  const { id: client_id } = await call('POST', 'clients', { name: 'Acme Robotics', address: '1 Road', state_code: '33', country: 'India' });
  const base_ = { client_id, date: today, items: [line] };
  const { id: quote } = await call('POST', 'documents', { ...base_, type: 'quote' });
  assert.equal((await call('POST', `documents/${quote}/convert`, { type: 'proforma' })).status, 409);
  await call('POST', `documents/${quote}/issue`);
  assert.equal((await doc(quote)).number, `IECHM/QT/${fy}/001`);

  const { id: pi } = await call('POST', `documents/${quote}/convert`, { type: 'proforma' });
  assert.equal((await call('POST', `documents/${quote}/convert`, { type: 'invoice' })).status, 409);
  await call('POST', `documents/${pi}/issue`);
  assert.equal((await call('POST', `documents/${pi}/payments`, { date: today, amount: 1000 })).status, 200);

  const { id: inv } = await call('POST', `documents/${pi}/convert`, { type: 'invoice' });
  await call('POST', `documents/${inv}/issue`);
  let invoice = await doc(inv);
  assert.equal(invoice.number, `IECHM/${fy}/001`);
  assert.ok(invoice.number.length <= 16);
  assert.equal(invoice.advance, 1000);
  assert.equal(invoice.balance, 2540);
  assert.equal((await call('POST', `documents/${pi}/payments`, { date: today, amount: 1 })).status, 409);
  assert.equal((await call('POST', `documents/${inv}/payments`, { date: today, amount: 9999 })).status, 400);
  await call('POST', `documents/${inv}/payments`, { date: today, amount: 2540 });
  assert.equal((await doc(inv)).state, 'paid');

  // Issued documents are locked, and keep the client details they were issued with.
  assert.equal((await call('PUT', `documents/${inv}`, { ...base_, type: 'invoice' })).status, 409);
  assert.equal((await call('DELETE', `documents/${inv}`)).status, 409);
  assert.equal((await call('DELETE', `clients/${client_id}`)).status, 409);
  await call('PUT', `clients/${client_id}`, { name: 'Renamed Ltd' });
  invoice = await doc(inv);
  assert.equal(invoice.client.name, 'Acme Robotics');
});

test('issuing checks what a tax invoice needs; numbers stay in date order', async () => {
  const { id: client_id } = await call('POST', 'clients', { name: 'No Address', country: 'India' });
  const { id } = await call('POST', 'documents', { type: 'invoice', client_id, date: today, items: [{ description: 'x', qty: 1, rate: 5, gst: '' }] });
  const out = await call('POST', `documents/${id}/issue`);
  assert.equal(out.status, 400);
  for (const word of ['address', 'place of supply', 'GST rate', 'HSN']) assert.match(out.error, new RegExp(word));

  await call('PUT', `clients/${client_id}`, { address: 'Here', state_code: '29' });
  await call('PUT', `documents/${id}`, { client_id, date: `20${fy.slice(0, 2)}-04-01`, items: [line] });
  assert.match((await call('POST', `documents/${id}/issue`)).error, /date order/);
  await call('PUT', `documents/${id}`, { client_id, date: today, items: [line] });
  assert.equal((await call('POST', `documents/${id}/issue`)).error, undefined);
  assert.equal((await doc(id)).number, `IECHM/${fy}/002`);
});

test('pipeline stages: moves are logged and renames follow the deals', async () => {
  const { clients } = await data();
  const { id } = await call('POST', 'deals', { client_id: clients[0].id, title: 'Gripper', stage: 'Lead', value: 500 });
  await call('PUT', `deals/${id}`, { stage: 'Design' });
  let d = await data();
  assert.equal(d.deals.find((x) => x.id === id).probability, 35);
  assert.ok(d.activities.some((a) => a.subject === 'Gripper: Lead → Design'));

  const stages = d.settings.stages.map((s) => ({ ...s, was: s.name, name: s.name === 'Design' ? 'CAD' : s.name }));
  await call('PUT', 'settings', { stages });
  d = await data();
  assert.equal(d.deals.find((x) => x.id === id).stage, 'CAD');
  assert.equal((await call('PUT', 'settings', { stages: stages.filter((s) => s.name !== 'CAD').map((s) => ({ ...s, was: s.name })) })).status, 409);
});

test('PDFs render, including long multi-page export documents', async () => {
  const { id: client_id } = await call('POST', 'clients', { name: 'Overseas GmbH', address: 'Berlin', country: 'Germany', currency: 'EUR' });
  const items = Array.from({ length: 60 }, (_, i) => ({ ...line, description: `Part ${i} ${'long description '.repeat(6)}` }));
  const { id } = await call('POST', 'documents', { type: 'invoice', client_id, date: today, fx_rate: 90, items });
  const res = await fetch(`${base}/api/documents/${id}/pdf`);
  assert.equal(res.status, 200);
  assert.equal(Buffer.from(await res.arrayBuffer()).subarray(0, 4).toString(), '%PDF');
});

test('writes need the app header, and files cannot be read outside public', async () => {
  assert.equal((await fetch(`${base}/api/clients`, { method: 'POST', body: '{}' })).status, 403);
  assert.equal((await fetch(`${base}/..%2fserver.js`)).status, 404);
  assert.equal((await fetch(`${base}/`)).status, 200);
  const csv = await (await fetch(`${base}/api/export/invoices`)).text();
  assert.match(csv, /IECHM\/\d\d-\d\d\/001/);
});

test('uploads, issued PDFs and backups go to the Drive folder', async () => {
  const drive = join(dir, 'My Drive');
  assert.equal((await call('PUT', 'settings', { driveFolder: drive })).status, 400);
  mkdirSync(drive);
  await call('PUT', 'settings', { driveFolder: drive });

  const { id } = await call('POST', 'clients', { name: 'Drive: Co/', address: 'x', state_code: '33' });
  const upload = () => call('POST', `files?client_id=${id}&name=${encodeURIComponent('../spec.txt')}`, { a: 1 });
  await upload();
  await upload();
  const home = join(drive, 'Clients', `Drive- Co- (${id})`);
  const folder = join(home, 'Documents');
  assert.deepEqual(readdirSync(folder).sort(), ['spec (2).txt', 'spec.txt']);

  const file = (await data()).files.find((f) => f.client_id === id);
  const res = await fetch(`${base}/api/files/${file.id}`);
  assert.equal(await res.text(), readFileSync(join(folder, 'spec.txt'), 'utf8'));
  await call('DELETE', `files/${file.id}`);
  assert.equal(readdirSync(folder).length, 1);

  const { id: quote } = await call('POST', 'documents', { type: 'quote', client_id: id, date: today, items: [line] });
  assert.equal((await call('POST', `documents/${quote}/issue`)).warning, undefined);
  assert.equal(readdirSync(join(home, 'Quotations')).length, 1);

  // After a rename, new documents still land in the same client folder.
  await call('PUT', `clients/${id}`, { name: 'Renamed Co' });
  const { id: pi } = await call('POST', `documents/${quote}/convert`, { type: 'proforma' });
  await call('POST', `documents/${pi}/issue`);
  assert.deepEqual(readdirSync(join(drive, 'Clients')).filter((f) => f.endsWith(`(${id})`)), [`Drive- Co- (${id})`]);
  assert.equal(readdirSync(join(home, 'Pro forma invoices')).length, 1);
  await call('POST', 'backup');
  assert.equal(readdirSync(join(drive, 'Backups')).length, 1);

  // Drive unavailable: nothing is silently saved elsewhere.
  rmSync(drive, { recursive: true, force: true });
  assert.equal((await upload()).status, 503);
});
