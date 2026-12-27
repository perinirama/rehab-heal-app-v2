'use strict';
/* Rehab & Heal client records, test version 2.
   - Everything stays on this device. Nothing is sent anywhere.
   - Unfinished forms are saved after every change, encrypted with a key kept on this device.
   - Finished records are sealed with a public key; reading them needs the private key, which the staff PIN unlocks.
   - Client mode can add records but can't read any. */

const VERSION = '2.4';
const DB_NAME = 'rh-app-v2';
const LS = 'rhv2.';
const LOCK_AFTER = 3 * 60 * 1000;
const app = document.getElementById('app');
const enc = new TextEncoder();
const dec = new TextDecoder();

let db;
let privateKey = null;   // in memory only, while the staff area is unlocked
let clients = null;      // decrypted client list, in memory only, while unlocked
let draft = null;        // the form being filled in
let screen = '';
let lastTouch = Date.now();
let editing = null;      // form being edited: { formId, work, fieldId }

/* ---------- helpers ---------- */
function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k in node && k !== 'list' && k !== 'form') node[k] = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
  return node;
}
function show(name, nodes, keepScroll) {
  screen = name;
  const y = window.scrollY;
  app.replaceChildren(...nodes.flat().filter(Boolean));
  window.scrollTo(0, keepScroll ? y : 0);
}
const when = (t) => new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const day = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const uid = (p) => p + crypto.randomUUID().replace(/-/g, '').slice(0, 12);
const clone = (x) => JSON.parse(JSON.stringify(x));
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/* ---------- storage on this device ---------- */
function openDb() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('meta');
      d.createObjectStore('draft');
      d.createObjectStore('records', { keyPath: 'id' }).createIndex('clientId', 'clientId');
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
function write(stores, fn) {
  return new Promise((resolve, reject) => {
    let tx;
    try { tx = db.transaction(stores, 'readwrite', { durability: 'strict' }); } catch (e) { tx = db.transaction(stores, 'readwrite'); }
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error || new Error('Storage failed'));
    fn((s) => tx.objectStore(s));
  });
}
function read(store, method, ...args) {
  return new Promise((resolve, reject) => {
    const r = db.transaction(store).objectStore(store)[method](...args);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
function byClient(clientId) {
  return new Promise((resolve, reject) => {
    const r = db.transaction('records').objectStore('records').index('clientId').getAll(clientId);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
const getMeta = (k) => read('meta', 'get', k);

/* ---------- encryption ---------- */
const random = (n) => crypto.getRandomValues(new Uint8Array(n));
async function lockWith(key, bytes) { const iv = random(12); return { iv, data: await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes) }; }
const unlockWith = (key, box) => crypto.subtle.decrypt({ name: 'AES-GCM', iv: box.iv }, key, box.data);
async function pinKey(pin, salt) {
  const base = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600000 }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function setUp(pin) {
  const pair = await crypto.subtle.generateKey({ name: 'RSA-OAEP', modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['encrypt', 'decrypt']);
  const salt = random(16);
  const priv = await lockWith(await pinKey(pin, salt), await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  const pub = await crypto.subtle.exportKey('spki', pair.publicKey);
  const draftKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const forms = {};
  for (const [id, f] of Object.entries(window.DEFAULT_FORMS)) forms[id] = { published: clone(f), draft: null, history: [] };
  await write(['meta'], (s) => {
    s('meta').put({ salt, priv, pub, since: Date.now() }, 'setup');
    s('meta').put(draftKey, 'draftKey');
    s('meta').put(0, 'count');
    s('meta').put(forms, 'forms');
  });
}
async function unlock(pin) {
  const setup = await getMeta('setup');
  const bytes = await unlockWith(await pinKey(pin, setup.salt), setup.priv);
  privateKey = await crypto.subtle.importKey('pkcs8', bytes, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['decrypt']);
}
async function seal(payload) {
  const setup = await getMeta('setup');
  const pub = await crypto.subtle.importKey('spki', setup.pub, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt']);
  const raw = random(32);
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
  const box = await lockWith(key, enc.encode(JSON.stringify(payload)));
  return { ...box, wrapped: await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, pub, raw) };
}
async function openRecord(rec) {
  const raw = await crypto.subtle.decrypt({ name: 'RSA-OAEP' }, privateKey, rec.wrapped);
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
  return JSON.parse(dec.decode(await unlockWith(key, rec)));
}
// Stores sealed records. newOnes counts towards the "nothing missing" check.
async function store(list, newOnes, extra) {
  const count = (await getMeta('count')) + newOnes;
  await write(['records', 'meta', 'draft'], (s) => {
    list.forEach((r) => s('records').put(r));
    s('meta').put(count, 'count');
    if (extra) extra(s);
  });
}
async function loadClients() {
  const recs = (await read('records', 'getAll')).filter((r) => r.kind === 'client');
  const map = new Map();
  for (const r of recs) { try { const c = await openRecord(r); map.set(c.id, c); } catch (e) { /* counted by the check */ } }
  clients = map;
}

/* ---------- forms ---------- */
const getForms = () => getMeta('forms');
const putForms = (forms) => write(['meta'], (s) => s('meta').put(forms, 'forms'));
const allFields = (form) => form.screens.flatMap((s) => s.fields);
function test(c, a) {
  if (!c) return true;
  if (Array.isArray(c)) return c.every((x) => test(x, a));
  const v = a[c.field];
  const list = Array.isArray(v) ? v : [];
  switch (c.op) {
    case 'equals': return v === c.value;
    case 'includes': return list.includes(c.value);
    case 'notIncludesAny': return !c.value.some((x) => list.includes(x));
    case 'someExcept': return list.some((x) => x !== c.value);
    default: return true;
  }
}
const fieldShown = (f, a) => !f.hidden && test(f.show, a);
const screenShown = (s, a) => test(s.show, a) && s.fields.some((f) => fieldShown(f, a));
function describe(c, form) {
  if (!c) return '';
  const f = allFields(form).find((x) => x.id === c.field);
  const name = f ? `“${f.label}”` : 'an earlier answer';
  const opt = (id) => (f && f.options && (f.options.find((o) => o.id === id) || {}).text) || id;
  switch (c.op) {
    case 'equals': return `Shown when ${name} is “${opt(c.value)}”.`;
    case 'includes': return `Shown when ${name} includes “${opt(c.value)}”.`;
    case 'notIncludesAny': return `Hidden when ${name} includes ${c.value.map((x) => `“${opt(x)}”`).join(', ')}.`;
    case 'someExcept': return `Shown when ${name} has any answer except “${opt(c.value)}”.`;
    default: return '';
  }
}
function display(f, v) {
  if (f.type === 'checkbox') return v ? 'Yes' : 'No';
  if (f.type === 'choice') return (f.options.find((o) => o.id === v) || {}).text || '';
  if (f.type === 'multi') return (v || []).map((id) => (f.options.find((o) => o.id === id) || {}).text).filter(Boolean).join('\n');
  return v || '';
}
function alertsFor(form, a) {
  const out = [];
  for (const s of form.screens) {
    if (!test(s.show, a)) continue;
    for (const f of s.fields) {
      if (!fieldShown(f, a) || !f.options) continue;
      const picked = f.type === 'multi' ? (a[f.id] || []) : [a[f.id]];
      for (const o of f.options) if (o.alert && !o.hidden && picked.includes(o.id)) out.push(o.alertText || (f.type === 'multi' ? o.text : `${f.label}: ${o.text}`));
    }
  }
  return out;
}

/* ---------- unfinished form ---------- */
let saving = null, saveAgain = false, finishing = false;
function saveDraft() {
  if (!draft || draft.preview || finishing) return Promise.resolve();
  if (saving) { saveAgain = true; return saving; }
  setSaved('Saving…', '');
  saving = (async () => {
    try {
      do {
        saveAgain = false;
        const box = await lockWith(await getMeta('draftKey'), enc.encode(JSON.stringify(draft)));
        await write(['draft'], (s) => s('draft').put(box, 'answers'));
      } while (saveAgain);
      setSaved('Saved on this device', 'ok');
    } catch (e) { setSaved('Not saved. Tell Monika before you continue.', 'bad'); throw e; }
    finally { saving = null; }
  })();
  saving.catch(() => {});
  return saving;
}
function setSaved(text, tone) { const n = document.getElementById('saved'); if (n) { n.textContent = text; n.className = tone; } }
async function loadDraft() {
  const box = await read('draft', 'get', 'answers');
  return box ? JSON.parse(dec.decode(await unlockWith(await getMeta('draftKey'), box))) : null;
}

/* ---------- signature ---------- */
function drawStrokes(canvas, strokes) {
  const w = canvas.clientWidth || 600, ratio = window.devicePixelRatio || 1;
  canvas.width = w * ratio; canvas.height = (w / 3) * ratio;
  const g = canvas.getContext('2d');
  g.lineWidth = 2.5 * ratio; g.lineCap = g.lineJoin = 'round'; g.strokeStyle = g.fillStyle = '#000';
  for (const s of strokes || []) {
    if (s.length === 1) { g.beginPath(); g.arc(s[0][0] * canvas.width, s[0][1] * canvas.height, 2 * ratio, 0, 7); g.fill(); continue; }
    g.beginPath(); s.forEach(([x, y], i) => g[i ? 'lineTo' : 'moveTo'](x * canvas.width, y * canvas.height)); g.stroke();
  }
}
function signaturePad(get, onEnd) {
  const canvas = el('canvas', { class: 'sign', role: 'img', 'aria-label': 'Signature area' });
  canvas.strokes = get;
  let cur = null;
  const at = (e) => { const r = canvas.getBoundingClientRect(); return [+((e.clientX - r.left) / r.width).toFixed(4), +((e.clientY - r.top) / r.height).toFixed(4)]; };
  canvas.addEventListener('pointerdown', (e) => { if (cur) return; e.preventDefault(); canvas.setPointerCapture(e.pointerId); cur = { id: e.pointerId, pts: [at(e)] }; get().push(cur.pts); drawStrokes(canvas, get()); });
  canvas.addEventListener('pointermove', (e) => { if (!cur || e.pointerId !== cur.id) return; cur.pts.push(at(e)); drawStrokes(canvas, get()); });
  const end = (e) => { if (cur && e.pointerId === cur.id) { cur = null; onEnd(); } };
  canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
  return canvas;
}
const redrawSignatures = () => document.querySelectorAll('canvas.sign').forEach((c) => c.strokes && drawStrokes(c, c.strokes()));
window.addEventListener('resize', redrawSignatures);

async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url; await img.decode();
    const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = el('canvas', { width: Math.round(img.naturalWidth * k), height: Math.round(img.naturalHeight * k) });
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85);
  } finally { URL.revokeObjectURL(url); }
}

/* ---------- setup and locking ---------- */
function pinInput(label, id) {
  return el('label', { class: 'field' }, el('span', { class: 'label' }, label),
    el('input', { type: 'password', inputMode: 'numeric', autocomplete: 'off', maxLength: 6, class: 'pin', id }));
}
const installed = () => matchMedia('(display-mode: standalone)').matches || !!navigator.standalone;

function setupScreen() {
  const err = el('p', { class: 'error', role: 'alert' });
  const button = el('button', { class: 'primary', type: 'submit' }, 'Start');
  show('setup', [
    el('h1', {}, 'Set up'),
    el('p', {}, 'This test version keeps everything on this device. Use invented clients only.'),
    installed() ? null : el('p', { class: 'warn' }, 'On the iPad, add this page to the Home Screen first, then open it from there. Safari and the Home Screen app keep separate records.'),
    el('form', { onsubmit: async (e) => {
      e.preventDefault();
      const a = document.getElementById('pin1').value, b = document.getElementById('pin2').value;
      if (!/^\d{6}$/.test(a)) { err.textContent = 'Use exactly 6 digits.'; return; }
      if (a !== b) { err.textContent = 'The two PINs are different.'; return; }
      button.disabled = true; err.textContent = ''; button.textContent = 'Setting up…';
      try {
        if (navigator.storage && navigator.storage.persist) await navigator.storage.persist();
        await setUp(a); await unlock(a); await loadClients(); await home();
      } catch (x) { err.textContent = 'Setup failed. Close the app and try again.'; button.disabled = false; button.textContent = 'Start'; }
    } }, pinInput('Choose a 6-digit staff PIN', 'pin1'), pinInput('Enter it again', 'pin2'), err, button),
    el('p', { class: 'muted' }, 'Write the PIN down. It can’t be recovered. Don’t use the iPad’s own passcode.')]);
}

function lockScreen(heading, text, back, after) {
  privateKey = null; clients = null;
  const err = el('p', { class: 'error', role: 'alert' });
  const button = el('button', { class: 'primary', type: 'submit' }, 'Unlock');
  show('lock', [
    el('h1', {}, heading), el('p', {}, text),
    el('form', { onsubmit: async (e) => {
      e.preventDefault();
      const input = document.getElementById('pin');
      const wait = Number(localStorage.getItem(LS + 'waitUntil') || 0) - Date.now();
      if (wait > 0) { err.textContent = `Too many tries. Wait ${Math.ceil(wait / 1000)} seconds.`; return; }
      button.disabled = true; button.textContent = 'Unlocking…'; err.textContent = '';
      try { await unlock(input.value); } catch (x) {
        const tries = Number(localStorage.getItem(LS + 'tries') || 0) + 1;
        localStorage.setItem(LS + 'tries', tries);
        if (tries >= 5) localStorage.setItem(LS + 'waitUntil', Date.now() + 30000 * (tries - 4));
        err.textContent = 'That PIN isn’t right.'; input.value = ''; button.disabled = false; button.textContent = 'Unlock'; input.focus(); return;
      }
      localStorage.removeItem(LS + 'tries'); localStorage.removeItem(LS + 'waitUntil');
      lastTouch = Date.now();
      await loadClients();
      const returnTo = await getMeta('returnTo');
      await write(['meta'], (s) => { s('meta').put('staff', 'mode'); s('meta').delete('returnTo'); });
      if (after) return after();
      if (returnTo && clients.has(returnTo)) return clientPage(returnTo);
      return home();
    } }, pinInput('Staff PIN', 'pin'), err,
      el('div', { class: 'row' }, button, back ? el('button', { type: 'button', class: 'plain', onclick: back }, 'Back to the form') : null))]);
  setTimeout(() => { const p = document.getElementById('pin'); if (p) p.focus(); }, 50);
}
const lockNow = () => lockScreen('Locked', 'Enter the staff PIN to continue.');

/* ---------- staff home ---------- */
// Ask the offline helper something and wait up to 3 seconds for its answer.
function swAsk(msg, fallback) {
  const sw = navigator.serviceWorker && navigator.serviceWorker.controller;
  if (!sw) return Promise.resolve(fallback);
  return new Promise((resolve) => {
    const ch = new MessageChannel();
    const t = setTimeout(() => resolve(fallback), 3000);
    ch.port1.onmessage = (e) => { clearTimeout(t); resolve(e.data); };
    sw.postMessage(msg, [ch.port2]);
  });
}
async function health() {
  const persisted = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : false;
  const st = await swAsk('status', { cacheOk: false, backupOk: false });
  return { persisted, cacheOk: st.cacheOk, backupOk: st.backupOk, installed: installed() };
}
async function home() {
  if (!privateKey) return lockNow();
  const [records, count, h, unfinished] = await Promise.all([read('records', 'getAll'), getMeta('count'), health(), loadDraft()]);
  const waiting = records.filter((r) => !r.synced).length;
  const lost = count - records.length;
  const results = el('ul', { class: 'list', id: 'results' });
  const msg = el('p', { class: 'muted', role: 'status', id: 'msg' });
  const search = el('input', { type: 'search', id: 'search', placeholder: 'Name, email or phone', autocomplete: 'off', 'aria-label': 'Find a client', oninput: () => fill() });
  const fill = () => {
    const q = norm(search.value.trim());
    let list = [...clients.values()];
    if (q) list = list.filter((c) => norm(`${c.name} ${c.email} ${c.phone}`).includes(q) || (q.replace(/\D/g, '').length > 3 && String(c.phone || '').replace(/\D/g, '').includes(q.replace(/\D/g, ''))));
    list.sort((a, b) => q ? a.name.localeCompare(b.name) : b.updated - a.updated);
    results.replaceChildren(...list.slice(0, 25).map((c) => el('li', {},
      el('div', {}, c.name, el('small', {}, [c.phone, c.email].filter(Boolean).join(' · '))),
      el('button', { class: 'small', onclick: () => clientPage(c.id) }, 'Open'))));
    if (!list.length) results.replaceChildren(el('li', {}, el('span', { class: 'muted' }, q ? 'No client matches that.' : 'No clients yet.')));
  };
  fill();
  const yes = (ok, good, bad) => el('dd', { class: ok ? 'ok' : 'warn' }, ok ? good : bad);
  show('home', [
    el('div', { class: 'row between' }, el('h1', {}, 'Clients'), el('button', { onclick: lockNow }, 'Lock')),
    el('p', { class: 'status ' + (lost ? 'bad' : waiting ? 'warn' : 'ok'), id: 'status' },
      lost > 0 ? `${plural(lost, 'record is', 'records are')} missing` : waiting ? `${plural(waiting, 'record', 'records')} waiting to sync` : records.length ? 'Everything synced' : 'No records yet'),
    unfinished ? el('p', { class: 'warn' }, 'A form was left unfinished. ', el('button', { class: 'plain', onclick: () => resumeForm(unfinished) }, 'Continue it'), el('button', { class: 'plain', onclick: async () => { await write(['draft'], (x) => x('draft').clear()); home(); } }, 'Discard it')) : null,
    el('div', { class: 'row' },
      el('button', { class: 'primary', onclick: () => startConsultation(null) }, 'New client'),
      el('button', { onclick: editorHome }, 'Edit forms')),
    el('h2', {}, 'Find a client'), search, results,
    el('h2', {}, 'Checks'),
    el('div', { class: 'row' },
      el('button', { disabled: !records.length, onclick: () => checkAll(msg) }, 'Check every record'),
      el('button', { disabled: !waiting, onclick: () => practiceSync(msg) }, 'Practise sync')),
    msg,
    el('p', { class: 'muted small' }, 'Practise sync only checks the connection and marks records as synced. It sends nothing.'),
    el('dl', {},
      el('dt', {}, 'Records'), el('dd', {}, `${count} saved, ${records.length} found on this device`),
      el('dt', {}, 'Opened from the Home Screen'), yes(h.installed, 'Yes', 'No. Use the Home Screen version'),
      el('dt', {}, 'App stored for offline use'), yes(h.cacheOk, 'Yes', h.backupOk ? 'Cleared by the iPad. It will reopen from the backup' : 'Not yet. Stay online, then close and reopen'),
      el('dt', {}, 'Backup copy of the app'), yes(h.backupOk, 'Yes', 'Not yet. Stay online, then close and reopen'),
      el('dt', {}, 'Protected storage'), yes(h.persisted, 'Granted', 'Not granted'),
      el('dt', {}, 'Version'), el('dd', {}, VERSION)),
    el('h2', {}, 'Start again'), resetControl()]);
}
function resetControl() {
  const box = el('div', { class: 'row' });
  const first = () => box.replaceChildren(el('button', { class: 'danger', onclick: () => box.replaceChildren(
    el('button', { class: 'danger', onclick: async () => {
      await write(['meta', 'draft', 'records'], (s) => { s('meta').clear(); s('draft').clear(); s('records').clear(); });
      Object.keys(localStorage).filter((k) => k.startsWith(LS)).forEach((k) => localStorage.removeItem(k));
      privateKey = null; clients = null; draft = null; setupScreen();
    } }, 'Yes, delete all test data'), el('button', { onclick: first }, 'Cancel')) }, 'Delete all test data'));
  first();
  return box;
}
async function checkAll(msg) {
  msg.className = 'muted'; msg.textContent = 'Checking…';
  const records = await read('records', 'getAll');
  let good = 0;
  for (const r of records) { try { const p = await openRecord(r); if (p.id === r.id || p.id === r.id.replace('client:', '')) good++; } catch (e) { /* unreadable */ } }
  const bad = records.length - good;
  msg.textContent = bad ? `${plural(bad, 'record', 'records')} can’t be read.` : `${plural(good, 'record', 'records')} opened and read correctly.`;
  msg.className = bad ? 'bad' : 'ok';
}
async function practiceSync(msg) {
  msg.className = 'muted'; msg.textContent = 'Checking the connection…';
  try {
    const stop = new AbortController(); const t = setTimeout(() => stop.abort(), 8000);
    const r = await fetch('manifest.webmanifest?connection-check=' + Date.now(), { cache: 'no-store', signal: stop.signal });
    clearTimeout(t); if (!r.ok) throw new Error('No reply');
  } catch (e) { msg.className = 'warn'; msg.textContent = 'No internet. Everything is still saved on this device.'; return; }
  const records = await read('records', 'getAll');
  await write(['records'], (s) => records.forEach((x) => s('records').put({ ...x, synced: true })));
  await home();
}

/* ---------- client page ---------- */
const kindName = { consultation: 'Consultation', visit: 'Visit', photo: 'Photo', note: 'Note' };
async function clientPage(id) {
  if (!privateKey) return lockNow();
  const c = clients.get(id);
  const recs = (await byClient(id)).filter((r) => r.kind !== 'client').sort((a, b) => b.at - a.at);
  const opened = new Map();
  for (const r of recs) { try { opened.set(r.id, await openRecord(r)); } catch (e) { /* shown as unreadable */ } }
  const latest = (k) => recs.find((r) => r.kind === k && opened.has(r.id));
  const lc = latest('consultation'), lv = latest('visit');
  const alerts = [];
  if (lc) opened.get(lc.id).alerts.forEach((a) => alerts.push(`${a} (consultation, ${day(lc.at)})`));
  if (lv && (!lc || lv.at > lc.at)) opened.get(lv.id).alerts.forEach((a) => alerts.push(`${a} (visit, ${day(lv.at)})`));
  const photoOk = lc && opened.get(lc.id).photoConsent;
  const status = el('p', { class: 'muted', role: 'status' });
  show('client', [
    el('div', { class: 'row between' }, el('button', { class: 'plain', onclick: home }, 'All clients'), el('button', { onclick: lockNow }, 'Lock')),
    el('h1', {}, c.name),
    el('p', { class: 'muted' }, [c.phone, c.email].filter(Boolean).join(' · ')),
    alerts.length ? el('div', { class: 'alerts', role: 'alert' }, el('h2', {}, 'Check before treating'), el('ul', {}, alerts.map((a) => el('li', {}, a)))) : null,
    !lc ? el('p', { class: 'warn' }, 'No consultation on record. Ask the client to complete one first.') : null,
    el('div', { class: 'row' },
      el('button', { class: 'primary', disabled: !lc, onclick: () => startVisit(id) }, 'New visit'),
      el('button', { onclick: () => startConsultation(id) }, 'New consultation'),
      photoOk ? el('label', { class: 'file' }, 'Add photo', el('input', { type: 'file', accept: 'image/*', capture: 'environment', onchange: async (e) => {
        const f = e.target.files[0]; if (!f) return; status.textContent = 'Saving photo…';
        try { await addPhoto(id, await shrink(f)); await clientPage(id); } catch (x) { status.className = 'bad'; status.textContent = 'The photo couldn’t be saved. Try again.'; }
      } })) : null,
      el('button', { onclick: () => noteScreen(id) }, 'Add note')),
    !photoOk && lc ? el('p', { class: 'muted small' }, 'Photos are off: the latest consultation has no photo consent.') : null,
    status,
    el('h2', {}, 'History'),
    recs.length ? el('ul', { class: 'list' }, recs.map((r) => {
      const p = opened.get(r.id);
      const extra = p && r.kind === 'visit' ? p.staffItems.map((x) => x.a).join(', ') : p && r.kind === 'note' ? p.text.slice(0, 60) : '';
      return el('li', {}, el('div', {}, `${kindName[r.kind]}${p && p.alerts && p.alerts.length ? ' · check' : ''}`, el('small', {}, [when(r.at), extra, r.synced ? 'synced' : 'waiting to sync'].filter(Boolean).join(' · '))),
        p ? el('button', { class: 'small', onclick: () => recordView(id, r, p) }, 'Open') : el('span', { class: 'bad' }, 'Can’t be read'));
    })) : el('p', { class: 'muted' }, 'Nothing yet.')]);
}
async function addPhoto(clientId, data) {
  const id = uid('p_'); const at = Date.now();
  await store([{ id, kind: 'photo', clientId, at, synced: false, ...(await seal({ id, data, at })) }], 1);
}
function noteScreen(clientId) {
  const ta = el('textarea', { id: 'note', 'aria-label': 'Note' });
  const err = el('p', { class: 'error', role: 'alert' });
  show('note', [
    el('button', { class: 'plain', onclick: () => clientPage(clientId) }, 'Back'),
    el('h1', {}, 'Add a note'),
    el('p', { class: 'muted' }, `For ${clients.get(clientId).name}. Clients can ask to see notes, so keep them factual.`),
    ta, err,
    el('div', { class: 'row' }, el('button', { class: 'primary', onclick: async () => {
      if (!ta.value.trim()) { err.textContent = 'Write the note first.'; return; }
      const id = uid('n_'); const at = Date.now();
      await store([{ id, kind: 'note', clientId, at, synced: false, ...(await seal({ id, text: ta.value.trim(), at })) }], 1);
      clientPage(clientId);
    } }, 'Save note'))]);
}
function recordView(clientId, r, p) {
  const back = el('button', { class: 'plain', onclick: () => clientPage(clientId) }, 'Back');
  if (r.kind === 'photo') return show('view', [back, el('h1', {}, 'Photo'), el('p', { class: 'muted' }, when(p.at)), el('img', { class: 'photo', src: p.data, alt: `Photo of ${clients.get(clientId).name}, ${day(p.at)}` })]);
  if (r.kind === 'note') return show('view', [back, el('h1', {}, 'Note'), el('p', { class: 'muted' }, when(p.at)), el('p', { class: 'card' }, p.text)]);
  const canvas = el('canvas', { class: 'sign', role: 'img', 'aria-label': 'Client signature' });
  canvas.strokes = () => p.signature;
  show('view', [back,
    el('h1', {}, `${kindName[r.kind]}: ${clients.get(clientId).name}`),
    el('p', { class: 'muted' }, `Signed ${when(p.at)} · ${p.formTitle}, version ${p.version}`),
    p.alerts.length ? el('div', { class: 'alerts' }, el('h2', {}, 'Check before treating'), el('ul', {}, p.alerts.map((a) => el('li', {}, a)))) : null,
    p.staffItems.length ? el('dl', {}, p.staffItems.flatMap((x) => [el('dt', {}, x.q), el('dd', {}, x.a)])) : null,
    el('dl', {}, p.items.flatMap((x) => [el('dt', {}, x.q), el('dd', {}, x.a || '—')])),
    el('h2', {}, 'Signature'), canvas]);
  drawStrokes(canvas, p.signature);
}

/* ---------- starting forms ---------- */
async function startConsultation(clientId) {
  const forms = await getForms();
  const answers = {};
  if (clientId) { const c = clients.get(clientId); answers.name = c.name; answers.phone = c.phone; answers.email = c.email; }
  draft = { id: uid('c_'), kind: 'consultation', clientId: clientId || uid('cl_'), isNew: !clientId, form: clone(forms.consultation.published), answers, signatures: {}, page: 0 };
  await handOver();
}
async function startVisit(clientId) {
  const forms = await getForms();
  draft = { id: uid('v_'), kind: 'visit', clientId, clientName: clients.get(clientId).name, form: clone(forms.visit.published), answers: {}, signatures: {}, page: 0 };
  for (const f of allFields(draft.form)) if (f.default) draft.answers[f.id] = f.default;
  if (draft.form.screens.some((s) => s.staff && s.fields.some((f) => !f.hidden))) return staffPart();
  await handOver();
}
function staffPart() {
  const s = draft.form.screens.filter((x) => x.staff);
  const err = el('p', { class: 'error', role: 'alert' });
  show('staffpart', [
    el('button', { class: 'plain', onclick: () => { const id = draft.clientId; draft = null; clientPage(id); } }, 'Cancel'),
    el('h1', {}, `New visit: ${draft.clientName}`),
    s.flatMap((sc) => sc.fields.filter((f) => fieldShown(f, draft.answers)).map((f) => renderField(f, () => {}))),
    err,
    el('button', { class: 'primary', onclick: async () => {
      const bad = s.flatMap((sc) => validate(sc));
      if (bad.length) { err.textContent = 'Fill in the highlighted answers.'; return; }
      await handOver();
    } }, 'Hand the iPad to the client')]);
}
async function handOver() {
  privateKey = null; clients = null; // the client must not be able to reach other records
  const box = await lockWith(await getMeta('draftKey'), enc.encode(JSON.stringify(draft)));
  await write(['draft', 'meta'], (s) => { s('draft').put(box, 'answers'); s('meta').put('client', 'mode'); });
  formPage();
}
async function resumeForm(d) {
  draft = d;
  if (!draft.preview) await write(['meta'], (s) => s('meta').put('client', 'mode'));
  privateKey = null; clients = null;
  formPage();
}

/* ---------- the form, page by page ---------- */
const clientScreens = () => draft.form.screens.filter((s) => !s.staff && screenShown(s, draft.answers));
function renderField(f, onChange) {
  const a = draft.answers;
  const set = (v, redraw) => { a[f.id] = v; saveDraft(); if (redraw) onChange(); };
  const help = f.help ? el('span', { class: 'help' }, f.help) : null;
  const errBox = el('span', { class: 'error', id: 'err-' + f.id });
  const wrap = (...kids) => el('div', { class: 'field', id: 'f-' + f.id }, ...kids, errBox);
  switch (f.type) {
    case 'info': return el('div', { class: 'info' }, f.label ? el('span', { class: 'label' }, f.label) : null, el('p', {}, f.text || ''));
    case 'text': case 'email': case 'tel': case 'textarea': {
      const input = el(f.type === 'textarea' ? 'textarea' : 'input', { id: 'in-' + f.id, value: a[f.id] || '', autocomplete: 'off',
        ...(f.type !== 'textarea' ? { type: f.type === 'text' ? 'text' : f.type } : {}),
        ...(f.type === 'tel' ? { inputMode: 'tel' } : f.type === 'email' ? { inputMode: 'email', autocapitalize: 'off' } : {}),
        oninput: (e) => set(e.target.value) });
      return wrap(el('label', { class: 'label', for: 'in-' + f.id }, f.label, f.required ? '' : ' (optional)'), help, input);
    }
    case 'checkbox':
      return wrap(el('label', { class: 'choice' },
        el('input', { type: 'checkbox', checked: !!a[f.id], onchange: (e) => set(e.target.checked, true) }), f.label), help);
    case 'choice': case 'multi': {
      const opts = f.options.filter((o) => !o.hidden);
      const multi = f.type === 'multi';
      return el('fieldset', { class: 'field', id: 'f-' + f.id }, el('legend', {}, f.label), help,
        el('div', { class: opts.length > 6 ? 'choices' : '' }, opts.map((o) => el('label', { class: 'choice' },
          el('input', { type: multi ? 'checkbox' : 'radio', name: f.id, value: o.id,
            checked: multi ? (a[f.id] || []).includes(o.id) : a[f.id] === o.id,
            onchange: (e) => {
              if (!multi) return set(o.id, true);
              let v = (a[f.id] || []).filter((x) => x !== o.id);
              if (e.target.checked) v = o.exclusive ? [o.id] : v.filter((x) => !(f.options.find((y) => y.id === x) || {}).exclusive).concat(o.id);
              set(v, true);
            } }), o.text))), errBox);
    }
    case 'signature': {
      draft.signatures[f.id] = draft.signatures[f.id] || [];
      const pad = signaturePad(() => draft.signatures[f.id], () => saveDraft());
      return el('fieldset', { class: 'field', id: 'f-' + f.id }, el('legend', {}, f.label), help, pad,
        el('button', { type: 'button', class: 'plain', onclick: () => { draft.signatures[f.id] = []; pad.strokes = () => draft.signatures[f.id]; drawStrokes(pad, []); saveDraft(); } }, 'Clear signature'), errBox);
    }
  }
  return null;
}
function validate(sc) {
  const a = draft.answers, bad = [];
  for (const f of sc.fields) {
    if (!fieldShown(f, a) || f.type === 'info') continue;
    const v = a[f.id]; let msg = '';
    if (f.required) {
      if (f.type === 'checkbox' && !v) msg = 'Tick this to continue.';
      else if (f.type === 'multi' && !(v || []).length) msg = 'Choose at least one.';
      else if (f.type === 'choice' && !v) msg = 'Choose an answer.';
      else if (f.type === 'signature' && !(draft.signatures[f.id] || []).length) msg = 'Add a signature.';
      else if (['text', 'email', 'tel', 'textarea'].includes(f.type) && !String(v || '').trim()) msg = 'Fill this in.';
    }
    if (!msg && v && f.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v).trim())) msg = 'Check the email address.';
    if (!msg && v && f.type === 'tel' && String(v).replace(/\D/g, '').length < 7) msg = 'Check the phone number.';
    const box = document.getElementById('err-' + f.id);
    if (box) box.textContent = msg;
    if (msg) bad.push(f.id);
  }
  if (bad.length) { const n = document.getElementById('f-' + bad[0]); if (n) { n.scrollIntoView({ block: 'center' }); const i = n.querySelector('input,textarea,canvas'); if (i && i.focus) i.focus({ preventScroll: true }); } }
  return bad;
}
function formPage(keepScroll) {
  const screens = clientScreens();
  if (draft.page >= screens.length) draft.page = screens.length - 1;
  const sc = screens[draft.page];
  const last = draft.page === screens.length - 1;
  const err = el('p', { class: 'error', role: 'alert' });
  const next = el('button', { class: 'primary', type: 'button', onclick: async () => {
    err.textContent = '';
    if (validate(sc).length) { err.textContent = 'Some answers need your attention.'; return; }
    if (!last) { draft.page++; await saveDraft(); return formPage(); }
    if (draft.preview) { err.className = 'ok'; err.textContent = 'Preview complete. Nothing was saved.'; return; }
    next.disabled = true; next.textContent = 'Saving…';
    try { await finishForm(); } catch (x) { next.disabled = false; next.textContent = 'Sign and finish'; err.textContent = 'The form wasn’t finished, but your answers are still here. Try again.'; }
  } }, last ? (draft.preview ? 'Finish preview' : 'Sign and finish') : 'Next');
  show('form', [
    draft.preview ? el('div', { class: 'preview-bar' }, el('span', {}, `Preview of ${draft.form.title}. Nothing is saved.`), el('button', { class: 'small', onclick: () => { draft = null; editForm(editing.formId); } }, 'Close preview')) : null,
    draft.preview ? null : el('div', { class: 'saved' }, el('span', { id: 'saved', role: 'status', class: 'ok' }, 'Saved on this device'),
      el('button', { type: 'button', class: 'plain', onclick: async () => { await saveDraft(); lockScreen('Staff only', 'The form is saved. Enter the staff PIN to leave it.', () => formPage()); } }, 'Staff')),
    el('p', { class: 'progress' }, `${draft.form.title} · step ${draft.page + 1} of ${screens.length}`),
    el('h1', {}, sc.title),
    sc.fields.filter((f) => fieldShown(f, draft.answers)).map((f) => renderField(f, () => formPage(true))),
    err,
    el('div', { class: 'row' }, draft.page > 0 ? el('button', { type: 'button', onclick: async () => { draft.page--; await saveDraft(); formPage(); } }, 'Back') : null, next)], keepScroll);
  redrawSignatures();
}
async function finishForm() {
  await saveDraft();
  finishing = true;
  app.inert = true;
  try {
    const a = draft.answers, form = draft.form, at = Date.now();
    const items = [], staffItems = [];
    for (const s of form.screens) {
      if (!test(s.show, a)) continue;
      for (const f of s.fields) {
        if (!fieldShown(f, a) || f.type === 'info' || f.type === 'signature') continue;
        (s.staff ? staffItems : items).push({ q: f.label, a: display(f, a[f.id]) });
      }
    }
    const role = (r) => { const f = allFields(form).find((x) => x.role === r && fieldShown(x, a)); return f ? a[f.id] : undefined; };
    const sigField = allFields(form).find((f) => f.type === 'signature');
    const payload = { id: draft.id, kind: draft.kind, clientId: draft.clientId, at, formTitle: form.title, version: form.version,
      items, staffItems, answers: a, signature: sigField ? draft.signatures[sigField.id] : [], alerts: alertsFor(form, a), photoConsent: !!role('photoConsent') };
    const recs = [{ id: draft.id, kind: draft.kind, clientId: draft.clientId, at, synced: false, ...(await seal(payload)) }];
    let newOnes = 1;
    if (draft.kind === 'consultation') {
      const client = { id: draft.clientId, name: String(role('name') || '').trim(), phone: String(role('phone') || '').trim(), email: String(role('email') || '').trim(), updated: at };
      recs.push({ id: 'client:' + draft.clientId, kind: 'client', clientId: draft.clientId, at, synced: false, ...(await seal(client)) });
      if (draft.isNew) newOnes++;
    }
    const clientId = draft.clientId;
    await store(recs, newOnes, (s) => { s('draft').clear(); s('meta').put('return', 'mode'); s('meta').put(clientId, 'returnTo'); });
    draft = null;
  } finally { finishing = false; app.inert = false; }
  returnScreen();
}
const returnScreen = () => lockScreen('Thank you. Your form is saved.', 'Please return the iPad to Monika.');

/* ---------- form editor ---------- */
async function editorHome() {
  if (!privateKey) return lockNow();
  const forms = await getForms();
  show('editor', [
    el('div', { class: 'row between' }, el('button', { class: 'plain', onclick: home }, 'All clients'), el('button', { onclick: lockNow }, 'Lock')),
    el('h1', {}, 'Edit forms'),
    el('p', { class: 'muted' }, 'Changes are saved as a draft. Clients see them only after you publish. Signed forms keep the wording the client saw.'),
    Object.values(forms).map((f) => el('div', { class: 'card' },
      el('div', { class: 'row between' },
        el('div', {}, el('strong', {}, f.published.title), el('div', { class: 'muted small' }, `Version ${f.published.version} in use${f.draft ? ' · unpublished changes' : ''}`)),
        el('div', { class: 'row' }, el('button', { class: 'primary', onclick: () => editForm(f.published.id) }, f.draft ? 'Continue editing' : 'Edit'),
          f.history.length ? el('button', { onclick: () => historyScreen(f.published.id) }, 'Earlier versions') : null))))]);
}
async function saveWork() {
  const forms = await getForms();
  forms[editing.formId].draft = editing.work;
  await putForms(forms);
}
async function editForm(formId) {
  if (!privateKey) return lockNow();
  const forms = await getForms();
  const f = forms[formId];
  if (!editing || editing.formId !== formId) editing = { formId, work: clone(f.draft || f.published) };
  const work = editing.work;
  const changed = JSON.stringify(work) !== JSON.stringify(f.published);
  const move = (arr, i, d) => { const j = i + d; if (j < 0 || j >= arr.length) return; [arr[i], arr[j]] = [arr[j], arr[i]]; };
  const msg = el('p', { role: 'status' });
  show('editform', [
    el('div', { class: 'row between' }, el('button', { class: 'plain', onclick: () => { editing = null; editorHome(); } }, 'All forms'), el('button', { onclick: lockNow }, 'Lock')),
    el('h1', {}, `Edit: ${work.title}`),
    el('p', { class: 'muted' }, `Version ${f.published.version} is in use. ${changed ? 'You have unpublished changes.' : 'No changes yet.'}`),
    el('div', { class: 'row' },
      el('button', { onclick: () => { draft = { preview: true, form: clone(work), answers: {}, signatures: {}, page: 0 }; for (const x of allFields(draft.form)) if (x.default) draft.answers[x.id] = x.default; formPage(); } }, 'Preview'),
      el('button', { class: 'primary', disabled: !changed, onclick: () => publishScreen() }, 'Publish'),
      changed ? el('button', { class: 'danger', onclick: async () => { editing.work = clone(f.published); const fs = await getForms(); fs[formId].draft = null; await putForms(fs); editForm(formId); } }, 'Discard changes') : null),
    msg,
    work.screens.map((s, si) => el('div', { class: 'card' },
      el('label', { class: 'field' }, el('span', { class: 'label' }, s.staff ? 'Section (filled in by staff)' : `Section ${si + 1}`),
        el('input', { type: 'text', value: s.title, onchange: async (e) => { s.title = e.target.value.trim() || s.title; await saveWork(); } })),
      s.show ? el('p', { class: 'muted small' }, describe(s.show, work)) : null,
      s.fields.map((q, qi) => el('div', { class: 'qrow' + (q.hidden ? ' hidden' : '') },
        el('div', { class: 'q' }, el('div', {}, q.label || (q.type === 'info' ? (q.text || '').slice(0, 70) + '…' : '')),
          el('div', {}, el('span', { class: 'badge' }, typeName[q.type]), q.required ? el('span', { class: 'badge' }, 'Required') : null,
            q.hidden ? el('span', { class: 'badge' }, 'Hidden') : null, q.locked ? el('span', { class: 'badge' }, 'Can’t be removed') : null,
            q.show ? el('span', { class: 'badge' }, 'Conditional') : null,
            (q.options || []).some((o) => o.alert && !o.hidden) ? el('span', { class: 'badge alert' }, 'Alerts') : null)),
        el('button', { class: 'small', 'aria-label': 'Move up', disabled: qi === 0, onclick: async () => { move(s.fields, qi, -1); await saveWork(); editForm(formId); } }, '↑'),
        el('button', { class: 'small', 'aria-label': 'Move down', disabled: qi === s.fields.length - 1, onclick: async () => { move(s.fields, qi, 1); await saveWork(); editForm(formId); } }, '↓'),
        el('button', { class: 'small', onclick: () => editField(si, qi) }, 'Edit'))),
      addControl(s))),
  ], true);
}
const typeName = { info: 'Information', text: 'Short answer', email: 'Email', tel: 'Phone', textarea: 'Long answer', checkbox: 'Tick box', choice: 'One choice', multi: 'Several choices', signature: 'Signature' };
function addControl(s) {
  const box = el('div', { class: 'row addrow' });
  const closed = () => box.replaceChildren(el('button', { class: 'small', onclick: open }, '+ Add a question'));
  const open = () => box.replaceChildren(el('span', { class: 'muted small' }, 'Type:'),
    ...['choice', 'multi', 'checkbox', 'text', 'textarea', 'info'].map((t) => el('button', { class: 'small', onclick: async () => {
      const q = { id: uid('q_'), type: t, label: t === 'info' ? 'New information' : 'New question', required: false };
      if (t === 'info') q.text = '';
      if (t === 'choice' || t === 'multi') q.options = [{ id: uid('o_'), text: 'Yes' }, { id: uid('o_'), text: 'No' }];
      s.fields.push(q); await saveWork();
      const si = editing.work.screens.indexOf(s); editField(si, s.fields.length - 1);
    } }, typeName[t])), el('button', { class: 'small plain', onclick: closed }, 'Cancel'));
  closed();
  return box;
}
function editField(si, qi) {
  const work = editing.work, s = work.screens[si], q = s.fields[qi];
  const save = async () => { await saveWork(); };
  const inp = (label, prop, multi, helpText) => el('label', { class: 'field' }, el('span', { class: 'label' }, label),
    helpText ? el('span', { class: 'help' }, helpText) : null,
    el(multi ? 'textarea' : 'input', { type: 'text', value: q[prop] || '', oninput: (e) => { q[prop] = e.target.value; }, onchange: save }));
  const optBox = el('div');
  const drawOpts = () => optBox.replaceChildren(...[
    el('span', { class: 'label' }, 'Answers'),
    el('p', { class: 'help' }, 'Tick “Alert” for answers Monika must check before treating. Hidden answers stay readable in old records.'),
    q.options.map((o, oi) => el('div', { class: 'optrow' + (o.hidden ? ' hidden' : '') },
      el('input', { type: 'text', value: o.text, 'aria-label': `Answer ${oi + 1}`, oninput: (e) => { o.text = e.target.value; }, onchange: save }),
      el('label', {}, el('input', { type: 'checkbox', checked: !!o.alert, onchange: async (e) => { o.alert = e.target.checked; await save(); } }), 'Alert'),
      el('label', {}, el('input', { type: 'checkbox', checked: !!o.hidden, onchange: async (e) => { o.hidden = e.target.checked; await save(); drawOpts(); } }), 'Hide'),
      el('button', { class: 'small', 'aria-label': 'Move up', disabled: oi === 0, onclick: async () => { [q.options[oi - 1], q.options[oi]] = [q.options[oi], q.options[oi - 1]]; await save(); drawOpts(); } }, '↑'),
      el('button', { class: 'small', 'aria-label': 'Move down', disabled: oi === q.options.length - 1, onclick: async () => { [q.options[oi + 1], q.options[oi]] = [q.options[oi], q.options[oi + 1]]; await save(); drawOpts(); } }, '↓'))),
    el('button', { class: 'small', onclick: async () => { q.options.push({ id: uid('o_'), text: 'New answer' }); await save(); drawOpts(); } }, '+ Add an answer')].flat());
  if (q.options) drawOpts();
  show('editfield', [
    el('button', { class: 'plain', onclick: () => editForm(editing.formId) }, 'Back to the form'),
    el('h1', {}, typeName[q.type]),
    q.show ? el('p', { class: 'muted' }, describe(q.show, work) + ' This rule can’t be changed here.') : null,
    q.consent ? el('p', { class: 'warn' }, 'This is a consent. If you change its meaning, existing clients may need to agree again.') : null,
    inp(q.type === 'info' ? 'Heading (optional)' : 'Question', 'label'),
    q.type === 'info' ? inp('Text', 'text', true, 'Each new line shows on its own line.') : inp('Help text (optional)', 'help'),
    q.type !== 'info' ? el('label', { class: 'choice' }, el('input', { type: 'checkbox', checked: !!q.required, disabled: !!q.locked, onchange: async (e) => { q.required = e.target.checked; await save(); } }), 'Answer required') : null,
    el('label', { class: 'choice' }, el('input', { type: 'checkbox', checked: !!q.hidden, disabled: !!q.locked, onchange: async (e) => { q.hidden = e.target.checked; await save(); } }),
      q.locked ? 'This question can’t be hidden' : 'Hide from new forms (old answers stay readable)'),
    q.options ? optBox : null,
    el('div', { class: 'row' }, el('button', { class: 'primary', onclick: async () => { await save(); editForm(editing.formId); } }, 'Done'))]);
}
async function publishScreen() {
  const forms = await getForms();
  const f = forms[editing.formId], work = editing.work;
  const before = new Map(allFields(f.published).map((x) => [x.id, x]));
  const consentChanged = allFields(work).filter((x) => x.consent && before.has(x.id) && (before.get(x.id).label !== x.label || !!before.get(x.id).hidden !== !!x.hidden));
  const go = async () => {
    const fs = await getForms(); const g = fs[editing.formId];
    g.history.push({ at: Date.now(), form: g.published });
    g.published = { ...clone(editing.work), version: g.published.version + 1 };
    g.draft = null; await putForms(fs);
    editing = null; editorHome();
  };
  show('publish', [
    el('button', { class: 'plain', onclick: () => editForm(editing.formId) }, 'Back'),
    el('h1', {}, `Publish ${work.title}?`),
    el('p', {}, `New forms will use version ${f.published.version + 1}. Forms already in progress keep their version, and signed forms don’t change.`),
    consentChanged.length ? el('div', { class: 'alerts' }, el('h2', {}, 'Consent wording has changed'),
      el('ul', {}, consentChanged.map((x) => el('li', {}, x.label))),
      el('p', {}, 'Clients who agreed to the old wording may need to agree again. Check before publishing.')) : null,
    el('div', { class: 'row' }, el('button', { class: 'primary', onclick: go }, 'Publish'), el('button', { onclick: () => editForm(editing.formId) }, 'Cancel'))]);
}
async function historyScreen(formId) {
  const forms = await getForms(); const f = forms[formId];
  show('history', [
    el('button', { class: 'plain', onclick: editorHome }, 'All forms'),
    el('h1', {}, `${f.published.title}: earlier versions`),
    el('p', { class: 'muted' }, 'Restoring copies an earlier version into your draft. You still need to publish it.'),
    el('ul', { class: 'list' }, [...f.history].reverse().map((h) => el('li', {},
      el('div', {}, `Version ${h.form.version}`, el('small', {}, `Replaced ${when(h.at)}`)),
      el('button', { class: 'small', onclick: async () => {
        editing = { formId, work: { ...clone(h.form), version: f.published.version } };
        await saveWork(); editForm(formId);
      } }, 'Restore'))))]);
}

/* ---------- locking ---------- */
const staffScreens = ['home', 'client', 'view', 'note', 'editor', 'editform', 'editfield', 'publish', 'history', 'staffpart'];
const isStaff = () => staffScreens.includes(screen) || (screen === 'form' && draft && draft.preview);
for (const t of ['pointerdown', 'keydown']) addEventListener(t, () => { lastTouch = Date.now(); }, true);
setInterval(() => { if (isStaff() && Date.now() - lastTouch > LOCK_AFTER) { draft = draft && draft.preview ? null : draft; lockNow(); } }, 5000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'hidden') return;
  if (isStaff()) { if (draft && draft.preview) draft = null; lockNow(); }
  else if (screen === 'form' && draft) saveDraft();
});

/* ---------- start ---------- */
(async () => {
  try {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('sw.js').catch(() => {});
      navigator.serviceWorker.ready.then(() => swAsk('repair', null)).catch(() => {});
    }
    db = await openDb();
    if (!(await getMeta('setup'))) return setupScreen();
    const mode = await getMeta('mode');
    const d = await loadDraft();
    if (mode === 'client' && d) { draft = d; return formPage(); }
    if (mode === 'return') return returnScreen();
    lockNow();
  } catch (e) {
    show('error', [el('h1', {}, 'The app couldn’t open its storage'),
      el('p', {}, 'Close it fully and open it again. If this continues, take a screenshot. Don’t delete the app, as that removes its saved records.'),
      el('p', { class: 'muted' }, String((e && e.name) || e))]);
  }
})();
