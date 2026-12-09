// The Import page. The planner opens it with, after #:
//   id=<link id>&rig=<rig name>&have=<base64url JSON list of the planner's target names>
// It lists the loaded profile's Target Scheduler projects; the ticked ones go
// back to the planner tab that opened it (window.opener, the planner's own
// addresses only). Nothing in N.I.N.A. is changed.
'use strict';

const STATES = ['Draft', 'Active', 'Inactive', 'Closed'];

function fromLink() {
  const q = new URLSearchParams(location.hash.slice(1));
  let have = [];
  try {
    const b64 = (q.get('have') || '').replace(/-/g, '+').replace(/_/g, '/');
    if (b64) {
      const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
      const list = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
      if (Array.isArray(list)) have = list.map((n) => String(n).trim().toLowerCase());
    }
  } catch { /* no list: nothing is marked */ }
  const id = q.get('id') || '';
  return { id: /^[\w-]{1,64}$/.test(id) ? id : '', rig: (q.get('rig') || '').slice(0, 80), have: new Set(have) };
}

// "Ha 12/40 × 300 s" for each exposure line, counted over all the project's targets.
function exposureSummary(p) {
  const lines = new Map();
  for (const t of p.targets) {
    for (const e of t.plans) {
      const key = `${e.filter}|${e.exposure}`;
      const l = lines.get(key) || { filter: e.filter, exposure: e.exposure, desired: 0, accepted: 0 };
      l.desired += e.desired;
      l.accepted += e.accepted;
      lines.set(key, l);
    }
  }
  return [...lines.values()].map((l) => `${l.filter ? `${l.filter} ` : ''}${l.accepted}/${l.desired} × ${Math.round(l.exposure * 10) / 10} s`).join(', ');
}

async function start() {
  const link = fromLink();
  let data;
  try {
    data = await api('/mpb/v1/targets');
  } catch (e) {
    if (e instanceof NeedsPairing) { askToPair(e.message); return; }
    $('conn').textContent = `Can't read Target Scheduler: ${e.message}`;
    $('conn').className = 'sub bad';
    return;
  }
  $('conn').textContent = `N.I.N.A. profile “${data.profile.name}”`;
  if (!window.opener || !link.id) {
    $('intro').textContent = 'Open this page from the planner (Import → From N.I.N.A.), so it has somewhere to send the targets.';
    $('intro').className = 'warn';
  } else {
    $('intro').textContent = `Tick the projects to bring into the planner${link.rig ? ` for ${link.rig}` : ''}. Active projects are ticked; ones the planner already has are not, and are never overwritten.`;
  }
  const projects = data.projects.filter((p) => p.targets.length);
  if (!projects.length) {
    $('intro').textContent = 'Target Scheduler has no projects with targets on this profile.';
    return;
  }
  const boxes = [];
  for (const p of projects) {
    const here = link.have.has(p.name.trim().toLowerCase());
    const box = el('input', { type: 'checkbox', checked: p.state === 1 && !here });
    boxes.push([box, p]);
    const targets = p.targets.length;
    $('list').append(el('label', { class: 'card proj' },
      box,
      el('span', { class: 'name' }, p.name,
        el('span', { class: 'tag' }, STATES[p.state] ?? 'Unknown'),
        ...(here ? [el('span', { class: 'tag here' }, 'already in the planner')] : [])),
      el('span', { class: 'meta' }, `${p.isMosaic && targets > 1 ? `Mosaic, ${plural(targets, 'panel')}` : plural(targets, 'target')}`
        + (exposureSummary(p) ? ` · ${exposureSummary(p)}` : ''))));
  }
  $('tools').hidden = false;
  const go = $('go');
  go.hidden = false;
  const refresh = () => {
    const n = boxes.filter(([b]) => b.checked).length;
    go.disabled = !n || !window.opener || !link.id;
    go.textContent = n ? `Import ${plural(n, 'project')} into the planner` : 'Tick a project to import';
  };
  for (const [b] of boxes) b.addEventListener('change', refresh);
  $('all').onclick = () => { for (const [b] of boxes) b.checked = true; refresh(); };
  $('none').onclick = () => { for (const [b] of boxes) b.checked = false; refresh(); };
  refresh();

  go.addEventListener('click', () => {
    const chosen = boxes.filter(([b]) => b.checked).map(([, p]) => p);
    const message = {
      app: 'mosaic-planner-bridge', id: link.id,
      import: { profile: data.profile, filters: data.filters, camera: data.camera, projects: chosen },
    };
    for (const origin of PLANNER_ORIGINS) {
      try { window.opener?.postMessage(message, origin); } catch { /* closed */ }
    }
    const out = $('result');
    out.hidden = false;
    out.className = 'card result-ok';
    out.replaceChildren(
      el('p', { class: 'ok done-head' }, `✓ Sent ${plural(chosen.length, 'project')} to the planner`),
      el('p', { class: 'meta' }, 'Check them in the planner’s target list. You can close this tab now.'));
    go.disabled = true;
    go.textContent = 'Sent';
  });
}

start();
