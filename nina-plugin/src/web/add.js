// The Add page. The planner opens it with the plan after # in the link:
//   #p=<base64url JSON {v: 1, id, rig, items: [{label, panels, request}]}>
// Everything from the link is shown as text only, and nothing is added until
// you press Add. The first time, this browser pairs with N.I.N.A.: the plugin's
// page there shows a one-off code, typed here, which gets a token kept in this
// browser for this address (see Access.cs).
'use strict';

function fromLink() {
  const m = /[#&]p=([A-Za-z0-9_-]+)/.exec(location.hash);
  if (!m) return null;
  try {
    const b64 = m[1].replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
    const plan = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
    if (plan?.v !== 1 || !Array.isArray(plan.items) || !plan.items.length) return null;
    return plan;
  } catch {
    return null;
  }
}


const doneKey = (id) => `mpb-sent-${id}`;
function doneAt(id) {
  try { return localStorage.getItem(doneKey(id)); } catch { return null; }
}

const exposureText = (e) => `${e.filter ? `${e.filter} ` : ''}${e.count} × ${e.exposure} s`;

// Matching the planner's filters (L, R, G, B, Ha, SII, OIII) to this profile's
// filter names, which people choose themselves (H, H-Alpha, O3, Lum…). The same
// rules as the planner's src/filters.js (a test there checks ALIASES match).
const ALIASES = {
  L: ['l', 'lum', 'luminance', 'lumi', 'lu'],
  R: ['r', 'red'],
  G: ['g', 'green', 'grn', 'gr', 'gree'],
  B: ['b', 'blue', 'blu', 'bl'],
  Ha: ['ha', 'h', 'halpha', 'hα', 'hydrogenalpha', 'h_alpha', 'hal', 'halp'],
  OIII: ['oiii', 'o', 'o3', 'oxygen', 'oxygeniii', 'oxy'],
  SII: ['sii', 's', 's2', 'sulfur', 'sulphur', 'sulfurii', 'sulphurii', 'sul', 'sulf'],
};
const filterKey = (name) => String(name ?? '').toLowerCase()
  .replace(/^\s*(slot\s*)?#?\d+\s*[:.)\-–]?\s*/, '')
  .replace(/\s*\(\s*\d+\s*\)\s*$/, '')
  .replace(/filter/g, '')
  .replace(/[\s.-]/g, '');
function matchFilter(wanted, options) {
  const w = filterKey(wanted);
  if (!w) return null;
  const same = options.filter((o) => filterKey(o) === w);
  if (same.length) return same.length === 1 ? same[0] : null;
  const group = Object.entries(ALIASES).find(([k, v]) => k.toLowerCase() === w || v.includes(w))?.[1];
  if (!group) return null;
  const hits = options.filter((o) => group.includes(filterKey(o)));
  return hits.length === 1 ? hits[0] : null;
}
// The choices made on this page, per profile, so they're set once.
const mapKey = (profileId) => `mpb-filters-${profileId}`;
function rememberedMap(profileId) {
  try { return JSON.parse(localStorage.getItem(mapKey(profileId)) || '{}') || {}; } catch { return {}; }
}

const BIG_DB = 250 * 1024 * 1024;

function size(bytes) {
  return bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
}

// A big Target Scheduler database means big safety copies; too little free space means the bridge will refuse to add.
function showDisk(d) {
  if (!d || !(d.dbBytes > 0)) return;
  const el = $('disk');
  const lowSpace = d.freeBytes >= 0 && d.freeBytes < d.neededBytes;
  if (lowSpace) {
    el.textContent = `Not enough free disk space: the bridge copies Target Scheduler's database (${size(d.dbBytes)}) before adding, and needs ${size(d.neededBytes)} free, but there's only ${size(d.freeBytes)}. Free up some space, then press Add. Old copies are in ${d.backupDir}.`;
    el.className = 'bad';
    el.hidden = false;
  } else if (d.dbBytes >= BIG_DB) {
    el.textContent = `Target Scheduler's database is large (${size(d.dbBytes)}). The bridge keeps a copy from before each of the last ${d.keepBackups} sends, which can take up to about ${size(d.dbBytes * d.keepBackups)} (${size(d.backupsBytes)} now, ${size(d.freeBytes)} free). They're in ${d.backupDir}; you can delete old ones there.`;
    el.className = 'warn';
    el.hidden = false;
  }
}

// ---- the camera's angle --------------------------------------------------
// The plan's angle (position angle, east of north) against the camera's: the
// rotator's, or a plate solve of N.I.N.A.'s newest light frame. Frames 180°
// apart cover the same sky, so the difference is taken modulo 180°.
const ANGLE_TOLERANCE = 3;
const planAngle = (plan) => {
  const item = plan.items[0];
  const a = Number.isFinite(item?.angle) ? item.angle : item?.request?.targets?.[0]?.rotation;
  return Number.isFinite(a) ? a : null;
};
const angleOff = (a, b) => { const d = Math.abs(((a - b) % 180 + 180) % 180); return Math.min(d, 180 - d); };
const deg = (a) => `${Math.round(a * 10) / 10}°`;

function showAngle(plan) {
  const want = planAngle(plan);
  if (want == null) return;
  const card = $('angle');
  const text = $('angle-text');
  const read = $('angle-read');
  const use = $('angle-use');
  card.hidden = false;
  const compare = (have, source) => {
    const off = angleOff(have, want);
    const ok = off <= ANGLE_TOLERANCE;
    text.className = ok ? 'ok' : 'warn';
    text.textContent = ok
      ? `${source} ${deg(have)}, and the plan uses ${deg(want)}: they match.`
      : `${source} ${deg(have)}, but the plan uses ${deg(want)} (${deg(off)} apart), so the frames won't line up with the plan. Turn the camera to ${deg(want)}, or use the camera's angle in the planner and send again.`;
    use.hidden = ok;
    use.textContent = `Use ${deg(have)} for ${plan.rig || 'this rig'} in the planner`;
    use.onclick = () => {
      for (const origin of PLANNER_ORIGINS) {
        try { window.opener?.postMessage({ app: 'mosaic-planner-bridge', cameraAngle: have, id: plan.id }, origin); } catch { /* closed */ }
      }
      use.disabled = true;
      use.textContent = window.opener ? `Sent to the planner: send the targets again from there` : 'The planner tab was closed: set the angle in the planner yourself';
    };
  };
  const solve = async () => {
    read.disabled = true;
    read.textContent = 'Solving the latest frame…';
    try {
      const { solve: s } = await api('/mpb/v1/angle', { solve: true });
      const when = new Date(s.frameAt * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      compare(s.angle, `Solved from the frame taken at ${when}, the camera is at`);
      read.hidden = true;
    } catch (e) {
      text.className = 'bad';
      text.textContent = e.message;
      read.disabled = false;
      read.textContent = 'Try again';
    }
  };
  read.onclick = solve;
  api('/mpb/v1/angle').then((info) => {
    if (info.rotator) { compare(info.rotator.angle, `The rotator (${info.rotator.name}) is at`); return; }
    if (info.solve) { compare(info.solve.angle, 'From the last solve, the camera is at'); return; }
    text.className = 'meta';
    text.textContent = info.frame
      ? `The plan uses ${deg(want)}. With no rotator, N.I.N.A. doesn't keep the camera's angle: the bridge can plate solve the latest light frame to find it (nothing moves).`
      : `The plan uses ${deg(want)}. With no rotator, N.I.N.A. doesn't keep the camera's angle. Take a light frame or snapshot in N.I.N.A., reload this page, and the bridge can plate solve it to check.`;
    read.hidden = !info.frame;
  }).catch(() => { card.hidden = true; });
}

async function start() {
  const plan = fromLink();
  let status;
  try {
    status = await api('/mpb/v1/status');
  } catch (e) {
    if (e instanceof NeedsPairing) { askToPair(e.message); return; }
    $('conn').textContent = `Can't read Target Scheduler: ${e.message}`;
    $('conn').className = 'sub bad';
    return;
  }
  const profile = status.profiles.find((p) => p.id === status.profileId)?.name ?? 'the active profile';
  $('conn').textContent = `N.I.N.A. profile “${profile}”${status.filters?.length ? `, filters ${status.filters.join(', ')}` : ''}`;
  showDisk(status.disk);
  if (!status.schemaOk) {
    $('intro').textContent = `Target Scheduler's database is a version this plugin doesn't know (${status.schema}), so it won't write to it. Update the Mosaic Planner Bridge plugin.`;
    $('intro').className = 'bad';
    return;
  }
  if (!plan) {
    $('intro').textContent = `The bridge is running. To add targets, press Send to N.I.N.A. in the planner's Send window; it opens this page with them. Target Scheduler has ${plural(status.projects.length, 'project')} on this profile.`;
    $('add').hidden = true;
    return;
  }

  $('intro').textContent = `${plan.rig ? `From the planner, for ${plan.rig}. ` : 'From the planner. '}Check the targets, then press Add.`;
  // Filters: each of the planner's filters → one of this profile's.
  const wanted = [...new Set(plan.items.flatMap((item) => (item.request?.exposures || []).map((e) => String(e.filter || '').trim())).filter(Boolean))];
  const wheel = Array.isArray(status.filters) ? status.filters : [];
  const filterSel = {};
  if (wanted.length) {
    $('filters').hidden = false;
    if (!wheel.length) {
      $('filters-hint').textContent = `This N.I.N.A. profile has no filters set up, so Target Scheduler can't shoot the ${wanted.join(', ')} lines until the filter wheel has them.`;
      $('filters-hint').className = 'warn meta';
    } else {
      const remembered = rememberedMap(status.profileId);
      $('filters-hint').textContent = 'Which of this profile’s filters to use for each of the planner’s. Change any that are wrong; they’re remembered for next time.';
      for (const f of wanted) {
        const pick = wheel.includes(remembered[f]) ? remembered[f] : matchFilter(f, wheel);
        const sel = el('select', { ariaLabel: `N.I.N.A. filter for ${f}` },
          el('option', { value: '' }, 'Choose…'), ...wheel.map((w) => el('option', { value: w }, w)));
        sel.value = pick || '';
        filterSel[f] = sel;
        $('filter-rows').append(el('label', { class: 'frow' }, el('b', {}, f), sel));
      }
    }
  }
  const unchosen = () => Object.entries(filterSel).filter(([, sel]) => !sel.value).map(([f]) => f);
  const filterFor = (f) => filterSel[f]?.value || f;

  const selects = [];
  for (const item of plan.items) {
    const req = item.request || {};
    const exps = Array.isArray(req.exposures) ? req.exposures : [];
    const targets = Array.isArray(req.targets) ? req.targets : [];
    const into = el('select', { ariaLabel: `Project for ${item.label}` },
      el('option', { value: '' }, `New project “${req.projectName || item.label}”`),
      ...status.projects.map((p) => el('option', { value: String(p.id) }, `${p.name} (${plural(p.targets, 'target')}${p.isMosaic ? ', mosaic' : ''})`)));
    selects.push(into);
    $('items').append(el('section', { class: 'card' },
      el('p', { class: 'name' }, String(item.label || req.projectName || 'Target')),
      el('p', { class: 'meta' }, `${targets.length > 1 ? `Mosaic, ${plural(targets.length, 'panel')}` : 'Single target'} · ${exps.map(exposureText).join(', ') || 'no exposures'}${targets.length > 1 ? ' on each panel' : ''}`
        + (Number.isFinite(req.minimumAltitude) ? ` · minimum altitude ${req.minimumAltitude}°` : '')),
      el('label', { class: 'into' }, 'Into', into)));
  }

  showAngle(plan);

  const btn = $('add');
  btn.textContent = plan.items.length > 1 ? `Add ${plan.items.length} targets to Target Scheduler` : 'Add to Target Scheduler';
  let again = false;
  const earlier = doneAt(plan.id);
  if (earlier) {
    again = true;
    $('again').hidden = false;
    $('again').textContent = `You added these from this link on ${new Date(Number(earlier)).toLocaleString()}. Pressing Add again adds them a second time.`;
    btn.textContent = 'Add again';
  }
  const label = btn.textContent;
  const refresh = () => {
    const left = unchosen();
    for (const [f, sel] of Object.entries(filterSel)) sel.classList.toggle('need', !sel.value);
    btn.disabled = left.length > 0;
    btn.textContent = left.length ? `Choose a filter for ${left.join(', ')}` : label;
  };
  for (const sel of Object.values(filterSel)) sel.addEventListener('change', refresh);
  refresh();

  btn.addEventListener('click', async () => {
    if (unchosen().length) return;
    btn.disabled = true;
    const out = $('result');
    out.hidden = false;
    out.className = 'card';
    out.replaceChildren(el('p', { class: 'meta' }, 'Adding…'));
    const lines = [];
    // A repeat of the same send (a double click, a reload) gets the first answer back;
    // "Add again" is a new send.
    const sendBase = again ? `${plan.id}-again-${Date.now()}` : plan.id;
    try {
      for (const [i, item] of plan.items.entries()) {
        const req = { ...item.request, profileId: status.profileId, sendId: `${sendBase}-${i}` };
        req.exposures = (req.exposures || []).map((e) => ({ ...e, filter: e.filter ? filterFor(String(e.filter).trim()) : e.filter }));
        const projectId = selects[i].value ? Number(selects[i].value) : null;
        if (projectId) { req.projectId = projectId; delete req.projectName; } else delete req.projectId;
          const { result } = await api('/mpb/v1/add', req);
        lines.push(`${result.targetNames.length > 1 ? `${result.targetNames.length} panels of ${item.label}` : item.label} → ${result.newProject ? 'new project' : 'project'} “${result.projectName}”`
          + (result.newTemplates.length ? ` (new exposure template${result.newTemplates.length > 1 ? 's' : ''} ${result.newTemplates.join(', ')})` : '')
          + (result.templateChoices?.length ? ` (used exposure template${result.templateChoices.length > 1 ? 's' : ''} ${result.templateChoices.join(', ')})` : ''));
      }
      try { localStorage.setItem(doneKey(plan.id), String(Date.now())); } catch { /* private window */ }
      try {
        const chosen = { ...rememberedMap(status.profileId) };
        for (const [f, sel] of Object.entries(filterSel)) if (sel.value) chosen[f] = sel.value;
        localStorage.setItem(mapKey(status.profileId), JSON.stringify(chosen));
      } catch { /* private window */ }
      // Tells the planner tab that opened this page, so it can clear Waiting to send.
      // Only this link's id goes back, and only to the planner's own addresses (a message
      // to any other page is dropped by the browser); the planner checks it came from here.
      for (const origin of PLANNER_ORIGINS) {
        try { window.opener?.postMessage({ app: 'mosaic-planner-bridge', added: true, id: plan.id }, origin); } catch { /* closed */ }
      }
      out.className = 'card result-ok';
      out.replaceChildren(
        el('p', { class: 'ok done-head' }, '✓ Added to Target Scheduler'),
        el('p', { class: 'meta' }, 'Target Scheduler plans them from its next run. You can close this tab now.'),
        el('ul', {}, ...lines.map((l) => el('li', {}, l))));
      btn.textContent = 'Added';
      out.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (e) {
      if (e instanceof NeedsPairing && !lines.length) { out.hidden = true; askToPair(e.message); return; }
      out.className = 'card';
      out.replaceChildren(
        ...(lines.length ? [el('p', {}, 'Added:'), el('ul', {}, ...lines.map((l) => el('li', {}, l)))] : []),
        el('p', { class: 'bad' }, `${lines.length ? 'Then: ' : ''}${e.message}`));
      btn.disabled = false;
      btn.textContent = 'Try again';
    }
  });
}

start();
