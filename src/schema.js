// Database layout, default settings and helpers.
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK (id = 1), json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS clients (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, contact_person TEXT, phone TEXT, email TEXT, website TEXT,
  gstin TEXT, address TEXT, city TEXT, state_code TEXT, pincode TEXT, country TEXT DEFAULT 'India',
  currency TEXT DEFAULT 'INR', source TEXT, tags TEXT, notes TEXT, created_at TEXT DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS contacts (
  id INTEGER PRIMARY KEY, client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  name TEXT NOT NULL, role TEXT, phone TEXT, email TEXT);
CREATE TABLE IF NOT EXISTS deals (
  id INTEGER PRIMARY KEY, client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  title TEXT NOT NULL, stage TEXT NOT NULL, value REAL DEFAULT 0, currency TEXT DEFAULT 'INR',
  fx_rate REAL DEFAULT 1, probability INTEGER DEFAULT 0, expected_close TEXT, notes TEXT, lost_reason TEXT,
  created_at TEXT DEFAULT (datetime('now')), stage_changed_at TEXT DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS activities (
  id INTEGER PRIMARY KEY, client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  deal_id INTEGER REFERENCES deals(id) ON DELETE SET NULL, type TEXT NOT NULL, subject TEXT NOT NULL,
  details TEXT, due_date TEXT, done INTEGER DEFAULT 0, created_at TEXT DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS files (
  id INTEGER PRIMARY KEY, client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  name TEXT NOT NULL, stored TEXT NOT NULL, size INTEGER, created_at TEXT DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY, type TEXT NOT NULL, number TEXT UNIQUE, status TEXT NOT NULL DEFAULT 'draft',
  client_id INTEGER NOT NULL REFERENCES clients(id), deal_id INTEGER REFERENCES deals(id) ON DELETE SET NULL,
  source_id INTEGER REFERENCES documents(id) ON DELETE SET NULL, date TEXT NOT NULL, due_date TEXT,
  currency TEXT NOT NULL, fx_rate REAL NOT NULL DEFAULT 1, place_of_supply TEXT, export_mode TEXT DEFAULT 'lut',
  reverse_charge INTEGER DEFAULT 0, round_off INTEGER DEFAULT 1, items TEXT NOT NULL, notes TEXT, terms TEXT,
  snapshot TEXT, created_at TEXT DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY, document_id INTEGER NOT NULL REFERENCES documents(id),
  date TEXT NOT NULL, amount REAL NOT NULL, mode TEXT, reference TEXT);
CREATE TABLE IF NOT EXISTS sequences (key TEXT PRIMARY KEY, last INTEGER NOT NULL);
`;

export const DEFAULT_SETTINGS = {
  company: {
    legalName: 'IECHM Technology Private Limited',
    address: '15/59, 5th Street, Kumaran Nagar, Kaladipet',
    city: 'Chennai', pincode: '600019', stateCode: '33',
    gstin: '33AAICI7327P1Z2', lutNumber: '', signatory: '', designation: '',
  },
  bankInr: '',
  bankForeign: '',
  defaultGst: '',
  driveFolder: '',
  terms: { quote: '', proforma: '', invoice: '' },
  stages: [
    { name: 'Lead', probability: 10, kind: 'open' },
    { name: 'Requirement', probability: 20, kind: 'open' },
    { name: 'Design', probability: 35, kind: 'open' },
    { name: 'Quotation', probability: 50, kind: 'open' },
    { name: 'Prototype', probability: 70, kind: 'open' },
    { name: 'Manufacturing', probability: 90, kind: 'open' },
    { name: 'Delivered', probability: 100, kind: 'won' },
    { name: 'Lost', probability: 0, kind: 'lost' },
  ],
};

export const getSettings = (db) => JSON.parse(db.prepare('SELECT json FROM settings WHERE id = 1').get().json);

export function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
