// Keeps a copy of the app itself on the device, so it opens with no internet.
// It never stores or sends form answers. Change VERSION whenever a file changes.
//
// Two copies are kept:
// 1. the normal offline copy (Cache Storage), which iPadOS can clear after some days unused;
// 2. a backup copy in IndexedDB, the same kind of storage that kept the saved forms.
// If the first copy is missing, the app is served from the backup and the first copy is rebuilt.
const VERSION = 'rh-app-v2-6';
const FILES = ['index.html', 'app.js', 'style.css', 'forms.js', 'cormorant-500.woff2', 'cormorant-500-ext.woff2', 'mulish.woff2', 'mulish-ext.woff2', 'manifest.webmanifest', 'icon-180.png', 'icon-512.png', 'logo.png'];
const BACKUP_DB = 'rh-app-v2-shell';

function backupDb() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(BACKUP_DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('files');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function backupTx(mode, fn) {
  const db = await backupDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('files', mode);
      const out = fn(tx.objectStore('files'));
      tx.oncomplete = () => resolve(out && 'result' in out ? out.result : undefined);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}
const backupGet = (name) => backupTx('readonly', (s) => s.get(name));
const backupKeys = () => backupTx('readonly', (s) => s.getAllKeys());

const nameOf = (request) => {
  if (request.mode === 'navigate') return 'index.html';
  const path = new URL(request.url).pathname.split('/').pop();
  return FILES.includes(path) ? path : null;
};
const fromBackup = (rec) => new Response(rec.body, { headers: { 'Content-Type': rec.type } });

// Fetch every file from the network and store it in both copies, as one set.
async function storeAll() {
  const got = await Promise.all(FILES.map(async (f) => {
    const res = await fetch(new Request(f, { cache: 'reload' }));
    if (!res.ok) throw new Error(`${f}: ${res.status}`);
    return [f, res];
  }));
  const cache = await caches.open(VERSION);
  const recs = [];
  for (const [f, res] of got) {
    const body = await res.clone().arrayBuffer();
    recs.push([f, { body, type: res.headers.get('Content-Type') || 'application/octet-stream', version: VERSION }]);
    await cache.put(f, res);
  }
  await backupTx('readwrite', (s) => { s.clear(); recs.forEach(([f, rec]) => s.put(rec, f)); });
}

// Rebuild any copy that is missing or out of date. Quiet when offline.
async function repair() {
  try {
    const cache = await caches.open(VERSION);
    const cacheOk = (await Promise.all(FILES.map((f) => cache.match(f)))).every(Boolean);
    const keys = await backupKeys();
    const sample = keys.length ? await backupGet('app.js') : null;
    const backupOk = FILES.every((f) => keys.includes(f)) && sample && sample.version === VERSION;
    if (cacheOk && backupOk) return 'ok';
    if (!backupOk) { await storeAll(); return 'rebuilt'; }
    // Backup is fine but the normal copy is gone: refill it from the backup, no internet needed.
    for (const f of FILES) await cache.put(f, fromBackup(await backupGet(f)));
    return 'restored';
  } catch (e) { return 'offline'; }
}

self.addEventListener('install', (event) => {
  event.waitUntil(storeAll().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('rh-app-v2-') && k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.searchParams.has('connection-check')) return; // must reach the real network
  const name = nameOf(event.request);
  if (!name) return;
  event.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const hit = await cache.match(name);
    if (hit) return hit;
    try {
      const rec = await backupGet(name);
      if (rec) {
        event.waitUntil(repair());
        return fromBackup(rec);
      }
    } catch (e) { /* fall through to the network */ }
    return fetch(event.request);
  })());
});

// The app asks for a check each time it opens, and for a status report on the staff screen.
self.addEventListener('message', (event) => {
  const port = event.ports && event.ports[0];
  if (event.data === 'repair') event.waitUntil(repair().then((r) => port && port.postMessage(r)));
  if (event.data === 'status') {
    event.waitUntil((async () => {
      const cache = await caches.open(VERSION);
      const cacheOk = (await Promise.all(FILES.map((f) => cache.match(f)))).every(Boolean);
      let backupOk = false;
      try { const keys = await backupKeys(); backupOk = FILES.every((f) => keys.includes(f)); } catch (e) { /* none */ }
      if (port) port.postMessage({ cacheOk, backupOk });
    })());
  }
});
