import { createServer } from 'node:http';
import { readFile, rm, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { join, normalize, extname, basename, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openDb, backup, getSettings } from './src/db.js';
import * as store from './src/store.js';
import { renderPdf } from './src/pdf.js';
import * as storage from './src/storage.js';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const PUBLIC = join(ROOT, 'public');
const ICONS = join(ROOT, 'node_modules', 'lucide-static', 'icons');
const MAX_UPLOAD = 25 * 1024 * 1024;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.pdf': 'application/pdf',
};

const send = (res, status, body, headers = {}) => {
  res.writeHead(status, { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', ...headers });
  res.end(body);
};
const json = (res, value, status = 200) =>
  send(res, status, JSON.stringify(value), { 'Content-Type': 'application/json' });
const download = (name, inline) =>
  `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name)}`;

async function readBody(req, limit = 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new store.AppError('That upload is too large (limit 25 MB).', 413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function createApp({ dataDir }) {
  const db = openDb(dataDir);
  // Drive copies are extras: if Drive is unavailable the action still succeeds and the user is told.
  const tryCopy = async (fn) => {
    try {
      await fn();
    } catch (e) {
      console.error(e);
      return 'Saved here, but the Google Drive copy failed. Check that Google Drive is running.';
    }
  };
  const copyPdf = (id) => tryCopy(async () => {
    const doc = store.expandDocument(db, db.prepare('SELECT * FROM documents WHERE id = ?').get(id));
    await storage.savePdfCopy(db, doc, await renderPdf(doc));
  });
  const removeStored = async (stored) => rm(await storage.filePath(db, dataDir, stored), { force: true });

  async function api(req, res, url) {
    const [, , name, id, action] = url.pathname.split('/');
    const method = req.method;

    if (method === 'GET') {
      if (name === 'data') return json(res, store.snapshot(db));
      if (name === 'export') {
        return send(res, 200, store.exportCsv(db, id), {
          'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': download(`iechm-${id}.csv`),
        });
      }
      if (name === 'documents' && action === 'pdf') {
        const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(id);
        if (!doc) throw new store.AppError('That document no longer exists.', 404);
        const full = store.expandDocument(db, doc);
        const file = `IECHM-${doc.type}-${(doc.number || 'draft').replaceAll('/', '-')}-${full.client.name.replace(/[^\w]+/g, '-')}.pdf`;
        return send(res, 200, await renderPdf(full), {
          'Content-Type': 'application/pdf', 'Content-Disposition': download(file, !url.searchParams.has('download')),
        });
      }
      if (name === 'files') {
        const f = db.prepare('SELECT * FROM files WHERE id = ?').get(id);
        if (!f) throw new store.AppError('That file no longer exists.', 404);
        const path = await storage.filePath(db, dataDir, f.stored);
        await stat(path).catch(() => { throw new store.AppError('The file is no longer in its folder.', 404); });
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream', 'Content-Disposition': download(f.name),
          'X-Content-Type-Options': 'nosniff',
        });
        return createReadStream(path).on('error', () => res.destroy()).pipe(res);
      }
      throw new store.AppError('Not found.', 404);
    }

    if (name === 'files' && method === 'POST') {
      const clientId = url.searchParams.get('client_id');
      const client = db.prepare('SELECT id, name FROM clients WHERE id = ?').get(clientId);
      if (!client) throw new store.AppError('Choose a client.');
      const original = basename(url.searchParams.get('name') || 'file').slice(0, 200);
      const bytes = await readBody(req, MAX_UPLOAD);
      const stored = await storage.saveUpload(db, dataDir, client, original, bytes);
      db.prepare('INSERT INTO files (client_id, name, stored, size) VALUES (?, ?, ?, ?)')
        .run(clientId, original, stored, bytes.length);
      return json(res, { ok: true });
    }

    const raw = await readBody(req);
    let body = {};
    try { if (raw.length) body = JSON.parse(raw.toString('utf8')); }
    catch { throw new store.AppError('Invalid request.'); }

    let result;
    if (name === 'settings' && method === 'PUT') {
      if ('driveFolder' in body) await storage.checkFolder(String(body.driveFolder).trim());
      const before = getSettings(db).driveFolder;
      store.saveSettings(db, body);
      // A newly chosen folder also receives everything issued before it was chosen.
      const after = getSettings(db).driveFolder;
      if (after && after !== before) {
        for (const d of db.prepare("SELECT id FROM documents WHERE status != 'draft'").all()) {
          const warning = await copyPdf(d.id);
          if (warning) { result = { warning }; break; }
        }
      }
    } else if (name === 'backup' && method === 'POST') {
      const local = backup(db, dataDir, { force: true });
      result = { path: (await storage.copyBackup(db, local)) || local };
    }
    else if (name === 'files' && method === 'DELETE') {
      const f = db.prepare('SELECT * FROM files WHERE id = ?').get(id);
      if (f) {
        await removeStored(f.stored);
        db.prepare('DELETE FROM files WHERE id = ?').run(id);
      }
    } else if (name === 'documents') {
      if (method === 'POST' && !id) result = { id: store.createDocument(db, body) };
      else if (method === 'PUT' && !action) store.updateDocument(db, id, body);
      else if (method === 'DELETE') store.deleteDocument(db, id);
      else if (method === 'POST' && action === 'issue') {
        store.issueDocument(db, id);
        result = { warning: await copyPdf(id) };
      } else if (method === 'POST' && action === 'cancel') {
        store.cancelDocument(db, id);
        result = { warning: await copyPdf(id) };
      }
      else if (method === 'POST' && action === 'convert') result = { id: store.convertDocument(db, id, body.type) };
      else if (method === 'POST' && action === 'payments') store.addPayment(db, id, body);
      else throw new store.AppError('Not found.', 404);
    } else if (name === 'payments' && method === 'DELETE') store.deletePayment(db, id);
    else if (method === 'POST' && !id) result = { id: store.createRecord(db, name, body) };
    else if (method === 'PUT' && id) store.updateRecord(db, name, id, body);
    else if (method === 'DELETE' && id) {
      // Uploaded files of a deleted client go too.
      const orphans = name === 'clients' ? db.prepare('SELECT stored FROM files WHERE client_id = ?').all(id) : [];
      store.deleteRecord(db, name, id);
      for (const f of orphans) await tryCopy(() => removeStored(f.stored));
    } else throw new store.AppError('Not found.', 404);
    return json(res, { ok: true, ...result });
  }

  async function staticFile(res, url) {
    let file;
    if (url.pathname.startsWith('/icons/')) file = join(ICONS, basename(url.pathname));
    else {
      file = normalize(join(PUBLIC, url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname)));
      if (!file.startsWith(PUBLIC + sep)) return send(res, 404, 'Not found');
    }
    try {
      send(res, 200, await readFile(file), { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream' });
    } catch {
      send(res, 404, 'Not found');
    }
  }

  const server = createServer(async (req, res) => {
    try {
      // Local-only app: refuse other host names (DNS rebinding) and cross-site writes.
      const host = (req.headers.host || '').replace(/:\d+$/, '');
      if (!['localhost', '127.0.0.1'].includes(host)) return send(res, 403, 'Forbidden');
      const url = new URL(req.url, 'http://localhost');
      if (!url.pathname.startsWith('/api/')) return await staticFile(res, url);
      if (req.method !== 'GET' && req.headers['x-crm'] !== '1') return send(res, 403, 'Forbidden');
      await api(req, res, url);
    } catch (e) {
      if (!(e instanceof store.AppError)) console.error(e);
      if (res.headersSent) return res.destroy();
      json(res, { error: e instanceof store.AppError ? e.message : 'Something went wrong. See the server window.' }, e.status || 500);
    }
  });

  return { server, db };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const dataDir = process.env.CRM_DATA || join(ROOT, 'data');
  const port = Number(process.env.PORT) || 4321;
  const { server, db } = createApp({ dataDir });
  storage.copyBackup(db, backup(db, dataDir)).catch((e) => console.error(`Drive backup skipped: ${e.message}`));
  server.on('error', (e) => {
    console.error(e.code === 'EADDRINUSE' ? `The CRM is already running at http://localhost:${port}` : e);
    process.exit(1);
  });
  server.listen(port, '127.0.0.1', () => console.log(`IECHM CRM running at http://localhost:${port}`));
}
