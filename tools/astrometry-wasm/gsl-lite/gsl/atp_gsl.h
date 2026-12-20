/* Astro Target Planner: a tiny stand-in for the few GNU Scientific Library
 * routines astrometry.net's solver uses (matrices, vectors, LU, QR least
 * squares, a small SVD, matrix multiply). Written from scratch for the
 * planner (MIT licence); it is not GSL code. Same names and calling
 * conventions as GSL, so astrometry.net's files compile unchanged. */
#ifndef ATP_GSL_H
#define ATP_GSL_H
#include <stddef.h>

typedef struct { size_t size1, size2, tda; double* data; void* block; int owner; } gsl_matrix;
typedef struct { size_t size, stride; double* data; void* block; int owner; } gsl_vector;
typedef struct { gsl_matrix matrix; } _gsl_matrix_view;
typedef _gsl_matrix_view gsl_matrix_view;
typedef struct { gsl_matrix matrix; } _gsl_matrix_const_view;
typedef _gsl_matrix_const_view gsl_matrix_const_view;
typedef struct { gsl_vector vector; } _gsl_vector_view;
typedef _gsl_vector_view gsl_vector_view;
typedef struct { size_t size; size_t* data; } gsl_permutation;

enum CBLAS_TRANSPOSE { CblasNoTrans = 111, CblasTrans = 112, CblasConjTrans = 113 };
typedef enum CBLAS_TRANSPOSE CBLAS_TRANSPOSE_t;

typedef void gsl_error_handler_t(const char* reason, const char* file, int line, int gsl_errno);
enum { GSL_SUCCESS = 0, GSL_FAILURE = -1, GSL_EDOM = 1, GSL_EBADLEN = 19, GSL_ESING = 21 };

gsl_matrix* gsl_matrix_alloc(size_t n1, size_t n2);
void gsl_matrix_free(gsl_matrix* m);
int gsl_matrix_memcpy(gsl_matrix* dest, const gsl_matrix* src);
gsl_matrix_view gsl_matrix_view_array(double* base, size_t n1, size_t n2);
gsl_matrix_const_view gsl_matrix_const_view_array(const double* base, size_t n1, size_t n2);
gsl_matrix_view gsl_matrix_submatrix(gsl_matrix* m, size_t k1, size_t k2, size_t n1, size_t n2);
static inline double gsl_matrix_get(const gsl_matrix* m, size_t i, size_t j) { return m->data[i * m->tda + j]; }
static inline void gsl_matrix_set(gsl_matrix* m, size_t i, size_t j, double x) { m->data[i * m->tda + j] = x; }

gsl_vector* gsl_vector_alloc(size_t n);
void gsl_vector_free(gsl_vector* v);
gsl_vector_view gsl_vector_subvector(gsl_vector* v, size_t offset, size_t n);
static inline double gsl_vector_get(const gsl_vector* v, size_t i) { return v->data[i * v->stride]; }
static inline void gsl_vector_set(gsl_vector* v, size_t i, double x) { v->data[i * v->stride] = x; }

gsl_permutation* gsl_permutation_alloc(size_t n);
void gsl_permutation_free(gsl_permutation* p);

int gsl_blas_dgemm(CBLAS_TRANSPOSE_t ta, CBLAS_TRANSPOSE_t tb, double alpha,
                   const gsl_matrix* A, const gsl_matrix* B, double beta, gsl_matrix* C);
int gsl_linalg_LU_decomp(gsl_matrix* A, gsl_permutation* p, int* signum);
int gsl_linalg_LU_invert(const gsl_matrix* LU, const gsl_permutation* p, gsl_matrix* inverse);
int gsl_linalg_QR_decomp(gsl_matrix* A, gsl_vector* tau);
int gsl_linalg_QR_lssolve(const gsl_matrix* QR, const gsl_vector* tau, const gsl_vector* b,
                          gsl_vector* x, gsl_vector* residual);
int gsl_linalg_SV_decomp(gsl_matrix* A, gsl_matrix* V, gsl_vector* S, gsl_vector* work);

gsl_error_handler_t* gsl_set_error_handler(gsl_error_handler_t* h);
const char* gsl_strerror(int gsl_errno);
#endif
