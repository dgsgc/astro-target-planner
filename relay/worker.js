// The plate-solve relay for Astro Target Planner.
//
// Steersman's free solver sends no CORS headers, so a web page can't call it.
// This Worker passes on exactly the planner's solve requests (POST
// /steersman/v1/solve), and nothing else, from the planner's own address.
// Steersman solves in memory and keeps nothing; neither does this relay.
//
// Until December 2026 it also passed on astrometry.net requests (each person's
// own key and account). The planner no longer uses astrometry.net, so those
// routes are gone.

const STEERSMAN = 'https://solve.steersman.com';

// Pages allowed to use it: the planner (its address since 3 Dec 2026, and the old
// github.io one), and a local copy for development.
const ORIGINS = new Set([
  'https://astroimagingtools.com',
  'https://www.astroimagingtools.com',
  'https://dgsgc.github.io',
  'http://localhost:8765',
  'http://127.0.0.1:8765',
]);

// The planner sends pictures shrunk to at most 2048 pixels across.
const MAX_UPLOAD = 25 * 1024 * 1024;

export default {
  async fetch(request) {
    const origin = request.headers.get('Origin') || '';
    if (!ORIGINS.has(origin)) return new Response('Not allowed', { status: 403 });
    const cors = {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-Solver-Options',
      'Access-Control-Expose-Headers': 'Retry-After',
      'Access-Control-Max-Age': '86400',
      Vary: 'Origin',
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    const { pathname } = new URL(request.url);
    if (request.method === 'POST' && pathname === '/steersman/v1/solve') return steersman(request, cors);
    return new Response('Not found', { status: 404, headers: cors });
  },
};

// Steersman wants the picture's length up front (no chunked uploads), so the
// picture is read in full here: the planner sends copies of at most 2048 pixels.
async function steersman(request, cors) {
  const size = Number(request.headers.get('Content-Length') || 0);
  if (size > MAX_UPLOAD) return new Response('Too big', { status: 413, headers: cors });
  const body = await request.arrayBuffer();
  if (!body.byteLength || body.byteLength > MAX_UPLOAD) return new Response('Bad picture', { status: 400, headers: cors });
  const headers = { 'Content-Type': 'application/octet-stream' };
  const options = request.headers.get('X-Solver-Options');
  if (options) {
    if (options.length > 8192) return new Response('Bad options', { status: 400, headers: cors });
    headers['X-Solver-Options'] = options;
  }
  const upstream = await fetch(STEERSMAN + '/v1/solve', { method: 'POST', headers, body, redirect: 'manual' });
  const out = new Headers(cors);
  out.set('Content-Type', upstream.headers.get('Content-Type') || 'application/json');
  out.set('Cache-Control', 'no-store');
  const retry = upstream.headers.get('Retry-After');
  if (retry) out.set('Retry-After', retry);
  return new Response(upstream.body, { status: upstream.status, headers: out });
}
