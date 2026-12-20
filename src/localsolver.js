// Plate solving on this device: astrometry.net's solver as WebAssembly in a
// Web Worker (src/solver/), with a star catalogue downloaded once and kept in
// the browser. Nothing is uploaded and no key is needed; after the download it
// works offline.
//
// Being tried out (owner only, ?localsolve): not offered on public pages yet.

const CACHE = 'atp-star-catalogue-1';
const BASE_KEY = 'atp-catalogue-base';

/** astrometry.net's wide-field (Tycho-2) indexes: fields from about 0.3° to 30°+. */
export const CATALOGUE = [
  ['index-4107.fits', 164995200], ['index-4108.fits', 94550400], ['index-4109.fits', 49772160],
  ['index-4110.fits', 24871680], ['index-4111.fits', 10206720], ['index-4112.fits', 5296320],
  ['index-4113.fits', 2733120], ['index-4114.fits', 1382400], ['index-4115.fits', 740160],
  ['index-4116.fits', 408960], ['index-4117.fits', 247680], ['index-4118.fits', 187200],
  ['index-4119.fits', 144000],
].map(([name, bytes]) => ({ name, bytes }));
export const CATALOGUE_BYTES = CATALOGUE.reduce((s, f) => s + f.bytes, 0);

/** Where the catalogue is downloaded from (to be settled: astrometry.net's server doesn't allow browser downloads). */
export function catalogueBase() {
  return localStorage.getItem(BASE_KEY) || new URL('star-catalogue/', document.baseURI).href;
}

const urlFor = (name) => new URL(name, catalogueBase()).href;
const keyFor = (name) => `https://star-catalogue.invalid/${name}`; // fixed cache keys, whatever the download address

/** { files, bytes, complete } for what's kept in this browser. */
export async function catalogueStatus() {
  if (!('caches' in self)) return { files: 0, bytes: 0, complete: false, unsupported: true };
  const cache = await caches.open(CACHE);
  let files = 0, bytes = 0;
  for (const f of CATALOGUE) {
    const hit = await cache.match(keyFor(f.name));
    if (hit && Number(hit.headers.get('Content-Length') || f.bytes) === f.bytes) { files++; bytes += f.bytes; }
  }
  return { files, bytes, complete: files === CATALOGUE.length };
}

/**
 * Download what's missing, largest last so the small ones are ready first.
 * onProgress({ done, total }) in bytes. Asks the browser to keep it (persistent storage).
 */
export async function downloadCatalogue(onProgress = () => {}, signal) {
  try { await navigator.storage?.persist?.(); } catch { /* the browser decides */ }
  const cache = await caches.open(CACHE);
  const order = [...CATALOGUE].sort((a, b) => a.bytes - b.bytes);
  let done = 0;
  for (const f of order) {
    if (await cache.match(keyFor(f.name))) { done += f.bytes; onProgress({ done, total: CATALOGUE_BYTES }); continue; }
    const res = await fetch(urlFor(f.name), { signal, cache: 'no-store' });
    if (!res.ok || !res.body) throw new Error(`The star catalogue couldn’t be downloaded (${res.status || 'no answer'}).`);
    // Streamed straight into storage, so even the 165 MB file never sits in memory.
    let got = 0;
    const counted = res.body.pipeThrough(new TransformStream({
      transform(chunk, ctl) { got += chunk.length; onProgress({ done: done + got, total: CATALOGUE_BYTES }); ctl.enqueue(chunk); },
    }));
    await cache.put(keyFor(f.name), new Response(counted, { headers: { 'Content-Length': String(f.bytes) } }));
    if (got !== f.bytes) {
      await cache.delete(keyFor(f.name));
      throw new Error('The star catalogue download was cut short. Try again.');
    }
    done += f.bytes;
  }
  onProgress({ done, total: CATALOGUE_BYTES });
}

export async function removeCatalogue() {
  stopWorker();
  if ('caches' in self) await caches.delete(CACHE);
}

async function catalogueBlobs() {
  const cache = await caches.open(CACHE);
  const out = [];
  for (const f of CATALOGUE) {
    const hit = await cache.match(keyFor(f.name));
    if (!hit) return null;
    out.push({ name: f.name, blob: await hit.blob() });
  }
  return out;
}

// ---- the worker ---------------------------------------------------------------
let worker = null;
let nextId = 1;
const waiting = new Map();

function stopWorker() {
  worker?.terminate();
  worker = null;
  for (const w of waiting.values()) w.reject(new Error('The solver was stopped.'));
  waiting.clear();
}
function startWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./solver/solver-worker.js', import.meta.url));
  worker.onmessage = (e) => {
    const w = waiting.get(e.data.id);
    if (!w) return;
    if ('progress' in e.data) { w.onProgress?.(e.data.progress); return; }
    waiting.delete(e.data.id);
    if (e.data.error) w.reject(new Error(e.data.error));
    else w.resolve(e.data.header || null);
  };
  worker.onerror = (e) => { e.preventDefault?.(); stopWorker(); };
  return worker;
}

/**
 * Solve a picture copy (a Blob, e.g. the planner's 2048 px JPEG) on this device.
 * hints: { width, scaleLow, scaleHigh (arcsec/px of the copy), ra, dec, radius }.
 * Returns a small WCS header (with IMAGEW/IMAGEH of the copy the stars came
 * from), or null when it isn't found within timeLimit seconds.
 */
export async function solveLocally(blob, { hints = {}, timeLimit = 60, onProgress } = {}) {
  const catalogue = await catalogueBlobs();
  if (!catalogue) throw new Error('The star catalogue isn’t downloaded yet.');
  const w = startWorker();
  const id = nextId++;
  return new Promise((resolve, reject) => {
    // Backstop in case the solver ignores its own limit: stop the worker.
    const timer = setTimeout(() => { stopWorker(); resolve(null); }, (timeLimit + 30) * 1000);
    waiting.set(id, {
      onProgress,
      resolve: (v) => { clearTimeout(timer); resolve(v); },
      reject: (e) => { clearTimeout(timer); reject(e); },
    });
    w.postMessage({ id, blob, catalogue, hints, timeLimit });
  });
}

/** On for this browser when the page was opened with ?localsolve once. */
export function localSolveEnabled() {
  try {
    if (new URLSearchParams(location.search).has('localsolve')) localStorage.setItem('atp-localsolve', '1');
    return localStorage.getItem('atp-localsolve') === '1';
  } catch { return false; }
}
