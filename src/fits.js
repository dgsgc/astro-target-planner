// Your own plate-solved images on the sky: reading FITS and XISF files in the
// browser (nothing is uploaded), shrinking them to a size the sky view can
// draw, stretching them for display, and turning the plate solution in the
// header into the WCS keywords Aladin needs.
//
// Pixel rows are kept in the file's own order: row 1 of the data is y = 1 in
// the WCS, whatever the file says about which way up it's meant to be shown.
// The plate solution maps the data, so that's always right on the sky.

/** Largest side of the picture put on the sky. */
export const MAX_SIDE = 2048;

const BLOCK = 2880;

// ---- FITS -------------------------------------------------------------------

/** Read one FITS header from a byte offset: { cards: {KEY: value}, dataStart }. */
export function readFitsHeader(bytes, offset = 0) {
  const cards = {};
  const dec = new TextDecoder('latin1');
  for (let pos = offset; pos + 80 <= bytes.length; pos += 80) {
    const card = dec.decode(bytes.subarray(pos, pos + 80));
    const key = card.slice(0, 8).trim();
    if (key === 'END') {
      const end = pos + 80;
      return { cards, dataStart: Math.ceil((end - offset) / BLOCK) * BLOCK + offset };
    }
    if (card.slice(8, 10) !== '= ' || !key) continue;
    cards[key] = parseCardValue(card.slice(10));
  }
  throw new Error('This isn’t a complete FITS file (no END to its header).');
}

function parseCardValue(s) {
  s = s.trim();
  if (s.startsWith("'")) {
    // A string: '' is a quote inside it; it ends at the next lone quote.
    let out = '';
    for (let i = 1; i < s.length; i++) {
      if (s[i] === "'") {
        if (s[i + 1] === "'") { out += "'"; i++; } else break;
      } else out += s[i];
    }
    return out.trimEnd();
  }
  const v = s.split('/')[0].trim();
  if (v === 'T') return true;
  if (v === 'F') return false;
  const n = Number(v.replace(/D/i, 'E'));
  return Number.isFinite(n) ? n : v;
}

// Files are read in pieces (Blob.slice), so a stack of several hundred MB never
// has to fit in memory at once: only the shrunk picture does.

const asBlob = (source) => (source instanceof Blob ? source : new Blob([source]));
async function readRange(blob, start, end) {
  return new Uint8Array(await blob.slice(start, end).arrayBuffer());
}

/** A FITS header starting at a byte offset of a file: { cards, dataStart }. */
async function readHeaderAt(blob, offset) {
  let bytes = new Uint8Array(0);
  while (bytes.length < 200 * BLOCK) {
    const more = await readRange(blob, offset + bytes.length, offset + bytes.length + 8 * BLOCK);
    if (!more.length) break;
    const joined = new Uint8Array(bytes.length + more.length);
    joined.set(bytes);
    joined.set(more, bytes.length);
    bytes = joined;
    try {
      const { cards, dataStart } = readFitsHeader(bytes, 0);
      return { cards, dataStart: offset + dataStart };
    } catch { /* no END yet: read on */ }
  }
  throw new Error('This isn’t a complete FITS file (no END to its header).');
}

/**
 * Read a FITS file's image (a File, Blob or ArrayBuffer): { width, height, channels: [Float32Array…], header, scale }.
 * The image is shrunk by averaging blocks of pixels until its longest side is at most maxSide.
 */
export async function readFits(source, maxSide = MAX_SIDE) {
  const blob = asBlob(source);
  if (new TextDecoder('latin1').decode(await readRange(blob, 0, 6)) !== 'SIMPLE') throw new Error('This isn’t a FITS file.');
  let offset = 0;
  let primary = null;
  // The image is in the first part with pixels (the first may be empty).
  for (let hdu = 0; hdu < 8 && offset < blob.size; hdu++) {
    const { cards, dataStart } = await readHeaderAt(blob, offset);
    if (!primary) primary = cards;
    const naxis = cards.NAXIS | 0;
    const dims = [];
    for (let i = 1; i <= naxis; i++) dims.push(cards[`NAXIS${i}`] | 0);
    const bitpix = cards.BITPIX | 0;
    const count = dims.length ? dims.reduce((a, b) => a * b, 1) : 0;
    if (cards.ZIMAGE === true) throw new Error('Compressed FITS (.fz) can’t be read here. Save it uncompressed.');
    if (naxis >= 2 && (cards.XTENSION === undefined || cards.XTENSION === 'IMAGE') && count) {
      const [w, h, c = 1] = dims;
      const header = hdu === 0 ? cards : { ...primary, ...cards };
      return readPixels(blob, dataStart, { w, h, c: Math.min(c, 3), bitpix, bzero: cards.BZERO ?? 0, bscale: cards.BSCALE ?? 1, littleEndian: false, planar: true }, header, maxSide);
    }
    offset = dataStart + Math.ceil((count * Math.abs(bitpix) / 8 + (cards.PCOUNT | 0)) / BLOCK) * BLOCK;
  }
  throw new Error('No picture found in this FITS file.');
}

// ---- XISF (PixInsight) ------------------------------------------------------

/** Read an XISF file (uncompressed or zlib): same result as readFits. */
export async function readXisf(source, maxSide = MAX_SIDE) {
  const blob = asBlob(source);
  const dec = new TextDecoder('utf-8');
  const head = await readRange(blob, 0, 16);
  if (dec.decode(head.subarray(0, 8)) !== 'XISF0100') throw new Error('This isn’t an XISF file.');
  const len = new DataView(head.buffer, head.byteOffset + 8, 4).getUint32(0, true);
  const xml = dec.decode(await readRange(blob, 16, 16 + len));
  const img = /<Image\b([^>]*)>([\s\S]*?)<\/Image>|<Image\b([^>]*)\/>/.exec(xml);
  if (!img) throw new Error('No picture found in this XISF file.');
  const attrs = attrMap(img[1] ?? img[3]);
  const body = img[2] ?? '';
  const header = {};
  for (const m of body.matchAll(/<FITSKeyword\b([^>]*)\/?>/g)) {
    const a = attrMap(m[1]);
    if (a.name) header[a.name] = parseCardValue(a.value ?? '');
  }
  // Newer PixInsight keeps the plate solution as properties as well (or instead).
  for (const m of body.matchAll(/<Property\b([^>]*?)(?:\/>|>([\s\S]*?)<\/Property>)/g)) {
    const a = attrMap(m[1]);
    if (a.id) header[`PCL:${a.id}`] = a.value ?? m[2]?.trim() ?? '';
  }
  const [w, h, c = 1] = (attrs.geometry || '').split(':').map(Number);
  const loc = (attrs.location || '').split(':');
  if (!(w > 0 && h > 0) || loc[0] !== 'attachment') throw new Error('This XISF picture is stored in a way that can’t be read here. Save it as FITS.');
  const format = attrs.sampleFormat || 'UInt16';
  const bitpix = { UInt8: 8, UInt16: 16, UInt32: 32, Float32: -32, Float64: -64 }[format];
  if (!bitpix) throw new Error(`XISF samples of type ${format} can’t be read here. Save it as FITS.`);
  let data = blob;
  let start = +loc[1];
  if (attrs.compression) {
    const [kind, , itemSize] = attrs.compression.split(':');
    if (kind !== 'zlib' && kind !== 'zlib+sh') throw new Error(`XISF ${kind} compression can’t be read here. Save it uncompressed, with zlib or as FITS.`);
    let raw = new Uint8Array(await new Response(blob.slice(start, start + +loc[2]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
    if (kind === 'zlib+sh') raw = unshuffle(raw, +itemSize || Math.abs(bitpix) / 8);
    data = new Blob([raw]);
    start = 0;
  }
  const planar = (attrs.pixelStorage || 'Planar') === 'Planar';
  const littleEndian = (attrs.byteOrder || 'little') === 'little';
  // Unsigned integers in XISF are plain unsigned: no BZERO trick as in FITS.
  return readPixels(data, start, { w, h, c: Math.min(c, 3), bitpix, bzero: 0, bscale: 1, littleEndian, planar, unsigned: bitpix > 0, allChannels: c }, header, maxSide);
}

function attrMap(s) {
  const out = {};
  for (const m of (s || '').matchAll(/([\w:]+)\s*=\s*"([^"]*)"/g)) out[m[1]] = m[2].replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  return out;
}

function unshuffle(data, size) {
  const n = Math.floor(data.length / size);
  const out = new Uint8Array(data.length);
  for (let b = 0; b < size; b++) for (let i = 0; i < n; i++) out[i * size + b] = data[b * n + i];
  out.set(data.subarray(n * size), n * size);
  return out;
}

// ---- pixels -------------------------------------------------------------------

// About this much of the file is read at a time.
const CHUNK = 16 * 1024 * 1024;

async function readPixels(blob, start, f, header, maxSide) {
  const { w, h, c, bitpix, bzero, bscale, littleEndian, planar, unsigned } = f;
  const stored = f.allChannels ?? c; // channels in the file (interleaved rows hold them all)
  const size = Math.abs(bitpix) / 8;
  if (start + w * h * (planar ? c : stored) * size > blob.size) throw new Error('This file is shorter than its header says: it may be cut off.');
  const get = {
    8: (dv, o) => dv.getUint8(o),
    16: unsigned ? (dv, o) => dv.getUint16(o, littleEndian) : (dv, o) => dv.getInt16(o, littleEndian),
    32: unsigned ? (dv, o) => dv.getUint32(o, littleEndian) : (dv, o) => dv.getInt32(o, littleEndian),
    '-32': (dv, o) => dv.getFloat32(o, littleEndian),
    '-64': (dv, o) => dv.getFloat64(o, littleEndian),
  }[bitpix];
  if (!get) throw new Error(`Pixels with BITPIX ${bitpix} can’t be read here.`);
  const scale = Math.max(1, Math.ceil(Math.max(w, h) / maxSide));
  const ow = Math.floor(w / scale);
  const oh = Math.floor(h / scale);
  const rowBytes = w * (planar ? 1 : stored) * size; // one row of one plane (planar) or of all channels
  const bandBytes = scale * rowBytes; // the rows that make one output row
  const perRead = Math.max(1, Math.floor(CHUNK / bandBytes));
  const channels = [];
  for (let ch = 0; ch < c; ch++) {
    const out = new Float32Array(ow * oh);
    const planeStart = start + (planar ? ch * h * rowBytes : 0);
    for (let oy = 0; oy < oh; oy += perRead) {
      const n = Math.min(perRead, oh - oy);
      const from = planeStart + oy * bandBytes;
      const bytes = await readRange(blob, from, from + n * bandBytes);
      const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      for (let k = 0; k < n; k++) {
        for (let ox = 0; ox < ow; ox++) {
          let sum = 0;
          let cnt = 0;
          for (let dy = 0; dy < scale; dy++) {
            const row = (k * scale + dy) * rowBytes;
            for (let dx = 0; dx < scale; dx++) {
              const x = ox * scale + dx;
              const v = get(dv, row + (planar ? x : x * stored + ch) * size);
              if (Number.isFinite(v)) { sum += v; cnt++; }
            }
          }
          out[(oy + k) * ow + ox] = cnt ? bzero + bscale * (sum / cnt) : NaN;
        }
      }
    }
    channels.push(out);
  }
  return { width: ow, height: oh, channels, header, scale, fullWidth: w, fullHeight: h };
}

// ---- the plate solution ---------------------------------------------------------

/**
 * The WCS keywords Aladin needs, from a header: a TAN projection with a CD matrix.
 * Accepts CD, PC with CDELT, or CDELT with CROTA2. Null when there's no plate solution.
 * scale shrinks it to match a picture shrunk by that much.
 */
export function wcsFromHeader(h, scale = 1) {
  const num = (k) => (typeof h[k] === 'number' ? h[k] : Number(h[k]));
  const crval1 = num('CRVAL1');
  const crval2 = num('CRVAL2');
  const crpix1 = num('CRPIX1');
  const crpix2 = num('CRPIX2');
  if (![crval1, crval2, crpix1, crpix2].every(Number.isFinite)) return null;
  const ct1 = String(h.CTYPE1 ?? 'RA---TAN');
  const ct2 = String(h.CTYPE2 ?? 'DEC--TAN');
  if (!/^RA/.test(ct1) || !/^DEC/.test(ct2)) return null;
  let cd;
  if (['CD1_1', 'CD1_2', 'CD2_1', 'CD2_2'].some((k) => Number.isFinite(num(k)))) {
    cd = [num('CD1_1') || 0, num('CD1_2') || 0, num('CD2_1') || 0, num('CD2_2') || 0];
  } else {
    const d1 = num('CDELT1');
    const d2 = num('CDELT2');
    if (!Number.isFinite(d1) || !Number.isFinite(d2) || !d1 || !d2) return null;
    if (['PC1_1', 'PC1_2', 'PC2_1', 'PC2_2'].some((k) => Number.isFinite(num(k)))) {
      const pc = (k, dflt) => (Number.isFinite(num(k)) ? num(k) : dflt);
      cd = [d1 * pc('PC1_1', 1), d1 * pc('PC1_2', 0), d2 * pc('PC2_1', 0), d2 * pc('PC2_2', 1)];
    } else {
      const r = ((Number.isFinite(num('CROTA2')) ? num('CROTA2') : 0) * Math.PI) / 180;
      cd = [d1 * Math.cos(r), -d2 * Math.sin(r), d1 * Math.sin(r), d2 * Math.cos(r)];
    }
  }
  if (!cd[0] && !cd[1] || !cd[2] && !cd[3]) return null;
  // Pixel centres: pixel k of the shrunk picture covers pixels (k−1)s+1 … ks of the original.
  const shrink = (p) => (p - 0.5) / scale + 0.5;
  return {
    CTYPE1: 'RA---TAN', CTYPE2: 'DEC--TAN', RADESYS: 'ICRS', EQUINOX: 2000,
    CRVAL1: crval1, CRVAL2: crval2, CRPIX1: shrink(crpix1), CRPIX2: shrink(crpix2),
    CD1_1: cd[0] * scale, CD1_2: cd[1] * scale, CD2_1: cd[2] * scale, CD2_2: cd[3] * scale,
  };
}

/** Sky position of a pixel (1-based, FITS style) through a WCS from wcsFromHeader: { ra, dec } in degrees. */
export function pixelToSky(wcs, x, y) {
  const R = Math.PI / 180;
  const dx = x - wcs.CRPIX1;
  const dy = y - wcs.CRPIX2;
  const xi = (wcs.CD1_1 * dx + wcs.CD1_2 * dy) * R;
  const eta = (wcs.CD2_1 * dx + wcs.CD2_2 * dy) * R;
  const a0 = wcs.CRVAL1 * R;
  const d0 = wcs.CRVAL2 * R;
  const den = Math.cos(d0) - eta * Math.sin(d0);
  const ra = a0 + Math.atan2(xi, den);
  const dec = Math.atan2(Math.sin(d0) + eta * Math.cos(d0), Math.hypot(xi, den));
  return { ra: ((ra / R) % 360 + 360) % 360, dec: dec / R };
}

/** Centre and size of a solved picture: { ra, dec, width, height } (size in degrees). */
export function wcsFootprint(wcs, w, h) {
  const c = pixelToSky(wcs, (w + 1) / 2, (h + 1) / 2);
  const s1 = Math.hypot(wcs.CD1_1, wcs.CD2_1);
  const s2 = Math.hypot(wcs.CD1_2, wcs.CD2_2);
  return { ...c, width: s1 * w, height: s2 * h };
}

// ---- stretching ---------------------------------------------------------------

const mtf = (m, x) => (x <= 0 ? 0 : x >= 1 ? 1 : ((m - 1) * x) / ((2 * m - 1) * x - m));

/**
 * Display pixels (RGBA, top row first) for a picture from readFits/readXisf.
 * Linear data gets an automatic stretch like PixInsight's STF (each colour on its own,
 * which also takes out a colour cast); data that's already stretched is only clipped.
 * Data row 1 goes at the bottom, as FITS pictures are shown. Missing pixels are see-through.
 */
export function stretchToRgba({ width: w, height: h, channels }) {
  const out = new Uint8ClampedArray(w * h * 4);
  const maps = channels.map(channelMap);
  const rgb = channels.length >= 3 ? [0, 1, 2] : [0, 0, 0];
  for (let y = 0; y < h; y++) {
    const row = (h - 1 - y) * w; // data row y+1 is shown h−y from the top
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const o = (row + x) * 4;
      let missing = false;
      for (let k = 0; k < 3; k++) {
        const v = channels[rgb[k]][i];
        if (!Number.isFinite(v)) missing = true;
        out[o + k] = maps[rgb[k]](v);
      }
      out[o + 3] = missing ? 0 : 255;
    }
  }
  return out;
}

/** The stretch for one colour: a function from a pixel value to 0–255. */
export function channelMap(data) {
  const step = Math.max(1, Math.floor(data.length / 200000));
  const sample = [];
  for (let i = 0; i < data.length; i += step) if (Number.isFinite(data[i])) sample.push(data[i]);
  if (!sample.length) return () => 0;
  sample.sort((a, b) => a - b);
  const q = (p) => sample[Math.min(sample.length - 1, Math.max(0, Math.round(p * (sample.length - 1))))];
  const lo = sample[0];
  const hi = q(0.9999) > lo ? q(0.9999) : sample[sample.length - 1];
  if (!(hi > lo)) return () => 0;
  const norm = (v) => (v - lo) / (hi - lo);
  const med = norm(q(0.5));
  // Median absolute deviation, as a standard deviation.
  const devs = sample.map((v) => Math.abs(norm(v) - med)).sort((a, b) => a - b);
  const mad = 1.4826 * devs[Math.floor(devs.length / 2)];
  if (med > 0.15) {
    // Already stretched (a finished picture): just clip the darkest and brightest.
    const a = norm(q(0.001));
    const b = norm(q(0.999)) > a ? norm(q(0.999)) : 1;
    return (v) => (Number.isFinite(v) ? Math.round(255 * Math.min(1, Math.max(0, (norm(v) - a) / (b - a)))) : 0);
  }
  const c0 = Math.max(0, med - 2.8 * mad);
  const m = mtf(0.25, med - c0); // the midtone that puts the background at a quarter
  return (v) => {
    if (!Number.isFinite(v)) return 0;
    const x = (norm(v) - c0) / (1 - c0);
    return Math.round(255 * mtf(m, Math.min(1, Math.max(0, x))));
  };
}

/**
 * A plate solution for a JPEG or PNG from astrometry.net, ready for the sky view.
 * astrometry.net counts a picture's rows from the top (y = 1 is the top row), while
 * the sky view counts them from the bottom, as FITS does: turn it over. It also
 * rescales to the size of our copy when that differs from the one solved (IMAGEW/IMAGEH).
 */
export function wcsForPicture(header, width, height) {
  const solvedW = Number(header.IMAGEW) || width;
  const solvedH = Number(header.IMAGEH) || height;
  const base = wcsFromHeader(header);
  if (!base) return null;
  // Our copy is scaled from the solved picture by width/solvedW (and the same in height).
  const sx = solvedW / width;
  const sy = solvedH / height;
  const crpix1 = (base.CRPIX1 - 0.5) / sx + 0.5;
  const crpix2 = (base.CRPIX2 - 0.5) / sy + 0.5;
  return {
    ...base,
    CRPIX1: crpix1, CRPIX2: height + 1 - crpix2,
    CD1_1: base.CD1_1 * sx, CD1_2: -base.CD1_2 * sy,
    CD2_1: base.CD2_1 * sx, CD2_2: -base.CD2_2 * sy,
  };
}
