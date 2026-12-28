// The "Tonight" Home Screen widget in the iPhone and iPad app: the planner works out the nights ahead
// here, and the app keeps them for the widget to show with the app closed (see apple/Widget).
// Times are seconds since 1970, so a clock change or another time zone can't shift them; the widget
// writes them in the site's own time zone. No position is included, only times and target names.
import { altAz, crossings, floorAt, moonIllumination, moonWaxing, nightSamples } from './sky.js';
import { siteNoon } from './zone.js';

export const WIDGET_NIGHTS = 30;
export const WIDGET_TARGETS = 5;
const STEP = 5;               // minutes between samples
const DAY = 86400000;
const sec = (d) => (d ? Math.round(d.getTime() / 1000) : null);
const round = (v, n) => Math.round(v * 10 ** n) / 10 ** n;

/** Where a target is high enough while it's dark: [[from, to], …], in seconds. */
function spells(t, samples, lat, lon, dark) {
  const out = [];
  let open = null;
  let last = null;
  // Height above the lowest usable altitude; crossings are found between samples.
  for (const time of [dark[0], ...samples.filter((s) => s.time > dark[0] && s.time < dark[1]).map((s) => s.time), dark[1]]) {
    const at = altAz(t.ra, t.dec, lat, lon, time);
    const over = at.alt - floorAt(at, t.minAlt, t.horizon);
    const cross = last && (over >= 0) !== (last.over >= 0)
      ? new Date(last.time.getTime() + (time - last.time) * (last.over / (last.over - over))) : null;
    if (over >= 0 && !open) open = cross ?? time;
    if (over < 0 && open) { out.push([open, cross]); open = null; }
    last = { time, over };
  }
  if (open) out.push([open, dark[1]]);
  // Under ten minutes isn't worth a line (and a jagged horizon can make many).
  return out.filter(([a, b]) => b - a >= 600000).map(([a, b]) => [sec(a), sec(b)]);
}

/** One night at a site: noon is the site's local noon on the day it begins. */
export function widgetNight({ lat, lon, noon, end, targets = [] }) {
  const s = nightSamples({ ra: 0, dec: 0, lat, lon, noon, step: STEP }).filter((p) => p.time <= end);
  const below = (level) => {
    const c = crossings(s, 'sun', level);
    if (!s.some((p) => p.sun < level)) return null;
    return [c.down[0] ?? noon, c.up.at(-1) ?? end];
  };
  const night = below(-0.833);
  if (!night) return { end: sec(end), sun: null };   // midnight sun
  const full = below(-18);
  // As everywhere in the planner: with no full darkness, deep twilight counts (the Sun under -12 degrees).
  const dark = full ?? below(-12);
  const [a, b] = night;
  const up = s.filter((p) => p.time >= a && p.time <= b);
  const m = crossings(up, 'moon', 0);
  const top = up.reduce((p, q) => (q.moon > p.moon ? q : p), up[0]);
  const mid = new Date((a.getTime() + b.getTime()) / 2);
  const where = (d) => round((d - a) / (b - a), 3);
  const curve = up.filter((_, i) => i % 4 === 0 || i === up.length - 1).map((p) => [where(p.time), round(p.moon, 1)]);
  const list = !dark ? [] : targets.map((t) => ({ name: t.name, fav: !!t.fav, up: spells(t, s, lat, lon, dark) }))
    .filter((t) => t.up.length)
    .map((t) => ({ ...t, total: t.up.reduce((n, [x, y]) => n + y - x, 0) }))
    .sort((x, y) => y.fav - x.fav || y.total - x.total)
    .slice(0, WIDGET_TARGETS)
    .map((t, rank) => ({ ...t, rank }))
    .sort((x, y) => x.up[0][0] - y.up[0][0] || x.up.at(-1)[1] - y.up.at(-1)[1])
    .map(({ name, up: u, rank }) => ({ name, up: u, rank }));
  return {
    // It's "tonight" until sunrise; then the widget moves on to the next.
    end: sec(b),
    sun: [sec(a), sec(b)],
    polar: !crossings(s, 'sun', -0.833).down.length,   // the Sun doesn't rise at all
    twilight: [below(-6), below(-12)].map((p) => p && p.map(sec)),
    dark: dark && dark.map(sec),
    full: !!full,
    moon: {
      lit: round(moonIllumination(mid), 3), waxing: moonWaxing(mid),
      rise: sec(m.up[0]), set: sec(m.down[0]),
      top: round(top.moon, 1), topAt: where(top.time), curve,
    },
    targets: list,
  };
}

/**
 * Everything the widget needs, worked out a night at a time so the page never stalls.
 * site: { lat, lon, tz } or null. targets: { name, ra, dec, fav, minAlt, horizon } at that site;
 * saved: how many targets there are altogether.
 */
export async function widgetData({ site, targets = [], saved = targets.length, now = new Date(), nights = WIDGET_NIGHTS, pause = async () => {} }) {
  const out = { v: 1, made: sec(now), site: !!site, saved, here: targets.length, tz: site?.tz ?? null, nights: [] };
  if (!site) return out;
  for (let i = 0; i < nights; i++) {
    const noon = siteNoon(now, site.tz, i);
    out.nights.push(widgetNight({ ...site, noon, end: siteNoon(now, site.tz, i + 1), targets }));
    await pause();
  }
  // After a sunrise but before noon, the first one is already over.
  out.nights = out.nights.filter((n) => n.end * 1000 > now.getTime());
  return out;
}

/** What the nights depend on: the same text means there's nothing new to work out. */
export const widgetKey = ({ site, targets = [], saved = targets.length, now = new Date() }) => JSON.stringify([
  site && [site.lat, site.lon, site.tz, Math.floor(siteNoon(now, site.tz).getTime() / DAY)], saved,
  targets.map((t) => [t.name, round(t.ra, 3), round(t.dec, 3), !!t.fav, t.minAlt, t.horizon]),
]);
