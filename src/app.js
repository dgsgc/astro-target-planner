import A from 'https://cdn.jsdelivr.net/npm/aladin-lite@3.8.2/dist/aladin.js';
import {
  rigFov, rigScale, cameraFov, mosaicPanels, mosaicExtent, asiairPlanText,
  sequenceSeconds, formatDuration, formatRa, formatDec, parseRa, parseDec,
  asiairToPa, paToAsiair, senderFile, panelsToCover, targetSchedulerCsv, orderPanels, PANEL_ORDERS, rigPlanUrl, separation, fitMosaic, panelName, tsPanelName, bridgeUrl, bridgeRequest, fitGrid,
} from './mosaic.js';
import { untouchedPlans } from './appcloud.js';
import { autoBackupSupported, setupAutoBackup, chooseAutoBackup, resumeAutoBackup, stopAutoBackup, autoBackupSoon } from './autobackup.js';
import { LAYERS, skyLayers, upgradeLayers, catalogueFacts } from './layers.js';
import { moonOnSky, sunOnSky, planetPosition, magText, keepAway } from './planets.js';
import { nearestZone, validZone, siteNoon, zoneLabel, zoneParts, zonedTime, utcText } from './zone.js';
import { typeText, sizeText, distanceText, otherNames, wikiTitles, infoLinks, simbadLookup, sdssLookup, wikiPage } from './info.js';
import { nightSamples, nightSummary, darkness, sunPosition, moonIllumination, moonWaxing, moonPosition, crossings, altAz, hourAngle, floorAt, raDecAt, toJ2000, fromJ2000 } from './sky.js';
import { parseHorizon, horizonText, stellariumOptions, horizonRange } from './horizon.js';
import { canTrace, openTrace } from './traceview.js';
import { canPoint, askSensors, followPhone, lineUpCorrection, corrected } from './pointview.js';
import { setupCoverage, attachCoverageSky } from './coverageview.js';
import { finishPlan, monthHours, bestMonths } from './season.js';
import { shareHash, readShare } from './share.js';
import { startTour } from './tour.js';
import { nameIndex, findLocal, sesameQueries, squash, catalogueName } from './search.js';
import { mapFilters, ALIASES, filterKey } from './filters.js';
import { loadGases, findEntry, listPosition, kindOf, gasProfile, filterAdvice, surveyHa, surveyLines, surveyDust, galacticLat, lineMeasurable, loadHotStars, hottestStar, starRadius, fitsImage, lineShades, SURE_TEXT } from './gases.js';
import { encodeHand } from './handoff.js';
import { setupMyImages, attachSky, restackImages, skyMoved, isPictureLayer, showPictures, placePictures, namesFromPicture, solvedPictures, onPicturesChanged, addPictureFolder, showPictureNames, pictureSolutions, foldersChanged, readKeptFolders, appFolderSupport } from './myimages.js';
import { mergeFolders } from './folders.js';
import { setupSuggest, openSuggest, closeFinder, finderOpen, warmSuggest } from './suggestview.js';
import { isMulti, inUse, listIdOf, targetsIn, listById, tidyLists } from './lists.js';
import { setupLists, openLists } from './listsview.js';
import {
  CAMERAS, TELESCOPES, REDUCERS,
  allCameras, allTelescopes, cameraNamed, telescopeNamed, reducerNamed, currentCameraName,
} from './equipment.js';

const PALETTE = ['#ff5c5c', '#4fc3f7', '#ffd54f', '#81c784', '#ba68c8', '#ff8a65'];

// ---- state ---------------------------------------------------------------
const STORE_KEY = 'asiair-mosaic-planner.v1';
const TOUR_KEY = 'asiair-mosaic-planner.tour';
const uid = () => Math.random().toString(36).slice(2, 10);

function defaultState() {
  const rig = {
    id: uid(), name: 'Example rig', color: PALETTE[0],
    focalLength: 500, pixelSize: 3.76, sensorWidthPx: 6248, sensorHeightPx: 4176,
    fovWidth: null, fovHeight: null, angle: 0, controller: 'asiair',
  };
  // New users start with the Sky view card folded, so the rig and targets come first.
  return { version: 2, lockOnSave: true, rigs: [rig], targets: [], selectedId: null, survey: 'P/DSS2/color', viewFolded: true, layers: { outlines: true, moon: true, planets: true, moonglow: true, moonkeep: true, messier: true, ngc: true, ic: true, sh2: true } };
}

// The ASIAIR app recommends at least 15% overlap for imported mosaics.
const DEFAULT_OVERLAP = 0.15;
// Star Tracker Controller mosaics are shot with 20% overlap.
const SA_OVERLAP = 0.2;
// Star Tracker Controllers shoot a column at a time (DEC moves within a
// column), so their panels go column by column, back and forth.
const defaultOrder = (rig) => (isSa(rig) ? 'serpentine' : 'rows');
const SEQ_TYPES = ['Light', 'Dark', 'Flat', 'Bias'];
const newSeq = () => ({ type: 'Light', exp: 300, gain: '', repeat: 10, bin: 1, filter: '' });
// Filters for mono cameras: value kept with the line, label as shown.
// [value kept with the line, short label in the narrow picker, full name]
const FILTERS = [['L', 'L', 'L'], ['R', 'R', 'R'], ['G', 'G', 'G'], ['B', 'B', 'B'], ['Ha', 'Hα', 'Hα'], ['SII', 'S', 'SII'], ['OIII', 'O', 'OIII']];
const filterLabel = (f) => FILTERS.find(([v]) => v === f)?.[2] ?? f;
/** Mono (filters on each exposure line): from the camera's entry, or the rig's own Sensor setting for a typed-in camera. */
const rigMono = (rig) => cameraNamed(rig?.camera)?.mono ?? !!rig?.mono;

// What a rig's plans go to: the ASIAIR (by paste or the Plan Sender), a
// Star Tracker Controller (sent over the network to its /plan address)
// or N.I.N.A.'s Target Scheduler plugin (a file for its bulk import).
const CONTROLLERS = ['asiair', 'star-adventurer', 'nina-ts'];
const isSa = (rig) => rig?.controller === 'star-adventurer';
const isNina = (rig) => rig?.controller === 'nina-ts';

// Older saved plans lack newer fields.
function upgrade(s) {
  for (const r of s.rigs) {
    if (!Number.isFinite(r.angle)) r.angle = 0;
    if (!CONTROLLERS.includes(r.controller)) r.controller = 'asiair';
    if (typeof r.address !== 'string') r.address = '';
    // Cameras sold both ways used to share an entry; they're now split, so a
    // rig moves to the mono or colour one (by its Sensor setting, colour if unset).
    r.camera = currentCameraName(r.camera, r.mono === true);
    r.guideCamera = currentCameraName(r.guideCamera, true);
    r.mono = rigMono(r);
  }
  for (const t of s.targets) {
    if (!Array.isArray(t.seqs)) t.seqs = [newSeq()];
    if (!PANEL_ORDERS.includes(t.order)) t.order = 'rows';
    if (typeof t.useRigAngle !== 'boolean') t.useRigAngle = !t.pa;
    // Version 1 kept a target's own angle as a position angle; from version 2
    // every angle is stored the way the ASIAIR shows it.
    if ((s.version || 1) < 2 && !t.useRigAngle) t.pa = paToAsiair(t.pa || 0);
  }
  // Targets saved before saving locked them: lock them once, as saved ones.
  if (!s.lockOnSave) { for (const t of s.targets) t.locked = true; s.lockOnSave = true; }
  s.layers = upgradeLayers(s.layers || {});
  tidyLists(s);
  s.version = 2;
  return s;
}

// A target follows its rig's camera angle unless it has its own.
const rigAngle = (rig) => (rig && Number.isFinite(rig.angle) ? rig.angle : 0);
// Angles are kept and shown as the ASIAIR shows them; drawing needs the
// position angle.
const targetAngle = (t) => (t.useRigAngle ? rigAngle(rigById(t.rigId)) : t.pa);
const targetPa = (t) => asiairToPa(targetAngle(t));
/** A latitude and longitude pair from a map: "51.4795, -0.3225", "51.4795° N, 0.3225° W", or null. */
function parseLatLon(text) {
  const m = String(text).trim().match(/^(-?\d+(?:\.\d+)?)\s*°?\s*([NS])?\s*[,;\s]\s*(-?\d+(?:\.\d+)?)\s*°?\s*([EW])?$/i);
  if (!m) return null;
  let lat = parseFloat(m[1]);
  let lon = parseFloat(m[3]);
  if (/s/i.test(m[2] || '')) lat = -Math.abs(lat);
  if (/w/i.test(m[4] || '')) lon = -Math.abs(lon);
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}
const hasSite = (rig) => Number.isFinite(rig?.lat) && Number.isFinite(rig?.lon);
const fmtAngle = (a) => `${Math.round(a * 10) / 10}°`;
// N.I.N.A. shows the position angle after a plate solve, so a N.I.N.A. rig's
// angles are shown and typed that way; they're still kept as the ASIAIR's.
// The conversion is its own inverse, so it works both ways.
const shownAngle = (rig, a) => (isNina(rig) ? paToAsiair(a) : a);

function loadState() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) {
      const s = JSON.parse(raw);
      if (s && Array.isArray(s.rigs) && Array.isArray(s.targets)) return upgrade(s);
    }
  } catch { /* storage blocked or bad data: start fresh */ }
  return defaultState();
}

// A browser with nothing saved yet: the first visit, which gets the tour.
const firstVisit = (() => { try { return !localStorage.getItem(STORE_KEY); } catch { return false; } })();
let state = loadState();
function save() {
  tidyLists(state);
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch { /* fine: nothing kept */ }
  autoBackupSoon();
  appBackupSoon();
}

const rigById = (id) => state.rigs.find((r) => r.id === id);
const selected = () => state.targets.find((t) => t.id === state.selectedId) || null;
// The targets of the list in use (all of them while there's only one list).
const listTargets = () => state.targets.filter((t) => inUse(state, t));
const listInUse = () => listById(state, state.listId);

// ---- dom helpers ---------------------------------------------------------
const $ = (sel) => document.querySelector(sel);
function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') n.className = v;
    else if (k === 'style') n.style.cssText = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v);
  }
  for (const k of kids) n.append(k);
  return n;
}
const fmtDeg = (d) => (d >= 1 ? `${d.toFixed(2)}°` : `${(d * 60).toFixed(1)}′`);

// ---- sky view ------------------------------------------------------------
let aladin = null;
let overlay = null;
let labels = null;
// The selected target sits at the centre of the view: dragging the sky moves
// it. Moves the page makes itself (going to a target) are ignored briefly.
let ignoreMovesUntil = 0;
let moveFrame = 0;
let saveTimer = 0;

// Known copies of each survey, most dependable first. The first copy that
// answers is used, so the view still works when one server is down. Only if
// none answers is the CDS registry asked for others.
const SURVEY_MIRRORS = {
  'P/DSS2/color': ['https://skies.esac.esa.int/DSSColor', 'https://irsa.ipac.caltech.edu/data/hips/CDS/DSS2/color', 'https://alasky.cds.unistra.fr/DSS/DSSColor'],
  'P/DSS2/red': ['https://irsa.ipac.caltech.edu/data/hips/CDS/DSS2/red', 'https://alasky.cds.unistra.fr/DSS/DSS2Merged'],
  'CDS/P/PanSTARRS/DR1/color-z-zg-g': ['https://alasky.cds.unistra.fr/Pan-STARRS/DR1/color-z-zg-g'],
  'P/SDSS9/color': ['https://irsa.ipac.caltech.edu/data/hips/CDS/SDSS/DR9/color', 'https://alasky.cds.unistra.fr/SDSS/DR9/color'],
  'P/Mellinger/color': ['https://alasky.cds.unistra.fr/MellingerRGB'],
  'CDS/P/DESI-Legacy-Surveys/DR10/color': ['https://alasky.cds.unistra.fr/DESI-legacy-surveys/DR10/CDS_P_DESI-Legacy-Surveys_DR10_color'],
  // Narrowband, for framing emission nebulae that DSS barely shows. NSNS is an
  // amateur survey (about 6″ per pixel), Finkbeiner a coarse whole-sky H-alpha map.
  'simg.de/P/NSNS/DR0_2/ohs8': ['https://alasky.cds.unistra.fr/simg.de/simg.de_P_NSNS_DR0_2_ohs8', 'https://alaskybis.cds.unistra.fr/simg.de/simg.de_P_NSNS_DR0_2_ohs8'],
  'CDS/P/Finkbeiner': ['https://skies.esac.esa.int/FinkbeinerHa', 'https://alasky.cds.unistra.fr/FinkbeinerHalpha'],
  // Dust: Planck's 857 GHz map (about 5′), which shows the faint dust (IFN) away from the Milky Way.
  'CDS/P/PLANCK/R3/HFI857': ['https://alasky.cds.unistra.fr/PLANCK/R3/HFI_SkyMap_857_R3', 'https://alaskybis.cds.unistra.fr/PLANCK/R3/HFI_SkyMap_857_R3'],
  // Dust along the Milky Way: AKARI at 140 µm (about 1′, sharper than Planck) for its dense clouds.
  'CDS/P/AKARI/FIS/WideL': ['https://alasky.cds.unistra.fr/AKARI-FIS/WideL', 'https://alaskybis.cds.unistra.fr/AKARI-FIS/WideL'],
  // Southern H-alpha: SHS (UK Schmidt, the southern Milky Way; this copy has no
  // Magellanic Cloud fields; about 1″) and SHASSA (the whole south, coarse). Toulouse's SHASSA copy
  // doesn't let other sites read its data tiles, so it can't stand in.
  'CDS/P/SHS': ['https://alasky.cds.unistra.fr/SHS', 'https://alaskybis.cds.unistra.fr/SHS'],
  'CDS/P/SHASSA/H': ['https://alasky.cds.unistra.fr/SHASSA-H3', 'https://alaskybis.cds.unistra.fr/SHASSA-H3'],
  // DSS blue plates, used in the southern mixes below.
  'CDS/P/DSS2/blue': ['https://alasky.cds.unistra.fr/DSS/DSS2-blue-XJ-S', 'https://alaskybis.cds.unistra.fr/DSS/DSS2-blue-XJ-S'],
};

// Mixes made in the browser: surveys tinted one colour each and added together.
// There's no southern OIII or SII survey, so these stand in for the northern
// narrowband one. The blue plates' band takes in OIII (500.7 nm), along with
// the stars' blue light.
const SURVEY_MIXES = {
  // Hα red, blue light green and blue: hydrogen red, blue-glowing gas cyan (HOO-like).
  'mix:shs-hoo': [
    { id: 'CDS/P/SHS', colormap: 'mix-red' },
    { id: 'CDS/P/DSS2/blue', colormap: 'mix-cyan' },
  ],
  // Natural colour, with the hydrogen glow added in red.
  'mix:dss-shs': [
    { id: 'P/DSS2/color' },
    { id: 'CDS/P/SHS', colormap: 'mix-red', opacity: 0.8 },
  ],
};
const isMix = (id) => Object.hasOwn(SURVEY_MIXES, id);
// How some single-band surveys are drawn. SHS's ready-made tiles burn out
// bright nebulae (Carina goes white), so its data tiles are used with a
// gentler stretch that keeps the bright cores and the faint gas.
const SURVEY_LOOK = {
  'CDS/P/SHS': { imgFormat: 'fits', minCut: 2600, maxCut: 14000, stretch: 'asinh' },
  // SHASSA's ready-made tiles barely show the faint shells it's best for (the Gum Nebula).
  'CDS/P/SHASSA/H': { imgFormat: 'fits', minCut: 300, maxCut: 8000, stretch: 'asinh' },
  // Data tiles here too: Aladin only adds a layer onto the one below when it's
  // drawn from data, not from ready-made JPEG tiles.
  'CDS/P/DSS2/blue': { imgFormat: 'fits', minCut: 6000, maxCut: 20000, stretch: 'asinh' },
  // Mellinger comes only as JPEG tiles with a light grey sky: darken the sky, keep the Milky Way.
  // Mellinger comes only as JPEG tiles, with a light grey sky: a gamma curve darkens
  // the background and keeps the faint stars and the Milky Way (cuts would clip them).
  'P/Mellinger/color': { gamma: 1.7 },
  // Planck, set for IFN away from the Milky Way: clean sky about 1 MJy/sr, IFN 2-16 (the Milky Way, hundreds, goes white).
  'CDS/P/PLANCK/R3/HFI857': { imgFormat: 'fits', minCut: 1, maxCut: 12, stretch: 'sqrt', colormap: 'grayscale' },
  // AKARI, set for the Milky Way: dark clouds off the plane read 25-50 MJy/sr, the plane itself 100-1300.
  'CDS/P/AKARI/FIS/WideL': { imgFormat: 'fits', minCut: 15, maxCut: 1500, stretch: 'asinh', colormap: 'grayscale' },
};
let mixLayers = [];   // names of the layers added over the base one
// Aladin has no plain one-colour maps, so the mixes' tints are made once: black to the colour.
const MIX_TINTS = { 'mix-red': ['#000000', '#ff2a1a'], 'mix-cyan': ['#000000', '#19d2ff'] };
let tintsMade = false;
function makeTints() {
  if (tintsMade || !aladin?.addColormap) return;
  for (const [name, colours] of Object.entries(MIX_TINTS)) aladin.addColormap(name, colours);
  tintsMade = true;
}

function withTimeout(promise, ms) {
  return Promise.race([promise, new Promise((_, no) => setTimeout(() => no(new Error('timeout')), ms))]);
}

// All copies are asked at once, but the first one in list order that answers
// wins, without waiting for slower copies further down the list.
async function firstAnswering(urls) {
  const checks = urls.map((u) => withTimeout(fetch(`${u}/properties`).then((r) => r.ok), 5000).catch(() => false));
  for (let i = 0; i < urls.length; i++) if (await checks[i]) return urls[i];
  return null;
}

async function pickSurveyUrl(id) {
  const known = SURVEY_MIRRORS[id] ?? [];
  const url = await firstAnswering(known);
  if (url) return url;
  try {
    const cdsId = id.startsWith('P/') ? `CDS/${id}` : id;
    const r = await withTimeout(fetch(`https://alasky.cds.unistra.fr/MocServer/query?ID=${encodeURIComponent(cdsId)}&fmt=json&get=record`), 5000);
    const rec = (await r.json())[0] || {};
    const listed = Object.keys(rec).filter((k) => /^hips_service_url(_\d+)?$/.test(k)).sort().map((k) => rec[k]);
    return await firstAnswering(listed.filter((u) => !known.includes(u)));
  } catch {
    return null; // registry unreachable too
  }
}

// Plain: no survey, just a dark sky, so your own pictures (and the outlines,
// frames and labels) stand out. The survey layer stays but is hidden.
const PLAIN = 'plain';
const PLAIN_SKY = 'rgb(9, 12, 17)';
const ALADIN_BACKGROUND = 'rgb(60, 60, 60)'; // Aladin's own, seen around the sky at wide fields

// Plain hides the survey by making the base layer see-through. Aladin keeps
// each survey's layer once loaded and hands the same one back later, so the
// hidden layer is made opaque again as soon as anything else is chosen.
let hiddenBase = null;

// The survey goes in the bottom layer, as Aladin's setBaseImageLayer does, except
// when that layer is one of your pictures: Aladin drops a survey that fails to
// load, and the bottom layer can then be a picture. The survey then gets a layer
// of its own and your pictures are put back on top of it.
const SURVEY_LAYER = 'sky-survey';
function surveyLayerName() {
  const bottom = aladin?.getStackLayers?.()?.[0];
  return bottom && !isPictureLayer(bottom) ? bottom : SURVEY_LAYER;
}
function setSurveyLayer(layer, { restack = true } = {}) {
  const name = surveyLayerName();
  const onTop = !aladin.getStackLayers().includes(name);
  aladin.setOverlayImageLayer(layer, name);
  // (A mix puts the pictures back itself, once its other layers are in.)
  if (restack && (onTop || name === SURVEY_LAYER)) restackImages();
}
function unhideBase() {
  try { hiddenBase?.setOpacity(1); } catch { /* already gone */ }
  hiddenBase = null;
}

let surveyRequest = 0;
async function showSurvey(id) {
  const box = $('#sky-error');
  const request = ++surveyRequest;
  if (id === PLAIN) {
    box.hidden = true;
    showCredits(id);
    clearMix();
    // At start-up Aladin's first survey is still being put in place, so this
    // is done again for a few seconds, unless another survey is chosen.
    const hide = () => {
      if (request !== surveyRequest) return;
      try {
        const base = aladin?.getOverlayImageLayer(surveyLayerName());
        if (base && base !== hiddenBase) { unhideBase(); hiddenBase = base; }
        hiddenBase?.setOpacity(0);
        aladin?.setBackgroundColor(PLAIN_SKY);
      } catch { /* not ready */ }
    };
    hide();
    for (const ms of [300, 1000, 2500, 5000]) setTimeout(hide, ms);
    return;
  }
  unhideBase();
  try { aladin?.setBackgroundColor(ALADIN_BACKGROUND); } catch { /* not ready */ }
  if (isMix(id)) { await showMix(id, request); return; }
  const url = await pickSurveyUrl(id);
  if (request !== surveyRequest) return; // another survey was chosen meanwhile
  if (!url) {
    const name = $(`#survey option[value="${id}"]`)?.textContent || 'That survey';
    const onlyCds = (SURVEY_MIRRORS[id] ?? []).every((u) => u.includes('cds.unistra.fr'));
    box.hidden = false;
    box.textContent = onlyCds
      ? `${name} only comes from CDS in Strasbourg, which isn’t answering just now. DSS colour, DSS red and SDSS colour come from other servers.`
      : `${name} can’t be reached just now. Try DSS colour, which has several copies.`;
    return;
  }
  box.hidden = true;
  showCredits(id);
  clearMix();
  if (aladin) setSurveyLayer(A.imageHiPS(url, { name: id, ...(SURVEY_LOOK[id] ?? {}) }));
}

// Credits under the sky for the surveys that ask for one.
function showCredits(id) {
  const parts = isMix(id) ? SURVEY_MIXES[id].map((p) => p.id) : [id];
  document.querySelector('.nsns-credit').hidden = !parts.some((p) => p.includes('NSNS'));
  document.querySelector('.shs-credit').hidden = !parts.includes('CDS/P/SHS');
  document.querySelector('.shassa-credit').hidden = !parts.includes('CDS/P/SHASSA/H');
  document.querySelector('.planck-credit').hidden = !parts.includes('CDS/P/PLANCK/R3/HFI857');
  document.querySelector('.akari-credit').hidden = !parts.includes('CDS/P/AKARI/FIS/WideL');
}

function clearMix() {
  for (const name of mixLayers) { try { aladin?.removeImageLayer(name); } catch { /* already gone */ } }
  mixLayers = [];
}

// A mix: the first survey is the base layer, the others are added over it.
async function showMix(id, request) {
  const box = $('#sky-error');
  const parts = SURVEY_MIXES[id];
  const urls = await Promise.all(parts.map((p) => pickSurveyUrl(p.id)));
  if (request !== surveyRequest) return;
  if (urls.some((u) => !u)) {
    const name = $(`#survey option[value="${id}"]`)?.textContent || 'That mix';
    box.hidden = false;
    box.textContent = `${name} needs surveys that only come from CDS in Strasbourg, which isn’t answering just now. DSS colour comes from other servers.`;
    return;
  }
  box.hidden = true;
  showCredits(id);
  clearMix();
  if (!aladin) return;
  makeTints();
  const layer = (p, url, i) => A.imageHiPS(url, {
    name: `${id}-${i}`, ...(SURVEY_LOOK[p.id] ?? {}), ...(p.colormap ? { colormap: p.colormap } : {}),
    ...(i ? { additive: true, opacity: p.opacity ?? 1 } : {}),
  });
  setSurveyLayer(layer(parts[0], urls[0], 0), { restack: false });
  parts.slice(1).forEach((p, j) => {
    const name = `${id}-${j + 1}`;
    aladin.setOverlayImageLayer(layer(p, urls[j + 1], j + 1), name);
    mixLayers.push(name);
  });
  restackImages();
}

// Labels and object marks on the sky (object names, panel numbers,
// constellations) get a dark outline, so they stay readable over bright nebulae and galaxy cores. Aladin
// Lite draws every catalogue's labels with one shared routine, so it's
// replaced once, drawing the same text the same way plus the outline.
function outlineLabels(catalog) {
  const proto = Object.getPrototypeOf(catalog);
  if (!proto || proto.outlinedLabels || typeof proto.drawSourceLabel !== 'function') return;
  proto.outlinedLabels = true;
  proto.drawSourceLabel = function drawOutlinedLabel(src, ctx) {
    if (!src || !src.isShowing || !src.x || !src.y) return;
    const text = src.data?.[this.labelColumn];
    if (!text) return;
    const x = src.x + this.sourceSize / 2;
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.8)';
    ctx.strokeText(text, x, src.y);
    ctx.restore();
    ctx.fillText(text, x, src.y);
  };
  // The object marks (circles, and squares for dark nebulae) get the same
  // outline. Aladin draws each mark once into a small cached canvas, centred
  // on the object; it's made 4px bigger here for the outline.
  const Cat = proto.constructor;
  if (typeof Cat?.createShape !== 'function') return;
  const plain = Cat.createShape;
  Cat.createShape = function createOutlinedShape(shape, color, size) {
    if (typeof shape !== 'string') return plain.call(this, shape, color, size);
    const pad = 2;
    const c = document.createElement('canvas');
    c.width = c.height = size + 2 * pad;
    const g = c.getContext('2d');
    const path = () => {
      g.beginPath();
      const m = pad;
      const n = size;
      if (shape === 'circle') g.arc(m + n / 2, m + n / 2, n / 2 - 1, 0, 2 * Math.PI);
      else if (shape === 'plus') { g.moveTo(m + n / 2, m); g.lineTo(m + n / 2, m + n); g.moveTo(m, m + n / 2); g.lineTo(m + n, m + n / 2); }
      else if (shape === 'cross') { g.moveTo(m, m); g.lineTo(m + n - 1, m + n - 1); g.moveTo(m + n - 1, m); g.lineTo(m, m + n - 1); }
      else if (shape === 'rhomb') { g.moveTo(m + n / 2, m); g.lineTo(m, m + n / 2); g.lineTo(m + n / 2, m + n); g.lineTo(m + n, m + n / 2); g.closePath(); }
      else if (shape === 'triangle') { g.moveTo(m + n / 2, m); g.lineTo(m, m + n - 1); g.lineTo(m + n - 1, m + n - 1); g.closePath(); }
      else g.rect(m + 1, m + 1, n - 2, n - 2);
    };
    g.lineJoin = 'round';
    path(); g.lineWidth = 4; g.strokeStyle = 'rgba(0, 0, 0, 0.8)'; g.stroke();
    path(); g.lineWidth = 2; g.strokeStyle = color; g.stroke();
    return c;
  };
}

async function initSky() {
  try {
    await A.init;
  } catch (e) {
    const box = $('#sky-error');
    box.hidden = false;
    box.textContent = `The sky view could not start (${e}). It needs WebGL 2 and an internet connection.`;
    return;
  }
  const t = startTarget;
  // Back where you were looking last time (a shared link goes to its target instead).
  const was = /share=/.test(location.hash) ? null : savedView();
  aladin = A.aladin('#aladin', {
    survey: 'https://skies.esac.esa.int/DSSColor', // replaced by showSurvey below
    fov: was?.fov ?? 4,
    target: was ? `${was.ra} ${was.dec}` : t ? `${t.ra} ${t.dec}` : '10.6847 41.2690', // M31
    cooFrame: 'ICRS',
    showReticle: true,
    showCooGrid: false,
    showFullscreenControl: false,
    showLayersControl: false,
    showGotoControl: false,
    showShareControl: false,
    showProjectionControl: false,
    // No frame picker or mouse coordinates: imagers work in J2000, and the
    // target's RA and Dec are in its card.
    showFrame: false,
    showCooLocation: false,
  });
  applySkyLook();
  // Aladin changes the survey's brightness and contrast while the right mouse
  // button is dragged, with no way back in the planner, so the right button is
  // kept from reaching it (the planner uses it for nothing).
  const skyBox = $('#aladin');
  const rightButton = (e) => {
    const down = e.type.endsWith('down') || e.type.endsWith('up') || e.type === 'contextmenu';
    if (down ? e.button === 2 : (e.buttons & 2)) { e.stopImmediatePropagation(); e.preventDefault(); }
  };
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'mousedown', 'mousemove', 'mouseup', 'contextmenu']) {
    skyBox.addEventListener(type, rightButton, { capture: true });
  }
  overlay = A.graphicOverlay({ lineWidth: 2 });
  aladin.addOverlay(overlay);
  // The dimming is redrawn in the same frame as Aladin's own outlines, so it
  // keeps up while the sky is dragged (Aladin's move events are throttled).
  // drawAllOverlays is Aladin's internal per-frame drawing; without it the
  // move events still redraw it, just a little behind.
  const view = aladin.view;
  if (typeof view?.drawAllOverlays === 'function') {
    const drawOverlays = view.drawAllOverlays.bind(view);
    view.drawAllOverlays = (...args) => { const r = drawOverlays(...args); drawDim(); return r; };
  }
  labels = A.catalog({ name: 'Panes', sourceSize: 0, displayLabel: true, labelColumn: 'name', labelColor: '#ffffff', labelFont: '12px sans-serif' });
  aladin.addCatalog(labels);
  outlineLabels(labels);
  ignoreMovesUntil = Date.now() + 1500;
  aladin.on('positionChanged', () => { if (found) requestAnimationFrame(placeFound); else if (!selected()) browseMoved(); });
  aladin.on('zoomChanged', () => { skyMoved(); if (found) requestAnimationFrame(placeFound); else if (!selected()) browseMoved(); });
  window.addEventListener('resize', () => { dimSoon(); if (found) placeFound(); browseMoved(); if (!$('#editor').hidden) placeEditor($('#editor')); });
  aladin.on('positionChanged', (e) => {
    skyMoved();
    if (!e || !Number.isFinite(e.ra) || Date.now() < ignoreMovesUntil) return;
    viewMoved(e.ra, e.dec);
  });
  // Clicking a labelled object on the sky finds it (see setupFastDrag).
  setupFastDrag($('#aladin'));
  attachSky(aladin);
  attachCoverageSky(aladin, A);
  if (t && !was) frameTarget(t);
  // Shapes added while the view is still starting up get lost, so draw
  // again once it has had a moment, and after the survey is chosen.
  draw();
  setTimeout(() => { draw(); placeAddHere(); }, 400);
  showSurvey(state.survey).then(draw).then(warmTargetData);
  // Your images are redrawn as the view moves (see skyLayers: its handlers are the ones Aladin keeps).
  showLayer = skyLayers(A, aladin, { onMove: () => { skyMoved(); keepView(); dimSoon(); } });
  for (const l of LAYERS) if (state.layers?.[l.id]) applyLayer(l.id, true);
  updateSolar();
  // Now moves on: the sky and the When chart's marker keep up.
  setInterval(() => { if (!simTime) { updateSolar(); moveNightMarker(); if (timeSorted()) renderTargets(); } }, 60000);
}

// Once the sky is up, fetch the target lists in the background (when the browser is
// idle) so Suggest a target and a target's gases appear at once, without
// competing with the sky pictures for the connection.
function warmTargetData() {
  const go = () => { loadGases(); warmSuggest(); };
  setTimeout(() => (window.requestIdleCallback ? requestIdleCallback(go, { timeout: 10000 }) : go()), 3000);
}

// The view's centre moved (by dragging): the selected target follows it.
function viewMoved(ra, dec) {
  const t = selected();
  // Browsing: the frame at the view centre (or a found object's card) keeps up.
  if (!t) {
    if (found) requestAnimationFrame(placeFound);
    else browseMoved();
    return;
  }
  if (t.locked) return;
  t.ra = ((ra % 360) + 360) % 360;
  t.dec = dec;
  if (!moveFrame) {
    moveFrame = requestAnimationFrame(() => {
      moveFrame = 0;
      draw();
      renderEditor();
    });
  }
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { save(); renderTargets(); }, 400);
}

// Aladin moves the sky exactly with the pointer, which feels slow for
// framing. Mouse drags are taken over here and move the sky DRAG_SPEEDS
// times as far. Touch (pinch and drag on a tablet) is left to Aladin.
const DRAG_SPEEDS = [1, 1.5, 2];
function applySkyLook() {
  aladin?.setProjection?.(state.skyLook === 'dome' ? 'STG' : 'SIN');
  showLayer?.redrawDaylight?.();
}
const dragSpeed = () => (DRAG_SPEEDS.includes(state.dragSpeed) ? state.dragSpeed : 1.5);
function setupFastDrag(box) {
  let last = null;
  let start = null; // where a press began: a press that hardly moves is a click
  box.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || !(e.target instanceof HTMLCanvasElement)) return;
    start = { x: e.clientX, y: e.clientY, moved: false };
    // The sky view drags by itself at 1×, except when turned as seen from the rig.
    if (dragSpeed() === 1 && !showLayer?.isTurned?.()) return;
    e.stopPropagation();
    e.preventDefault();
    last = { x: e.clientX, y: e.clientY };
    box.style.cursor = 'grabbing';
  }, true);
  window.addEventListener('mousemove', (e) => {
    if (!start) return;
    if (!start.moved && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 4) return;
    start.moved = true;
    if (!last || !aladin) return;
    e.stopPropagation();
    const k = dragSpeed();
    const dx = (e.clientX - last.x) * k;
    const dy = (e.clientY - last.y) * k;
    last = { x: e.clientX, y: e.clientY };
    ignoreMovesUntil = Date.now() + 100;
    // Turned as seen from the rig: move in altitude and azimuth, horizon kept level.
    const turned = showLayer?.dragTurned?.(dx, dy);
    if (turned) { viewMoved(turned[0], turned[1]); return; }
    const [w, h] = aladin.getSize();
    const c = aladin.pix2world(w / 2 - dx, h / 2 - dy);
    if (!c || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) return;
    aladin.gotoRaDec(c[0], c[1]);
    viewMoved(c[0], c[1]);
  }, true);
  window.addEventListener('mouseup', (e) => {
    if (!start) return;
    const clicked = !start.moved;
    start = null;
    if (last) {
      e.stopPropagation();
      last = null;
      box.style.cursor = '';
    }
    // A click (no drag) on a labelled object finds it, at any drag speed.
    if (clicked && showLayer?.objectAt) {
      const r = box.getBoundingClientRect();
      const o = showLayer.objectAt(e.clientX - r.left, e.clientY - r.top);
      if (o) objectClicked(o);
    }
  }, true);

  // Touch in the turned view (as seen from the rig): a one-finger drag moves in
  // altitude and azimuth with the horizon kept level, as the mouse does. Two
  // fingers (pinch to zoom) are left to the sky view, which levels it after.
  let touch = null;
  box.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) { touch = null; return; }
    if (!showLayer?.isTurned?.() || !(e.target instanceof HTMLCanvasElement)) return;
    const t = e.touches[0];
    touch = { id: t.identifier, x: t.clientX, y: t.clientY, startX: t.clientX, startY: t.clientY, moved: false };
    e.stopPropagation();   // the sky view doesn't start its own drag
  }, { capture: true, passive: true });
  window.addEventListener('touchmove', (e) => {
    if (!touch) return;
    if (e.touches.length !== 1) { touch = null; return; }
    const t = e.touches[0];
    if (t.identifier !== touch.id) return;
    e.stopPropagation();
    if (e.cancelable) e.preventDefault();   // no page scroll under the finger
    if (!touch.moved && Math.hypot(t.clientX - touch.startX, t.clientY - touch.startY) < 4) return;
    touch.moved = true;
    const dx = t.clientX - touch.x;
    const dy = t.clientY - touch.y;
    touch.x = t.clientX;
    touch.y = t.clientY;
    ignoreMovesUntil = Date.now() + 100;
    const c = showLayer?.dragTurned?.(dx, dy);
    if (c) viewMoved(c[0], c[1]);
  }, { capture: true, passive: false });
  const touchDone = () => { touch = null; };
  window.addEventListener('touchend', touchDone, true);
  window.addEventListener('touchcancel', touchDone, true);
}

function frameTarget(t) {
  if (!aladin) return;
  const rig = rigById(t.rigId);
  if (!rig) return;
  const ext = mosaicExtent({ cols: t.cols, rows: t.rows, overlap: t.overlap, fov: rigFov(rig) });
  ignoreMovesUntil = Date.now() + 600;
  aladin.gotoRaDec(t.ra, t.dec);
  aladin.setFoV(Math.min(180, Math.max(ext.width, ext.height) * 1.8));
}

// Put the view's centre on a target without changing the zoom.
function centreOn(t) {
  if (!aladin) return;
  ignoreMovesUntil = Date.now() + 600;
  aladin.gotoRaDec(t.ra, t.dec);
}

// Mosaics other than the selected one are drawn faintly, so the one being
// worked on stands out.
const OTHER_OPACITY = 0.35;

let comparing = false;   // Compare rigs (target panel): not kept, it's a quick look
function draw() {
  if (!overlay) return;
  overlay.removeAll();
  labels.removeAll();
  const sel = selected();
  dimPanels = null;
  const panes = [];
  for (const t of state.targets) {
    if (!inUse(state, t) && t.id !== sel?.id) continue;
    const rig = rigById(t.rigId);
    if (!rig) continue;
    const isSel = sel && t.id === sel.id;
    const panels = mosaicPanels({ centre: t, pa: targetPa(t), cols: t.cols, rows: t.rows, overlap: t.overlap, fov: rigFov(rig) });
    // Labels match the names each controller gets: ASIAIR "row-col", Target
    // Scheduler "Panel n" in shooting order.
    const shot = isNina(rig) ? orderPanels(panels, t.order, targetPa(t)) : null;
    const prog = isSel ? panelProgress(t, rig) : null;
    if (isSel) dimPanels = t.locked ? panels : null;
    for (const p of panels) {
      overlay.add(A.polygon(p.corners.map((c) => [...c]), { color: rig.color, lineWidth: isSel ? 2.5 : 1, opacity: isSel ? (t.locked ? LOCKED_OPACITY : 1) : OTHER_OPACITY }));
      const pr = prog?.byIndex.get(p.index);
      const mark = pr ? (pr.done >= pr.need ? ' ✓' : ` ${pr.done}/${pr.need}`) : '';
      if (isSel && panels.length > 1) panes.push(A.source(p.ra, p.dec, { name: `${shot ? `Panel ${shot.indexOf(p) + 1}` : `${p.row}-${p.col}`}${mark}` }));
      if (isSel && p.index === 1) {
        // A short tick inside the top edge of pane 1 shows which way is "up" for the camera.
        const [tl, tr] = p.corners;
        const mid = [(tl[0] + tr[0]) / 2, (tl[1] + tr[1]) / 2];
        overlay.add(A.polyline([[...mid], [p.ra + (mid[0] - p.ra) * 0.8, p.dec + (mid[1] - p.dec) * 0.8]], { color: rig.color, lineWidth: 3 }));
      }
    }
  }
  // Compare rigs: every other rig's single frame on the selected target, at its angle.
  if (comparing && sel) {
    for (const r of state.rigs) {
      if (r.id === sel.rigId) continue;
      const [p] = mosaicPanels({ centre: sel, pa: targetPa(sel), cols: 1, rows: 1, overlap: 0, fov: rigFov(r) });
      overlay.add(A.polygon(p.corners.map((c) => [...c]), { color: r.color, lineWidth: 1.5, opacity: 0.95, lineDash: [5, 4] }));
      panes.push(A.source(p.corners[0][0], p.corners[0][1], { name: r.name }));
    }
  }
  const rig = activeRig();
  if (found && rig) {
    const { cols, rows } = foundSize();
    const panels = mosaicPanels({ centre: found, pa: rigAngle(rig), cols, rows, overlap: isSa(rig) ? SA_OVERLAP : DEFAULT_OVERLAP, fov: rigFov(rig) });
    for (const p of panels) overlay.add(A.polygon(p.corners.map((c) => [...c]), { color: rig.color, lineWidth: 1.5, opacity: 0.9, lineDash: [6, 4] }));
  }
  if (browsing()) {
    for (const p of browseFrame()) overlay.add(A.polygon(p.corners.map((c) => [...c]), { color: rig.color, lineWidth: 1.5, opacity: 0.8, lineDash: [6, 4] }));
  }
  if (panes.length) labels.addSources(panes);
  dimSoon();
}

// ---- locked target: the sky outside its panels dimmed ------------------
// A canvas between Aladin's sky picture and its drawing layer, so only the
// picture darkens: outlines and labels stay as they are. The object outlines
// fade too, so the target stands out. Unlocking brings the full sky back.
const LOCKED_OPACITY = 0.75;
const DIM = 'rgba(0, 0, 0, 0.6)';
let dimPanels = null;
let dimCanvas = null;
let dimPending = false;
let outlinesFaded = false;
function dimSoon() {
  if (dimPending) return;
  dimPending = true;
  requestAnimationFrame(() => { dimPending = false; drawDim(); });
}
function drawDim() {
  if (!aladin) return;
  if (!dimCanvas) {
    const img = document.querySelector('#aladin .aladin-imageCanvas');
    if (!img) return;
    dimCanvas = document.createElement('canvas');
    dimCanvas.className = 'sky-dim';
    // Placed here rather than in style.css, so a stale cached style sheet can't leave it covering the sky.
    dimCanvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;display:none';
    img.after(dimCanvas);
  }
  const on = !!dimPanels;
  if (on !== outlinesFaded) { outlinesFaded = on; showLayer?.fadeOutlines?.(on); }
  if (!on) {
    // Off: emptied as well as hidden, so nothing dim can show whatever the styles say.
    if (dimCanvas.style.display !== 'none') {
      dimCanvas.style.display = 'none';
      dimCanvas.getContext('2d').clearRect(0, 0, dimCanvas.width, dimCanvas.height);
    }
    return;
  }
  dimCanvas.style.display = 'block';
  const [w, h] = aladin.getSize();
  const dpr = window.devicePixelRatio || 1;
  if (dimCanvas.width !== Math.round(w * dpr) || dimCanvas.height !== Math.round(h * dpr)) {
    dimCanvas.width = Math.round(w * dpr);
    dimCanvas.height = Math.round(h * dpr);
  }
  const g = dimCanvas.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.globalCompositeOperation = 'source-over';
  g.clearRect(0, 0, w, h);
  g.fillStyle = DIM;
  g.fillRect(0, 0, w, h);
  // Cut each panel out at full strength.
  g.globalCompositeOperation = 'destination-out';
  g.fillStyle = '#000';
  for (const p of dimPanels) {
    const pts = p.corners.map(([ra, dec]) => aladin.world2pix(ra, dec));
    // A corner off the visible sphere: leave the sky undimmed rather than guess.
    if (pts.some((q) => !q || !Number.isFinite(q[0]))) { g.clearRect(0, 0, w, h); return; }
    g.beginPath();
    pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
    g.fill();
  }
}

// ---- sky layers ----------------------------------------------------------
// Grid, constellations and Messier objects, switched on and off with the
// chips under the header. Which ones are on is kept with the rest.
let showLayer = null;

// Sky surveys deep enough to show faint galaxies: PGC labels come on with them.
const isDeepSky = (id) => /DESI-Legacy/.test(String(id || ''));
const DEEP_LAYERS = ['pgc', 'sdss'];

function applyLayer(id, on) {
  // Your own pictures are drawn by myimages.js.
  if (LAYERS.find((l) => l.id === id)?.mine) { showPictures(on); return; }
  if (!showLayer) return;
  if (SOLAR_LAYERS.includes(id) || LOCAL_LAYERS.includes(id)) setTimeout(() => { solarKey = ''; updateSolar(); });
  const err = $('#layer-error');
  showLayer(id, on).then(() => { err.hidden = true; }).catch(() => {
    err.hidden = false;
    err.textContent = `Couldn’t load the ${LAYERS.find((l) => l.id === id)?.short ?? id} overlay just now. Try again in a moment.`;
    state.layers[id] = false;
    save();
    renderLayerChips();
  });
}

function renderLayerChips() {
  renderChipGroup($('#layer-chips'), 'sky');
  renderChipGroup($('#object-chips'), 'objects');
  renderChipGroup($('#solar-chips'), 'solar');
  // The keep-away distances only matter while the ring is shown.
  $('#moon-keep').hidden = !state.layers?.moonkeep;
}
const SOLAR_LAYERS = LAYERS.filter((l) => l.group === 'solar').map((l) => l.id);

function renderChipGroup(box, group) {
  box.replaceChildren(...LAYERS.filter((l) => l.group === group).map((l) => {
    const on = !!state.layers?.[l.id];
    return el('button', {
      type: 'button', class: `chip${on ? ' on' : ''}`, 'aria-pressed': String(on), title: l.zoomed === 'deep' ? `${l.label}. Shown when zoomed in to about 1.5° or closer.` : l.zoomed === 'sdss' ? `${l.label}. Marks from about 30′ across, labels under about 15′.` : l.zoomed ? `${l.label}. Shown when zoomed in to about 20° or closer.` : l.label, style: `--chip:${l.colour}`,
      onclick: () => {
        state.layers = { ...(state.layers || {}), [l.id]: !on };
        save();
        renderLayerChips();
        applyLayer(l.id, !on);
      },
    }, l.short);
  }));
}

// ---- rigs ----------------------------------------------------------------
let editingRigId = null;

// The rig in use: the selected target's rig, or else the one picked last.
// New targets get it, and picking a rig in the list gives it to the
// selected target too.
const activeRig = () => rigById(selected()?.rigId) || rigById(state.lastRigId) || state.rigs[0] || null;

// Give a target another rig. Overlap and panel order follow the rig's usual
// ones, unless they were changed by hand.
function setTargetRig(t, rigId) {
  t.rigId = rigId;
  const sa = isSa(rigById(rigId));
  if (sa && t.overlap === DEFAULT_OVERLAP) t.overlap = SA_OVERLAP;
  if (!sa && t.overlap === SA_OVERLAP) t.overlap = DEFAULT_OVERLAP;
  if (sa && t.order === 'rows') t.order = 'serpentine';
  if (!sa && t.order === 'serpentine') t.order = 'rows';
}

function useRig(id) {
  state.lastRigId = id;
  const t = selected();
  if (t && t.rigId !== id) setTargetRig(t, id);
  // Picking a rig folds the list away; its heading then shows the rig in use.
  state.rigsFolded = true;
  changed();
}

const COG_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';

function renderRigs() {
  const list = $('#rig-list');
  list.replaceChildren();
  if (cloudWait) {
    $('#cloud-note-text').textContent = cloudWaitText();
    $('#rig-hint').hidden = true;
    $('#rig-start').hidden = true;
    showFold('rigs');
    list.append(el('li', { class: 'empty cloud-wait-note' }, el('span', { class: 'spin', 'aria-hidden': 'true' }), cloudWaitText()));
    return;
  }
  if (!state.rigs.length) list.append(el('li', { class: 'empty' }, 'Add a rig to see its field of view.'));
  const active = activeRig();
  $('#rig-hint').hidden = state.rigs.length < 2;
  // Until the example rig is changed or another added, point new users at setting up theirs.
  $('#rig-start').hidden = !(state.rigs.length === 1 && state.rigs[0].name === 'Example rig' && editingRigId !== state.rigs[0].id);
  showFold('rigs');
  for (const r of state.rigs) {
    const f = rigFov(r);
    const inUse = r.id === active?.id;
    const cls = ['rig', inUse ? 'in-use' : '', r.id === editingRigId ? 'editing' : ''].join(' ').trim();
    const cog = el('button', {
      type: 'button', class: 'rig-settings', title: `${r.name} settings`, 'aria-label': `${r.name} settings`,
      onclick: (e) => { e.stopPropagation(); if (editingRigId === r.id) closeRigForm(); else openRigForm(r.id); renderRigs(); },
    });
    cog.innerHTML = COG_SVG;
    list.append(el('li', { class: cls, style: `--rig:${r.color}`, title: inUse ? `Planning with ${r.name}` : `Plan with ${r.name}`, 'aria-current': inUse ? 'true' : 'false', onclick: () => useRig(r.id) },
      el('span', { class: 'dot', style: `background:${r.color}` }),
      el('span', { class: 'name' }, r.name),
      el('span', { class: 'meta' }, `${fmtDeg(f.width)} × ${fmtDeg(f.height)} · ${fmtAngle(shownAngle(r, rigAngle(r)))}`),
      cog));
  }
  renderMonitorRigs();
}

// The rigs and sky view cards fold away to one line, which then shows the
// rig in use or the sky survey. Remembered with the plan.
const FOLDS = {
  rigs: {
    card: '#rigs-card', key: 'rigsFolded', also: [],
    current: () => { const r = activeRig(); return r ? [el('span', { class: 'dot', style: `background:${r.color}` }), r.name] : []; },
  },
  images: {
    card: '#images-card', key: 'imagesFolded', also: [],
    current: () => [$('#image-summary')?.dataset.count || ''],
  },
  targets: {
    card: '#targets-card', key: 'targetsFolded', also: ['#target-head-tools'],
    current: () => [state.targets.length ? `${state.targets.length} target${state.targets.length === 1 ? '' : 's'}` : ''],
  },
  view: {
    card: '#view-card', key: 'viewFolded', also: [],
    current: () => {
      const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      icon.setAttribute('viewBox', '0 0 12 12');
      icon.setAttribute('class', 'sky-icon');
      icon.setAttribute('aria-hidden', 'true');
      icon.innerHTML = '<circle cx="6" cy="6" r="5" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="4.3" cy="4.6" r="1" fill="currentColor"/><circle cx="7.6" cy="7.4" r="0.8" fill="currentColor"/>';
      return [icon, $('#survey').selectedOptions[0]?.textContent.replace(/\s*\(.*\)$/, '') ?? ''];
    },
  },
};

function showFold(id) {
  const f = FOLDS[id];
  const folded = !!state[f.key];
  const card = $(f.card);
  card.classList.toggle('folded', folded);
  card.querySelector('.fold-body').hidden = folded;
  for (const sel of f.also) $(sel).hidden = folded;
  card.querySelector(`[data-fold="${id}"]`).setAttribute('aria-expanded', String(!folded));
  card.querySelector(`[data-fold-current="${id}"]`).replaceChildren(...(folded ? f.current() : []));
}

function setupFolds() {
  for (const id of Object.keys(FOLDS)) {
    document.querySelector(`[data-fold="${id}"]`).addEventListener('click', () => {
      state[FOLDS[id].key] = !state[FOLDS[id].key];
      if (id === 'rigs' && state.rigsFolded && editingRigId) closeRigForm();
      showFold(id);
      save();
    });
    showFold(id);
  }
}

// ---- a site's own horizon ---------------------------------------------------
// Picked in the rig form from a Stellarium landscape's horizon list or a N.I.N.A.
// .hrz file, kept with the rig (and so in the saved file).
let formHorizon = null;
function showFormHorizon() {
  const info = $('#rig-horizon-info');
  info.classList.remove('warn');
  if (formHorizon) {
    const { low, high } = horizonRange(formHorizon.points);
    info.textContent = `${formHorizon.name}: ${formHorizon.points.length} points, ${Math.round(low)}° to ${Math.round(high)}°. Targets count as up only above it (and the lowest altitude).`;
  } else {
    info.textContent = 'None: only the lowest altitude counts.';
  }
  $('#rig-horizon-clear').hidden = !formHorizon;
  $('#rig-horizon-save').hidden = !formHorizon;
  $('#rig-horizon-trace').textContent = formHorizon ? 'Trace again…' : 'Trace with the camera…';
  $('#rig-horizon-load').textContent = formHorizon ? 'Load another…' : 'Load horizon file…';
}
// Phones and tablets trace the skyline with the camera (the main way there); computers say to do it on one.
function showHorizonWays() {
  const tracing = canTrace();
  $('#rig-horizon-trace').hidden = !tracing;
  const tip = $('#rig-horizon-tip');
  tip.hidden = tracing || matchMedia('(pointer: coarse)').matches;
  if (tip.hidden) return;
  tip.replaceChildren('Use ', el('a', { href: 'https://astroimagingtools.com/astro-target-planner/#get', target: '_blank', rel: 'noopener' }, 'the app on your phone'),
    appPlatform === 'mac' && appDirect
      ? ' to create a horizon. It reaches this Mac through iCloud.'
      : ' to create a horizon file, then load it here.');
}
function setupHorizonPicker() {
  const input = $('#rig-horizon-file');
  $('#rig-horizon-load').addEventListener('click', () => input.click());
  $('#rig-horizon-clear').addEventListener('click', () => { formHorizon = null; showFormHorizon(); });
  $('#rig-horizon-save').addEventListener('click', () => {
    const site = $('#rig-form').elements.name.value;
    if (formHorizon) download(`${safeName(`Horizon ${site}`)}.hrz`, horizonText(formHorizon.points), 'text/plain');
  });
  const trace = $('#rig-horizon-trace');
  showHorizonWays();
  trace.addEventListener('click', async () => {
    const form = $('#rig-form');
    const lat = parseFloat(form.elements.lat.value);
    const lon = parseFloat(form.elements.lon.value);
    const info = $('#rig-horizon-info');
    try {
      const got = await openTrace(Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null);
      if (got) { formHorizon = got; showFormHorizon(); }
    } catch (err) {
      info.textContent = err.message || String(err);
      info.classList.add('warn');
    }
  });
  input.addEventListener('change', async () => {
    const files = [...input.files];
    input.value = '';
    const ini = files.find((f) => /\.ini$/i.test(f.name));
    const list = files.find((f) => !/\.ini$/i.test(f.name));
    const info = $('#rig-horizon-info');
    if (!list) {
      info.textContent = 'Pick the horizon list itself (horizon.txt in the landscape’s folder, or a .hrz file), with landscape.ini if you like.';
      info.classList.add('warn');
      return;
    }
    const iniText = ini ? await ini.text() : '';
    const points = parseHorizon(await list.text(), stellariumOptions(iniText));
    if (!points) {
      info.textContent = `${list.name} doesn’t look like a horizon list: it needs lines of azimuth and altitude in degrees (“90 15”).`;
      info.classList.add('warn');
      return;
    }
    const title = iniText.match(/^\s*name\s*=\s*(.+?)\s*$/m)?.[1];
    formHorizon = { name: title || list.name.replace(/\.[^.]+$/, ''), points };
    showFormHorizon();
  });
}

function rigFormValues(form) {
  const num = (n) => { const v = parseFloat(form.elements[n].value); return Number.isFinite(v) ? v : null; };
  return {
    name: form.elements.name.value.trim() || 'Rig',
    color: form.elements.color.value,
    focalLength: num('focalLength'), pixelSize: num('pixelSize'),
    sensorWidthPx: num('sensorWidthPx'), sensorHeightPx: num('sensorHeightPx'),
    fovWidth: num('fovWidth'), fovHeight: num('fovHeight'),
    // The field shows a N.I.N.A. rig's angle as N.I.N.A. does; it's kept as the ASIAIR's.
    angle: shownAngle({ controller: form.elements.controller.value }, (((num('angle') ?? 0) % 360) + 360) % 360),
    controller: CONTROLLERS.includes(form.elements.controller.value) ? form.elements.controller.value : 'asiair',
    address: form.elements.address.value.trim(),
    camera: form.elements.preset.value,
    mono: cameraNamed(form.elements.preset.value)?.mono ?? form.elements.sensor.value === 'mono',
    duo: form.elements.duo.checked,
    so: form.elements.so.checked,
    scopeBrand: form.elements.scopeBrand.value,
    scope: form.elements.scope.value,
    reducer: form.elements.reducer.value,
    // Site, for the altitude chart.
    lat: num('lat') !== null && Math.abs(num('lat')) <= 90 ? num('lat') : null,
    lon: num('lon') !== null && Math.abs(num('lon')) <= 180 ? num('lon') : null,
    minAlt: num('minAlt'),
    tz: validZone(form.elements.tz.value) ? form.elements.tz.value : '',
    // The site's own horizon (trees, houses), loaded from a file: { name, points: [[az, alt], ...] }.
    horizon: formHorizon,
  };
}

// ---- time zones ---------------------------------------------------------------
// Each rig's times (its When chart, the sky's time note) read in the rig's own
// time zone: the one chosen in its settings, else the zone of the nearest main
// city to its site, else this computer's.
const HOME_ZONE = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } })();
let zoneList = null;
let zonesLoading = null;
function loadZones() {
  zonesLoading ??= fetch(new URL('../data/zones.json', import.meta.url)).then((r) => (r.ok ? r.json() : null))
    .then((d) => { zoneList = d?.zones ?? []; }).catch(() => { zoneList = []; });
  return zonesLoading;
}
const guessCache = new Map();
function guessZone(lat, lon) {
  if (!zoneList?.length || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const key = `${lat},${lon}`;
  if (!guessCache.has(key)) guessCache.set(key, nearestZone(zoneList, lat, lon));
  return guessCache.get(key);
}
function rigZone(rig) {
  if (validZone(rig?.tz)) return rig.tz;
  return (hasSite(rig) && guessZone(rig.lat, rig.lon)) || HOME_ZONE;
}
const viewZone = () => rigZone(activeRig());
const hhmm = (d, tz = viewZone()) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', timeZone: tz });
const dayText = (d, tz = viewZone()) => d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', timeZone: tz });
// "21:40, Wed 2 Dec", with the rig's name when its time isn't this computer's.
function whenText(d) {
  const rig = activeRig();
  const tz = viewZone();
  return `${hhmm(d, tz)}, ${dayText(d, tz)}${tz !== HOME_ZONE && rig ? ` (${rig.name}’s time)` : ''}`;
}
// The rig form's time zone list: Automatic (with what it would pick), then every zone.
function fillZoneSelect(form, value) {
  const sel = form.elements.tz;
  if (!sel.options.length || sel.options.length < 3) {
    let names = [];
    try { names = Intl.supportedValuesOf('timeZone'); } catch { names = (zoneList ?? []).map((z) => z[0]); }
    sel.replaceChildren(el('option', { value: '' }, 'Automatic'), ...names.map((n) => el('option', { value: n }, `${n.replace(/_/g, ' ')} (${utcText(n)})`)));
  }
  if (value && ![...sel.options].some((o) => o.value === value)) sel.append(el('option', { value }, value));
  sel.value = value || '';
  autoZoneLabel(form);
}
function autoZoneLabel(form) {
  const lat = Number(form.elements.lat.value);
  const lon = Number(form.elements.lon.value);
  const guess = form.elements.lat.value !== '' && form.elements.lon.value !== '' ? guessZone(lat, lon) : null;
  form.elements.tz.options[0].textContent = guess ? `Automatic: ${zoneLabel(guess)} (${utcText(guess)})` : 'Automatic (from the site)';
}

let rigFormVisit = 0; // counts openings, so a slow answer never lands in another rig's settings
function openRigForm(id, preset = null) {
  const form = $('#rig-form');
  const r = id ? rigById(id) : {
    name: `Rig ${state.rigs.length + 1}`, color: PALETTE[state.rigs.length % PALETTE.length],
    focalLength: 400, pixelSize: 3.76, sensorWidthPx: 6248, sensorHeightPx: 4176,
    ...(preset || {}),
  };
  editingRigId = id || null;
  rigFormVisit++;
  form.querySelector('.angle-pair').hidden = true;
  $('#rig-angle-code').value = '';
  // A new rig is most likely at the same site as the others (unless the monitor said where it is).
  const site = id ? r : hasSite(preset) ? preset : (state.rigs.find(hasSite) ?? {});
  for (const k of ['name', 'color', 'focalLength', 'pixelSize', 'sensorWidthPx', 'sensorHeightPx', 'fovWidth', 'fovHeight', 'angle', 'address']) {
    form.elements[k].value = r[k] ?? '';
  }
  for (const k of ['lat', 'lon', 'minAlt']) form.elements[k].value = site[k] ?? '';
  formHorizon = site.horizon ?? null;
  showFormHorizon();
  $('#site-hint').textContent = '';
  $('#site-hint').classList.remove('warn');
  fillZoneSelect(form, site.tz ?? '');
  loadZones().then(() => autoZoneLabel(form));
  form.elements.controller.value = r.controller || 'asiair';
  form.elements.sensor.value = rigMono(r) ? 'mono' : 'colour';
  form.elements.duo.checked = !!r.duo;
  form.elements.so.checked = !!r.so;
  if (Number.isFinite(r.angle)) form.elements.angle.value = Math.round(shownAngle(r, r.angle) * 10) / 10;
  form.dataset.controller = form.elements.controller.value;
  showControllerFields();
  fillEquipment(form, r);
  form.dispatchEvent(new Event('rig-form-filled'));
  showRigSolve();
  $('#rig-delete').hidden = !id;
  $('#rig-dialog-title').textContent = id ? `${r.name} settings` : 'Add rig';
  const dlg = $('#rig-dialog');
  // Phones and tablets: open to look, with no box picked (that brings up the keyboard, and iPhones zoom in).
  const touch = matchMedia('(pointer: coarse)').matches;
  form.elements.name.autofocus = !touch;
  if (!dlg.open) dlg.showModal();
  if (touch && document.activeElement?.matches('input, select, textarea')) document.activeElement.blur();
  form.scrollTop = 0;
  renderRigs();
}

function showControllerFields() {
  const form = $('#rig-form');
  const ctl = form.elements.controller.value;
  // The address: a Star Tracker Controller's, the N.I.N.A. PC's (for the Mosaic
  // Planner Bridge), or an ASIAIR's (optional, only to pre-fill the Plan Sender's
  // direct-send address — the ASIAIR-app route doesn't need it).
  const addr = form.querySelector('.addr-row');
  addr.hidden = ctl !== 'star-adventurer' && ctl !== 'nina-ts' && ctl !== 'asiair';
  addr.querySelector('.addr-label').textContent = ctl === 'nina-ts' ? 'N.I.N.A. PC' : ctl === 'asiair' ? 'ASIAIR IP' : 'Address';
  form.elements.address.placeholder = ctl === 'nina-ts' ? '192.168.1.20 (for Send to Target Scheduler)'
    : ctl === 'asiair' ? '192.168.1.10 (for direct send)' : 'http://tracker.local';
  // Switching to or from N.I.N.A. keeps the same camera angle, written the other way.
  const was = form.dataset.controller;
  const angle = parseFloat(form.elements.angle.value);
  if (was && (was === 'nina-ts') !== (ctl === 'nina-ts') && Number.isFinite(angle)) {
    form.elements.angle.value = Math.round(paToAsiair(angle) * 10) / 10;
  }
  form.dataset.controller = ctl;
  showRigSolve();
  form.querySelector('.angle-pair').hidden = true;
  form.querySelector('.angle-hint').classList.remove('warn');
  form.querySelector('.angle-hint').textContent = '';
}

// The rig form is a dialog over the planner. Cancel, ✕ and Esc close it
// without saving; clicking outside it does nothing, so typing isn't lost.
function closeRigForm() {
  const dlg = $('#rig-dialog');
  if (dlg.open) dlg.close();
  else rigDialogClosed();
}

function rigDialogClosed() {
  editingRigId = null;
  renderRigs();
}

// ---- equipment pickers ---------------------------------------------------
// Picking a telescope, reducer or camera fills in the numbers below it.
// Typing a number that no longer matches sets the picker back to "Other".
const sameNum = (a, b) => Math.abs((a ?? NaN) - b) < 0.05;
const focalFor = (scope, reducer) => Math.round(scope.fl * (reducer?.f ?? 1) * 10) / 10;

function fillSelect(sel, first, groups, extra = []) {
  sel.replaceChildren(...first.map(([value, label]) => el('option', { value }, label)));
  for (const [group, items] of groups) {
    const og = el('optgroup', { label: group });
    og.append(...items.map((it) => el('option', { value: it.name }, it.name)));
    sel.append(og);
  }
  sel.append(...extra.map(([value, label]) => el('option', { value }, label)));
}

function setupEquipment(form) {
  const E = form.elements;
  // Telescope: pick the make, then the model. "Other" leaves the focal length as typed.
  E.scopeBrand.replaceChildren(
    el('option', { value: '' }, 'Other (type the focal length)'),
    ...TELESCOPES.map(([brand]) => el('option', { value: brand }, brand)),
  );
  E.scopeBrand.addEventListener('change', () => {
    fillScopeModels(form, E.scopeBrand.value);
    E.scope.focus();
  });
  // A listed telescope's focal length is known (with its reducer): only asked for one typed in.
  const showFocal = () => { form.querySelector('.scope-focal').hidden = !!E.scopeBrand.value; E.scope.required = !!E.scopeBrand.value; };
  E.scopeBrand.addEventListener('change', showFocal);
  form.addEventListener('rig-form-filled', showFocal);
  E.reducer.replaceChildren(...REDUCERS.map((r) => el('option', { value: r.name }, r.name)));
  // Camera: the same, make then model. "Other" leaves the sensor as typed.
  E.cameraBrand.replaceChildren(
    el('option', { value: '' }, 'Other (type the sensor)'),
    ...CAMERAS.map(([brand]) => el('option', { value: brand }, brand)),
  );
  E.cameraBrand.addEventListener('change', () => {
    fillCameraModels(form, E.cameraBrand.value);
    E.preset.focus();
  });
  // Every listed camera is mono or colour; Sensor is only asked for a typed-in one.
  // The same for its pixel and sensor size. (With a make chosen, the model must be too, or old numbers would stay unseen.)
  const showSensor = () => {
    for (const n of form.querySelectorAll('.sensor-row, .sensor-hint, .sensor-size')) n.hidden = !!E.cameraBrand.value;
    E.preset.required = !!E.cameraBrand.value;
  };
  E.cameraBrand.addEventListener('change', showSensor);
  form.addEventListener('rig-form-filled', showSensor);
  // The dual-band filters only matter for a colour camera.
  const showDuo = () => { form.querySelector('.duo-row').hidden = cameraNamed(E.preset.value)?.mono ?? E.sensor.value === 'mono'; };
  for (const k of ['cameraBrand', 'preset', 'sensor']) E[k].addEventListener('change', showDuo);
  form.addEventListener('rig-form-filled', showDuo);

  // A smart telescope is camera and telescope in one: picking it on either
  // side fills in the other, with no reducer.
  const pickSmart = (t) => {
    if (!t?.camera) return;
    E.reducer.value = REDUCERS[0].name;
    E.reducer.dataset.was = E.reducer.value;
    E.focalLength.value = focalFor(t, REDUCERS[0]);
    if (E.preset.value !== t.camera) {
      E.cameraBrand.value = t.brand;
      fillCameraModels(form, t.brand);
      E.preset.value = t.camera;
      E.preset.dispatchEvent(new Event('change'));
      form.dispatchEvent(new Event('rig-form-filled'));
    }
  };
  E.scope.addEventListener('change', () => {
    const t = telescopeNamed(E.scope.value);
    if (t) E.focalLength.value = focalFor(t, reducerNamed(E.reducer.value));
    pickSmart(t);
  });
  E.preset.addEventListener('change', () => {
    const t = allTelescopes().find((s) => s.camera && s.camera === E.preset.value);
    if (t && E.scope.value !== t.name) {
      E.scopeBrand.value = t.brand;
      fillScopeModels(form, t.brand);
      E.scope.value = t.name;
      pickSmart(t);
      showFocal();
    }
  });
  E.reducer.addEventListener('focus', () => { E.reducer.dataset.was = E.reducer.value; });
  E.reducer.addEventListener('change', () => {
    const t = telescopeNamed(E.scope.value);
    const now = reducerNamed(E.reducer.value);
    const was = reducerNamed(E.reducer.dataset.was) || REDUCERS[0];
    const fl = parseFloat(E.focalLength.value);
    if (t) E.focalLength.value = focalFor(t, now);
    else if (Number.isFinite(fl) && now) E.focalLength.value = Math.round((fl / was.f) * now.f * 10) / 10;
    E.reducer.dataset.was = E.reducer.value;
  });
  E.focalLength.addEventListener('input', () => {
    const t = telescopeNamed(E.scope.value);
    if (t && !sameNum(parseFloat(E.focalLength.value), focalFor(t, reducerNamed(E.reducer.value)))) E.scope.value = '';
  });
  E.preset.addEventListener('change', () => {
    const c = cameraNamed(E.preset.value);
    if (c) {
      E.pixelSize.value = c.px;
      E.sensorWidthPx.value = c.w;
      E.sensorHeightPx.value = c.h;
    }
  });
  // A measured field of view (from a plate solve) belongs to the telescope and camera it was taken with.
  for (const k of ['scopeBrand', 'scope', 'reducer', 'focalLength', 'cameraBrand', 'preset', 'pixelSize', 'sensorWidthPx', 'sensorHeightPx']) {
    E[k].addEventListener('change', () => { E.fovWidth.value = ''; E.fovHeight.value = ''; });
  }
  for (const k of ['pixelSize', 'sensorWidthPx', 'sensorHeightPx']) {
    E[k].addEventListener('input', () => {
      const c = cameraNamed(E.preset.value);
      if (c && !(sameNum(parseFloat(E.pixelSize.value), c.px) && +E.sensorWidthPx.value === c.w && +E.sensorHeightPx.value === c.h)) E.preset.value = '';
    });
  }
}

// The camera model list for one make (empty and disabled for "Other").
function fillCameraModels(form, brand) {
  const E = form.elements;
  const items = CAMERAS.find(([b]) => b === brand)?.[1] ?? [];
  E.preset.replaceChildren(
    el('option', { value: '' }, items.length ? 'Choose a model…' : '—'),
    ...items.map((c) => el('option', { value: c.name }, c.model)),
  );
  E.preset.disabled = !items.length;
}

// The model list for one make (empty and disabled for "Other").
function fillScopeModels(form, brand) {
  const E = form.elements;
  const items = TELESCOPES.find(([b]) => b === brand)?.[1] ?? [];
  E.scope.replaceChildren(
    el('option', { value: '' }, items.length ? 'Choose a model…' : '—'),
    ...items.map((t) => el('option', { value: t.name }, `${t.model} · ${t.fl} mm`)),
  );
  E.scope.disabled = !items.length;
}

// Sets the pickers for a rig: its saved choices. A rig made before the
// pickers existed gets its camera matched from the sensor numbers.
function fillEquipment(form, r) {
  const E = form.elements;
  const cam = cameraNamed(r.camera)
    || allCameras().find((c) => sameNum(r.pixelSize, c.px) && c.w === r.sensorWidthPx && c.h === r.sensorHeightPx);
  E.cameraBrand.value = cam?.brand ?? '';
  fillCameraModels(form, E.cameraBrand.value);
  E.preset.value = cam?.name ?? '';
  E.reducer.value = reducerNamed(r.reducer)?.name ?? REDUCERS[0].name;
  E.reducer.dataset.was = E.reducer.value;
  const red = reducerNamed(E.reducer.value);
  const scope = telescopeNamed(r.scope);
  const fits = (t) => sameNum(r.focalLength, focalFor(t, red));
  // Only a saved choice: a focal length alone fits too many telescopes.
  const chosen = scope && fits(scope) ? scope : null;
  // A focal length of its own (typed, or not the listed one) opens as Other, where it shows.
  E.scopeBrand.value = chosen?.brand ?? '';
  fillScopeModels(form, E.scopeBrand.value);
  E.scope.value = chosen?.name ?? '';
}

function setupRigForm() {
  const form = $('#rig-form');
  setupEquipment(form);
  for (const name of ['lat', 'lon']) form.elements[name].addEventListener('input', () => autoZoneLabel(form));
  form.elements.name.addEventListener('input', showRigSolve);
  $('#rig-angle-read').addEventListener('click', () => readRigAngle());
  const pairNow = () => { const code = $('#rig-angle-code').value.trim(); if (code) readRigAngle(code); };
  $('#rig-angle-pair').addEventListener('click', pairNow);
  $('#rig-angle-code').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); pairNow(); } });
  form.elements.controller.addEventListener('change', showControllerFields);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = rigFormValues(form);
    if (editingRigId) Object.assign(rigById(editingRigId), v);
    else state.rigs.push({ id: uid(), ...v });
    // A horizon is the site's: other rigs at the same place without one get it too.
    if (v.horizon && Number.isFinite(v.lat)) {
      for (const r of state.rigs) {
        if (!r.horizon && Number.isFinite(r.lat) && Math.abs(r.lat - v.lat) < 0.02 && Math.abs(((r.lon - v.lon + 540) % 360) - 180) < 0.02) r.horizon = v.horizon;
      }
    }
    // New targets go to the rig set up last, unless a target is selected.
    state.lastRigId = editingRigId || state.rigs[state.rigs.length - 1].id;
    closeRigForm();
    changed();
  });
  setupHorizonPicker();
  $('#add-rig').addEventListener('click', () => openRigForm(null));
  $('#rig-start-go').addEventListener('click', () => { openRigForm(state.rigs[0]?.id ?? null); renderRigs(); });
  const locate = $('#rig-locate');
  locate.hidden = !navigator.geolocation;
  locate.addEventListener('click', () => {
    const hint = $('#site-hint');
    hint.textContent = 'Asking this computer where it is…';
    hint.classList.remove('warn');
    locate.disabled = true;
    // Some places (an app's web view without location permission) never answer: give up after 20 s.
    let answered = false;
    const backstop = setTimeout(() => { if (!answered) failed({ code: 3 }); }, 20000);
    const failed = (err) => {
      answered = true;
      clearTimeout(backstop);
      const why = err?.code === 1
        ? 'Location is blocked for this page. Allow it in the browser’s settings for this site, and for the browser itself in System Settings → Privacy & Security → Location Services (Mac), then try again.'
        : err?.code === 3
          ? 'The computer took too long to find its location.'
          : 'The computer couldn’t work out where it is. Computers find themselves from nearby Wi‑Fi networks, so turn Wi‑Fi on (it needn’t join one) and try again.';
      hint.textContent = `${why} Or paste the coordinates from a map into Latitude: in Google Maps, right-click your site and click the numbers at the top to copy them.`;
      hint.classList.add('warn');
      locate.disabled = false;
    };
    navigator.geolocation.getCurrentPosition((p) => {
      if (answered) return;
      answered = true;
      clearTimeout(backstop);
      // Rounded to about 1 km: plenty for the sky, and less precise to keep.
      form.elements.lat.value = p.coords.latitude.toFixed(2);
      form.elements.lon.value = p.coords.longitude.toFixed(2);
      hint.textContent = '';
      locate.disabled = false;
    }, (err) => { if (!answered) failed(err); }, { timeout: 15000, maximumAge: 600000 });
  });
  // Coordinates copied from a map come as a pair ("51.4795, 0.3225" or
  // "51.4795° N, 0.3225° E"): pasting one into either box fills both.
  for (const name of ['lat', 'lon']) {
    form.elements[name].addEventListener('paste', (e) => {
      const pair = parseLatLon(e.clipboardData?.getData('text') ?? '');
      if (!pair) return;
      e.preventDefault();
      form.elements.lat.value = pair.lat.toFixed(4);
      form.elements.lon.value = pair.lon.toFixed(4);
      $('#site-hint').textContent = '';
      $('#site-hint').classList.remove('warn');
    });
  }

  $('#rig-cancel').addEventListener('click', closeRigForm);
  $('#rig-close').addEventListener('click', closeRigForm);
  $('#rig-dialog').addEventListener('close', rigDialogClosed);
  $('#rig-delete').addEventListener('click', async () => {
    const used = state.targets.filter((t) => t.rigId === editingRigId).length;
    const r = rigById(editingRigId);
    const others = state.rigs.length > 1;
    const yes = await askUser({
      title: `Delete ${r.name}?`,
      text: !used ? 'The rig is removed from the planner. This can’t be undone.'
        : others ? `Its ${used} target${used > 1 ? 's' : ''} will move to another rig. This can’t be undone.`
          : `It’s your only rig, so its ${used} target${used > 1 ? 's' : ''} will be removed too. This can’t be undone.`,
      ok: 'Delete rig', danger: true,
    });
    if (!yes || !rigById(editingRigId)) return;
    state.rigs = state.rigs.filter((x) => x.id !== editingRigId);
    const fallback = state.rigs[0];
    state.targets = fallback ? state.targets.map((t) => (t.rigId === editingRigId ? { ...t, rigId: fallback.id } : t)) : [];
    closeRigForm();
    changed();
  });
}

// ---- targets -------------------------------------------------------------
// A name for a target started from the sky view: Field 1, Field 2…
function nextFieldName() {
  const used = new Set(state.targets.map((t) => t.name));
  let n = 1;
  while (used.has(`Field ${n}`)) n++;
  return `Field ${n}`;
}

// ---- the object a search found ------------------------------------------
// A search only finds: the sky goes to the object and the rig's frame is
// drawn there. "Add as target" (or "Add as … mosaic") makes it a target.
let found = null;

const foundSize = () => {
  const [cols, rows] = $('#found-size').value.split('x').map(Number);
  return { cols, rows };
};

// Catalogue number → the common name from the planner's list ("NGC 7000" →
// "North America Nebula"), for objects clicked on the sky.
const desigKey = (s) => String(s).toLowerCase().replace(/[\s_-]+/g, '');
let commonNames = null;
async function commonNameFor(desig) {
  if (!commonNames) {
    const { list } = await loadNames();
    commonNames = new Map(list.filter((n) => n[3]).map(([name, , , d]) => [desigKey(d), name]));
  }
  return commonNames.get(desigKey(desig)) ?? null;
}

async function objectClicked(o) {
  const layer = o.catalog?.name;
  const label = o.data?.name;
  // Only objects: not the panel numbers or constellation names.
  if (!label || layer === 'Panes' || layer === 'Constellations' || layer === 'Your images' || !Number.isFinite(o.ra)) return;
  if (o.data?.solar) {
    $('#search').value = '';
    $('#search-status').textContent = '';
    solarCard(o.data.solar);
    if (isPhone()) $('#found').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    return;
  }
  const common = (await commonNameFor(label)) || o.data.alt || null;
  $('#search').value = '';
  $('#search-status').textContent = '';
  const d = o.data;
  const local = {
    layer: o.layer, code: d.type && !['pgc', 'sdss'].includes(o.layer) ? d.type : null,
    morph: o.layer === 'pgc' ? d.type : d.morph || null,
    mag: o.layer === 'sdss' ? null : d.mag || null, size: o.outline ? [o.outline[0], o.outline[1]] : null,
  };
  showFound({ name: common || String(label), desig: String(label), ra: ((o.ra % 360) + 360) % 360, dec: o.dec, local });
  // On a phone the sidebar is below the sky: bring the card into view.
  if (isPhone()) $('#found').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function showFound(hit) {
  found = hit;
  $('#found-size').value = '1x1';
  // Let go of the selected target, so moving the sky doesn't drag it along.
  state.selectedId = null;
  changed();
  renderFound();
  frameFound();
}

function clearFound() {
  if (!found) return;
  found = null;
  renderFound();
  draw();
}

const isPhone = () => window.matchMedia('(max-width: 760px)').matches;

// A found object gets its card on the sky, just under its
// frame, whether it was found by search or clicked on the sky. Phones keep
// it in the sidebar (their sky view is too small).
let foundHome = null;
function placeFound() {
  const box = $('#found');
  const sky = $('.sky');
  foundHome ??= { parent: box.parentNode, next: box.nextSibling };
  const floating = !!(found && aladin && !isPhone());
  if (!floating) {
    if (box.parentNode !== foundHome.parent) foundHome.parent.insertBefore(box, foundHome.next);
    box.classList.remove('on-sky');
    box.style.maxHeight = '';
    return;
  }
  if (box.parentNode !== sky) sky.append(box);
  box.classList.add('on-sky');
  const rig = activeRig();
  const { cols, rows } = foundSize();
  placeUnder(box, rig ? mosaicPanels({ centre: found, pa: rigAngle(rig), cols, rows, overlap: isSa(rig) ? SA_OVERLAP : DEFAULT_OVERLAP, fov: rigFov(rig) }) : []);
}

// Puts a box floating on the sky just under the given panels' frame.
function placeUnder(box, panels) {
  const sky = $('.sky');
  const pts = panels.flatMap((p) => p.corners).map(([ra, dec]) => aladin.world2pix(ra, dec)).filter((q) => q && Number.isFinite(q[0]));
  const W = sky.clientWidth, H = sky.clientHeight, w = box.offsetWidth, h = box.offsetHeight, gap = 24;
  let cx = W / 2, top = H - h - 56, bottom = H / 2;
  if (pts.length) {
    cx = pts.reduce((a, q) => a + q[0], 0) / pts.length;
    top = Math.min(...pts.map((q) => q[1]));
    bottom = Math.max(...pts.map((q) => q[1]));
  }
  // Below the frame if it fits, else above it, else at the foot of the view.
  let y = bottom + gap;
  if (y + h > H - 48) y = top - gap - h >= 48 ? top - gap - h : H - h - 48;
  // Always wholly inside the view, so it never adds scroll bars; a card taller
  // than the view scrolls inside itself.
  const edge = 8;
  box.style.maxHeight = `${Math.max(120, H - 2 * edge)}px`;
  const hh = Math.min(h, H - 2 * edge);
  y = Math.max(edge, Math.min(y, H - hh - edge));
  box.style.left = `${Math.round(Math.max(edge, Math.min(Math.max(cx - w / 2, gap), W - w - gap)))}px`;
  box.style.top = `${Math.round(y)}px`;
}

// While browsing (no target selected, nothing found) the rig's frame is
// drawn at the view centre, with Add this target at the foot of the view.
const browsing = () => !cloudWait && !!(aladin && !selected() && !found && activeRig() && !isPhone());
function browseFrame() {
  const rig = activeRig();
  const [ra, dec] = aladin.getRaDec();
  if (!rig || !Number.isFinite(ra) || !Number.isFinite(dec)) return [];
  return mosaicPanels({ centre: { ra: ((ra % 360) + 360) % 360, dec }, pa: targetPa({ useRigAngle: true, rigId: rig.id }), cols: 1, rows: 1, overlap: 0, fov: rigFov(rig) });
}
// The button keeps a fixed place at the foot of the sky view.
function placeAddHere() {
  $('#add-here-sky').hidden = !browsing();
}
let browseQueued = false;
function browseMoved() {
  if (browseQueued) return;
  browseQueued = true;
  requestAnimationFrame(() => { browseQueued = false; draw(); placeAddHere(); });
}

function renderFound() {
  const box = $('#found');
  box.hidden = !found;
  placeFound();
  if (!found) return;
  const rig = activeRig();
  $('#found-name').textContent = found.name;
  $('#found-back').hidden = !found.fromSuggest;
  const about = [found.desig && found.desig !== found.name ? found.desig : '', ...(found.info?.aka ?? []), `${formatRa(found.ra)}, ${formatDec(found.dec)}`].filter(Boolean);
  $('#found-about').textContent = about.join(' · ');
  renderFacts();
  // Placed again now its facts are in: it may have grown.
  placeFound();
  if (!found.info && !found.typed) loadInfo(found);
  const { cols, rows } = foundSize();
  // A Moon or planet moves against the stars: it can't be added as a target.
  $('.found-add').hidden = !!found.solar;
  $('#found-hint').hidden = !!found.solar;
  const btn = $('#found-add-btn');
  btn.textContent = cols * rows > 1 ? `Add as ${cols}×${rows} mosaic` : 'Add as target';
  btn.disabled = !rig;
  $('#found-rig').replaceChildren(rig ? el('strong', {}, rig.name) : 'a rig (add one first)');
}

// ---- facts about the found object ------------------------------------------
// Type from the planner's own lists, then SIMBAD (other names, size, magnitude,
// distance), SDSS for its faint galaxies, and a Wikipedia page if there is one.
// The card shows what's known straight away and fills in as answers come.
async function loadInfo(hit) {
  hit.info = { loading: true };
  const isSdss = hit.local?.layer === 'sdss' || /^SDSS J/.test(hit.desig || hit.name);
  const names = [hit.desig, hit.name].filter((n) => n && !/^SDSS J/.test(n));
  const local = hit.local ?? (await catalogueFacts(hit.desig || hit.name).catch(() => null)) ?? {};
  hit.local = local;
  if (found === hit) renderFacts();
  const [simbad, sdss] = await Promise.all([
    simbadLookup(names, hit.ra, hit.dec).catch(() => null),
    isSdss ? sdssLookup(hit.ra, hit.dec).catch(() => null) : null,
  ]);
  const s = simbad?.found ? simbad : null;
  const wiki = isSdss ? null : await wikiPage(wikiTitles(hit.name, [...names, ...(s?.ids ?? [])])).catch(() => null);
  const type = typeText(isSdss ? { ...local, layer: 'sdss' } : local, s);
  const galaxy = /galax/i.test(type || '');
  // Dark clouds have no magnitude (catalogues give an opacity class in its place).
  const dark = /dark/i.test(type || '');
  const mag = dark ? null : realMag(local.mag) ? `Magnitude ${Number(local.mag).toFixed(1)}`
    : realMag(s?.mag?.value) ? `Magnitude ${s.mag.value.toFixed(1)} (${s.mag.band})`
      : realMag(sdss?.mag) ? `Magnitude ${sdss.mag.toFixed(1)} (r)` : null;
  const size = local.size ? sizeText(...local.size) : s?.size ? sizeText(...s.size) : null;
  const distance = s?.ly ? distanceText({ ly: s.ly })
    : sdss?.z ? distanceText({ z: sdss.z, photometric: sdss.photometric })
      : distanceText({ z: s?.z });
  const nedName = [hit.desig, hit.name, s?.mainId].find((n) => /^(M|NGC|IC|UGC|PGC|LEDA) ?\d/.test(n || '')) ?? null;
  hit.info = {
    type, mag, size, distance,
    // As numbers, for the RGB rating.
    magValue: dark ? null : [local.mag, s?.mag?.value, sdss?.mag].filter((m) => realMag(m)).map(Number)[0] ?? null,
    dims: local.size ?? s?.size ?? null,
    aka: otherNames(s?.ids ?? [], [hit.name, hit.desig]),
    links: infoLinks({ wiki, simbadId: s?.mainId ?? null, galaxy, nedName, sdss: isSdss, astrobin: isSdss ? null : (hit.desig || hit.name), ra: hit.ra, dec: hit.dec }),
    unknown: !s && !sdss,
  };
  await addGases(hit);
  if (found === hit) renderFound();
  if (infoObj === hit) renderInfo();
}

// What it glows in: the hand-checked list first, then the Hα survey and rules
// by type. A hand-checked size (catalogues get some big nebulae badly wrong)
// and kind (NGC 6334 isn't a supernova remnant) replace the catalogue's.
const KIND_TYPE = { hii: 'Emission nebula (HII region)', snr: 'Supernova remnant', pn: 'Planetary nebula', wr: 'Emission nebula (bubble round a hot star)', rn: 'Reflection nebula' };
async function addGases(hit) {
  const { index } = await loadGases();
  const names = [hit.name, hit.desig, ...(hit.info?.aka ?? [])];
  const entry = findEntry(index, names);
  if (entry?.s && entry.k !== 'gal') hit.info.size = sizeText(...entry.s);
  if (entry && KIND_TYPE[entry.k] && kindOf(hit.info?.type) !== entry.k && !(entry.k === 'wr' && kindOf(hit.info?.type) === 'hii')) hit.info.type = KIND_TYPE[entry.k];
  // The Sharpless catalogue is all HII regions: a type even when the online lookup can't be reached.
  if (!hit.info.type && names.some((n) => /^sh\s*2\s*-?\s*\d/i.test(n || ''))) hit.info.type = KIND_TYPE.hii;
  const kind = entry?.k ?? kindOf(hit.info?.type);
  const size = entry?.s?.[0] ?? hit.local?.size?.[0] ?? null;
  const allKnown = entry?.g?.slice(0, 3).every(([, sure]) => sure === 'k');
  // The narrowband survey first (north of about −17°); the coarser Hα survey where it has nothing.
  const lines = !allKnown && hit.dec > -20 && lineMeasurable(kind, size) ? await surveyLines(hit.ra, hit.dec, size) : null;
  const needHa = !lines?.ha && ['hii', 'mix', 'snr', 'wr', 'neb'].includes(kind) && entry?.g?.[0]?.[1] !== 'k' && (size == null || size >= 10);
  const rayleighs = needHa ? await surveyHa(hit.ra, hit.dec) : null;
  // The hottest star inside an emission nebula: shown, and used to predict OIII where it can't be measured.
  const lit = ['hii', 'mix', 'wr'].includes(kind) ? hottestStar(await loadHotStars(), hit.ra, hit.dec, starRadius(size)) : undefined;
  // The dust map: for dust clouds, and for faint dust (IFN) round galaxies, clusters and reflection nebulae.
  const glat = galacticLat(hit.ra, hit.dec);
  const dust = ['dark', 'neb', 'gal', 'oc', 'gc', 'rn'].includes(kind)
    ? await surveyDust(hit.ra, hit.dec, Math.min(3, Math.max(0.5, ((size ?? 30) / 60) * 1.5))) : null;
  hit.gas = gasProfile({ entry, type: hit.info?.type, rayleighs, size, lines, lit, mag: hit.info?.magValue ?? null, dims: entry?.s ?? hit.info?.dims ?? null, dust, glat });
  hit.gasEntry = entry;
}

function renderFacts() {
  const box = $('#found-facts');
  const info = found?.info;
  const local = found?.local;
  if (!found || found.typed || (!info && !local)) { box.hidden = true; return; }
  const rows = [];
  const row = (label, ...value) => { if (value[0]) rows.push(el('dt', {}, label), el('dd', {}, ...value.filter(Boolean))); };
  const ready = info && !info.loading;
  // While SIMBAD is being asked, show what the planner's own lists know.
  const type = ready ? info.type : typeText(local ?? {}, null);
  row('Type', type);
  if (found.solar) row('Phase', info.phase);
  if (found.solar) row('Keep away', info.keep);
  row('Brightness', ready ? info.mag : realMag(local?.mag) && !/dark/i.test(local?.type ?? '') ? `Magnitude ${Number(local.mag).toFixed(1)}` : null);
  row('Size', ready ? info.size : local?.size ? sizeText(...local.size) : null);
  if (ready && info.distance) {
    const [main, est] = info.distance.split(/ (?=\(estimated)/);
    row('Distance', main, est ? el('span', { class: 'est' }, ` ${est}`) : null);
  }
  if (found.solar) row('Shown for', info.when);
  if (ready && info.links.length) {
    rows.push(el('dt', {}, 'More info'), el('dd', { class: 'links' },
      ...info.links.map((l) => el('a', { href: l.href, target: '_blank', rel: 'noopener' }, `${l.label} ↗`))));
  }
  if (!ready) rows.push(el('dt', {}, ''), el('dd', { class: 'est' }, loadingText('Looking it up…')));
  box.replaceChildren(...rows);
  box.hidden = !rows.length;
  renderGasDots($('#found-gases'), found?.gas);
  $('#found-more').hidden = !!(found?.solar || found?.typed);
}

/** Catalogues use 99 or 999 for "no magnitude". */
const realMag = (m) => m != null && m !== '' && Number.isFinite(Number(m)) && Number(m) < 50;

/** A small spinning ring and a few words, for things still loading. */
const loadingText = (text) => el('span', { class: 'loading', role: 'status' }, el('span', { class: 'spin', 'aria-hidden': 'true' }), text);

const GAS_COLOUR = { ha: 'var(--ha)', o3: 'var(--o3)', s2: 'var(--s2)', bb: 'var(--bb)' };
/** Hα, OIII and SII as dots (0-4), or "?" when not known. */
function renderGasDots(box, gas) {
  if (!gas) { box.hidden = true; return; }
  box.hidden = false;
  box.replaceChildren(...gas.rows.filter((r) => r.key !== 'bb').map((r) => el('span', { title: `${r.label}: ${r.word} (${SURE_TEXT[r.sure]})` },
    el('b', { style: `color:${GAS_COLOUR[r.key]}` }, r.label),
    r.level == null ? el('span', { class: 'q' }, '?') : el('span', {}, ...[0, 1, 2, 3].map((i) => el('i', { style: i < r.level ? `background:${GAS_COLOUR[r.key]}` : '' }))))));
}

// ---- the target window --------------------------------------------------------
// A bigger window for a found object or a saved target: its facts and picture,
// what it glows in and the filters that suit it on a rig, and the When charts
// (tonight and the year), which live here on computers and tablets. Phones
// keep the small card and the When charts in the target's panel.
let infoObj = null;       // the object shown: a found hit, or { target } for a saved one
let infoRigId = null;
const infoOpen = () => $('#info-dialog').open;

function openInfo(obj) {
  if (isPhone()) return;
  infoObj = obj;
  const own = obj.target ? rigById(obj.target.rigId) : activeRig();
  infoRigId = own?.id ?? state.rigs[0]?.id ?? null;
  $('#info-sources-text').hidden = true;
  $('#info-sources').setAttribute('aria-expanded', 'false');
  placeWhen();
  if (!$('#info-dialog').open) $('#info-dialog').showModal();
  renderInfo();
  if (!obj.info && !obj.typed) loadInfo(obj);
  // A hand-checked object shows what it glows in at once, before the online facts come back.
  if (!obj.gas) loadGases().then(({ index }) => {
    const entry = findEntry(index, [obj.name, obj.desig]);
    if (!entry || obj.gas) return;
    obj.gas = gasProfile({ entry, size: entry.s?.[0] });
    obj.gasEntry = entry;
    if (infoObj === obj) renderInfo();
    if (found === obj) renderFacts();
  });
}

function closeInfo() {
  if ($('#info-dialog').open) $('#info-dialog').close();
}

/** The When charts: in the window on computers and tablets, in the target's panel on phones. */
function placeWhen() {
  const block = $('#when-block');
  const phone = isPhone();
  const home = phone ? $('#when-line') : $('#info-when');
  if (phone) { if (block.previousElementSibling !== home) home.after(block); } else if (block.parentNode !== home) home.append(block);
}

/** A found object as a target-like thing for the charts: its place, the chosen panels and the rig. */
function infoTarget(obj, rig) {
  if (obj.target) return obj.target;
  const { cols, rows } = foundSize();
  return { id: 'found', name: obj.name, ra: obj.ra, dec: obj.dec, cols, rows, overlap: isSa(rig) ? SA_OVERLAP : DEFAULT_OVERLAP, useRigAngle: true, rigId: rig?.id, pa: 0, seqs: [] };
}

function renderInfo() {
  if (!infoObj || !infoOpen()) return;
  const obj = infoObj;
  const rig = rigById(infoRigId) ?? activeRig();
  const t = infoTarget(obj, rig);
  const info = obj.info && !obj.info.loading ? obj.info : null;
  $('#info-name').textContent = obj.name;
  const aka = [obj.desig && obj.desig !== obj.name ? obj.desig : '', ...(info?.aka ?? []), `${formatRa(obj.ra)}, ${formatDec(obj.dec)}`].filter(Boolean);
  $('#info-aka').textContent = aka.join(' · ');
  $('#info-chips').replaceChildren(...[info?.type && el('span', { class: 'type' }, info.type), info?.size && el('span', {}, info.size)].filter(Boolean));

  // The picture: the object and the rig's frame (or mosaic) on DSS colour.
  const ext = rig ? mosaicExtent({ cols: t.cols, rows: t.rows, overlap: t.overlap, fov: rigFov(rig) }) : null;
  const objDeg = (obj.gasEntry?.s?.[0] ?? obj.local?.size?.[0] ?? 20) / 60;
  const fov = Math.min(12, Math.max(0.25, objDeg * 1.5, ext ? Math.max(ext.width, ext.height * 1.5) * 1.25 : 0));
  const src = `https://alasky.cds.unistra.fr/hips-image-services/hips2fits?hips=CDS%2FP%2FDSS2%2Fcolor&width=660&height=440&projection=TAN&format=jpg&fov=${fov.toFixed(3)}&ra=${obj.ra.toFixed(5)}&dec=${obj.dec.toFixed(5)}`;
  if ($('#info-img').getAttribute('src') !== src) { $('#info-pic').classList.add('waiting'); $('#info-img').src = src; }
  const frame = $('#info-frame');
  frame.hidden = !ext;
  if (ext) {
    const w = (ext.width / fov) * 100, h = (ext.height / (fov * 2 / 3)) * 100;
    Object.assign(frame.style, { width: `${w}%`, height: `${h}%`, left: `${50 - w / 2}%`, top: `${50 - h / 2}%` });
  }
  $('#info-cap').textContent = `${fmtDeg(fov)} across${rig ? ` · frame: ${rig.name}` : ''}`;
  renderLineMaps(obj, fov, ext ? frame.style.cssText : null);

  // Facts: the same as the small card's (the month strip below gives the best months).
  const facts = [];
  const row = (label, ...v) => { if (v[0]) facts.push(el('dt', {}, label), el('dd', {}, ...v.filter(Boolean))); };
  row('Brightness', info?.mag ?? (realMag(obj.local?.mag) ? `Magnitude ${Number(obj.local.mag).toFixed(1)}` : null));
  row('Size', info?.size);
  if (info?.distance) { const [main, est] = info.distance.split(/ (?=\(estimated)/); row('Distance', main, est ? el('span', { class: 'est' }, ` ${est}`) : null); }
  if (info?.links?.length) facts.push(el('dt', {}, 'More info'), el('dd', { class: 'links' }, ...info.links.map((l) => el('a', { href: l.href, target: '_blank', rel: 'noopener' }, `${l.label} ↗`))));
  if (!info && !obj.typed) facts.push(el('dt', {}, ''), el('dd', { class: 'est' }, loadingText('Looking it up…')));
  $('#info-facts').replaceChildren(...facts);

  // What it glows in, and the filters for the chosen rig.
  const gas = obj.gas;
  $('#info-gas-rows').replaceChildren(...(gas ? gas.rows.map((r) => el('div', { class: 'gasrow' },
    el('span', { class: 'gname' }, el('i', { style: `background:${GAS_COLOUR[r.key]}` }), r.label),
    el('span', { class: `gbar${r.level == null ? ' unknown' : ''}`, 'aria-label': r.word }, ...[0, 1, 2, 3].map((i) => el('b', { style: r.level != null && i < r.level ? `background:${GAS_COLOUR[r.key]}` : '' }))),
    el('span', { class: `sure ${r.sure}` }, r.level === 0 && r.sure === 'k' ? 'None' : SURE_TEXT[r.sure]),
    el('span', { class: 'gnote' }, r.note ?? r.word))) : [el('p', { class: 'hint' }, info ? 'Not known for this kind of object.' : loadingText('Looking it up…'))]));
  const sel = $('#info-rig');
  sel.replaceChildren(...state.rigs.map((r) => el('option', { value: r.id }, `${r.name} (${rigMono(r) ? 'mono' : 'colour camera'})`)));
  if (rig) sel.value = rig.id;
  $('.info-rig').hidden = !gas || !state.rigs.length;
  const moon = rig && hasSite(rig) ? shownMoon(rig) : null;
  const advice = gas && rig ? filterAdvice(gas, { mono: rigMono(rig), duo: !!rig.duo, so: !!rig.so }, moon) : [];
  $('#info-advice').replaceChildren(...advice.map((a) => el('div', { class: `adv ${a.rank}` },
    el('span', { class: 'set' }, a.set, a.sub ? el('small', {}, a.sub) : ''),
    el('span', { class: 'why' }, a.rank === 'best' ? el('strong', {}, 'Best fit. ') : '',
      a.rank === 'best' && a.why ? a.why.charAt(0).toUpperCase() + a.why.slice(1) : a.why))));
  const tip = gas?.tip;
  $('#info-tip').hidden = !tip;
  $('#info-tip').textContent = tip ?? '';
  if (rig && !rigMono(rig) && !rig.duo && !rig.so && gas && advice.some((a) => a.rank === 'missing')) {
    $('#info-tip').hidden = false;
    $('#info-tip').textContent = `${tip ? `${tip} ` : ''}Tick the filters ${rig.name} has in its settings, and the advice matches them.`;
  }

  // The charts.
  if (rig) renderNight(t, rig);
  else { $('#night-nosite').hidden = false; $('#night-nosite-text').textContent = 'Add a rig with its site to see when this is up.'; }

  // The foot: a found object can be added from here.
  const isFound = !obj.target;
  $('#info-add').textContent = isFound ? 'Add as target' : 'Close';
  $('#info-add').hidden = !!obj.solar;
  const left = $('#info-foot-left');
  if (isFound) {
    const panels = $('#found-size').cloneNode(true);
    panels.id = 'info-size';
    panels.value = $('#found-size').value;
    panels.addEventListener('change', () => { $('#found-size').value = panels.value; $('#found-size').dispatchEvent(new Event('change')); renderInfo(); });
    left.replaceChildren(el('label', {}, 'Panels '), panels);
  } else {
    left.replaceChildren();
  }
}

// Each gas on its own, over the same field as the picture (the chosen rig's frame), from the northern narrowband
// survey (drawn here from its brightness maps, so faint gas looks faint), or in
// the south Hα only (SHS, or SHASSA where SHS has no plate).
const H2F = 'https://alasky.cds.unistra.fr/hips-image-services/hips2fits?projection=TAN';
const NSNS_SOUTH = -17;   // the survey's sky ends about here
const lineMapUrl = (hips, obj, fov, extra = '') =>
  `${H2F}&hips=${encodeURIComponent(hips)}&fov=${fov.toFixed(3)}&ra=${obj.ra.toFixed(5)}&dec=${obj.dec.toFixed(5)}${extra}`;

function renderLineMaps(obj, fov, frameCss) {
  const box = $('#info-lines');
  const kind = obj.gas?.kind;
  const size = obj.gasEntry?.s?.[0] ?? obj.local?.size?.[0] ?? null;
  const show = ['hii', 'mix', 'snr', 'wr', 'neb', 'rn'].includes(kind) || (kind === 'pn' && size >= 3);
  box.hidden = !show;
  if (!show) return;
  const key = `${obj.ra},${obj.dec},${fov},${frameCss}`;
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  const north = obj.dec >= NSNS_SOUTH;
  const none = (text) => el('span', { class: 'line-none' }, text);
  const tile = (gas, label, body) => el('figure', { class: 'line-map' },
    el('div', { class: 'line-pic' }, body, frameCss ? el('div', { class: 'info-frame', style: frameCss }) : '',
      body.tagName === 'CANVAS' || body.tagName === 'IMG' ? el('span', { class: 'spin line-spin', 'aria-hidden': 'true' }) : ''),
    el('figcaption', {}, el('i', { style: `background:${GAS_COLOUR[gas]}` }), label));
  // The three are drawn together: OIII and SII are scaled against the Hα picture.
  const canvases = {};
  const survey = (gas, hips, label) => {
    const canvas = el('canvas', { width: 150, height: 100, 'aria-label': `${label} on its own` });
    canvases[gas] = { canvas, hips };
    return canvas;
  };
  const drawSurveys = async () => {
    const got = await Promise.all(Object.entries(canvases).map(([gas, { hips }]) =>
      fetch(lineMapUrl(hips, obj, fov, '&width=150&height=100&format=fits'), { priority: 'low' })
        .then((r) => (r.ok ? r.arrayBuffer() : null)).then((b) => [gas, b && fitsImage(b)]).catch(() => [gas, null])));
    const imgs = Object.fromEntries(got);
    const ha = imgs.ha && lineShades(imgs.ha);
    for (const [gas, { canvas }] of Object.entries(canvases)) {
      const img = imgs[gas];
      const drawn = gas === 'ha' ? ha : img && lineShades(img, Math.max(30, (ha?.top ?? 0) * 0.5));
      if (!drawn) { canvas.replaceWith(none(img === null ? 'Couldn’t load' : 'No data here')); continue; }
      const g = canvas.getContext('2d');
      const pix = g.createImageData(img.w, img.h);
      drawn.shades.forEach((v, i) => { pix.data[i * 4] = pix.data[i * 4 + 1] = pix.data[i * 4 + 2] = v; pix.data[i * 4 + 3] = 255; });
      g.putImageData(pix, 0, 0);
      canvas.parentNode?.querySelector('.line-spin')?.remove();
    }
    // Tiles whose picture couldn't be had lose their spinner too.
    box.querySelectorAll('.line-pic').forEach((pic) => { if (!pic.querySelector('img')) pic.querySelector('.line-spin')?.remove(); });
  };
  const southHa = () => {
    const img = el('img', { alt: 'Hα on its own', crossorigin: 'anonymous' });
    img.addEventListener('error', () => { img.parentNode?.querySelector('.line-spin')?.remove(); img.replaceWith(none('Couldn’t load')); });
    // SHS covers the southern Milky Way; elsewhere its picture is blank, so use SHASSA.
    img.addEventListener('load', () => {
      if (img.dataset.fallback) return;
      try {
        const c = document.createElement('canvas');
        c.width = 24; c.height = 16;
        const g = c.getContext('2d');
        g.drawImage(img, 0, 0, 24, 16);
        const d = g.getImageData(0, 0, 24, 16).data;
        let sum = 0;
        for (let i = 0; i < d.length; i += 4) sum += d[i];
        if (sum / (d.length / 4) < 4) { img.dataset.fallback = '1'; img.src = lineMapUrl('CDS/P/SHASSA/H', obj, fov, '&width=150&height=100&format=jpg'); }
      } catch { /* can't read it: keep it */ }
    });
    const done = () => img.parentNode?.querySelector('.line-spin')?.remove();
    img.addEventListener('load', done);
    img.addEventListener('error', done);
    img.src = lineMapUrl('CDS/P/SHS', obj, fov, '&width=300&height=200&format=jpg&stretch=asinh&min_cut=2600&max_cut=20000');
    return img;
  };
  box.replaceChildren(
    tile('ha', 'Hα', north ? survey('ha', 'simg.de/P/NSNS/DR0_2/halpha', 'Hα') : southHa()),
    tile('o3', 'OIII', north ? survey('o3', 'simg.de/P/NSNS/DR0_2/oiii', 'OIII') : none('No OIII map this far south')),
    tile('s2', 'SII', north ? survey('s2', 'simg.de/P/NSNS/DR0_2/sii', 'SII') : none('No SII map this far south')),
  );
  if (north) drawSurveys();
}

/** The shown night's Moon, 0-1 lit, for the filter advice. */
function shownMoon(rig) {
  const noon = siteNoon(skyNow(), rigZone(rig));
  return moonIllumination(new Date(noon.getTime() + 12 * 3600000));
}

/** The target card's lines for when it's up: tonight (or the night shown) and the best months. */
function renderWhen(t, rig) {
  placeWhen();
  if (isPhone() || (infoOpen() && infoObj?.target === t)) renderNight(t, rig);
  if (!hasSite(rig)) {
    $('#sum-when-label').textContent = 'When';
    $('#sum-when').textContent = `${rig?.name ?? 'This rig'} has no site yet: add one to see when it’s up.`;
    return;
  }
  const tz = rigZone(rig);
  const noon = siteNoon(skyNow(), tz);
  const tonight = noon.getTime() === siteNoon(new Date(), tz).getTime();
  const minAlt = Number.isFinite(rig.minAlt) ? rig.minAlt : DEFAULT_MIN_ALT;
  const n = nightSummary(nightSamples({ ra: t.ra, dec: t.dec, lat: rig.lat, lon: rig.lon, noon, step: 10 }), { minAlt, horizon: rig.horizon?.points ?? null });
  $('#sum-when-label').textContent = tonight ? 'Tonight' : dayText(noon, tz);
  $('#sum-when').textContent = n.usableHours > 0 ? `${fmtHours(n.usableHours)} up in the dark (${hhmm(n.usableStart)}–${hhmm(n.usableEnd)})` : 'Not up in the dark';
}

function frameFound() {
  const rig = activeRig();
  if (!found || !aladin || !rig) return;
  const { cols, rows } = foundSize();
  const ext = mosaicExtent({ cols, rows, overlap: isSa(rig) ? SA_OVERLAP : DEFAULT_OVERLAP, fov: rigFov(rig) });
  ignoreMovesUntil = Date.now() + 600;
  aladin.gotoRaDec(found.ra, found.dec);
  aladin.setFoV(Math.min(180, Math.max(ext.width, ext.height) * 1.8));
  requestAnimationFrame(placeFound);
}

function addFound() {
  if (!found) return;
  const { cols, rows } = foundSize();
  const hit = found;
  const card = $('#found');
  const from = card.classList.contains('on-sky') ? card.getBoundingClientRect() : null;
  const ghost = from ? card.cloneNode(true) : null;
  found = null;
  addTarget(hit.name, hit.ra, hit.dec);
  if (ghost) flyToPanel(ghost, from);
  const t = selected();
  if (t && cols * rows > 1) {
    t.cols = cols;
    t.rows = rows;
    changed();
    frameTarget(t);
  }
  $('#search').value = '';
  renderFound();
  if (hit.typed) {
    // Typed coordinates get a placeholder name: ready to rename.
    const name = $('#target-form')?.elements.name;
    name?.focus();
    name?.select();
  }
}

// Start a target wherever the sky view is pointing. The zoom stays as it is,
// unless the view is so wide that the new frame would be hard to see.
function addTargetHere() {
  if (!aladin) return;
  found = null;
  renderFound();
  const [ra, dec] = aladin.getRaDec();
  if (!Number.isFinite(ra) || !Number.isFinite(dec)) return;
  addTarget(nextFieldName(), ((ra % 360) + 360) % 360, dec, { keepZoom: true });
  const t = selected();
  const rig = t && rigById(t.rigId);
  if (!rig) return;
  const f = rigFov(rig);
  const [viewW] = aladin.getFov();
  if (viewW > 10 * Math.max(f.width, f.height)) frameTarget(t);
  // Ready to rename.
  const name = $('#target-form')?.elements.name;
  name?.focus();
  name?.select();
}

function addTarget(name, ra, dec, { keepZoom = false } = {}) {
  const rig = activeRig();
  if (!rig) { $('#search-status').textContent = 'Add a rig first.'; return; }
  // A new target copies the exposures of the one selected before, if any.
  const seqs = selected()?.seqs?.map((s) => ({ ...s })) ?? [newSeq()];
  const t = { id: uid(), name, rigId: rig.id, ra, dec, pa: rigAngle(rig), useRigAngle: true, cols: 1, rows: 1, overlap: isSa(rig) ? SA_OVERLAP : DEFAULT_OVERLAP, order: defaultOrder(rig), seqs };
  state.targets.push(t);
  state.selectedId = t.id;
  editorOpen = true;
  changed();
  if (keepZoom) centreOn(t);
  else frameTarget(t);
}

function renderTargets() {
  if ($('#targets-card')) showFold('targets');
  const list = $('#target-list');
  list.replaceChildren();
  const multi = isMulti(state);
  const inList = listTargets();
  $('#open-send').hidden = !inList.length;
  $('#open-send-label').textContent = multi ? `Send ${listInUse().name} to your rig` : 'Send these targets to your rig';
  const listsBtn = $('#menu-lists');
  listsBtn.title = multi ? 'Manage lists: open, rename, move and copy targets' : 'New list: keep targets in separate lists, such as Moon up and Moon down';
  listsBtn.setAttribute('aria-label', multi ? 'Manage lists' : 'New list');
  const sortable = !multi && !cloudWait && state.targets.length > 1;
  $('#target-sort-row').hidden = !sortable;
  $('#target-sort-note').hidden = !sortable;
  $('#target-count').textContent = multi ? `${state.lists.length} lists` : sortable ? '' : `${state.targets.length} target`;
  $('#target-tools').hidden = cloudWait || !(multi || state.targets.length);
  if ($('#send-dialog').open) { if (inList.length) renderSend(); else $('#send-dialog').close(); }
  list.hidden = multi;
  renderListRows(multi);
  if (multi) return;
  if (cloudWait) { list.append(el('li', { class: 'empty' }, 'Your targets will show here in a moment.')); return; }
  if (!state.targets.length) list.append(el('li', { class: 'empty' }, isPhone()
    ? 'No targets yet. Press Find a target to see your rig\u2019s frame on one.'
    : 'No targets yet. Press Find a target, or move the sky and press Add this target.'));
  const sort = $('#target-sort');
  sort.value = TARGET_SORTS.includes(state.targetSort) ? state.targetSort : 'added';
  const { list: ordered, when } = sortedTargets(sort.value);
  $('#target-sort-note').textContent = when;
  for (const { t, info } of ordered) {
    const rig = rigById(t.rigId);
    const star = el('button', {
      type: 'button', class: `star${t.fav ? ' on' : ''}`, 'aria-pressed': String(!!t.fav),
      title: t.fav ? 'A favourite: click to unstar' : 'Star as a favourite',
      'aria-label': `Favourite: ${t.name}`,
      onclick: (e) => { e.stopPropagation(); t.fav = !t.fav; save(); renderTargets(); },
    }, t.fav ? '★' : '☆');
    const notes = (t.notes ?? '').trim();
    list.append(el('li', {
      class: t.id === state.selectedId ? 'selected' : '',
      onclick: () => { found = null; renderFound(); state.selectedId = t.id; editorOpen = true; changed(); frameTarget(t); },
    },
    star,
    el('span', { class: 'dot', style: `background:${rig?.color ?? '#888'}` }),
    el('span', { class: 'name' }, t.name, notes ? el('span', { class: 'has-notes', title: notes, 'aria-label': 'Has notes' }, ' ✎') : ''),
    info ? el('span', { class: 'meta when-meta' }, info) : '',
    el('span', { class: 'meta' }, `${t.cols * t.rows > 1 ? `${t.cols}×${t.rows}` : 'single'} · ${formatDuration(sequenceSeconds(isSa(rig) ? firstLight(t.seqs) : t.seqs) * t.cols * t.rows)}${info ? '' : ` · ${rig?.name ?? 'no rig'}`}${progressMeta(t, rig)}`)));
  }
}

// Sorting the target list: as added, by name, favourites first, or by when
// they're best placed for the sky time (now, or the time bar's): transit
// time in that night, or how high they are. Targets whose rig has no site
// go last for those two.
const TARGET_SORTS = ['added', 'name', 'fav', 'transit', 'alt'];
const timeSorted = () => ['transit', 'alt'].includes(state.targetSort);
function sortedTargets(how) {
  const items = listTargets().map((t, i) => ({ t, i, info: '' }));
  const byAdded = (a, b) => a.i - b.i;
  if (how === 'name') return { list: items.sort((a, b) => a.t.name.localeCompare(b.t.name, undefined, { numeric: true, sensitivity: 'base' }) || byAdded(a, b)), when: '' };
  if (how === 'fav') return { list: items.sort((a, b) => (b.t.fav ? 1 : 0) - (a.t.fav ? 1 : 0) || byAdded(a, b)), when: '' };
  if (how !== 'transit' && how !== 'alt') return { list: items, when: '' };
  const now = skyNow();
  for (const it of items) {
    const rig = rigById(it.t.rigId);
    if (!hasSite(rig)) { it.key = Infinity; it.info = 'no site'; continue; }
    const tz = rigZone(rig);
    if (how === 'alt') {
      const alt = altAz(it.t.ra, it.t.dec, rig.lat, rig.lon, now).alt;
      it.key = -alt;
      it.info = alt > 0 ? `${Math.round(alt)}° up` : 'below horizon';
    } else {
      // The transit in the night holding the sky time (noon to noon at the rig).
      const noon = siteNoon(now, tz);
      const ha = hourAngle(it.t.ra, rig.lon, noon);           // degrees, −180..180
      const hours = (((-ha % 360) + 360) % 360) / 15.0411;    // sidereal: 15.04° an hour
      const at = new Date(noon.getTime() + hours * 3600000);
      it.key = at.getTime();
      it.info = `transit ${hhmm(at, tz)}`;
    }
  }
  items.sort((a, b) => a.key - b.key || byAdded(a, b));
  const note = simTime ? `for ${whenText(now)}` : (how === 'alt' ? 'now' : 'tonight');
  return { list: items, when: note };
}
function setupTargetSort() {
  $('#target-sort').addEventListener('change', (e) => {
    state.targetSort = TARGET_SORTS.includes(e.target.value) ? e.target.value : 'added';
    save();
    renderTargets();
  });
}

// ---- target lists in the sidebar ----------------------------------------
// Two or more lists: the sidebar shows just the lists. The circle picks the
// list in use (on the sky, sent, added to); Open manages it in the pop-up.
function useList(id) {
  if (!listById(state, id)) return;
  state.listId = id;
  const t = selected();
  if (t && !inUse(state, t)) { state.selectedId = null; editorOpen = false; }
  changed();
}
function upTonight(list) {
  const now = skyNow();
  let up = 0, known = 0;
  for (const t of list) {
    const rig = rigById(t.rigId);
    if (!hasSite(rig)) continue;
    known++;
    // Up in the dark tonight: above the rig's lowest altitude at some point between dusk and dawn.
    const minAlt = Number.isFinite(rig.minAlt) ? rig.minAlt : DEFAULT_MIN_ALT;
    const noon = siteNoon(now, rigZone(rig)).getTime();
    for (let h = 4; h <= 20; h += 0.5) {
      const at = new Date(noon + h * 3600000);
      const sun = sunPosition(at);
      if (altAz(sun.ra, sun.dec, rig.lat, rig.lon, at).alt > -12) continue;
      if (altAz(t.ra, t.dec, rig.lat, rig.lon, at).alt >= minAlt) { up++; break; }
    }
  }
  return known ? up : null;
}
function renderListRows(multi) {
  const box = $('#list-rows');
  box.hidden = !multi;
  if (!multi) { box.replaceChildren(); return; }
  box.replaceChildren(...state.lists.map((l) => {
    const mine = targetsIn(state, l.id);
    const up = upTonight(mine);
    const on = l.id === state.listId;
    const pickIt = el('button', {
      type: 'button', class: 'list-pick', role: 'radio', 'aria-checked': String(on),
      title: on ? 'The list in use: shown on the sky and sent to your rigs' : `Use ${l.name}: show it on the sky and send it`,
      onclick: () => useList(l.id),
    }, el('span', { class: 'radio', 'aria-hidden': 'true' }),
    el('span', { class: 'name' }, el('b', {}, l.name),
      el('span', { class: 'meta' }, `${mine.length} target${mine.length === 1 ? '' : 's'}${up != null && mine.length ? ` · ${up} up tonight` : ''}`)));
    return el('div', { class: `list-row${on ? ' on' : ''}` }, pickIt,
      el('button', { type: 'button', class: 'ghost small list-open', title: `Open ${l.name}: its targets, move, copy, rename`, onclick: () => openLists(l.id) }, 'Open ›'));
  }));
}

let editorFor = null; // id the editor's fields were last filled from
// The target settings panel: opened when a target is added or picked from
// the list, closed with ✕ or Esc (the target stays selected).
const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// The added object's card flies over to the settings panel, so the eye follows it.
function flyToPanel(ghost, from) {
  // Layout position, not the bounding box: the panel may be mid-slide.
  const box = $('#editor');
  const to = { left: box.offsetLeft, top: box.offsetTop, width: box.offsetWidth };
  if (calm() || !to.width || !ghost.animate) return;
  const size = ghost.querySelector('select');
  if (size) size.value = $('#found-size').value;
  ghost.removeAttribute('id');
  ghost.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
  ghost.classList.add('ghost-card');
  Object.assign(ghost.style, { position: 'fixed', left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px`, height: `${from.height}px`, margin: '0', pointerEvents: 'none', zIndex: '6' });
  document.body.append(ghost);
  const dx = to.left + 16 - from.left, dy = to.top + 16 - from.top;
  const k = Math.min(1, (to.width - 32) / from.width);
  ghost.animate([
    { transform: 'none', opacity: 1 },
    { transform: `translate(${dx}px, ${dy}px) scale(${k})`, opacity: 0 },
  ], { duration: 320, easing: 'cubic-bezier(.3,.7,.2,1)' }).finished.finally(() => ghost.remove());
}

// The settings panel sits under the page title: show the title and measure it.
function placeEditor(box) {
  const side = $('.side');
  side.scrollTop = 0;
  // Line it up with the sidebar's first card, so the gaps match.
  if (isPhone()) return;
  const first = $('#view-card').getBoundingClientRect();
  box.style.setProperty('--panel-top', `${Math.round(first.top)}px`);
  box.style.setProperty('--panel-left', `${Math.round(first.left)}px`);
  box.style.setProperty('--panel-width', `${Math.round(first.width)}px`);
  // How far the card reaches into the sky, for the controls it would cover
  // (its resting place: offsets ignore the slide-in).
  const cover = box.offsetLeft + box.offsetWidth - $('.sky').getBoundingClientRect().left;
  $('.layout').style.setProperty('--cover', `${Math.max(0, Math.round(cover + 8))}px`);
}

// The settings panel slides in from its edge when it opens.
function slideIn(box) {
  if (calm() || !box.animate) return;
  const from = isPhone() ? 'translateY(100%)' : 'translateX(-100%)';
  box.animate([{ transform: from }, { transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,.8,.2,1)' });
}

let editorOpen = false;
function openEditor() { editorOpen = true; renderEditor(); }
// Closing the panel lets go of the target: it stays where it is, and dragging
// the sky goes back to browsing with a fresh frame. A target is only moved by
// the sky while its panel is open.
function closeEditor() {
  // A saved target stays put: dragging the sky only looks around until it's unlocked.
  const t = selected();
  if (t) t.locked = true;
  editorOpen = false;
  state.selectedId = null;
  changed();
}

/** The editor's lock line: a saved target is locked; Unlock lets a drag of the sky move it again. */
// One padlock button: it shows whether the target (its frame or whole mosaic)
// is pinned to the sky, and a click switches it.
const PADLOCK = (open) => `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><rect x="3" y="7" width="10" height="7" rx="1.5"/><path d="${open ? 'M5.5 7V5a2.5 2.5 0 0 1 4.9-.7' : 'M5.5 7V5a2.5 2.5 0 0 1 5 0v2'}"/></svg>`;
function showLock(t) {
  const b = $('#lock-toggle');
  b.innerHTML = `${PADLOCK(!t.locked)}<span>${t.locked ? 'Tap to unlock and reframe' : 'Tap to lock'}</span>`;
  b.classList.toggle('unlocked', !t.locked);
  b.setAttribute('aria-pressed', String(!!t.locked));
  b.title = t.locked
    ? `The ${t.cols * t.rows > 1 ? 'mosaic' : 'target'} is locked: dragging the sky just looks around. Unlock it to move it by dragging the sky`
    : `Unlocked: dragging the sky moves the ${t.cols * t.rows > 1 ? 'mosaic' : 'target'}. Lock it where it is (saving locks it too)`;
}

// The top of the target card: the rig, when it's up and what's planned (what
// it is, its filters and best months are in its window). Each folded section
// shows its main setting on its own line.
function renderSummary(t, rig, { n, pa }) {
  $('#sum-rig').textContent = rig?.name ?? 'No rig';
  const notes = (t.notes ?? '').trim();
  for (const e of document.querySelectorAll('#editor .sum-notes')) e.hidden = !notes;
  $('#sum-notes').textContent = notes;
  $('#fold-place-v').textContent = `${formatRa(t.ra).replace(/\s*[\d.]+s$/, '')}, ${formatDec(t.dec).replace(/\s*[\d.]+″$/, '')}`;
  $('#fold-angle-v').textContent = `${fmtAngle(pa)}${t.useRigAngle ? ' (the rig’s)' : ''}`;
  $('#fold-mosaic-v').textContent = n > 1 ? `${t.cols} × ${t.rows} · ${Math.round(t.overlap * 100)} % overlap` : 'One frame';
}

function renderEditor() {
  const t = selected();
  const box = $('#editor');
  const wasHidden = box.hidden;
  box.hidden = !t || !editorOpen;
  if (wasHidden && !box.hidden) { placeEditor(box); slideIn(box); }
  $('.side').classList.toggle('covered', !box.hidden);
  if ((!t || box.hidden) && !infoOpen()) { nightMarker = null; updateSolar(); }
  if (!t) return;
  const form = $('#target-form');
  const rigSel = form.elements.rigId;
  rigSel.replaceChildren(...state.rigs.map((r) => el('option', { value: r.id }, r.name)));
  // Don't overwrite the field the person is typing in.
  const active = document.activeElement;
  const set = (n, v) => { if (form.elements[n] !== active) form.elements[n].value = v; };
  if (editorFor !== t.id) {
    form.reset();
    if (fitUndo?.id !== t.id) { fitUndo = null; $('#fit-note').textContent = ''; }
  }
  editorFor = t.id;
  set('name', t.name);
  set('notes', t.notes ?? '');
  rigSel.value = t.rigId; // its options were just rebuilt, so always set it
  set('ra', formatRa(t.ra));
  set('dec', formatDec(t.dec));
  const tRig = rigById(t.rigId);
  const pa = shownAngle(tRig, targetAngle(t));
  set('pa', pa);
  set('paNum', Math.round(pa * 10) / 10);
  $('#angle-how').textContent = isNina(tRig) ? 'Position angle, as N.I.N.A. shows it after a plate solve' : 'Degrees, as the ASIAIR shows it after a plate solve';
  form.elements.useRigAngle.checked = t.useRigAngle;
  showLock(t);
  form.elements.pa.disabled = form.elements.paNum.disabled = t.useRigAngle;
  const ra0 = shownAngle(tRig, rigAngle(tRig));
  $('#rig-angle').textContent = `(${fmtAngle(ra0)})`;
  const note = $('#angle-note');
  const diff = Math.abs(((pa - ra0 + 540) % 360) - 180);
  note.hidden = t.useRigAngle || diff < 0.5;
  note.textContent = `Rotate the camera to ${fmtAngle(pa)} for this target (the rig is set to ${fmtAngle(ra0)}).`;
  set('cols', t.cols);
  set('rows', t.rows);
  set('overlapNum', Math.round(t.overlap * 100));
  set('order', t.order || 'rows');
  $('#order-row').hidden = t.cols * t.rows === 1 || isNina(rigById(t.rigId));

  const rig = rigById(t.rigId);
  const fov = rigFov(rig);
  const ext = mosaicExtent({ cols: t.cols, rows: t.rows, overlap: t.overlap, fov });
  const n = t.cols * t.rows;
  $('#target-summary').textContent = n > 1
    ? `${n} panels of ${fmtDeg(fov.width)} × ${fmtDeg(fov.height)}, covering ${fmtDeg(ext.width)} × ${fmtDeg(ext.height)}.`
    : `One frame of ${fmtDeg(fov.width)} × ${fmtDeg(fov.height)}.`;
  renderSummary(t, rig, { n, pa });

  $('#panel-angle-head').textContent = isNina(rig) ? 'Angle (PA)' : 'Angle';
  // A single frame has no panels to list.
  $('#panel-centres').hidden = n === 1;
  renderCompare(t, rig);
  renderWhen(t, rig);
  const rows = $('#panel-rows');
  rows.replaceChildren();
  const ordered = orderPanels(mosaicPanels({ centre: t, pa: targetPa(t), cols: t.cols, rows: t.rows, overlap: t.overlap, fov }), t.order, targetPa(t));
  const prog = panelProgress(t, rig);
  document.querySelector('.done-col').hidden = !prog;
  renderProgress(t, prog);
  for (const [i, p] of ordered.entries()) {
    // The target's name is the same on every row, so just the panel: "1. 1-1" (sent as "NGC 7000_1-1"), or "Panel 1".
    const label = isNina(rig) ? `Panel ${i + 1}` : `${i + 1}. ${p.row}-${p.col}`;
    const angle = isNina(rig) ? ((p.pa % 360) + 360) % 360 : paToAsiair(p.pa);
    const pr = prog?.byIndex.get(p.index);
    rows.append(el('tr', { class: pr && pr.done >= pr.need ? 'finished' : '' }, el('td', {}, label),
      el('td', {}, formatRa(p.ra)), el('td', {}, formatDec(p.dec)), el('td', {}, `${angle.toFixed(1)}°`),
      ...(prog ? [el('td', {}, pr ? `${pr.done}/${pr.need}${pr.done >= pr.need ? ' ✓' : ''}` : '')] : [])));
  }
  renderSeqs(t);
}

// ---- exposure lines ------------------------------------------------------
function renderSeqs(t) {
  const list = $('#seq-list');
  // Leave the list alone while someone is typing in it.
  // Star Tracker Controllers set the camera's ISO themselves and don't
  // bin, so gain and binning are shown greyed out for them.
  const sa = isSa(rigById(t.rigId));
  // Mono rigs (not the Star Adventurer, a DSLR) choose a filter per line.
  const mono = !sa && rigMono(rigById(t.rigId));
  const key = `${t.id}:${sa}:${mono}`;
  if (list.contains(document.activeElement) && list.dataset.for === key) {
    updateSeqSummary(t);
    return;
  }
  list.dataset.for = key;
  list.replaceChildren();
  list.classList.toggle('mono', mono);
  $('.seq-labels').classList.toggle('mono', mono);
  if (!t.seqs.length) list.append(el('p', { class: 'empty' }, 'No exposures yet.'));
  $('.seq-labels').hidden = !t.seqs.length;
  t.seqs.forEach((s, i) => {
    const typeSel = el('select', { 'data-i': i, 'data-k': 'type', 'aria-label': 'Frame type' },
      ...SEQ_TYPES.map((x) => el('option', { value: x }, x)));
    typeSel.value = s.type;
    const binSel = el('select', { 'data-i': i, 'data-k': 'bin', 'aria-label': 'Binning' },
      ...[1, 2, 3, 4].map((b) => el('option', { value: String(b) }, String(b))));
    binSel.value = String(s.bin);
    if (sa) {
      binSel.disabled = true;
      binSel.title = 'The Star Tracker Controller doesn’t bin';
    }
    const num = (k, label, attrs = {}) => {
      const inp = el('input', { type: 'number', 'data-i': i, 'data-k': k, min: '0', 'aria-label': label, ...attrs });
      inp.value = s[k] ?? '';
      return inp;
    };
    const noFilter = s.type === 'Dark' || s.type === 'Bias';
    const filterSel = el('select', { 'data-i': i, 'data-k': 'filter', 'aria-label': 'Filter', title: noFilter ? 'Darks and bias frames don’t use a filter' : 'Filter' },
      el('option', { value: '' }, '—'), ...FILTERS.map(([v, short, long]) => el('option', { value: v, title: long }, short)));
    filterSel.value = noFilter ? '' : (s.filter || '');
    filterSel.disabled = noFilter;
    list.append(el('div', { class: 'seq' },
      typeSel,
      ...(mono ? [filterSel] : []),
      num('exp', 'Exposure in seconds', { step: 'any' }),
      sa
        ? el('input', { type: 'text', disabled: '', 'aria-label': 'Gain (set by the controller)', placeholder: 'ISO', title: 'The Star Tracker Controller sets the camera’s ISO itself' })
        : num('gain', 'Gain (blank for default)', { step: '1', placeholder: 'auto' }),
      num('repeat', 'Frame count', { step: '1' }),
      binSel,
      el('button', { class: 'small ghost danger remove', type: 'button', 'data-remove': i, 'aria-label': 'Remove line', title: 'Remove line' }, '×')));
  });
  updateSeqSummary(t);
}

// A Star Tracker Controller shoots only the first Light line.
const firstLight = (seqs) => seqs.filter((s) => s.type === 'Light' && Number(s.exp) > 0 && Number(s.repeat) > 0).slice(0, 1);

function updateSeqSummary(t) {
  const n = t.cols * t.rows;
  const sa = isSa(rigById(t.rigId));
  const used = sa ? firstLight(t.seqs) : t.seqs;
  const per = sequenceSeconds(used);
  const frames = used.reduce((a, s) => a + (Number(s.repeat) || 0), 0);
  const note = $('#seq-note');
  // (How Target Scheduler takes these lines is explained where they're sent.)
  note.hidden = !sa;
  if (sa) {
    const extra = t.seqs.length - used.length;
    note.classList.toggle('warn', extra > 0 || !used.length);
    note.textContent = !used.length
      ? 'The Star Tracker Controller needs a Light line: it shoots only the first one.'
      : extra > 0
        ? `The Star Tracker Controller shoots only the first Light line; the other ${extra === 1 ? 'line is' : `${extra} lines are`} ignored. The controller sets the ISO itself; gain and binning don’t apply.`
        : 'The Star Tracker Controller shoots this Light line on every panel and sets the ISO itself, so gain and binning don’t apply.';
  }
  // The totals, one to a row: per panel, in all, and (mono rigs) light time per filter over all panels.
  const rows = [];
  const row = (label, value) => rows.push(el('dt', {}, label), el('dd', {}, value));
  if (per) {
    if (n > 1) row('Per panel', formatDuration(per));
    row(n > 1 ? `All ${n} panels` : 'In all', `${formatDuration(per * n)} · ${frames * n} frames`);
  }
  if (per && !sa && rigMono(rigById(t.rigId))) {
    const by = new Map();
    for (const q of used.filter((x) => x.type === 'Light')) {
      const f = q.filter || '';
      by.set(f, (by.get(f) || 0) + sequenceSeconds([q]) * n);
    }
    if (by.size > 1 || !by.has('')) {
      row('By filter', [...by].map(([f, sec]) => `${f ? filterLabel(f) : 'No filter'} ${formatDuration(sec)}`).join(' · '));
    }
  }
  $('#seq-summary').replaceChildren(...rows);
  $('#sum-planned').textContent = per ? `${formatDuration(per * n)}${n > 1 ? ` for all ${n} panels` : ''} (${frames * n} frames)` : 'Nothing yet: add exposures below';
  $('#fold-exp-v').textContent = per ? `${frames * n} frames` : '';
}

function setupSeqs() {
  const list = $('#seq-list');
  list.addEventListener('input', (e) => {
    const t = selected();
    const { i, k } = e.target.dataset;
    if (!t || i === undefined) return;
    const s = t.seqs[+i];
    if (k === 'type') {
      s.type = e.target.value;
      if (s.type === 'Dark' || s.type === 'Bias') s.filter = '';
      list.dataset.for = ''; // redraw: the filter is greyed out for darks and bias
    } else if (k === 'filter') s.filter = e.target.value;
    else if (k === 'bin') s.bin = +e.target.value;
    else if (k === 'gain') s.gain = e.target.value === '' ? '' : Math.max(0, Math.round(+e.target.value));
    else {
      const v = parseFloat(e.target.value);
      if (Number.isFinite(v) && v >= 0) s[k] = k === 'repeat' ? Math.round(v) : v;
    }
    changed();
  });
  list.addEventListener('click', (e) => {
    const i = e.target.dataset?.remove;
    const t = selected();
    if (i === undefined || !t) return;
    t.seqs.splice(+i, 1);
    list.dataset.for = '';
    changed();
  });
  $('#add-seq').addEventListener('click', () => {
    const t = selected();
    if (!t) return;
    const last = t.seqs[t.seqs.length - 1];
    t.seqs.push(last ? { ...last } : newSeq());
    list.dataset.for = '';
    changed();
  });
}

function setupTargetForm() {
  const form = $('#target-form');
  const clamp = (v, lo, hi, dflt) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : dflt);
  form.addEventListener('input', (e) => {
    const t = selected();
    if (!t) return;
    const f = form.elements;
    switch (e.target.name) {
      case 'name': t.name = f.name.value.trim() || 'Target'; break;
      case 'notes': t.notes = f.notes.value.slice(0, 2000); save(); renderTargets(); return;
      case 'rigId': setTargetRig(t, f.rigId.value); break;
      case 'ra': { const v = parseRa(f.ra.value); if (Number.isFinite(v) && v >= 0 && v < 360) { t.ra = v; centreOn(t); } break; }
      case 'dec': { const v = parseDec(f.dec.value); if (Number.isFinite(v) && Math.abs(v) <= 90) { t.dec = v; centreOn(t); } break; }
      case 'useRigAngle': t.useRigAngle = f.useRigAngle.checked; if (!t.useRigAngle) t.pa = rigAngle(rigById(t.rigId)); break;
      case 'pa': { const a = clamp(parseFloat(f.pa.value), 0, 360, 0); t.pa = shownAngle(rigById(t.rigId), a); f.paNum.value = a; break; }
      case 'paNum': { const a = clamp(parseFloat(f.paNum.value), 0, 360, shownAngle(rigById(t.rigId), t.pa)); t.pa = shownAngle(rigById(t.rigId), a); f.pa.value = a; break; }
      case 'cols': t.cols = Math.round(clamp(parseFloat(f.cols.value), 1, 12, t.cols)); break;
      case 'rows': t.rows = Math.round(clamp(parseFloat(f.rows.value), 1, 12, t.rows)); break;
      case 'order': t.order = PANEL_ORDERS.includes(f.order.value) ? f.order.value : 'rows'; break;
      case 'overlapNum': t.overlap = clamp(parseFloat(f.overlapNum.value), 0, 50, t.overlap * 100) / 100; break;
      default: return;
    }
    changed();
  });
  // The name is the card's title, outside the form's own box, so its typing is picked up here.
  const title = $('#t-name');
  title.addEventListener('input', () => {
    const t = selected();
    if (!t) return;
    t.name = title.value.trim() || 'Target';
    changed();
  });
  title.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); title.blur(); } });
  title.addEventListener('blur', () => setTimeout(renderEditor));
  // Tidy the coordinate text once the person leaves the field.
  form.addEventListener('focusout', () => setTimeout(renderEditor));

  $('#compare-rigs').addEventListener('click', () => {
    comparing = !comparing;
    if (comparing) { const t = selected(); if (t) frameCompare(t); }
    renderEditor();
    draw();
  });
  $('#target-share').addEventListener('click', shareTarget);

  $('#target-delete').addEventListener('click', async () => {
    const t = selected();
    if (!t) return;
    const n = t.cols * t.rows;
    const yes = await askUser({
      title: `Remove ${t.name}?`,
      text: `The ${n > 1 ? `${t.cols}×${t.rows} mosaic` : 'target'} and its exposure lines are removed from the planner. This can’t be undone.`,
      ok: 'Remove target', danger: true,
    });
    if (!yes || selected()?.id !== t.id) return;
    state.targets = state.targets.filter((x) => x.id !== t.id);
    state.selectedId = null;
    editorOpen = false;
    changed();
  });

  $('#add-here').addEventListener('click', addTargetHere);
  $('#add-here-sky').addEventListener('click', addTargetHere);
  $('#lock-toggle').addEventListener('click', () => {
    const t = selected();
    if (!t) return;
    t.locked = !t.locked;
    if (!t.locked) centreOn(t);
    showLock(t);
    draw();
    save();
  });
  $('#editor-close').addEventListener('click', closeEditor);
  // A tap on the dimmed sidebar behind the card closes it, like a popup.
  $('.side').addEventListener('click', (e) => {
    // Its cards ignore the pointer while dimmed, so a tap there lands on the
    // sidebar itself (the click that opened the card came from a list row).
    if (!isPhone() && e.target === e.currentTarget && e.currentTarget.classList.contains('covered')) closeEditor();
  });
  $('#editor-done').addEventListener('click', closeEditor);
  $('#editor').addEventListener('keydown', (e) => { if (e.key === 'Escape') closeEditor(); });

  $('#search-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = $('#search').value.trim();
    const status = $('#search-status');
    if (!q) return;
    // Coordinates typed straight in.
    const c = typedCoords(q);
    if (c) {
      status.textContent = '';
      closeFinder();
      showFound({ name: 'Custom target', ra: c.ra, dec: c.dec, typed: true });
      return;
    }
    const button = $('#search-form button[type=submit]');
    button.disabled = true;
    status.replaceChildren(loadingText(`Looking up ${q}…`));
    clearFound();
    findTarget(q).then((hit) => {
      if (!hit) {
        status.textContent = `Couldn't find “${q}”. Try a catalogue name (NGC 7000, Sh2-155), a common name from the list or type “RA, Dec”.`;
        return;
      }
      status.textContent = '';
      // Closed while it was looking: they've moved on to something else.
      if (!finderOpen()) return;
      closeFinder();
      showFound(hit);
      // On a phone the sidebar is below the sky: bring the card into view.
      if (isPhone()) $('#found').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }).finally(() => { button.disabled = false; });
  });
  $('#found-back').addEventListener('click', () => openSuggest({ back: true }));
  $('#found-clear').addEventListener('click', () => { clearFound(); $('#search').value = ''; });
  $('#found-size').addEventListener('change', () => { renderFound(); draw(); frameFound(); });
  $('#found-add-btn').addEventListener('click', addFound);
  $('#found-more').addEventListener('click', () => { if (found) openInfo(found); });
  $('#editor-info').addEventListener('click', async () => {
    const t = selected();
    if (!t) return;
    const { index } = await loadNames();
    const desig = index.get(squash(t.name))?.desig ?? null;
    openInfo({ target: t, name: t.name, desig, ra: t.ra, dec: t.dec });
  });
  $('#info-close').addEventListener('click', closeInfo);
  for (const ev of ['load', 'error']) $('#info-img').addEventListener(ev, () => $('#info-pic').classList.remove('waiting'));
  $('#info-dialog').addEventListener('close', () => {
    const obj = infoObj;
    infoObj = null;
    // The target's own panel draws its charts again (they're its, not the found object's).
    if (obj && !obj.target) nightMarker = null;
    renderEditor();
  });
  $('#info-dialog').addEventListener('click', (e) => { if (e.target === $('#info-dialog')) closeInfo(); });
  $('#info-rig').addEventListener('change', (e) => { infoRigId = e.target.value; renderInfo(); });
  $('#info-sources').addEventListener('click', () => {
    const box = $('#info-sources-text');
    box.hidden = !box.hidden;
    $('#info-sources').setAttribute('aria-expanded', String(!box.hidden));
  });
  $('#info-show').addEventListener('click', () => {
    const obj = infoObj;
    closeInfo();
    if (obj?.target) frameTarget(obj.target); else frameFound();
  });
  $('#info-add').addEventListener('click', () => {
    const obj = infoObj;
    closeInfo();
    if (obj && !obj.target && found === obj) addFound();
  });
  window.matchMedia('(max-width: 760px)').addEventListener('change', () => { if (isPhone()) closeInfo(); placeWhen(); renderEditor(); });
  fillNameSuggestions();
}

/**
 * RA and Dec typed in: "05 35 17, -05 23 28", "83.82 -5.39",
 * "05h35m17s +22d00m52s", or six numbers "05 35 17 22 00 52".
 */
function typedCoords(q) {
  const ok = (ra, dec) => {
    const r = parseRa(ra);
    const d = parseDec(dec);
    return Number.isFinite(r) && Number.isFinite(d) && r >= 0 && r < 360 && Math.abs(d) <= 90 ? { ra: r, dec: d } : null;
  };
  // A name starts with a letter ("Sh2-29" isn't 2h, −29°); coordinates never do.
  if (/^[a-z]/i.test(q) || /[a-z]/i.test(q.replace(/hr?|[dms]/gi, ''))) return null;
  let m = q.match(/^(.+?)[,;]\s*(.+)$/);
  if (m) return ok(m[1], m[2]);
  m = q.match(/^(.+?)\s*([+\-−]\s*\d.*)$/);
  if (m) return ok(m[1], m[2]);
  const parts = q.split(/\s+/);
  if (parts.length === 6) return ok(parts.slice(0, 3).join(' '), parts.slice(3).join(' '));
  if (parts.length === 2) return ok(parts[0], parts[1]);
  return null;
}

// The planner's own name lists, loaded once.
let ownNames = null;
function loadNames() {
  const get = (file) => fetch(new URL(`../data/${file}`, import.meta.url)).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  ownNames ??= Promise.all([get('names.json'), get('nebulae.json')]).then(([names, own]) => ({
    list: names?.names ?? [], index: nameIndex(names?.names ?? []), own,
  }));
  return ownNames;
}

async function findTarget(q) {
  const lists = await loadNames();
  const local = findLocal(q, lists.index, lists.own);
  if (local) return local;
  // NGC, IC and Messier objects (and their common names) in OpenNGC's list:
  // found here without the name service, which now and then refuses the page.
  const ngc = await sizeListHit(q);
  if (ngc) return ngc;
  const listed = await targetListHit(q);
  if (listed) return listed;
  for (const { ask, name } of sesameQueries(q)) {
    const pos = await resolveName(ask);
    if (pos) return { name, ...pos };
  }
  return null;
}

/** An object in data/sizes.json (OpenNGC, 3′ and larger) by any of its names, as a search hit, or null. */
async function sizeListHit(q) {
  const cat = catalogueName(q);
  const want = desigKey(cat ? cat.label : q);
  if (!want) return null;
  const objects = (await loadSizes())?.objects ?? [];
  const o = objects.find((x) => x[0].some((n) => desigKey(n.replace(/^M(\d)/, 'M$1')) === want));
  if (!o) return null;
  const desig = o[0][0];
  const name = cat ? cat.label : q.trim();
  return { name, ra: o[1], dec: o[2], desig: desig !== name ? desig : undefined };
}

/** An object in the target list by any of its names, as a search hit, or null: small and southern ones OpenNGC's list lacks. */
async function targetListHit(q) {
  const { index } = await loadGases();
  if (!findEntry(index, [q])) return null;
  const list = await fetch(new URL('../data/suggest.json', import.meta.url)).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const pos = listPosition(index, list?.targets, q);
  if (!pos) return null;
  const name = catalogueName(q)?.label ?? q.trim();
  return { name, ra: pos.ra, dec: pos.dec, desig: pos.desig !== name ? pos.desig : undefined };
}

/** Common names as suggestions while typing. */
async function fillNameSuggestions() {
  const { list } = await loadNames();
  const box = $('#name-suggestions');
  box.replaceChildren(...list.map(([name, , , desig]) => el('option', { value: name }, desig || '')));
}

// Object names go to the Sesame name service (SIMBAD, NED, VizieR). It runs
// at CDS and at Harvard; both are asked and the first answer wins.
const SESAME = [
  'https://cds.unistra.fr/cgi-bin/nph-sesame/-oI/SNV?',
  'https://vizier.cfa.harvard.edu/viz-bin/nph-sesame/-oI/SNV?',
];

async function resolveName(name) {
  const ask = async (base) => {
    const r = await withTimeout(fetch(base + encodeURIComponent(name)), 10000);
    const m = (await r.text()).match(/^%J\s+([\d.]+)\s+([+-][\d.]+)/m);
    if (!m) throw new Error('not found');
    return { ra: parseFloat(m[1]), dec: parseFloat(m[2]) };
  };
  try {
    return await Promise.any(SESAME.map(ask));
  } catch {
    return null;
  }
}

// ---- send dialog -----------------------------------------------------------
// Sending is its own window, opened from under the target list (all of a
// rig's targets) or a target's panel (that target). A send goes to one rig:
// pick the rig, tick its targets (one, several or all), and use the way that
// rig's controller takes.
let sendRigId = null;
const sendChecked = new Set();
const rigsWithTargets = () => state.rigs.filter((r) => listTargets().some((t) => t.rigId === r.id));
const sendTargets = () => listTargets().filter((t) => t.rigId === sendRigId && sendChecked.has(t.id));

// Platform-aware wording for the one-click ASIAIR route (web only; the Mac app
// uses the data-app text set in setupAppWording). Mac drives the ASIAIR app;
// Windows writes straight to the rig with the direct-send Plan Sender.
function setAsiairSenderHint() {
  if (inApp || appDirect) return;
  const head = $('#asiair-mac-head');
  const hint = $('#asiair-mac-hint');
  if (!head || !hint) return;
  if (onWin) {
    head.textContent = 'Send direct to the ASIAIR';
    hint.replaceChildren(
      'Opens the free ',
      el('a', { href: SENDER_WIN_URL, target: '_blank', rel: 'noopener' }, 'Astro Plan Sender for Windows'),
      ' with the plans. It writes them straight to the ASIAIR over its own connection, without the ASIAIR app, after a one-time key setup. Press ',
      el('b', {}, 'Send'),
      ' there: each target becomes its own ASIAIR plan; nothing is started.');
  } else if (onMac) {
    head.textContent = 'Send to the ASIAIR';
    hint.replaceChildren(
      'Opens the free ',
      el('a', { href: SENDER_MAC_URL, target: '_blank', rel: 'noopener' }, 'Astro Plan Sender'),
      ' on this Mac with the plans. With ',
      el('b', {}, 'Direct send'),
      ' set up (a one-time key setup, see the ',
      el('a', { href: DIRECT_HOWTO_URL, target: '_blank', rel: 'noopener' }, 'how-to'),
      '), it writes them straight to the ASIAIR; otherwise it enters them through the ASIAIR app for Mac, open and connected. Each target becomes its own ASIAIR plan, exposures and filters included; nothing is started.');
  }
}

function renderSend() {
  const rigs = rigsWithTargets();
  if (!rigs.some((r) => r.id === sendRigId)) {
    sendRigId = rigs[0]?.id ?? null;
    sendChecked.clear();
    for (const t of listTargets()) if (t.rigId === sendRigId) sendChecked.add(t.id);
  }
  const rig = rigById(sendRigId);
  if (!rig) return;
  const n = (k, w) => `${k} ${w}${k === 1 ? '' : 's'}`;
  const pick = $('#send-rig-pick');
  pick.replaceChildren(...rigs.map((r) => el('option', { value: r.id }, `${r.name} (${n(listTargets().filter((t) => t.rigId === r.id).length, 'target')})`)));
  pick.value = sendRigId;
  pick.disabled = rigs.length === 1;
  const mine = listTargets().filter((t) => t.rigId === sendRigId);
  for (const id of [...sendChecked]) if (!mine.some((t) => t.id === id)) sendChecked.delete(id);
  $('#send-targets').replaceChildren(...mine.map((t) => {
    const box = el('input', { type: 'checkbox', value: t.id });
    box.checked = sendChecked.has(t.id);
    box.addEventListener('change', () => { if (box.checked) sendChecked.add(t.id); else sendChecked.delete(t.id); renderSend(); });
    return el('label', { class: 'send-row' }, box, el('span', {}, t.name),
      el('span', { class: 'meta' }, `${t.cols * t.rows > 1 ? `${t.cols}×${t.rows}` : 'single'} · ${formatDuration(sequenceSeconds(isSa(rig) ? firstLight(t.seqs) : t.seqs) * t.cols * t.rows)}`));
  }));
  const sel = sendTargets();
  const all = $('#send-all');
  all.checked = sel.length === mine.length;
  all.indeterminate = sel.length > 0 && sel.length < mine.length;
  all.closest('label').hidden = mine.length < 2;
  // Buttons say what they'll send; with nothing ticked they're greyed out.
  const what = sel.length === 1 ? sel[0].name : `${sel.length} targets`;
  const say = (base, sep = ': ') => (sel.length ? `${base}${sep}${what}` : base);
  $('#send-go').textContent = say('Send to ASIAIR');
  // Sending whole plans needs a Plan Sender: the ASIAIR app for Mac, or on
  // Windows the direct-send Plan Sender. Elsewhere, paste by hand.
  const hasSender = senderHere();
  $('#asiair-mac').hidden = !hasSender;
  $('#asiair-mac-note').hidden = hasSender;
  if (!$('#asiair-hand').dataset.set) { $('#asiair-hand').open = !hasSender; $('#asiair-hand').dataset.set = '1'; }
  setAsiairSenderHint();
  $('#copy-go').textContent = say('Copy', ' ');
  $('#sa-send').textContent = say('Send', ' ');
  $('#sa-file').textContent = say('Save send file');
  $('#ts-file').textContent = say('Save file');
  for (const id of ['send-go', 'sender-file', 'copy-go', 'download-text', 'sa-send', 'sa-file', 'ts-file']) $(`#${id}`).disabled = !sel.length;
  renderDirect(rig, sel);
  $('#csv-text').value = sel.length ? textForTargets(sel) : '';
  updateHand(sel);
  $('#later-row').hidden = !canSendLater(rig);
  $('#later-hint').hidden = !!$('#later-status').textContent;
  $('#send-later').disabled = !sel.length;
  $('#send-sa').hidden = !isSa(rig);
  $('#send-nina').hidden = !isNina(rig);
  $('#send-asiair').hidden = isSa(rig) || isNina(rig);
  // The Plan Sender (0.1.4 and later) picks each line's filter on the wheel by name.
  const used = rigMono(rig) ? [...new Set(sel.flatMap((t) => t.seqs.filter((q) => q.filter && q.type !== 'Dark' && q.type !== 'Bias').map((q) => filterLabel(q.filter))))] : [];
  const fw = $('#asiair-filters');
  fw.hidden = !used.length || isSa(rig) || isNina(rig) || !hasSender || appDirect;   // only where the Plan Sender runs; the apps say it under Details
  fw.textContent = used.length ? `The Plan Sender picks each line’s filter (${used.join(', ')}) on your wheel by name: Hα also matches H, OIII matches O, and so on. If one doesn’t match, it tells you which.` : '';
  $('#ts-send').textContent = sel.length > 1 ? `Send ${sel.length} targets to Target Scheduler` : 'Send to Target Scheduler';
  if (!inApp) {
    // A web page can't call the N.I.N.A. PC itself (https to http), so it opens the plugin's Add page.
    $('#ts-check').hidden = true;
    $('#ts-into-row').hidden = true;
    $('#ts-send').textContent = sel.length > 1 ? `Send ${sel.length} targets to N.I.N.A.` : 'Send to N.I.N.A.';
    $('#ts-send').disabled = !sel.length;
    showTsMissingFilters(rig, sel);
    const base = bridgeUrl(rig.address);
    const conn = $('#ts-conn');
    conn.classList.toggle('warn', isNina(rig) && !base);
    conn.textContent = !isNina(rig) ? '' : base ? `Send opens a new tab (the plugin’s page at ${base}) to confirm.` : bridgeErrorText(new Error('no-address'), rig);
    return;
  }
  $('#ts-send').disabled = !sel.length || !bridgeState.ok || bridgeState.rigId !== rig.id;
  if (isNina(rig) && bridgeState.rigId !== rig.id) checkBridge(rig);
  else if (bridgeState.ok) renderTsFilters();
  showTsMissingFilters(rig, sel);
}

// ---- Mosaic Planner Bridge (N.I.N.A. Target Scheduler) -------------------------
// The bridge is a small N.I.N.A. plugin on the rig's PC (port 1891). The Mac
// app calls it through its own post. A web page can't (https to a plain http
// address, and the plugin refuses other pages), so it opens the plugin's own
// Add page in a new tab with the plan in the link, and you press Add there.
let bridgeState = { rigId: null, ok: false, status: null };

async function bridgeCall(rig, path, body = {}) {
  const base = bridgeUrl(rig?.address);
  if (!base) throw new Error('no-address');
  const url = `${base}${path}`;
  let text;
  if (inApp) {
    const r = await ask({ op: 'post', url, body: JSON.stringify(body) });
    if (!r?.ok) throw new Error(r?.timeout ? `No answer from ${base} in 8 seconds.` : `Couldn’t reach ${base}: ${r?.error || 'no answer'}.`);
    text = r.text;
  } else {
    if (location.protocol === 'https:') throw new Error('https');
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 8000);
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal });
      text = await res.text();
    } catch (e) {
      throw new Error(e.name === 'AbortError' ? `No answer from ${base} in 8 seconds.` : `Couldn’t reach ${base}.`);
    } finally {
      clearTimeout(timer);
    }
  }
  let reply;
  try { reply = JSON.parse(text); } catch { throw new Error(`${base} answered, but not as the Mosaic Planner Bridge. Is the address right?`); }
  if (!reply.ok) throw new Error(reply.error || 'The bridge refused.');
  return reply;
}

function bridgeErrorText(e, rig) {
  if (e.message === 'no-address') return `Add the N.I.N.A. PC’s address (for example 192.168.1.20) in ${rig.name}’s settings to send straight to Target Scheduler.`;
  if (e.message === 'https') return 'This web page can’t reach the N.I.N.A. PC (browsers block it from an https page). Use the Mac app, open the planner from your computer (http://localhost), or save a file below.';
  return `${e.message} Is N.I.N.A. running with the Mosaic Planner Bridge plugin, on the same network or Tailscale? Or save a file below.`;
}

async function checkBridge(rig) {
  bridgeState = { rigId: rig.id, ok: false, status: null };
  const conn = $('#ts-conn');
  $('#ts-into-row').hidden = true;
  $('#ts-send').disabled = true;
  conn.classList.remove('warn');
  conn.textContent = rig.address ? `Checking ${bridgeUrl(rig.address)}…` : '';
  try {
    const st = await bridgeCall(rig, '/mpb/v1/status');
    if (bridgeState.rigId !== rig.id) return;
    bridgeState = { rigId: rig.id, ok: st.schemaOk, status: st };
    const profile = st.profiles.find((p) => p.id === st.profileId)?.name ?? 'the active profile';
    conn.textContent = st.schemaOk
      ? `Connected: N.I.N.A. profile “${profile}”${st.filters?.length ? `, filters ${st.filters.join(', ')}` : ''}. Target Scheduler has ${st.projects.length} project${st.projects.length === 1 ? '' : 's'} there.`
      : `Connected, but Target Scheduler’s database is a version this bridge doesn’t know (${st.schema}). Update the Mosaic Planner Bridge plugin.`;
    conn.classList.toggle('warn', !st.schemaOk);
    const into = $('#ts-into');
    into.replaceChildren(el('option', { value: '' }, 'A new project for each target'),
      ...st.projects.map((p) => el('option', { value: String(p.id) }, `${p.name} (${p.targets} target${p.targets === 1 ? '' : 's'}${p.isMosaic ? ', mosaic' : ''})`)));
    $('#ts-into-row').hidden = false;
    renderTsFilters();
  } catch (e) {
    if (bridgeState.rigId !== rig.id) return;
    conn.textContent = bridgeErrorText(e, rig);
    conn.classList.add('warn');
  }
  $('#ts-send').disabled = !sendTargets().length || !bridgeState.ok;
  if (bridgeState.ok) renderTsFilters(); // a filter still to choose keeps Send off
}

// Lights to send for a target: by filter on a mono rig.
function bridgeExposures(t, rig) {
  return t.seqs.filter((q) => q.type === 'Light' && Number(q.exp) > 0 && Number(q.repeat) > 0)
    .map((q) => ({ filter: rigMono(rig) ? (q.filter || '') : '', exposure: Number(q.exp), count: Math.round(Number(q.repeat)) }));
}

/** Ticked targets with a Light line that has no filter, on a mono rig. Target Scheduler needs a filter
 *  on each line (the plugin refuses one without), so Send stays off until they're picked. */
function tsMissingFilters(rig, sel) {
  if (!rigMono(rig)) return [];
  return sel.filter((t) => bridgeExposures(t, rig).some((e) => !e.filter)).map((t) => t.name);
}

/** Shows the missing-filter warning; true when Send must stay off. */
function showTsMissingFilters(rig, sel) {
  const names = isNina(rig) ? tsMissingFilters(rig, sel) : [];
  const box = $('#ts-nofilter');
  box.hidden = !names.length;
  if (!names.length) return false;
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  box.textContent = `${list} ${names.length === 1 ? 'has' : 'have'} an exposure line with no filter. ${rig.name} has a mono camera, so Target Scheduler needs a filter on every line: pick one in each target’s Exposures, then send.`;
  $('#ts-send').disabled = true;
  return true;
}

// Filters: each of the planner's filters → one of the N.I.N.A. profile's, which
// people name themselves (H, H-Alpha, O3, Lum…). Matched automatically, shown
// so they can be changed, and remembered on the rig (ninaFilters).
function tsFilterNeeds(rig) {
  const st = bridgeState.status;
  const wanted = [...new Set(sendTargets().flatMap((t) => bridgeExposures(t, rig).map((e) => e.filter)).filter(Boolean))];
  const wheel = Array.isArray(st?.filters) ? st.filters : [];
  return { wanted, wheel, ...mapFilters(wanted, wheel, rig.ninaFilters || {}) };
}

function renderTsFilters() {
  const rig = rigById(sendRigId);
  const box = $('#ts-filters');
  if (!rig || !isNina(rig) || !bridgeState.ok || bridgeState.rigId !== rig.id) { box.hidden = true; return; }
  const { wanted, wheel, map, unresolved } = tsFilterNeeds(rig);
  box.hidden = !wanted.length;
  if (!wanted.length) { $('#ts-send').disabled = !sendTargets().length; showTsMissingFilters(rig, sendTargets()); return; }
  if (!wheel.length) {
    box.replaceChildren(el('p', { class: 'hint warn' }, `The N.I.N.A. profile has no filters set up, so Target Scheduler can’t shoot the ${wanted.map(filterLabel).join(', ')} lines until the filter wheel has them.`));
    $('#ts-send').disabled = !sendTargets().length;
    return;
  }
  box.replaceChildren(el('p', { class: 'hint' }, 'Filters on the N.I.N.A. profile to use (remembered for this rig):'),
    ...wanted.map((f) => {
      const sel = el('select', { 'aria-label': `N.I.N.A. filter for ${filterLabel(f)}` },
        el('option', { value: '' }, 'Choose…'), ...wheel.map((w) => el('option', { value: w }, w)));
      sel.value = map[f] || '';
      sel.classList.toggle('need', !sel.value);
      sel.addEventListener('change', () => {
        rig.ninaFilters = { ...(rig.ninaFilters || {}), [f]: sel.value };
        if (!sel.value) delete rig.ninaFilters[f];
        save();
        renderSend();
      });
      return el('label', { class: 'ts-filter' }, el('span', {}, filterLabel(f)), sel);
    }));
  const btn = $('#ts-send');
  btn.disabled = !sendTargets().length || unresolved.length > 0;
  if (unresolved.length) btn.textContent = `Choose a filter for ${unresolved.map(filterLabel).join(', ')}`;
  showTsMissingFilters(rig, sendTargets());
}

/** One bridge request per target (each a new project unless `into` is given). */
function bridgeItems(rig, sel, into = null) {
  return sel.map((t) => {
    const exposures = bridgeExposures(t, rig);
    if (!exposures.length) throw new Error(`${t.name} has no Light lines to send.`);
    const plan = { name: t.name, centre: t, pa: targetPa(t), cols: t.cols, rows: t.rows, overlap: t.overlap, order: t.order, fov: rigFov(rig) };
    return {
      label: t.name,
      // The plan's camera angle (position angle), which the Add page checks against N.I.N.A.'s.
      angle: Math.round(targetPa(t) * 10) / 10,
      request: bridgeRequest(plan, {
        exposures, projectId: into, minimumAltitude: Number.isFinite(rig.minAlt) ? rig.minAlt : null,
        description: `From the Astro Target Planner, ${new Date().toLocaleDateString()}`,
      }),
    };
  });
}

function base64url(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** From a web page: shows a clear confirmation and an explicit link that opens
 *  the plugin's Add page (the plan rides in the #, nothing goes over the
 *  network). An https page can't silently check the plugin first (browsers block
 *  it from a plain-http LAN address), so rather than dump the user into a raw
 *  "site can't be reached", we say what's needed and let them open it with one
 *  click. rel="opener" keeps window.opener so the plugin's "added" reply still
 *  reaches the planner. */
function openAddPage() {
  const rig = rigById(sendRigId);
  const sel = sendTargets();
  const out = $('#ts-send-status');
  if (!rig || !sel.length || showTsMissingFilters(rig, sel)) return;
  out.dataset.kind = 'send';
  out.classList.remove('warn');
  const base = bridgeUrl(rig.address);
  try {
    if (!base) throw new Error(bridgeErrorText(new Error('no-address'), rig));
    const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    addPageSends.set(id, { origin: base, ids: sel.map((t) => t.id) });
    addPageRigs.set(id, { origin: base, rigId: rig.id, ids: sel.map((t) => t.id) });
    const link = `${base}/add#p=${base64url(JSON.stringify({ v: 1, id, rig: rig.name, items: bridgeItems(rig, sel) }))}`;
    const n = sel.length;
    const open = el('a', { class: 'button send-open', href: link, target: '_blank', rel: 'opener' }, 'Open N.I.N.A.’s Add page ↗');
    open.addEventListener('click', () => clearLater(sel.map((t) => t.id)));
    out.replaceChildren(
      el('p', {}, `Ready to add ${n} target${n > 1 ? 's' : ''} to N.I.N.A. “${rig.name}” at `, el('b', {}, base.replace(/^https?:\/\//, '')), '.'),
      el('p', { class: 'warn-box' }, 'N.I.N.A. must be running with the Mosaic Planner Bridge plugin switched on, on this network or Tailscale. The Add page opens in a new tab: check the targets there and press Add. The first time, it asks for a pairing code from the plugin’s page in N.I.N.A.'),
      open,
      el('p', { class: 'hint' }, 'If that tab shows “can’t be reached”, N.I.N.A. isn’t running, the plugin is switched off, or the address is wrong (it listens on port 1891).'));
  } catch (e) {
    out.classList.add('warn');
    out.textContent = e.message;
  }
}

async function sendToTs() {
  const rig = rigById(sendRigId);
  const sel = sendTargets();
  const out = $('#ts-send-status');
  if (!rig || !sel.length || showTsMissingFilters(rig, sel)) return;
  if (!inApp) { openAddPage(); return false; }
  out.classList.remove('warn');
  out.dataset.kind = 'send';
  const into = $('#ts-into').value ? Number($('#ts-into').value) : null;
  const done = [];
  const btn = $('#ts-send');
  btn.disabled = true;
  try {
    const { map, unresolved } = tsFilterNeeds(rig);
    if (unresolved.length) throw new Error(`Choose a N.I.N.A. filter for ${unresolved.map(filterLabel).join(', ')}.`);
    rig.ninaFilters = { ...(rig.ninaFilters || {}), ...map };
    save();
    for (const [i, { label, request: req }] of bridgeItems(rig, sel, into).entries()) {
      const t = sel[i];
      out.textContent = `Sending ${label}…`;
      req.profileId = bridgeState.status?.profileId;
      req.exposures = req.exposures.map((e) => ({ ...e, filter: e.filter ? (map[e.filter] || e.filter) : e.filter }));
      const { result } = await bridgeCall(rig, '/mpb/v1/add', req);
      done.push(`${result.targetNames.length > 1 ? `${result.targetNames.length} panels of ${t.name}` : t.name} → ${result.newProject ? 'new project' : 'project'} “${result.projectName}”`
        + (result.newTemplates.length ? ` (new exposure template${result.newTemplates.length > 1 ? 's' : ''} ${result.newTemplates.join(', ')})` : ''));
    }
    out.textContent = `Added to Target Scheduler: ${done.join('; ')}. It plans them from its next run.`;
    clearLater(sel.map((t) => t.id));
    return true;
  } catch (e) {
    out.classList.add('warn');
    // Network trouble gets the connection advice; anything the bridge said is shown as it is.
    const network = e.message === 'no-address' || e.message === 'https' || /^No answer|^Couldn’t reach/.test(e.message);
    out.textContent = (done.length ? `Added: ${done.join('; ')}. Then: ` : '') + (network ? bridgeErrorText(e, rig) : e.message);
    return false;
  } finally {
    btn.disabled = false;
    checkBridge(rig);
  }
}

// ---- Waiting to send -------------------------------------------------------
// Plan during the day, send at dusk: "Send later" keeps targets under Waiting
// to send (a sendLater time on each target) until the rig is online. Send now
// sends the targets as they are then. A list is kept only where there's a real
// send: N.I.N.A. rigs (the Mac app, or the plugin's Add page from a browser),
// and ASIAIR rigs on a Mac (the app, or the Plan Sender through its link from a
// browser). A confirmed send clears them; handing plans to the Plan Sender counts.
const canSendLater = (rig) => !!rig && (isNina(rig) || isSa(rig) || inApp || onMac || appDirect);
const addPageSends = new Map(); // Add page link id → {origin, ids}
const addPageRigs = new Map(); // Add page link id → {origin, rigId}, for the camera angle it can send back
const controllerSends = new Map(); // Star Tracker Controller page link id → {origin, ids}
let asiairHandoff = null; // targets last handed to the Mac app's Send panel

function waitingGroups() {
  const groups = [];
  for (const rig of state.rigs) {
    if (!canSendLater(rig)) continue;
    const targets = state.targets.filter((t) => t.rigId === rig.id && t.sendLater);
    if (targets.length) groups.push({ rig, targets });
  }
  return groups;
}

function clearLater(ids) {
  let n = 0;
  for (const t of state.targets) if (ids.includes(t.id) && t.sendLater) { delete t.sendLater; n++; }
  if (n) changed();
}

function keepForLater() {
  const rig = rigById(sendRigId);
  const sel = sendTargets();
  if (!rig || !sel.length) return;
  const now = Date.now();
  for (const t of sel) t.sendLater = now;
  $('#later-status').textContent = ' ';
  changed();
  $('#later-status').textContent = `${sel.length === 1 ? sel[0].name : `${sel.length} targets`} ${sel.length === 1 ? 'is' : 'are'} waiting to send. When ${rig.name} is online, press Send now under Waiting to send (it’s also shown when you open the planner).`;
}

function laterRows() {
  return waitingGroups().map(({ rig, targets }) => {
    const send = el('button', { type: 'button', class: 'small' }, 'Send now');
    send.addEventListener('click', () => sendNow(rig.id));
    const drop = el('button', { type: 'button', class: 'ghost small', title: `Take these off Waiting to send (the targets stay)`, 'aria-label': `Stop waiting to send to ${rig.name}` }, 'Remove');
    drop.addEventListener('click', () => clearLater(targets.map((t) => t.id)));
    const how = isNina(rig)
      ? (inApp ? 'Sends straight to Target Scheduler.' : 'Opens a new tab to confirm, then adds them.')
      : isSa(rig) ? (inApp ? 'Sends straight to the controller.' : 'Opens the controller’s page in a new tab; press Save plan there.')
      : appDirect ? 'Opens Send; press Send to ASIAIR there.'
      : (inApp ? 'Opens the Send panel; press Send to ASIAIR there with the ASIAIR app connected.' : 'Opens the Astro Plan Sender; press Send there.');
    return el('div', { class: 'later-rig' },
      el('div', { class: 'who' }, el('strong', {}, rig.name), el('span', {}, targets.map((t) => t.name).join(', '))),
      send, drop, el('p', { class: 'note' }, how));
  });
}

function renderWaiting() {
  const rows = laterRows();
  $('#later-card').hidden = !rows.length;
  $('#later-list').replaceChildren(...rows);
  const dlg = $('#later-dialog');
  if (dlg.open) {
    if (rows.length) $('#later-dialog-list').replaceChildren(...laterRows());
    else dlg.close();
  }
}

/** Opens the Send window for the rig with its waiting targets ticked, and sends. */
async function sendNow(rigId) {
  const rig = rigById(rigId);
  const ids = state.targets.filter((t) => t.rigId === rigId && t.sendLater).map((t) => t.id);
  if (!rig || !ids.length) return;
  if ($('#later-dialog').open) $('#later-dialog').close();
  sendRigId = rigId;
  sendChecked.clear();
  for (const id of ids) sendChecked.add(id);
  clearSendStatus();
  // Marked as checked, so opening the window doesn't start a second check.
  bridgeState = { rigId: rig.id, ok: false, status: null };
  renderSend();
  const dlg = $('#send-dialog');
  if (!dlg.open) dlg.showModal();
  if (isNina(rig)) {
    if (!inApp) { openAddPage(); return; } // straight away, while the click still counts
    await checkBridge(rig); // says why, if the rig isn't online yet
    if (bridgeState.ok) await sendToTs();
  } else if (isSa(rig)) {
    $('#sa-send').click(); // while the click still counts, for the new tab
  } else {
    $('#send-go').click();
  }
}

function showWaitingOnOpen() {
  if (!waitingGroups().length) return;
  try { if (sessionStorage.getItem('mpb-later-shown')) return; sessionStorage.setItem('mpb-later-shown', '1'); } catch { /* fine */ }
  $('#later-dialog-list').replaceChildren(...laterRows());
  $('#later-dialog').showModal();
}

function setupLater() {
  $('#send-later').addEventListener('click', keepForLater);
  $('#later-close').addEventListener('click', () => $('#later-dialog').close());
  // The Add page says when it has added a link's targets (only links opened here).
  window.addEventListener('message', (e) => {
    const d = e.data;
    if (!d || d.app !== 'mosaic-planner-bridge' || d.added !== true || typeof d.id !== 'string') return;
    const sent = addPageSends.get(d.id);
    if (!sent || e.origin !== sent.origin) return;
    addPageSends.delete(d.id);
    clearLater(sent.ids);
  });
  // The Add page can send back the camera's angle from N.I.N.A. (rotator or a plate solve).
  window.addEventListener('message', (e) => {
    const d = e.data;
    if (!d || d.app !== 'mosaic-planner-bridge' || typeof d.id !== 'string' || !Number.isFinite(d.cameraAngle)) return;
    const link = addPageRigs.get(d.id);
    const rig = link && e.origin === link.origin && rigById(link.rigId);
    if (!rig) return;
    rig.angle = Math.round(paToAsiair(d.cameraAngle) * 10) / 10;
    changed();
    if ($('#send-dialog').open) renderSend();
    // Targets sent with an angle of their own don't follow the rig: say which.
    const own = (link.ids || []).map((id) => state.targets.find((t) => t.id === id)).filter((t) => t && !t.useRigAngle);
    const ownText = own.length
      ? ` ${own.map((t) => t.name).join(', ')} ${own.length === 1 ? 'has its own angle' : 'have their own angles'}, so ${own.length === 1 ? 'it stays' : 'they stay'} as planned: tick Use the rig’s angle on ${own.length === 1 ? 'it' : 'them'} to shoot at the camera’s angle, or turn the camera.`
      : '';
    tell('Camera angle updated', `${rig.name}’s camera angle is now ${fmtAngle(shownAngle(rig, rig.angle))}, from N.I.N.A. Targets that follow the rig’s angle have turned with it: send them again so Target Scheduler gets the new angle.${ownText}`);
  });
  // The plugin's Import page sends the Target Scheduler projects that were ticked.
  window.addEventListener('message', (e) => {
    const d = e.data;
    if (!d || d.app !== 'mosaic-planner-bridge' || typeof d.id !== 'string' || !d.import || !Array.isArray(d.import.projects)) return;
    const link = importLinks.get(d.id);
    const rig = link && e.origin === link.origin && rigById(link.rigId);
    if (!rig) return;
    importLinks.delete(d.id);
    importProjects(rig, d.import, 'nina');
  });
  // The Star Tracker Controller's page says when it has saved a link's plan.
  window.addEventListener('message', (e) => {
    const d = e.data;
    if (!d || d.app !== 'star-tracker-controller' || d.saved !== true || typeof d.id !== 'string') return;
    const sent = controllerSends.get(d.id);
    if (!sent || e.origin !== sent.origin) return;
    controllerSends.delete(d.id);
    clearLater(sent.ids);
  });
  // The Mac app calls this when its Send panel has sent plans to the ASIAIR.
  window.plannerSent = (names) => {
    if (!asiairHandoff || !Array.isArray(names)) return;
    const ids = asiairHandoff.ids.filter((id) => names.includes(state.targets.find((t) => t.id === id)?.name));
    asiairHandoff = null;
    clearLater(ids);
  };
}

// ---- Import targets ---------------------------------------------------------
// From N.I.N.A. (the plugin's Import page lists Target Scheduler's projects and
// sends back the ticked ones), from the ASIAIR (Astro Plan Sender reads its plans
// and opens the planner again with them; ticked here) or from pictures (one per
// panel, plate solved in Your images). Mosaics are rebuilt as one target where the panels make a
// regular grid (fitGrid); nothing already in the planner is changed.

const importLinks = new Map(); // Import page link id → {origin, rigId}
const sameName = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
const quarterTurn = (a, b) => Math.abs((((a - b) % 360) + 540) % 360 - 180);

function uniqueName(name) {
  const base = String(name || 'Target').trim() || 'Target';
  if (!state.targets.some((t) => sameName(t.name, base))) return base;
  let n = 2;
  while (state.targets.some((t) => sameName(t.name, `${base} (${n})`))) n++;
  return `${base} (${n})`;
}

/** The planner's filter for a filter wheel's name (Ha for "H-alpha", OIII for "O3"…), or '' when none matches. */
function plannerFilter(name) {
  const k = filterKey(name);
  if (!k) return '';
  return Object.entries(ALIASES).find(([f, names]) => f.toLowerCase() === k || names.includes(k))?.[0] ?? '';
}

/** A new planner target from an import. pa: the frame's top, east of north. */
function importedTarget(rig, { name, ra, dec, pa = null, cols = 1, rows = 1, overlap = null, seqs = null, captured = null }) {
  const angle = Number.isFinite(pa) ? Math.round(paToAsiair(pa) * 10) / 10 : rigAngle(rig);
  const t = {
    id: uid(), name: uniqueName(name), rigId: rig.id, ra: ((ra % 360) + 360) % 360, dec,
    pa: angle, useRigAngle: quarterTurn(angle, rigAngle(rig)) < 0.5,
    cols, rows, overlap: Number.isFinite(overlap) ? overlap : isSa(rig) ? SA_OVERLAP : DEFAULT_OVERLAP,
    order: defaultOrder(rig), seqs: seqs?.length ? seqs : (selected()?.seqs?.map((q) => ({ ...q })) ?? [newSeq()]),
  };
  if (captured) t.captured = captured;
  state.targets.push(t);
  return t;
}

function openImport() {
  const sel = $('#import-rig');
  sel.replaceChildren(...state.rigs.map((r) => el('option', { value: r.id }, r.name)));
  sel.value = activeRig()?.id || state.rigs[0]?.id || '';
  $('#import-status').textContent = '';
  renderImport();
  $('#import-dialog').showModal();
}

function renderImport() {
  const rig = rigById($('#import-rig').value);
  const box = $('#import-nina-body');
  $('#import-pictures').disabled = !rig;
  renderAsiairImport(rig);
  if (!rig) { box.replaceChildren(el('p', { class: 'hint' }, 'Add a rig first.')); return; }
  if (!isNina(rig)) {
    box.replaceChildren(el('p', { class: 'hint' }, `${rig.name} isn’t a N.I.N.A. rig. Pick one above whose controller is N.I.N.A. with Target Scheduler.`));
    return;
  }
  const base = bridgeUrl(rig.address);
  if (!base) {
    box.replaceChildren(el('p', { class: 'hint warn' }, `Set the N.I.N.A. PC’s address in ${rig.name}’s settings first.`));
    return;
  }
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  importLinks.set(id, { origin: base, rigId: rig.id });
  const have = base64url(JSON.stringify(state.targets.map((t) => t.name)));
  const link = `${base}/import#id=${id}&rig=${encodeURIComponent(rig.name)}&have=${have}`;
  box.replaceChildren(
    el('a', { class: 'button send-open', href: link, target: '_blank', rel: 'opener' }, 'Open N.I.N.A.’s Import page ↗'),
    el('p', { class: 'hint' }, `N.I.N.A. must be running at ${base.replace(/^https?:\/\//, '')} with the Mosaic Planner Bridge plugin (0.2.11 or later) switched on. Tick the projects there; they arrive here.`));
}

/** Imported exposure plans → the planner's exposure lines; for N.I.N.A. remembers the filter names for sending back. */
function importedSeqs(rig, plans, src = 'nina') {
  const seqs = [];
  for (const e of plans.filter((q) => q.enabled !== false && q.exposure > 0)) {
    const filter = plannerFilter(e.filter);
    if (src === 'nina' && filter && e.filter) rig.ninaFilters = { ...(rig.ninaFilters || {}), [filter]: rig.ninaFilters?.[filter] || e.filter };
    seqs.push({ type: 'Light', exp: Math.round(e.exposure * 1000) / 1000, gain: Number.isFinite(e.gain) ? e.gain : '', repeat: Math.max(1, e.desired || 1), bin: e.bin || 1, filter });
  }
  return seqs;
}

/** Frames Target Scheduler has accepted for a target, counted up to what each line wants. */
const acceptedFrames = (plans) => plans.filter((q) => q.enabled !== false).reduce((n, q) => n + Math.min(q.accepted || 0, q.desired || q.accepted || 0), 0);

/** Imported frame counts, kept with the target by where each panel is: {at, src, points: [[ra, dec, frames]]}. */
function capturedFrom(targets, at, src = 'nina') {
  const points = targets.map((t) => [Math.round(t.ra * 1e5) / 1e5, Math.round(t.dec * 1e5) / 1e5, acceptedFrames(t.plans || [])]);
  return points.some((q) => q[2] > 0) ? { at, src, points } : null;
}

const IMPORT_FROM = { nina: 'N.I.N.A.', asiair: 'the ASIAIR' };

/** Projects from N.I.N.A. (Target Scheduler) or the ASIAIR (its plans) → planner targets. */
function importProjects(rig, data, src) {
  const fov = rigFov(rig);
  const at = Math.round(Date.now() / 1000);
  const added = [];
  const skipped = [];
  const unmatched = new Set();
  for (const p of data.projects) {
    const targets = (Array.isArray(p.targets) ? p.targets : []).filter((t) => Number.isFinite(t.ra) && Number.isFinite(t.dec));
    if (!targets.length) continue;
    for (const t of targets) for (const e of t.plans || []) if (e.filter && !plannerFilter(e.filter)) unmatched.add(e.filter);
    const frames = targets.map((t) => ({ ra: t.ra, dec: t.dec, pa: Number.isFinite(t.rotation) ? t.rotation : null }));
    const grid = targets.length > 1 && p.isMosaic
      ? fitGrid(frames, fov) || fitGrid(frames.map(({ pa, ...f }) => f), fov)
      : null;
    if (grid) {
      if (state.targets.some((x) => sameName(x.name, p.name))) { skipped.push(p.name); continue; }
      added.push(importedTarget(rig, {
        name: p.name, ra: grid.centre.ra, dec: grid.centre.dec, pa: grid.pa, cols: grid.cols, rows: grid.rows, overlap: grid.overlap,
        seqs: importedSeqs(rig, targets[0].plans || [], src), captured: capturedFrom(targets, at, src),
      }));
      continue;
    }
    // A single target, or panels that don't make a regular grid: one planner target each.
    for (const t of targets) {
      const name = targets.length === 1 ? p.name : t.name;
      if (state.targets.some((x) => sameName(x.name, name))) { skipped.push(name); continue; }
      added.push(importedTarget(rig, {
        name, ra: t.ra, dec: t.dec, pa: Number.isFinite(t.rotation) ? t.rotation : null,
        seqs: importedSeqs(rig, t.plans || [], src), captured: capturedFrom([t], at, src),
      }));
    }
  }
  if ($('#import-dialog').open) $('#import-dialog').close();
  if (added.length) {
    state.selectedId = added[0].id;
    editorOpen = true;
    changed();
    frameTarget(added[0]);
  }
  const mosaics = added.filter((t) => t.cols * t.rows > 1).length;
  tell(added.length ? `Imported ${added.length} target${added.length > 1 ? 's' : ''} from ${IMPORT_FROM[src]}` : 'Nothing imported',
    [added.length ? `${added.map((t) => t.name).join(', ')}${mosaics ? ` (${mosaics} as mosaic${mosaics > 1 ? 's' : ''})` : ''}, for ${rig.name}.${added.some((t) => t.captured) ? ` Frames ${src === 'asiair' ? 'the ASIAIR' : 'Target Scheduler'} has already taken show as progress.` : ''}` : 'No new targets came back.',
      skipped.length ? `Already in the planner, so left as they are: ${skipped.join(', ')}.` : '',
      unmatched.size ? `Filters the planner has no name for (left blank on those lines): ${[...unmatched].join(', ')}.` : ''].filter(Boolean).join(' '));
}

// From the ASIAIR: the link opens Astro Plan Sender, which reads the plans (after
// its Read plans button) and opens this page again with them after #asiair=. That
// new tab hands them to the tab that asked (BroadcastChannel); with that tab gone,
// it shows them itself. The ticking happens here.
const asiairReads = new Map();   // read link id → rig id
let asiairData = null;           // {rigId, at, projects, ticked: Set of project indexes}
const ASIAIR_CHANNEL = 'atp-asiair-import';
let asiairChannel = null;
const isAsiair = (rig) => !!rig && !isNina(rig) && !isSa(rig);

/** "S 7/20 × 300 s" for each exposure line, counted over all the plan's targets. */
function linesSummary(p) {
  const lines = new Map();
  for (const t of p.targets) for (const e of t.plans || []) {
    if (e.enabled === false) continue;
    const key = `${e.filter}|${e.exposure}`;
    const l = lines.get(key) || { filter: e.filter, exposure: e.exposure, desired: 0, accepted: 0 };
    l.desired += e.desired || 0;
    l.accepted += Math.min(e.accepted || 0, e.desired || e.accepted || 0);
    lines.set(key, l);
  }
  return [...lines.values()].map((l) => `${l.filter ? `${l.filter} ` : ''}${l.accepted}/${l.desired} × ${Math.round(l.exposure * 10) / 10} s`).join(', ');
}

function renderAsiairImport(rig) {
  const box = $('#import-asiair-body');
  if (!rig) { box.replaceChildren(); return; }
  if (!isAsiair(rig)) {
    box.replaceChildren(el('p', { class: 'hint' }, `${rig.name} isn’t an ASIAIR rig. Pick one above whose controller is the ASIAIR app.`));
    return;
  }
  const parts = [];
  $('#asiair-reader').textContent = appDirect ? 'this app' : 'Astro Plan Sender';
  if (appDirect) {
    const out = el('p', { class: 'hint', role: 'status' });
    parts.push(
      el('button', { type: 'button', class: 'primary', onclick: () => directRead(rig, out) }, `Read the plans on ${rig.name}’s ASIAIR`),
      el('p', { class: 'hint' }, 'Reads them straight from the ASIAIR with your key (set up in Send). Nothing on the ASIAIR changes.'),
      out);
  } else if (!onMac && !onWin) {
    parts.push(el('p', { class: 'hint' }, 'Reading an ASIAIR’s plans needs Astro Plan Sender, on a Mac or a Windows PC. Open the planner there.'));
  } else {
    const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    asiairReads.set(id, rig.id);
    const req = { v: 1, id, rig: { id: rig.id, name: rig.name, host: rig.address || null }, back: location.origin + location.pathname };
    const link = `asiairplan://read#r=${base64url(JSON.stringify(req))}`;
    parts.push(
      el('a', { class: 'button send-open', href: link, onclick: () => { $('#import-status').textContent = 'Opening Astro Plan Sender. Press Read plans there; the plans come back to this page.'; } }, 'Read plans with Astro Plan Sender'),
      el('p', { class: 'hint' }, 'Needs Astro Plan Sender 1.1 or later with direct send set up (the ASIAIR’s address and your key). Nothing opens? ',
        el('a', { href: onWin ? SENDER_WIN_URL : SENDER_MAC_URL, target: '_blank', rel: 'noopener' }, 'Get Astro Plan Sender'), '.'));
  }
  if (asiairData && asiairData.rigId === rig.id) parts.push(asiairList(rig));
  box.replaceChildren(...parts);
}

function asiairList(rig) {
  const d = asiairData;
  const when = new Date(d.at * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (!d.projects.length) return el('p', { class: 'hint warn' }, `Read at ${when}: the ASIAIR has no plans with targets.`);
  const rows = d.projects.map((p, i) => {
    const here = state.targets.some((t) => sameName(t.name, p.name));
    const box = el('input', { type: 'checkbox' });
    box.checked = d.ticked.has(i);
    box.addEventListener('change', () => { if (box.checked) d.ticked.add(i); else d.ticked.delete(i); go.disabled = !d.ticked.size; });
    const what = p.targets.length > 1 ? `${p.targets.length} targets` : '1 target';
    const tags = [here ? 'already in the planner' : '', p.selected ? 'selected on the ASIAIR' : ''].filter(Boolean);
    return el('label', { class: 'import-plan' }, box,
      el('span', {},
        el('span', { class: 'import-plan-name' }, p.name),
        tags.length ? el('span', { class: 'import-tag' }, tags.join(' · ')) : '',
        el('span', { class: 'hint' }, [p.plan && p.plan !== p.name ? `Plan “${p.plan}”` : '', what, linesSummary(p) || 'no light frames'].filter(Boolean).join(' · '))));
  });
  const go = el('button', { type: 'button', class: 'primary' }, 'Import ticked');
  go.disabled = !d.ticked.size;
  go.addEventListener('click', () => {
    const picked = d.projects.filter((_, i) => d.ticked.has(i));
    asiairData = null;
    importProjects(rig, { projects: picked }, 'asiair');
  });
  const all = (on) => () => { d.ticked = new Set(on ? d.projects.map((_, i) => i) : []); renderImport(); };
  return el('div', { class: 'import-list' },
    el('p', { class: 'hint' }, `Read at ${when}: ${d.projects.length} plan${d.projects.length > 1 ? 's' : ''}. Plans already in the planner are left unticked and never overwritten. `,
      el('button', { type: 'button', class: 'link', onclick: all(true) }, 'Tick all'), ' · ',
      el('button', { type: 'button', class: 'link', onclick: all(false) }, 'Untick all')),
    ...rows, go);
}

/** Shows plans read from an ASIAIR in the Import window, for their rig. */
function showAsiairPlans(payload) {
  const rig = rigById(payload.rig?.id) || state.rigs.find((r) => sameName(r.name, payload.rig?.name || '')) || (isAsiair(activeRig()) ? activeRig() : state.rigs.find(isAsiair));
  if (!rig) { tell('No ASIAIR rig', 'Plans came back from an ASIAIR, but the planner has no ASIAIR rig to put them on. Add the rig, then read the plans again.'); return; }
  const projects = (Array.isArray(payload.projects) ? payload.projects : []).filter((p) => p && typeof p.name === 'string' && Array.isArray(p.targets));
  asiairData = {
    rigId: rig.id, at: Number(payload.at) || Math.round(Date.now() / 1000), projects,
    ticked: new Set(projects.map((p, i) => (state.targets.some((t) => sameName(t.name, p.name)) ? -1 : i)).filter((i) => i >= 0)),
  };
  if (!$('#import-dialog').open) openImport();
  $('#import-rig').value = rig.id;
  $('#import-status').textContent = '';
  renderImport();
  $('#import-asiair-body').scrollIntoView({ block: 'nearest' });
}

async function inflateLink(code) {
  const b64 = code.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '==='.slice((b64.length + 3) % 4));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return JSON.parse(await new Response(stream).text());
}

/** This page opened by Astro Plan Sender with an ASIAIR's plans: hand them to the tab that asked, else show them here. */
async function asiairFromAddress() {
  const m = location.hash.match(/[#&]asiair=([A-Za-z0-9_-]+)/);
  if (!m) return;
  history.replaceState(null, '', location.pathname + location.search);
  let payload;
  try {
    payload = await inflateLink(m[1]);
    if (payload?.app !== 'astro-plan-sender') throw new Error('not from the Sender');
  } catch {
    tell('Couldn’t read the plans', 'The link from Astro Plan Sender looks damaged. Press Read plans in Import targets again.');
    return;
  }
  const taken = await new Promise((done) => {
    if (!asiairChannel) { done(false); return; }
    const timer = setTimeout(() => { asiairChannel.removeEventListener('message', on); done(false); }, 1500);
    function on(e) {
      if (e.data?.type !== 'taken' || e.data.id !== payload.id) return;
      clearTimeout(timer);
      asiairChannel.removeEventListener('message', on);
      done(true);
    }
    asiairChannel.addEventListener('message', on);
    asiairChannel.postMessage({ type: 'plans', id: payload.id, payload });
  });
  if (taken) {
    tell('The plans are in your other planner tab', 'Astro Plan Sender opened this tab with the plans, and they’ve gone to the planner tab you asked from: tick the ones to import there. You can close this tab.');
    try { window.close(); } catch { /* a tab the page didn't open stays open */ }
    // Browsers usually keep this tab open. It still holds the planner as it was before the
    // other tab imported, so a change here would save over the import: reload when it's
    // looked at again, to pick up what the other tab saved.
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') location.reload(); });
    return;
  }
  showAsiairPlans(payload);
}

async function importPictures(files) {
  const rig = rigById($('#import-rig').value);
  if (!rig || !files.length) return;
  $('#import-dialog').close();
  const { placed, failed } = await placePictures(files);
  const notes = failed.length ? ` Not used: ${failed.join('; ')}.` : '';
  if (!placed.length) { tell('Nothing to rebuild', `None of the pictures could be placed on the sky.${notes}`); return; }
  const avg = (k) => placed.reduce((n, f) => n + f[k], 0) / placed.length;
  let fov = { width: avg('width'), height: avg('height') };
  let frames = placed;
  const rf = rigFov(rig);
  // Pictures whose long side is the rig's short side: turn them a quarter turn to match the rig's frame.
  if (Math.abs(fov.width - rf.height) + Math.abs(fov.height - rf.width) < Math.abs(fov.width - rf.width) + Math.abs(fov.height - rf.height)) {
    frames = placed.map((f) => ({ ...f, pa: (f.pa + 90) % 360 }));
    fov = { width: fov.height, height: fov.width };
  }
  const name = namesFromPicture(placed[0].fileName)[0] || placed[0].name || 'Rebuilt mosaic';
  const grid = placed.length > 1 ? fitGrid(frames, fov) || fitGrid(frames.map(({ pa, ...f }) => f), fov) : fitGrid(frames, fov);
  const sizeNote = Math.abs(fov.width / rf.width - 1) > 0.1 || Math.abs(fov.height / rf.height - 1) > 0.1
    ? ` The pictures are ${fov.width.toFixed(2)}° × ${fov.height.toFixed(2)}°, but ${rig.name}’s frame is ${rf.width.toFixed(2)}° × ${rf.height.toFixed(2)}°: if another rig took them, pick it under For rig and import again.` : '';
  if (!grid) {
    const yes = await askUser({ title: 'Not a regular grid', text: `The ${placed.length} pictures don’t make an evenly spaced grid of panels, so they can’t be rebuilt as one mosaic.${notes} Add each picture as a target of its own instead?`, ok: 'Add separately' });
    if (!yes) return;
    const added = frames.map((f) => importedTarget(rig, { name: f.name, ra: f.ra, dec: f.dec, pa: f.pa }));
    state.selectedId = added[0].id;
    editorOpen = true;
    changed();
    frameTarget(added[0]);
    if (sizeNote) tell('Added', sizeNote.trim());
    return;
  }
  // The rig's own overlap that keeps the panels where the pictures are.
  const stepU = fov.width * (1 - (grid.overlap ?? DEFAULT_OVERLAP));
  const stepV = fov.height * (1 - (grid.overlap ?? DEFAULT_OVERLAP));
  const laps = [grid.cols > 1 ? 1 - stepU / rf.width : null, grid.rows > 1 ? 1 - stepV / rf.height : null].filter((o) => o != null);
  const overlap = laps.length ? Math.min(0.9, Math.max(0, Math.round((laps.reduce((a, b) => a + b, 0) / laps.length) * 100) / 100)) : null;
  const t = importedTarget(rig, { name, ra: grid.centre.ra, dec: grid.centre.dec, pa: grid.pa, cols: grid.cols, rows: grid.rows, overlap });
  state.selectedId = t.id;
  editorOpen = true;
  changed();
  frameTarget(t);
  tell(`Rebuilt ${t.name}`, `${grid.cols * grid.rows > 1 ? `A ${grid.cols} × ${grid.rows} mosaic` : 'A single frame'} at ${fmtAngle(shownAngle(rig, t.pa))}${grid.cols * grid.rows > 1 ? `, ${Math.round(t.overlap * 100)}% overlap` : ''}, from ${placed.length} picture${placed.length > 1 ? 's' : ''}. Add columns or rows to extend it.${sizeNote}${notes}`);
}

function setupImport() {
  try {
    asiairChannel = new BroadcastChannel(ASIAIR_CHANNEL);
    asiairChannel.addEventListener('message', (e) => {
      const d = e.data;
      if (d?.type !== 'plans' || typeof d.id !== 'string' || !asiairReads.has(d.id) || !d.payload) return;
      asiairChannel.postMessage({ type: 'taken', id: d.id });
      asiairReads.delete(d.id);
      window.focus();
      showAsiairPlans(d.payload);
    });
  } catch { /* no BroadcastChannel: the new tab shows the plans itself */ }
  $('#open-import').addEventListener('click', openImport);
  $('#import-close').addEventListener('click', () => $('#import-dialog').close());
  $('#import-rig').addEventListener('change', renderImport);
  $('#import-pictures').addEventListener('click', () => $('#import-files').click());
  $('#import-files').addEventListener('change', (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    importPictures(files);
  });
}

$('#key-close').addEventListener('click', () => $('#key-dialog').close());
function clearSendStatus() {
  for (const n of document.querySelectorAll('#send-dialog [role="status"]')) n.textContent = '';
}

/** Opens the Send window: for one target, or (no id) all targets of the rig in use. */
function openSend(id) {
  if (!listTargets().length) return;
  const t = id && state.targets.find((x) => x.id === id);
  if (t && !inUse(state, t)) state.listId = listIdOf(state, t);
  const rigs = rigsWithTargets();
  sendRigId = t ? t.rigId : (rigs.find((r) => r.id === activeRig()?.id) ?? rigs[0]).id;
  sendChecked.clear();
  for (const x of listTargets()) if (t ? x.id === t.id : x.rigId === sendRigId) sendChecked.add(x.id);
  clearSendStatus();
  bridgeState = { rigId: null, ok: false, status: null };
  const dlg = $('#send-dialog');
  direct.opened += 1;
  if (!direct.relay) direct.loaded = '';   // look for the monitor again
  direct.note = '';
  if (!dlg.open) dlg.showModal();
  renderSend();
}

// ---- hand-over to a phone or tablet ------------------------------------
// The Send window's QR code opens hand.html on the phone or tablet with the
// ASIAIR app, with the plans in the link (handoff.js): a button to copy each
// plan's panels, and the exposure lines to add there.
let handFile = null;   // the send-file builder, from setupCsv
let qrLib = null;
const loadQr = () => (qrLib ??= import('https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/+esm')
  .then((m) => m.default ?? m).catch((e) => { qrLib = null; throw e; }));
const HAND_QR_MAX = 1800;  // link length that still scans easily from a screen
let handSeq = 0;

function qrSvg(qr) {
  const n = qr.getModuleCount();
  const q = 4;  // quiet zone, in modules
  let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + q} ${r + q}h1v1h-1z`;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${n + 2 * q} ${n + 2 * q}`);
  svg.setAttribute('shape-rendering', 'crispEdges');
  svg.innerHTML = `<rect width="100%" height="100%" fill="#fff"/><path d="${d}" fill="#000"/>`;
  return svg;
}

async function updateHand(sel) {
  const box = $('#hand-box');
  const seq = ++handSeq;
  if (!handFile || !sel.length || inApp || !/^https?:$/.test(location.protocol)) { box.hidden = true; return; }
  const code = await encodeHand(handFile(sel));
  if (seq !== handSeq) return;
  const link = new URL(`hand.html#p=${code}`, location.href).href;
  $('#hand-link').href = link;
  box.hidden = false;
  // A tablet or phone is already where the ASIAIR app is: just the link, no QR code.
  const touch = navigator.maxTouchPoints > 1;
  box.classList.toggle('touch', touch);
  $('#hand-uc').hidden = !onMac;
  if (touch) return;
  const qrBox = $('#hand-qr');
  const note = $('#hand-qr-note');
  note.textContent = '';
  if (link.length > HAND_QR_MAX) {
    qrBox.hidden = true;
    note.textContent = ' (Too many panels for one QR code: tick fewer targets, or open the copy page and share its link.)';
    return;
  }
  try {
    const qrcode = await loadQr();
    if (seq !== handSeq) return;
    const qr = qrcode(0, 'L');
    qr.addData(link, 'Byte');
    qr.make();
    qrBox.replaceChildren(qrSvg(qr));
    qrBox.hidden = false;
  } catch {
    qrBox.hidden = true;
    note.textContent = ' (The QR code couldn’t be made just now; it needs the internet the first time.)';
  }
}

function setupSend() {
  $('#open-send').addEventListener('click', () => openSend(null));
  $('#editor-send').addEventListener('click', () => openSend(selected()?.id));
  $('#send-close').addEventListener('click', () => $('#send-dialog').close());
  $('#ts-send').addEventListener('click', sendToTs);
  $('#ts-check').addEventListener('click', () => { const r = rigById(sendRigId); if (r) checkBridge(r); });
  $('#send-rig-pick').addEventListener('change', (e) => {
    sendRigId = e.target.value;
    sendChecked.clear();
    for (const t of listTargets()) if (t.rigId === sendRigId) sendChecked.add(t.id);
    clearSendStatus();
    renderSend();
  });
  $('#send-all').addEventListener('change', (e) => {
    sendChecked.clear();
    if (e.target.checked) for (const t of listTargets()) if (t.rigId === sendRigId) sendChecked.add(t.id);
    renderSend();
  });
}

// ---- text for the ASIAIR app ---------------------------------------------
function textForTargets(targets) {
  return asiairPlanText(targets.filter((t) => rigById(t.rigId)).map((t) => ({
    name: t.name, centre: t, pa: targetPa(t), cols: t.cols, rows: t.rows, overlap: t.overlap, order: t.order, fov: rigFov(rigById(t.rigId)),
  })));
}

function tsFileFor(targets) {
  return targetSchedulerCsv(targets.filter((t) => rigById(t.rigId)).map((t) => ({
    name: t.name, centre: t, pa: targetPa(t), cols: t.cols, rows: t.rows, overlap: t.overlap, order: t.order, fov: rigFov(rigById(t.rigId)),
  })));
}

function setupTargetScheduler() {
  const status = $('#ts-status');
  const save = (targets) => {
    const rig = rigById(targets[0].rigId);
    const text = tsFileFor(targets);
    const rows = text.trimEnd().split('\n').length - 1;
    const base = targets.length > 1 ? `${safeName(rig?.name || 'rig')}_targets` : safeName(targets[0].name);
    download(`${base}_target_scheduler.csv`, text, 'text/csv');
    status.textContent = `Saved ${rows} target${rows > 1 ? 's' : ''}${targets.length > 1 ? ` from ${targets.length} plans` : ''}. Import it with Target Scheduler’s bulk import.`;
  };
  $('#ts-file').addEventListener('click', () => {
    const sel = sendTargets();
    if (sel.length) save(sel);
  });
}

function setupCsv() {
  const status = $('#copy-status');
  const copy = async (targets) => {
    const text = textForTargets(targets);
    const box = $('#csv-text');
    box.value = text;
    let ok = false;
    try {
      if (inApp) ok = !!(await ask({ op: 'copy', text }));
      else {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {
      // Older or locked-down browsers: copy from the text box instead.
      $('#csv-box').open = true;
      box.focus();
      box.select();
      try { ok = document.execCommand('copy'); } catch { ok = false; }
    }
    const n = text.split('\n').length - 1;
    const what = targets.length > 1 ? ` from ${targets.length} targets` : '';
    status.textContent = ok
      ? `Copied ${n} target${n > 1 ? 's' : ''}${what}. Paste with Import in the ASIAIR app’s plan.`
      : 'The browser blocked copying. Select the text below and copy it, or use Download.';
  };
  $('#copy-go').addEventListener('click', () => {
    const sel = sendTargets();
    if (sel.length) copy(sel);
  });
  // Send files for the Astro Plan Sender: one ASIAIR plan per target.
  const buildSendFile = (targets) => {
    const rig = rigById(targets[0].rigId);
    return senderFile(targets.filter((t) => rigById(t.rigId)).map((t) => ({
      name: t.name,
      target: { name: t.name, centre: t, pa: targetPa(t), cols: t.cols, rows: t.rows, overlap: t.overlap, order: t.order, fov: rigFov(rigById(t.rigId)) },
      // Filters only for mono rigs (a colour rig's lines may still hold old ones).
      exposures: rigMono(rigById(t.rigId)) ? t.seqs : t.seqs.map(({ filter, ...q }) => q),
      angle: targetAngle(t),
    })), { rig: rig ? { name: rig.name, host: rig.address || null, focalLength: rig.focalLength, fov: rigFov(rig), angle: rigAngle(rig) } : null });
  };
  handFile = buildSendFile;
  const sendFile = (targets, out = status) => {
    const rig = rigById(targets[0].rigId);
    const file = buildSendFile(targets);
    const empty = file.plans.filter((p) => !p.exposures.length).map((p) => p.name);
    const base = targets.length > 1 ? `${safeName(rig?.name || 'rig')}_plans` : safeName(targets[0].name);
    download(`${base}.asiairplan`, JSON.stringify(file, null, 2), 'application/json');
    out.textContent = `Saved ${file.plans.length} plan${file.plans.length > 1 ? 's' : ''}`
      + (isSa(rig) ? '. Load it on the controller’s page.' : ' for the Plan Sender.')
      + (empty.length ? ` No exposures yet for: ${empty.join(', ')}.` : '');
  };
  // In a browser on a Mac: open the Astro Plan Sender through its asiairplan:// link,
  // with the send file after the # (no file is saved; nothing goes over the network).
  const asiairStatus = $('#asiair-status');
  const openInSender = (targets) => {
    const file = buildSendFile(targets);
    const empty = file.plans.filter((p) => !p.exposures.length).map((p) => p.name);
    const link = `asiairplan://send#p=${base64url(JSON.stringify(file))}`;
    window.location.href = link;
    asiairStatus.replaceChildren(
      `Opening ${file.plans.length === 1 ? 'the plan' : `${file.plans.length} plans`} in the Astro Plan Sender. Press Send there.`
        + (empty.length ? ` No exposures yet for: ${empty.join(', ')}.` : '')
        + ' Nothing opened? Install the Plan Sender (link above), then ',
      el('a', { href: link, id: 'sender-again' }, 'open it again'), ', or use Save as a file.');
    clearLater(targets.map((t) => t.id));
  };
  // In the Mac app: open its Send panel with the plans, no file.
  const sendToAsiair = async (targets) => {
    const file = buildSendFile(targets);
    const empty = file.plans.filter((p) => !p.exposures.length).map((p) => p.name);
    const title = targets.length > 1 ? `${file.plans.length} plans for ${rigById(targets[0].rigId)?.name || 'the rig'}` : targets[0].name;
    try {
      const r = await ask({ op: 'asiair', file: JSON.stringify(file), title });
      status.textContent = r === 'ok'
        ? `Opened ${file.plans.length} plan${file.plans.length > 1 ? 's' : ''} in the Send panel. Check them there and press Send to ASIAIR.`
          + (empty.length ? ` No exposures yet for: ${empty.join(', ')}.` : '')
        : r === 'busy' ? 'The Send panel is still sending. Wait for it to finish, then try again.' : `The Send panel couldn't take the plans: ${r}`;
    } catch (e) {
      status.textContent = `Couldn't open the Send panel: ${e.message || e}`;
    }
  };
  // Straight to a Star Tracker Controller: POST the same send file to its /plan.
  const saStatus = $('#sa-status');
  const sendToRig = async (targets) => {
    const rig = rigById(targets[0].rigId);
    const url = rigPlanUrl(rig?.address);
    const file = buildSendFile(targets);
    saStatus.textContent = `Sending to ${url}…`;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 8000);
    try {
      let status;
      let reply = null;
      if (inApp) {
        // The app posts it (a page can't reach the local network itself).
        const r = await ask({ op: 'post', url, body: JSON.stringify(file) });
        if (!r?.ok) {
          saStatus.textContent = r?.timeout
            ? `No answer from ${url} in 8 seconds. Is the controller on and on the same WiFi? Check the address in the rig’s settings, or use Save send file.`
            : `Couldn’t reach ${url}: ${r?.error || 'no answer'}. Is the controller on and on the same WiFi? Check the address, or use Save send file.`;
          return;
        }
        status = r.status;
        try { reply = JSON.parse(r.text); } catch { /* not JSON */ }
      } else {
        const res = await fetch(url, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(file), signal: ctl.signal,
        });
        status = res.status;
        try { reply = await res.json(); } catch { /* not JSON */ }
      }
      if (status < 200 || status >= 300 || !reply || reply.ok === false) {
        saStatus.textContent = `The controller refused the plan: ${reply?.error || `HTTP ${status}`}.`;
        return;
      }
      const names = (reply.received || []).map((r) => (r.panels ? `${r.name} (${r.panels} panels)` : r.name || r)).join(', ') || `${file.plans.length} plan(s)`;
      const warn = (reply.warnings || []).length ? ` Notes: ${reply.warnings.join(' · ')}` : '';
      saStatus.textContent = `Sent: ${names}. Choose it on the controller’s page.${warn}`;
    } catch (e) {
      const https = location.protocol === 'https:' && url.startsWith('http:');
      saStatus.textContent = e.name === 'AbortError'
        ? `No answer from ${url} in 8 seconds. Is the controller on and on the same WiFi? Check the address in the rig’s settings, or use Save send file.`
        : https
          ? 'This browser won’t send from an https page to the controller (http). Open the planner from your computer (http://localhost), or use Save send file.'
          : `Couldn’t reach ${url}. Is the controller on and on the same WiFi? Check the address, or use Save send file.`;
    } finally {
      clearTimeout(timer);
    }
  };
  // In a browser: open the controller's own page with the plan after the # (a page
  // served over https can't send to the controller's plain http address itself).
  const openControllerPage = (targets) => {
    const rig = rigById(targets[0].rigId);
    const planUrl = rigPlanUrl(rig?.address);
    const file = buildSendFile(targets);
    const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    let origin = '';
    try { origin = new URL(planUrl).origin; } catch { /* checked by the browser below */ }
    controllerSends.set(id, { origin, ids: targets.map((t) => t.id) });
    const tab = window.open(`${planUrl}/add#p=${base64url(JSON.stringify(file))}&id=${id}`, '_blank');
    saStatus.textContent = tab
      ? 'Opened the controller’s page in a new tab. Check the plan there and press Save plan. If it doesn’t load, is the controller on, and is this device on the same WiFi? Check the address in the rig’s settings.'
      : 'The browser blocked the new tab. Allow pop-ups for this page, then press Send again.';
  };
  $('#sa-send').addEventListener('click', () => {
    const sel = sendTargets();
    if (!sel.length) return;
    if (inApp) sendToRig(sel); else openControllerPage(sel);
  });
  $('#sa-file').addEventListener('click', () => {
    const sel = sendTargets();
    if (sel.length) sendFile(sel, saStatus);
  });
  $('#send-go').addEventListener('click', () => {
    const sel = sendTargets();
    if (!sel.length) return;
    if (appDirect) directSend(sel, buildSendFile(sel));
    else if (inApp) { asiairHandoff = { ids: sel.map((t) => t.id) }; sendToAsiair(sel); } else openInSender(sel);
  });
  $('#sender-file').addEventListener('click', () => {
    const sel = sendTargets();
    if (sel.length) sendFile(sel, asiairStatus);
  });
  $('#download-text').addEventListener('click', () => {
    const sel = sendTargets();
    if (!sel.length) return;
    const base = sel.length > 1 ? `${safeName(rigById(sel[0].rigId)?.name || 'rig')}_targets` : safeName(sel[0].name);
    download(`${base}.txt`, textForTargets(sel), 'text/plain');
  });
}

// Inside the Astro Target Planner Mac app the page asks the app to save
// files, copy text, send plans to the ASIAIR app and post to a controller.
const host = window.webkit?.messageHandlers?.host;
const inApp = !!host?.postMessage;
const ask = (msg) => host.postMessage(msg);
// A Mac (not an iPad, which can also say "Mac"): the Astro Plan Sender can run here.
const onMac = (() => {
  try { return /Mac/.test(navigator.platform || navigator.userAgent) && !(navigator.maxTouchPoints > 1); } catch { return false; }
})();
// Windows: the Astro Plan Sender for Windows (direct send) can run here.
const onWin = (() => {
  try { return /Win/.test(navigator.platform || navigator.userAgent); } catch { return false; }
})();
// Where a one-click Plan Sender exists (opened by the asiairplan:// link): the
// Mac app, a Mac browser, or Windows. Elsewhere (iPad, Linux…) it's paste by hand.
const senderHere = () => inApp || onMac || onWin || appDirect;
const SENDER_MAC_URL = 'https://github.com/dgsgc/astro-target-planner/releases/tag/sender-v1.2.2';
// Microsoft Store: signed by Microsoft, no SmartScreen warning, updates itself.
const SENDER_WIN_URL = 'https://apps.microsoft.com/detail/9N6F9ZGMDSDR';
// How to set up direct send (the key), for both Plan Senders.
const DIRECT_HOWTO_URL = 'https://astroimagingtools.com/astro-target-planner/send/#direct';
// ZWO's own page, not the Drive file: ZWO changes the file with each version.
const ASIAIR_APP_URL = 'https://www.zwoastro.com/software/asiair/';
// The apps send by themselves, with fewer steps: each has its own part of that page.
const appHowtoUrl = () => DIRECT_HOWTO_URL.replace('#direct', { windows: '#windows-app', mac: '#mac-app' }[appPlatform] || '#ios-app');

// ---- Direct send built into the app (the Apple app, the Windows app) ----
// The app writes the plans straight to the ASIAIR over its own connection (port 4700) with the user's key,
// as Astro Plan Sender's Direct send does: each target its own ASIAIR plan, never selected or started, and
// refused while a plan runs. The page only shows the setup (key, the rig's ASIAIR address, Astro Rig
// Monitor's relay) and asks the app; the key never reaches the page.
let appDirect = false;      // the app says it has direct send built in (info.asiair)
let appAngle = false;       // … and can read the camera's angle from the rig (info.asiair 2)
const direct = { key: false, keyName: '', relay: '', host: '', note: '', busy: false, loaded: '', ready: false, relayOpen: false, details: false, keyAsked: 0, finding: false, opened: 0, check: null };
const directAsk = (msg) => plannerApp.postMessage(msg);
async function loadDirect(rig) {
  const host = (rig?.address || '').trim();
  if (direct.loaded === host) return;
  direct.loaded = host;
  direct.finding = true;   // no connection check until the route is known
  try {
    const r = await directAsk({ op: 'asiairSetup', host });
    Object.assign(direct, { key: !!r?.key, keyName: r?.keyName || '', relay: r?.relay || '', host });
  } catch { /* shown as no key */ }
  direct.ready = true;
  if (host && !direct.relay) {
    // Astro Rig Monitor on the home network: its relay lets the ASIAIR app stay connected while sending.
    directAsk({ op: 'asiairFindRelay', host }).then((f) => {
      if (f?.relay && direct.host === host) direct.relay = f.relay;
    }).catch(() => {}).finally(() => { if (direct.host === host) direct.finding = false; renderSend(); });
  } else direct.finding = false;
  renderSend();
}
/** Tries the connection by itself, once each time Send opens and again when the key, address or route changes.
    Read-only: signs in, reads the filter wheel's names and whether a plan runs, and hangs up. */
function autoCheck(rig) {
  const host = (rig.address || '').trim();
  const id = [direct.opened, host, direct.relay, direct.keyName].join('|');
  if (direct.check?.id === id) return;
  const c = { id, state: 'checking', text: '' };
  direct.check = c;
  c.done = directAsk({ op: 'asiairCheck', host }).then((r) => {
    c.state = r?.ok ? (r.busy ? 'busy' : 'ok') : 'failed';
    c.text = r?.ok ? (r.wheel?.length ? `Filter wheel: ${r.wheel.join(', ')}.` : '') : r?.error || 'No answer.';
    // iOS blocks the home network until it's allowed, and the first try fails while it asks.
    if (c.state === 'failed' && ['iphone', 'ipad'].includes(appPlatform) && /reach|find/.test(c.text)) c.text += ` Check this ${appPlatform === 'ipad' ? 'iPad' : 'iPhone'} is on the same Wi-Fi, and that Settings → Privacy & Security → Local Network is on for Astro Target Planner. Then press Try again.`;
  }).catch((e) => { c.state = 'failed'; c.text = `${e.message || e}`; }).then(() => { if (direct.check === c) renderSend(); });
}
/** Why direct send can't go yet (null when it can). */
function directBlocker(rig) {
  if (!rig?.address?.trim()) return `Give ${rig?.name || 'the rig'} its ASIAIR address first: the cog beside the rig → ASIAIR IP.`;
  if (!direct.key) return 'Choose your ASIAIR key first, in the Send window.';
  return null;
}
function renderDirect(rig, sel) {
  const box = $('#direct-setup');
  const first = $('#direct-first');
  const dlg = $('#send-dialog');
  const on = appDirect && !!rig && !isSa(rig) && !isNina(rig);
  dlg.classList.toggle('app-send', on);
  if (!on) {
    box.hidden = true;
    first.hidden = true;
    $('#send-title').textContent = 'Send';
    // Send later goes back under the target list, where the other rigs have it.
    if (appDirect) $('.send-list').after($('#later-row'));
    return;
  }
  if (direct.loaded !== (rig.address || '').trim()) loadDirect(rig);
  box.hidden = false;
  // One rig: its name is the heading, so the list of rigs goes.
  const oneRig = $('#send-rig-pick').options.length === 1;
  $('#send-title').textContent = oneRig ? `Send to ${rig.name}` : 'Send';
  $('#send-rig-pick').parentElement.classList.toggle('one', oneRig);
  // All is only worth a line of its own in a longer list.
  if ($('#send-targets').children.length < 4) $('#send-all').closest('label').hidden = true;
  const why = directBlocker(rig);
  if (!why && direct.ready && direct.host === (rig.address || '').trim() && !direct.finding && !direct.busy && dlg.open) autoCheck(rig);
  // The window ends with the other ways and Send later on one line, then the Send button, full width.
  let go = $('#direct-go');
  if (!go) {
    go = el('div', { id: 'direct-go' }, $('#asiair-status'), $('#send-go'));
    $('#send-asiair').append(el('div', { id: 'direct-other' }), go);
    $('#direct-other').append($('#asiair-hand'));
  }
  $('#direct-other').append($('#later-row'));
  const addr = (rig.address || '').trim();
  const needKey = direct.ready && !direct.key;
  $('#send-go').hidden = needKey || !addr;   // the key or address comes first
  $('#send-go').disabled = !sel.length || !!why || direct.busy;
  if (direct.busy) $('#send-go').textContent = 'Sending…';
  const linkBtn = (text, onclick, attrs = {}) => el('button', { type: 'button', class: 'link', onclick, ...attrs }, text);
  // A line with a tick (or a dash when it's optional and missing), what it is, and what can be changed.
  const row = (ok, label, value, ...acts) => el('div', { class: `ready-row${ok === true ? ' ok' : ok ? ` ${ok}` : ''}` },
    el('span', { class: 'ready-mark', 'aria-hidden': 'true' }, ok === true ? '✓' : ok === 'bad' ? '!' : ok === 'wait' ? '…' : '–'),
    el('span', { class: 'ready-text' }, el('b', {}, label), ' ', value), el('span', { class: 'ready-acts' }, ...acts));
  const editRig = () => { dlg.close(); openRigForm(rig.id); };
  const note = direct.note ? el('p', { class: 'hint', role: 'status' }, direct.note) : '';

  // First time only: the key has its own window, which opens over this one by itself.
  first.hidden = !needKey && !!addr;
  first.replaceChildren(
    addr ? '' : el('p', { class: 'hint warn' }, el('b', {}, 'ASIAIR: '), 'no address yet. ', linkBtn('Add it', editRig)),
    needKey ? el('button', { type: 'button', class: 'wide', onclick: openKeySetup }, 'Set up your key…') : '',
    needKey ? el('p', { class: 'hint' }, 'Needed once, before the first send.') : '');
  if (needKey && dlg.open && direct.keyAsked !== direct.opened) { direct.keyAsked = direct.opened; openKeySetup(); }

  // After that, one line says whether it's ready; what's behind it is under Details.
  const c = why ? null : direct.check;
  const again = linkBtn('Try again', () => { direct.check = null; if (!direct.relay) direct.loaded = ''; renderSend(); });
  const state = c?.state === 'ok' ? [true, 'Ready to send'] : c?.state === 'busy' ? ['bad', 'A plan is running, so wait to send']
    : c?.state === 'failed' ? ['bad', 'Can’t reach the ASIAIR'] : ['wait', 'Connecting to the ASIAIR…'];
  const details = linkBtn(direct.details ? 'Hide details' : 'Details', () => { direct.details = !direct.details; renderSend(); $('#direct-details-btn')?.focus(); },
    { id: 'direct-details-btn', 'aria-expanded': `${direct.details}`, 'aria-controls': 'direct-details' });
  const sent = $('#asiair-status').classList.contains('ok') && !!$('#asiair-status').textContent;   // the green box says it all
  box.hidden = needKey || !addr;
  box.replaceChildren(
    sent ? '' : row(state[0], state[1], '', ...(c?.state === 'failed' || c?.state === 'busy' ? [again] : []), details),
    c?.state === 'failed' && c.text && !sent ? el('p', { class: 'hint warn', role: 'status' }, c.text) : '',
    direct.details && !sent ? directDetails(rig, sel, row, linkBtn, editRig, c) : '',
    note);

  $('#hand-summary').textContent = 'Alternative send options';
  const alt = $('#alt-sender');
  alt.hidden = false;
  const file = $('#sender-file');
  $('#later-row').after(file);   // kept in the page while the list below is rebuilt
  file.hidden = !(onMac || onWin);
  alt.replaceChildren(
    onMac || onWin ? el('p', { class: 'hint' }, el('b', {}, onMac ? 'Through the ASIAIR app for Mac: ' : 'Astro Plan Sender: '), 'save a file and open it in the free ',
      el('a', { href: onMac ? SENDER_MAC_URL : SENDER_WIN_URL, target: '_blank', rel: 'noopener' }, 'Astro Plan Sender'), onMac ? ', which enters the plans in ZWO’s app for you.' : '.') : '',
    el('div', { class: 'row' }, file),
    el('p', { class: 'hint' }, el('b', {}, 'By hand:')));
}
/** The one-time key setup, in its own window. It closes by itself once the key is in, and isn't seen again. */
function openKeySetup() {
  const dlg = $('#key-dialog');
  const apple = appPlatform === 'iphone' || appPlatform === 'ipad';
  $('#key-body').replaceChildren(
    el('p', {}, 'The ASIAIR only lets this app in with a key, which is inside ZWO’s ASIAIR app for Android. You only need the file: there’s nothing to install. You do this once.'),
    el('ol', { class: 'key-steps' },
      el('li', {}, 'On ', el('a', { href: ASIAIR_APP_URL, target: '_blank', rel: 'noopener' }, 'ZWO’s download page'),
        ', press the first Download button: “Google Driver Download”, about 1.4 GB.'),
      el('li', {}, 'Choose the downloaded file here (its name ends in .apk).')),
    el('p', { id: 'key-status', class: 'hint warn', role: 'status' }),
    el('button', { type: 'button', class: 'wide', onclick: pickDirectKey }, 'Choose the file…'),
    el('p', { class: 'hint' }, apple ? 'Easier on a Mac: choose it in the Mac app, and iCloud Keychain brings the key here. ' : '',
      'An asiair-key.pem works too. ', el('a', { href: appHowtoUrl(), target: '_blank', rel: 'noopener' }, 'More help')));
  if (!dlg.open) dlg.showModal();
}
/** Under Details: the key, the address and Astro Rig Monitor's relay, each with its Change, and how sending works. */
function directDetails(rig, sel, row, linkBtn, editRig, c) {
  const addr = rig.address.trim();
  const relay = el('input', { type: 'text', value: direct.relay, placeholder: 'computer:14700', 'aria-label': 'Astro Rig Monitor relay', maxlength: '120', spellcheck: 'false' });
  relay.addEventListener('change', async () => {
    direct.relay = relay.value.trim();
    try { await directAsk({ op: 'asiairSetRelay', host: addr, relay: direct.relay }); } catch { /* kept for this visit */ }
    renderSend();
  });
  const find = el('button', { type: 'button', class: 'ghost small' }, 'Find');
  find.addEventListener('click', async () => {
    find.disabled = true;
    direct.note = 'Looking for Astro Rig Monitor…';
    renderSend();
    try {
      const f = await directAsk({ op: 'asiairFindRelay', host: addr });
      direct.relay = f?.relay || direct.relay;
      direct.note = f?.relay ? 'Found Astro Rig Monitor’s relay for this ASIAIR.' : 'No Astro Rig Monitor relay found for this ASIAIR.';
    } catch { direct.note = ''; }
    renderSend();
  });
  const more = el('div', { id: 'direct-relay' },
    el('p', { class: 'hint' }, 'An ASIAIR lets in only two devices. When Astro Rig Monitor watches this one, plans go through the monitor, so it and the ASIAIR app both stay connected. It’s found by itself on your home network. If it doesn’t answer, plans go straight to the ASIAIR.'),
    el('div', { class: 'row' }, relay, find));
  more.hidden = !direct.relayOpen;
  const moreBtn = linkBtn(direct.relay ? 'Change' : 'Set up', () => {
    direct.relayOpen = !direct.relayOpen;
    more.hidden = !direct.relayOpen;
    moreBtn.setAttribute('aria-expanded', `${direct.relayOpen}`);
  }, { 'aria-expanded': `${!!direct.relayOpen}`, 'aria-controls': 'direct-relay' });
  const filters = rigMono(rig) && sel.some((t) => t.seqs.some((q) => q.filter && q.type !== 'Dark' && q.type !== 'Bias'));
  return el('div', { id: 'direct-details' },
    el('div', { class: 'ready-list' },
      row(direct.key || null, 'Key', direct.key ? 'ready' : '', linkBtn('Change', pickDirectKey), linkBtn('Forget', forgetDirectKey)),
      row({ ok: true, busy: true, failed: 'bad' }[c?.state] || 'wait', 'ASIAIR', addr, linkBtn('Change', editRig)),
      row(!!direct.relay, 'Astro Rig Monitor', direct.relay ? 'found, plans go through it' : 'not found (optional)', moreBtn), more),
    c?.text && c.state !== 'failed' ? el('p', { class: 'hint' }, c.text) : '',
    el('p', { class: 'hint' }, 'Each target becomes its own ASIAIR plan, exposures and filters included. Nothing is started: check it in the ASIAIR app and start it there.',
      filters ? ' Filters are matched to your wheel by name (Hα also matches H, OIII matches O). If one doesn’t match, it tells you which.' : ''));
}
async function pickDirectKey() {
  try {
    const r = await directAsk({ op: 'asiairKey' });
    if (r?.ok) { direct.check = null; direct.key = true; direct.keyName = r.keyName || ''; direct.note = appPlatform === 'windows' ? 'Key kept on this PC, for your Windows account only.' : 'Key kept in iCloud Keychain, so your other Apple devices have it too.'; }
    else if (r?.error) direct.note = r.error;
  } catch (e) { direct.note = `${e.message || e}`; }
  const keyDlg = $('#key-dialog');
  if (keyDlg.open) {
    if (direct.key) keyDlg.close();
    else { $('#key-status').textContent = direct.note; direct.note = ''; }   // what went wrong, where the button is
  }
  renderSend();
}
async function forgetDirectKey() {
  if (!await askUser({ title: 'Forget the key?', text: appPlatform === 'windows' ? 'Direct send needs it again before the next send.' : 'It goes from this app on all your Apple devices (iCloud Keychain). Direct send needs it again before the next send.', ok: 'Forget' })) return;
  try { await directAsk({ op: 'asiairForgetKey' }); } catch { /* gone anyway */ }
  direct.key = false;
  direct.check = null;
  direct.keyName = '';
  direct.note = '';
  renderSend();
}
/** The result of a send, as a box with a green tick (or an amber !) above the Send button. */
function showSendResult(box, ok, head, text) {
  box.className = `send-result ${ok ? 'ok' : 'bad'}`;
  box.replaceChildren(el('span', { class: 'ready-mark', 'aria-hidden': 'true' }, ok ? '✓' : '!'),
    el('span', {}, el('b', {}, head), el('span', {}, text)));
  setTimeout(() => box.scrollIntoView({ block: 'nearest' }), 0);
}
async function directSend(targets, file) {
  const rig = rigById(targets[0].rigId);
  const status = $('#asiair-status');
  const why = directBlocker(rig);
  if (why) { status.textContent = why; return; }
  const empty = file.plans.filter((p) => !p.exposures.length).map((p) => p.name);
  const n = file.plans.length;
  direct.busy = true;
  await direct.check?.done;   // one connection at a time
  status.className = 'hint';
  status.textContent = `Sending ${n === 1 ? file.plans[0].name : `${n} plans`} to ${rig.name}…`;
  renderSend();
  let r;
  try {
    r = await directAsk({ op: 'asiairSend', host: rig.address.trim(), file: JSON.stringify(file) });
  } catch (e) {
    r = { error: `${e.message || e}` };
  }
  direct.busy = false;
  const sent = r?.sent || [];
  const done = sent.map((s) => s.name);
  if (done.length) clearLater(targets.filter((t) => done.includes(t.name)).map((t) => t.id));
  const list = done.length > 3 ? `${done.length} plans` : done.join(', ');
  if (r?.ok) {
    const route = (sent[0]?.route || '').replace(/^(through Astro Rig Monitor) at .*$/, '$1');
    showSendResult(status, true, `Sent to ${rig.name}`, `${list} ${done.length > 1 ? 'are' : 'is'} on the ASIAIR${route ? `, sent ${route}` : ''}. Open ${done.length > 1 ? 'them' : 'it'} in the ASIAIR app, check and start when you’re ready.`
      + (empty.length ? ` No exposures yet for: ${empty.join(', ')}.` : ''));
  } else {
    showSendResult(status, false, done.length ? 'Stopped part way' : 'Not sent', `${done.length ? `${list} went. Then: ` : ''}${r?.error || 'No answer from the app.'}`);
  }
  renderSend();
}
/** Import targets → Read plans, in the app. Read-only. */
async function directRead(rig, out) {
  const why = directBlocker(rig);
  if (why) { out.textContent = why; return; }
  out.textContent = `Reading the plans on ${rig.name}’s ASIAIR…`;
  try {
    const r = await directAsk({ op: 'asiairRead', host: rig.address.trim(), rig: { id: rig.id, name: rig.name } });
    if (!r?.ok) { out.textContent = r?.error || 'No answer.'; return; }
    out.textContent = '';
    showAsiairPlans(r.payload);
  } catch (e) { out.textContent = `${e.message || e}`; }
}

/** Swap in the app's own wording, and hide what only applies to the web page. */
function setupAppWording() {
  if (!inApp) return;
  document.documentElement.classList.add('in-app');
  for (const n of document.querySelectorAll('[data-app]')) n.textContent = n.dataset.app;
  for (const n of document.querySelectorAll('.app-only')) n.hidden = false;
}

/**
 * The planner's own confirm box, in place of the browser's (which looks out of
 * place and isn't shown at all in some app windows). Resolves true for OK.
 * With cancel: null it is a message box with just OK.
 */
function askUser({ title, text, ok = 'OK', cancel = 'Cancel', danger = false }) {
  const dlg = $('#confirm-dialog');
  $('#confirm-title').textContent = title;
  $('#confirm-text').textContent = text;
  const okBtn = $('#confirm-ok');
  okBtn.textContent = ok;
  okBtn.classList.toggle('danger', danger);
  const cancelBtn = $('#confirm-cancel');
  cancelBtn.hidden = cancel === null;
  if (cancel) cancelBtn.textContent = cancel;
  dlg.returnValue = 'cancel';
  dlg.showModal();
  // Safer default: Cancel has the focus for anything that deletes.
  (danger && cancel ? cancelBtn : okBtn).focus();
  return new Promise((resolve) => dlg.addEventListener('close', () => resolve(dlg.returnValue === 'ok'), { once: true }));
}
const tell = (title, text) => askUser({ title, text, cancel: null });

const safeName = (s) => s.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_') || 'plan';
function download(name, text, type) {
  if (inApp) {
    ask({ op: 'save', name, text }).catch((e) => tell(`Couldn’t save ${name}`, String(e.message || e)));
    return;
  }
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = el('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---- progress from the monitor -------------------------------------------
// The Astro Rig Monitor counts the light frames each ASIAIR plan target has
// had (from the ASIAIR's Sequence events), by name. Its web page opens the
// planner with the counts after the # in the address (never sent anywhere),
// or its progress.json can be opened like a plan. Panels match by name:
// "NGC 7000_1-2" as sent to the ASIAIR, "NGC 7000 Panel 2" for N.I.N.A.
const progressKey = (s) => String(s).toLowerCase().replace(/[\s_]+/g, '');

/** Light frames planned per panel: what a panel needs to count as finished. */
const lightsPlanned = (t, rig) => (isSa(rig) ? firstLight(t.seqs) : t.seqs)
  .filter((q) => q.type === 'Light').reduce((a, q) => a + (Number(q.repeat) || 0), 0);

/**
 * Frames captured for each of a target's panels, or null when the monitor has
 * nothing for it. { byIndex: Map(panel index → {done, need}), done, need, finished, panels }
 */
function panelProgress(t, rig) {
  const got = state.progress?.targets;
  const ts = Array.isArray(t.captured?.points) ? t.captured.points : null;
  if ((!got && !ts) || !rig) return null;
  const fov = rigFov(rig);
  const near = Math.min(fov.width, fov.height) * 0.3;
  const table = new Map(Object.entries(got || {}).map(([k, v]) => [progressKey(k), v]));
  const n = t.cols * t.rows;
  const panels = orderPanels(mosaicPanels({ centre: t, pa: targetPa(t), cols: t.cols, rows: t.rows, overlap: t.overlap, fov }), t.order, targetPa(t));
  const need = lightsPlanned(t, rig);
  const byIndex = new Map();
  let monitor = false;
  let fromTs = false;
  let done = 0;
  let finished = 0;
  for (const [i, p] of panels.entries()) {
    const hit = table.get(progressKey(panelName(t.name, p, n))) ?? table.get(progressKey(tsPanelName(t.name, i + 1, n)));
    let frames = hit ? hit[0] : 0;
    if (hit) monitor = true;
    // Counts brought in with the target (Import → From N.I.N.A. or From the ASIAIR), by
    // where each of its panels was, so they stay with the right panel when the mosaic grows.
    const tsHit = ts?.find(([ra, dec]) => separation(ra, dec, p.ra, p.dec) < near);
    if (tsHit) { fromTs = true; frames = Math.max(frames, tsHit[2]); }
    byIndex.set(p.index, { done: frames, need });
    done += Math.min(frames, need || frames);
    if (need && frames >= need) finished++;
  }
  return monitor || fromTs ? { byIndex, done, need: need * n, finished, panels: n, monitor, fromTs } : null;
}

function progressMeta(t, rig) {
  const pr = panelProgress(t, rig);
  if (!pr) return '';
  if (pr.panels > 1) return ` · ${pr.finished}/${pr.panels} done`;
  return pr.need && pr.done >= pr.need ? ' · done' : ` · ${pr.done}/${pr.need || '?'} frames`;
}

function renderProgress(t, pr) {
  const line = $('#progress-summary');
  line.hidden = !pr;
  if (!pr) return;
  const at = pr.monitor ? state.progress?.at : t.captured?.at;
  const when = at ? new Date(at * 1000).toLocaleDateString([], { day: 'numeric', month: 'short' }) : '';
  const imported = t.captured?.src === 'asiair' ? 'the ASIAIR' : 'Target Scheduler';
  const source = pr.monitor && pr.fromTs ? `From the Astro Rig Monitor and ${imported}` : pr.monitor ? 'From the Astro Rig Monitor' : t.captured?.src === 'asiair' ? 'From the ASIAIR, when imported' : 'From N.I.N.A.’s Target Scheduler, when imported';
  const left = Math.max(0, pr.need - pr.done);
  const per = lightsPlanned(t, rigById(t.rigId)) ? sequenceSeconds(t.seqs.filter((q) => q.type === 'Light')) / lightsPlanned(t, rigById(t.rigId)) : 0;
  const text = pr.panels > 1
    ? `Captured: ${pr.done} of ${pr.need} light frames, ${pr.finished} of ${pr.panels} panels finished`
    : `Captured: ${pr.done} of ${pr.need} light frames`;
  line.replaceChildren(
    `${text}${left && per ? `; about ${formatDuration(left * per)} to go` : left ? '' : '. All done'}. `,
    el('span', { class: 'hint' }, `${source}${when ? `, ${when}` : ''}.`), ' ',
    el('button', { type: 'button', class: 'link', onclick: () => forgetProgress(t, pr), title: 'Stop showing frames captured' }, 'Hide'),
  );
}

async function forgetProgress(t, pr) {
  const text = pr && !pr.monitor
    ? `The counts from Target Scheduler are removed from ${t.name}. Import it from N.I.N.A. again to bring them back.`
    : 'The counts from the monitor are removed from the planner. Open the monitor’s link again to bring them back.';
  const yes = await askUser({ title: 'Hide the captured frames?', text, ok: 'Hide' });
  if (!yes) return;
  if (pr && !pr.monitor) delete t.captured;
  else { delete state.progress; if (t) delete t.captured; }
  changed();
}

/** Takes a progress object from the monitor ({targets: {name: {frames, nights, last}}} or the link's slim form). */
function takeProgress(p, at) {
  const targets = {};
  for (const [name, v] of Object.entries(p || {})) {
    const frames = Array.isArray(v) ? v[0] : v?.frames;
    if (Number.isFinite(frames)) targets[name] = [frames, Array.isArray(v) ? v[1] : v.nights, Array.isArray(v) ? v[2] : v.last];
  }
  state.progress = { at: at || Math.round(Date.now() / 1000), targets };
  return Object.keys(targets).length;
}

// ---- camera angles from the monitor ---------------------------------------
// The monitor also hands over each ASIAIR rig's latest plate solve: the camera
// angle (as the ASIAIR shows it, the way the planner keeps angles), the solved
// field of view and when. A rig here matches by name ("RC6" = "rc6").

/** Takes {rig name: [angle, width, height, time]} from the monitor's link. */
function takeSolves(s) {
  const solves = { ...(state.solves || {}) };
  let n = 0;
  for (const [name, v] of Object.entries(s || {})) {
    if (!Array.isArray(v) || !Number.isFinite(v[0])) continue;
    const old = solves[progressKey(name)];
    const t = Number.isFinite(v[3]) ? v[3] : 0;
    if (old && old.t > t) continue;
    solves[progressKey(name)] = {
      name: String(name).slice(0, 60),
      angle: ((v[0] % 360) + 360) % 360,
      fov: Number.isFinite(v[1]) && Number.isFinite(v[2]) && v[1] > 0 && v[2] > 0 ? [v[1], v[2]] : null,
      t,
    };
    n++;
  }
  state.solves = solves;
  return n;
}

/** The monitor's latest plate solve for an ASIAIR rig of this name, or null. */
const rigSolve = (rig) => (rig && !isSa(rig) && !isNina(rig) ? state.solves?.[progressKey(rig.name)] ?? null : null);
const angleGap = (a, b) => { const d = Math.abs((((a - b) % 360) + 360) % 360); return Math.min(d, 360 - d); };
const solveWhen = (s) => (s.t ? new Date(s.t * 1000).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'date unknown');

/** Rigs whose camera angle is more than half a degree from their latest plate solve. */
const rigsOffTheirSolve = () => state.rigs.map((r) => [r, rigSolve(r)]).filter(([r, so]) => so && angleGap(so.angle, rigAngle(r)) >= 0.5);

function progressFromAddress() {
  const m = location.hash.match(/[#&]progress=([A-Za-z0-9_-]+)/);
  if (!m) return;
  history.replaceState(null, '', location.pathname + location.search);
  let data;
  try {
    const b64 = m[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = decodeURIComponent(escape(atob(b64 + '==='.slice((b64.length + 3) % 4))));
    data = JSON.parse(json);
  } catch {
    tell('Couldn’t read the progress', 'The link from the monitor looks damaged. Open it again from the monitor’s page.');
    return;
  }
  const lines = [];
  if (data.t && Object.keys(data.t).length) {
    const n = takeProgress(data.t, data.at);
    const matched = state.targets.filter((t) => panelProgress(t, rigById(t.rigId))).length;
    lines.push(`${n} plan target${n === 1 ? '' : 's'} from the monitor; ${matched ? `${matched} of your targets ${matched === 1 ? 'matches' : 'match'} by name. Their panels show what’s been captured.` : 'none match your targets by name yet. Names must be the same as sent to the ASIAIR (for example NGC 7000_1-2).'}`);
  }
  takeSolves(data.s);
  const newRigs = takeMonitorRigs(data.r);
  if (newRigs) lines.push(`${newRigs} rig${newRigs === 1 ? '' : 's'} the monitor watches ${newRigs === 1 ? 'isn’t' : 'aren’t'} in the planner yet: add ${newRigs === 1 ? 'it' : 'them'} from the Rigs list.`);
  changed();
  reportFromMonitor(lines);
}

// ---- rigs from the monitor --------------------------------------------------
// The monitor's link also lists the rigs it watches: [name, kind, address, lat, lon]
// (kind "asiair", "nina" or "tracker"). Rigs the planner doesn't have yet (by name)
// are offered under the Rigs list; one click opens Add rig filled in.

const MONITOR_KINDS = { asiair: 'asiair', nina: 'nina-ts', tracker: 'star-adventurer' };

/** Keeps the monitor's rigs; returns how many aren't in the planner yet. */
function takeMonitorRigs(list) {
  if (!Array.isArray(list)) return 0;
  const rigs = [];
  for (const v of list) {
    if (!Array.isArray(v) || typeof v[0] !== 'string' || !v[0].trim()) continue;
    const lat = Number(v[3]), lon = Number(v[4]);
    rigs.push({
      name: v[0].trim().slice(0, 60),
      controller: MONITOR_KINDS[v[1]] || 'asiair',
      address: typeof v[2] === 'string' ? v[2].trim().slice(0, 200) : '',
      ...(Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && (lat || lon) ? { lat, lon } : {}),
    });
  }
  state.monitorRigs = rigs;
  state.monitorRigsHidden = false;
  return monitorRigsToAdd().length;
}

/** The monitor's rigs that aren't in the planner (by name). */
const monitorRigsToAdd = () => (state.monitorRigs || [])
  .filter((m) => !state.rigs.some((r) => progressKey(r.name) === progressKey(m.name)));

/** Add rig, filled in from the monitor (and its last plate solve, for an ASIAIR). */
function addMonitorRig(m) {
  const so = m.controller === 'asiair' ? state.solves?.[progressKey(m.name)] : null;
  openRigForm(null, {
    ...m,
    ...(so ? { angle: so.angle } : {}),
    ...(so?.fov ? { fovWidth: so.fov[0], fovHeight: so.fov[1] } : {}),
  });
}

function renderMonitorRigs() {
  const box = $('#rig-monitor');
  const todo = state.monitorRigsHidden ? [] : monitorRigsToAdd();
  box.hidden = !todo.length;
  if (!todo.length) return;
  const parts = ['From Astro Rig Monitor: '];
  todo.forEach((m, i) => {
    if (i) parts.push(' ');
    parts.push(el('button', { type: 'button', class: 'small', title: `Add ${m.name}, filled in from the monitor`, onclick: () => addMonitorRig(m) }, `Add ${m.name}`));
  });
  parts.push(' ', el('button', { type: 'button', class: 'link', title: 'Stop offering these rigs (the monitor’s link brings them back)', onclick: () => { state.monitorRigsHidden = true; changed(); } }, 'Hide'));
  box.replaceChildren(...parts);
}

/** Says what came from the monitor and offers any camera angles that differ from the rigs'. */
function reportFromMonitor(lines) {
  const off = rigsOffTheirSolve();
  if (!off.length) {
    if (lines.length) tell('From the Astro Rig Monitor', lines.join('\n'));
    return;
  }
  if (lines.length) lines.push('');
  lines.push(`The last plate solve${off.length > 1 ? 's give' : ' gives'} a different camera angle for ${off.length > 1 ? 'these rigs' : 'this rig'}:`);
  for (const [r, so] of off) lines.push(`• ${r.name}: ${fmtAngle(so.angle)} (now ${fmtAngle(rigAngle(r))}), solved ${solveWhen(so)}`);
  lines.push('Targets that use the rig’s angle turn to match.');
  askUser({ title: 'From the Astro Rig Monitor', text: lines.join('\n'), ok: off.length > 1 ? 'Use these angles' : 'Use this angle', cancel: 'Not now' })
    .then((yes) => {
      if (!yes) return;
      for (const [r, so] of off) r.angle = Math.round(so.angle * 10) / 10;
      changed();
    });
}

/** In the rig settings: the monitor's last plate solve for a rig of this name, with a button to use it. */
function showRigSolve() {
  const form = $('#rig-form');
  $('#rig-angle-read').hidden = !appAngle || form.elements.controller.value === 'star-adventurer';
  const line = form.querySelector('.solve-from-monitor');
  const so = rigSolve({ name: form.elements.name.value, controller: form.elements.controller.value });
  line.hidden = !so;
  if (!so) return;
  const fov = so.fov ? `, ${so.fov[0].toFixed(3)}° × ${so.fov[1].toFixed(3)}°` : '';
  line.replaceChildren(
    `Last plate solve, from the Astro Rig Monitor: ${fmtAngle(so.angle)}${fov} (${solveWhen(so)}). `,
    el('button', {
      type: 'button', class: 'link', title: 'Fill in the camera angle and solved field of view from this plate solve',
      onclick: () => {
        useSolve(form, so.angle, so.fov);
      },
    }, 'Use it'),
  );
}

/** Puts a plate solve's angle (as this rig's field shows it) and field of view in the rig form. */
function useSolve(form, angle, fov) {
  form.elements.angle.value = Math.round((((angle % 360) + 360) % 360) * 10) / 10;
  // Only a field like this telescope and camera's: another camera's solve, or a cropped frame, isn't this rig's.
  const v = rigFormValues(form);
  const own = v.focalLength && v.pixelSize && v.sensorWidthPx && v.sensorHeightPx ? cameraFov(v) : null;
  const like = (a, b) => Math.abs(a / b - 1) < 0.2;
  if (own && fov && like(fov[0], own.width) && like(fov[1], own.height)) {
    form.elements.fovWidth.value = fov[0];
    form.elements.fovHeight.value = fov[1];
  }
}

/** "Read from the rig" in the rig settings (the apps): the ASIAIR's last plate solve, or N.I.N.A.'s rotator or
 *  a solve of its newest frame. Only reads; the rig is saved with Save rig as usual. */
async function readRigAngle(code = null) {
  const form = $('#rig-form');
  const E = form.elements;
  const btn = $('#rig-angle-read');
  const hint = form.querySelector('.angle-hint');
  const pair = form.querySelector('.angle-pair');
  const nina = E.controller.value === 'nina-ts';
  const address = E.address.value.trim();
  const say = (text, warn = false) => { hint.textContent = text; hint.classList.toggle('warn', warn); };
  // (An ASIAIR without an address can still be found by name in Astro Rig Monitor.)
  if (nina && !address) { say('Give the rig its N.I.N.A. PC’s address first, at the top.', true); return; }
  const visit = rigFormVisit;
  btn.disabled = true;
  $('#rig-angle-pair').disabled = true;
  say(nina ? 'Asking N.I.N.A.… (up to 2 minutes if it has to plate solve a frame)' : 'Asking the ASIAIR…');
  let r;
  try {
    r = await plannerApp.postMessage(nina ? { op: 'ninaAngle', base: bridgeUrl(address), ...(code ? { code } : {}) } : { op: 'asiairAngle', host: address, name: E.name.value.trim() });
  } catch (e) { r = { error: `${e.message || e}` }; }
  btn.disabled = false;
  $('#rig-angle-pair').disabled = false;
  if (visit !== rigFormVisit || !$('#rig-dialog').open) return; // another rig's settings by now
  pair.hidden = !r?.needCode;
  if (r?.needCode) {
    say(r.error || 'Pair this app with N.I.N.A. once: there, open Plugins → Mosaic Planner Bridge, press Pair a browser and type the code here.', !!r.error);
    return;
  }
  if (!r?.ok || !Number.isFinite(r.angle)) { say(r?.error || 'No answer.', true); return; }
  useSolve(form, r.angle, r.fov);
  const when = Number.isFinite(r.t) && r.t > 0 ? `, ${solveWhen(r)}` : '';
  const from = { asiair: 'the ASIAIR’s last plate solve', monitor: `the last plate solve in Astro Rig Monitor${when}`, rotator: 'N.I.N.A.’s rotator', solve: `N.I.N.A.’s plate solve of its newest frame${when}` }[r.source] || 'the rig';
  say(`${E.angle.value}°, from ${from}. Save the rig to keep it.`);
}

// ---- fit to object -------------------------------------------------------
// Columns, rows and angle from the object's catalogue size: OpenNGC's ellipses
// (data/sizes.json) for NGC, IC and Messier objects, and the Sharpless and LBN
// diameters (data/nebulae.json), which are often better for big nebulae.
let sizes = null;
const loadSizes = () => (sizes ??= fetch(new URL('../data/sizes.json', import.meta.url)).then((r) => (r.ok ? r.json() : null)).catch(() => null));
const GALAXY_TYPES = new Set(['G', 'GPair', 'GTrpl', 'GGroup', 'GCl']);

/** The object a target is on, with its size: { label, ra, dec, major, minor, pa, nebula } or null. */
async function objectSize(t) {
  const [data, { index, own }] = await Promise.all([loadSizes(), loadNames()]);
  const objects = data?.objects ?? [];
  const keys = new Set([desigKey(t.name)]);
  const common = index.get(squash(t.name)) ?? index.get(squash(t.name).replace(/(nebulae|nebula|galaxy|cluster|complex|region)$/, ''));
  if (common?.desig) keys.add(desigKey(common.desig));
  let ngc = objects.find((o) => o[0].some((n) => keys.has(desigKey(n))));
  // Nothing by name (a "Field" target, say): an object the target is centred on.
  if (!ngc) {
    ngc = objects
      .filter((o) => separation(o[1], o[2], t.ra, t.dec) * 60 < Math.max(5, o[3] / 4))
      .sort((a, b) => b[3] - a[3])[0];
  }
  // Sharpless or LBN: by name, or one centred near the target.
  const ownLists = [['sh2', (n) => `Sh2-${n}`], ['lbn', (n) => `LBN ${n}`]];
  let neb = null;
  for (const [cat, label] of ownLists) {
    for (const [n, ra, dec, size] of own?.[cat] ?? []) {
      if (!size) continue;
      const named = keys.has(desigKey(label(n)));
      const near = separation(ra, dec, t.ra, t.dec) * 60 < Math.max(5, size / 4);
      if ((named || near) && (!neb || named > neb.named || size > neb.major)) neb = { label: label(n), ra, dec, major: size, minor: size, pa: null, nebula: true, named };
    }
  }
  const fromNgc = ngc && { label: ngc[0][0], ra: ngc[1], dec: ngc[2], major: ngc[3], minor: ngc[4], pa: ngc[5], nebula: !GALAXY_TYPES.has(ngc[6]) };
  // Galaxies keep OpenNGC's ellipse; nebulae use the larger Sharpless/LBN size when it's much bigger.
  const found = fromNgc && (!neb || !fromNgc.nebula || neb.major < fromNgc.major * 1.3) ? fromNgc : neb;
  // A nebula checked by hand (data/gases.json) has the size imagers frame it at:
  // the catalogues get some badly wrong (NGC 7000 as 120′ × 30′, IC 1396 as 14′).
  const { index: gasIdx } = await loadGases();
  const entry = findEntry(gasIdx, [t.name, common?.desig, found?.label]);
  if (entry?.s && entry.k !== 'gal') {
    const [major, minor] = entry.s;
    return { label: found?.label ?? entry.n, ra: found?.ra ?? t.ra, dec: found?.dec ?? t.dec, major, minor, pa: found && Math.abs(found.major - major) < major * 0.2 ? found.pa : null, nebula: true };
  }
  return found;
}

let fitUndo = null;
async function fitToObject() {
  const t = selected();
  const rig = t && rigById(t.rigId);
  if (!t || !rig) return;
  const note = $('#fit-note');
  note.textContent = 'Looking up its size…';
  const o = await objectSize(t);
  if (selected() !== t) return;
  if (!o) {
    note.textContent = `No catalogue size for ${t.name}. Set the columns and rows by eye.`;
    return;
  }
  const rigPa = asiairToPa(rigAngle(rig));
  const fit = fitMosaic({ major: o.major, minor: o.minor, objectPa: o.pa, fov: rigFov(rig), overlap: t.overlap, rigPa });
  fitUndo = { id: t.id, cols: t.cols, rows: t.rows, pa: t.pa, useRigAngle: t.useRigAngle, ra: t.ra, dec: t.dec };
  t.cols = fit.cols;
  t.rows = fit.rows;
  if (fit.turn < 0.5) t.useRigAngle = true;
  else { t.useRigAngle = false; t.pa = paToAsiair(fit.pa); }
  if (!t.locked) { t.ra = o.ra; t.dec = o.dec; }
  editorFor = null; // refill every field
  changed();
  frameTarget(t);
  const size = o.pa === null || o.major === o.minor ? `${Math.round(o.major)}′ across` : `${Math.round(o.major)}′ × ${Math.round(o.minor)}′ at ${Math.round(o.pa)}°`;
  const shown = fmtAngle(shownAngle(rig, paToAsiair(fit.pa)));
  const who = desigKey(o.label) === desigKey(t.name) ? t.name : `${t.name} (${o.label})`;
  const parts = [`${who} is ${size}: ${fit.cols === 1 && fit.rows === 1 ? 'one frame' : `${fit.cols} × ${fit.rows}`}`];
  parts.push(fit.turn < 0.5 ? 'at the rig’s angle.' : `with the camera at ${shown}.`);
  if (o.nebula) parts.push('Nebula sizes in catalogues are rough: check the frame on the sky.');
  note.replaceChildren(parts.join(' ').replace(': one frame at', ': fits one frame at'), ' ',
    el('button', { type: 'button', class: 'link', onclick: undoFit }, 'Undo'));
}

function undoFit() {
  const t = fitUndo && state.targets.find((x) => x.id === fitUndo.id);
  if (!t) return;
  const { id, ...was } = fitUndo;
  Object.assign(t, was);
  fitUndo = null;
  $('#fit-note').textContent = '';
  editorFor = null;
  changed();
  frameTarget(t);
}

// ---- the Moon and planets on the sky -----------------------------------------
// Drawn for the sky time (now, or a time picked on the time bar), or for the
// time under the pointer while hovering a When chart.
// The Moon is placed as the rig's site sees it, when the rig has one.
let solarHover = null;   // a time picked by hovering the When chart
let solarKey = '';
function solarTime() {
  if (solarHover) return { date: solarHover, picked: true, hover: true };
  return { date: skyNow(), picked: !!simTime };
}
function updateSolar() {
  renderTimeBar();
  if (!showLayer?.solarTime) return;
  const { date, picked, hover } = solarTime();
  const rig = activeRig();
  const site = pointing?.site ?? (hasSite(rig) ? { lat: rig.lat, lon: rig.lon } : null);
  const keep = moonKeep();
  const minAlt = rig && Number.isFinite(rig.minAlt) ? rig.minAlt : DEFAULT_MIN_ALT;
  const horizon = rig?.horizon?.points ?? null;
  const key = `${Math.round(date.getTime() / 60000)}|${site?.lat},${site?.lon}|${keep.distance},${keep.width}|${minAlt}|${rig?.horizon?.name ?? ''}${horizon?.length ?? ''}`;
  // A note on the sky when it's drawn for another time, or when the
  // horizon layers are on but the rig has no site to draw them for.
  const local = LOCAL_LAYERS.some((id) => state.layers?.[id]);
  const noSun = !!state.layers?.sun && !site;
  const note = $('#solar-time');
  const when = whenText(date);
  if (local && !site) note.textContent = `The horizon views need ${rig?.name ?? 'the rig'}’s latitude and longitude (rig settings)`;
  else if (noSun) note.textContent = `Daylight needs ${rig?.name ?? 'the rig'}’s latitude and longitude (rig settings)`;
  else if (hover) note.textContent = `${local ? 'Sky' : 'Solar system'} at ${when}`;
  note.hidden = !((local && !site) || noSun || (hover && (local || SOLAR_LAYERS.some((id) => state.layers?.[id]))));
  if (key === solarKey) return;
  solarKey = key;
  showLayer.solarTime(date, site, keep);
  showLayer.localSky(date, site, minAlt, horizon);
}
const LOCAL_LAYERS = ['horizon', 'meridian', 'altaz', 'upright'];

// ---- the sky time -------------------------------------------------------------
// One time for the whole planner: now (moving on by itself), or a moment picked
// on the time bar to see another night. The Moon and planets, the horizon views
// and every When chart follow it. Never saved: the planner always opens on now.
let simTime = null;      // a picked moment, or null for now
const skyNow = () => simTime ?? new Date();
function setSkyTime(date, fromPlay = false) {
  if (!fromPlay) playStop();   // any other change of time stops the play
  const wasNight = nightKey();
  const before = skyNow();
  simTime = date && Number.isFinite(date.getTime()) ? date : null;
  if (state.lockView) holdView(before, skyNow());
  solarKey = '';
  updateSolar();
  if (timeSorted()) renderTargets();
  // The When chart moves to another night, or just moves its marker.
  // (A mosaic's meridian note depends on the time too: redrawn unless playing.)
  const t = editorOpen && selected();
  if (t) {
    if (nightKey() !== wasNight || (!fromPlay && t.cols * t.rows > 1)) renderEditor();
    else moveNightMarker();
  }
  if (infoOpen() && !(t && infoObj?.target === t)) {
    if (nightKey() !== wasNight) renderInfo(); else moveNightMarker();
  }
}
// Lock view to Horizon (time bar): the view keeps pointing at the same altitude and
// azimuth from the rig's site as the time changes, so the sky drifts across it
// as it would past a fixed camera, instead of the view following the stars.
function holdView(before, after) {
  const rig = activeRig();
  if (!aladin || !hasSite(rig) || before.getTime() === after.getTime()) return;
  const [ra, dec] = aladin.getRaDec();
  const p = fromJ2000(ra, dec, before);
  const { alt, az } = altAz(p.ra, p.dec, rig.lat, rig.lon, before);
  const q = raDecAt(alt, az, rig.lat, rig.lon, after);
  const j = toJ2000(q.ra, q.dec, after);
  ignoreMovesUntil = Date.now() + 100;   // the sky moving on isn't a drag: an unlocked target stays where it is
  aladin.gotoRaDec(j.ra, j.dec);
}
function showLockView() {
  const site = hasSite(activeRig());
  const horizon = !!state.lockView && site;
  const b = $('#time-lock-horizon');
  b.disabled = !site;
  b.title = site
    ? 'The view keeps pointing the same way from the rig’s site while the time changes, and the sky moves past (best with As seen from the rig)'
    : 'Needs the rig’s latitude and longitude (rig settings)';
  b.setAttribute('aria-pressed', String(horizon));
  $('#time-lock-target').setAttribute('aria-pressed', String(!horizon));
}
// The night (its starting noon, in the rig's zone) holding a moment at the active rig.
const nightOf = (date, rig = activeRig()) => siteNoon(date, rigZone(rig));
const nightKey = () => `${nightOf(skyNow()).getTime()}|${activeRig()?.id}`;
// Step by minutes. Leaving now by a whole day in daylight jumps to the middle of
// that night's darkness, since a daytime sky is rarely what's wanted.
function stepSkyTime(minutes) {
  let d = new Date(skyNow().getTime() + minutes * 60000);
  if (!simTime && Math.abs(minutes) >= 1440) {
    const n = barNight(d);
    if (n?.sunset && n?.sunrise && (d < n.sunset || d > n.sunrise)) d = n.mid;
  }
  setSkyTime(d);
}
// The night of a moment for the time bar: sunset and sunrise at the active
// rig's site, darkness for shading, and the middle of the dark (cached).
const barNights = new Map();
function barNight(date) {
  const rig = activeRig();
  const noon = nightOf(date, rig);
  const site = hasSite(rig);
  const key = `${noon.getTime()}|${site ? `${rig.lat},${rig.lon}` : ''}`;
  if (!barNights.has(key)) {
    if (barNights.size > 40) barNights.clear();
    let night = { noon, t0: noon.getTime(), t1: noon.getTime() + 86400000, samples: null };
    if (site) {
      const samples = nightSamples({ ra: 0, dec: 0, lat: rig.lat, lon: rig.lon, noon, step: 10 });
      const n = nightSummary(samples);
      const t0 = n.sunset ? n.sunset.getTime() - 3600000 : night.t0;
      const t1 = n.sunrise ? n.sunrise.getTime() + 3600000 : night.t1;
      const mid = n.darkStart && n.darkEnd ? new Date((n.darkStart.getTime() + n.darkEnd.getTime()) / 2)
        : n.sunset && n.sunrise ? new Date((n.sunset.getTime() + n.sunrise.getTime()) / 2) : new Date(noon.getTime() + 12 * 3600000);
      night = { noon, t0, t1, samples: samples.filter((p) => p.time >= t0 && p.time <= t1), sunset: n.sunset, sunrise: n.sunrise, mid };
    }
    barNights.set(key, night);
  }
  return barNights.get(key);
}
let barShadeKey = '';
let sliding = false;   // the time slider is being dragged
function renderTimeBar() {
  const pill = $('#time-pill');
  if (!pill) return;
  const now = skyNow();
  const tz = viewZone();
  const rig = activeRig();
  pill.classList.toggle('simulated', !!simTime);
  $('#time-back').hidden = !simTime;
  pill.querySelector('.time-label').textContent = simTime ? `${hhmm(now, tz)}, ${dayText(now, tz)}` : `Now ${hhmm(now, tz)}`;
  pill.title = simTime
    ? `The sky, the solar system and the When charts are shown for ${whenText(now)}, not now. Click to change it.`
    : `The sky is shown for now. Click to pick another time or night.`;
  if ($('#time-panel').hidden) return;
  showLockView();
  const p = zoneParts(now, tz);
  const pad = (v) => String(v).padStart(2, '0');
  const dateIn = $('#time-date');
  const timeIn = $('#time-time');
  if (document.activeElement !== dateIn) dateIn.value = `${p.y}-${pad(p.m)}-${pad(p.d)}`;
  if (document.activeElement !== timeIn) timeIn.value = `${pad(p.h)}:${pad(p.min)}`;
  $('#time-zone').textContent = tz === HOME_ZONE ? '' : `${rig?.name ?? 'The rig'}’s time: ${zoneLabel(tz)}`;
  const night = barNight(now);
  const slider = $('#time-slider');
  if (!sliding) {   // the same night for the whole of a drag
    slider.dataset.t0 = night.t0;
    slider.dataset.t1 = night.t1;
  }
  const f = (now.getTime() - night.t0) / (night.t1 - night.t0);
  slider.value = String(Math.round(Math.max(0, Math.min(1, f)) * 1000));
  $('#time-night-label').textContent = hasSite(rig)
    ? `Night of ${dayText(night.noon, tz)}${night.sunset ? `: sunset ${hhmm(night.sunset, tz)}` : ''}${night.sunrise ? `, sunrise ${hhmm(night.sunrise, tz)}` : ''}`
    : `${dayText(night.noon, tz)}, noon to noon (add ${rig?.name ?? 'the rig'}’s site for sunset and darkness)`;
  // Darkness under the slider, and every other hour, redrawn only for a new night.
  const key = `${night.t0}|${night.t1}|${tz}`;
  if (key === barShadeKey) return;
  barShadeKey = key;
  const span = night.t1 - night.t0;
  const shade = { day: 0.34, civil: 0.24, nautical: 0.15, astro: 0.07, night: 0 };
  const stops = (night.samples ?? []).map((s) => `rgb(150 175 220 / ${shade[darkness(s.sun)]}) ${(((s.time - night.t0) / span) * 100).toFixed(1)}%`);
  $('#time-shade').style.background = stops.length > 1 ? `linear-gradient(to right, ${stops.join(', ')})` : '';
  const ticks = [];
  for (let h = Math.ceil(night.t0 / 900000) * 900000; h <= night.t1; h += 900000) {
    const q = zoneParts(new Date(h), tz);
    if (q.min !== 0 || q.h % 2) continue;
    ticks.push(el('span', { style: `left:${(((h - night.t0) / span) * 100).toFixed(1)}%` }, pad(q.h)));
  }
  $('#time-ticks').replaceChildren(...ticks);
}
// Play: the sky time runs on through the night, at an hour of sky time a
// second by default, until the night's end (an hour after sunrise). The view
// stays on the same stars, so targets rise and set past the horizon views;
// with the view locked it stays on the same place in the rig's sky instead.
const PLAY_SPEEDS = [0.25, 1, 3];   // hours of sky time per second
let playSpeed = 1;
let playing = null;                 // { last, raf } while playing
function playStop() {
  if (!playing) return;
  cancelAnimationFrame(playing.raf);
  playing = null;
  if (editorOpen && selected()) renderEditor();
  $('#time-play').classList.remove('playing');
  $('#time-play').setAttribute('aria-label', 'Play the night');
}
function playStart() {
  // From the sky time, or from sunset when that's before the night (or the night is over).
  let night = barNight(skyNow());
  let t = skyNow().getTime();
  if (t >= night.t1 - 60000) { night = barNight(new Date(night.noon.getTime() + 86400000 + 60000)); t = night.t0; }
  if (t < night.t0) t = night.t0;
  const end = night.t1;
  setSkyTime(new Date(t));
  playing = { last: performance.now(), raf: 0, t, end, shown: 0 };
  $('#time-play').classList.add('playing');
  $('#time-play').setAttribute('aria-label', 'Pause');
  const step = (now) => {
    if (!playing) return;
    playing.t += (now - playing.last) * playSpeed * 3600;   // ms of sky time
    playing.last = now;
    const done = playing.t >= playing.end;
    // Redraw about 20 times a second: smooth enough, and light on the sky view.
    if (done || now - playing.shown > 50) {
      playing.shown = now;
      setSkyTime(new Date(Math.min(playing.t, playing.end)), true);
    }
    if (done) { playStop(); return; }
    playing.raf = requestAnimationFrame(step);
  };
  playing.raf = requestAnimationFrame(step);
}
const speedText = (h) => (h < 1 ? `${Math.round(h * 60)} min/s` : `${h} h/s`);

function setupTimeBar() {
  $('#time-play').addEventListener('click', () => (playing ? playStop() : playStart()));
  const lockTo = (horizon) => { state.lockView = horizon; save(); showLockView(); };
  $('#time-lock-target').addEventListener('click', () => lockTo(false));
  $('#time-lock-horizon').addEventListener('click', () => lockTo(true));
  showLockView();
  const speed = $('#time-speed');
  speed.addEventListener('click', () => {
    playSpeed = PLAY_SPEEDS[(PLAY_SPEEDS.indexOf(playSpeed) + 1) % PLAY_SPEEDS.length];
    speed.textContent = speedText(playSpeed);
  });
  const pill = $('#time-pill');
  const panel = $('#time-panel');
  const open = (on) => {
    panel.hidden = !on;
    pill.setAttribute('aria-expanded', String(on));
    barShadeKey = '';
    renderTimeBar();
  };
  pill.addEventListener('click', () => open(panel.hidden));
  $('#time-close').addEventListener('click', () => open(false));
  $('#time-back').addEventListener('click', () => setSkyTime(null));
  $('#time-now').addEventListener('click', () => setSkyTime(null));
  for (const b of panel.querySelectorAll('[data-step]')) b.addEventListener('click', () => stepSkyTime(Number(b.dataset.step)));
  const fromInputs = () => {
    const [y, m, d] = $('#time-date').value.split('-').map(Number);
    const [h, min] = $('#time-time').value.split(':').map(Number);
    if (![y, m, d, h, min].every(Number.isFinite)) return;
    setSkyTime(zonedTime(y, m, d, h, min, viewZone()));
  };
  $('#time-date').addEventListener('change', fromInputs);
  $('#time-time').addEventListener('change', fromInputs);
  const slider = $('#time-slider');
  const STEP = 300000;   // five minutes
  const slideTo = (time) => {
    const t0 = Number(slider.dataset.t0);
    const t1 = Number(slider.dataset.t1);
    // To the nearest five minutes, and never on into the next night.
    setSkyTime(new Date(Math.max(t0, Math.min(t1 - 60000, Math.round(time / STEP) * STEP))));
  };
  const slideShare = (f) => slideTo(Number(slider.dataset.t0) + f * (Number(slider.dataset.t1) - Number(slider.dataset.t0)));
  slider.addEventListener('input', () => slideShare(Number(slider.value) / 1000));
  // The arrow keys go five minutes at a time (a step of the slider is less, and would round back).
  slider.addEventListener('blur', () => slider.classList.remove('by-pointer'));
  slider.addEventListener('keydown', (e) => {
    slider.classList.remove('by-pointer');
    const by = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key];
    if (!by) return;
    e.preventDefault();
    slideTo(skyNow().getTime() + by * STEP);
  });
  // Dragging is done here, not by the browser's own slider, whose handle could
  // stay stuck to the mouse after letting go. The handle is thin, so a press
  // near it takes hold of it; anywhere else it jumps to the press.
  const track = slider.parentElement;
  const HANDLE = 6;
  let grab = null;   // { id, off }: the pointer, and how far from the handle's middle it took hold
  const shareAt = (x) => { const r = track.getBoundingClientRect(); return Math.max(0, Math.min(1, (x - r.left - HANDLE / 2) / (r.width - HANDLE))); };
  track.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !e.isPrimary) return;
    const r = track.getBoundingClientRect();
    const off = e.clientX - (r.left + HANDLE / 2 + (Number(slider.value) / 1000) * (r.width - HANDLE));
    const near = Math.abs(off) <= (e.pointerType === 'mouse' ? 8 : 18);
    grab = { id: e.pointerId, off: near ? off : 0 };
    sliding = true;
    playStop();
    slider.classList.add('by-pointer');   // no keyboard outline until a key is used
    slider.focus({ preventScroll: true });
    try { track.setPointerCapture(e.pointerId); } catch { /* the window's own events still end it */ }
    if (!near) slideShare(shareAt(e.clientX));
  });
  track.addEventListener('mousedown', (e) => e.preventDefault());   // no text selecting or dragging instead
  const letGo = (e) => {
    if (!grab || (e.pointerId !== undefined && e.pointerId !== grab.id)) return;
    grab = null;
    sliding = false;
    barShadeKey = '';
    renderTimeBar();
  };
  window.addEventListener('pointermove', (e) => {
    if (!grab || e.pointerId !== grab.id) return;
    if (!e.buttons) { letGo(e); return; }   // let go where this page couldn't see it
    slideShare(shareAt(e.clientX - grab.off));
  }, true);
  window.addEventListener('pointerup', letGo, true);
  window.addEventListener('pointercancel', letGo, true);
  track.addEventListener('lostpointercapture', letGo);
  window.addEventListener('blur', letGo);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden) open(false); });
}

// How far to keep targets from the Moon (Sky view setting): degrees at full
// Moon, and days either side of full when that has halved. 0 degrees: off.
const DEFAULT_KEEP = { distance: 120, width: 14 };
function moonKeep() {
  const k = state.moonKeep ?? {};
  const distance = Number.isFinite(k.distance) ? Math.max(0, Math.min(180, k.distance)) : DEFAULT_KEEP.distance;
  const width = Number.isFinite(k.width) ? Math.max(1, Math.min(14, k.width)) : DEFAULT_KEEP.width;
  return { distance, width };
}
const keepText = (date) => {
  const k = moonKeep();
  return state.layers?.moonkeep && k.distance > 0 ? Math.round(keepAway(date, k)) : null;
};
function setupMoonKeep() {
  const dist = $('#moon-keep-dist');
  const width = $('#moon-keep-width');
  const k = moonKeep();
  dist.value = String(k.distance);
  width.value = String(k.width);
  const apply = () => {
    const d = Number(dist.value);
    const w = Number(width.value);
    state.moonKeep = { distance: Number.isFinite(d) && dist.value !== '' ? d : DEFAULT_KEEP.distance, width: Number.isFinite(w) && w >= 1 ? w : DEFAULT_KEEP.width };
    save();
    updateSolar();
    const t = selected();
    if (t && editorOpen) renderEditor();
  };
  dist.addEventListener('change', apply);
  width.addEventListener('change', apply);
}

// The card for a clicked Moon or planet: facts for the time it's drawn at,
// and no Add button (they move against the stars).
const SOLAR_WIKI = { sun: 'Sun', moon: 'Moon', mercury: 'Mercury_(planet)', venus: 'Venus', mars: 'Mars', jupiter: 'Jupiter', saturn: 'Saturn', uranus: 'Uranus', neptune: 'Neptune' };
function solarCard(id) {
  const { date } = solarTime();
  const rig = activeRig();
  const site = hasSite(rig) ? { lat: rig.lat, lon: rig.lon } : null;
  const b = id === 'moon' ? moonOnSky(date, site) : id === 'sun' ? sunOnSky(date) : planetPosition(id, date);
  const pct = Math.round(b.lit * 100);
  const when = whenText(date);
  const info = id === 'sun' ? {
    type: 'The star at the centre of the solar system. Never point a telescope or camera at it without a proper solar filter',
    size: `${(b.radius * 120).toFixed(1)}′ across`,
    distance: `${(b.dist / 1e6).toFixed(1)} million km`,
  } : id === 'moon' ? {
    type: 'The earth’s moon',
    phase: `${pct}% lit, ${moonWaxing(date) ? 'waxing' : 'waning'}`,
    size: `${(b.radius * 120).toFixed(0)}′ across`,
    distance: `${(Math.round(b.dist / 1000) * 1000).toLocaleString()} km`,
    keep: keepText(date) != null ? `${keepText(date)}° (${moonKeep().distance}° at full Moon, half ${moonKeep().width} days either side)` : null,
  } : {
    type: 'Planet',
    phase: ['mercury', 'venus', 'mars'].includes(id) ? `${pct}% lit` : null,
    mag: `${magText(b.mag)}${id === 'saturn' ? ' (globe; the rings add more)' : ''}`,
    size: `${b.size.toFixed(1)}″ across`,
    distance: `${b.distAu.toFixed(2)} AU (${Math.round(b.distAu * 149.6)} million km)`,
  };
  showFound({
    name: b.name, desig: b.name, ra: b.ra, dec: b.dec, solar: id,
    info: { ...info, when, aka: [], links: [{ label: 'Wikipedia', href: `https://en.wikipedia.org/wiki/${SOLAR_WIKI[id]}` }] },
  });
}

// ---- when to shoot ---------------------------------------------------------
// The target's altitude through a night at its rig's site, with darkness, the
// moon and the meridian, and how many such nights the exposures need.
let nightMarker = null; // the When chart's sky-time marker: { line, x, t0, t1 }
const DEFAULT_MIN_ALT = 30;
const SVG_NS = 'http://www.w3.org/2000/svg';
function svg(tag, attrs = {}, text) {
  const n = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text != null) n.textContent = text;
  return n;
}
const fmtHours = (h) => { const m = Math.round(h * 60); return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`; };

// "London time", from the computer's time zone (Europe/London).
function zoneName() {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    const place = zone.split('/').pop().replace(/_/g, ' ');
    return place && place !== 'UTC' ? `${place} time` : 'UTC';
  } catch { return ''; }
}

// Seconds of light frames a target needs in all (every panel): what the nights must hold.
const targetSeconds = (t, rig) => sequenceSeconds((isSa(rig) ? firstLight(t.seqs) : t.seqs).filter((q) => q.type === 'Light')) * t.cols * t.rows;

function renderNight(t, rig) {
  const chart = $('#night-chart');
  const site = hasSite(rig);
  $('#night-nosite').hidden = site;
  if (!site) $('#night-nosite-text').textContent = `${rig?.name ?? 'This target’s rig'} has no site yet: add its latitude and longitude to see when this target is up, with darkness and the moon.`;
  chart.hidden = !site;
  $('#season').hidden = !site;
  nightMarker = null;
  $('#night-summary').hidden = !site;
  $('.night-nav').hidden = !site;
  const tz = rigZone(rig);
  $('#night-zone').textContent = site ? (tz === HOME_ZONE ? zoneName() || 'your time' : zoneLabel(tz)) : '';
  $('#night-zone').title = site ? `${tz.replace(/_/g, ' ')}, ${utcText(tz)}${validZone(rig.tz) ? '' : ' (from the rig’s site; change it in the rig’s settings)'}` : '';
  if (!site) return;
  // The night holding the sky time (now, or the time bar's).
  const noon = siteNoon(skyNow(), tz);
  const tonight = noon.getTime() === siteNoon(new Date(), tz).getTime();
  $('#night-date').textContent = tonight ? 'Tonight' : dayText(noon, tz);
  $('#night-tonight').hidden = tonight;
  const minAlt = Number.isFinite(rig.minAlt) ? rig.minAlt : DEFAULT_MIN_ALT;
  const samples = nightSamples({ ra: t.ra, dec: t.dec, lat: rig.lat, lon: rig.lon, noon, step: 5 });
  const horizon = rig.horizon?.points ?? null;
  const n = nightSummary(samples, { minAlt, horizon });

  // Show from an hour before sunset to an hour after sunrise (all day and
  // night where the sun doesn't set or rise).
  const t0 = n.sunset ? n.sunset.getTime() - 3600000 : samples[0].time.getTime();
  const t1 = n.sunrise ? n.sunrise.getTime() + 3600000 : samples.at(-1).time.getTime();
  const shown = samples.filter((p) => p.time >= t0 && p.time <= t1);
  const W = 400; const H = 150; const L = 26; const R = 6; const T = 8; const B = 20;
  const x = (time) => L + ((time - t0) / (t1 - t0)) * (W - L - R);
  const y = (alt) => T + (1 - Math.max(0, Math.min(90, alt)) / 90) * (H - T - B);
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', class: 'night-svg' });

  // Darkness bands, darker as the sun goes down.
  const shade = { day: 0.16, civil: 0.11, nautical: 0.07, astro: 0.035, night: 0 };
  let runStart = 0;
  for (let i = 1; i <= shown.length; i++) {
    const level = darkness(shown[runStart].sun);
    if (i < shown.length && darkness(shown[i].sun) === level) continue;
    const a = x(shown[runStart].time); const b = x(shown[Math.min(i, shown.length - 1)].time);
    if (shade[level]) root.append(svg('rect', { x: a, y: T, width: Math.max(0, b - a), height: H - T - B, class: 'band', 'fill-opacity': shade[level] }));
    runStart = i;
  }
  // Altitude grid and hour ticks.
  for (const alt of [0, 30, 60, 90]) {
    root.append(svg('line', { x1: L, x2: W - R, y1: y(alt), y2: y(alt), class: 'grid' }));
    root.append(svg('text', { x: L - 4, y: y(alt) + 3.5, class: 'axis', 'text-anchor': 'end' }, `${alt}°`));
  }
  // Every other whole hour in the rig's time (zones can be half or quarter hours off UTC).
  for (let h = Math.ceil(t0 / 900000) * 900000; h <= t1; h += 900000) {
    const p = zoneParts(new Date(h), tz);
    if (p.min !== 0 || p.h % 2) continue;
    root.append(svg('line', { x1: x(h), x2: x(h), y1: H - B, y2: H - B + 3, class: 'grid' }));
    root.append(svg('text', { x: x(h), y: H - 6, class: 'axis', 'text-anchor': 'middle' }, String(p.h).padStart(2, '0')));
  }
  // Lowest altitude, or the site's own horizon in the target's direction where that's higher.
  if (horizon) {
    root.append(svg('path', { d: shown.map((p, i) => `${i ? 'L' : 'M'}${x(p.time).toFixed(1)},${y(floorAt(p, minAlt, horizon)).toFixed(1)}`).join(''), class: 'min-alt' }));
  } else {
    root.append(svg('line', { x1: L, x2: W - R, y1: y(minAlt), y2: y(minAlt), class: 'min-alt' }));
  }
  // The meridian (an ASIAIR or N.I.N.A. meridian flip happens around then).
  if (n.meridian && n.meridian.time >= t0 && n.meridian.time <= t1) {
    const mx = x(n.meridian.time);
    root.append(svg('line', { x1: mx, x2: mx, y1: T, y2: H - B, class: 'meridian' }));
    root.append(svg('text', { x: mx + 3, y: T + 9, class: 'axis' }, 'meridian'));
  }
  const path = (pts, key) => pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.time).toFixed(1)},${y(p[key]).toFixed(1)}`).join('');
  root.append(svg('path', { d: path(shown, 'moon'), class: 'moon-line' }));
  // A mosaic: a thin line for each panel, so the ones that drop first show.
  const nPanels = t.cols * t.rows;
  const panels = nPanels > 1
    ? orderPanels(mosaicPanels({ centre: t, pa: targetPa(t), cols: t.cols, rows: t.rows, overlap: t.overlap, fov: rigFov(rig) }), t.order, targetPa(t))
    : [];
  for (const p of panels) {
    const pts = shown.map((s) => ({ time: s.time, alt: altAz(p.ra, p.dec, rig.lat, rig.lon, s.time).alt }));
    root.append(svg('path', { d: path(pts, 'alt'), class: 'panel-line' }));
  }
  root.append(svg('path', { d: path(shown, 'alt'), class: 'alt-line' }));
  // The part of the curve that counts: above the lowest altitude, in the dark.
  const limit = n.neverDark ? -12 : -18;
  let seg = [];
  const flush = () => { if (seg.length > 1) root.append(svg('path', { d: path(seg, 'alt'), class: 'alt-usable' })); seg = []; };
  for (const p of shown) { if (p.sun < limit && p.alt >= floorAt(p, minAlt, horizon)) seg.push(p); else flush(); }
  flush();
  // The sky time (now, or the time bar's), when it falls in what's shown.
  const mark = svg('line', { y1: T, y2: H - B, class: 'sky-time' });
  root.append(mark);
  nightMarker = { line: mark, x, t0, t1 };
  moveNightMarker();
  // Hover: time and altitude under the pointer (the sky follows); a click keeps that time.
  const cursor = svg('line', { y1: T, y2: H - B, class: 'cursor', visibility: 'hidden' });
  const readout = svg('text', { y: T + 9, class: 'axis readout', visibility: 'hidden' });
  root.append(cursor, readout);
  const under = (e) => {
    const box = root.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    const time = t0 + ((px - L) / (W - L - R)) * (t1 - t0);
    return shown.reduce((a, b) => (Math.abs(b.time - time) < Math.abs(a.time - time) ? b : a));
  };
  root.addEventListener('click', (e) => { solarHover = null; setSkyTime(under(e).time); });
  root.addEventListener('pointermove', (e) => {
    const p = under(e);
    const cx = x(p.time);
    cursor.setAttribute('x1', cx); cursor.setAttribute('x2', cx); cursor.setAttribute('visibility', 'visible');
    readout.textContent = `${hhmm(p.time)} · ${Math.round(p.alt)}°${p.moon > 0 ? ` · moon ${Math.round(p.moon)}°` : ''}`;
    const right = cx > W * 0.6;
    readout.setAttribute('x', right ? cx - 4 : cx + 4);
    readout.setAttribute('text-anchor', right ? 'end' : 'start');
    readout.setAttribute('y', H - B - 6);
    readout.setAttribute('visibility', 'visible');
    if (solarHover?.getTime() !== p.time.getTime()) { solarHover = p.time; updateSolar(); }
  });
  root.addEventListener('pointerleave', () => {
    cursor.setAttribute('visibility', 'hidden'); readout.setAttribute('visibility', 'hidden');
    solarHover = null; updateSolar();
  });
  root.setAttribute('aria-label', `Altitude of ${t.name} through the night`);
  chart.replaceChildren(root, el('div', { class: 'night-key' },
    el('span', { class: 'k-alt' }, t.name), panels.length ? el('span', { class: 'k-panel' }, 'Each panel') : '',
    el('span', { class: 'k-moon' }, 'Moon'), el('span', { class: 'k-min' }, horizon ? `Lowest ${minAlt}° or your horizon` : `Lowest ${minAlt}°`)));

  // In words.
  const lines = [];
  const darkWord = n.neverDark ? 'in nautical darkness (it never gets fully dark)' : 'in the dark';
  const above = horizon ? `${minAlt}° and your horizon` : `${minAlt}°`;
  if (n.usableHours > 0) {
    // With a horizon the time can come in pieces (behind a tree, then out again): the hours are the total.
    lines.push(`Above ${above} ${darkWord} ${hhmm(n.usableStart)}–${hhmm(n.usableEnd)}: ${fmtHours(n.usableHours)}.`);
  } else {
    lines.push(`Not above ${above} ${darkWord} this night${n.best ? ` (highest ${Math.round(n.best.alt)}° in the dark)` : ''}.`);
  }
  if (n.meridian && n.meridian.alt > 0) lines.push(`On the meridian at ${hhmm(n.meridian.time)}, ${Math.round(n.meridian.alt)}° up.`);
  // Moon: phase, how far from the target, when it's up in the dark.
  const mid = n.darkStart && n.darkEnd ? new Date((n.darkStart.getTime() + n.darkEnd.getTime()) / 2) : new Date(noon.getTime() + 12 * 3600000);
  const lit = Math.round(moonIllumination(mid) * 100);
  const m = moonPosition(mid);
  const away = Math.round(separation(m.ra, m.dec, t.ra, t.dec));
  updateSolar();
  const moonUp = crossings(shown, 'moon', 0);
  const darkMoon = shown.filter((p) => p.sun < limit);
  const upInDark = darkMoon.filter((p) => p.moon > 0).length / Math.max(1, darkMoon.length);
  let moonText = `Moon ${lit}% lit (${moonWaxing(mid) ? 'waxing' : 'waning'}), ${away}° from the target`;
  const keepDeg = keepText(mid);
  if (keepDeg != null) moonText += away < keepDeg ? ` (inside the ${keepDeg}° keep-away)` : ` (outside the ${keepDeg}° keep-away)`;
  if (lit < 3 || upInDark === 0) moonText += ', not in the dark sky.';
  else if (upInDark > 0.97) moonText += ', up all night.';
  else if (moonUp.up[0] && (!moonUp.down[0] || moonUp.up[0] < moonUp.down[0])) moonText += `, rises ${hhmm(moonUp.up[0])}.`;
  else if (moonUp.down[0]) moonText += `, sets ${hhmm(moonUp.down[0])}.`;
  else moonText += '.';
  lines.push(moonText);
  const need = targetSeconds(t, rig) / 3600;
  // What's still to do, when the monitor has sent what's been captured.
  const pr = panelProgress(t, rig);
  const left = pr?.need ? need * Math.max(0, 1 - pr.done / pr.need) : need;
  if (need > 0) {
    const still = left < need - 1e-6 ? ` (${left > 0 ? `${fmtHours(left)} still to do` : 'all captured'})` : '';
    const like = n.usableHours > 0 && left > 0 ? Math.ceil(left / n.usableHours - 0.05) : null;
    lines.push(`The exposures take ${fmtHours(need)}${still}${like ? `: ${like <= 1 ? 'one night like this' : `about ${like} nights like this`}` : ''}.`);
    if (left > 0 && like !== 1) lines.push(finishText({ t, rig, noon, minAlt, horizon, left, tonight, tz }));
  }
  // A mosaic shot panel after panel: does any panel cross the meridian part-way
  // through (a meridian flip in the middle of it)? Target Scheduler picks its
  // own panels, so this is for the other rigs.
  if (panels.length && need > 0 && !isNina(rig)) {
    const meridianNote = panelMeridianNote({ t, rig, panels, noon, n, t0, t1, tz });
    if (meridianNote) lines.push(meridianNote);
  }
  $('#night-summary').replaceChildren(...lines.flatMap((l, i) => (i ? [el('br'), l] : [l])));
  renderSeason(t, rig, noon, minAlt, horizon, tz);
}

// ---- compare rigs ------------------------------------------------------------
// Every rig's frame on the selected target, and the panels each would need for
// the same patch of sky as this target's mosaic.
function renderCompare(t, rig) {
  const btn = $('#compare-rigs');
  const list = $('#compare-list');
  const others = state.rigs.filter((r) => r.id !== t.rigId);
  btn.hidden = !others.length || !rig;
  if (!others.length || !rig) comparing = false;
  btn.classList.toggle('on', comparing);
  btn.setAttribute('aria-pressed', String(comparing));
  list.hidden = !comparing;
  if (!comparing) return;
  const area = mosaicExtent({ cols: t.cols, rows: t.rows, overlap: t.overlap, fov: rigFov(rig) });
  const row = (r) => {
    const f = rigFov(r);
    const own = r.id === rig.id;
    const { cols, rows } = panelsToCover(area, f, t.overlap);
    const fits = cols * rows === 1 ? 'fits in one frame' : `needs ${cols}×${rows} (${cols * rows} panels)`;
    const what = own ? (t.cols * t.rows > 1 ? `this target’s ${t.cols}×${t.rows}` : 'this target’s rig') : fits;
    return el('li', {}, el('span', { class: 'swatch', style: `background:${r.color}` }), `${r.name} · ${fmtDeg(f.width)} × ${fmtDeg(f.height)} · ${what}`);
  };
  list.replaceChildren(
    el('ul', {}, row(rig), ...others.map(row)),
    el('p', { class: 'hint' }, `Each rig’s frame is drawn on the sky at this target’s angle. Panels are for the same patch of sky (${fmtDeg(area.width)} × ${fmtDeg(area.height)}) at ${Math.round(t.overlap * 100)}% overlap.`),
  );
}
// Zoom out enough to see the widest rig's frame.
function frameCompare(t) {
  const sizes = state.rigs.map((r) => rigFov(r)).map((f) => Math.max(f.width, f.height));
  const rig = rigById(t.rigId);
  const own = rig ? mosaicExtent({ cols: t.cols, rows: t.rows, overlap: t.overlap, fov: rigFov(rig) }) : { width: 0, height: 0 };
  const widest = Math.max(...sizes, own.width, own.height);
  aladin.gotoRaDec(t.ra, t.dec);
  aladin.setFoV(Math.min(180, widest * 1.4));
}

// ---- share link ---------------------------------------------------------------
// A link that opens the planner with this target added: name, place, mosaic,
// angle and the frame size it was planned with. Nothing else goes with it.
async function shareTarget() {
  const t = selected();
  const rig = t && rigById(t.rigId);
  if (!t || !rig) return;
  const url = `${location.origin}${location.pathname}${shareHash(t, targetAngle(t), rigFov(rig))}`;
  const btn = $('#target-share');
  try {
    await navigator.clipboard.writeText(url);
    btn.textContent = 'Copied';
    setTimeout(() => { btn.textContent = 'Share'; }, 2000);
  } catch {
    tell('Link to this target', url);
  }
}
async function shareFromAddress() {
  const r = readShare(location.hash);
  if (!/[#&]share=/.test(location.hash)) return;
  history.replaceState(null, '', location.pathname + location.search);
  if (!r) { tell('Couldn’t read the link', 'The shared link looks damaged. Ask for it to be copied again.'); return; }
  const rig = activeRig();
  if (!rig) { tell('Add a rig first', `The link is for ${r.name}. Add your rig, then open the link again.`); return; }
  // Keep the same patch of sky with this rig's frame, if it's a different size.
  const f = rigFov(rig);
  let { cols, rows } = r;
  let sizeNote = '';
  if (r.fov && (Math.abs(f.width / r.fov.width - 1) > 0.05 || Math.abs(f.height / r.fov.height - 1) > 0.05)) {
    const area = mosaicExtent({ cols: r.cols, rows: r.rows, overlap: r.overlap, fov: r.fov });
    ({ cols, rows } = panelsToCover(area, f, r.overlap));
    if (cols !== r.cols || rows !== r.rows) {
      const takes = cols * rows === 1 ? 'fits in one frame' : `takes ${cols}×${rows}`;
      sizeNote = ` It was planned with a ${fmtDeg(r.fov.width)} × ${fmtDeg(r.fov.height)} frame${r.cols * r.rows > 1 ? ` as ${r.cols}×${r.rows}` : ''}; with ${rig.name}’s frame the same sky ${takes}.`;
    }
  }
  const mosaic = cols * rows > 1 ? `, a ${cols}×${rows} mosaic` : '';
  const ok = await askUser({
    title: `Add ${r.name}?`,
    text: `A shared target: ${r.name}${mosaic} at angle ${r.angle}°, for ${rig.name}.${sizeNote}`,
    ok: 'Add target',
  });
  if (!ok) return;
  addTarget(r.name, r.ra, r.dec);
  const t = selected();
  if (!t) return;
  Object.assign(t, { cols, rows, overlap: r.overlap, pa: r.angle, useRigAngle: false });
  changed();
  frameTarget(t);
}

// Nights to finish: every clear night from the one shown, skipping nights too
// short to bother with and, with the Moon keep-away on, nights with the Moon
// up and too close. Weather can't be known, so it's the soonest it could be done.
let finishCache = { key: '', plan: null };
function finishText({ t, rig, noon, minAlt, horizon, left, tonight, tz }) {
  const keep = keepText(noon) != null ? moonKeep() : null;
  const key = [t.ra, t.dec, rig.lat, rig.lon, noon.getTime(), minAlt, rig.horizon?.name, horizon?.length, left.toFixed(3), keep?.distance, keep?.width].join('|');
  if (finishCache.key !== key) finishCache = { key, plan: finishPlan({ ra: t.ra, dec: t.dec, lat: rig.lat, lon: rig.lon, noon, minAlt, horizon, keep, needHours: left }) };
  const p = finishCache.plan;
  const from = tonight ? 'tonight' : 'this night';
  if (!p.done) {
    return `Not finished within four months of clear nights from ${from}: ${fmtHours(p.got)} of ${fmtHours(left)}${p.moonSkipped ? `, with ${p.moonSkipped} nights skipped for the Moon` : ''}.`;
  }
  const skipped = p.moonSkipped ? `, skipping ${p.moonSkipped} with the Moon too close` : '';
  return `Using every clear night from ${from}: done by about ${dayText(p.last, tz)} (${p.nights} nights${skipped}).`;
}

// Best months: usable hours on the night of the 15th of each month of the shown
// night's year, as a strip; clicking a month moves the sky time to that night.
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
let seasonCache = { key: '', months: null };
function renderSeason(t, rig, noon, minAlt, horizon, tz) {
  const box = $('#season');
  box.hidden = false;
  const { y: year, m: shownMonth } = zoneParts(noon, tz);
  const key = [t.ra, t.dec, rig.lat, rig.lon, tz, year, minAlt, rig.horizon?.name, horizon?.length].join('|');
  if (seasonCache.key !== key) seasonCache = { key, months: monthHours({ ra: t.ra, dec: t.dec, lat: rig.lat, lon: rig.lon, tz, year, minAlt, horizon }) };
  const months = seasonCache.months;
  const scale = Math.max(6, ...months.map((m) => m.hours));
  const above = horizon ? `${minAlt}° and your horizon` : `${minAlt}°`;
  const cells = months.map((m) => {
    const hours = m.hours >= 0.1 ? fmtHours(m.hours) : 'not up in the dark';
    const a = m.hours >= 0.1 ? 0.14 + 0.86 * Math.min(1, m.hours / scale) : 0;
    return el('button', {
      type: 'button', class: `season-cell${m.month === shownMonth ? ' shown' : ''}`,
      style: a ? `background: rgb(59 179 161 / ${a.toFixed(2)})` : '',
      title: `${MONTH_NAMES[m.month - 1]} ${year}: ${hours} on the 15th. Click to see that night`,
      'aria-label': `${MONTH_NAMES[m.month - 1]}: ${hours}`,
      onclick: () => setSkyTime(m.start && m.end ? new Date((m.start.getTime() + m.end.getTime()) / 2) : new Date(m.noon.getTime() + 12 * 3600000)),
    });
  });
  const best = bestMonths(months);
  box.replaceChildren(
    el('div', { class: 'season-label' }, `Dark hours above ${above}, mid-month ${year}`),
    el('div', { class: 'season-strip' }, ...cells),
    el('div', { class: 'season-months', 'aria-hidden': 'true' }, ...MONTH_NAMES.map((n) => el('span', {}, n[0]))),
    el('p', { class: 'hint season-text' }, best ? `Best ${best.text}. Click a month to see that night.` : `Not above ${above} in the dark at any time of year from this site.`),
  );
}

/**
 * The panels shot one after another from a start time (the sky time if picked
 * in this night, else when the target is first above its lowest altitude in the
 * dark), for this night only: which would have the meridian pass part-way through.
 */
function panelMeridianNote({ t, rig, panels, noon, n, t0, t1, tz }) {
  const perPanel = (targetSeconds(t, rig) / panels.length) * 1000;
  if (!(perPanel > 0)) return null;
  const picked = simTime && simTime.getTime() >= t0 && simTime.getTime() <= t1;
  const start = picked ? simTime.getTime() : n.usableStart?.getTime();
  if (!start) return null;
  const end = n.usableEnd && !picked ? n.usableEnd.getTime() : t1;
  const crossing = [];
  let shot = 0;
  for (const [i, p] of panels.entries()) {
    const from = start + i * perPanel;
    if (from >= end) break;
    shot++;
    const to = from + perPanel;
    // This panel's transit in the night.
    const ha = hourAngle(p.ra, rig.lon, noon);
    const transit = noon.getTime() + ((((-ha % 360) + 360) % 360) / 15.0411) * 3600000;
    if (transit > from + 60000 && transit < to - 60000) crossing.push({ i, p, transit, into: transit - from });
  }
  const name = (i, p) => `${i + 1} (${p.row}-${p.col})`;
  const from = `shooting the panels in order from ${hhmm(new Date(start), tz)}${picked ? ', the sky time' : ''}`;
  if (!crossing.length) return `No panel has the meridian pass part-way through it, ${from}${shot < panels.length ? ` (${shot} of ${panels.length} panels fit this night)` : ''}.`;
  const each = crossing.map((c) => `${name(c.i, c.p)} at ${hhmm(new Date(c.transit), tz)}, ${Math.round(c.into / 60000)} min in`);
  const list = each.length > 1 ? `panels ${each.slice(0, -1).join('; ')} and ${each.at(-1)}` : `panel ${each[0]}`;
  const tip = t.order === 'west' ? 'a different start time may avoid it' : 'a different start time or the West first order may avoid it';
  return `⚠ The meridian passes part-way through ${list}, ${from}. A flip mid-panel costs time: ${tip}.`;
}

function moveNightMarker() {
  if (!nightMarker) return;
  const { line, x, t0, t1 } = nightMarker;
  const t = skyNow().getTime();
  const inside = t >= t0 && t <= t1;
  line.setAttribute('visibility', inside ? 'visible' : 'hidden');
  if (inside) { line.setAttribute('x1', x(t)); line.setAttribute('x2', x(t)); }
  line.classList.toggle('simulated', !!simTime);
}

function setupNightChart() {
  $('#fit-object').addEventListener('click', fitToObject);
  // A night back or on: the sky time moves with it.
  $('#night-prev').addEventListener('click', () => stepSkyTime(-1440));
  $('#night-tonight').addEventListener('click', () => setSkyTime(null));
  $('#night-next').addEventListener('click', () => stepSkyTime(1440));
  $('#night-set-site').addEventListener('click', () => {
    const t = selected();
    if (!t) return;
    openRigForm(t.rigId);
    setTimeout(() => $('#rig-form').elements.lat.focus(), 50);
  });
}

// ---- night view ----------------------------------------------------------
// The whole page in shades of red, for use at the scope. Kept per browser
// (it's about this screen, not the plan).
const NIGHT_KEY = 'asiair-mosaic-planner.night';
function setNight(on) {
  document.documentElement.classList.toggle('night', on);
  $('#night-mode').setAttribute('aria-pressed', String(on));
  $('#settings-night').checked = on; // the apps have the switch in Settings instead
  try { localStorage.setItem(NIGHT_KEY, on ? '1' : ''); } catch { /* fine */ }
  // The Apple app darkens its own edges and hides the clock (apps before 1.2 don't know this and say no).
  plannerApp?.postMessage?.({ op: 'night', on })?.catch?.(() => {});
}
// The note at the foot of the side panel can be folded away; the browser remembers it.
const FOOT_KEY = 'asiair-mosaic-planner.foot-hidden';
function setupFootInfo() {
  const box = $('#foot-info');
  if (!box) return;
  try { if (localStorage.getItem(FOOT_KEY) === '1') box.open = false; } catch { /* fine */ }
  box.addEventListener('toggle', () => {
    try { localStorage.setItem(FOOT_KEY, box.open ? '' : '1'); } catch { /* fine */ }
  });
}
function setupNight() {
  let on = false;
  try { on = localStorage.getItem(NIGHT_KEY) === '1'; } catch { /* fine */ }
  setNight(on);
  $('#night-mode').addEventListener('click', () => setNight(!document.documentElement.classList.contains('night')));
  $('#settings-night').addEventListener('change', (e) => setNight(e.target.checked));
}

// ---- keeping rigs and targets safe ---------------------------------------
// A browser keeps them for this address only, and Safari deletes a site's data
// after 7 days without a visit unless the site is allowed to keep it. So: ask the
// browser to keep it (once there's something worth keeping), and show when it was
// last saved to a file, with a button to save a copy.
const BACKUP_KEY = 'asiair-mosaic-planner.backup';
let persistAsked = false;
function backupInfo() {
  try { return JSON.parse(localStorage.getItem(BACKUP_KEY) || '{}') || {}; } catch { return {}; }
}
function noteBackup(k) {
  try { localStorage.setItem(BACKUP_KEY, JSON.stringify({ ...backupInfo(), [k]: Date.now() })); } catch { /* fine */ }
}
function keepSafe() {
  if (inApp) return;
  if (state.targets.length) noteBackup('changedAt');
  if (!persistAsked && state.targets.length && navigator.storage?.persist) {
    persistAsked = true;
    navigator.storage.persisted().then((p) => p || navigator.storage.persist()).catch(() => {});
  }
  renderBackup();
}
function ago(ms) {
  const d = Math.floor(ms / 86400000);
  return d < 1 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`;
}
/** How an app keeps the plans, in a sentence (Settings). */
function appBackupText() {
  return appPlace === 'icloud'
    ? 'Backing up automatically to iCloud Drive (the Astro Target Planner folder), for your other devices too.'
    : appPlatform === 'android'
      ? 'Backing up automatically, and to your Google account with the rest of your phone.'
    : appPlatform === 'windows'
      ? 'Backing up automatically on this PC.'
    : appPlace === 'device'
      ? 'Backing up automatically on this device. Turn on iCloud Drive for this app to use your plans on your other devices.'
      : 'Your rigs and targets are backed up automatically.';
}
function openAppSettings() {
  $('#settings-backup-text').textContent = appBackupText();
  $('#settings-dialog').showModal();
}
// The Windows app replaced one that kept its plans in Edge's storage, which it can't read: say where they are
// until there are plans here.
const MOVED_TIP_KEY = 'asiair-mosaic-planner.moved-tip';
function renderMovedTip() {
  let seen = false;
  try { seen = !!localStorage.getItem(MOVED_TIP_KEY); } catch { /* show it */ }
  const fresh = !state.targets.length && state.rigs.length === 1 && state.rigs[0].name === 'Example rig';
  $('#moved-tip').hidden = !(inPlannerApp && appPlatform === 'windows' && appChecked && fresh && !seen);
}
function renderBackup() {
  renderMovedTip();
  const line = $('#backup-line');
  if (!line || inApp) return;
  const { savedAt, changedAt } = backupInfo();
  line.hidden = !state.targets.length;
  const auto = autoInfo.status;
  const stale = auto === 'ok' || inPlannerApp ? false : !savedAt || (changedAt && changedAt > savedAt);
  const btn = $('#auto-backup');
  btn.hidden = !autoBackupSupported() || inPlannerApp;
  if (inPlannerApp) {
    $('#backup-text').textContent = appBackupText();
  } else if (auto === 'ok') {
    $('#backup-text').textContent = `Backing up automatically to ${autoInfo.name}.`;
    btn.textContent = 'Stop';
    btn.title = 'Stop backing up automatically (the file stays where it is)';
  } else if (auto === 'needs-click' || auto === 'error') {
    $('#backup-text').textContent = auto === 'error'
      ? `Automatic backup couldn’t save to ${autoInfo.name}.`
      : `Automatic backup to ${autoInfo.name} is paused until you allow it.`;
    btn.textContent = auto === 'error' ? 'Try again' : 'Carry on';
    btn.title = 'Let the planner keep saving to that file (the browser asks first)';
  } else {
    $('#backup-text').textContent = savedAt
      ? `Backed up ${ago(Date.now() - savedAt)}${stale ? ', changed since: back up again' : ''}.`
      : 'Your rigs and targets are kept only in this browser. Back them up to a file to keep them safe, or to move them to another computer.';
    btn.textContent = 'Back up automatically';
    btn.title = 'Pick a file once (in OneDrive, iCloud Drive or Dropbox, say) and the planner keeps it up to date after every change';
  }
  line.title = 'Nothing is uploaded: a backup file keeps your rigs and targets safe if the browser clears its data.';
  line.classList.toggle('stale', !!stale || auto === 'needs-click' || auto === 'error');
  $('#export-plan').classList.toggle('ghost', !(stale && state.targets.length));
  renderSafariTip();
}

// ---- inside the Astro Target Planner app (iPhone, iPad, Apple Silicon Mac, Android) ----
// The app (apple/ and android/ in this repository) keeps a backup (iCloud Drive, or Android’s own backup) and hands it to
// the person's other devices. Before the first backup the page checks the copy in
// iCloud, so a new, empty install can never write over plans made elsewhere.
const plannerApp = window.webkit?.messageHandlers?.plannerApp;
const inPlannerApp = !!plannerApp?.postMessage;
// In the Apple app (the Mac one most of all) and on touch screens, a drop-down
// that keeps focus after a choice won't open again until something else is
// clicked. Letting go of focus once a choice is made keeps every list working.
// Desktop browsers keep focus, for the keyboard.
if (inPlannerApp || window.matchMedia('(pointer: coarse)').matches) {
  document.addEventListener('change', (e) => {
    if (e.target instanceof HTMLSelectElement) setTimeout(() => e.target.blur(), 0);
  }, true);
}
const APP_DEVICE = { iphone: 'iPhone', ipad: 'iPad', mac: 'Mac', android: 'Android device' };
/** This computer or phone in a word, for "added on your Mac" (browsers). */
function thisDeviceName() {
  const ua = navigator.userAgent;
  if (/iPad|Macintosh.*Mobile|Macintosh/.test(ua) && navigator.maxTouchPoints > 1) return 'iPad';
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/Android/.test(ua)) return 'Android device';
  if (/Mac OS X|Macintosh/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows PC';
  return 'other computer';
}
let appPlace = '';         // 'icloud' or 'device', once the app has said
let appPlatform = '';
let appChecked = false;    // the copy in iCloud has been looked at
let appChecking = false;
let appTimer = null;
function appBackupSoon() {
  if (!inPlannerApp || !appChecked) return;
  clearTimeout(appTimer);
  appTimer = setTimeout(appBackupNow, 1500);
}
// Nobody has planned anything on this device yet: only the example rig, as it comes.
const nothingHere = () => !backupInfo().changedAt
  && untouchedPlans(upgrade(structuredClone(state)), upgrade(defaultState()));
// On such a device the cards say the saved copy is being looked for, rather than showing the example rig.
let cloudWait = false;
function showCloudWait(on) {
  if (on === cloudWait) return;
  cloudWait = on;
  $('#cloud-note').hidden = !on;
  document.documentElement.classList.toggle('cloud-wait', on);
  renderRigs();
  renderTargets();
  if (aladin) draw();
}
const cloudWaitText = () => (appPlace === 'icloud' ? 'Checking iCloud for your rigs and targets…' : 'Checking for your saved rigs and targets…');
// The copy in iCloud can turn up a little after a new install: look again a few times while there's nothing here.
const LOOK_AGAIN_MS = [4000, 10000, 30000];
function lookAgain(n = 0) {
  if (n >= LOOK_AGAIN_MS.length || appPlace !== 'icloud' || !nothingHere()) return;
  setTimeout(async () => {
    if (!nothingHere()) return;
    // Not while they're setting up a rig or reading something: the plans would change under them.
    if (editingRigId || document.querySelector('dialog[open]')) { lookAgain(n); return; }
    await checkAppCloud();
    lookAgain(n + 1);
  }, LOOK_AGAIN_MS[n]);
}
async function appBackupNow() {
  clearTimeout(appTimer);
  appTimer = null;
  // The example rig alone is never saved: on a new install whose copy in iCloud hasn't come down yet,
  // it would replace the person's real plans on every device.
  if (nothingHere()) return;
  const text = JSON.stringify({ ...state, app: 'asiair-mosaic-planner', backup: { savedAt: Date.now(), device: appPlatform } }, null, 2);
  try {
    const r = await plannerApp.postMessage({ op: 'backup', text });
    if (r?.ok) { appPlace = r.place; noteBackup('savedAt'); renderBackup(); }
  } catch { /* tried again after the next change */ }
}
// A plan file without its backup note, ready to take in place of this browser's.
function takePlans(s) {
  const { backup, ...rest } = s;
  const folders = mergeFolders(state.folders || [], Array.isArray(rest.folders) ? rest.folders : []);
  state = upgrade({ ...defaultState(), lockOnSave: false, ...rest, folders });
  changed();
  const t = selected();
  if (t) frameTarget(t);
}
async function checkAppCloud() {
  if (appChecking) return;
  appChecking = true;
  try {
    let r = null;
    try { r = await plannerApp.postMessage({ op: 'read' }); } catch { /* none */ }
    if (r?.place) appPlace = r.place;
    let s = null;
    try { s = r?.text ? JSON.parse(r.text) : null; } catch { s = null; }
    if (!s || !Array.isArray(s.rigs) || !Array.isArray(s.targets)) return;
    // Folder solutions from another device join these quietly: nothing here is lost.
    if (Array.isArray(s.folders)) {
      const merged = mergeFolders(state.folders || [], s.folders);
      if (JSON.stringify(merged) !== JSON.stringify(state.folders || [])) { state.folders = merged; save(); foldersChanged(); }
    }
    const same = JSON.stringify(s.rigs) === JSON.stringify(state.rigs) && JSON.stringify(s.targets) === JSON.stringify(state.targets);
    const theirs = s.backup?.savedAt || 0;
    if (same || theirs <= (backupInfo().changedAt || 0)) return;
    // Newer plans from another device (or this one, last time).
    if (state.targets.length) {
      const n = (k, w) => `${k} ${w}${k === 1 ? '' : 's'}`;
      const from = APP_DEVICE[s.backup?.device] ? `your ${APP_DEVICE[s.backup.device]}` : 'another device';
      const when = theirs ? new Date(theirs).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
      const yes = await askUser({
        title: appPlace === 'icloud' ? 'Newer plans in iCloud' : 'Newer plans saved',
        text: `Saved from ${from}${when ? ` on ${when}` : ''}: ${n(s.targets.length, 'target')} and ${n(s.rigs.length, 'rig')}. Load them in place of the ${n(state.targets.length, 'target')} here?`,
        ok: 'Load them',
        cancel: 'Keep these',
      });
      if (!yes) return;
    }
    takePlans(s);
    noteBackup('savedAt');
  } finally {
    appChecking = false;
    const first = !appChecked;
    appChecked = true;
    renderBackup();
    // Anything changed before the check (or kept in place of iCloud's) is backed up now.
    if (first || (backupInfo().changedAt || 0) > (backupInfo().savedAt || 0)) appBackupSoon();
  }
}
// Folders through the app (newer Apple and Android apps): it picks the folder, remembers it,
// lists its files and reads each one when asked, as base64.
let appFolders = null;
// Newer Android builds hand files over as a download the page fetches (no base64 copies). Older
// Android builds pass each file whole through the message bridge, which a big file can't survive on
// a phone or tablet with little memory, so their pictures are capped.
let appFolderStream = false;
const OLD_ANDROID_FOLDER_MAX = 20e6;
function appFolderSource(r) {
  if (!r || !r.name || !Array.isArray(r.files)) throw new Error(r?.error || 'the folder couldn’t be read');
  const read = async (f) => {
    if (appFolderStream) {
      const res = await fetch(`${location.origin}/__atp-folder?name=${encodeURIComponent(r.name)}&path=${encodeURIComponent(f.path)}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`${f.name} couldn’t be read`);
      return new File([await res.blob()], f.name);
    }
    const got = await plannerApp.postMessage({ op: 'folderRead', name: r.name, path: f.path });
    if (!got?.data) throw new Error(got?.error || `${f.name} couldn’t be read`);
    const bin = atob(got.data);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new File([bytes], f.name);
  };
  return {
    name: r.name,
    maxBytes: appPlatform === 'android' && !appFolderStream ? OLD_ANDROID_FOLDER_MAX : undefined,
    files: r.files.map((f) => ({ name: f.name, size: f.size, path: f.path, open: () => read(f), text: async () => (await read(f)).text() })),
    write: (file, text) => plannerApp.postMessage({ op: 'folderWrite', name: r.name, file, text }),
  };
}
async function setupPlannerApp() {
  showCloudWait(nothingHere());
  setTimeout(() => showCloudWait(false), 12000);   // if the app never answers
  try {
    const info = await plannerApp.postMessage({ op: 'info' });
    appPlatform = info?.platform || '';
    appPlace = info?.place || '';
    appFolderStream = !!info?.folderStream;
    appDirect = (info?.asiair || 0) >= 1;
    appAngle = (info?.asiair || 0) >= 2;
    // The horizon tracer needs the camera and motion sensors, which newer apps give the page.
    if (info?.trace) window.atpAppTrace = true;
    showHorizonWays();
    if (info?.folders) {
      appFolders = {
        pick: async () => { const r = await plannerApp.postMessage({ op: 'folderPick' }); return r?.cancelled ? null : appFolderSource(r); },
        open: async (name) => appFolderSource(await plannerApp.postMessage({ op: 'folderOpen', name })),
      };
      readKeptFolders();
    }
    appFolderSupport(!!info?.folders);
    // The iPhone app (1.2 on) runs the page to the bottom of the screen: the page then gets the safe area's size.
    if (info?.edge) document.querySelector('meta[name="viewport"]').content += ', viewport-fit=cover';
    // Newer apps have Back Up and Restore in their File menu (Mac, iPad): the buttons go.
    if (info?.menu) document.documentElement.classList.add('app-file-menu');
  } catch { /* still works */ }
  // The app's File menu: Back Up hands the app the text to save; Restore hands the page a file's text.
  window.plannerMenu = (op, name, text) => {
    // The explanation first; its button then saves through the page's own download, which the app hands
    // to a Save panel (Mac) or the share sheet. Nothing comes back to the menu.
    if (op === 'backup') { backupWithInfo(); return ''; }
    if (op === 'restore') restorePlanFile(name, text);
    if (op === 'tour') runTour();
    return '';
  };
  document.documentElement.classList.add('in-planner-app');
  $('#app-settings').hidden = false;
  $('#app-settings').addEventListener('click', openAppSettings);
  $('#settings-backup').addEventListener('click', () => { $('#settings-dialog').close(); backupWithInfo(); });
  $('#moved-restore').addEventListener('click', () => $('#import-plan').click());
  $('#moved-tip-ok').addEventListener('click', () => {
    try { localStorage.setItem(MOVED_TIP_KEY, '1'); } catch { /* this time only */ }
    renderMovedTip();
  });
  $('#settings-restore').addEventListener('click', () => { $('#settings-dialog').close(); $('#import-plan').click(); });
  for (const n of document.querySelectorAll('[data-planner-app]')) n.textContent = n.dataset.plannerApp;
  renderBackup();
  if (cloudWait) { renderRigs(); renderTargets(); }   // now it's known whether that's iCloud
  await checkAppCloud();
  showCloudWait(false);
  lookAgain();
  // Back from another app or device: look again.
  window.plannerAppActive = () => { if (appChecked) checkAppCloud(); };
}

// Automatic backup (Chrome and Edge): see autobackup.js.
let autoInfo = { status: 'off' };
const planText = () => JSON.stringify({ ...state, app: 'asiair-mosaic-planner' }, null, 2);

// Safari (and every browser on an iPad or iPhone) removes a site's data after 7
// days of use without a visit; a Dock or Home Screen copy keeps its own count.
const SAFARI_TIP_KEY = 'asiair-mosaic-planner.safari-tip';
const appleTouch = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const safariMac = !appleTouch && /Safari\//.test(navigator.userAgent) && !/Chrome|Chromium|Edg|OPR|Firefox/.test(navigator.userAgent);
const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
// First use in a browser: plans live only here, and the app is the safer home for them.
const BROWSER_TIP_KEY = 'asiair-mosaic-planner.browser-tip';
function browserTipShown() {
  const tip = $('#browser-tip');
  if (!tip) return false;
  let seen = false;
  try { seen = !!localStorage.getItem(BROWSER_TIP_KEY); } catch { /* show it */ }
  tip.hidden = inApp || inPlannerApp || seen;
  return !tip.hidden;
}
function renderSafariTip() {
  const tip = $('#safari-tip');
  if (!tip) return;
  let seen = false;
  try { seen = !!localStorage.getItem(SAFARI_TIP_KEY); } catch { /* show it */ }
  // One storage note at a time: the browser note first.
  tip.hidden = browserTipShown() || inApp || inPlannerApp || seen || installed() || !(appleTouch || safariMac) || !state.targets.length;
  $('#safari-tip-text').textContent = appleTouch
    ? 'Your browser clears a site’s data if it isn’t used for a while. To keep yours, add the planner to your Home Screen: Share → Add to Home Screen.'
    : 'Safari clears a site’s data if it isn’t used for a while. To keep yours, add the planner to your Dock: File → Add to Dock.';
}

// ---- plan files ----------------------------------------------------------
/** Reads a backup (or a monitor progress file): from the page's Restore button, or the app's File menu. */
async function restorePlanFile(name, text) {
  const file = { name };
  try {
    const s = JSON.parse(text);
    if (s?.kind === 'progress' && s.targets) {
      const n = takeProgress(s.targets);
      takeSolves(Object.fromEntries(Object.entries(s.solves || {}).map(([k, v]) => [k, [v?.angle, ...(v?.fov || [null, null]), v?.t]])));
      changed();
      reportFromMonitor([`Read ${n} plan target${n === 1 ? '' : 's'} from ${file.name}.`]);
      return;
    }
    if (!Array.isArray(s.rigs) || !Array.isArray(s.targets)) throw new Error('not a plan file');
    const n = (k, w) => `${k} ${w}${k === 1 ? '' : 's'}`;
    const yes = await askUser({
      title: `Restore from ${file.name}?`,
      text: `Your ${n(state.targets.length, 'target')} and ${n(state.rigs.length, 'rig')} will be replaced by the ${n(s.targets.length, 'target')} and ${n(s.rigs.length, 'rig')} in the file. Back up first if you want to keep them.`,
      ok: 'Replace',
    });
    if (!yes) return;
    takePlans(s);
  } catch (err) {
    tell(`Couldn’t open ${file.name}`, `${err.message}.`);
  }
}
// Before the first backup (and until they tick Don't show this again): how the plans are kept here,
// what a backup file is for, and how to restore it.
const BACKUP_INFO_KEY = 'atp-backup-info-seen';
function backupHere() {
  const device = APP_DEVICE[appPlatform] || 'device';
  if (inPlannerApp && appPlatform === 'android') return ['In this app', 'Your rigs and targets are saved in the app on this phone or tablet after every change. They aren’t shared with your other devices: a backup file is the way to move them, and to keep them safe if the app is removed.'];
  if (inPlannerApp && appPlace === 'icloud') return ['Saved by itself in iCloud', `This app saves your rigs and targets to iCloud Drive (the Astro Target Planner folder) after every change, and your other iPhone, iPad and Mac with the app load them by themselves. You don’t need a backup file for that.`];
  if (inPlannerApp) return ['In this app', `Your rigs and targets are saved on this ${device} after every change. Turn on iCloud Drive for the app (Settings → your name → iCloud) and it keeps a copy there for your other Apple devices too.`];
  if (autoInfo.status === 'ok') return ['In this browser, backed up automatically', `Your rigs and targets live in this browser, and the planner keeps ${autoInfo.name} up to date after every change.`];
  if (autoBackupSupported()) return ['In this browser', 'Your rigs and targets live in this browser only. Back up automatically (below the buttons) picks a file once, in OneDrive, iCloud Drive or Dropbox say, and keeps it up to date after every change. Otherwise save a backup file now and then.'];
  return ['In this browser', 'Your rigs and targets live in this browser only, and a browser can clear a site’s data (Safari does after a few weeks unused). Save a backup file now and then, most of all after big changes.'];
}
async function backupWithInfo() {
  let seen = false;
  try { seen = localStorage.getItem(BACKUP_INFO_KEY) === '1'; } catch { /* ask */ }
  if (!seen) {
    const dlg = $('#backup-dialog');
    const [title, text] = backupHere();
    $('#backup-here-title').textContent = title;
    $('#backup-here').textContent = text;
    $('#backup-skip').checked = false;
    dlg.returnValue = 'cancel';
    dlg.showModal();
    $('#backup-ok').focus();
    const ok = await new Promise((resolve) => dlg.addEventListener('close', () => resolve(dlg.returnValue === 'ok'), { once: true }));
    if ($('#backup-skip').checked) { try { localStorage.setItem(BACKUP_INFO_KEY, '1'); } catch { /* fine */ } }
    if (!ok) return;
  }
  exportPlan();
}
function exportPlan() {
  download(`astro-target-planner-backup-${new Date().toISOString().slice(0, 10)}.json`, planText(), 'application/json');
  noteBackup('savedAt');
  renderBackup();
}
function setupPlanFiles() {
  $('#export-plan').addEventListener('click', backupWithInfo);
  $('#auto-backup').addEventListener('click', () => {
    if (autoInfo.status === 'ok') stopAutoBackup();
    else if (autoInfo.status === 'off') chooseAutoBackup('astro-target-planner-backup.json');
    else resumeAutoBackup();
  });
  $('#browser-tip-ok').addEventListener('click', () => {
    try { localStorage.setItem(BROWSER_TIP_KEY, '1'); } catch { /* fine */ }
    renderSafariTip();
  });
  $('#safari-tip-ok').addEventListener('click', () => {
    try { localStorage.setItem(SAFARI_TIP_KEY, '1'); } catch { /* fine */ }
    renderSafariTip();
  });
  if (inPlannerApp) setupPlannerApp();
  else if (!inApp) {
    setupAutoBackup({
      text: planText,
      changed: (info) => {
        autoInfo = info;
        if (info.status === 'ok' && info.savedAt) noteBackup('savedAt');
        renderBackup();
      },
    });
  }
  renderBackup();
  $('#import-plan').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (file) restorePlanFile(file.name, await file.text());
  });
  renderLayerChips();
  setupMoonKeep();
  setupTimeBar();
  setupTargetSort();
  // Rigs' time zones are guessed from their sites once the zone list is in.
  loadZones().then(() => { solarKey = ''; renderEditor(); updateSolar(); });
  // Globe (orthographic, Aladin's own) or dome (stereographic, as Stellarium
  // draws the sky). Both are the right way round; only wide views differ.
  const look = $('#sky-look');
  look.value = state.skyLook === 'dome' ? 'dome' : 'globe';
  look.addEventListener('change', () => {
    state.skyLook = look.value;
    applySkyLook();
    save();
  });
  const speed = $('#drag-speed');
  speed.value = String(dragSpeed());
  speed.addEventListener('change', () => {
    state.dragSpeed = Number(speed.value);
    save();
  });
  const survey = $('#survey');
  survey.value = state.survey;
  survey.addEventListener('change', () => {
    const wasDeep = isDeepSky(state.survey);
    state.survey = survey.value;
    // PGC and SDSS galaxies come on with the DESI Legacy sky and go off when
    // leaving it (their chips still turn them on or off by hand).
    const deep = isDeepSky(survey.value);
    if (deep !== wasDeep) {
      const change = DEEP_LAYERS.filter((id) => !!state.layers?.[id] !== deep);
      if (change.length) {
        state.layers = { ...(state.layers || {}), ...Object.fromEntries(change.map((id) => [id, deep])) };
        renderLayerChips();
        for (const id of change) applyLayer(id, deep);
      }
    }
    save();
    showSurvey(survey.value);
  });
  setupFolds();
}

// ---- wiring --------------------------------------------------------------
function changed() {
  save();
  foldersChanged();
  keepSafe();
  if ($('#view-card')) { showFold('view'); showFold('images'); }
  renderRigs();
  renderTargets();
  renderWaiting();
  renderEditor();
  renderFound();
  draw();
  if (aladin) placeAddHere();
}

// The sidebar's scroll-bar space, for even margins either side (see .side in style.css).
function measureGutter() {
  const side = $('.side');
  const g = Math.max(0, side.offsetWidth - side.clientWidth - (parseFloat(getComputedStyle(side).borderRightWidth) || 0));
  document.documentElement.style.setProperty('--gutter', `${g}px`);
}
measureGutter();
window.addEventListener('resize', measureGutter);

// When a phone's keyboard opens, the page gets shorter but the field being
// typed in can be left under the keyboard (seen in the Android app, where the
// side panel scrolls on its own). Bring it back into view once the page has
// shrunk.
{
  const typing = () => {
    const el = document.activeElement;
    return el?.matches?.('input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=button]), textarea, select, [contenteditable="true"]') ? el : null;
  };
  let last = window.visualViewport?.height ?? innerHeight;
  const keepInView = () => {
    const h = window.visualViewport?.height ?? innerHeight;
    const shrank = h < last - 50;
    last = h;
    const el = typing();
    if (!el || !shrank) return;
    const r = el.getBoundingClientRect();
    if (r.top < 0 || r.bottom > h - 8) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };
  (window.visualViewport ?? window).addEventListener('resize', () => setTimeout(keepInView, 60));
  // Focusing a field when the keyboard is already open.
  document.addEventListener('focusin', () => setTimeout(() => {
    const el = typing(); if (!el) return;
    const h = window.visualViewport?.height ?? innerHeight;
    const r = el.getBoundingClientRect();
    if (r.bottom > h - 8 && h < screen.height * 0.7) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, 350));
}

// Opening the page shows the target last worked on, without holding it: its
// panel is closed, so dragging the sky browses.
const startTarget = selected();

// Where the sky view was looking, kept for the next visit.
const VIEW_KEY = 'asiair-mosaic-planner.view';
function savedView() {
  try {
    const v = JSON.parse(localStorage.getItem(VIEW_KEY) || 'null');
    return v && [v.ra, v.dec, v.fov].every(Number.isFinite) ? v : null;
  } catch { return null; }
}
let keepViewTimer = 0;
function keepView() {
  clearTimeout(keepViewTimer);
  keepViewTimer = setTimeout(() => {
    if (!aladin) return;
    const [ra, dec] = aladin.getRaDec();
    const fov = aladin.getFov()[0];
    if (![ra, dec, fov].every(Number.isFinite)) return;
    try { localStorage.setItem(VIEW_KEY, JSON.stringify({ ra: +ra.toFixed(4), dec: +dec.toFixed(4), fov: +fov.toFixed(4) })); } catch { /* fine */ }
  }, 400);
}
state.selectedId = null;

setupAppWording();
setupRigForm();
setupTargetForm();
setupSeqs();
setupCsv();
setupTargetScheduler();
setupSend();
setupImport();
setupLater();
setupPlanFiles();
setupNight();
setupFootInfo();
setupNightChart();
// Going to one of your images looks there without moving a target.
setupMyImages({
    // A picture's object, from its file name, for the on-device solver (offline lists only).
    findPlace: async (q) => { const l = await loadNames(); return findLocal(q, l.index, l.own) || await sizeListHit(q); },
  aladinLib: A,
  goTo: (ra, dec, fov) => {
    if (!aladin) return;
    ignoreMovesUntil = Date.now() + 600;
    aladin.gotoRaDec(ra, dec);
    aladin.setFoV(Math.min(180, Math.max(0.05, fov)));
  },
  // The rigs tell astrometry.net roughly how wide a picture can be and its scale per pixel.
  rigFields: () => state.rigs.map((r) => rigFov(r)),
  rigScales: () => state.rigs.map((r) => rigScale(r)),
  rigNames: () => state.rigs.map((r) => r.name),
  picturesOn: state.layers?.pictures !== false,
  // Folders of pictures: their plate solutions live with the plans, so every device
  // (iCloud in the apps, or a backup file) puts them on the sky without solving again.
  folders: {
    get: () => state.folders || [],
    set: (folders) => { state.folders = folders; save(); },
    device: () => APP_DEVICE[appPlatform] || thisDeviceName(),
    ask: (o) => askUser(o),
    // The Apple and Android apps open folders themselves (and remember them): set once the app says it can.
    get app() { return appFolders; },
  },
});
// ---- point the phone at the sky ------------------------------------------------
// Being tried out with tracing (?trace, phones and tablets): the view follows
// where the back of the phone points, turned so the horizon is level, for now
// and where the phone is (GPS, else the rig's site).
let pointing = null;   // { site, follow, latest, fix, frozen, wasUpright, bar }
function setupPointer() {
  const button = $('#point-sky');
  button.hidden = !canPoint();
  button.addEventListener('click', () => (pointing ? stopPointing() : startPointing()));
}
const whereAmI = () => new Promise((resolve) => {
  if (!navigator.geolocation) { resolve(null); return; }
  navigator.geolocation.getCurrentPosition(
    (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude, gps: true }),
    () => resolve(null),
    { enableHighAccuracy: false, maximumAge: 10 * 60 * 1000, timeout: 10000 });
});
async function startPointing() {
  const button = $('#point-sky');
  const note = $('#solar-time');
  try { await askSensors(); } catch (err) { note.textContent = err.message; note.hidden = false; return; }
  button.classList.add('on');
  button.querySelector('span').textContent = 'Finding you…';
  const rig = activeRig();
  const site = (await whereAmI()) ?? (hasSite(rig) ? { lat: rig.lat, lon: rig.lon, gps: false } : null);
  button.querySelector('span').textContent = 'Point';
  if (!site) {
    button.classList.remove('on');
    note.textContent = 'Pointing needs to know where you are: allow location for this site, or give the rig a latitude and longitude.';
    note.hidden = false;
    return;
  }
  if (simTime) setSkyTime(null);
  const readout = el('span', { class: 'point-read' }, 'Hold the phone up and point it at the sky');
  const lineUp = el('button', { type: 'button', class: 'small ghost' }, 'Line up');
  const stop = el('button', { type: 'button', class: 'small' }, 'Stop');
  const bar = el('div', { class: 'point-bar' }, readout, lineUp, stop);
  const cross = el('div', { class: 'point-cross', 'aria-hidden': 'true' });
  $('main.sky').append(cross, bar);
  pointing = { site, latest: null, fix: { az: 0, alt: 0 }, frozen: null, wasUpright: !!state.layers?.upright, bar, cross, readout, lineUp, raf: 0 };
  // The view turned with the horizon level, like the sky outside.
  // (Not saved: the chip and the saved settings stay as they were.)
  if (!pointing.wasUpright) showLayer?.('upright', true);
  solarKey = '';
  updateSolar();
  if (aladin && aladin.getFoV()[0] < 30) aladin.setFoV(60);
  stop.addEventListener('click', stopPointing);
  lineUp.addEventListener('click', () => {
    const p = pointing;
    if (!p.frozen) {
      if (!p.latest) return;
      // Hold the view still: the user drags the star they're pointing at into the crosshair.
      p.frozen = p.latest;
      lineUp.textContent = 'Done';
      readout.textContent = 'Drag that star into the circle';
      return;
    }
    const [ra, dec] = aladin.getRaDec();
    const now = new Date();
    const q = fromJ2000(ra, dec, now);
    const real = altAz(q.ra, q.dec, p.site.lat, p.site.lon, now);
    p.fix = lineUpCorrection(p.frozen, real);
    p.frozen = null;
    lineUp.textContent = 'Line up';
  });
  pointing.follow = followPhone((r) => {
    if (!pointing) return;
    pointing.latest = r;
    if (pointing.raf) return;
    pointing.raf = requestAnimationFrame(movePointer);
  });
}
function movePointer() {
  const p = pointing;
  if (!p) return;
  p.raf = 0;
  if (p.frozen || !p.latest || !aladin) return;
  const r = corrected(p.latest, p.fix);
  const now = new Date();
  const q = raDecAt(r.alt, r.az, p.site.lat, p.site.lon, now);
  const j = toJ2000(q.ra, q.dec, now);
  ignoreMovesUntil = Date.now() + 600;
  aladin.gotoRaDec(j.ra, j.dec);
  const fixed = Math.abs(p.fix.az) + Math.abs(p.fix.alt) > 0.05;
  p.readout.textContent = `${r.north ? `${Math.round(r.az)}° ${compassName(r.az)}` : 'No compass yet: Line up on a star'} · ${Math.round(r.alt)}° up${fixed ? ' · lined up' : ''}${p.site.gps ? '' : ' · from the rig’s site'}`;
}
const compassName = (az) => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(az / 45) % 8];
function stopPointing() {
  const p = pointing;
  if (!p) return;
  pointing = null;
  p.follow?.stop();
  cancelAnimationFrame(p.raf);
  p.bar.remove();
  p.cross.remove();
  $('#point-sky').classList.remove('on');
  if (!p.wasUpright && !state.layers?.upright) showLayer?.('upright', false);
  solarKey = '';
  updateSolar();
}
setupPointer();

// What I've imaged (being tried out: only after opening the planner with ?coverage).
setupSuggest({
  search: $('#find-box'),
  rigs: () => state.rigs,
  activeRig,
  rigFilters: (rig) => (rig?.duo ? 'duo' : rigMono(rig) ? 'nb' : 'rgb'),
  site: (rig) => (hasSite(rig) ? { lat: rig.lat, lon: rig.lon, minAlt: Number.isFinite(rig.minAlt) ? rig.minAlt : DEFAULT_MIN_ALT, horizon: rig.horizon?.points ?? null } : null),
  skyNow,
  picked: () => !!simTime,
  zone: rigZone,
  nightNoon: (rig) => siteNoon(skyNow(), rigZone(rig)),
  monthNoon: (rig, month) => {
    // The next one: this month's 15th if it's still to come, else next year's.
    const tz = rigZone(rig);
    const now = zoneParts(skyNow(), tz);
    const year = month < now.m || (month === now.m && now.d > 15) ? now.y + 1 : now.y;
    return zonedTime(year, month, 15, 12, 0, tz);
  },
  frame: rigFov,
  scale: rigScale,
  pictures: solvedPictures,
  targets: () => state.targets,
  moonKeep,
  show: (t, frames, rig) => {
    if (rig && state.rigs.includes(rig)) state.lastRigId = rig.id;
    showFound({ name: t.common || t.name, desig: t.name, ra: t.ra, dec: t.dec, local: { size: [t.maj, t.min] }, fromSuggest: true });
    const size = `${frames.across}x${frames.down}`;
    const pick = $('#found-size');
    if ([...pick.options].some((o) => o.value === size)) { pick.value = size; pick.dispatchEvent(new Event('change')); }
    if (isPhone()) $('#found').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  },
});
setupLists({
  state: () => state,
  uid,
  save,
  changed,
  useList,
  confirm: askUser,
  colour: (t) => rigById(t.rigId)?.color ?? '#888',
  meta: (t) => { const rig = rigById(t.rigId); return `${t.cols * t.rows > 1 ? `${t.cols}×${t.rows}` : 'single'} · ${rig?.name ?? 'no rig'}${progressMeta(t, rig)}`; },
  showTarget: (t) => {
    if (!inUse(state, t)) state.listId = listIdOf(state, t);
    found = null;
    state.selectedId = t.id;
    editorOpen = true;
    changed();
    frameTarget(t);
  },
  removeTargets: (ids) => {
    state.targets = state.targets.filter((t) => !ids.includes(t.id));
    if (ids.includes(state.selectedId)) { state.selectedId = null; editorOpen = false; }
    save();
  },
  openImport: () => $('#open-import').click(),
});
// The ⋯ menu by the Your images heading: Add a folder, Manage.
for (const wrap of document.querySelectorAll('.menu-wrap')) {
  const btn = wrap.querySelector('.menu-btn');
  const menu = wrap.querySelector('.menu-pop');
  const shut = () => { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); };
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = menu.hidden;
    for (const m of document.querySelectorAll('.menu-pop')) m.hidden = true;
    menu.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
  });
  menu.addEventListener('click', shut);
  document.addEventListener('click', (e) => { if (!menu.hidden && !menu.contains(e.target)) shut(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) shut(); });
}
$('#menu-lists').addEventListener('click', () => openLists());
$('#open-suggest').addEventListener('click', () => {
  // The rig in use is the one the questions start with.
  openSuggest();
});

setupCoverage({
  goTo: (ra, dec, fov) => {
    if (!aladin) return;
    ignoreMovesUntil = Date.now() + 600;
    aladin.gotoRaDec(ra, dec);
    aladin.setFoV(Math.min(180, Math.max(0.05, fov)));
  },
  confirm: (text) => askUser({ title: 'Forget the fields?', text, ok: 'Forget', danger: true }),
  pictures: solvedPictures,
  onPicturesChanged,
  addPictureFolder,
  pictureSolutions,
  showPictureNames,
  findTarget: (name) => state.targets.find((t) => progressKey(t.name) === progressKey(name.replace(/(_\d+-\d+|\s+Panel\s+\d+)$/i, ''))) ?? null,
  openTarget: (t) => { state.selectedId = t.id; editorOpen = true; changed(); frameTarget(t); },
  planField: (name, f) => {
    addTarget(name, f.ra, f.dec);
    const t = selected();
    if (t && Number.isFinite(f.angle)) { t.pa = paToAsiair(f.angle); t.useRigAngle = false; changed(); }
  },
});
changed();
progressFromAddress();
shareFromAddress();
asiairFromAddress();
window.addEventListener('hashchange', () => { progressFromAddress(); shareFromAddress(); asiairFromAddress(); });
initSky();

// Offline copy for the installed app (sw.js: network first, so online it changes nothing).
if ('serviceWorker' in navigator && isSecureContext) {
  addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => { /* fine: works online as before */ }));
}
showWaitingOnOpen();
setupTour();

// ---- First-time tour ----


function tourSteps() {
  const touch = matchMedia('(pointer: coarse)').matches;
  return [
    { title: 'Welcome to the Astro Target Planner',
      text: '<p>Frame targets and mosaics on real sky images, see when they’re up from your garden, and send them to your rig: the ASIAIR app, N.I.N.A. or a Star Tracker Controller.</p><p>A quick look round takes under a minute.</p>' },
    { target: '#rigs-card', title: 'Start with your rig',
      text: '<p>Pick your telescope, reducer and camera from the lists, and say what runs it. Frames on the sky are then the right size.</p><p>Add the rig’s site too: it gives darkness, the Moon, the meridian and your own horizon for every target.</p>' },
    { target: '#open-suggest', title: 'Find a target',
      text: '<p>Type a name or catalogue number (M31, Soul Nebula, Sh2-155) or RA and Dec, or answer a few questions for suggestions that suit your rig and sky. Your rig’s frame is drawn on it; add it as one frame or as a mosaic.</p>' },
    { target: '#aladin', title: 'Frame it on the sky',
      text: `<p>${touch ? 'Drag to move round the sky and pinch to zoom.' : 'Drag to move round the sky and scroll to zoom.'} With a target open, drag the sky under the frame until it sits where you want, then lock it.</p><p>Columns, rows, overlap and the camera angle are in the target’s settings, with <b>Fit to object</b> to pick them for you.</p>` },
    { target: '#time-pill', title: 'Any night, any time',
      text: '<p>Pick a date and time, or press Play to run the night like a time-lapse. The lock keeps your view still while the sky drifts past.</p>' },
    { target: () => $('#view-card .card-head') || $('#view-card'), title: 'Sky view',
      text: '<p>Sky surveys, object outlines, the solar system, your horizon, and <b>Your images</b>: add your own pictures and they sit on the sky in place, solved for you if needed.</p>' },
    { target: () => ($('#open-send')?.hidden === false ? $('#open-send') : $('#target-list')?.closest('.card')), title: 'When, how long, and send',
      text: '<p>Each target has a When chart for the night, exposure lines with filters, nights to finish and the best months.</p><p>When it’s ready, <b>Send these targets to your rig</b>, or <b>Send later</b> if the rig is off.</p>' },
    inPlannerApp
      ? { target: '#app-settings', title: 'Your plans stay with you',
        text: `<p>Rigs and targets are saved by the app, ${appPlace === 'icloud' ? 'in iCloud Drive for your other Apple devices too' : appPlatform === 'android' ? 'with your Google account backup too' : 'on this device'}, with no account. To keep a copy of your own, use <b>Back up to a file</b> in Settings (the gear)${document.documentElement.classList.contains('app-file-menu') ? ' or the File menu' : ''}.</p><p><b>Night view</b> turns the page red at the scope, and <b>Tour</b> shows this again.</p>` }
      : { target: '#export-plan', title: 'Your plans stay with you',
      text: '<p>Rigs and targets are kept in this browser, with no account. Press <b>Back up to a file</b> now and then to keep them safe, or to move them to another device.</p><p><b>Night</b> turns the page red at the scope, and <b>Tour</b> shows this again.</p>' },
  ];
}

function runTour() {
  const example = state.rigs.length === 1 && state.rigs[0].name === 'Example rig';
  startTour(tourSteps(), {
    lastButtons: example ? [{ id: 'rig', label: 'Set up my rig' }] : [],
    finish: (how) => {
      try { localStorage.setItem(TOUR_KEY, 'seen'); } catch { /* fine */ }
      if (how === 'rig') $('#rig-start-go')?.click();
    },
  });
}

function setupTour() {
  $('#tour-btn')?.addEventListener('click', runTour);
  let seen = false;
  try { seen = !!localStorage.getItem(TOUR_KEY); } catch { seen = true; }
  // Only for a new visitor, not one arriving with a shared target to add.
  if (seen || !firstVisit || /share=/.test(location.hash)) return;
  const start = () => {
    // In the apps, after the look for saved plans; someone whose plans turn up knows their way round.
    if (cloudWait) { setTimeout(start, 500); return; }
    if (inPlannerApp && !nothingHere()) return;
    if (!document.querySelector('dialog[open]')) runTour();
  };
  setTimeout(start, 900);
}
