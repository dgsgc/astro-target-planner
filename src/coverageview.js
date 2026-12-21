// What I've imaged: the fields you've shot, drawn on the sky, with filters,
// totals, a list of what's in view and a card per field. Being tried out by
// the owner first: shown only after opening the planner once with ?coverage.
// The data stays in this browser, like everything else in the planner.

import { readFitsHeader } from './fits.js';
import { frameCorners, normRa, separation } from './mosaic.js';
import { subFromHeader, fieldsFromSubs, parseCoverage, fieldTotals, shortPanels, panelOf, hours, hoursFromName } from './coverage.js';

const FLAG = 'atp-coverage';
const STORE = 'atp-coverage-data';
const COLOURS = ['#f2c14e', '#e85d8a', '#5b8ff0', '#3bb3a1', '#b07cf0', '#f2802e', '#9bd35a', '#e0e0e0'];
const FILTER_ORDER = ['Ha', 'OIII', 'SII', 'L', 'R', 'G', 'B', 'OSC', 'None'];
const FILTER_LABEL = { Ha: 'Hα', None: 'No filter' };
// Finished pictures solved under Your images: their own outline, hours only if the file name says.
const PICS = 'Finished pictures';
const PICS_COLOUR = '#d8dde6';

export function coverageOn() {
  try {
    if (new URLSearchParams(location.search).has('coverage')) localStorage.setItem(FLAG, '1');
    return localStorage.getItem(FLAG) === '1';
  } catch { return false; }
}

const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'style') n.setAttribute('style', v);
    else if (v !== false && v != null) n.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) n.append(k);
  return n;
};

let A = null;
let aladin = null;
let overlay = null;
let labels = null;
let fields = [];
let made = null;
let source = '';
let pick = { rigs: null, filters: null, when: 'all' };
let chosen = null;
let hooks = {};
let card = null;
let pictures = [];
const NAMES = 'atp-coverage-names';
let namesOn = (() => { try { return localStorage.getItem(NAMES) !== '0'; } catch { return true; } })();

/** Solved pictures from Your images, as fields of their own kind. */
function readPictures() {
  pictures = (hooks.pictures?.() || []).map((p) => ({
    kind: 'picture', id: p.id, rig: PICS, target: p.name || p.fileName || 'Picture', fileName: p.fileName,
    ra: p.ra, dec: p.dec, angle: p.angle, w: p.w, h: p.h, corners: p.corners, solved: true,
    hours: hoursFromName(p.fileName || p.name),
  }));
  if (chosen?.kind === 'picture') chosen = pictures.find((p) => p.id === chosen.id) ?? null;
}

function load() {
  try {
    const d = JSON.parse(localStorage.getItem(STORE) || 'null');
    if (d) { fields = parseCoverage(d); made = d.made; source = d.source || ''; }
  } catch { fields = []; }
}

function save() {
  try {
    localStorage.setItem(STORE, JSON.stringify({ format: 'atp-coverage', version: 1, made, source, fields }));
  } catch {
    status('Too many fields to keep in this browser; they’re shown until the page is reloaded.');
  }
}

const dataRigs = () => [...new Set(fields.map((f) => f.rig))].sort();
const rigNames = () => [...dataRigs(), ...(pictures.length ? [PICS] : [])];
const rigColour = (rig) => (rig === PICS ? PICS_COLOUR : COLOURS[dataRigs().indexOf(rig) % COLOURS.length]);
const anything = () => fields.length > 0 || pictures.length > 0;
const filtersSeen = () => {
  const s = new Set();
  for (const f of fields) for (const byF of Object.values(f.nights)) for (const k of Object.keys(byF)) s.add(k || 'None');
  return [...s].sort((a, b) => (FILTER_ORDER.indexOf(a) + 1 || 99) - (FILTER_ORDER.indexOf(b) + 1 || 99) || a.localeCompare(b));
};
const yearsSeen = () => {
  const s = new Set();
  for (const f of fields) for (const n of Object.keys(f.nights)) if (/^\d{4}/.test(n)) s.add(n.slice(0, 4));
  return [...s].sort().reverse();
};

function range() {
  if (pick.when === 'all') return {};
  if (pick.when === 'year12') {
    const d = new Date(Date.now() - 365 * 864e5);
    return { from: d.toISOString().slice(0, 10) };
  }
  return { from: `${pick.when}-01-01`, to: `${pick.when}-12-31` };
}

/** The fields that pass the filters, each with its totals. */
function shown() {
  const r = range();
  const totals = new Map();
  const list = [];
  for (const f of fields) {
    if (pick.rigs && !pick.rigs.has(f.rig)) continue;
    const t = fieldTotals(f, { filters: pick.filters, ...r });
    if (!t.seconds && !t.subs) continue;
    totals.set(f, t);
    list.push(f);
  }
  const short = shortPanels(list, totals);
  if (!pick.rigs || pick.rigs.has(PICS)) {
    for (const p of pictures) {
      totals.set(p, { seconds: (p.hours || 0) * 3600, subs: 0, nights: [], byFilter: {} });
      list.push(p);
    }
  }
  return { list, totals, short };
}

const filterText = (k) => FILTER_LABEL[k] ?? k;

// ---- the sky -------------------------------------------------------------------

function draw() {
  if (!overlay) return;
  overlay.removeAll();
  labels.removeAll();
  if (!anything()) return;
  const { list, totals, short } = shown();
  const fov = aladin?.getFov?.()[0] ?? 60;
  const srcs = [];
  for (const f of list) {
    if (!Number.isFinite(f.w) || !Number.isFinite(f.h)) continue;
    const t = totals.get(f);
    const h = t.seconds / 3600;
    // Brighter with more hours: 1 h faint, 30 h+ full.
    const strength = Math.max(0.35, Math.min(1, 0.35 + Math.log10(Math.max(1, h)) / Math.log10(30) * 0.65));
    const colour = rigColour(f.rig);
    const sel = chosen === f;
    if (f.kind === 'picture') {
      overlay.add(A.polygon(f.corners.map((c) => [...c]), { color: PICS_COLOUR, lineWidth: sel ? 3 : 1.4, opacity: 0.9 }));
      if (namesOn && Math.max(f.w, f.h) > fov / 40) srcs.push(A.source(normRa(f.ra), f.dec, { label: f.hours ? `${f.target} · ${hours(f.hours * 3600)}` : f.target }));
      continue;
    }
    const corners = frameCorners(f.ra, f.dec, f.angle ?? 0, f.w, f.h).map((c) => [...c]);
    overlay.add(A.polygon(corners, {
      color: colour, lineWidth: sel ? 3 : 1.6, opacity: strength,
      fill: true, fillColor: hexA(colour, 0.03 + strength * 0.09),
      ...(short.has(f) || f.angle == null ? { lineDash: [6, 4] } : {}),
    }));
    // Names only once the fields are big enough on screen to be read.
    if (namesOn && Math.max(f.w, f.h) > fov / 40) srcs.push(A.source(normRa(f.ra), f.dec, { label: `${f.target} · ${hours(t.seconds)}` }));
  }
  labels.addSources(srcs);
}

const hexA = (hex, a) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a.toFixed(2)})`;
};

export function attachCoverageSky(view, lib) {
  if (!coverageOn()) return;
  aladin = view;
  A = lib;
  overlay = A.graphicOverlay({ lineWidth: 1.6 });
  aladin.addOverlay(overlay);
  labels = A.catalog({ name: 'What I’ve imaged', sourceSize: 0, color: 'rgba(0,0,0,0)', displayLabel: true, labelColumn: 'label', labelColor: '#f5f0e0', labelFont: '11px sans-serif' });
  aladin.addCatalog(labels);
  let soon = 0;
  const moved = () => { clearTimeout(soon); soon = setTimeout(() => { listInView(); }, 250); };
  // Aladin doesn't report every move (a search's jump, for one), so the list also follows the view itself.
  let last = '';
  setInterval(() => {
    if (document.hidden || !anything()) return;
    const [ra, dec] = aladin.getRaDec();
    const key = `${ra.toFixed(2)} ${dec.toFixed(2)} ${aladin.getFov()[0].toFixed(2)}`;
    if (key !== last) { const zoomed = last.split(' ')[2] !== key.split(' ')[2]; last = key; listInView(); if (zoomed) draw(); }
  }, 700);
  aladin.on('positionChanged', moved);
  draw();
  listInView();
}

// ---- the side card -----------------------------------------------------------------

let bits = {};
const status = (text, warn = false) => { if (bits.status) { bits.status.textContent = text; bits.status.classList.toggle('warn', warn); } };

export function setupCoverage(h) {
  if (!coverageOn()) return;
  hooks = h;
  load();
  hooks.showPictureNames?.(namesOn);
  readPictures();
  hooks.onPicturesChanged?.(() => { readPictures(); if (card) refresh(); });
  const folder = el('input', { type: 'file', hidden: true, multiple: true, webkitdirectory: true });
  const file = el('input', { type: 'file', hidden: true, accept: '.json,application/json' });
  bits.status = el('p', { class: 'hint cov-status' });
  bits.report = el('div', { class: 'cov-report' });
  bits.chips = el('div', { class: 'cov-chips' });
  bits.totals = el('div', { class: 'cov-totals' });
  bits.view = el('ul', { class: 'list cov-list' });
  bits.card = el('div', { class: 'cov-card', hidden: true });
  bits.clear = el('button', { type: 'button', class: 'ghost small', hidden: true, onclick: async () => {
    if (!(await hooks.confirm?.('Forget the fields read here? Your image files aren’t touched.'))) return;
    fields = []; made = null; source = ''; chosen = null;
    localStorage.removeItem(STORE);
    refresh();
  } }, 'Forget');
  card = el('section', { class: 'card cov', id: 'coverage-card' },
    el('div', { class: 'card-head' },
      el('h2', {}, 'What I’ve imaged'),
      el('span', { class: 'cov-test', title: 'Only you see this: it’s being tried out' }, 'Test')),
    el('p', { class: 'hint' }, 'Every field you’ve shot, with its hours, read from your light frames’ headers (nothing is uploaded), and your finished pictures from Your images. Finished pictures are plate-solved by Steersman: a small copy is sent and nothing is kept. Pictures already solved by ASTAP (a .wcs file beside each) aren’t sent anywhere. The solutions are saved in the folder, so your other devices that can open it don’t solve them again.'),
    el('div', { class: 'row' },
      el('button', { type: 'button', class: 'small', onclick: () => (canKeepFolder() ? pickFolder() : folder.click()), title: 'Pick a folder (sub-folders too); a shared folder works from all your devices. Light frames: only the start of each file is read. Finished pictures (JPEG, PNG) go to Your images and are plate-solved once.' }, 'Read an image folder…'),
      bits.again = el('button', { type: 'button', class: 'ghost small', hidden: true, onclick: () => readAgain() }),
      el('button', { type: 'button', class: 'ghost small', onclick: () => file.click(), title: 'A field list written by Astro Session Downloader' }, 'Open field list…'),
      bits.clear, folder, file),
    el('div', { class: 'row' },
      bits.names = el('button', {
        type: 'button', class: 'chip small', 'aria-pressed': String(namesOn),
        title: 'Show or hide the names of your fields and pictures on the sky',
        onclick: () => {
          namesOn = !namesOn;
          try { localStorage.setItem(NAMES, namesOn ? '1' : '0'); } catch { /* fine */ }
          bits.names.setAttribute('aria-pressed', String(namesOn));
          hooks.showPictureNames?.(namesOn);
          draw();
        },
      }, 'Names on the sky')),
    bits.status, bits.report, bits.chips, bits.totals, bits.card,
    el('h3', { class: 'cov-head' }, 'In this view'), bits.view);
  const after = document.querySelector('#rigs-card');
  after.after(card);

  folder.addEventListener('change', async () => {
    const all = [...folder.files];
    folder.value = '';
    folderDir = null;
    await readPicked(all);
  });
  // The folder kept from last time (Chrome, Edge): new pictures are read by
  // themselves if the browser still allows it, else one click on Read again.
  if (canKeepFolder()) {
    savedFolder().then((h) => {
      if (!h) return;
      folderDir = h;
      showAgain();
      readAgain(true);
    });
  }
  // Pictures still with astrometry.net land later: their solutions go in the file too.
  hooks.onPicturesChanged?.(() => { if (folderDir && !sending) writeSoon(); });
  file.addEventListener('change', async () => {
    const f = file.files[0];
    file.value = '';
    if (!f) return;
    try {
      const d = JSON.parse(await f.text());
      fields = parseCoverage(d);
      made = d.made || new Date().toISOString();
      source = d.source || f.name;
      chosen = null;
      save();
      refresh();
    } catch (err) { status(err.message || String(err), true); }
  });
  refresh();
}

// ---- the image folder ------------------------------------------------------------
// Chrome and Edge can keep hold of the folder (asking again each visit with one
// click) and write into it; elsewhere the folder is picked each time and only read.
// Plate solutions are kept in the folder in a small file, so every device that
// can see the folder (a network share, iCloud Drive…) puts the pictures on the
// sky without solving them again.
const SOLUTIONS_FILE = 'Astro Target Planner solutions.json';
const canKeepFolder = () => typeof window.showDirectoryPicker === 'function';
let folderDir = null; // the folder's handle (Chrome, Edge)
let folderNames = []; // the pictures in it, for the solutions file
let folderSaved = {}; // what the solutions file held when read

function handleStore(mode, fn) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('atp-folder', 1);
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
const savedFolder = () => handleStore('readonly', (st) => st.get('images')).catch(() => null);
const keepFolder = (h) => handleStore('readwrite', (st) => (h ? st.put(h, 'images') : st.delete('images'))).catch(() => {});

/** Every file in a folder and its sub-folders (Chrome, Edge). */
async function filesIn(dir, out = [], depth = 0) {
  for await (const entry of dir.values()) {
    if (entry.name.startsWith('.')) continue;
    if (entry.kind === 'file') out.push(await entry.getFile());
    else if (depth < 8) await filesIn(entry, out, depth + 1);
  }
  return out;
}

/**
 * A .wcs file's header (as ASTAP writes beside a picture it solved: FITS header
 * cards, with or without line ends), or null.
 */
export function wcsFileHeader(text) {
  const body = /[\r\n]/.test(text)
    ? text.split(/\r?\n/).map((l) => l.slice(0, 80).padEnd(80)).join('')
    : text;
  let cards;
  try { ({ cards } = readFitsHeader(new TextEncoder().encode(body.includes('END     ') || /END\s*$/.test(body) ? body : `${body}${'END'.padEnd(80)}`))); } catch { return null; }
  if (!Number.isFinite(Number(cards.CRVAL1)) || !Number.isFinite(Number(cards.CRPIX1))) return null;
  // The size of the picture it was solved on, so a different-sized copy still lands right.
  if (!cards.IMAGEW && cards.NAXIS1) cards.IMAGEW = Number(cards.NAXIS1);
  if (!cards.IMAGEH && cards.NAXIS2) cards.IMAGEH = Number(cards.NAXIS2);
  return cards;
}

const stem = (name) => name.replace(/\.[^.]+$/, '').toLowerCase();

/**
 * The folder's plate solutions: the solutions file, plus .wcs files beside
 * pictures (from ASTAP, solved offline). { name (lower case): { header, by } }.
 */
async function solutionsIn(files, pics) {
  let out = {};
  const f = files.find((x) => x.name === SOLUTIONS_FILE && (!x.webkitRelativePath || x.webkitRelativePath.split('/').length <= 2));
  if (f) {
    try {
      const d = JSON.parse(await f.text());
      if (d && d.app === 'astro-target-planner' && d.pictures && typeof d.pictures === 'object') out = d.pictures;
    } catch { /* start afresh */ }
  }
  const byStem = new Map(pics.map((p) => [stem(p.name), p.name.toLowerCase()]));
  for (const w of files.filter((x) => /\.wcs$/i.test(x.name) && x.size < 200000)) {
    const name = byStem.get(stem(w.name));
    if (!name || out[name]) continue;
    const header = wcsFileHeader(await w.text());
    if (header) out[name] = { header, by: 'astap' };
  }
  return out;
}

/** Writes the solutions file into the folder, if there's anything new and we may. */
async function writeSolutions() {
  if (!folderDir || !folderNames.length || !hooks.pictureSolutions) return;
  try {
    if ((await folderDir.queryPermission({ mode: 'readwrite' })) !== 'granted') return;
    const now = hooks.pictureSolutions(folderNames);
    const merged = { ...folderSaved, ...now };
    const fresh = Object.keys(now).some((k) => JSON.stringify(now[k].header) !== JSON.stringify(folderSaved[k]?.header));
    if (!fresh) return;
    const fh = await folderDir.getFileHandle(SOLUTIONS_FILE, { create: true });
    const w = await fh.createWritable();
    await w.write(JSON.stringify({ app: 'astro-target-planner', about: 'Plate solutions of the pictures in this folder, so the planner puts them on the sky on any device without solving them again.', saved: new Date().toISOString(), pictures: merged }, null, 1));
    await w.close();
    folderSaved = merged;
  } catch { /* read-only folder, or the permission went: fine, next time */ }
}
let writeTimer = 0;
const writeSoon = () => { clearTimeout(writeTimer); writeTimer = setTimeout(writeSolutions, 3000); };

/** Reads a picked folder: light frames, then finished pictures. */
async function readPicked(all, { framesToo = true } = {}) {
  all = all.filter((f) => !/^\._/.test(f.name));
  const frames = framesToo ? all.filter((f) => /\.(fits?|fts)$/i.test(f.name)) : [];
  const pics = all.filter((f) => /\.(jpe?g|png|webp)$/i.test(f.name));
  tiffs = all.filter((f) => /\.tiff?$/i.test(f.name)).map((f) => f.name);
  if (!frames.length && !pics.length) {
    if (framesToo) status(`No FITS frames or pictures (JPEG, PNG) in that folder${tiffs.length ? `; TIFF files can’t be read in a browser, so save those as JPEG` : ''}.`, true);
    return;
  }
  folderSaved = await solutionsIn(all, pics);
  folderNames = pics.map((f) => f.name);
  // Light frames first (seconds), then the pictures (each solved once, ever).
  if (frames.length) await readFolder(frames);
  if (pics.length) await sendPictures(pics, folderSaved);
  writeSoon();
}

async function pickFolder() {
  let dir;
  try { dir = await window.showDirectoryPicker({ id: 'atp-images', mode: 'readwrite' }); } catch (err) {
    if (err?.name === 'AbortError') return;
    try { dir = await window.showDirectoryPicker({ id: 'atp-images' }); } catch { return; }
  }
  folderDir = dir;
  await keepFolder(dir);
  showAgain();
  status(`Reading ${dir.name}…`);
  await readPicked(await filesIn(dir));
}
async function readAgain(auto = false) {
  if (!folderDir) return;
  let ok = await folderDir.queryPermission({ mode: 'readwrite' }).catch(() => 'denied');
  if (ok !== 'granted' && !auto) ok = await folderDir.requestPermission({ mode: 'readwrite' }).catch(() => 'denied');
  if (ok !== 'granted' && !auto) ok = await folderDir.requestPermission({ mode: 'read' }).catch(() => 'denied');
  if (ok !== 'granted') return;
  try {
    status(`Reading ${folderDir.name}…`);
    // Opening the planner: only new pictures (frames are read when asked).
    await readPicked(await filesIn(folderDir), { framesToo: !auto });
  } catch (err) {
    status(`Couldn’t read ${folderDir.name}: ${err.message || err}. Is the share connected?`, true);
  }
}
function showAgain() {
  if (!bits.again) return;
  bits.again.hidden = !folderDir;
  if (folderDir) {
    bits.again.textContent = `Read “${folderDir.name}” again`;
    bits.again.title = 'Picks up new pictures and frames. Pictures solved before (on any device) aren’t solved again.';
  }
}

let sending = false;
let tiffs = [];
// A picture's name, short enough for a list (the full name in its tooltip).
const shortName = (name) => {
  const s = String(name).replace(/\.[a-z0-9]+$/i, '').replace(/_/g, ' ');
  return s.length > 42 ? `${s.slice(0, 40)}…` : s;
};
const nameList = (names) => el('ul', { class: 'cov-names' }, ...names.map((n) => el('li', { title: n }, shortName(n))));
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

async function sendPictures(pics, solutions = {}) {
  if (sending) { status('Still working through the last folder of pictures: wait for it to finish, then pick again.', true); return; }
  if (!hooks.addPictureFolder) return;
  sending = true;
  bits.report.replaceChildren();
  const note = (p) => {
    const line = p.retrying
      ? `astrometry.net was busy for some pictures: trying those again in a minute.`
      : `Sending pictures to be solved: ${p.done} of ${p.total}${p.waiting ? ', waiting for astrometry.net to finish some' : ''}.`;
    bits.report.replaceChildren(el('p', { class: 'cov-line' }, line), el('p', { class: 'hint' }, 'Keep the planner open. Pictures go on the sky as they’re solved.'));
  };
  try {
    const r = await hooks.addPictureFolder(pics, note, { solutions });
    const parts = [];
    const head = [];
    if (r.fromFolder) head.push(`${plural(r.fromFolder, 'picture')} put on the sky from the folder’s saved solutions.`);
    if (r.attached) head.push(`${plural(r.attached, 'picture')} matched to solutions in your astrometry.net account.`);
    if (r.added) head.push(`${plural(r.added, 'picture')} solved: ${r.placed} on the sky${r.solving ? `, ${r.solving} still with astrometry.net (they go on the sky by themselves)` : ''}.`);
    if (r.by) head.push(`Solved by ${Object.entries(r.by).map(([who, n]) => `${who} ${n}`).join(', ')}.`);
    if (r.skipped) head.push(`${plural(r.skipped, 'picture')} already in Your images.`);
    if (!head.length) head.push('No pictures added.');
    parts.push(el('p', { class: 'cov-line' }, head.join(' ')));
    const group = (title, advice, names) => el('details', { class: 'cov-group' },
      el('summary', {}, title), advice ? el('p', { class: 'hint' }, advice) : null, nameList(names));
    const busy = r.failed.filter((f) => f.kind === 'busy');
    const key = r.failed.filter((f) => f.kind === 'key');
    const notFound = r.failed.filter((f) => f.kind === 'notfound');
    const unreadable = r.failed.filter((f) => f.kind === 'unreadable');
    const other = r.failed.filter((f) => f.kind === 'other');
    if (key.length) parts.push(el('p', { class: 'cov-warn' }, 'Add your astrometry.net key under Your images → Manage, then pick the folder again.'));
    if (notFound.length) parts.push(group(`${plural(notFound.length, 'picture')} not found on the sky`, (r.by !== undefined || localStorage.getItem('atp-localsolve') ? 'None of the plate solvers (this device, Steersman, SkySolver) could place these. ' : 'Steersman couldn’t place these. ') + 'With an astrometry.net key (Your images → Manage) they’re tried there too; or plate-solve them in ASTAP or Siril and add that copy.', notFound.map((f) => f.name)));
    if (busy.length) parts.push(group(`${plural(busy.length, 'picture')} not solved: the plate solver was busy`, 'Read the folder again later. Pictures already added are skipped, so only these are tried.', busy.map((f) => f.name)));
    if (r.stopped && !key.length) parts.push(el('p', { class: 'cov-warn' }, `Stopped: the plate solver can’t be reached just now${r.notTried ? `, so ${plural(r.notTried, 'picture')} weren’t tried` : ''}. Read the folder again later.`));
    if (r.tooBig.length) parts.push(group(`${plural(r.tooBig.length, 'picture')} too big for a browser`, 'Over 150 MB. Export a JPEG about 4000–6000 px across and add that.', r.tooBig));
    if (unreadable.length) parts.push(group(`${plural(unreadable.length, 'picture')} couldn’t be opened`, 'Save a JPEG about 4000 px across and add that.', unreadable.map((f) => f.name)));
    if (tiffs.length) parts.push(group(`${plural(tiffs.length, 'TIFF file')} left out`, 'A browser can’t read TIFF. Save them as JPEG.', tiffs));
    if (other.length) parts.push(el('details', { class: 'cov-group' }, el('summary', {}, `${plural(other.length, 'picture')} not added`),
      el('ul', { class: 'cov-names' }, ...other.map((f) => el('li', { title: f.name }, `${shortName(f.name)}: ${f.why.replace(/\.$/, '')}`)))));
    bits.report.replaceChildren(...parts);
  } finally { sending = false; }
}

async function readFolder(list) {
  const subs = [];
  let skipped = 0;
  let done = 0;
  const started = performance.now();
  const next = async () => {
    while (list.length) {
      const f = list.pop();
      try {
        const bytes = new Uint8Array(await f.slice(0, 2880 * 12).arrayBuffer());
        const { cards } = readFitsHeader(bytes);
        const s = subFromHeader(cards, f.name);
        if (s) subs.push(s); else skipped++;
      } catch { skipped++; }
      done++;
      if (done % 200 === 0) status(`Reading headers… ${done} files`);
    }
  };
  status('Reading headers…');
  await Promise.all(Array.from({ length: 8 }, next));
  if (!subs.length) { status(`No light frames with a position among ${done} files.`, true); return; }
  fields = fieldsFromSubs(subs);
  made = new Date().toISOString();
  source = 'Read in this browser';
  chosen = null;
  save();
  refresh();
  status(`Read ${subs.length} light frames in ${Math.round((performance.now() - started) / 1000)} s${skipped ? ` (${skipped} other files left out)` : ''}.`);
}

function refresh() {
  if (!card) return;
  bits.clear.hidden = !fields.length;
  if (!anything()) {
    status('Pick the folder your light frames are in. Plate-solved frames give the exact angle; others are drawn dashed at the ASIAIR’s camera angle (or upright).');
    bits.chips.replaceChildren(); bits.totals.replaceChildren(); bits.view.replaceChildren(); bits.card.hidden = true;
    draw();
    return;
  }
  if (!bits.status.textContent || /^Pick the folder/.test(bits.status.textContent)) {
    status(fields.length ? `${fields.length} fields · ${source}${made ? `, ${new Date(made).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}${pictures.length ? ` · ${pictures.length} finished picture${pictures.length === 1 ? '' : 's'}` : ''}.` : `${pictures.length} finished picture${pictures.length === 1 ? '' : 's'} from Your images. Read an image folder to add your frames and their hours.`);
  }
  chips();
  totals();
  listInView();
  showCard();
  draw();
}

function chipRow(items, isOn, toggle, allLabel, allOn, allClick) {
  return el('div', { class: 'row cov-row' },
    el('button', { type: 'button', class: 'chip small', 'aria-pressed': String(allOn), onclick: allClick }, allLabel),
    ...items.map(([key, label, colour]) => el('button', {
      type: 'button', class: 'chip small', 'aria-pressed': String(isOn(key)), onclick: () => toggle(key),
    }, colour ? el('span', { class: 'cov-dot', style: `background:${colour}` }) : null, label)));
}

function toggleIn(set, key, all) {
  const s = new Set(set ?? all);
  if (set == null) { s.clear(); s.add(key); } else if (s.has(key)) s.delete(key); else s.add(key);
  return s.size === 0 || s.size === all.length ? null : s;
}

function chips() {
  const rigs = rigNames();
  const filters = filtersSeen();
  const years = yearsSeen();
  bits.chips.replaceChildren(
    chipRow(rigs.map((r) => [r, r, rigColour(r)]), (k) => !pick.rigs || pick.rigs.has(k),
      (k) => { pick.rigs = toggleIn(pick.rigs, k, rigs); refresh(); }, 'All rigs', !pick.rigs, () => { pick.rigs = null; refresh(); }),
    chipRow(filters.map((f) => [f, filterText(f)]), (k) => !pick.filters || pick.filters.has(k),
      (k) => { pick.filters = toggleIn(pick.filters, k, filters); refresh(); }, 'All filters', !pick.filters, () => { pick.filters = null; refresh(); }),
    chipRow([['year12', 'Last 12 months'], ...years.map((y) => [y, y])], (k) => pick.when === k,
      (k) => { pick.when = k; refresh(); }, 'All time', pick.when === 'all', () => { pick.when = 'all'; refresh(); }));
}

function totals() {
  const { list, totals: t } = shown();
  let s = 0;
  const nights = new Set();
  const targets = new Set();
  for (const f of list) {
    // Finished pictures aren't counted: their frames may be here already.
    if (f.kind === 'picture') continue;
    s += t.get(f).seconds;
    for (const n of t.get(f).nights) nights.add(n);
    targets.add(`${f.rig}\n${panelOf(f.target).base}`);
  }
  const box = (label, value) => el('div', { class: 'cov-total' }, el('span', { class: 'cov-label' }, label), el('b', {}, value));
  bits.totals.replaceChildren(box('Hours', hours(s).replace(' h', '')), box('Targets', String(targets.size)), box('Nights', String(nights.size)));
}

function listInView() {
  if (!card || !anything()) return;
  const { list, totals: t, short } = shown();
  let inView = list;
  if (aladin) {
    const [ra, dec] = aladin.getRaDec();
    const fov = aladin.getFov();
    const r = Math.min(90, Math.max(fov[0], fov[1]) * 0.6);
    inView = list.filter((f) => separation(ra, dec, f.ra, f.dec) < r + Math.max(f.w || 0, f.h || 0) / 2);
  }
  inView.sort((a, b) => t.get(b).seconds - t.get(a).seconds);
  const more = inView.length > 40 ? inView.length - 40 : 0;
  bits.view.replaceChildren(...inView.slice(0, 40).map((f) => {
    const tt = t.get(f);
    const sh = short.get(f);
    const fl = Object.keys(tt.byFilter).sort((a, b) => (FILTER_ORDER.indexOf(a) + 1 || 99) - (FILTER_ORDER.indexOf(b) + 1 || 99)).map(filterText).join(' ');
    return el('li', { class: `cov-item${chosen === f ? ' on' : ''}` },
      el('button', { type: 'button', class: 'cov-pick', onclick: () => choose(f, true) },
        el('span', { class: 'cov-dot', style: `background:${rigColour(f.rig)}` }),
        el('span', { class: 'cov-name' }, f.target,
          el('small', {}, f.kind === 'picture' ? `Finished picture${f.hours ? '' : ' · hours not in its name'}` : `${f.rig} · ${fl}`),
          sh ? el('small', { class: 'cov-warn' }, `Needs ${shortText(sh)} more to match the other panels`) : null),
        el('b', {}, f.kind === 'picture' && !f.hours ? '–' : hours(tt.seconds))));
  }), ...(more ? [el('li', { class: 'hint' }, `and ${more} more: zoom in to see them`)] : []),
  ...(inView.length ? [] : [el('li', { class: 'hint' }, 'Nothing imaged here yet.')]));
}

const shortText = (sh) => Object.entries(sh).map(([k, s]) => `${hours(s)} ${filterText(k)}`).join(' and ');

function choose(f, go) {
  chosen = chosen === f && !go ? null : f;
  if (go && f) hooks.goTo?.(f.ra, f.dec, Math.max(f.w || 1, f.h || 1) * 3);
  showCard();
  draw();
  listInView();
}

function showCard() {
  const f = chosen && (fields.includes(chosen) || pictures.includes(chosen)) ? chosen : null;
  bits.card.hidden = !f;
  if (!f) return;
  if (f.kind === 'picture') {
    bits.card.replaceChildren(
      el('div', { class: 'cov-card-head' }, el('b', {}, f.target), el('button', { type: 'button', class: 'ghost small', 'aria-label': 'Close', onclick: () => choose(null) }, '×')),
      el('p', { class: 'hint' }, `Finished picture, plate-solved under Your images · ${f.w.toFixed(2)}° × ${f.h.toFixed(2)}°${f.hours ? ` · ${hours(f.hours * 3600)} (from its name)` : ' · its name gives no hours (add e.g. “40h” to it)'}`),
      el('div', { class: 'row' },
        el('button', { type: 'button', class: 'small', onclick: () => hooks.planField?.(f.target, f) }, 'Plan this field'),
        el('button', { type: 'button', class: 'ghost small', onclick: () => hooks.goTo?.(f.ra, f.dec, Math.max(f.w || 1, f.h || 1) * 1.5) }, 'Go there')));
    return;
  }
  const { totals: t, short } = shown();
  const all = t.get(f) ?? fieldTotals(f);
  const sh = short.get(f);
  const best = Math.max(...Object.values(all.byFilter), 1);
  const rows = Object.entries(all.byFilter).sort(([a], [b]) => (FILTER_ORDER.indexOf(a) + 1 || 99) - (FILTER_ORDER.indexOf(b) + 1 || 99)).map(([k, s]) => {
    const goal = sh?.[k] ? s + sh[k] : null;
    return el('div', { class: 'cov-bar' },
      el('span', {}, filterText(k)),
      el('span', { class: 'cov-track' }, el('span', { style: `width:${Math.round((s / Math.max(best, goal || 0)) * 100)}%` })),
      el('span', {}, goal ? `${hours(s)} of ${hours(goal)}` : hours(s)));
  });
  const first = all.nights[0];
  const last = all.nights[all.nights.length - 1];
  const fmt = (d) => (d && d !== 'unknown' ? new Date(`${d}T12:00:00Z`).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }) : '?');
  const existing = hooks.findTarget?.(f.target);
  bits.card.replaceChildren(...[
    el('div', { class: 'cov-card-head' },
      el('b', {}, f.target),
      el('button', { type: 'button', class: 'ghost small', 'aria-label': 'Close', onclick: () => choose(null) }, '×')),
    el('p', { class: 'hint' }, `${f.rig} · ${all.nights.length} night${all.nights.length === 1 ? '' : 's'}${first ? `, ${fmt(first)}${last !== first ? ` – ${fmt(last)}` : ''}` : ''} · ${all.subs} subs${f.solved ? '' : ' · not plate-solved, so the outline is approximate'}`),
    ...rows,
    sh ? el('p', { class: 'cov-warn' }, `Needs ${shortText(sh)} more to match the other panels.`) : null,
    el('div', { class: 'row' },
      el('button', { type: 'button', class: 'small', onclick: () => hooks.planField?.(panelOf(f.target).base, f) }, 'Plan this field'),
      existing ? el('button', { type: 'button', class: 'ghost small', onclick: () => hooks.openTarget?.(existing) }, 'Open target') : null,
      el('button', { type: 'button', class: 'ghost small', onclick: () => hooks.goTo?.(f.ra, f.dec, Math.max(f.w || 1, f.h || 1) * 3) }, 'Go there')),
  ].filter(Boolean));
}
