// Astro Target Planner: astrometry.net solving engine for the browser.
// Two entry points, called from a Web Worker:
//   atp_extract(): find stars in a grey image (astrometry.net's simplexy)
//   atp_solve():   run the solver on an .axy job file written by JavaScript
#include <stdlib.h>
#include <string.h>
#include <emscripten.h>
#include "simplexy.h"
#include "engine.h"
#include "log.h"

// img: w*h floats (0..255). out: room for 3*maxn floats (x, y, flux).
// Returns the number of stars written (brightest first), or -1.
EMSCRIPTEN_KEEPALIVE
int atp_extract(float* img, int w, int h, float* out, int maxn) {
    simplexy_t s;
    memset(&s, 0, sizeof(s));
    simplexy_set_defaults(&s);
    s.image = img;
    s.nx = w;
    s.ny = h;
    if (!simplexy_run(&s)) return -1;
    int n = s.npeaks;
    int* order = malloc(sizeof(int) * (n > 0 ? n : 1));
    for (int i = 0; i < n; i++) order[i] = i;
    // simple insertion sort by flux, brightest first (n is a few thousand)
    for (int i = 1; i < n; i++) {
        int k = order[i], j = i - 1;
        while (j >= 0 && s.flux[order[j]] < s.flux[k]) { order[j + 1] = order[j]; j--; }
        order[j + 1] = k;
    }
    int m = n < maxn ? n : maxn;
    for (int i = 0; i < m; i++) {
        out[3 * i] = s.x[order[i]];
        out[3 * i + 1] = s.y[order[i]];
        out[3 * i + 2] = s.flux[order[i]];
    }
    free(order);
    simplexy_free_contents(&s);
    return m;
}

// cfg: config file path (index search path); axy: job file path.
// The job's ANWCS / ANSOLVED keywords name the output files.
EMSCRIPTEN_KEEPALIVE
int atp_solve(const char* cfg, const char* axy, int verbose) {
    log_init(verbose ? LOG_VERB : LOG_ERROR);
    engine_t* e = engine_new();
    if (!e) return -1;
    if (engine_parse_config_file(e, cfg)) { engine_free(e); return -2; }
    job_t* j = engine_read_job_file(e, axy);
    if (!j) { engine_free(e); return -4; }
    int r = engine_run_job(e, j);
    job_free(j);
    engine_free(e);
    return r;
}
