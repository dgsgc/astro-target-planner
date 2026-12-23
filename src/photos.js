// Amateur photos of a target from Wikimedia Commons, for the Suggest a target
// cards: a real picture to flip to beside the survey one. Professional pictures
// (Hubble, ESO and the like, and the sky surveys) are left out, since no
// backyard rig will match them; so are maps, charts and drawings.

const API = 'https://commons.wikimedia.org/w/api.php';
const PRO = /NASA|\bESA\b|Hubble|\bESO\b|JWST|Webb|Spitzer|Chandra|NOIRLab|NOAO|Kitt Peak|Gemini|Subaru|CFHT|Digiti[sz]ed Sky|\bDSS\b|2MASS|\bWISE\b|Pan-?STARRS|\bSDSS\b|Sloan|Herschel|GALEX|Mount Lemmon|Adam Block|\bVLT\b|VISTA|Caltech|Palomar|Rubin/i;
const NOT_PHOTO = /\bmap\b|chart|finder|diagram|location|constellation|sketch|drawing|logo|spectrum|plot/i;
const strip = (html) => String(html ?? '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const squash = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Ways a target's name is written in file names: "Sh2-155", "Sh 2-155", "Sharpless 155", "M106", "Messier 106". */
export function nameForms(name, common) {
  const out = new Set([name, common].filter(Boolean).map(squash));
  let m;
  if ((m = /^M ?(\d+)$/i.exec(name))) out.add(`messier${m[1]}`);
  if ((m = /^Sh ?2-(\d+)$/i.exec(name))) { out.add(`sh2${m[1]}`); out.add(`sharpless${m[1]}`); }
  return [...out];
}

/** Whether a file's name or description is about this target (and not, say, NGC 70 for NGC 7). */
export function mentions(text, forms) {
  const s = String(text).toLowerCase();
  return forms.some((f) => {
    // Any spaces, dashes or dots may sit between the letters: "NGC 7822", "ngc-7822", "Sh 2-155".
    const body = [...f].map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^a-z0-9]*');
    return new RegExp(`(?<![a-z0-9])${body}${/\d$/.test(f) ? '(?![0-9])' : ''}`).test(s);
  });
}

/** Picks the first usable amateur photo from a Commons search answer, or null. */
export function pickPhoto(pages, forms) {
  for (const p of Object.values(pages ?? {}).sort((a, b) => (a.index ?? 99) - (b.index ?? 99))) {
    const ii = p.imageinfo?.[0];
    const m = ii?.extmetadata ?? {};
    const get = (k) => strip(m[k]?.value);
    const title = String(p.title ?? '').replace(/^File:/, '');
    const about = `${title} ${get('ImageDescription')} ${get('ObjectName')}`;
    const who = `${get('Artist')} ${get('Credit')}`;
    const licence = get('LicenseShortName');
    if (!ii?.thumburl || (ii.width ?? 0) < 600) continue;
    if (PRO.test(`${about} ${who}`) || NOT_PHOTO.test(title)) continue;
    if (!/CC|Public domain|PD/i.test(licence)) continue;
    if (!mentions(about, forms)) continue;
    return { thumb: ii.thumburl, page: ii.descriptionurl, author: get('Artist') || 'Unknown', licence };
  }
  return null;
}

const found = new Map();
/** An amateur photo of a target from Commons: { thumb, page, author, licence }, or null. */
export function commonsPhoto(name, common) {
  const key = `${name}|${common ?? ''}`;
  if (!found.has(key)) {
    const forms = nameForms(name, common);
    const search = async (q) => {
      const url = `${API}?${new URLSearchParams({
        action: 'query', format: 'json', origin: '*', generator: 'search', gsrsearch: `filetype:bitmap ${q}`,
        gsrnamespace: '6', gsrlimit: '15', prop: 'imageinfo', iiprop: 'url|extmetadata|size', iiurlwidth: '320',
      })}`;
      const res = await fetch(url, { priority: 'low' });
      if (!res.ok) return null;
      return pickPhoto((await res.json()).query?.pages, forms);
    };
    found.set(key, (async () => {
      try { return (await search(name)) ?? (common ? await search(common) : null); } catch { return null; }
    })());
  }
  return found.get(key);
}
