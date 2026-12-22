// "Your images": your own pictures laid over the sky.
//
// A picture with a plate solution of its own (FITS or XISF header, AVM in a
// JPEG/PNG, or an ASTAP .wcs file picked with it) is read in the browser and
// nothing leaves the computer. A picture without one is solved on this device
// when the star catalogue is downloaded (astrometry.net in WebAssembly, see
// localsolver.js), otherwise online: a copy at most 2048 pixels across goes to
// Steersman (through the planner's small relay, since it sends no CORS headers),
// then to SkySolver. Neither needs a key, and both say they keep nothing.
//
// Pictures are kept in this browser's IndexedDB (not in the planner's save file).

import { readFits, readXisf, wcsFromHeader, wcsForPicture, wcsFootprint, pixelToSky, stretchToRgba } from './fits.js';
import { namesFromFile, headerPlace } from './solvehints.js';
import { wcsFileHeader } from './wcsfile.js';
import { SOLUTIONS_FILE, picturesIn, folderNameOf, noteFolderPictures, removeFolder, folderNamed } from './folders.js';
import { bearing } from './mosaic.js';
import { catalogueStatus, solveLocally, downloadCatalogue, removeCatalogue, removeSmallFields, rigsNeedingSmallFields, CATALOGUE_BYTES, SMALL_FIELDS_BYTES, warmUpSolver } from './localsolver.js';

const DB_NAME = 'astro-mosaic-planner-images';
const STORE = 'images';
const PREFS_KEY = 'asiair-mosaic-planner.images';
const MAX_PICTURE_BYTES = 60e6;
const MAX_SIDE = 2048;
const RELAY = 'https://astro-plate-solve-relay.dgsgc.workers.dev';
const OUTLINE = '#3bb3a1';

let A = null;
let aladin = null;
let goTo = () => {};
let rigFields = () => [];
let rigScales = () => [];
let rigNames = () => [];
let images = [];
const urls = new Map();
const onSky = new Set(); // ids of pictures drawn just now
let outlines = null;
let outlineNames = null;
let prefs = {};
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

const saveImage = (rec) => (rec.virtual ? Promise.resolve() : withStore('readwrite', (s) => s.put(rec))).catch(() => message('This browser wouldn’t keep the image (private browsing, or storage full): it’s shown until the page is closed.'));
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

/** A canvas as a file: PNG for our own renderings, JPEG for photos. */
const canvasBlob = (canvas, type, quality) => new Promise((resolve) => canvas.toBlob(resolve, type, quality));

/**
 * A picture shrunk to w × h, halving it step by step. Shrunk in one go, a
 * browser picks pixels rather than averaging them, so faint stars vanish
 * (Safari kept 202 of a mosaic's 662) and the solvers can't find the field.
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
      // What to solve if it has no solution: the same picture as a JPEG.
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
    // No coordinates in it: keep a copy at most 2048 pixels across, the copy that's solved.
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

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- Steersman, the first online solver --------------------------------------------

/**
 * A Steersman solution as a small FITS-style header (what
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
      if (!header) throw new Error('Steersman’s plate solution couldn’t be read.');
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
  if (!wcs) throw new Error('Steersman’s plate solution couldn’t be read.');
  Object.assign(rec, { wcs, solution, solvedBy: 'steersman', ...placeOf(wcs, rec.w, rec.h) });
  delete rec.solving;
  delete rec.solveBlob;
  if (!images.includes(rec)) images.push(rec);
  await saveImage(rec);
  renderList();
  drawOutlines();
  return true;
}

// ---- SkySolver: the second online solver ------------------------------------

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
 * Solving a picture: this device (when the star catalogue is here), then
 * Steersman, then SkySolver. No key, and only the
 * online solvers see the picture. Returns who placed it, or null.
 */
async function solvePicture(rec, copy, read, step = () => {}) {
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

// ---- solving on this device ----------------------------------------------------

/** True when this browser has the star catalogue. */
async function canSolveOnDevice() {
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
  // Where it probably is: the mount's position in a FITS header, else the object in
  // the file name ("NGC 7000 20 panel.jpg"), from the planner's own lists (offline).
  let place = read.place && Number.isFinite(read.place.ra) ? read.place : null;
  if (!place && findPlace) {
    // Each name, then with words dropped from the end ("M13 RGB final" → "M13").
    const asks = [];
    for (const name of namesFromFile(rec.fileName || '')) {
      const words = name.split(/\s+/);
      for (let n = words.length; n >= 1; n--) asks.push(words.slice(0, n).join(' '));
    }
    for (const ask of [...new Set(asks)].slice(0, 12)) {
      try { place = await findPlace(ask); } catch { place = null; }
      if (place && Number.isFinite(place.ra)) break;
      place = null;
    }
  }
  const near = place ? { ra: place.ra, dec: place.dec, radius: 15 } : {};
  const scaled = scales.length && read.shrink > 0 && read.w
    ? { width: read.w, scaleLow: 0.3 * Math.min(...scales) * read.shrink, scaleHigh: 3 * Math.max(...scales) * read.shrink } : null;
  const tries = [];
  if (scaled) tries.push({ hints: { ...scaled, ...near }, timeLimit: 10 });
  if (place) tries.push({ hints: { ...near }, timeLimit: 20 });
  tries.push({ hints: {}, timeLimit: 60 });
  for (const t of tries) {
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

/** The "Solving on this device" part of Your images → Manage. */
function setupLocalSolve() {
  const get = $('#catalogue-get'), remove = $('#catalogue-remove'), status = $('#catalogue-status');
  const mb = (b) => `${Math.round(b / 1e6)} MB`;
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
    // Pictures here are drawn themselves; one whose file isn't in this browser
    // (solved in an astrometry.net account before, or its file not added) gets an edge.
    if (!rec.blob) {
      const shape = A.polygon(rec.corners, { color: OUTLINE, lineWidth: 1 });
      shape.isInStroke = () => false; // no hover highlight
      outlines.add(shape);
    }
    // The name just inside the picture's top-left corner (unless names are hidden,
    // in Manage or in What I've imaged).
    if (!namesOn || prefs.hideNames) continue;
    const [c0, , , c3] = rec.corners;
    outlineNames.addSources([A.source(c0[0] + (c3[0] - c0[0]) * 0.04, c0[1] + (c3[1] - c0[1]) * 0.04, { name: rec.name })]);
  }
}

// ---- the progress card over the sky ---------------------------------------------
// Shows what's happening while a picture is read and solved: solving can take
// a minute, and the list's status line is easy to miss.

// Solved on this device, else sent to Steersman or SkySolver.
const SOLVE_STEPS = ['Reading the picture', 'Solving it on this device', 'Trying the online solvers', 'Placing it on the sky'];
const LOCAL_STEPS = ['Reading the picture', 'Placing it on the sky'];
const pop = { steps: LOCAL_STEPS, step: 0, name: '', count: '', thumb: null, since: 0, clock: 0, showTimer: 0, hideTimer: 0, dismissed: false, error: '', later: false };

function popRender() {
  const box = $('#solve-pop');
  if (!box) return;
  const solving = pop.steps === SOLVE_STEPS;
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
    !pop.error && !done && solving ? el('p', { class: 'solve-pop-note' }, 'Usually under a minute. You can keep using the planner meanwhile.') : null,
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
  if (solving && pop.steps !== SOLVE_STEPS) { pop.steps = SOLVE_STEPS; popOpen(); }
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
  renderList();
  drawOutlines();
}

// The panel keeps one line about the pictures; the list and the solving settings are in
// the Your images window (Manage), so the panel stays short however many there are.
function renderSummary() {
  const box = $('#image-summary');
  if (!box) return;
  const n = images.length;
  const pictures = images.filter((r) => r.blob).length;
  const shown = images.filter((r) => r.blob && r.shown && !r.solving).length;
  const outlinesOnly = n - pictures;
  // The folded card's heading shows how many.
  box.dataset.count = n ? `${n} picture${n === 1 ? '' : 's'}` : '';
  const current = document.querySelector('[data-fold-current="images"]');
  if (current && $('#images-card')?.classList.contains('folded')) current.textContent = box.dataset.count;
  $('#image-manage').textContent = n ? `Manage (${n})…` : 'Manage…';
  $('#image-none').hidden = n > 0;
  if (!n) {
    box.textContent = 'Any picture: FITS, XISF, JPEG or PNG. Pictures without a plate solution are solved for you, on this device when the star catalogue is downloaded, otherwise online.';
    return;
  }
  const placed = pictures;
  const parts = [`${placed} picture${placed === 1 ? '' : 's'}${placed && shown < placed ? `, ${shown} shown` : ''}`];
  if (outlinesOnly) parts.push(`${outlinesOnly} outline${outlinesOnly === 1 ? '' : 's'} without the picture`);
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
/** A file, or a stand-in that opens one when asked (a folder in the Apple or Android app). */
const asFile = async (f) => (typeof f.open === 'function' ? f.open() : f);

const SOLUTION_KEYS = /^(CTYPE|CRVAL|CRPIX|CD\d_\d|CDELT|CROTA|PC\d_\d|A_|B_|AP_|BP_|IMAGE[WH]|EQUINOX|RADESYS|LONPOLE|LATPOLE)/;
const trimmedSolution = (solution) => Object.fromEntries(Object.entries(solution).filter(([k]) => SOLUTION_KEYS.test(k)));

export function pictureSolutions(names) {
  const want = new Set([...names].map((n) => n.toLowerCase()));
  const out = {};
  for (const r of images) {
    const n = String(r.fileName || '').toLowerCase();
    if (!want.has(n) || !r.solution || r.solving || !r.wcs) continue;
    out[n] = { header: trimmedSolution(r.solution), by: r.solvedBy || (r.jobId ? 'astrometry.net' : 'file') };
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

const SOLVED_BY = { steersman: 'Steersman', skysolver: 'SkySolver', 'this device': 'this device', astap: 'ASTAP' };
const solvedByText = (rec) => (SOLVED_BY[rec.solvedBy] ? ` · solved by ${SOLVED_BY[rec.solvedBy]}` : rec.jobId ? ' · solved by astrometry.net' : '');

function renderList() {
  for (const fn of pictureWatchers) { try { fn(); } catch { /* a watcher's own problem */ } }
  const namesRow = $('#image-names-row');
  if (namesRow) namesRow.hidden = !images.length;
  renderSummary();
  const list = $('#image-list');
  if (!list) return;
  // A folder's pictures are one row in the folder list, however many there are.
  const single = images.filter((r) => !r.folder);
  list.hidden = !single.length;
  list.replaceChildren(...single.map((rec) => {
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
    if (!rec.blob) {
      return el('li', { class: 'outline-only', title: `${rec.name}: solved before, but the picture isn’t in this browser. Add the file (${rec.fileName}) to see it here.` },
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
      el('label', { class: 'image-name', title: rec.size ? `${rec.name} · ${rec.size} pixels${solvedByText(rec)}` : rec.name },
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

async function addFile(file, count, wcsText = '', bulk = false) {
  popStart(file.name, count);
  // Let the card show before the (sometimes long) read.
  await wait(30);
  const read = await readImageFile(file);
  // The same picture again (same name and size, already placed): no second copy, no new solve.
  const twin = images.find((r) => r.blob && sameFile(r.fileName, file.name) && r.w === read.w && r.h === read.h && Number.isFinite(r.ra));
  if (twin) {
    popClose();
    if (!twin.shown) { twin.shown = true; saveImage(twin); renderList(); refreshVisible(); }
    goTo(twin.ra, twin.dec, (twin.fov || 1) * 1.3);
    skyMoved();
    if (!bulk) message(`${twin.name} is already here, so it wasn’t added again. To replace it (a new edit, say), remove it in Manage first.`);
    return 'twin';
  }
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
    // An outline already here (solved in an astrometry.net account before): attach the picture, no new solve.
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
    // Solved by ASTAP: its .wcs file was picked with the picture.
    if (wcsText) {
      const header = wcsFileHeader(wcsText);
      const wcs = header && wcsForPicture(header, read.w, read.h);
      if (!wcs) throw new Error(`The .wcs file picked with ${file.name} couldn’t be read as a plate solution.`);
      popStep(1, { thumb });
      await addRecord({ ...base, wcs, solution: header, solvedBy: 'astap', ...placeOf(wcs, read.w, read.h) });
      message('');
      popDone();
      return;
    }
    if (read.pcl) throw new Error(`${file.name} keeps its plate solution only in PixInsight’s own form. Save it as FITS from PixInsight, which writes the solution as FITS keywords.`);
    popStep(1, { solving: true, thumb });
    const rec = { ...base, wcs: null };
    const by = await solvePicture(rec, await read.solveCopy(), read, (who) => { popStep(who === 'device' ? 1 : 2, { solving: true }); });
    if (!by) throw new Error(`${file.name} couldn’t be found on the sky by any of the plate solvers (this device, Steersman and SkySolver). Very small, very faint or heavily processed pictures can be hard to solve; a single sub often works, or plate-solve it in ASTAP and pick its .wcs file with it.`);
    popStep(3, { solving: true });
    goTo(rec.ra, rec.dec, (rec.fov || 1) * 1.3);
    refreshVisible();
    skyMoved();
    message(`${rec.name} was solved ${by === 'this device' ? 'on this device' : `by ${by}`}.`);
    popDone();
  } finally {
    // The card keeps its own copy of the address until it closes.
    setTimeout(() => URL.revokeObjectURL(thumb), 60000);
  }
}

/** .wcs files (from ASTAP) picked with pictures: { picture's name without its ending (lower case): text }. */
async function wcsFilesIn(files) {
  const out = new Map();
  for (const f of files.filter((x) => /\.wcs$/i.test(x.name) && x.size < 200000)) out.set(baseName(f.name).toLowerCase(), await f.text());
  return out;
}

async function addFiles(all) {
  message('');
  const wcsFiles = await wcsFilesIn(all);
  const files = all.filter((f) => !/\.wcs$/i.test(f.name));
  if (!files.length && wcsFiles.size) { message('Pick the picture together with its .wcs file.'); return; }
  // One picture that can't be added doesn't stop the rest (people pick hundreds at once).
  const failed = [];
  const twins = [];
  const bulk = files.length > 1;
  for (const [i, file] of files.entries()) {
    try {
      const got = await addFile(file, bulk ? `${i + 1} of ${files.length}` : '', wcsFiles.get(baseName(file.name).toLowerCase()) || '', bulk);
      if (got === 'twin') twins.push(file.name);
    } catch (err) {
      failed.push(err instanceof RangeError || /memory|allocation/i.test(String(err)) ? `${file.name} is too big for this browser to read.` : (err.message || String(err)));
    }
  }
  const already = !twins.length ? ''
    : twins.length === files.length ? `All ${files.length} pictures are already here, so none were added again.`
      : `${twins.length} of ${files.length} pictures were already here, so they weren’t added again${twins.length <= 3 ? ` (${twins.map(baseName).join(', ')})` : ''}.`;
  if (failed.length) {
    const text = failed.length === 1 ? failed[0] : `${failed.length} of ${files.length} pictures couldn’t be added. The first: ${failed[0]}`;
    message(already ? `${already} ${text}` : text);
    popFail(text);
  } else if (already) message(already);
}

// ---- a whole folder of finished pictures (What I've imaged) ---------------------
// Quietly, one after another: no card per picture and the sky isn't moved.
// Pictures already here are skipped, so picking the folder again carries on
// where it stopped. Pictures in the folder's solutions file (solved before on
// any device) or with an ASTAP .wcs file aren't solved again. The rest are
// solved one at a time: this device, then Steersman, then SkySolver.

export const FOLDER_PICTURE_MAX = 150 * 1024 * 1024;

/**
 * Adds finished pictures from a folder to Your images. progress({ done, total, added, skipped, failed, waiting, retrying })
 * is called as it goes. solutions: the folder's saved ones, { name (lower case): { header } }.
 * Resolves with { added, attached, fromFolder, skipped, tooBig: [names], failed: [{ name, why, kind }], stopped, placed, by }.
 * kind: 'busy' (the online solvers down or overloaded; worth trying later), 'notfound', 'unreadable' or 'other'.
 * Pictures that failed because the solvers were busy are tried once more at the end.
 */
export async function addPictureFolder(files, progress = () => {}, { solutions = {}, folder = '', maxBytes = FOLDER_PICTURE_MAX } = {}) {
  const tag = folder ? { folder } : {};
  const out = { added: 0, attached: 0, fromFolder: 0, skipped: 0, failed: [], tooBig: [], stopped: false };
  // Solved before, on any device, and kept in the folder's solutions file: no solving at all.
  const fromFile = [];
  const rest = [];
  for (const f of files) {
    if (f.size > maxBytes) { out.tooBig.push(f.name); continue; }
    const known = solutions[f.name.toLowerCase()];
    if (known?.header && !images.some((r) => sameFile(r.fileName, f.name) && r.blob && r.wcs)) fromFile.push([f, known]);
    else rest.push(f);
  }
  for (const [f, known] of fromFile) {
    try {
      const read = await readImageFile(await asFile(f));
      const wcs = wcsForPicture(known.header, read.w, read.h);
      if (!wcs) throw new Error('its saved plate solution couldn’t be read');
      const old = images.find((r) => sameFile(r.fileName, f.name));
      if (old) {
        // An outline without its picture: the saved solution wins.
        delete old.solving; delete old.solveBlob;
        if (old.virtual) { delete old.virtual; old.id = newId(); old.added = Date.now(); }
        Object.assign(old, { ...tag, blob: read.blob, format: read.format, w: read.w, h: read.h, size: read.size, shown: true, wcs, solution: known.header, ...placeOf(wcs, read.w, read.h) });
        await saveImage(old);
      } else {
        const rec = { id: newId(), shown: true, opacity: 1, added: Date.now(), ...tag, ...read, wcs, solution: known.header, solvedBy: known.by || 'folder', ...placeOf(wcs, read.w, read.h) };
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
  const todo = [];
  const attach = [];
  for (const f of files) {
    if (outlineFor(f.name)) attach.push(f);
    else if (images.some((r) => sameFile(r.fileName, f.name) && (r.wcs || r.solving || Number.isFinite(r.ra)))) out.skipped++;
    else if (f.size > maxBytes) out.tooBig.push(f.name);
    else todo.push(f);
  }
  // Outlines already here (solved before): just the picture, no solving.
  for (const f of attach) {
    try {
      const known = outlineFor(f.name);
      if (known) { Object.assign(known, tag); await attachPicture(known, await readImageFile(await asFile(f))); out.attached++; }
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
    : /couldn’t find where/.test(why) ? 'notfound'
      : /can’t be reached|connection|answered with an error \(5\d\d\)|busy|timed? ?out/i.test(why) ? 'busy' : 'other');
  const addOne = async (file) => {
    const read = await readImageFile(await asFile(file));
    const base = { id: newId(), shown: true, opacity: 1, added: Date.now(), ...tag, ...read };
    for (const k of ['solveCopy', 'pcl', 'shrink', 'place']) delete base[k];
    if (read.wcs || read.avm) {
      const rec = read.wcs ? { ...base, ...placeOf(read.wcs, read.w, read.h) } : { ...base, ra: read.avm.ra, dec: read.avm.dec, fov: read.avm.fov };
      images.push(rec);
      await saveImage(rec);
      return;
    }
    const copy = await read.solveCopy();
    const rec0 = { ...base, wcs: null };
    const by = await solvePicture(rec0, copy, read);
    if (!by) throw new Error('None of the plate solvers (this device, Steersman and SkySolver) could find where this picture is on the sky');
    out.by = out.by || {};
    out.by[by] = (out.by[by] || 0) + 1;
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
        // The online solvers down: stop, rather than fail every picture.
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
  // The online solvers were busy for some: give them a minute, then once more.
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
  out.placed = mine.length;
  tell();
  return out;
}

// A picture solved in an astrometry.net account before (from another browser) shows as an outline until its file is added.
const outlineFor = (name) => images.find((r) => r.solution && !r.blob && sameFile(r.fileName, name));
/** Puts the picture itself into such an outline: no new solve. */
async function attachPicture(known, read) {
  // An outline from a folder's saved solutions becomes a picture kept on this device.
  if (known.virtual) { delete known.virtual; known.id = newId(); known.added = Date.now(); }
  Object.assign(known, { blob: read.blob, format: read.format, w: read.w, h: read.h, size: read.size, shown: true });
  known.wcs = wcsForPicture(known.solution, read.w, read.h);
  Object.assign(known, placeOf(known.wcs, read.w, read.h));
  await saveImage(known);
}

// ---- folders of pictures (Your images → Add a folder) ----------------------------
// The pictures stay in the folder (a shared one works from every device). What
// the planner keeps is each picture's plate solution, with the plans (folders.js),
// so the planner's other copies (iCloud in the apps, or a backup file) put them on
// the sky as outlines straight away, and show the pictures once the folder is
// opened there, without solving anything again. Chrome and Edge also write the
// solutions into the folder (for devices that don't share the plans) and keep hold
// of it between visits; the Apple and Android apps open folders themselves.

let folderHooks = null; // { get, set, device, app?, ask }
let findPlace = null; // name → { ra, dec } from the planner's own lists, or null
const folderState = new Map(); // folder name (lower case) → 'reading' | 'unreachable'
const fkey = (name) => String(name || '').trim().toLowerCase();
const liveFolders = () => (folderHooks?.get() || []).filter((f) => !f.removed);
const canKeepFolder = () => typeof window.showDirectoryPicker === 'function' && window.isSecureContext;
// iPhone and iPad browsers can't open a folder, nor can apps older than the folder support.
const appleTouch = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
let inOldApp = false;
const folderOk = () => !!folderHooks?.app || (!inOldApp && (canKeepFolder() || !appleTouch()));
/** The page is in one of the planner's apps; folders: whether that app opens folders itself. */
export function appFolderSupport(folders) {
  inOldApp = !folders;
  showFolderButtons();
}
function showFolderButtons() {
  for (const n of document.querySelectorAll('#image-folder, #images-add-folder, .folder-intro')) n.hidden = !folderOk();
  renderFolders();
}

function handleDb(mode, fn) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('atp-picture-folders', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('h');
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      try {
        const tx = req.result.transaction('h', mode);
        const r = fn(tx.objectStore('h'));
        tx.oncomplete = () => resolve(r?.result);
        tx.onerror = () => reject(tx.error);
      } catch (err) { reject(err); }
    };
  });
}
const keptHandle = (name) => handleDb('readonly', (st) => st.get(fkey(name))).catch(() => null);
const keepHandle = (name, h) => handleDb('readwrite', (st) => (h ? st.put(h, fkey(name)) : st.delete(fkey(name)))).catch(() => {});

/** Every file in a folder and its sub-folders (Chrome, Edge), opened only when read. */
async function handleFiles(dir, out = [], depth = 0) {
  for await (const entry of dir.values()) {
    if (entry.name.startsWith('.')) continue;
    if (entry.kind === 'file') out.push(entry);
    else if (depth < 8) await handleFiles(entry, out, depth + 1);
  }
  return out;
}
const lazyFromHandle = async (entry) => { const f = await entry.getFile(); return { name: f.name, size: f.size, open: async () => f, text: () => f.text() }; };

/** The plate solutions kept in the folder: its solutions file, and ASTAP's .wcs files beside pictures. */
async function solutionsInFolder(files, pics) {
  let out = {};
  const file = files.find((x) => x.name === SOLUTIONS_FILE && (!x.path || !x.path.includes('/')));
  if (file) {
    try {
      const d = JSON.parse(await file.text());
      if (d?.app === 'astro-target-planner' && d.pictures && typeof d.pictures === 'object') out = d.pictures;
    } catch { /* start afresh */ }
  }
  const byStem = new Map(pics.map((p) => [baseName(p.name).toLowerCase(), p.name.toLowerCase()]));
  for (const w of files.filter((x) => /\.wcs$/i.test(x.name) && x.size < 200000)) {
    const name = byStem.get(baseName(w.name).toLowerCase());
    if (!name || out[name]) continue;
    const header = wcsFileHeader(await w.text());
    if (header) out[name] = { header, by: 'astap' };
  }
  return out;
}

/** What the planner keeps about a folder's pictures: solution, size and who solved it. */
function folderSolutions(folder) {
  const out = {};
  for (const r of images) {
    if (r.virtual || !r.folder || fkey(r.folder) !== fkey(folder) || !r.solution || !r.wcs || !r.w || r.solving) continue;
    out[String(r.fileName).toLowerCase()] = { file: r.fileName, header: trimmedSolution(r.solution), by: r.solvedBy || 'file', w: r.w, h: r.h };
  }
  return out;
}

/** Puts a picked folder's pictures on the sky. source: { name, files (with name, size, text?, open?), write? }. */
async function readFolder(source, { quiet = false } = {}) {
  const k = fkey(source.name);
  if (folderState.get(k) === 'reading') return;
  folderState.set(k, 'reading');
  renderFolders();
  try {
    const pics = picturesIn(source.files);
    if (!pics.length) {
      folderState.delete(k);
      if (!quiet) message(`No pictures (JPEG, PNG) in “${source.name}”. FITS files in a folder are left out: a folder of subs would take hours. Add finished FITS pictures one by one.`);
      return;
    }
    const saved = folderNamed(folderHooks.get(), source.name);
    const known = { ...(saved && !saved.removed ? saved.pictures : {}) };
    const inFolder = await solutionsInFolder(source.files, pics);
    for (const [n, v] of Object.entries(inFolder)) if (!known[n]) known[n] = v;
    // Already here with its picture (added one by one before): it joins the folder, so its
    // solution is shared with the other devices, and isn't read or solved again.
    for (const f of pics) {
      const had = images.find((r) => r.blob && !r.folder && sameFile(r.fileName, f.name));
      if (had) { had.folder = source.name; saveImage(had); }
    }
    const todo = pics.filter((f) => !images.some((r) => r.blob && sameFile(r.fileName, f.name)));
    if (!todo.length) {
      folderState.delete(k);
      folderHooks.set(noteFolderPictures(folderHooks.get(), { name: source.name, device: folderHooks.device(), pictures: folderSolutions(source.name) }));
      if (!quiet) message(pics.length === 1 ? `The picture in “${source.name}” is already here.` : `All ${pics.length} pictures in “${source.name}” are already here.`);
      return;
    }
    const r = await addPictureFolder(todo, (p) => {
      message(p.retrying ? `“${source.name}”: the online plate solvers were busy, trying those again in a minute.`
        : p.total ? `“${source.name}”: solving ${Math.min(p.done + 1, p.total)} of ${p.total}…` : `Reading “${source.name}”…`);
    }, { solutions: known, folder: source.name, maxBytes: source.maxBytes || FOLDER_PICTURE_MAX });
    // Keep the solutions with the plans (and in the folder, where that's allowed).
    const sol = folderSolutions(source.name);
    folderHooks.set(noteFolderPictures(folderHooks.get(), { name: source.name, device: folderHooks.device(), pictures: sol }));
    if (source.write) {
      const merged = { ...inFolder, ...Object.fromEntries(Object.entries(sol).map(([n, v]) => [n, { header: v.header, by: v.by }])) };
      if (JSON.stringify(merged) !== JSON.stringify(inFolder)) {
        source.write(SOLUTIONS_FILE, JSON.stringify({ app: 'astro-target-planner', about: 'Plate solutions of the pictures in this folder, so Astro Target Planner puts them on the sky on any device without solving them again.', saved: new Date().toISOString(), pictures: merged }, null, 1)).catch(() => {});
      }
    }
    folderState.delete(k);
    const parts = [];
    const shown = r.fromFolder + r.attached;
    if (shown) parts.push(`${shown} put on the sky from saved solutions`);
    if (r.added) parts.push(`${r.added} solved`);
    if (r.failed.length) parts.push(`${r.failed.length} couldn’t be placed (plate-solve those in ASTAP: it writes a .wcs file beside each, then read the folder again)`);
    if (r.tooBig.length) {
      parts.push(source.maxBytes && source.maxBytes < FOLDER_PICTURE_MAX
        ? `${r.tooBig.length} too big for this version of the app (over ${Math.round(source.maxBytes / 1e6)} MB; an app update lifts this)`
        : `${r.tooBig.length} too big to read (over 150 MB)`);
    }
    if (r.stopped) parts.push('the online solvers can’t be reached just now, so the rest wait for next time');
    if (parts.length && !(quiet && !r.added && !shown)) message(`“${source.name}”: ${parts.join('; ')}.`);
  } catch (err) {
    folderState.set(k, 'unreachable');
    if (!quiet) message(`Couldn’t read “${source.name}”: ${err.message || err}. Is the drive or share connected?`);
  } finally {
    if (folderState.get(k) === 'reading') folderState.delete(k);
    renderList();
    drawOutlines();
    refreshVisible();
    renderFolders();
  }
}

/** A folder from Chrome or Edge: kept between visits, and the solutions file written into it. */
async function sourceFromHandle(dir) {
  const entries = await handleFiles(dir);
  const files = await Promise.all(entries.map(async (e) => { const f = await lazyFromHandle(e); return f; }));
  const top = new Set();
  for await (const e of dir.values()) top.add(e.name);
  for (const f of files) if (top.has(f.name) && f.name === SOLUTIONS_FILE) f.path = f.name;
  const write = async (name, text) => {
    if ((await dir.queryPermission({ mode: 'readwrite' })) !== 'granted') return;
    const fh = await dir.getFileHandle(name, { create: true });
    const w = await fh.createWritable();
    await w.write(text);
    await w.close();
  };
  return { name: dir.name, files, write };
}

const folderInput = () => {
  let input = $('#image-folder-input');
  if (!input) {
    input = el('input', { type: 'file', id: 'image-folder-input', hidden: true, multiple: true });
    input.webkitdirectory = true;
    input.addEventListener('change', () => {
      const all = [...input.files];
      input.value = '';
      const name = folderNameOf(all);
      if (!all.length || !name) return;
      for (const f of all) f.path = f.webkitRelativePath.split('/').slice(1).join('/');
      readFolder({ name, files: all });
    });
    document.body.append(input);
  }
  return input;
};

/** Add a folder… (or open a known one on this device). */
async function pickFolder() {
  message('');
  if (folderHooks?.app) {
    try {
      const src = await folderHooks.app.pick();
      if (src) readFolder(src);
    } catch (err) { message(`Couldn’t open the folder: ${err.message || err}.`); }
    return;
  }
  if (canKeepFolder()) {
    let dir;
    try { dir = await window.showDirectoryPicker({ id: 'atp-picture-folder', mode: 'readwrite' }); } catch (err) {
      if (err?.name === 'AbortError') return;
      try { dir = await window.showDirectoryPicker({ id: 'atp-picture-folder' }); } catch { return; }
    }
    await keepHandle(dir.name, dir);
    readFolder(await sourceFromHandle(dir));
    return;
  }
  folderInput().click();
}

/** Opens a folder known here again: kept (Chrome, Edge, the apps) or picked once more. */
async function reopenFolder(f, { quiet = false } = {}) {
  if (folderHooks?.app?.open) {
    try {
      const src = await folderHooks.app.open(f.name);
      if (src) { folderState.delete(fkey(f.name)); return readFolder(src, { quiet }); }
    } catch { folderState.set(fkey(f.name), 'unreachable'); renderFolders(); return; }
  }
  if (canKeepFolder()) {
    const dir = await keptHandle(f.name);
    if (dir) {
      let ok = await dir.queryPermission({ mode: 'readwrite' }).catch(() => 'denied');
      if (ok !== 'granted' && !quiet) ok = await dir.requestPermission({ mode: 'readwrite' }).catch(() => 'denied');
      if (ok !== 'granted' && !quiet) ok = await dir.requestPermission({ mode: 'read' }).catch(() => 'denied');
      if (ok !== 'granted') return;
      try { return readFolder(await sourceFromHandle(dir), { quiet }); } catch {
        folderState.set(fkey(f.name), 'unreachable');
        renderFolders();
        return;
      }
    }
  }
  if (!quiet) pickFolder();
}

/** A folder's files from elsewhere (the apps' own folder pickers): { name, files: [{ name, size, path, open(), text() }], write? }. */
export const addFolderFiles = (source) => readFolder(source);

/** Outlines for the pictures of folders not opened on this device (from the plans). */
export function foldersChanged() {
  if (!folderHooks) return;
  const folders = liveFolders();
  const live = new Set(folders.map((f) => fkey(f.name)));
  // A folder removed on any device: its pictures go here too.
  for (const r of images.filter((x) => x.folder && !live.has(fkey(x.folder)) && !x.virtual)) { removeLayer(r); forgetImage(r.id); }
  images = images.filter((r) => !r.virtual && !(r.folder && !live.has(fkey(r.folder))));
  for (const f of folders) {
    for (const [n, p] of Object.entries(f.pictures || {})) {
      const file = p.file || n;
      if (!p.header || !p.w || images.some((r) => sameFile(r.fileName, file))) continue;
      const wcs = wcsForPicture(p.header, p.w, p.h);
      if (!wcs) continue;
      images.push({ id: `v:${fkey(f.name)}:${n}`, virtual: true, folder: f.name, fileName: file, name: baseName(file), solution: p.header, solvedBy: p.by, w: p.w, h: p.h, wcs, ...placeOf(wcs, p.w, p.h), shown: true, opacity: 1, added: f.at || 0 });
    }
  }
  renderList();
  drawOutlines();
  renderFolders();
}

/** The note in the Your images card, and the folder rows in its window. */
function renderFolders() {
  const note = $('#folder-note');
  const rows = $('#folder-list');
  const folders = liveFolders();
  const here = folderHooks?.device?.() || '';
  const counts = (f) => {
    const mine = images.filter((r) => r.folder && fkey(r.folder) === fkey(f.name));
    return { all: Object.keys(f.pictures || {}).length, outlines: mine.filter((r) => !r.blob).length, shown: mine.filter((r) => r.blob).length };
  };
  if (note) {
    const lines = [];
    for (const f of folders) {
      const k = fkey(f.name);
      const { outlines } = counts(f);
      const st = folderState.get(k);
      if (st === 'reading') { lines.push(el('p', {}, `Reading “${f.name}”…`)); continue; }
      if (!outlines || prefs.folderHidden?.[k]) continue;
      const from = f.device && f.device !== here ? ` (added on your ${f.device})` : '';
      const text = st === 'unreachable'
        ? `“${f.name}” can’t be reached just now, so ${outlines} of its pictures show as outlines.`
        : `${outlines} picture${outlines === 1 ? '' : 's'} from “${f.name}”${from} show as outlines. Open the folder here to see them.`;
      lines.push(el('p', {}, folderOk() ? text : `${outlines} picture${outlines === 1 ? '' : 's'} from “${f.name}”${from} show as outlines. Open that folder in the planner on a computer to see them.`, ' ',
        folderOk() ? el('button', { type: 'button', class: 'link-btn', onclick: () => reopenFolder(f) }, st === 'unreachable' ? 'Try again' : 'Open the folder…') : null, folderOk() ? ' · ' : null,
        el('button', { type: 'button', class: 'link-btn', title: 'Keep these as outlines on this device and stop reminding me', onclick: () => {
          prefs.folderHidden = { ...(prefs.folderHidden || {}), [k]: true };
          savePrefs();
          renderFolders();
        } }, 'Not on this device')));
    }
    note.replaceChildren(...lines.slice(0, 3));
    note.hidden = !lines.length;
    const badge = document.querySelector('[data-fold-current="images"]');
    if (badge && $('#images-card')?.classList.contains('folded') && lines.length) badge.textContent = `${$('#image-summary')?.dataset.count || ''} · folder to open`;
  }
  if (rows) {
    rows.hidden = !folders.length;
    rows.replaceChildren(...folders.map((f) => {
      const { all, outlines, shown } = counts(f);
      const busy = folderState.get(fkey(f.name)) === 'reading';
      const what = `${all} picture${all === 1 ? '' : 's'}${outlines ? `, ${shown} here and ${outlines} as outlines` : ''}`;
      return el('li', { class: 'folder-row' },
        el('span', { class: 'image-name', title: `${f.name}: ${what}${f.device ? `. Added on your ${f.device}` : ''}` },
          el('span', { class: 'folder-mark', 'aria-hidden': 'true' }), el('span', {}, f.name)),
        el('span', { class: 'hint folder-count' }, what),
        !folderOk() ? null : el('button', { type: 'button', class: 'ghost small', disabled: busy, title: 'Adds new pictures, and shows the ones that are outlines here. Pictures solved before (on any device) aren’t solved again.', onclick: () => reopenFolder(f) }, busy ? 'Reading…' : outlines ? 'Open here' : 'Read again'),
        el('button', { type: 'button', class: 'ghost small', title: `Remove ${f.name} from the planner on all your devices`, 'aria-label': `Remove ${f.name}`, onclick: async () => {
          const ok = await (folderHooks.ask?.({ title: `Remove “${f.name}”?`, text: 'Its pictures come off the sky here and on your other devices. The folder and the pictures in it aren’t touched, and you can add it again.', ok: 'Remove', danger: true }) ?? Promise.resolve(true));
          if (!ok) return;
          keepHandle(f.name, null);
          folderHooks.set(removeFolder(folderHooks.get(), f.name));
          foldersChanged();
        } }, '✕'));
    }));
  }
}

/** Folders kept from last time (Chrome, Edge, the apps): new pictures read by themselves. */
export async function readKeptFolders() {
  for (const f of liveFolders()) {
    if (folderHooks?.app?.open || (canKeepFolder() && await keptHandle(f.name))) await reopenFolder(f, { quiet: true });
  }
}

// ---- pictures for the planner's import ----------------------------------------
// Import → From pictures: one picture (a sub, or a finished panel) per panel of
// a mosaic. Each is added to Your images as usual (solved if it has no plate
// solution), then the planner rebuilds the mosaic from where they are.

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
 * they are) and returns where each one is. failed: "name: why" for the rest.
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
    else failed.push(`${file.name} has no position that can be used (its AVM gives no angle)`);
  }
  return { placed, failed };
}

/** Names guessed from a picture's file name, for naming the target. */
export const namesFromPicture = (fileName) => namesFromFile(fileName);

/** Set up the Your images list. goTo(ra, dec, fov) moves the view without moving a target. */
export async function setupMyImages({ aladinLib, goTo: go, rigFields: fields, rigScales: scales, rigNames: names, picturesOn: on = true, folders = null, findPlace: finder = null }) {
  findPlace = finder;
  picturesOn = on;
  folderHooks = folders;
  A = aladinLib;
  goTo = go;
  if (fields) rigFields = fields;
  if (scales) rigScales = scales;
  if (names) rigNames = names;
  loadPrefs();
  // astrometry.net was dropped (Dec 2026): forget its key and account bookkeeping.
  if ('key' in prefs || 'hiddenJobs' in prefs) { delete prefs.key; delete prefs.hiddenJobs; savePrefs(); }
  const input = $('#image-file');
  $('#image-add').addEventListener('click', () => input.click());
  setupWindow(input);
  input.addEventListener('change', () => { const files = [...input.files]; input.value = ''; addFiles(files); });
  try {
    images = (await withStore('readonly', (s) => s.getAll())) || [];
    images.sort((a, b) => a.added - b.added);
    // Images added before outlines were kept: work out their corners now.
    for (const rec of images) if (rec.wcs && !rec.corners && rec.w) Object.assign(rec, placeOf(rec.wcs, rec.w, rec.h));
    // The old default was 85 %: pictures still at it become fully opaque (the slider still sets any other).
    for (const rec of images) if (rec.opacity === 0.85) { rec.opacity = 1; saveImage(rec); }
    // Pictures still being solved by astrometry.net when it was dropped won't finish: take them off the list.
    const stuck = images.filter((r) => r.solving);
    for (const rec of stuck) forgetImage(rec.id);
    if (stuck.length) {
      images = images.filter((r) => !r.solving);
      message(`${stuck.length === 1 ? `${stuck[0].fileName} was` : `${stuck.length} pictures were`} still waiting for astrometry.net, which the planner no longer uses. Add ${stuck.length === 1 ? 'it' : 'them'} again to have ${stuck.length === 1 ? 'it' : 'them'} solved.`);
    }
  } catch { images = []; }
  $('#image-folder')?.addEventListener('click', pickFolder);
  // Read the star catalogue in while the pictures are being picked (not at start-up: it's big).
  for (const id of ['#image-add', '#images-add', '#image-folder', '#images-add-folder']) $(id)?.addEventListener('click', warmUpSolver);
  const namesBox = $('#image-names');
  if (namesBox) {
    namesBox.checked = !prefs.hideNames;
    namesBox.addEventListener('change', () => { prefs.hideNames = !namesBox.checked; savePrefs(); drawOutlines(); });
  }
  showFolderButtons();
  $('#images-add-folder')?.addEventListener('click', () => { closeWindow(); pickFolder(); });
  foldersChanged();
  renderList();
  if (aladin) { drawOutlines(); refreshVisible(); }
  readKeptFolders();
}

/** Once the sky view is running: draw outlines and the pictures near the view. */
export function attachSky(view) {
  aladin = view;
  drawOutlines();
  refreshVisible();
}
