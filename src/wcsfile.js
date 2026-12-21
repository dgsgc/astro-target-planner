// ASTAP's .wcs files: the plate solution it writes beside a picture it solved.

import { readFitsHeader } from './fits.js';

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
