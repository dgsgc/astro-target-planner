// "Your images": your own pictures laid over the sky.
//
// A picture with a plate solution of its own (FITS or XISF header, or AVM in a
// JPEG/PNG) is read in the browser and nothing leaves the computer. A picture
// without one can be solved by astrometry.net, with the person's own key: it's
// sent there (through the planner's small relay, since astrometry.net doesn't let
// web pages call it directly) and kept in their account. With the same key in
// another browser, every picture solved there shows as an outline; adding the
// file again shows the picture itself, without solving it again.
//
// When astrometry.net is down (it can't be reached, won't take the picture or
// hasn't started on it after a minute and a half) or can't find the field, the
// same copy is sent to Steersman's free solver instead, also through the relay.
// Steersman solves in memory and keeps nothing.
//
// Pictures are kept in this browser's IndexedDB (not in the planner's save file).

import { readFits, readXisf, readFitsHeader, wcsFromHeader, wcsForPicture, wcsFootprint, pixelToSky, stretchToRgba } from './fits.js';
import { solveHints, namesFromFile, headerPlace, rigsNamed, joinSearches } from './solvehints.js';
import { bearing } from './mosaic.js';
import { localSolveEnabled, catalogueStatus, solveLocally, downloadCatalogue, removeCatalogue, removeSmallFields, rigsNeedingSmallFields, CATALOGUE_BYTES, SMALL_FIELDS_BYTES } from './localsolver.js';

const DB_NAME = 'astro-mosaic-planner-images';
const STORE = 'images';
const PREFS_KEY = 'asiair-mosaic-planner.images';
const MAX_PICTURE_BYTES = 60e6;
const MAX_SIDE = 2048;
const RELAY = 'https://astro-plate-solve-relay.dgsgc.workers.dev';
// The card waits this long; after that the picture stays in the list as
// "solving" and is checked in the background until astrometry.net finishes.
const SOLVE_TIMEOUT_MS = 10 * 60 * 1000;
const PENDING_POLL_MS = 30 * 1000;
const PENDING_GIVE_UP_MS = 24 * 3600 * 1000;
const OUTLINE = '#3bb3a1';
// How long astrometry.net may take to start on a picture before Steersman is tried.
const ANET_START_MS = 90 * 1000;

let A = null;
let aladin = null;
let goTo = () => {};
let rigFields = () => [];
let rigScales = () => [];
let rigNames = () => [];
let findPlace = async () => null;
let images = [];
const urls = new Map();
const onSky = new Set(); // ids of pictures drawn just now
let outlines = null;
let outlineNames = null;
let session = null;
let prefs = { key: '', hiddenJobs: [] };
let picturesOn = true; // Sky view → Show → Your images
const $ = (sel) => document.querySelector(sel);

// ---- storage ------------------------------------------------------------------

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function withStore(mode, fn) {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req?.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

const saveImage = (rec) => withStore('readwrite', (s) => s.put(rec)).catch(() => message('This browser wouldn’t keep the image (private browsing, or storage full): it’s shown until the page is closed.'));
const forgetImage = (id) => withStore('readwrite', (s) => s.delete(id)).catch(() => {});

function loadPrefs() {
  try { prefs = { ...prefs, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') }; } catch { /* defaults */ }
}
function savePrefs() {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* fine */ }
}

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const baseName = (fileName) => fileName.replace(/\.[^.]+$/, '');
const sameFile = (a, b) => a && b && a.toLowerCase() === b.toLowerCase();

// ---- reading files -------------------------------------------------------------

const NO_SOLUTION_NO_KEY = 'has no plate solution in it. Add your astrometry.net key under Your images → Manage to have it solved there, or plate-solve it in Siril, PixInsight’s ImageSolver or ASTAP and add that copy.';

/** A canvas as a file: PNG for our own renderings, JPEG for photos. */
const canvasBlob = (canvas, type, quality) => new Promise((resolve) => canvas.toBlob(resolve, type, quality));

/**
 * A picture shrunk to w × h, halving it step by step. Shrunk in one go, a
 * browser picks pixels rather than averaging them, so faint stars vanish
 * (Safari kept 202 of a mosaic's 662) and astrometry.net can't find the field.
 */
function shrinkPicture(source, w, h) {
  let cur = source;
  let cw = source.width;
  let ch = source.height;
  const step = (nw, nh) => {
    const c = document.createElement('canvas');
    c.width = nw;
    c.height = nh;
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.drawImage(cur, 0, 0, cw, ch, 0, 0, nw, nh);
    if (cur !== source) { cur.width = 0; cur.height = 0; } // free the step's memory
    cur = c;
    cw = nw;
    ch = nh;
  };
  while (cw / 2 >= w * 1.0001 && ch / 2 >= h) step(Math.ceil(cw / 2), Math.ceil(ch / 2));
  if (cw !== w || ch !== h || cur === source) step(w, h);
  return cur;
}

/**
 * Read a chosen file: { name, fileName, blob, format, w, h, wcs | null, size, avm? }.
 * wcs is null when the picture has no plate solution of its own.
 */
export async function readImageFile(file) {
  const ext = file.name.toLowerCase().split('.').pop();
  const base = baseName(file.name);
  if (['fit', 'fits', 'fts', 'xisf'].includes(ext)) {
    // Read straight from the file, in pieces: a stack of hundreds of MB is fine.
    const img = ext === 'xisf' ? await readXisf(file) : await readFits(file);
    const wcs = wcsFromHeader(img.header, img.scale);
    const rgba = stretchToRgba(img);
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    canvas.getContext('2d').putImageData(new ImageData(rgba, img.width, img.height), 0, 0);
    const blob = await canvasBlob(canvas, 'image/png');
    if (!blob) throw new Error(`${file.name} couldn’t be turned into a picture.`);
    const object = typeof img.header.OBJECT === 'string' && img.header.OBJECT.trim();
    const pcl = Object.keys(img.header).some((k) => k.startsWith('PCL:AstrometricSolution'));
    return {
      name: object && !base.toLowerCase().includes(object.toLowerCase()) ? `${object} (${base})` : base,
      fileName: file.name, blob, format: 'png', w: img.width, h: img.height, wcs,
      size: `${img.fullWidth}×${img.fullHeight}`, pcl,
      shrink: img.fullWidth / img.width, place: headerPlace(img.header),
      // What to send to astrometry.net if it isn't solved: the same picture as a JPEG.
      solveCopy: wcs ? null : () => canvasBlob(canvas, 'image/jpeg', 0.92),
    };
  }
  if (['jpg', 'jpeg', 'png', 'webp'].includes(ext)) {
    // AVM coordinates sit near the start of a file (a PNG may keep them at the end).
    const look = async (a, b) => new TextDecoder('latin1').decode(await file.slice(a, b).arrayBuffer());
    const avm = ext !== 'webp' && (readAvm(await look(0, 4e6)) || (file.size > 4e6 && readAvm(await look(file.size - 1e6, file.size))));
    // A picture with AVM is shown as it is, so it has to be of a size the sky view can take.
    if (avm && file.size > MAX_PICTURE_BYTES) throw new Error(`${file.name} is too big to show as it is (over 60 MB). Save a smaller copy with its AVM coordinates, or one without them to have it solved.`);
    if (avm) return { name: base, fileName: file.name, blob: file, format: ext === 'png' ? 'png' : 'jpeg', wcs: null, avm, size: '' };
    // No coordinates in it: keep a copy at most 2048 pixels across, the copy astrometry.net solves.
    let bmp;
    let shrunkOnOpening = false;
    try {
      bmp = await createImageBitmap(file);
    } catch {
      shrunkOnOpening = true;
      // Very big pictures: have the browser decode it straight to the size we keep.
      try { bmp = await createImageBitmap(file, { resizeWidth: MAX_SIDE, resizeQuality: 'high' }); } catch {
        throw new Error(`${file.name} couldn’t be opened as a picture (it may be too big for this browser). Save a copy about 4000 pixels across.`);
      }
    }
    const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    const canvas = shrinkPicture(bmp, Math.round(bmp.width * scale), Math.round(bmp.height * scale));
    const blob = await canvasBlob(canvas, 'image/jpeg', 0.92);
    return {
      name: base, fileName: file.name, blob, format: 'jpeg', w: canvas.width, h: canvas.height, wcs: null,
      size: `${bmp.width}×${bmp.height}`, solveCopy: async () => blob,
      // How much the copy was shrunk (unknown when the browser had to shrink it while opening).
      shrink: shrunkOnOpening ? null : bmp.width / canvas.width,
    };
  }
  throw new Error(`${file.name} isn’t a FITS, XISF, JPEG, PNG or WebP file.`);
}

/** The centre and size from a picture's AVM (XMP) coordinates, or null. Aladin reads the full AVM itself. */
export function readAvm(text) {
  if (!/Spatial\.ReferenceValue/.test(text)) return null;
  const pair = (key) => {
    const m = new RegExp(`Spatial\\.${key}\\b[^>]*>([\\s\\S]*?)</[\\w:]*Spatial\\.${key}>`).exec(text)
      ?? new RegExp(`Spatial\\.${key}="([^"]*)"`).exec(text);
    if (!m) return null;
    const nums = [...m[1].matchAll(/<rdf:li>\s*([-+0-9.eE]+)\s*<\/rdf:li>/g)].map((x) => Number(x[1]));
    const list = nums.length ? nums : m[1].split(/[\s,;]+/).map(Number);
    return list.filter(Number.isFinite);
  };
  const ref = pair('ReferenceValue');
  if (!ref || ref.length < 2) return null;
  const scale = pair('Scale');
  const dim = pair('ReferenceDimension');
  const fov = scale?.length >= 2 && dim?.length >= 2 ? Math.max(Math.abs(scale[0] * dim[0]), Math.abs(scale[1] * dim[1])) : 1;
  return { ra: ((ref[0] % 360) + 360) % 360, dec: ref[1], fov };
}

/** Centre, size and corners of a solved picture. */
function placeOf(wcs, w, h) {
  const fp = wcsFootprint(wcs, w, h);
  const corners = [[0.5, 0.5], [w + 0.5, 0.5], [w + 0.5, h + 0.5], [0.5, h + 0.5]].map(([x, y]) => {
    const p = pixelToSky(wcs, x, y);
    return [p.ra, p.dec];
  });
  return { ra: fp.ra, dec: fp.dec, fov: Math.max(fp.width, fp.height), corners };
}

// ---- astrometry.net, through the relay --------------------------------------

async function relay(path, { json, form } = {}) {
  let body;
  if (form) body = form;
  else if (json) body = new URLSearchParams({ 'request-json': JSON.stringify(json) });
  let res;
  try {
    res = await fetch(RELAY + path, body ? { method: 'POST', body } : {});
  } catch {
    throw new Error('astrometry.net can’t be reached just now (or the connection dropped). Try again in a while.');
  }
  if (!res.ok) throw new Error(`astrometry.net answered with an error (${res.status}). Try again in a while.`);
  return res;
}

async function relayJson(path, opts) {
  const data = await (await relay(path, opts)).json();
  if (data.status === 'error') {
    const err = new Error(data.errormessage || 'astrometry.net answered with an error.');
    err.anet = data.errormessage || '';
    throw err;
  }
  return data;
}

async function login() {
  if (!prefs.key) throw new Error('No astrometry.net key yet.');
  try {
    const data = await relayJson('/api/login', { json: { apikey: prefs.key } });
    session = data.session;
    return session;
  } catch (err) {
    if (/bad apikey/i.test(err.anet || '')) throw new Error('astrometry.net doesn’t know that key. Copy it again from your profile page there.');
    throw err;
  }
}

/** Call with the session, logging in again once if it has run out. */
async function withSession(path, json = {}, form = null) {
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!session) await login();
    try {
      if (form) {
        const f = new FormData();
        f.append('request-json', JSON.stringify({ ...json, session }));
        for (const [k, v] of form) f.append(k, ...v);
        return await relayJson(path, { form: f });
      }
      return await relayJson(path, { json: { ...json, session } });
    } catch (err) {
      if (attempt === 0 && /session|not authenticated/i.test(err.anet || '')) { session = null; continue; }
      throw err;
    }
  }
  throw new Error('astrometry.net wouldn’t accept the login.');
}

/** The plate solution of a finished job, as a small header object (what wcsForPicture takes). */
async function jobSolution(jobId) {
  const bytes = new Uint8Array(await (await relay(`/wcs_file/${jobId}`)).arrayBuffer());
  const { cards } = readFitsHeader(bytes);
  const keep = {};
  for (const k of ['CTYPE1', 'CTYPE2', 'CRVAL1', 'CRVAL2', 'CRPIX1', 'CRPIX2', 'CD1_1', 'CD1_2', 'CD2_1', 'CD2_2', 'IMAGEW', 'IMAGEH']) {
    if (cards[k] !== undefined) keep[k] = cards[k];
  }
  if (!wcsFromHeader(keep)) throw new Error('astrometry.net’s plate solution couldn’t be read.');
  return keep;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * The searches to try for a picture, best first (see solvehints.js): the rigs'
 * pixel scale and where its name (or a FITS header) says it is, then looser.
 */
async function searchesFor(read, fileName) {
  let place = read.place || null;
  if (!place) {
    for (const name of namesFromFile(fileName)) {
      try { place = await findPlace(name); } catch { place = null; }
      if (place) break;
    }
  }
  const scales = rigScales();
  const fields = rigFields();
  // A rig named in the file name goes first, on its own.
  const named = rigsNamed(fileName, rigNames());
  const own = named.length
    ? solveHints({ scales: named.map((i) => scales[i]), fields: named.map((i) => fields[i]), shrink: read.shrink, place })
    : [];
  return joinSearches(own, solveHints({ scales, fields, shrink: read.shrink, place }));
}

/** Send a picture to astrometry.net: its submission number. */
async function submit(blob, fileName, hint) {
  const sub = await withSession('/api/upload', {
    publicly_visible: 'n', allow_commercial_use: 'n', allow_modifications: 'n', ...(hint || {}),
  }, [['file', [blob, fileName]]]);
  if (!sub.subid) throw new Error('astrometry.net didn’t take the picture. Try again in a while.');
  return sub.subid;
}

const FOUND_NOWHERE = (name) => `astrometry.net couldn’t find where ${name} is on the sky. Very small or very wide fields, or few stars, can do that.`;

/**
 * Look once at a picture being solved. 'waiting', 'done' (solution in place) or
 * 'failed'. A picture that isn't found is sent again with the next search in its list.
 */
async function checkSolving(rec) {
  const job = rec.solving;
  const s = await relayJson(`/api/submissions/${job.subid}`);
  if (s.error_message) { job.failure = `astrometry.net couldn’t take ${rec.fileName}: ${s.error_message}`; return 'failed'; }
  const jobId = (s.jobs || []).find((j) => j);
  if (!jobId) return 'waiting';
  if (job.jobId !== jobId) { job.jobId = jobId; saveImage(rec); }
  const { status: state } = await relayJson(`/api/jobs/${jobId}`);
  if (state === 'success') { await placeSolved(rec, jobId); return 'done'; }
  if (state !== 'failure') return 'waiting';
  // Pictures sent before there was a list of searches had one hinted try, then a blind one.
  const next = job.next || (job.hint ? [null] : []);
  if (next.length && rec.solveBlob) {
    // Not found with these hints: try the next, looser search.
    hiddenJob(jobId);
    const hint = next[0];
    Object.assign(job, { subid: await submit(rec.solveBlob, rec.fileName, hint), jobId: null, hint: !!hint, next: next.slice(1) });
    if (!job.next.length) delete rec.solveBlob;
    await saveImage(rec);
    return 'waiting';
  }
  job.failure = FOUND_NOWHERE(rec.fileName);
  return 'failed';
}

/** The solution is in: put the picture on the sky. */
async function placeSolved(rec, jobId) {
  const solution = await jobSolution(jobId);
  const wcs = wcsForPicture(solution, rec.w, rec.h);
  if (!wcs) throw new Error('astrometry.net’s plate solution couldn’t be read.');
  Object.assign(rec, { wcs, solution, jobId, ...placeOf(wcs, rec.w, rec.h) });
  delete rec.solving;
  delete rec.solveBlob;
  await saveImage(rec);
  renderList();
  drawOutlines();
}

/** Forget a failed or abandoned picture being solved. */
function dropSolving(rec) {
  if (rec.solving?.jobId) hiddenJob(rec.solving.jobId);
  images = images.filter((x) => x !== rec);
  forgetImage(rec.id);
  renderList();
}

/** A job of this browser's that the account sync should leave alone. */
function hiddenJob(jobId) {
  if (!jobId || prefs.hiddenJobs.includes(jobId)) return;
  prefs.hiddenJobs = [...prefs.hiddenJobs, jobId];
  savePrefs();
}

// Pictures still being solved after the card stopped waiting (or from an
// earlier visit) are checked now and then while the page is open.
const watched = new Set(); // ids the card is waiting on just now
let pendingTimer = 0;
function watchPending() {
  clearTimeout(pendingTimer);
  if (!images.some((r) => r.solving)) return;
  pendingTimer = setTimeout(checkPending, PENDING_POLL_MS);
}

async function checkPending() {
  for (const rec of images.filter((r) => r.solving && !watched.has(r.id))) {
    if (Date.now() - rec.solving.started > PENDING_GIVE_UP_MS) {
      dropSolving(rec);
      message(`astrometry.net never finished ${rec.fileName}. Try adding it again.`);
      continue;
    }
    try {
      const result = await checkSolving(rec);
      if (result === 'done') {
        message(`${rec.name} is solved and on the sky.`);
        refreshVisible();
      } else if (result === 'failed') {
        dropSolving(rec);
        message(rec.solving.failure);
      }
    } catch { /* offline or busy: next time */ }
  }
  watchPending();
}

// ---- Steersman, the backup solver --------------------------------------------

/**
 * A Steersman solution as the small header astrometry.net gives (what
 * wcsForPicture takes): a TAN projection about the picture's centre, rows
 * counted from the top. Checked against Steersman's own outline of the
 * picture, so a change in its conventions shows up as "couldn't be read"
 * rather than a picture in the wrong place.
 */
export function steersmanHeader(answer) {
  const s = answer?.solution;
  if (!s || !(s.focal_length_px > 0) || !(s.width > 0) || !(s.height > 0)) return null;
  const scale = 206264.806 / s.focal_length_px / 3600;
  const roll = (s.roll_deg * Math.PI) / 180;
  const flip = s.parity === -1 ? -1 : 1;
  const header = {
    CTYPE1: 'RA---TAN', CTYPE2: 'DEC--TAN', CRVAL1: s.ra_deg, CRVAL2: s.dec_deg,
    CRPIX1: s.width / 2 + 0.5, CRPIX2: s.height / 2 + 0.5,
    CD1_1: flip * scale * Math.cos(roll), CD1_2: -scale * Math.sin(roll),
    CD2_1: flip * scale * Math.sin(roll), CD2_2: scale * Math.cos(roll),
    IMAGEW: s.width, IMAGEH: s.height,
  };
  const corner = answer.sky_footprint?.boundary?.[0];
  const wcs = wcsFromHeader(header);
  if (!wcs) return null;
  if (corner) {
    // The outline starts at the top-left corner of the picture.
    const p = pixelToSky(wcs, 0.5, 0.5);
    const off = Math.hypot((((p.ra - corner[0] + 540) % 360) - 180) * Math.cos((corner[1] * Math.PI) / 180), p.dec - corner[1]);
    if (!(off < 0.02 * scale * Math.hypot(s.width, s.height))) return null;
  }
  return header;
}

/** Solve a copy with Steersman: its header, or null if it couldn't find the field. */
async function steersmanSolve(blob) {
  const fields = rigFields().filter((f) => f && f.width > 0);
  const tries = [null];
  if (fields.length) {
    const min = Math.max(0.05, 0.5 * Math.min(...fields.map((f) => Math.min(f.width, f.height))));
    const max = Math.min(150, 5 * Math.max(...fields.map((f) => Math.max(f.width, f.height))));
    tries.unshift({ hints: { fov_width_deg: { min: Math.round(min * 1000) / 1000, max: Math.round(max * 100) / 100 } } });
  }
  for (const options of tries) {
    for (let attempt = 0; ; attempt++) {
      let res;
      try {
        res = await fetch(`${RELAY}/steersman/v1/solve`, {
          method: 'POST', body: blob,
          headers: { 'Content-Type': 'application/octet-stream', ...(options ? { 'X-Solver-Options': JSON.stringify(options) } : {}) },
        });
      } catch {
        throw new Error('Steersman, the plate solver, can’t be reached just now. Try again in a while.');
      }
      if (res.status === 429 && attempt < 3) { await wait(1000 * Math.min(15, Number(res.headers.get('Retry-After')) || 5)); continue; }
      if (!res.ok) throw new Error(`Steersman, the plate solver, answered with an error (${res.status}). Try again in a while.`);
      const answer = await res.json();
      if (answer.outcome !== 'solved') break; // not found: try without hints
      const header = steersmanHeader(answer);
      if (!header) throw new Error('The backup solver’s plate solution couldn’t be read.');
      return header;
    }
  }
  return null;
}

/** Solve with Steersman and put the picture on the sky: true when it's placed. */
async function solveWithSteersman(rec, copy) {
  const solution = await steersmanSolve(copy);
  if (!solution) return false;
  const wcs = wcsForPicture(solution, rec.w, rec.h);
  if (!wcs) throw new Error('The backup solver’s plate solution couldn’t be read.');
  // An astrometry.net job still running for it is left alone: the account check skips it.
  if (rec.solving?.jobId) hiddenJob(rec.solving.jobId);
  Object.assign(rec, { wcs, solution, solvedBy: 'steersman', ...placeOf(wcs, rec.w, rec.h) });
  delete rec.solving;
  delete rec.solveBlob;
  if (!images.includes(rec)) images.push(rec);
  await saveImage(rec);
  renderList();
  drawOutlines();
  return true;
}

// ---- SkySolver: the second online solver (being tried out: ?localsolve) ------

const SKYSOLVER = 'https://skysolver.app/api/v1/solve/image';

/** SkySolver's answer as a FITS-style header (1-based pixels), or null. */
export function skysolverHeader(answer) {
  const w = answer?.wcs;
  if (!answer?.solved || !w || !Array.isArray(w.crval) || !Array.isArray(w.crpix) || !Array.isArray(w.cd)) return null;
  if (!(answer.width > 0) || !(answer.height > 0)) return null;
  const header = {
    CTYPE1: 'RA---TAN', CTYPE2: 'DEC--TAN', CRVAL1: w.crval[0], CRVAL2: w.crval[1],
    // SkySolver counts pixels from 0 (the first pixel's centre is 0); FITS from 1.
    CRPIX1: w.crpix[0] + 1, CRPIX2: w.crpix[1] + 1,
    CD1_1: w.cd[0][0], CD1_2: w.cd[0][1], CD2_1: w.cd[1][0], CD2_2: w.cd[1][1],
    IMAGEW: answer.width, IMAGEH: answer.height,
  };
  const wcs = wcsFromHeader(header);
  if (!wcs) return null;
  const corner = (answer.corners || []).find((c) => c.name === 'top-left');
  if (corner) {
    const p = pixelToSky(wcs, 0.5, 0.5);
    const scale = Math.hypot(w.cd[0][0], w.cd[1][0]);
    const off = Math.hypot((((p.ra - corner.ra + 540) % 360) - 180) * Math.cos((corner.dec * Math.PI) / 180), p.dec - corner.dec);
    if (!(off < 0.02 * scale * Math.hypot(answer.width, answer.height))) return null;
  }
  return header;
}

/** Solve a copy with SkySolver (straight from the page, no key): its header, or null if not found. */
async function skysolverSolve(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const body = JSON.stringify({ image: btoa(bin) });
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await fetch(SKYSOLVER, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    } catch {
      throw new Error('SkySolver, the second plate solver, can’t be reached just now.');
    }
    // Its limit: a burst of 10, then one a minute.
    if (res.status === 429 && attempt < 4) { await wait(1000 * Math.min(65, Number(res.headers.get('Retry-After')) || 30)); continue; }
    if (!res.ok) throw new Error(`SkySolver, the second plate solver, answered with an error (${res.status}).`);
    const answer = await res.json();
    if (!answer.solved) return null;
    const header = skysolverHeader(answer);
    if (!header) throw new Error('SkySolver’s plate solution couldn’t be read.');
    return header;
  }
}

/** Solve with SkySolver and put the picture on the sky: true when it's placed. */
async function solveWithSkysolver(rec, copy) {
  const solution = await skysolverSolve(copy);
  if (!solution) return false;
  const wcs = wcsForPicture(solution, rec.w, rec.h);
  if (!wcs) throw new Error('SkySolver’s plate solution couldn’t be read.');
  Object.assign(rec, { wcs, solution, solvedBy: 'skysolver', ...placeOf(wcs, rec.w, rec.h) });
  delete rec.solving;
  delete rec.solveBlob;
  if (!images.includes(rec)) images.push(rec);
  await saveImage(rec);
  renderList();
  drawOutlines();
  return true;
}

/**
 * The new way of solving (being tried out: ?localsolve): this device (when the
 * star catalogue is here), then Steersman, then SkySolver. No key, and only the
 * online solvers see the picture. Returns who placed it, or null.
 */
async function solveNewWay(rec, copy, read, step = () => {}) {
  const errors = [];
  if (await canSolveOnDevice()) {
    step('device');
    try { if (await solveOnDevice(rec, copy, read)) return 'this device'; } catch (err) { errors.push(err); }
  }
  step('steersman');
  try { if (await solveWithSteersman(rec, copy)) return 'Steersman'; } catch (err) { errors.push(err); }
  step('skysolver');
  try { if (await solveWithSkysolver(rec, copy)) return 'SkySolver'; } catch (err) { errors.push(err); }
  // Every solver answered but none found it: "not found". If any couldn't be reached, say so.
  const down = errors.find((e) => /can’t be reached|answered with an error/.test(e.message));
  if (down) throw down;
  return null;
}

// ---- solving on this device (being tried out: ?localsolve) --------------------

/** True when this browser has the star catalogue and on-device solving is switched on. */
async function canSolveOnDevice() {
  if (!localSolveEnabled()) return false;
  try { return (await catalogueStatus()).complete; } catch { return false; }
}

/**
 * Solve with astrometry.net on this device and put the picture on the sky:
 * true when it's placed. First with the rigs' pixel scale (quick, up to 15 s;
 * the picture may be from another rig), then without (up to a minute).
 * Nothing is sent anywhere.
 */
async function solveOnDevice(rec, copy, read, onProgress) {
  // read.w is the copy's width; read.shrink how much smaller it is than the original.
  const scales = rigScales().filter((v) => Number.isFinite(v) && v > 0);
  const tries = [];
  if (scales.length && read.shrink > 0 && read.w) {
    tries.push({ hints: { width: read.w, scaleLow: 0.45 * Math.min(...scales) * read.shrink, scaleHigh: 2.2 * Math.max(...scales) * read.shrink }, timeLimit: 10 });
  }
  tries.push({ hints: {}, timeLimit: 60 });
  for (const t of tries) {
    if (read.place && Number.isFinite(read.place.ra)) Object.assign(t.hints, { ra: read.place.ra, dec: read.place.dec, radius: 10 });
    const solution = await solveLocally(copy, { ...t, onProgress });
    if (!solution) continue;
    const wcs = wcsForPicture(solution, rec.w, rec.h);
    if (!wcs) continue;
    Object.assign(rec, { wcs, solution, solvedBy: 'this device', ...placeOf(wcs, rec.w, rec.h) });
    delete rec.solving;
    delete rec.solveBlob;
    if (!images.includes(rec)) images.push(rec);
    await saveImage(rec);
    renderList();
    drawOutlines();
    return true;
  }
  return false;
}

/** The "Solving on this device" part of Your images → Manage (only with ?localsolve). */
function setupLocalSolve() {
  if (!localSolveEnabled()) return;
  const box = $('#local-solve');
  const get = $('#catalogue-get'), remove = $('#catalogue-remove'), status = $('#catalogue-status');
  const mb = (b) => `${Math.round(b / 1e6)} MB`;
  box.hidden = false;
  // The new way needs no astrometry.net key: its section makes way for the online solvers'.
  $('#online-solve').hidden = false;
  if (!prefs.key) $('#anet').hidden = true;
  let busy = null;
  const show = async () => {
    const st = await catalogueStatus();
    if (st.unsupported) { status.textContent = 'This browser can’t keep the star catalogue.'; get.hidden = true; return; }
    get.hidden = st.complete || !!busy;
    remove.hidden = !st.files || !!busy;
    get.textContent = st.files ? `Finish downloading the star catalogue (${mb(CATALOGUE_BYTES - st.bytes)} to go)` : `Download the star catalogue (${mb(CATALOGUE_BYTES)})`;
    if (!busy) status.textContent = st.complete ? `Star catalogue ready (${mb(st.bytes)}): pictures are solved on this device first.` : '';
  };
  get.addEventListener('click', async () => {
    busy = new AbortController();
    get.hidden = true;
    remove.hidden = true;
    try {
      await downloadCatalogue(({ done, total }) => { status.textContent = `Downloading the star catalogue: ${mb(done)} of ${mb(total)}…`; }, busy.signal);
    } catch (err) {
      status.textContent = err.message || String(err);
      busy = null;
      await show();
      return;
    }
    busy = null;
    await show();
    await showSmall();
  });
  remove.addEventListener('click', async () => {
    await removeCatalogue();
    await show();
  });

  // The small-field add-on: offered only when one of the rigs needs it.
  const small = $('#small-fields'), why = $('#small-fields-why'), smallGet = $('#small-get'), smallRemove = $('#small-remove'), smallStatus = $('#small-status');
  let smallBusy = false;
  const showSmall = async () => {
    const std = await catalogueStatus();
    const st = await catalogueStatus('small');
    const needs = rigsNeedingSmallFields(rigFields());
    const names = rigNames();
    small.hidden = !std.complete || (!needs.length && !st.files);
    if (small.hidden) return;
    const who = needs.map((i) => names[i]).filter(Boolean);
    why.textContent = needs.length
      ? `${who.length === 1 ? who[0] + ' has a field' : who.join(' and ') + ' have fields'} too small for the standard star catalogue. The small-field part (${mb(SMALL_FIELDS_BYTES)}) solves fields down to about 0.2°; without it, these pictures are solved online.`
      : 'The small-field part solves fields down to about 0.2° (none of your rigs needs it now).';
    smallGet.hidden = st.complete || smallBusy;
    smallRemove.hidden = !st.files || smallBusy;
    smallGet.textContent = st.files ? `Finish downloading the small-field part (${mb(SMALL_FIELDS_BYTES - st.bytes)} to go)` : `Download the small-field part (${mb(SMALL_FIELDS_BYTES)})`;
    if (!smallBusy) smallStatus.textContent = st.complete ? `Small-field part ready (${mb(st.bytes)}).` : '';
  };
  smallGet.addEventListener('click', async () => {
    smallBusy = true;
    smallGet.hidden = true;
    smallRemove.hidden = true;
    try {
      await downloadCatalogue(({ done, total }) => { smallStatus.textContent = `Downloading the small-field part: ${mb(done)} of ${mb(total)}…`; }, undefined, 'small');
    } catch (err) {
      smallStatus.textContent = err.message || String(err);
    }
    smallBusy = false;
    await showSmall();
  });
  smallRemove.addEventListener('click', async () => {
    await removeSmallFields();
    await showSmall();
  });

  const showAll = async () => { await show(); await showSmall(); };
  $('#image-manage').addEventListener('click', () => { showAll(); });
  showAll();
}

// ---- the account: solved pictures from other browsers ------------------------

// One check at a time; anyone asking while it runs waits for the same one.
let syncRun = null;
function syncAccount() {
  if (!prefs.key) return Promise.resolve();
  syncRun ??= checkAccount().finally(() => { syncRun = null; });
  return syncRun;
}
async function checkAccount() {
  status('Checking your astrometry.net account…');
  try {
    const { jobs = [] } = await withSession('/api/myjobs/');
    const known = new Set(images.flatMap((r) => [r.jobId, r.solving?.jobId]).filter(Boolean));
    const hidden = new Set(prefs.hiddenJobs);
    const todo = jobs.filter((j) => !known.has(j) && !hidden.has(j));
    let added = 0;
    for (const jobId of todo) {
      try {
        const info = await relayJson(`/api/jobs/${jobId}/info`);
        if (info.status !== 'success' || !info.calibration) continue;
        // Being solved from this browser: it's placed by checkPending.
        if (images.some((r) => r.solving && sameFile(r.fileName, info.original_filename))) continue;
        // Placed here by the backup solver while astrometry.net was slow: keep that one.
        if (images.some((r) => r.solvedBy && sameFile(r.fileName, info.original_filename))) { hiddenJob(jobId); continue; }
        const solution = await jobSolution(jobId);
        const w = Number(solution.IMAGEW);
        const h = Number(solution.IMAGEH);
        const wcs = wcsForPicture(solution, w, h);
        if (!wcs) continue;
        const fileName = info.original_filename || `astrometry.net job ${jobId}`;
        const rec = {
          id: newId(), name: baseName(fileName), fileName, blob: null, format: null, w, h, wcs, solution, jobId,
          shown: true, opacity: 1, added: Date.now(), size: `${w}×${h}`, ...placeOf(wcs, w, h),
        };
        images.push(rec);
        await saveImage(rec);
        added++;
        renderList();
        drawOutlines();
      } catch { /* skip that one */ }
    }
    status(`Your astrometry.net account: ${jobs.length} solved picture${jobs.length === 1 ? '' : 's'}${added ? `, ${added} new here` : ''}.`);
  } catch (err) {
    status(err.message || String(err));
  }
}

// ---- on the sky ----------------------------------------------------------------

const layerName = (id) => `mine-${id}`;
/** Whether an Aladin layer name is one of these pictures (so the app never puts a survey in its place). */
export const isPictureLayer = (name) => typeof name === 'string' && name.startsWith('mine-');
const drawn = new Map(); // id → the Aladin layer drawing it (in the order they were put on the sky)
// Pictures are stacked by size, the largest at the bottom, so a small picture
// is never hidden under a big mosaic of the same sky. Unknown sizes go lowest.
const size = (rec) => (Number.isFinite(rec.fov) && rec.fov > 0 ? rec.fov : Infinity);
const bySize = (list) => [...list].sort((a, b) => size(b) - size(a));
/** Whether the pictures on the sky are stacked largest first. */
function stackedBySize() {
  const sizes = [...drawn.keys()].map((id) => size(images.find((r) => r.id === id) || {}));
  return sizes.every((v, i) => i === 0 || v <= sizes[i - 1]);
}
const failed = new Set(); // ids Aladin couldn't draw (not tried again until the page is reloaded)

function addLayer(rec) {
  if (!aladin || !A || !rec.blob || rec.solving || onSky.has(rec.id) || failed.has(rec.id)) return;
  if (!urls.has(rec.id)) urls.set(rec.id, URL.createObjectURL(rec.blob));
  onSky.add(rec.id);
  const layer = A.image(urls.get(rec.id), {
    name: rec.name,
    imgFormat: rec.format,
    opacity: rec.opacity,
    ...(rec.wcs ? { wcs: { NAXIS: 2, NAXIS1: rec.w, NAXIS2: rec.h, ...rec.wcs } } : {}),
    successCallback: () => {
      // A JPEG/PNG's AVM is read by Aladin: keep its centre for Go to.
      if (!rec.wcs && Number.isFinite(layer.ra)) {
        rec.ra = layer.ra; rec.dec = layer.dec; rec.fov = layer.fov || rec.fov; saveImage(rec);
        if (!stackedBySize()) setTimeout(restackImages, 0);   // its size is only known now
      }
    },
    errorCallback: () => { failed.add(rec.id); message(`${rec.name} couldn’t be put on the sky.`); },
  });
  drawn.set(rec.id, layer);
  aladin.setOverlayImageLayer(layer, layerName(rec.id));
}

function removeLayer(rec) {
  onSky.delete(rec.id);
  drawn.delete(rec.id);
  try { aladin?.removeImageLayer(layerName(rec.id)); } catch { /* not there */ }
}

/** Put the shown images back on top (after the sky survey's own layers were changed). */
export function restackImages() {
  const shown = bySize(images.filter((rec) => onSky.has(rec.id)));
  for (const rec of shown) removeLayer(rec);
  for (const rec of shown) addLayer(rec);
}

/**
 * Pictures Aladin has let go of: it drops a layer that fails to load, and a
 * survey set as "the base" takes whatever layer is at the bottom. Those are
 * forgotten here, so refreshVisible draws them again.
 */
function dropLost() {
  let stack;
  try { stack = aladin.getStackLayers(); } catch { return; }
  for (const id of [...onSky]) {
    const name = layerName(id);
    let now;
    try { now = aladin.getOverlayImageLayer(name); } catch { now = undefined; }
    // Still loading: the name is in the stack but no layer is in place yet.
    if (stack.includes(name) && (!now || now === drawn.get(id))) continue;
    onSky.delete(id);
    drawn.delete(id);
  }
}

/**
 * Draw every shown picture and keep it drawn, wherever the view is (pictures
 * are at most 2048 px, so this stays quick). Hidden ones are taken off.
 */
function refreshVisible() {
  if (!aladin) return;
  dropLost();
  for (const rec of bySize(images)) {
    if (!rec.blob || rec.solving) continue;
    if (rec.shown && picturesOn) addLayer(rec);
    else if (onSky.has(rec.id)) removeLayer(rec);
  }
  // A big picture that came on after smaller ones would cover them: stack them again.
  if (!stackedBySize()) restackImages();
}

/** All the pictures on or off at once (each keeps its own Show setting in Manage). */
export function showPictures(on) {
  picturesOn = on;
  refreshVisible();
  drawOutlines();
}

let moveTimer = 0;
/** The view moved or zoomed (called by the app). */
export function skyMoved() {
  clearTimeout(moveTimer);
  moveTimer = setTimeout(refreshVisible, 250);
}

function setOpacity(rec, v) {
  rec.opacity = v;
  try { aladin?.getOverlayImageLayer(layerName(rec.id))?.setOpacity(v); } catch { /* not shown */ }
}

let namesOn = true;
/** Pictures' names on the sky on or off (What I've imaged → Names). */
export function showPictureNames(on) {
  namesOn = !!on;
  drawOutlines();
}

function drawOutlines() {
  if (!aladin || !A) return;
  if (!outlines) {
    // Faint: an edge is only drawn for a picture that isn't in this browser.
    outlines = A.graphicOverlay({ name: 'Your images', color: OUTLINE, lineWidth: 1, opacity: 0.5 });
    aladin.addOverlay(outlines);
    outlineNames = A.catalog({ name: 'Your images', sourceSize: 0, displayLabel: true, labelColumn: 'name', labelColor: '#8fe0d3', labelFont: '11px sans-serif' });
    aladin.addCatalog(outlineNames);
  }
  outlines.removeAll();
  outlineNames.removeAll();
  // Sky view → Show → Your images off: no pictures, edges or names.
  if (!picturesOn) return;
  for (const rec of images) {
    if (!rec.corners) continue;
    // Pictures here are drawn themselves; one solved only in the account (or
    // whose file wasn't added in this browser) gets an edge to show where it is.
    if (!rec.blob) {
      const shape = A.polygon(rec.corners, { color: OUTLINE, lineWidth: 1 });
      shape.isInStroke = () => false; // no hover highlight
      outlines.add(shape);
    }
    // The name just inside the picture's top-left corner (unless names are hidden).
    if (!namesOn) continue;
    const [c0, , , c3] = rec.corners;
    outlineNames.addSources([A.source(c0[0] + (c3[0] - c0[0]) * 0.04, c0[1] + (c3[1] - c0[1]) * 0.04, { name: rec.name })]);
  }
}

// ---- the progress card over the sky ---------------------------------------------
// Shows what's happening while a picture is read and solved: astrometry.net can
// take a minute or two, and the list's status line is easy to miss.

const SOLVE_STEPS = ['Reading the picture', 'Sending it to astrometry.net', 'Finding where it is on the sky', 'Placing it on the sky'];
// The new way (being tried out): solved on this device, else sent to Steersman or SkySolver.
const SOLVE_STEPS_NEW = ['Reading the picture', 'Solving it on this device', 'Trying the online solvers', 'Placing it on the sky'];
const LOCAL_STEPS = ['Reading the picture', 'Placing it on the sky'];
const pop = { steps: LOCAL_STEPS, step: 0, name: '', count: '', thumb: null, since: 0, clock: 0, showTimer: 0, hideTimer: 0, dismissed: false, error: '', later: false };

function popRender() {
  const box = $('#solve-pop');
  if (!box) return;
  const solving = pop.steps === SOLVE_STEPS || pop.steps === SOLVE_STEPS_NEW;
  const secs = pop.since ? Math.round((Date.now() - pop.since) / 1000) : 0;
  const done = pop.step >= pop.steps.length;
  const title = pop.later ? `Still solving ${pop.name}` : pop.error ? `Couldn’t add ${pop.name}` : done ? `${pop.name} is on the sky` : solving ? `Solving ${pop.name}` : `Adding ${pop.name}`;
  box.classList.toggle('is-error', !!pop.error && !pop.later);
  box.classList.toggle('is-done', done && !pop.error);
  box.replaceChildren(...[
    el('div', { class: 'solve-pop-head' },
      pop.thumb ? el('img', { class: 'solve-pop-thumb', src: pop.thumb, alt: '' }) : el('span', { class: 'solve-pop-thumb blank', 'aria-hidden': 'true' }),
      el('div', { class: 'solve-pop-title' },
        el('strong', {}, title),
        pop.count ? el('span', { class: 'solve-pop-count' }, pop.count) : null)),
    pop.error
      ? el('p', { class: pop.later ? 'solve-pop-note' : 'solve-pop-error' }, pop.error)
      : el('ol', { class: 'solve-pop-steps' }, ...pop.steps.map((text, i) => el('li', { class: i < pop.step ? 'done' : i === pop.step ? 'now' : '' },
        el('span', { class: 'solve-pop-mark', 'aria-hidden': 'true' }),
        el('span', {}, text, i === pop.step && solving && i === 2 ? el('span', { class: 'solve-pop-secs' }, ` · ${secs} s`) : null)))),
    !pop.error && !done ? el('div', { class: 'solve-pop-bar', 'aria-hidden': 'true' }, el('span')) : null,
    !pop.error && !done && solving ? el('p', { class: 'solve-pop-note' }, 'Usually under a minute or two. You can keep using the planner meanwhile.') : null,
    !done || pop.error ? el('div', { class: 'solve-pop-actions' },
      el('button', { type: 'button', class: 'ghost small', onclick: () => { pop.dismissed = true; popClose(); } }, pop.error ? 'Close' : 'Hide')) : null,
  ].filter(Boolean));
}

function popOpen() {
  clearTimeout(pop.showTimer);
  if (pop.dismissed) return;
  const box = $('#solve-pop');
  if (!box) return;
  box.hidden = false;
  popRender();
}

function popClose() {
  clearTimeout(pop.showTimer);
  clearTimeout(pop.hideTimer);
  clearInterval(pop.clock);
  pop.clock = 0;
  const box = $('#solve-pop');
  if (box) box.hidden = true;
}

/** A new file: the card shows if reading takes a moment, or as soon as solving starts. */
function popStart(name, count) {
  clearTimeout(pop.hideTimer);
  Object.assign(pop, { steps: LOCAL_STEPS, step: 0, name, count, thumb: null, since: 0, dismissed: false, error: '', later: false });
  if ($('#solve-pop')?.hidden === false) popRender();
  else pop.showTimer = setTimeout(popOpen, 400);
}

function popStep(step, { solving = false, thumb } = {}) {
  const steps = localSolveEnabled() ? SOLVE_STEPS_NEW : SOLVE_STEPS;
  if (solving && pop.steps !== steps) { pop.steps = steps; popOpen(); }
  if (thumb) pop.thumb = thumb;
  pop.step = step;
  if (solving && step === 2 && !pop.since) {
    pop.since = Date.now();
    pop.clock = setInterval(() => { if ($('#solve-pop')?.hidden === false) popRender(); }, 1000);
  }
  if ($('#solve-pop')?.hidden === false) popRender();
}

/** Finished: say so briefly (only if the card was showing). */
function popDone() {
  clearTimeout(pop.showTimer);
  clearInterval(pop.clock);
  pop.clock = 0;
  pop.step = pop.steps.length;
  if ($('#solve-pop')?.hidden !== false) return;
  popRender();
  pop.hideTimer = setTimeout(popClose, 2200);
}

/** The card stops waiting, but the picture is still being solved. */
function popLater(text) {
  popFail(text);
  pop.later = true;
  popRender();
}

function popFail(text) {
  clearTimeout(pop.showTimer);
  clearInterval(pop.clock);
  pop.clock = 0;
  pop.error = text;
  pop.dismissed = false;
  popOpen();
}

// ---- the list -------------------------------------------------------------------

function message(text) {
  const box = $('#image-msg');
  if (!box) return;
  box.textContent = text || '';
  box.hidden = !text;
}

function status(text) {
  const box = $('#anet-status');
  if (box) box.textContent = text || '';
}

function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'class') n.className = v;
    else if (v === true) n.setAttribute(k, '');
    else if (v !== false && v != null) n.setAttribute(k, v);
  }
  n.append(...kids.filter((k) => k != null));
  return n;
}

function removeImage(rec) {
  removeLayer(rec);
  if (urls.has(rec.id)) URL.revokeObjectURL(urls.get(rec.id));
  urls.delete(rec.id);
  images = images.filter((x) => x !== rec);
  forgetImage(rec.id);
  if (rec.solving) { hiddenJob(rec.solving.jobId); renderList(); return; }
  if (rec.jobId) {
    // Don't bring it back from the account in this browser.
    prefs.hiddenJobs = [...new Set([...prefs.hiddenJobs, rec.jobId])];
    savePrefs();
    message(`${rec.name} is removed here. It’s still in your astrometry.net account (and shows in your other browsers); delete it there to remove it for good.`);
  }
  renderList();
  drawOutlines();
}

// The panel keeps one line about the pictures; the list and the key are in
// the Your images window (Manage), so the panel stays short however many there are.
function renderSummary() {
  const box = $('#image-summary');
  if (!box) return;
  const n = images.length;
  const pictures = images.filter((r) => r.blob).length;
  const shown = images.filter((r) => r.blob && r.shown && !r.solving).length;
  const solving = images.filter((r) => r.solving).length;
  const outlinesOnly = n - pictures;
  $('#image-manage').textContent = n ? `Manage (${n})…` : 'Manage…';
  $('#image-none').hidden = n > 0;
  if (!n) {
    box.textContent = localSolveEnabled()
      ? 'Any picture: FITS, XISF, JPEG or PNG. Pictures without a plate solution are solved for you, on this device when the star catalogue is downloaded, otherwise online.'
      : prefs.key
      ? 'Plate-solved FITS or XISF, a JPEG or PNG with AVM coordinates, or any picture: astrometry.net solves it with your key.'
      : 'Plate-solved FITS or XISF, or a JPEG or PNG with AVM coordinates. To have other pictures solved, add your astrometry.net key under Manage.';
    return;
  }
  const placed = pictures - solving;
  const parts = [`${placed} picture${placed === 1 ? '' : 's'}${placed && shown < placed ? `, ${shown} shown` : ''}`];
  if (solving) parts.push(`${solving} being solved`);
  if (outlinesOnly) parts.push(`${outlinesOnly} outline${outlinesOnly === 1 ? '' : 's'} from your astrometry.net account`);
  box.textContent = `${parts.join(', ')}.`;
}

function closeWindow() {
  const dlg = $('#images-dialog');
  if (dlg?.open) dlg.close();
}

function setupWindow(input) {
  const dlg = $('#images-dialog');
  $('#image-manage').addEventListener('click', () => { renderList(); dlg.showModal(); });
  setupLocalSolve();
  $('#images-close').addEventListener('click', closeWindow);
  $('#images-done').addEventListener('click', closeWindow);
  // A click on the dimmed sky around the window closes it.
  dlg.addEventListener('click', (e) => { if (e.target === dlg) closeWindow(); });
  // The progress card shows over the sky, so the window closes first.
  $('#images-add').addEventListener('click', () => { closeWindow(); input.click(); });
}

const pictureWatchers = [];
/** Called whenever the pictures change (added, solved, removed). */
export function onPicturesChanged(fn) { pictureWatchers.push(fn); }

/**
 * Plate solutions of the pictures with these file names, for the folder's
 * solutions file: { name (lower case): { header, by } }. Only solved ones.
 */
export function pictureSolutions(names) {
  const want = new Set([...names].map((n) => n.toLowerCase()));
  const out = {};
  for (const r of images) {
    const n = String(r.fileName || '').toLowerCase();
    if (!want.has(n) || !r.solution || r.solving || !r.wcs) continue;
    const header = {};
    for (const [k, v] of Object.entries(r.solution)) if (/^(CTYPE|CRVAL|CRPIX|CD\d_\d|CDELT|CROTA|PC\d_\d|A_|B_|AP_|BP_|IMAGE[WH]|EQUINOX|RADESYS|LONPOLE|LATPOLE)/.test(k)) header[k] = v;
    out[n] = { header, by: r.solvedBy || (r.jobId ? 'astrometry.net' : 'file') };
  }
  return out;
}

/** Every solved picture, for What I've imaged: name, file name, centre, angle, size and corners. */
export function solvedPictures() {
  return images.filter((r) => r.wcs && r.w && !r.solving).map((r) => {
    const f = frameOf(r);
    return { id: r.id, name: r.name, fileName: r.fileName, ra: f.ra, dec: f.dec, angle: f.pa, w: f.width, h: f.height, corners: r.corners || placeOf(r.wcs, r.w, r.h).corners, added: r.added };
  });
}

function renderList() {
  for (const fn of pictureWatchers) { try { fn(); } catch { /* a watcher's own problem */ } }
  renderSummary();
  const list = $('#image-list');
  if (!list) return;
  list.hidden = !images.length;
  list.replaceChildren(...images.map((rec) => {
    const goButton = el('button', {
      type: 'button', class: 'ghost small', title: `Go to ${rec.name} on the sky`, 'aria-label': `Go to ${rec.name}`,
      onclick: () => {
        if (rec.blob && !rec.shown) { rec.shown = true; saveImage(rec); renderList(); }
        closeWindow();
        if (Number.isFinite(rec.ra)) goTo(rec.ra, rec.dec, (rec.fov || 1) * 1.3);
        skyMoved();
      },
    }, 'Go to');
    const removeButton = el('button', {
      type: 'button', class: 'ghost small', title: `Remove ${rec.name} from this browser`, 'aria-label': `Remove ${rec.name}`,
      onclick: () => removeImage(rec),
    }, '✕');
    if (rec.solving) {
      return el('li', { class: 'solving', title: `${rec.name}: astrometry.net is still working out where it is. It goes on the sky by itself once it’s found.` },
        el('span', { class: 'image-name' }, el('span', { class: 'solving-mark', 'aria-hidden': 'true' }), el('span', {}, rec.name)),
        el('span', { class: 'hint outline-note' }, 'solving…'),
        removeButton);
    }
    if (!rec.blob) {
      return el('li', { class: 'outline-only', title: `${rec.name}: solved in your astrometry.net account. Add the file (${rec.fileName}) to see the picture here.` },
        el('span', { class: 'image-name' }, el('span', { class: 'outline-mark', 'aria-hidden': 'true' }), el('span', {}, rec.name)),
        el('span', { class: 'hint outline-note' }, 'outline'),
        goButton, removeButton);
    }
    const opacity = el('input', {
      type: 'range', min: '0.1', max: '1', step: '0.05', value: String(rec.opacity),
      'aria-label': `How strongly ${rec.name} shows over the sky`, title: 'How strongly it shows over the sky',
      disabled: !rec.shown,
      oninput: (e) => setOpacity(rec, Number(e.target.value)),
      onchange: () => saveImage(rec),
    });
    return el('li', { class: rec.shown ? '' : 'off' },
      el('label', { class: 'image-name', title: rec.size ? `${rec.name} · ${rec.size} pixels${rec.solvedBy === 'steersman' ? ' · solved by Steersman' : rec.jobId ? ' · solved by astrometry.net' : ''}` : rec.name },
        el('input', {
          type: 'checkbox', checked: rec.shown, 'aria-label': `Show ${rec.name}`,
          onchange: (e) => { rec.shown = e.target.checked; saveImage(rec); refreshVisible(); renderList(); },
        }),
        el('span', {}, rec.name)),
      opacity, goButton, removeButton);
  }));
}

/** Show a newly read or solved picture and go to it. */
async function addRecord(rec) {
  images.push(rec);
  await saveImage(rec);
  renderList();
  drawOutlines();
  if (Number.isFinite(rec.ra)) goTo(rec.ra, rec.dec, (rec.fov || 1) * 1.3);
  refreshVisible();
  skyMoved();
}

async function addFile(file, count) {
  popStart(file.name, count);
  // Let the card show before the (sometimes long) read.
  await wait(30);
  const read = await readImageFile(file);
  const thumb = URL.createObjectURL(read.blob);
  try {
    const base = { id: newId(), shown: true, opacity: 1, added: Date.now(), ...read };
    delete base.solveCopy;
    delete base.pcl;
    delete base.shrink;
    delete base.place;
    if (read.wcs || read.avm) {
      popStep(1, { thumb });
      await addRecord(read.wcs ? { ...base, ...placeOf(read.wcs, read.w, read.h) } : { ...base, ra: read.avm.ra, dec: read.avm.dec, fov: read.avm.fov });
      message('');
      popDone();
      return;
    }
    // Already solved in the account (from another browser): attach the picture, no new solve.
    const known = outlineFor(file.name);
    if (known) {
      popStep(1, { thumb });
      await attachPicture(known, read);
      renderList();
      drawOutlines();
      goTo(known.ra, known.dec, known.fov * 1.3);
      refreshVisible();
      message('');
      popDone();
      return;
    }
    if (!read.pcl && localSolveEnabled()) {
      popStep(1, { solving: true, thumb });
      const rec = { ...base, wcs: null };
      const by = await solveNewWay(rec, await read.solveCopy(), read, (who) => { popStep(who === 'device' ? 1 : 2, { solving: true }); });
      if (!by) throw new Error(`${file.name} couldn’t be found on the sky by any of the plate solvers (this device, Steersman and SkySolver). Very small, very faint or heavily processed pictures can be hard to solve; a single sub often works.`);
      popStep(3, { solving: true });
      goTo(rec.ra, rec.dec, (rec.fov || 1) * 1.3);
      refreshVisible();
      skyMoved();
      message(`${rec.name} was solved ${by === 'this device' ? 'on this device' : `by ${by}`}.`);
      popDone();
      return;
    }
    if (read.pcl) throw new Error(`${file.name} keeps its plate solution only in PixInsight’s own form. Save it as FITS from PixInsight, which writes the solution as FITS keywords${prefs.key ? '' : ', or add your astrometry.net key under Your images → Manage to have it solved there'}.`);
    if (!prefs.key) throw new Error(`${file.name} ${NO_SOLUTION_NO_KEY}`);
    popStep(1, { solving: true, thumb });
    const copy = await read.solveCopy();
    const [hint, ...next] = await searchesFor(read, file.name);
    let subid;
    try { subid = await submit(copy, file.name, hint); } catch (err) {
      if (/doesn’t know that key/.test(err.message)) throw err;
      // astrometry.net is down: the backup solver instead.
      popStep(2, { solving: true });
      const rec = { ...base, wcs: null };
      let placed = false;
      try { placed = await solveWithSteersman(rec, copy); } catch { /* reported below */ }
      if (!placed) throw err;
      popStep(3, { solving: true });
      goTo(rec.ra, rec.dec, (rec.fov || 1) * 1.3);
      refreshVisible();
      skyMoved();
      message(`astrometry.net couldn’t be reached, so ${rec.name} was solved by Steersman instead.`);
      popDone();
      return;
    }
    // Kept as "solving" from here on, so it isn't lost if the page is closed.
    const rec = { ...base, wcs: null, solving: { subid, jobId: null, hint: !!hint, next, started: Date.now() }, ...(next.length ? { solveBlob: copy } : {}) };
    images.push(rec);
    await saveImage(rec);
    renderList();
    popStep(2, { solving: true });
    watched.add(rec.id);
    let backup = '';
    try {
      const start = Date.now();
      let errors = 0;
      let triedBackup = false;
      // astrometry.net down, slow to start or not finding it: try Steersman once.
      const tryBackup = async () => {
        if (triedBackup) return false;
        triedBackup = true;
        try { return await solveWithSteersman(rec, copy); } catch { return false; }
      };
      for (;;) {
        await wait(5000);
        if (!images.includes(rec)) { popClose(); return; } // removed meanwhile
        if (!rec.solving) break; // placed meanwhile
        if (!rec.solving.jobId && Date.now() - start > ANET_START_MS && await tryBackup()) {
          backup = `astrometry.net hadn’t started on ${rec.name}, so it was solved by Steersman instead.`;
          break;
        }
        if (Date.now() - start > SOLVE_TIMEOUT_MS) {
          popLater(`astrometry.net is taking a long time over ${file.name}. It’s in Your images as “solving”, and goes on the sky by itself once it’s found (while the planner is open, now or later).`);
          return;
        }
        let result;
        try { result = await checkSolving(rec); errors = 0; } catch (err) {
          if (++errors < 4) continue;
          if (await tryBackup()) { backup = `astrometry.net stopped answering, so ${rec.name} was solved by Steersman instead.`; break; }
          popLater(`${err.message} ${file.name} stays in Your images as “solving” and is checked again later.`);
          return;
        }
        if (result === 'waiting') continue;
        if (result === 'failed') {
          const failure = rec.solving.failure;
          if (await tryBackup()) { backup = `astrometry.net couldn’t find ${rec.name}, but Steersman did.`; break; }
          dropSolving(rec);
          throw new Error(failure);
        }
        break;
      }
    } finally {
      watched.delete(rec.id);
      watchPending();
    }
    popStep(3, { solving: true });
    goTo(rec.ra, rec.dec, (rec.fov || 1) * 1.3);
    refreshVisible();
    skyMoved();
    message(backup);
    popDone();
  } finally {
    // The card keeps its own copy of the address until it closes.
    setTimeout(() => URL.revokeObjectURL(thumb), 60000);
  }
}

async function addFiles(files) {
  message('');
  for (const [i, file] of files.entries()) {
    try {
      await addFile(file, files.length > 1 ? `${i + 1} of ${files.length}` : '');
    } catch (err) {
      const text = err instanceof RangeError || /memory|allocation/i.test(String(err)) ? `${file.name} is too big for this browser to read.` : (err.message || String(err));
      message(text);
      popFail(text);
      return;
    }
  }
}

// ---- a whole folder of finished pictures (What I've imaged) ---------------------
// Quietly, one after another: no card per picture and the sky isn't moved.
// Pictures already here (solved or being solved) are skipped, so picking the
// folder again carries on where it stopped. Pictures in the folder's solutions
// file (solved before on any device) aren't solved again. The rest go to
// Steersman (no key needed, keeps nothing); those it can't place go to
// astrometry.net if there's a key, at most a few at once to be kind to the
// free service.

export const FOLDER_PICTURE_MAX = 150 * 1024 * 1024;
const FOLDER_IN_FLIGHT = 4;

/**
 * Adds finished pictures from a folder to Your images. progress({ done, total, added, skipped, failed, waiting, retrying })
 * is called as it goes. solutions: the folder's saved ones, { name (lower case): { header } }.
 * Resolves with { added, attached, fromFolder, skipped, tooBig: [names], failed: [{ name, why, kind }], stopped, solving, placed }.
 * kind: 'busy' (the solver down or overloaded; worth trying later), 'notfound', 'key', 'unreadable' or 'other'.
 * Pictures that failed because the solver was busy are tried once more at the end.
 */
export async function addPictureFolder(files, progress = () => {}, { solutions = {} } = {}) {
  const out = { added: 0, attached: 0, fromFolder: 0, skipped: 0, failed: [], tooBig: [], stopped: false };
  // Solved before, on any device, and kept in the folder's solutions file: no solving at all.
  const fromFile = [];
  const rest = [];
  for (const f of files) {
    const known = solutions[f.name.toLowerCase()];
    if (known?.header && !images.some((r) => sameFile(r.fileName, f.name) && r.blob && r.wcs)) fromFile.push([f, known]);
    else rest.push(f);
  }
  for (const [f, known] of fromFile) {
    try {
      const read = await readImageFile(f);
      const wcs = wcsForPicture(known.header, read.w, read.h);
      if (!wcs) throw new Error('its saved plate solution couldn’t be read');
      const old = images.find((r) => sameFile(r.fileName, f.name));
      if (old) {
        // An outline from the account, or a picture still being solved: the saved solution wins.
        if (old.solving?.jobId) hiddenJob(old.solving.jobId);
        delete old.solving; delete old.solveBlob;
        Object.assign(old, { blob: read.blob, format: read.format, w: read.w, h: read.h, size: read.size, shown: true, wcs, solution: known.header, ...placeOf(wcs, read.w, read.h) });
        await saveImage(old);
      } else {
        const rec = { id: newId(), shown: true, opacity: 1, added: Date.now(), ...read, wcs, solution: known.header, solvedBy: known.by || 'folder', ...placeOf(wcs, read.w, read.h) };
        for (const k of ['solveCopy', 'pcl', 'shrink', 'place', 'avm']) delete rec[k];
        images.push(rec);
        await saveImage(rec);
      }
      out.fromFolder++;
    } catch (err) {
      rest.push(f); // solve it again instead
    }
  }
  if (fromFile.length) { renderList(); drawOutlines(); refreshVisible(); }
  files = rest;
  // Pictures solved from other devices first, so they aren't sent to be solved again.
  await syncAccount().catch(() => {});
  const todo = [];
  const attach = [];
  for (const f of files) {
    if (outlineFor(f.name)) attach.push(f);
    else if (images.some((r) => sameFile(r.fileName, f.name) && (r.wcs || r.solving || Number.isFinite(r.ra)))) out.skipped++;
    else if (f.size > FOLDER_PICTURE_MAX) out.tooBig.push(f.name);
    else todo.push(f);
  }
  // Solved already (on another device, with the same key): just the picture, no solving.
  for (const f of attach) {
    try {
      const known = outlineFor(f.name);
      if (known) { await attachPicture(known, await readImageFile(f)); out.attached++; }
    } catch (err) {
      out.failed.push({ name: f.name, why: err.message || String(err), kind: err instanceof RangeError ? 'unreadable' : 'other' });
    }
    progress({ done: 0, total: todo.length, added: out.added, attached: out.attached, skipped: out.skipped, failed: out.failed.length });
  }
  if (attach.length) { renderList(); drawOutlines(); refreshVisible(); }
  const total = todo.length;
  let done = 0;
  let retrying = false;
  const tell = (waiting = false) => progress({ done, total, added: out.added, skipped: out.skipped, failed: out.failed.length, waiting, retrying });
  const attachFailed = out.failed;
  const kindOf = (err, why) => (err instanceof RangeError || /memory|allocation|couldn’t be opened|too big/i.test(why) ? 'unreadable'
    : /doesn’t know that key/.test(why) ? 'key'
      : /couldn’t find where/.test(why) ? 'notfound'
        : /can’t be reached|connection|answered with an error \(5\d\d\)|busy|timed? ?out/i.test(why) ? 'busy' : 'other');
  const addOne = async (file) => {
    // Wait while astrometry.net has its share already.
    while (images.filter((r) => r.solving && Date.now() - r.solving.started < 20 * 60 * 1000).length >= FOLDER_IN_FLIGHT) {
      tell(true);
      await wait(5000);
      await checkPending();
    }
    const read = await readImageFile(file);
    const base = { id: newId(), shown: true, opacity: 1, added: Date.now(), ...read };
    for (const k of ['solveCopy', 'pcl', 'shrink', 'place']) delete base[k];
    if (read.wcs || read.avm) {
      const rec = read.wcs ? { ...base, ...placeOf(read.wcs, read.w, read.h) } : { ...base, ra: read.avm.ra, dec: read.avm.dec, fov: read.avm.fov };
      images.push(rec);
      await saveImage(rec);
      return;
    }
    const copy = await read.solveCopy();
    const rec0 = { ...base, wcs: null };
    let steersErr = null;
    if (localSolveEnabled()) {
      // The new way: this device, then Steersman, then SkySolver.
      try {
        const by = await solveNewWay(rec0, copy, read);
        if (by) { out.by = out.by || {}; out.by[by] = (out.by[by] || 0) + 1; return; }
        steersErr = new Error('None of the plate solvers (this device, Steersman and SkySolver) could find where this picture is on the sky');
      } catch (err) { steersErr = err; }
    } else {
      // Steersman first: no key needed, and it keeps nothing.
      try { if (await solveWithSteersman(rec0, copy)) return; } catch (err) { steersErr = err; }
    }
    // Not found (or Steersman down): astrometry.net, if there's a key for it.
    if (!prefs.key) throw steersErr || new Error('Steersman couldn’t find where this picture is on the sky');
    const [hint, ...next] = await searchesFor(read, file.name);
    const subid = await submit(copy, file.name, hint);
    if (subid != null) {
      const rec = { ...base, wcs: null, solving: { subid, jobId: null, hint: !!hint, next, started: Date.now() }, ...(next.length ? { solveBlob: copy } : {}) };
      images.push(rec);
      await saveImage(rec);
    }
  };
  const run = async (list) => {
    const failed = [];
    let downInARow = 0;
    for (const file of list) {
      tell();
      try {
        await addOne(file);
        out.added++;
        downInARow = 0;
      } catch (err) {
        const why = err.message || String(err);
        const kind = kindOf(err, why);
        failed.push({ name: file.name, why, kind, file });
        if (kind === 'key') { out.stopped = true; break; }
        // astrometry.net down and the backup solver not finding them either: stop, rather than fail every picture.
        downInARow = kind === 'busy' ? downInARow + 1 : 0;
        if (downInARow >= 3) { out.stopped = true; break; }
      }
      done++;
      renderList();
      drawOutlines();
      refreshVisible();
    }
    return failed;
  };
  let failed = await run(todo);
  // astrometry.net was busy for some: give it a minute, then once more.
  const busy = failed.filter((f) => f.kind === 'busy');
  if (busy.length && !out.stopped) {
    retrying = true;
    tell(true);
    await wait(60 * 1000);
    done -= busy.length;
    const again = await run(busy.map((f) => f.file));
    failed = [...failed.filter((f) => f.kind !== 'busy'), ...again];
  }
  out.failed = [...attachFailed, ...failed.map(({ name, why, kind }) => ({ name, why, kind }))];
  if (out.stopped) {
    const tried = new Set([...todo.slice(0, done).map((f) => f.name), ...out.failed.map((f) => f.name)]);
    out.notTried = todo.filter((f) => !tried.has(f.name)).length;
  }
  const names = new Set(todo.map((f) => f.name.toLowerCase()));
  const mine = images.filter((r) => names.has(String(r.fileName).toLowerCase()));
  out.solving = mine.filter((r) => r.solving).length;
  out.placed = mine.filter((r) => !r.solving).length;
  watchPending();
  tell();
  return out;
}

// A picture solved from another browser shows here as an outline until its file is added.
const outlineFor = (name) => images.find((r) => r.jobId && r.solution && !r.blob && sameFile(r.fileName, name));
/** Puts the picture itself into an outline from the account: no new solve. */
async function attachPicture(known, read) {
  Object.assign(known, { blob: read.blob, format: read.format, w: read.w, h: read.h, size: read.size, shown: true });
  known.wcs = wcsForPicture(known.solution, read.w, read.h);
  Object.assign(known, placeOf(known.wcs, read.w, read.h));
  await saveImage(known);
}

// ---- pictures for the planner's import ----------------------------------------
// Import → From pictures: one picture (a sub, or a finished panel) per panel of
// a mosaic. Each is added to Your images as usual (solved by astrometry.net if it
// has no plate solution), then the planner rebuilds the mosaic from where they are.

/** Where a placed picture is: centre, the angle of its top (east of north), and its size in degrees. */
function frameOf(rec) {
  const cx = (rec.w + 1) / 2;
  const cy = (rec.h + 1) / 2;
  const c = pixelToSky(rec.wcs, cx, cy);
  const up = pixelToSky(rec.wcs, cx, cy + rec.h / 4);
  const fp = wcsFootprint(rec.wcs, rec.w, rec.h);
  return { ra: c.ra, dec: c.dec, pa: bearing(c.ra, c.dec, up.ra, up.dec), width: fp.width, height: fp.height, name: rec.name, fileName: rec.fileName };
}

/**
 * Adds the files to Your images (any already there with a solution are used as
 * they are) and returns where each one is. failed: "name: why" for the rest,
 * including any astrometry.net is still solving.
 */
export async function placePictures(files) {
  message('');
  const placed = [];
  const failed = [];
  for (const [i, file] of files.entries()) {
    let rec = images.find((r) => r.wcs && r.w && sameFile(r.fileName, file.name));
    if (!rec) {
      const before = new Set(images);
      try {
        await addFile(file, files.length > 1 ? `${i + 1} of ${files.length}` : '');
      } catch (err) {
        const text = err instanceof RangeError || /memory|allocation/i.test(String(err)) ? `${file.name} is too big for this browser to read.` : (err.message || String(err));
        popFail(text);
        failed.push(text);
        continue;
      }
      rec = images.find((r) => !before.has(r) && sameFile(r.fileName, file.name)) || images.find((r) => r.wcs && r.w && sameFile(r.fileName, file.name));
    }
    if (rec?.wcs && rec.w) placed.push(frameOf(rec));
    else if (rec?.solving) failed.push(`${file.name} is still being solved by astrometry.net`);
    else failed.push(`${file.name} has no position that can be used (its AVM gives no angle)`);
  }
  return { placed, failed };
}

/** Names guessed from a picture's file name, for naming the target. */
export const namesFromPicture = (fileName) => namesFromFile(fileName);

function setupKey() {
  const input = $('#anet-key');
  const box = $('#anet');
  input.value = prefs.key;
  if (prefs.key) box.open = false;
  status(prefs.key || localSolveEnabled() ? '' : 'No key: only pictures with a plate solution of their own can be added.');
  input.addEventListener('change', () => {
    prefs.key = input.value.trim();
    session = null;
    savePrefs();
    renderSummary();
    if (prefs.key) syncAccount();
    else status('Key removed. Pictures already added stay.');
  });
}

/** Set up the Your images list. goTo(ra, dec, fov) moves the view without moving a target. */
export async function setupMyImages({ aladinLib, goTo: go, rigFields: fields, rigScales: scales, rigNames: names, findPlace: find, picturesOn: on = true }) {
  picturesOn = on;
  A = aladinLib;
  goTo = go;
  if (fields) rigFields = fields;
  if (scales) rigScales = scales;
  if (names) rigNames = names;
  if (find) findPlace = find;
  loadPrefs();
  const input = $('#image-file');
  $('#image-add').addEventListener('click', () => input.click());
  setupWindow(input);
  input.addEventListener('change', () => { const files = [...input.files]; input.value = ''; addFiles(files); });
  setupKey();
  try {
    images = (await withStore('readonly', (s) => s.getAll())) || [];
    images.sort((a, b) => a.added - b.added);
    // Images added before outlines were kept: work out their corners now.
    for (const rec of images) if (rec.wcs && !rec.corners && rec.w) Object.assign(rec, placeOf(rec.wcs, rec.w, rec.h));
    // The old default was 85 %: pictures still at it become fully opaque (the slider still sets any other).
    for (const rec of images) if (rec.opacity === 0.85) { rec.opacity = 1; saveImage(rec); }
  } catch { images = []; }
  renderList();
  if (aladin) { drawOutlines(); refreshVisible(); }
  if (prefs.key) syncAccount();
  if (prefs.key) checkPending();
}

/** Once the sky view is running: draw outlines and the pictures near the view. */
export function attachSky(view) {
  aladin = view;
  drawOutlines();
  refreshVisible();
}
