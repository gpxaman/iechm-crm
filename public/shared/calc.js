// Billing arithmetic shared by the browser (live preview) and the server (source of truth).

export const STATES = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh',
  '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh',
  '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur',
  '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal',
  '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh',
  '24': 'Gujarat', '26': 'Dadra and Nagar Haveli and Daman and Diu', '27': 'Maharashtra',
  '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu',
  '34': 'Puducherry', '35': 'Andaman and Nicobar Islands', '36': 'Telangana',
  '37': 'Andhra Pradesh', '38': 'Ladakh', '97': 'Other Territory',
};

export const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'AUD', 'CAD', 'JPY'];

export const DOC_TYPES = {
  quote: 'Quotation',
  proforma: 'Pro Forma Invoice',
  invoice: 'Tax Invoice',
};

export const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

export const isExport = (country) => !/^\s*(india)?\s*$/i.test(country || '');

/** 'intra' = CGST + SGST, 'inter' = IGST, 'export' = outside India. */
export function supplyType(country, placeOfSupply, companyState) {
  if (isExport(country)) return 'export';
  return placeOfSupply === companyState ? 'intra' : 'inter';
}

export function computeTotals(items, { supply, exportMode = 'lut', currency = 'INR', roundOff = true }) {
  const zeroRated = supply === 'export' && exportMode === 'lut';
  const lines = items.map((it) => {
    const gross = round2((Number(it.qty) || 0) * (Number(it.rate) || 0));
    const discount = round2(gross * (Number(it.discount) || 0) / 100);
    const taxable = round2(gross - discount);
    const gst = zeroRated ? 0 : Number(it.gst) || 0;
    let cgst = 0, sgst = 0, igst = 0;
    if (supply === 'intra') cgst = sgst = round2(taxable * gst / 200);
    else igst = round2(taxable * gst / 100);
    return { gross, discount, taxable, gst, cgst, sgst, igst };
  });
  const sum = (k) => round2(lines.reduce((a, l) => a + l[k], 0));
  const taxable = sum('taxable');
  const cgst = sum('cgst'), sgst = sum('sgst'), igst = sum('igst');
  const exact = round2(taxable + cgst + sgst + igst);
  const total = roundOff && currency === 'INR' ? Math.round(exact) : exact;
  return {
    lines, taxable, cgst, sgst, igst,
    discount: sum('discount'),
    tax: round2(cgst + sgst + igst),
    roundOff: round2(total - exact),
    total,
  };
}

export function formatMoney(n, currency = 'INR') {
  const locale = currency === 'INR' ? 'en-IN' : 'en-US';
  const digits = currency === 'JPY' ? 0 : 2;
  return new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits })
    .format(Number(n) || 0);
}

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
  'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function below1000(n) {
  const out = [];
  if (n >= 100) out.push(ONES[Math.floor(n / 100)], 'Hundred');
  const r = n % 100;
  if (r >= 20) out.push(TENS[Math.floor(r / 10)], ONES[r % 10]);
  else out.push(ONES[r]);
  return out.filter(Boolean).join(' ');
}

function integerWords(n, indian) {
  if (n === 0) return 'Zero';
  const units = indian
    ? [[1e7, 'Crore'], [1e5, 'Lakh'], [1e3, 'Thousand']]
    : [[1e9, 'Billion'], [1e6, 'Million'], [1e3, 'Thousand']];
  const out = [];
  for (const [size, name] of units) {
    if (n >= size) {
      out.push(integerWords(Math.floor(n / size), indian), name);
      n %= size;
    }
  }
  if (n) out.push(below1000(n));
  return out.join(' ');
}

const SUBUNIT = { INR: ['Rupees', 'Paise'], USD: ['US Dollars', 'Cents'], EUR: ['Euros', 'Cents'],
  GBP: ['Pounds Sterling', 'Pence'], AED: ['UAE Dirhams', 'Fils'], SGD: ['Singapore Dollars', 'Cents'],
  AUD: ['Australian Dollars', 'Cents'], CAD: ['Canadian Dollars', 'Cents'], JPY: ['Japanese Yen', 'Sen'] };

export function amountInWords(amount, currency = 'INR') {
  const [major, minor] = SUBUNIT[currency] || [currency, 'Cents'];
  const paise = Math.round(Math.abs(Number(amount)) * 100);
  const whole = Math.floor(paise / 100), rest = paise % 100;
  const indian = currency === 'INR';
  return `${major} ${integerWords(whole, indian)}${rest ? ` and ${integerWords(rest, indian)} ${minor}` : ''} Only`;
}

/** Indian financial year of an ISO date, e.g. 2026-12-22 -> "26-27". */
export function financialYear(iso) {
  const [y, m] = iso.split('-').map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${String(start).slice(2)}-${String(start + 1).slice(2)}`;
}

export function todayISO(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
