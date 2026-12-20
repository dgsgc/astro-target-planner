/* Astro Target Planner: small stand-ins for the GSL routines used by
 * astrometry.net's solver. Written for the planner (MIT licence). */
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include "gsl/atp_gsl.h"

gsl_matrix* gsl_matrix_alloc(size_t n1, size_t n2) {
    gsl_matrix* m = calloc(1, sizeof(gsl_matrix));
    m->size1 = n1; m->size2 = n2; m->tda = n2;
    m->data = calloc(n1 * n2 ? n1 * n2 : 1, sizeof(double));
    m->owner = 1;
    return m;
}
void gsl_matrix_free(gsl_matrix* m) {
    if (!m) return;
    if (m->owner) free(m->data);
    free(m);
}
int gsl_matrix_memcpy(gsl_matrix* d, const gsl_matrix* s) {
    if (d->size1 != s->size1 || d->size2 != s->size2) return GSL_EBADLEN;
    for (size_t i = 0; i < s->size1; i++)
        for (size_t j = 0; j < s->size2; j++) gsl_matrix_set(d, i, j, gsl_matrix_get(s, i, j));
    return GSL_SUCCESS;
}
gsl_matrix_view gsl_matrix_view_array(double* base, size_t n1, size_t n2) {
    gsl_matrix_view v; memset(&v, 0, sizeof(v));
    v.matrix.size1 = n1; v.matrix.size2 = n2; v.matrix.tda = n2; v.matrix.data = base;
    return v;
}
gsl_matrix_const_view gsl_matrix_const_view_array(const double* base, size_t n1, size_t n2) {
    gsl_matrix_const_view v; memset(&v, 0, sizeof(v));
    v.matrix.size1 = n1; v.matrix.size2 = n2; v.matrix.tda = n2; v.matrix.data = (double*)base;
    return v;
}
gsl_matrix_view gsl_matrix_submatrix(gsl_matrix* m, size_t k1, size_t k2, size_t n1, size_t n2) {
    gsl_matrix_view v; memset(&v, 0, sizeof(v));
    v.matrix.size1 = n1; v.matrix.size2 = n2; v.matrix.tda = m->tda;
    v.matrix.data = m->data + k1 * m->tda + k2;
    return v;
}

gsl_vector* gsl_vector_alloc(size_t n) {
    gsl_vector* v = calloc(1, sizeof(gsl_vector));
    v->size = n; v->stride = 1;
    v->data = calloc(n ? n : 1, sizeof(double));
    v->owner = 1;
    return v;
}
void gsl_vector_free(gsl_vector* v) {
    if (!v) return;
    if (v->owner) free(v->data);
    free(v);
}
gsl_vector_view gsl_vector_subvector(gsl_vector* v, size_t offset, size_t n) {
    gsl_vector_view s; memset(&s, 0, sizeof(s));
    s.vector.size = n; s.vector.stride = v->stride; s.vector.data = v->data + offset * v->stride;
    return s;
}

gsl_permutation* gsl_permutation_alloc(size_t n) {
    gsl_permutation* p = calloc(1, sizeof(gsl_permutation));
    p->size = n; p->data = calloc(n ? n : 1, sizeof(size_t));
    for (size_t i = 0; i < n; i++) p->data[i] = i;
    return p;
}
void gsl_permutation_free(gsl_permutation* p) { if (p) { free(p->data); free(p); } }

static double el(const gsl_matrix* M, CBLAS_TRANSPOSE_t t, size_t i, size_t j) {
    return t == CblasNoTrans ? gsl_matrix_get(M, i, j) : gsl_matrix_get(M, j, i);
}
int gsl_blas_dgemm(CBLAS_TRANSPOSE_t ta, CBLAS_TRANSPOSE_t tb, double alpha,
                   const gsl_matrix* A, const gsl_matrix* B, double beta, gsl_matrix* C) {
    size_t M = ta == CblasNoTrans ? A->size1 : A->size2;
    size_t K = ta == CblasNoTrans ? A->size2 : A->size1;
    size_t N = tb == CblasNoTrans ? B->size2 : B->size1;
    if (C->size1 != M || C->size2 != N) return GSL_EBADLEN;
    double* tmp = malloc(sizeof(double) * (M * N ? M * N : 1));
    for (size_t i = 0; i < M; i++)
        for (size_t j = 0; j < N; j++) {
            double s = 0;
            for (size_t k = 0; k < K; k++) s += el(A, ta, i, k) * el(B, tb, k, j);
            tmp[i * N + j] = alpha * s + (beta != 0 ? beta * gsl_matrix_get(C, i, j) : 0);
        }
    for (size_t i = 0; i < M; i++)
        for (size_t j = 0; j < N; j++) gsl_matrix_set(C, i, j, tmp[i * N + j]);
    free(tmp);
    return GSL_SUCCESS;
}

/* LU with partial pivoting: PA = LU, L unit lower, stored in A. */
int gsl_linalg_LU_decomp(gsl_matrix* A, gsl_permutation* p, int* signum) {
    size_t n = A->size1;
    *signum = 1;
    for (size_t i = 0; i < n; i++) p->data[i] = i;
    for (size_t k = 0; k + 1 < n; k++) {
        size_t piv = k; double best = fabs(gsl_matrix_get(A, k, k));
        for (size_t i = k + 1; i < n; i++)
            if (fabs(gsl_matrix_get(A, i, k)) > best) { best = fabs(gsl_matrix_get(A, i, k)); piv = i; }
        if (piv != k) {
            for (size_t j = 0; j < n; j++) {
                double t = gsl_matrix_get(A, k, j);
                gsl_matrix_set(A, k, j, gsl_matrix_get(A, piv, j));
                gsl_matrix_set(A, piv, j, t);
            }
            size_t t = p->data[k]; p->data[k] = p->data[piv]; p->data[piv] = t;
            *signum = -*signum;
        }
        double d = gsl_matrix_get(A, k, k);
        if (d == 0) continue;
        for (size_t i = k + 1; i < n; i++) {
            double f = gsl_matrix_get(A, i, k) / d;
            gsl_matrix_set(A, i, k, f);
            for (size_t j = k + 1; j < n; j++)
                gsl_matrix_set(A, i, j, gsl_matrix_get(A, i, j) - f * gsl_matrix_get(A, k, j));
        }
    }
    return GSL_SUCCESS;
}
int gsl_linalg_LU_invert(const gsl_matrix* LU, const gsl_permutation* p, gsl_matrix* inv) {
    size_t n = LU->size1;
    for (size_t i = 0; i < n; i++) if (gsl_matrix_get(LU, i, i) == 0) return GSL_ESING;
    double* x = malloc(sizeof(double) * n);
    for (size_t c = 0; c < n; c++) {
        /* solve LU x = P e_c */
        for (size_t i = 0; i < n; i++) x[i] = (p->data[i] == c) ? 1.0 : 0.0;
        for (size_t i = 0; i < n; i++)
            for (size_t k = 0; k < i; k++) x[i] -= gsl_matrix_get(LU, i, k) * x[k];
        for (size_t ii = n; ii-- > 0;) {
            for (size_t k = ii + 1; k < n; k++) x[ii] -= gsl_matrix_get(LU, ii, k) * x[k];
            x[ii] /= gsl_matrix_get(LU, ii, ii);
        }
        for (size_t i = 0; i < n; i++) gsl_matrix_set(inv, i, c, x[i]);
    }
    free(x);
    return GSL_SUCCESS;
}

/* Householder QR. R in the upper triangle; reflector k is v = (1, A[k+1..,k])
 * with H = I - tau_k v v'. */
int gsl_linalg_QR_decomp(gsl_matrix* A, gsl_vector* tau) {
    size_t M = A->size1, N = A->size2, K = M < N ? M : N;
    for (size_t k = 0; k < K; k++) {
        double norm = 0;
        for (size_t i = k; i < M; i++) norm += gsl_matrix_get(A, i, k) * gsl_matrix_get(A, i, k);
        norm = sqrt(norm);
        double a = gsl_matrix_get(A, k, k);
        if (norm == 0) { gsl_vector_set(tau, k, 0); continue; }
        double beta = a >= 0 ? -norm : norm;
        double v0 = a - beta;
        for (size_t i = k + 1; i < M; i++) gsl_matrix_set(A, i, k, gsl_matrix_get(A, i, k) / v0);
        double t = (beta - a) / beta;
        gsl_vector_set(tau, k, t);
        gsl_matrix_set(A, k, k, beta);
        for (size_t j = k + 1; j < N; j++) {
            double s = gsl_matrix_get(A, k, j);
            for (size_t i = k + 1; i < M; i++) s += gsl_matrix_get(A, i, k) * gsl_matrix_get(A, i, j);
            s *= t;
            gsl_matrix_set(A, k, j, gsl_matrix_get(A, k, j) - s);
            for (size_t i = k + 1; i < M; i++)
                gsl_matrix_set(A, i, j, gsl_matrix_get(A, i, j) - s * gsl_matrix_get(A, i, k));
        }
    }
    return GSL_SUCCESS;
}
static void apply_reflector(const gsl_matrix* QR, size_t k, double t, double* y, size_t M) {
    double s = y[k];
    for (size_t i = k + 1; i < M; i++) s += gsl_matrix_get(QR, i, k) * y[i];
    s *= t;
    y[k] -= s;
    for (size_t i = k + 1; i < M; i++) y[i] -= s * gsl_matrix_get(QR, i, k);
}
int gsl_linalg_QR_lssolve(const gsl_matrix* QR, const gsl_vector* tau, const gsl_vector* b,
                          gsl_vector* x, gsl_vector* residual) {
    size_t M = QR->size1, N = QR->size2;
    if (M < N) return GSL_EBADLEN;
    double* y = malloc(sizeof(double) * M);
    for (size_t i = 0; i < M; i++) y[i] = gsl_vector_get(b, i);
    for (size_t k = 0; k < N; k++) apply_reflector(QR, k, gsl_vector_get(tau, k), y, M);   /* y = Q' b */
    for (size_t ii = N; ii-- > 0;) {
        double s = y[ii];
        for (size_t k = ii + 1; k < N; k++) s -= gsl_matrix_get(QR, ii, k) * gsl_vector_get(x, k);
        double d = gsl_matrix_get(QR, ii, ii);
        if (d == 0) { free(y); return GSL_ESING; }
        gsl_vector_set(x, ii, s / d);
    }
    if (residual) {
        for (size_t i = 0; i < N; i++) y[i] = 0;
        for (size_t k = N; k-- > 0;) apply_reflector(QR, k, gsl_vector_get(tau, k), y, M);  /* r = Q (0, y2) */
        for (size_t i = 0; i < M; i++) gsl_vector_set(residual, i, y[i]);
    }
    free(y);
    return GSL_SUCCESS;
}

/* One-sided Jacobi SVD: A (M x N, M >= N) = U S V'. U is written to A,
 * singular values sorted largest first, as GSL does. */
int gsl_linalg_SV_decomp(gsl_matrix* A, gsl_matrix* V, gsl_vector* S, gsl_vector* work) {
    (void)work;
    size_t M = A->size1, N = A->size2;
    for (size_t i = 0; i < N; i++)
        for (size_t j = 0; j < N; j++) gsl_matrix_set(V, i, j, i == j ? 1.0 : 0.0);
    for (int sweep = 0; sweep < 60; sweep++) {
        double off = 0;
        for (size_t p = 0; p + 1 < N; p++)
            for (size_t q = p + 1; q < N; q++) {
                double a = 0, b = 0, c = 0;
                for (size_t i = 0; i < M; i++) {
                    double x = gsl_matrix_get(A, i, p), y = gsl_matrix_get(A, i, q);
                    a += x * x; b += y * y; c += x * y;
                }
                if (c == 0 || fabs(c) <= 1e-15 * sqrt(a * b)) continue;
                off += fabs(c);
                double zeta = (b - a) / (2 * c);
                double t = (zeta >= 0 ? 1.0 : -1.0) / (fabs(zeta) + sqrt(1 + zeta * zeta));
                double cs = 1 / sqrt(1 + t * t), sn = cs * t;
                for (size_t i = 0; i < M; i++) {
                    double x = gsl_matrix_get(A, i, p), y = gsl_matrix_get(A, i, q);
                    gsl_matrix_set(A, i, p, cs * x - sn * y);
                    gsl_matrix_set(A, i, q, sn * x + cs * y);
                }
                for (size_t i = 0; i < N; i++) {
                    double x = gsl_matrix_get(V, i, p), y = gsl_matrix_get(V, i, q);
                    gsl_matrix_set(V, i, p, cs * x - sn * y);
                    gsl_matrix_set(V, i, q, sn * x + cs * y);
                }
            }
        if (off == 0) break;
    }
    for (size_t j = 0; j < N; j++) {
        double s = 0;
        for (size_t i = 0; i < M; i++) s += gsl_matrix_get(A, i, j) * gsl_matrix_get(A, i, j);
        gsl_vector_set(S, j, sqrt(s));
    }
    /* sort by singular value, largest first */
    for (size_t j = 0; j < N; j++) {
        size_t best = j;
        for (size_t k = j + 1; k < N; k++) if (gsl_vector_get(S, k) > gsl_vector_get(S, best)) best = k;
        if (best != j) {
            double t = gsl_vector_get(S, j); gsl_vector_set(S, j, gsl_vector_get(S, best)); gsl_vector_set(S, best, t);
            for (size_t i = 0; i < M; i++) { t = gsl_matrix_get(A, i, j); gsl_matrix_set(A, i, j, gsl_matrix_get(A, i, best)); gsl_matrix_set(A, i, best, t); }
            for (size_t i = 0; i < N; i++) { t = gsl_matrix_get(V, i, j); gsl_matrix_set(V, i, j, gsl_matrix_get(V, i, best)); gsl_matrix_set(V, i, best, t); }
        }
    }
    /* normalise U's columns; complete with orthonormal vectors where S is 0 */
    for (size_t j = 0; j < N; j++) {
        double s = gsl_vector_get(S, j);
        if (s > 1e-300) {
            for (size_t i = 0; i < M; i++) gsl_matrix_set(A, i, j, gsl_matrix_get(A, i, j) / s);
            continue;
        }
        for (size_t e = 0; e < M; e++) {
            double* u = calloc(M, sizeof(double));
            u[e] = 1;
            for (size_t k = 0; k < j; k++) {
                double d = 0;
                for (size_t i = 0; i < M; i++) d += u[i] * gsl_matrix_get(A, i, k);
                for (size_t i = 0; i < M; i++) u[i] -= d * gsl_matrix_get(A, i, k);
            }
            double nn = 0;
            for (size_t i = 0; i < M; i++) nn += u[i] * u[i];
            nn = sqrt(nn);
            if (nn > 1e-8) {
                for (size_t i = 0; i < M; i++) gsl_matrix_set(A, i, j, u[i] / nn);
                free(u);
                break;
            }
            free(u);
        }
    }
    return GSL_SUCCESS;
}

static gsl_error_handler_t* handler = NULL;
gsl_error_handler_t* gsl_set_error_handler(gsl_error_handler_t* h) {
    gsl_error_handler_t* old = handler; handler = h; return old;
}
const char* gsl_strerror(int e) { return e ? "matrix routine failed" : "success"; }
