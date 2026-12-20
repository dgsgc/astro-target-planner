/* Astro Target Planner: plate solving on this device, in a Web Worker.
 * astrometry.net's star finder and solver, built as WebAssembly
 * (tools/astrometry-wasm), with the star catalogue the planner downloaded.
 * Nothing is sent anywhere.
 *
 * Messages in:  { id, blob, catalogue: [{ name, blob }], timeLimit,
 *                 hints: { width (px of blob), scaleLow, scaleHigh (arcsec/px of blob), ra, dec, radius (deg) } }
 * Messages out: { id, header } (null header: not found), { id, error }, { id, progress } */
/* global createAtpSolver, importScripts */
importScripts('atp-solver.js');

const MAX_SIDE = 1024; // star finding on a copy this size is quick and plenty for solving
let modulePromise = null;
let mounted = '';

function solverModule() {
  modulePromise ??= createAtpSolver({ print() {}, printErr() {} }).then((M) => {
    // The worker file system reads files on demand but can't memory-map them,
    // which astrometry.net does for its catalogue: read the piece it asks for.
    M.WORKERFS.stream_ops.mmap = (stream, length, position) => {
      const ptr = M._malloc(length);
      if (!ptr) throw new M.FS.ErrnoError(48);
      M.WORKERFS.stream_ops.read(stream, M.HEAP8, ptr, length, position);
      return { ptr, allocated: true };
    };
    M.FS.mkdir('/job');
    return M;
  });
  return modulePromise;
}

function mountCatalogue(M, catalogue) {
  const key = catalogue.map((c) => `${c.name}:${c.blob.size}`).join(',');
  if (key === mounted) return;
  if (mounted) { try { M.FS.unmount('/idx'); } catch { /* not mounted */ } }
  try { M.FS.mkdir('/idx'); } catch { /* there already */ }
  M.FS.mount(M.WORKERFS, { blobs: catalogue.map((c) => ({ name: c.name, data: c.blob })) }, '/idx');
  mounted = key;
}

// ---- the job file (.axy): a FITS file of settings plus the star list ----------
const card = (key, value) => {
  let v;
  if (value === true || value === false) v = (value ? 'T' : 'F').padStart(20);
  else if (typeof value === 'number') v = (Number.isInteger(value) ? String(value) : value.toPrecision(10)).padStart(20);
  else v = `'${String(value).replace(/'/g, "''").padEnd(8)}'`.padEnd(20);
  return (key.padEnd(8) + '= ' + v).slice(0, 80).padEnd(80);
};
const block = (cards) => {
  let s = cards.join('') + 'END'.padEnd(80);
  while (s.length % 2880) s += ' ';
  return new TextEncoder().encode(s);
};
function jobFile(stars, n, o) {
  const head = [
    card('SIMPLE', true), card('BITPIX', 8), card('NAXIS', 0), card('EXTEND', true),
    card('IMAGEW', o.width), card('IMAGEH', o.height),
    card('ANRUN', true), card('ANVERUNI', true), card('ANVERDUP', false), card('ANTWEAK', false),
    card('ANSOLVED', '/job/solved'), card('ANWCS', '/job/solution.wcs'),
    // wall-clock limit: the CPU-time limit doesn't work in WebAssembly
    card('ANTLIM', o.timeLimit),
  ];
  if (o.scaleLow > 0 && o.scaleHigh > o.scaleLow) head.push(card('ANAPPL1', o.scaleLow), card('ANAPPU1', o.scaleHigh));
  if (Number.isFinite(o.ra) && Number.isFinite(o.dec) && o.radius > 0) head.push(card('ANERA', o.ra), card('ANEDEC', o.dec), card('ANERAD', o.radius));
  const table = [
    card('XTENSION', 'BINTABLE'), card('BITPIX', 8), card('NAXIS', 2), card('NAXIS1', 12), card('NAXIS2', n),
    card('PCOUNT', 0), card('GCOUNT', 1), card('TFIELDS', 3),
    card('TTYPE1', 'X'), card('TFORM1', 'E'), card('TTYPE2', 'Y'), card('TFORM2', 'E'),
    card('TTYPE3', 'FLUX'), card('TFORM3', 'E'), card('IMAGEW', o.width), card('IMAGEH', o.height),
  ];
  const h1 = block(head), h2 = block(table);
  const out = new Uint8Array(h1.length + h2.length + Math.ceil((n * 12) / 2880) * 2880);
  out.set(h1, 0);
  out.set(h2, h1.length);
  const dv = new DataView(out.buffer, h1.length + h2.length);
  for (let i = 0; i < n; i++) { // FITS positions are 1-based
    dv.setFloat32(i * 12, stars[3 * i] + 1);
    dv.setFloat32(i * 12 + 4, stars[3 * i + 1] + 1);
    dv.setFloat32(i * 12 + 8, stars[3 * i + 2]);
  }
  return out;
}
function readHeader(bytes) {
  const s = new TextDecoder('latin1').decode(bytes);
  const h = {};
  for (let i = 0; i + 80 <= s.length; i += 80) {
    const c = s.slice(i, i + 80);
    const key = c.slice(0, 8).trim();
    if (key === 'END') break;
    if (c[8] !== '=') continue;
    let v = c.slice(10).split(' /')[0].trim();
    if (v.startsWith("'")) v = v.replace(/^'|'\s*$/g, '').trim();
    else if (v === 'T' || v === 'F') v = v === 'T';
    else if (v !== '' && !isNaN(+v)) v = +v;
    h[key] = v;
  }
  return h;
}

async function greyImage(blob) {
  const bmp = await createImageBitmap(blob);
  const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  const rgba = ctx.getImageData(0, 0, w, h).data;
  const grey = new Float32Array(w * h);
  for (let i = 0, o = 0; o < grey.length; i += 4, o++) grey[o] = (rgba[i] + rgba[i + 1] + rgba[i + 2]) / 3;
  return { grey, w, h };
}

async function solve({ blob, catalogue, hints = {}, timeLimit = 60 }, report) {
  const M = await solverModule();
  mountCatalogue(M, catalogue);
  M.FS.writeFile('/job/an.cfg', 'add_path /idx\nautoindex\nminwidth 0.1\nmaxwidth 180\ncpulimit 600\n'
    + 'depths 10 20 30 40 50 60 70 80 90 100 110 120 130 140 150 160 170 180 190 200\n');

  report('Finding stars');
  const { grey, w, h } = await greyImage(blob);
  const maxStars = 1000;
  const ip = M._malloc(grey.length * 4), op = M._malloc(maxStars * 12);
  let n, stars;
  try {
    M.HEAPF32.set(grey, ip / 4);
    n = M._atp_extract(ip, w, h, op, maxStars);
    stars = M.HEAPF32.slice(op / 4, op / 4 + Math.max(0, n) * 3);
  } finally { M._free(ip); M._free(op); }
  if (!(n >= 10)) return null; // too few stars to solve

  // Hints are arcseconds per pixel of the picture sent; the stars come from a smaller copy.
  const k = hints.width ? hints.width / w : 1;
  report('Matching stars');
  for (const f of ['/job/solution.wcs', '/job/solved']) { try { M.FS.unlink(f); } catch { /* none yet */ } }
  M.FS.writeFile('/job/job.axy', jobFile(stars, n, {
    width: w, height: h, timeLimit: Math.max(5, Math.round(timeLimit)),
    scaleLow: hints.scaleLow * k, scaleHigh: hints.scaleHigh * k,
    ra: hints.ra, dec: hints.dec, radius: hints.radius,
  }));
  M.ccall('atp_solve', 'number', ['string', 'string', 'number'], ['/job/an.cfg', '/job/job.axy', 0]);
  let wcs;
  try { wcs = M.FS.readFile('/job/solution.wcs'); } catch { return null; }
  const header = readHeader(wcs);
  if (!(header.CD1_1 || header.CD1_2) || typeof header.CRVAL1 !== 'number') return null;
  header.IMAGEW = w;
  header.IMAGEH = h;
  return header;
}

self.onmessage = async (e) => {
  const { id } = e.data;
  try {
    const header = await solve(e.data, (progress) => self.postMessage({ id, progress }));
    self.postMessage({ id, header });
  } catch (err) {
    self.postMessage({ id, error: String(err?.message || err) });
  }
};
