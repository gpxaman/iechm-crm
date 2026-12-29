// Draws a quotation, pro forma or tax invoice onto the official IECHM letterhead (A4).
import { readFile } from 'node:fs/promises';
import { PDFDocument, rgb, degrees } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { formatMoney, amountInWords, STATES, DOC_TYPES } from '../public/shared/calc.js';

const asset = (p) => new URL(`../public/${p}`, import.meta.url);
let cache;
const assets = () => (cache ??= Promise.all(
  ['assets/letterhead.pdf', 'fonts/Exo2-Regular.ttf', 'fonts/Exo2-SemiBold.ttf', 'fonts/Exo2-Bold.ttf']
    .map((p) => readFile(asset(p))),
));

const hex = (h) => rgb(...[1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255));
const CONTRAST = hex('#2B1C12'), NEUTRAL = hex('#706B67'), ACCENT = hex('#E58A45'), BASE = hex('#F9F8F6');

const W = 595.28, H = 841.89;
// Writing area measured on the letterhead: below the header rule, above the footer rule.
const LEFT = W * 0.053, RIGHT = W * 0.94, TOP = H * (1 - 0.245), BOTTOM = H * 0.135;

export const dmy = (iso) => (iso ? iso.split('-').reverse().join('-') : '');

export async function renderPdf(doc) {
  const [lhBytes, regBytes, semiBytes, boldBytes] = await assets();
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const reg = await pdf.embedFont(regBytes, { subset: true });
  const semi = await pdf.embedFont(semiBytes, { subset: true });
  const bold = await pdf.embedFont(boldBytes, { subset: true });
  const [letterhead] = await pdf.embedPdf(lhBytes, [0]);

  const exportDoc = doc.supply === 'export';
  const title = exportDoc && doc.type === 'invoice' ? 'Export Invoice' : DOC_TYPES[doc.type];
  pdf.setTitle(`${title} ${doc.number || 'draft'} - ${doc.client.name}`);
  pdf.setAuthor(doc.company.legalName);

  let page, y;
  const draw = (s, x, yy, { font = reg, size = 9, color = CONTRAST, align = 'left' } = {}) => {
    const str = String(s);
    const w = font.widthOfTextAtSize(str, size);
    page.drawText(str, { x: align === 'right' ? x - w : x, y: yy, size, font, color });
  };
  const newPage = () => {
    page = pdf.addPage([W, H]);
    page.drawPage(letterhead, { x: 0, y: 0, width: W, height: H });
    if (doc.status !== 'issued') {
      page.drawText(doc.status.toUpperCase(), {
        x: 150, y: 250, size: 96, font: bold, color: NEUTRAL, opacity: 0.12, rotate: degrees(45),
      });
    }
    y = TOP;
  };
  const wrap = (s, font, size, width) => {
    const out = [];
    for (const para of String(s).split(/\r?\n/)) {
      let line = '';
      for (let word of para.split(/\s+/)) {
        // Break words that are wider than the column (long part numbers, URLs).
        while (font.widthOfTextAtSize(word, size) > width && word.length > 1) {
          let n = word.length - 1;
          while (n > 1 && font.widthOfTextAtSize(word.slice(0, n), size) > width) n--;
          if (line) { out.push(line); line = ''; }
          out.push(word.slice(0, n));
          word = word.slice(n);
        }
        const next = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(next, size) > width) { out.push(line); line = word; }
        else line = next;
      }
      out.push(line);
    }
    return out;
  };
  const need = (h) => { if (y - h < BOTTOM) { newPage(); return true; } return false; };
  const paragraph = (s, { x = LEFT, width = RIGHT - LEFT, font = reg, size = 9, color = CONTRAST, lead = 12 } = {}) => {
    for (const line of wrap(s, font, size, width)) {
      need(lead);
      y -= lead;
      draw(line, x, y, { font, size, color });
    }
  };

  newPage();

  // Title
  y -= 16;
  draw(title.toUpperCase(), LEFT, y, { font: bold, size: 17 });
  page.drawRectangle({ x: LEFT, y: y - 7, width: 40, height: 1.5, color: ACCENT });
  y -= 14;

  // Parties (left) and reference block (right)
  const top = y;
  const colW = 255;
  paragraph('From', { font: semi, color: NEUTRAL, size: 8, lead: 12 });
  paragraph(doc.company.legalName, { font: semi, width: colW, lead: 12 });
  paragraph([doc.company.address, `${doc.company.city} ${doc.company.pincode}, ${STATES[doc.company.stateCode]}`]
    .join('\n'), { width: colW, lead: 11.5 });
  y -= 6;
  paragraph('Bill to', { font: semi, color: NEUTRAL, size: 8, lead: 12 });
  const c = doc.client;
  paragraph(c.name, { font: semi, width: colW, lead: 12 });
  paragraph([
    c.contact_person && `Attn: ${c.contact_person}`,
    c.address,
    [c.city, c.pincode, STATES[c.state_code], c.country].filter(Boolean).join(', '),
    c.gstin && `GSTIN: ${c.gstin}`,
    [c.phone, c.email].filter(Boolean).join('  |  '),
  ].filter(Boolean).join('\n'), { width: colW, lead: 11.5 });
  const partiesEnd = y;

  const meta = [
    [`${doc.type === 'quote' ? 'Quotation' : doc.type === 'proforma' ? 'Pro forma' : 'Invoice'} no.`, doc.number || 'DRAFT'],
    ['Date', dmy(doc.date)],
    doc.due_date && [doc.type === 'quote' ? 'Valid until' : 'Due date', dmy(doc.due_date)],
    ['Currency', doc.currency],
    ['Place of supply', exportDoc ? `Outside India (${c.country})` : `${STATES[doc.place_of_supply] || '-'} (${doc.place_of_supply || '-'})`],
    doc.type === 'invoice' && ['Reverse charge', doc.reverse_charge ? 'Yes' : 'No'],
  ].filter(Boolean);
  let my = top;
  for (const [k, v] of meta) {
    my -= 13;
    draw(k, 345, my, { color: NEUTRAL });
    for (const [i, line] of wrap(v, semi, 9, RIGHT - 430).entries()) {
      if (i) my -= 11;
      draw(line, RIGHT, my, { font: semi, align: 'right' });
    }
  }
  y = Math.min(partiesEnd, my) - 14;

  // Line items
  const zeroRated = exportDoc && doc.export_mode === 'lut';
  const hasDisc = doc.items.some((i) => i.discount > 0);
  const cols = [
    { h: '#', w: 18, v: (it, l, i) => i + 1 },
    { h: 'Description', w: 0, v: (it) => it.description },
    { h: 'HSN/SAC', w: 46, v: (it) => it.hsn },
    { h: 'Qty', w: 46, right: true, v: (it) => `${it.qty}${it.unit ? ` ${it.unit}` : ''}` },
    { h: 'Rate', w: 64, right: true, v: (it) => formatMoney(it.rate, doc.currency) },
    hasDisc && { h: 'Disc.', w: 34, right: true, v: (it) => (it.discount ? `${it.discount}%` : '-') },
    !zeroRated && { h: 'GST', w: 30, right: true, v: (it, l) => `${l.gst}%` },
    { h: 'Amount', w: 74, right: true, v: (it, l) => formatMoney(l.taxable, doc.currency) },
  ].filter(Boolean);
  cols[1].w = RIGHT - LEFT - cols.reduce((a, col) => a + col.w, 0);

  const header = () => {
    page.drawRectangle({ x: LEFT, y: y - 18, width: RIGHT - LEFT, height: 18, color: CONTRAST });
    let x = LEFT;
    for (const col of cols) {
      draw(col.h, col.right ? x + col.w - 4 : x + 4, y - 12.5, { font: semi, size: 8.5, color: BASE, align: col.right ? 'right' : 'left' });
      x += col.w;
    }
    y -= 18;
  };
  need(50);
  header();
  doc.items.forEach((it, i) => {
    const cells = cols.map((col) => wrap(col.v(it, doc.totals.lines[i], i), reg, 8.5, col.w - 8));
    let row = 0;
    const rows = Math.max(...cells.map((cl) => cl.length));
    if (rows * 11 + 8 < TOP - BOTTOM - 40 && need(rows * 11 + 8)) header();
    y -= 3;
    while (row < rows) {
      if (need(14)) header();
      y -= 11;
      let x = LEFT;
      cells.forEach((cl, k) => {
        const col = cols[k];
        if (cl[row]) draw(cl[row], col.right ? x + col.w - 4 : x + 4, y, { size: 8.5, align: col.right ? 'right' : 'left' });
        x += col.w;
      });
      row++;
    }
    y -= 6;
    page.drawLine({ start: { x: LEFT, y }, end: { x: RIGHT, y }, thickness: 0.4, color: NEUTRAL, opacity: 0.4 });
  });

  // Totals
  const t = doc.totals;
  const money = (n) => `${doc.currency} ${formatMoney(n, doc.currency)}`;
  const sums = [
    ['Taxable value', t.taxable],
    doc.supply === 'intra' && ['CGST', t.cgst],
    doc.supply === 'intra' && ['SGST', t.sgst],
    doc.supply !== 'intra' && !zeroRated && ['IGST', t.igst],
    t.roundOff !== 0 && ['Round off', t.roundOff],
    ['Total', t.total, true],
    doc.paid > 0 && ['Received', doc.paid],
    doc.paid > 0 && ['Balance due', doc.balance, true],
  ].filter(Boolean);
  need(sums.length * 15 + 12);
  y -= 6;
  for (const [label, value, strong] of sums) {
    y -= 15;
    const font = strong ? bold : reg, size = strong ? 10.5 : 9;
    draw(label, 345, y, { font, size, color: strong ? CONTRAST : NEUTRAL });
    draw(money(value), RIGHT - 4, y, { font, size, align: 'right' });
  }
  y -= 10;

  need(30);
  paragraph(`Amount in words: ${amountInWords(t.total, doc.currency)}`, { font: semi });
  if (doc.currency !== 'INR' && doc.fx_rate > 0) {
    paragraph(`Exchange rate: 1 ${doc.currency} = INR ${doc.fx_rate}`, { color: NEUTRAL });
  }
  if (exportDoc) {
    paragraph(zeroRated
      ? 'Supply meant for export under bond or letter of undertaking without payment of integrated tax.'
      : 'Supply meant for export on payment of integrated tax.', { color: NEUTRAL });
    if (zeroRated && doc.company.lutNumber) paragraph(`LUT ARN: ${doc.company.lutNumber}`, { color: NEUTRAL });
  }
  if (doc.type === 'proforma') paragraph('This is a pro forma invoice, not a tax invoice.', { color: NEUTRAL });

  // Invoices: a space for the rubber stamp, to the right of the bank details and terms.
  let stampPage, stampBottom;
  if (doc.type !== 'quote') {
    const boxW = 140, boxH = 76;
    need(boxH + 26 + 24);
    const head = y - 22;
    draw(`For ${doc.company.legalName}`, RIGHT, head, { font: semi, size: 8.5, align: 'right' });
    stampPage = page;
    stampBottom = head - boxH - 8;
    page.drawRectangle({
      x: RIGHT - boxW, y: stampBottom, width: boxW, height: boxH,
      borderColor: NEUTRAL, borderWidth: 0.6, borderDashArray: [3, 3], borderOpacity: 0.7,
    });
    const label = 'Company stamp';
    draw(label, RIGHT - boxW / 2 - reg.widthOfTextAtSize(label, 7.5) / 2, stampBottom + 6, { size: 7.5, color: NEUTRAL });
  }
  const textWidth = doc.type === 'quote' ? RIGHT - LEFT : 300;

  for (const [heading, body] of [['Bank details', doc.bank], ['Terms and conditions', doc.terms], ['Notes', doc.notes]]) {
    if (!body) continue;
    y -= 8;
    need(36);
    paragraph(heading, { font: semi, color: ACCENT, size: 9.5, lead: 13 });
    paragraph(body, { width: textWidth });
  }

  if (doc.type === 'quote') {
    need(72);
    y -= 16;
    draw(`For ${doc.company.legalName}`, RIGHT, y, { font: semi, align: 'right' });
    y -= 42;
    draw(doc.company.signatory || 'Authorised Signatory', RIGHT, y, { align: 'right' });
    if (doc.company.signatory) {
      y -= 11;
      draw(doc.company.designation || 'Authorised Signatory', RIGHT, y, { size: 8, color: NEUTRAL, align: 'right' });
    }
  }
  if (doc.type !== 'quote') {
    y = Math.min(y, stampPage === page ? stampBottom : y);
    need(24);
    y -= 20;
    const kind = doc.type === 'proforma' ? 'pro forma invoice' : 'invoice';
    draw(`This is a computer-generated ${kind} and does not require a signature.`, LEFT, y, { size: 8.5, color: NEUTRAL });
  }

  const pages = pdf.getPages();
  pages.forEach((p, i) => {
    page = p;
    draw(`Page ${i + 1} of ${pages.length}`, RIGHT, H * 0.117, { size: 7.5, color: NEUTRAL, align: 'right' });
  });
  return pdf.save();
}
