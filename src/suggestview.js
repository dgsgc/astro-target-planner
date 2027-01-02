// The Find a target pop-up: a search by name or coordinates, or a few quick questions, then four targets that
// suit the rig, the filters and the night, each with why it was picked and a
// button to show it on the sky. The picking itself is in suggest.js; the list
// (data/suggest.json) is only loaded when the pop-up first opens.

import { readTargets, darkSamples, rankTargets, spreadPicks, kindText, glowText, skyGuess } from './suggest.js';
import { commonsPhoto } from './photos.js';

const STORE = 'astro-mosaic-planner.suggest';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const QUESTIONS = [
  { key: 'filters', label: 'Filters', one: true, options: [
    ['rgb', 'Broadband', 'RGB, LRGB or a colour camera with no filter'],
    ['duo', 'Dual-band', 'Hα and OIII through one filter on a colour camera'],
    ['nb', 'Narrowband', 'Hα, OIII and SII on a mono camera'],
    ['ha', 'Hα only', 'Just Hα, on its own or to add to colour'],
  ] },
  { key: 'kinds', label: 'What do you fancy?', hint: 'Tick one or more. Tap a ticked one again to untick it.', options: [
    ['emission', 'Emission nebulae'], ['galaxy', 'Galaxies'], ['dark', 'Dark nebulae and dust'],
    ['reflection', 'Reflection nebulae'], ['planetary', 'Planetary nebulae'], ['snr', 'Supernova remnants'],
    ['cluster', 'Star clusters'],
  ] },
  { key: 'time', label: 'Time to spend', one: true, options: [
    ['one', 'One night'], ['few', 'A few nights', 'About 10 hours'], ['long', 'A long project', '20 hours or more'],
  ] },
  { key: 'size', label: 'Size', one: true, options: [
    ['one', 'Fits one frame'], ['small', 'Small mosaic', 'Up to 2 × 2'], ['big', 'Big mosaics welcome'],
  ] },
  { key: 'sky', label: 'Your sky', one: true, perRig: true, options: [
    ['1', 'City'], ['2', 'Suburban'], ['3', 'Rural'], ['4', 'Dark site'],
  ] },
  { key: 'familiar', label: 'Familiar or new?', one: true, options: [
    ['classic', 'Classics', 'The well-known showpieces'], ['mix', 'A mix'], ['gems', 'Hidden gems', 'Less often imaged, still good'],
  ] },
];

const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) n.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) n.append(k);
  return n;
};

let hooks = null;
let dialog = null;
let bits = {};
let data = null;
let answers = {};
let ranked = [];
let shown = new Set();
let lastOpts = null;

function load() {
  try { answers = JSON.parse(localStorage.getItem(STORE)) || {}; } catch { answers = {}; }
}
function keep() { localStorage.setItem(STORE, JSON.stringify(answers)); }

const loadData = () => (data ??= fetch(new URL('../data/suggest.json', import.meta.url)).then((r) => (r.ok ? r.json() : null))
  .then((d) => readTargets(d)).catch(() => null));

// The Your sky answer, guessed from a night-lights map for a rig with a site
// and no answer of its own yet. The small map file loads only then.
let glow = null;
const guessed = {};
const loadGlow = () => (glow ??= fetch(new URL('../data/skyglow.json', import.meta.url)).then((r) => (r.ok ? r.json() : null)).catch(() => null));
const hasOwnSky = (rig) => answers.sky?.[rig?.id] != null;
function primeGuess(rig) {
  const site = rig && hooks.site(rig);
  if (!site || hasOwnSky(rig) || rig.id in guessed) return;
  guessed[rig.id] = null;
  loadGlow().then((g) => {
    guessed[rig.id] = skyGuess(g, site.lat, site.lon);
    if (guessed[rig.id] && currentRig() === rig && QUESTIONS[step - 1]?.perRig) renderStep();
  });
}

/** The answer to a question, for this rig where it's per rig, with defaults from the rig. */
function answer(q, rig) {
  if (q.perRig) return answers.sky?.[rig?.id] ?? guessed[rig?.id] ?? '3';
  if (q.key === 'filters') return answers.filters ?? (hooks.rigFilters(rig) || 'rgb');
  if (q.key === 'kinds') return answers.kinds ?? [];
  return answers[q.key] ?? { time: 'few', size: 'small', familiar: 'mix' }[q.key];
}
function setAnswer(q, rig, v) {
  if (q.perRig) answers.sky = { ...(answers.sky || {}), [rig.id]: v };
  else answers[q.key] = v;
  keep();
}

/** Fetch the list quietly ahead of time (after the sky has loaded), so the pop-up opens at once. */
export const warmSuggest = () => { loadData(); };

export function setupSuggest(h) {
  hooks = h;
  load();
  dialog = el('dialog', { class: 'dialog suggest-dialog', 'aria-labelledby': 'suggest-title' });
  bits.close = el('button', { type: 'button', class: 'ghost small', 'aria-label': 'Close', title: 'Close', onclick: () => dialog.close() }, '✕');
  bits.rig = el('select', { 'aria-label': 'Rig', onchange: () => renderStep() });
  bits.when = el('select', { 'aria-label': 'Night or month', onchange: () => { answers.when = bits.when.value; keep(); } });
  bits.progress = el('div', { class: 'suggest-progress', 'aria-hidden': 'true' });
  bits.page = el('div', { class: 'suggest-page' });
  bits.back = el('button', { type: 'button', class: 'ghost suggest-arrow', 'aria-label': 'Previous question', title: 'Previous question', onclick: () => go(step - 1) }, '‹ Prev');
  bits.next = el('button', { type: 'button', class: 'suggest-arrow suggest-next', onclick: () => go(step + 1) });
  bits.count = el('span', { class: 'hint suggest-count' });
  bits.skip = el('input', { type: 'checkbox', onchange: () => { answers.skipImaged = bits.skip.checked; keep(); suggest(); } });
  bits.skipNote = el('span', { class: 'hint' });
  bits.skipRow = el('label', { class: 'suggest-skip' }, bits.skip, el('span', {}, 'Skip targets I’ve already imaged'), bits.skipNote);
  bits.status = el('p', { class: 'hint', role: 'status' });
  bits.results = el('ol', { class: 'suggest-results' });
  bits.more = el('button', { type: 'button', class: 'ghost small', hidden: true, onclick: () => showPicks() }, 'Show more');
  // The page's own search form, shown above the first question.
  bits.search = hooks.search;
  bits.search.hidden = false;
  bits.last = el('button', { type: 'button', class: 'ghost small find-last', onclick: () => openSuggest({ back: true }) }, 'Back to your last suggestions');
  dialog.append(
    el('div', { class: 'dialog-head' }, el('h2', { id: 'suggest-title' }, 'Find a target'), bits.close),
    bits.progress,
    el('div', { class: 'suggest-body' }, bits.search, bits.page),
    el('div', { class: 'suggest-foot' }, bits.back, bits.count, bits.next),
  );
  // ← and → step through the pages, except while a list or field has the keys.
  dialog.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLSelectElement || e.target instanceof HTMLInputElement) return;
    if (e.key === 'ArrowLeft' && step > 0) { e.preventDefault(); go(step - 1); }
    if (e.key === 'ArrowRight' && step < LAST) { e.preventDefault(); go(step + 1); }
  });
  document.body.append(dialog);
}

// Pages: 0 the rig and night, 1–6 the questions, 7 the suggestions.
const LAST = QUESTIONS.length + 1;
let step = 0;
let advanceTimer = 0;
// After Show on the sky, the last suggestions can be gone back to.
let resume = false;

export const finderOpen = () => !!dialog?.open;
export const closeFinder = () => dialog?.close();

export function openSuggest({ back = false } = {}) {
  if (!dialog) return;
  if (back && resume && bits.results.childElementCount) {
    step = LAST;
    renderStep();
    if (!dialog.open) dialog.showModal();
    return;
  }
  const rigs = hooks.rigs();
  const active = hooks.activeRig();
  bits.rig.replaceChildren(...rigs.map((r) => el('option', { value: r.id }, r.name || 'Rig')));
  bits.rig.value = active?.id ?? rigs[0]?.id ?? '';
  const now = hooks.skyNow();
  bits.when.replaceChildren(
    el('option', { value: 'tonight' }, hooks.picked() ? `The night of ${now.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` : 'Tonight'),
    ...MONTHS.map((m, i) => el('option', { value: String(i + 1) }, `In ${m}`)),
  );
  bits.when.value = answers.when && answers.when !== 'tonight' ? answers.when : 'tonight';
  const pics = hooks.pictures();
  bits.skipRow.hidden = !pics.length;
  bits.skip.checked = answers.skipImaged ?? true;
  bits.skipNote.textContent = ` (${pics.length} solved picture${pics.length === 1 ? '' : 's'} in Your images)`;
  step = 0;
  renderStep();
  bits.search.querySelector('[role="status"]').textContent = '';
  dialog.showModal();
  // Straight to typing with a mouse and keyboard; on a touch screen the keyboard would cover the rest.
  if (matchMedia('(pointer: fine)').matches) bits.search.querySelector('input').select();
  loadData(); // start fetching the list while the questions are answered
}

function currentRig() {
  return hooks.rigs().find((r) => r.id === bits.rig.value) ?? null;
}

function go(to) {
  clearTimeout(advanceTimer);
  resume = false;
  const site = currentRig() && hooks.site(currentRig());
  if (to > 0 && !site) return;
  step = Math.max(0, Math.min(LAST, to));
  renderStep();
  if (step === LAST) suggest();
}

function renderStep() {
  const rig = currentRig();
  const site = rig && hooks.site(rig);
  primeGuess(rig);
  bits.progress.replaceChildren(...Array.from({ length: LAST - 1 }, (_, i) => el('span', { class: i < step ? 'on' : '' })));
  bits.search.hidden = step !== 0;
  bits.progress.hidden = step === 0;
  bits.back.disabled = step === 0;
  bits.back.style.visibility = step === 0 ? 'hidden' : '';
  bits.count.textContent = step && step < LAST ? `${step} of ${LAST - 1}` : '';
  bits.next.hidden = step === LAST;
  bits.next.textContent = step === LAST - 1 ? 'Suggest ›' : step ? 'Next ›' : 'Suggest targets ›';
  bits.next.setAttribute('aria-label', step === LAST - 1 ? 'Suggest' : step ? 'Next' : 'Suggest targets');
  bits.next.disabled = !site;
  if (step === 0) {
    const note = el('p', { class: 'hint suggest-note', hidden: !!site },
      rig ? `${rig.name || 'This rig'} has no location yet. Set its latitude and longitude in the rig’s settings, so the suggestions are for your sky.` : 'Add a rig first.');
    bits.page.replaceChildren(
      el('h3', {}, 'Or get suggestions'),
      el('p', { class: 'hint' }, 'Targets are picked for the rig’s frame and site, up in the dark on that night (or mid-month), and away from the Moon when it matters.'),
      el('div', { class: 'suggest-row' }, el('label', {}, 'Rig', bits.rig), el('label', {}, 'When', bits.when)),
      note,
      resume && bits.results.childElementCount ? bits.last : '',
    );
    return;
  }
  if (step === LAST) {
    bits.page.replaceChildren(bits.skipRow, bits.status, bits.results, bits.more);
    return;
  }
  const q = QUESTIONS[step - 1];
  const value = answer(q, rig);
  const list = el('div', { class: `suggest-options${q.one ? '' : ' multi'}`, role: 'group', 'aria-label': q.label });
  const option = (v, text, sub, on, onclick) => el('button', { type: 'button', class: `suggest-option${on ? ' on' : ''}`, 'aria-pressed': String(on), onclick },
    el('span', {}, text), sub ? el('span', { class: 'hint' }, sub) : null);
  for (const [v, text, sub] of q.options) {
    const on = q.one ? value === v : value.includes(v);
    list.append(option(v, text, sub, on, () => {
      if (q.one) {
        setAnswer(q, rig, v);
        renderStep();
      } else {
        const cur = answer(q, rig);
        setAnswer(q, rig, cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v]);
        renderStep();
      }
    }));
  }
  if (!q.one) {
    list.append(option('', 'Anything', 'No preference: any kind', !value.length, () => {
      setAnswer(q, rig, []);
      renderStep();
    }));
  }
  bits.page.replaceChildren(...[
    el('h3', {}, q.label),
    q.hint ? el('p', { class: 'hint' }, q.hint) : null,
    q.perRig ? el('p', { class: 'hint' }, !hasOwnSky(rig) && guessed[rig?.id]
      ? `A guess for ${rig?.name || 'this rig'}’s site from NASA’s night-lights map. Pick another if your sky is different; it’s kept for this rig.`
      : `Kept for ${rig?.name || 'this rig'}’s site.`) : null,
    list,
  ].filter(Boolean));
  list.querySelector('.on')?.focus({ preventScroll: true });
}

async function suggest() {
  const rig = currentRig();
  const site = rig && hooks.site(rig);
  if (!site) return;
  bits.results.replaceChildren();
  bits.results.style.maxHeight = '';
  bits.results.classList.remove('capped');
  bits.more.hidden = true;
  bits.status.textContent = 'Finding targets…';
  const targets = await loadData();
  if (!targets) { bits.status.textContent = 'Couldn’t load the target list. Check the connection and try again.'; return; }
  // Let the "Finding" line show before the work.
  await new Promise((r) => setTimeout(r, 20));
  const tonight = bits.when.value === 'tonight';
  const noon = tonight ? hooks.nightNoon(rig) : hooks.monthNoon(rig, Number(bits.when.value));
  const samples = darkSamples({ lat: site.lat, lon: site.lon, noon });
  const frame = hooks.frame(rig);
  const t0 = performance.now();
  lastOpts = {
    site, samples, frame: { w: frame.width, h: frame.height }, scale: hooks.scale(rig),
    filters: answer(QUESTIONS[0], rig), kinds: answer(QUESTIONS[1], rig), time: answer(QUESTIONS[2], rig),
    size: answer(QUESTIONS[3], rig), sky: Number(answer(QUESTIONS[4], rig)), familiar: answer(QUESTIONS[5], rig),
    pictures: bits.skip.checked && !bits.skipRow.hidden ? hooks.pictures().map((p) => p.corners).filter(Boolean) : [],
    skipNear: hooks.targets().map((t) => ({ ra: t.ra, dec: t.dec })),
    moonKeep: hooks.moonKeep(), tonight, rig,
  };
  ranked = rankTargets(targets, lastOpts);
  shown = new Set();
  console.debug(`Suggest: ${ranked.length} of ${targets.length} in ${(performance.now() - t0).toFixed(0)} ms`);
  const when = tonight ? (hooks.picked() ? 'that night' : 'tonight') : `in ${MONTHS[Number(bits.when.value) - 1]}`;
  if (!samples.length) bits.status.textContent = `The sky doesn’t get dark enough ${when} at ${rig.name || 'this rig'}’s site.`;
  else if (!ranked.length) bits.status.textContent = 'Nothing fits all of that. Go back and try more kinds, a bigger size or another month.';
  else {
    const kq = QUESTIONS.find((q) => q.key === 'kinds');
    const picked = lastOpts.kinds.map((k) => kq.options.find(([v]) => v === k)?.[1].toLowerCase()).filter(Boolean);
    const what = picked.length ? picked.join(picked.length === 2 ? ' and ' : ', ') : 'targets of any kind';
    bits.status.textContent = `${ranked.length} ${ranked.length === 1 && !picked.length ? 'target' : 'targets'} fit ${when} with ${rig.name || 'this rig'} (${what}). The best of them:`;
  }
  showPicks();
}

function showPicks() {
  const o = lastOpts;
  const picks = spreadPicks(ranked, { n: 4, frame: o.frame, oneKind: o.kinds.length === 1, shown });
  // Show more keeps the pop-up the size of the first four and scrolls the list.
  const more = shown.size > 0;
  if (more && !bits.results.style.maxHeight) {
    bits.results.style.maxHeight = `${bits.results.offsetHeight}px`;
    bits.results.classList.add('capped');
  }
  const cards = picks.map(card);
  for (const [i, p] of picks.entries()) { shown.add(p.t.name); bits.results.append(cards[i]); }
  if (more && cards[0]) cards[0].scrollIntoView({ block: 'start', behavior: 'smooth' });
  bits.more.hidden = shown.size >= ranked.length;
}

const time = (d) => d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', timeZone: hooks.zone(lastOpts.rig) });
const sizeWords = (t) => (Math.round(t.maj) === Math.round(t.min) ? `${Math.round(t.maj)}′` : `${Math.round(t.maj)}′ × ${Math.round(t.min)}′`);

function card(p) {
  const { t, night, frames } = p;
  const o = lastOpts;
  // Framed on the object itself (a little room round it), not the rig's frame: small galaxies fill the picture.
  const fov = Math.max(0.08, Math.min(8, t.maj / 60 * 1.6));
  const pic = `https://alasky.cds.unistra.fr/hips-image-services/hips2fits?hips=CDS%2FP%2FDSS2%2Fcolor&width=320&height=220&projection=TAN&format=jpg&fov=${fov.toFixed(3)}&ra=${t.ra.toFixed(4)}&dec=${t.dec.toFixed(4)}`;
  const fit = frames.panels === 1 ? 'Fits one frame' : `${frames.across} × ${frames.down} mosaic`;
  const when = o.tonight && night.start
    ? `${night.hours.toFixed(1)} h, ${time(night.start)}–${time(night.end)}`
    : `${night.hours.toFixed(1)} h a night`;
  const why = [glowText(t, o.filters), `${fit} with ${o.rig.name || 'this rig'}`, when];
  if (o.tonight && p.moonNote === 'close') why.push(`Moon ${Math.round(p.moonSep)}° away`);
  const nights = Math.max(1, Math.ceil(p.need / Math.max(1, night.hours)));
  const name = t.common ? `${t.common}` : t.name;
  // The DSS colour survey, framed on the object and brightened a little in the page (style.css):
  // what's really there, rather than a Hubble photo no backyard rig will match.
  const img = el('img', { src: pic, alt: '', loading: 'lazy', width: 160, height: 110, class: 'survey' });
  // An amateur photo from Wikimedia Commons, where there is one: the arrows flip between the two.
  const picBox = el('div', { class: 'suggest-pic' }, img);
  commonsPhoto(t.name, t.common).then((ph) => {
    if (!ph) return;
    const photo = el('img', { src: ph.thumb, alt: '', loading: 'lazy', width: 160, height: 110, class: 'photo', hidden: true });
    const label = el('span', { class: 'suggest-pic-label' }, 'Survey (DSS)');
    const credit = el('a', { class: 'suggest-pic-label', href: ph.page, target: '_blank', rel: 'noopener', hidden: true, title: `${ph.author}, ${ph.licence}, on Wikimedia Commons` }, `Photo: ${ph.author.length > 22 ? `${ph.author.slice(0, 21)}…` : ph.author}`);
    let showPhoto = false;
    const flip = () => {
      showPhoto = !showPhoto;
      photo.hidden = !showPhoto; img.hidden = showPhoto;
      credit.hidden = !showPhoto; label.hidden = showPhoto;
    };
    const arrow = (cls, text, aria) => el('button', { type: 'button', class: `suggest-flip ${cls}`, 'aria-label': aria, title: aria, onclick: flip }, text);
    photo.addEventListener('error', () => { if (showPhoto) flip(); picBox.classList.remove('flippable'); }, { once: true });
    picBox.classList.add('flippable');
    picBox.append(photo, label, credit, arrow('prev', '‹', 'Switch between the survey picture and a photo'), arrow('next', '›', 'Switch between the survey picture and a photo'));
  });
  const row = el('li', { class: 'suggest-card' },
    picBox,
    el('div', { class: 'suggest-text' },
      el('b', {}, name, t.common ? el('span', { class: 'hint' }, ` ${t.name}`) : null),
      el('span', { class: 'hint' }, `${kindText(t.kind)} · ${sizeWords(t)}${t.tier === 0 ? ' · less often imaged' : ''}`),
      el('span', {}, why.filter(Boolean).join(' · ')),
      el('span', { class: 'hint' }, `About ${Math.round(p.need)} h for a good picture: ${nights === 1 ? 'one night' : `about ${nights} nights`} like this.`),
      el('span', { class: 'suggest-buttons' },
        el('button', { type: 'button', class: 'small', onclick: () => { resume = true; dialog.close(); hooks.show(t, frames, o.rig); } }, 'Show on the sky'),
        el('button', { type: 'button', class: 'ghost small', title: 'Not this one: show another instead', onclick: () => {
          row.remove();
          const next = spreadPicks(ranked, { n: 1, frame: o.frame, oneKind: o.kinds.length === 1, shown });
          for (const q of next) { shown.add(q.t.name); bits.results.append(card(q)); }
        } }, 'Not this'),
      ),
    ),
  );
  return row;
}
