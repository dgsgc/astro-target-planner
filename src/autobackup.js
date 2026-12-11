// Automatic backup to a file the person picks once (Chrome and Edge: the File
// System Access API; other browsers don't have it, so the option isn't shown).
// The file is the same as Back up to a file makes, so Restore from a file reads it.
// The file's handle is kept in IndexedDB. On a later visit the browser may want
// a click before the page can write to it again ("needs-click").

const DB_NAME = 'astro-target-planner-autobackup';
const STORE = 'handles';
const KEY = 'file';
const WAIT_MS = 2000;   // after the last change, so a burst of edits is one write

export const autoBackupSupported = () => typeof window.showSaveFilePicker === 'function' && window.isSecureContext;

let handle = null;
let status = 'off';     // off | ok | needs-click | error
let savedAt = null;
let problem = '';
let lastText = '';
let timer = null;
let getText = () => '';
let onChange = () => {};

function db(mode, fn) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      try {
        const tx = open.result.transaction(STORE, mode);
        const req = fn(tx.objectStore(STORE));
        tx.oncomplete = () => { open.result.close(); resolve(req?.result); };
        tx.onerror = tx.onabort = () => { open.result.close(); reject(tx.error); };
      } catch (err) {
        // e.g. a handle that can't be stored: fail rather than wait for ever
        open.result.close();
        reject(err);
      }
    };
  });
}

function tell() { onChange({ status, name: handle?.name ?? '', savedAt, problem }); }

async function allowed(ask) {
  const opts = { mode: 'readwrite' };
  if ((await handle.queryPermission?.(opts)) === 'granted') return true;
  return ask && (await handle.requestPermission?.(opts)) === 'granted';
}

async function writeNow() {
  clearTimeout(timer);
  timer = null;
  if (!handle || status !== 'ok') return;
  const text = getText();
  if (text === lastText) return;
  try {
    if (!(await allowed(false))) { status = 'needs-click'; tell(); return; }
    const out = await handle.createWritable();
    await out.write(text);
    await out.close();
    lastText = text;
    savedAt = Date.now();
    problem = '';
  } catch (err) {
    status = err?.name === 'NotAllowedError' || err?.name === 'SecurityError' ? 'needs-click' : 'error';
    problem = err?.message || String(err);
  }
  tell();
}

/** Starts watching: text() gives the backup's contents, changed(info) hears about every change of state. */
export async function setupAutoBackup({ text, changed }) {
  getText = text;
  onChange = changed;
  if (!autoBackupSupported()) return;
  try { handle = (await db('readonly', (s) => s.get(KEY))) || null; } catch { handle = null; }
  if (handle) {
    status = (await allowed(false).catch(() => false)) ? 'ok' : 'needs-click';
    if (status === 'ok') await writeNow();
  }
  tell();
  // Leaving the page: write anything still waiting.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && timer) writeNow(); });
}

/** Asks where to keep the backup, then writes it. Needs a click (the browser's rule). */
export async function chooseAutoBackup(suggestedName) {
  let picked;
  try {
    picked = await window.showSaveFilePicker({ suggestedName, types: [{ description: 'Planner backup', accept: { 'application/json': ['.json'] } }] });
  } catch { return; }   // cancelled
  handle = picked;
  status = 'ok';
  lastText = '';
  try { await db('readwrite', (s) => s.put(handle, KEY)); } catch { /* still works for this visit */ }
  await writeNow();
}

/** After a later visit: one click to let the page write to the file again. */
export async function resumeAutoBackup() {
  if (!handle) return;
  try {
    if (await allowed(true)) { status = 'ok'; lastText = ''; await writeNow(); return; }
  } catch { /* stays paused */ }
  tell();
}

export async function stopAutoBackup() {
  clearTimeout(timer);
  handle = null;
  status = 'off';
  savedAt = null;
  try { await db('readwrite', (s) => s.delete(KEY)); } catch { /* fine */ }
  tell();
}

/** Something changed: write it a moment later. */
export function autoBackupSoon() {
  if (status !== 'ok') return;
  clearTimeout(timer);
  timer = setTimeout(writeNow, WAIT_MS);
}
