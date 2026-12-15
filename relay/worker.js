// The plate-solve relay for Astro Target Planner.
//
// astrometry.net's API sends no CORS headers, so a web page can't call it.
// This Worker passes on exactly the requests the planner makes, and nothing
// else, from the planner's own address. It keeps nothing and logs nothing:
// each person's astrometry.net key and pictures go straight through to
// astrometry.net, in their own account.
//
// When astrometry.net is down, the planner solves through Steersman's free
// solver instead (POST /steersman/v1/solve), which also sends no CORS headers.
// Steersman solves in memory and keeps nothing; neither does this relay.

const NOVA = 'https://nova.astrometry.net';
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

// The planner uploads pictures shrunk to at most 2048 pixels across.
const MAX_UPLOAD = 25 * 1024 * 1024;

// [method, pattern on the path] for every request passed on.
const ROUTES = [
  ['POST', /^\/api\/login\/?$/],
  ['POST', /^\/api\/upload\/?$/],
  ['POST', /^\/api\/myjobs\/?$/],
  ['GET', /^\/api\/submissions\/\d+\/?$/],
  ['GET', /^\/api\/jobs\/\d+\/?$/],
  ['GET', /^\/api\/jobs\/\d+\/info\/?$/],
  ['GET', /^\/wcs_file\/\d+\/?$/],
];

export default {
  async fetch(request) {
    const origin = request.headers.get('Origin') || '';
    if (!ORIGINS.has(origin)) return new Response('Not allowed', { status: 403 });
    const cors = {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-Solver-Options',
      'Access-Control-Expose-Headers': 'Retry-After',
      'Access-Control-Max-Age': '86400',
      Vary: 'Origin',
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    const { pathname } = new URL(request.url);
    if (request.method === 'POST' && pathname === '/steersman/v1/solve') return steersman(request, cors);
    if (!ROUTES.some(([m, re]) => m === request.method && re.test(pathname))) {
      return new Response('Not found', { status: 404, headers: cors });
    }
    const size = Number(request.headers.get('Content-Length') || 0);
    if (size > MAX_UPLOAD) return new Response('Too big', { status: 413, headers: cors });

    // myjobs only answers on its address with the slash.
    const path = pathname === '/api/myjobs' ? '/api/myjobs/' : pathname;
    const upstream = await fetch(NOVA + path, {
      method: request.method,
      headers: request.method === 'POST' ? { 'Content-Type': request.headers.get('Content-Type') || 'application/x-www-form-urlencoded' } : {},
      body: request.method === 'POST' ? request.body : undefined,
      redirect: 'manual',
    });
    const headers = new Headers(cors);
    headers.set('Content-Type', upstream.headers.get('Content-Type') || 'application/octet-stream');
    headers.set('Cache-Control', 'no-store');
    return new Response(upstream.body, { status: upstream.status, headers });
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
