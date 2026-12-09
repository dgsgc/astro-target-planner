// Shared by the Add and Import pages: small DOM helpers, the API with its
// token, and pairing this browser with N.I.N.A. (see Access.cs).
'use strict';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (k === 'class') n.className = v; else n[k] = v;
  for (const k of kids) n.append(k);
  return n;
};

const TOKEN_KEY = 'mpb-token';
function token() {
  try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; }
}

class NeedsPairing extends Error {}

async function api(path, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (token()) headers.Authorization = `Bearer ${token()}`;
  const res = await fetch(path, { method: 'POST', headers, body: JSON.stringify(body || {}) });
  const reply = await res.json();
  if (!reply.ok) {
    if (reply.pair && path !== '/mpb/v1/pair') {
      try { localStorage.removeItem(TOKEN_KEY); } catch { /* private window */ }
      throw new NeedsPairing(reply.error);
    }
    throw new Error(reply.error || 'The bridge refused.');
  }
  return reply;
}

// Asks for the code shown in N.I.N.A., keeps the token, then starts again.
function askToPair(why) {
  $('conn').textContent = 'Not paired with N.I.N.A. yet';
  $('conn').className = 'sub warn';
  for (const n of document.querySelectorAll('[data-hide-to-pair]')) n.hidden = true;
  $('pair').hidden = false;
  $('pair-why').textContent = why;
  const input = $('pair-code');
  const go = $('pair-go');
  const out = $('pair-result');
  input.focus();
  const tryCode = async () => {
    if (!input.value.trim()) return;
    go.disabled = true;
    out.textContent = 'Pairing…';
    out.className = 'meta';
    try {
      const { token: t } = await api('/mpb/v1/pair', { code: input.value });
      try { localStorage.setItem(TOKEN_KEY, t); } catch {
        out.textContent = 'Paired, but this browser can’t keep it (a private window?). Use a normal window.';
        out.className = 'bad';
        return;
      }
      location.reload();   // starts again with the token (the plan stays in the link)
    } catch (e) {
      out.textContent = e.message;
      out.className = 'bad';
      input.select();
    } finally {
      go.disabled = false;
    }
  };
  go.onclick = tryCode;
  input.onkeydown = (e) => { if (e.key === 'Enter') tryCode(); };
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Where the planner runs: the published page, its old address, and copies on this computer for testing.
const PLANNER_ORIGINS = ['https://astroimagingtools.com', 'https://dgsgc.github.io', 'http://localhost:8765', 'http://127.0.0.1:8765', 'http://localhost:8770', 'http://127.0.0.1:8770'];

