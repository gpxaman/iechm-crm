// Where documents live: a Google Drive (or any synced) folder chosen in Settings, else the local data folder.
// The live database never goes there; syncing an open database can corrupt it. Drive gets backup copies.
import { mkdir, writeFile, copyFile, stat, readdir } from 'node:fs/promises';
import { join, extname, basename, isAbsolute, resolve, sep } from 'node:path';
import { getSettings } from './db.js';
import { AppError } from './store.js';

const DRIVE = 'drive:';

/** A name that Windows and Drive both accept. */
export function safeName(name, fallback = 'file') {
  const clean = String(name).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').trim().replace(/[. ]+$/, '').slice(0, 120);
  if (!clean) return fallback;
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(clean) ? `_${clean}` : clean;
}

async function isFolder(path) {
  try { return (await stat(path)).isDirectory(); } catch { return false; }
}

export async function checkFolder(path) {
  if (!path) return;
  if (!isAbsolute(path) || !(await isFolder(path))) {
    throw new AppError(`Folder not found: ${path}. Create it in Google Drive first, then paste its full path.`);
  }
}

/** The chosen folder, or null if none. Fails loudly if it is set but missing, rather than saving elsewhere. */
async function driveRoot(db) {
  const folder = getSettings(db).driveFolder;
  if (!folder) return null;
  if (!(await isFolder(folder))) {
    throw new AppError(`Cannot reach ${folder}. Check that Google Drive is running and signed in.`, 503);
  }
  return folder;
}

/** Write without overwriting: "drawing.pdf", then "drawing (2).pdf". Returns the name used. */
async function writeNew(dir, name, bytes) {
  const ext = extname(name), stem = basename(name, ext);
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? name : `${stem} (${n})${ext}`;
    try {
      await writeFile(join(dir, candidate), bytes, { flag: 'wx' });
      return candidate;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
  }
}

/**
 * The one folder that holds everything for a client. It is found by the id at the end of its name,
 * so renaming a client does not split their documents across two folders.
 */
async function clientFolder(base, client) {
  const existing = await readdir(join(base, 'Clients')).catch(() => []);
  const name = existing.find((f) => f.endsWith(` (${client.id})`))
    || `${safeName(client.name, 'Client')} (${client.id})`;
  return ['Clients', name];
}

/** Saves an upload and returns the value for files.stored. */
export async function saveUpload(db, dataDir, client, name, bytes) {
  const root = await driveRoot(db);
  const base = root || join(dataDir, 'files');
  const folder = [...await clientFolder(base, client), 'Documents'];
  const dir = join(base, ...folder);
  await mkdir(dir, { recursive: true });
  const used = await writeNew(dir, safeName(name), bytes);
  return `${root ? DRIVE : ''}${[...folder, used].join('/')}`;
}

/** Absolute path of a stored upload, never outside its root. */
export async function filePath(db, dataDir, stored) {
  const inDrive = stored.startsWith(DRIVE);
  const root = resolve(inDrive ? await driveRoot(db) || '' : join(dataDir, 'files'));
  if (inDrive && !getSettings(db).driveFolder) {
    throw new AppError('This file is in your Google Drive folder. Set that folder again in Settings.', 503);
  }
  const path = resolve(root, inDrive ? stored.slice(DRIVE.length) : stored);
  if (!path.startsWith(root.endsWith(sep) ? root : root + sep)) throw new AppError('Invalid file.', 404);
  return path;
}

const PDF_FOLDER = { quote: 'Quotations', proforma: 'Pro forma invoices', invoice: 'Invoices' };

/** Keeps a PDF of each issued (or cancelled) document in the client's Drive folder. */
export async function savePdfCopy(db, doc, bytes) {
  const root = await driveRoot(db);
  if (!root) return;
  const client = db.prepare('SELECT id, name FROM clients WHERE id = ?').get(doc.client_id);
  const dir = join(root, ...await clientFolder(root, client), PDF_FOLDER[doc.type]);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, `${safeName(doc.number.replaceAll('/', '-'))}.pdf`), bytes);
}

export async function copyBackup(db, backupPath) {
  const root = await driveRoot(db);
  if (!root) return null;
  const dir = join(root, 'Backups');
  await mkdir(dir, { recursive: true });
  const target = join(dir, basename(backupPath));
  await copyFile(backupPath, target);
  return target;
}
