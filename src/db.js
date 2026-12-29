import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { todayISO } from '../public/shared/calc.js';
import { SCHEMA, DEFAULT_SETTINGS } from './schema.js';

export { getSettings, transaction, DEFAULT_SETTINGS } from './schema.js';

export function openDb(dataDir) {
  mkdirSync(join(dataDir, 'files'), { recursive: true });
  const db = new DatabaseSync(join(dataDir, 'crm.db'));
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  db.prepare('INSERT OR IGNORE INTO settings (id, json) VALUES (1, ?)').run(JSON.stringify(DEFAULT_SETTINGS));
  return db;
}

/** One consistent copy of the database per day; the newest 30 are kept. */
export function backup(db, dataDir, { force = false } = {}) {
  const dir = join(dataDir, 'backups');
  mkdirSync(dir, { recursive: true });
  const stamp = force ? `${todayISO()}-${Date.now()}` : todayISO();
  const target = join(dir, `crm-${stamp}.db`);
  if (!existsSync(target)) db.prepare('VACUUM INTO ?').run(target);
  const old = readdirSync(dir).filter((f) => f.endsWith('.db')).sort().slice(0, -30);
  for (const f of old) rmSync(join(dir, f));
  return target;
}
