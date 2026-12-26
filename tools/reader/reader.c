/*
 * The arithmetic of the camera, for WebAssembly with 128-bit SIMD. Driven by src/camera/reader.ts, built by build.mjs.
 *
 * A picture is stored row by row, each place with its channels side by side, all 32-bit floats. Channel counts are rounded
 * up to a multiple of 4; only the red, green and blue that go into a network lie three by three. Every row has EDGE zero
 * places in front and at least as many behind, so that filters may look over the edge. Pictures of a batch follow each other.
 *
 * Nearly all the time goes into `sums`. Everything else brings numbers into the order it wants.
 */
#include <wasm_simd128.h>

typedef unsigned char byte;
typedef v128_t F; /* four floats */

#define INLINE static inline __attribute__((always_inline))
#define EXPORT(name) __attribute__((export_name(#name))) name
#define UNROLL _Pragma("clang loop unroll(full)")
#define L wasm_v128_load
#define S wasm_v128_store
#define ALL wasm_f32x4_splat
#define ADD wasm_f32x4_add
#define SUB wasm_f32x4_sub
#define MUL wasm_f32x4_mul
#define ADD16 wasm_i16x8_add
#define LANE(v, i) wasm_i32x4_shuffle(v, v, i, i, i, i)
/* a + b * c and a - b * c */
#ifdef __wasm_relaxed_simd__
#define MADD(a, b, c) wasm_f32x4_relaxed_madd(b, c, a)
#define MSUB(a, b, c) wasm_f32x4_relaxed_nmadd(b, c, a)
#define WHOLE(v) wasm_i32x4_relaxed_trunc_f32x4(v)
#else
#define MADD(a, b, c) ADD(a, MUL(b, c))
#define MSUB(a, b, c) SUB(a, MUL(b, c))
#define WHOLE(v) wasm_i32x4_trunc_sat_f32x4(v)
#endif
/* A float below zero is also below zero when its bits are read as a whole number, and that comparison is one instruction. */
#define RELU(v) wasm_i32x4_max(v, wasm_i32x4_const_splat(0))
/* The small cores in glasses run instructions strictly in the order written; this stops the compiler from regrouping them. */
#define NOW(v) __asm__ volatile("" : "+r"(v))
#define NOW6(a, b, c, d, e, f) __asm__ volatile("" : "+r"(a), "+r"(b), "+r"(c), "+r"(d), "+r"(e), "+r"(f))

enum { EDGE = 2, WIDEST = 256, LARGEST = 5, TAPS = 36 };
enum { CONV, WINOGRAD, DW, UP, POOL };

typedef struct {
  int op;
  const float *in, *other; /* other: a picture that is added before negative values are cut off */
  float *out;
  const float *weights, *bias;
  int inHeight, inChannels, inRow; /* rows are counted in floats */
  int height, width, channels, row;
  int size, stride, relu;
} Step;

static float scratch[1 << 19] __attribute__((aligned(64)));
float nothing[(LARGEST + 6) * WIDEST + 8] __attribute__((aligned(16))); /* always zero; if it were static, the zeros would go into the file */

/*
 * Four places by eight channels: s[0..3] and s[4..7] gain the products of `a` (n rows, one column per place) and `w` (n rows,
 * one column per channel). Everything the next round needs is fetched while this one multiplies. Reads one row too far.
 */
INLINE void sums(const float *a, const float *w, int n, F s[8]) {
  F s0 = s[0], s1 = s[1], s2 = s[2], s3 = s[3], s4 = s[4], s5 = s[5], s6 = s[6], s7 = s[7];
  const float *w4 = w + 4;
  F in = L(a), u = L(w), v = L(w4);
  F x0 = LANE(in, 0), x1 = LANE(in, 1), x2 = LANE(in, 2), x3 = LANE(in, 3);
  do {
    s0 = MADD(s0, x0, u); NOW(s0); a += 4; NOW(a);
    s1 = MADD(s1, x1, u); NOW(s1); w += 8; NOW(w);
    s2 = MADD(s2, x2, u); NOW(s2); w4 += 8; NOW(w4);
    s3 = MADD(s3, x3, u); NOW(s3); in = L(a); NOW(in);
    s4 = MADD(s4, x0, v); NOW(s4); n--; NOW(n);
    s5 = MADD(s5, x1, v); NOW(s5); u = L(w); NOW(u);
    s6 = MADD(s6, x2, v); NOW(s6);
    s7 = MADD(s7, x3, v); NOW(s7); v = L(w4); NOW(v);
    x0 = LANE(in, 0); NOW(x0);
    x1 = LANE(in, 1); NOW(x1);
    x2 = LANE(in, 2); NOW(x2);
    x3 = LANE(in, 3); NOW(x3);
  } while (n);
  s[0] = s0; s[1] = s1; s[2] = s2; s[3] = s3; s[4] = s4; s[5] = s5; s[6] = s6; s[7] = s7;
}

/* Rows to columns. */
INLINE void turn(F v[4]) {
  F a = wasm_i32x4_shuffle(v[0], v[1], 0, 4, 1, 5), b = wasm_i32x4_shuffle(v[2], v[3], 0, 4, 1, 5);
  F c = wasm_i32x4_shuffle(v[0], v[1], 2, 6, 3, 7), d = wasm_i32x4_shuffle(v[2], v[3], 2, 6, 3, 7);
  v[0] = wasm_i64x2_shuffle(a, b, 0, 2);
  v[1] = wasm_i64x2_shuffle(a, b, 1, 3);
  v[2] = wasm_i64x2_shuffle(c, d, 0, 2);
  v[3] = wasm_i64x2_shuffle(c, d, 1, 3);
}

/* Results may have been written over the edges; the next layer counts on zeros there. */
static void clearEdges(const Step *s, int pictures) {
  int before = EDGE * s->channels, behind = s->row - before - s->width * s->channels;
  for (int y = 0; y < pictures * s->height; y++) {
    float *p = s->out + y * s->row;
    for (int i = 0; i < before; i += 4) S(p - before + i, wasm_f32x4_const_splat(0));
    p += s->width * s->channels;
    for (int i = 0; i < behind; i += 4) S(p + i, wasm_f32x4_const_splat(0));
  }
}

/* --- filters of any size and stride ------------------------------------------------------------------------------ */

enum { GROUPS = 64, NEAR = 1 << 14 };
static float *to[GROUPS];
static const float *plus[GROUPS];

/* What the filter sees at four neighbouring places, woven together. */
INLINE float *weave(const Step *s, const float *in, int y, int x, float *a) {
  int half = s->size / 2, step = s->stride * s->inChannels, run = s->size * s->inChannels;
  for (int k = 0; k < s->size; k++) {
    int line = y * s->stride + k - half;
    const float *p = line < 0 || line >= s->inHeight ? nothing : in + line * s->inRow + (x * s->stride - half) * s->inChannels;
    for (int i = 0; i < run; i += 4) { /* what goes beyond the run is overwritten by the next line */
      F v[4] = {L(p + i), L(p + i + step), L(p + i + 2 * step), L(p + i + 3 * step)};
      turn(v);
      S(a + 4 * i, v[0]); S(a + 4 * i + 4, v[1]); S(a + 4 * i + 8, v[2]); S(a + 4 * i + 12, v[3]);
    }
    a += 4 * run;
  }
  return a;
}

static void mix(const Step *s, int taps, int groups) {
  int step = s->channels;
  for (int o = 0; o < step; o += 8) {
    const float *w = s->weights + o * taps;
    F low = L(s->bias + o), high = L(s->bias + o + 4);
    int whole = o + 4 < step;
    for (int g = 0; g < groups; g++) {
      F r[8] = {low, low, low, low, high, high, high, high};
      sums(scratch + 4 * taps * g, w, taps, r);
      if (s->other) {
        const float *q = plus[g] + o;
        UNROLL for (int m = 0; m < 4; m++) r[m] = ADD(r[m], L(q + m * step));
        if (whole) UNROLL for (int m = 0; m < 4; m++) r[4 + m] = ADD(r[4 + m], L(q + m * step + 4));
      }
      if (s->relu) UNROLL for (int m = 0; m < 8; m++) r[m] = RELU(r[m]);
      float *p = to[g] + o;
      UNROLL for (int m = 0; m < 4; m++) S(p + m * step, r[m]);
      if (whole) UNROLL for (int m = 0; m < 4; m++) S(p + m * step + 4, r[4 + m]);
    }
  }
}

static void conv(const Step *s, int pictures) {
  int taps = s->size * s->size * s->inChannels, most = NEAR / (4 * taps), groups = 0;
  if (most > GROUPS) most = GROUPS;
  if (most < 1) most = 1;
  float *a = scratch;
  for (int p = 0; p < pictures; p++) {
    const float *in = s->in + p * s->inHeight * s->inRow;
    int from = p * s->height * s->row;
    for (int y = 0; y < s->height; y++) {
      for (int x = 0; x < s->width; x += 4) {
        int at = from + y * s->row + x * s->channels;
        a = weave(s, in, y, x, a);
        to[groups] = s->out + at;
        plus[groups] = s->other + at;
        if (++groups < most) continue;
        mix(s, taps, groups);
        groups = 0;
        a = scratch;
      }
    }
  }
  if (groups) mix(s, taps, groups);
  clearEdges(s, pictures);
}

/* --- 3 x 3 filters at every place: Winograd's way, a quarter of the multiplications ------------------------------- */

/* 6 x 6 places give 36 sums each; those are multiplied channel by channel and turned back into 4 x 4 places. */
enum { TILES = 4 * 16 };
static struct { const float *in; float *out; int y; } tile[TILES];

/* Both are written in layers of sums that do not wait for each other. */
INLINE void forward(const F *x, int step, F *d, int to) {
  F x0 = x[0], x1 = x[step], x2 = x[2 * step], x3 = x[3 * step], x4 = x[4 * step], x5 = x[5 * step];
  F two = wasm_f32x4_const_splat(2), four = wasm_f32x4_const_splat(4);
  NOW6(x0, x1, x2, x3, x4, x5);
  F c = SUB(x4, x2), e = SUB(x3, x1), g = SUB(x0, x2), h = SUB(x5, x3), a = MSUB(x4, four, x2), b = MSUB(x3, four, x1);
  NOW6(c, e, g, h, a, b);
  F d0 = MADD(c, four, g), d1 = ADD(a, b), d2 = SUB(a, b), d3 = MADD(c, two, e), d4 = MSUB(c, two, e), d5 = MSUB(h, four, e);
  NOW6(d0, d1, d2, d3, d4, d5);
  d[0] = d0; d[to] = d1; d[2 * to] = d2; d[3 * to] = d3; d[4 * to] = d4; d[5 * to] = d5;
}

INLINE void back(const F *m, int step, F *r, int to) {
  F m0 = m[0], a = m[step], b = m[2 * step], c = m[3 * step], d = m[4 * step], m5 = m[5 * step];
  F two = wasm_f32x4_const_splat(2), four = wasm_f32x4_const_splat(4), eight = wasm_f32x4_const_splat(8);
  NOW6(m0, a, b, c, d, m5);
  F ab = ADD(a, b), cd = ADD(c, d), a_b = SUB(a, b), c_d = SUB(c, d);
  NOW6(m0, ab, cd, a_b, c_d, m5);
  F r0 = ADD(m0, ab), r3 = ADD(m5, a_b), r1 = MADD(a_b, two, c_d), r2 = MADD(ab, four, cd);
  NOW6(r0, r1, r2, r3, cd, c_d);
  r[0] = ADD(r0, cd); r[to] = r1; r[2 * to] = r2; r[3 * to] = MADD(r3, eight, c_d);
}

/* Four tiles, woven together, into the `group`-th place of all 36 tables. */
static void enter(const Step *s, const int first, float *a, int table) {
  const int channels = s->inChannels;
  for (int c = 0; c < channels; c += 4) {
    F t[TAPS][4], x[TAPS], y[TAPS];
    for (int m = 0; m < 4; m++) {
      const float *in = tile[first + m].in + c;
      int top = tile[first + m].y;
      UNROLL for (int i = 0; i < 6; i++) {
        const float *p = top + i < 0 || top + i >= s->inHeight ? nothing : in + i * s->inRow;
        UNROLL for (int j = 0; j < 6; j++) x[6 * i + j] = L(p + j * channels);
      }
      UNROLL for (int j = 0; j < 6; j++) forward(x + j, 6, y + j, 6);
      UNROLL for (int i = 0; i < 6; i++) forward(y + 6 * i, 1, &t[6 * i][m], 4);
    }
    for (int f = 0; f < TAPS; f++) {
      float *p = a + f * table + 4 * c;
      turn(t[f]);
      UNROLL for (int m = 0; m < 4; m++) S(p + 4 * m, t[f][m]);
    }
  }
}

static void leave(const Step *s, const float *m, const float *bias, float *out, int rows) {
  F x[TAPS], y[24], r[16], b = L(bias);
  UNROLL for (int i = 0; i < TAPS; i++) x[i] = L(m + 32 * i);
  UNROLL for (int j = 0; j < 6; j++) back(x + j, 6, y + j, 6);
  UNROLL for (int i = 0; i < 4; i++) back(y + 6 * i, 1, r + 4 * i, 1);
  for (int i = 0; i < rows; i++) UNROLL for (int j = 0; j < 4; j++) S(out + i * s->row + j * s->channels, RELU(ADD(r[4 * i + j], b)));
}

static void blend(const Step *s, int tiles) {
  int groups = (tiles + 3) / 4, in = s->inChannels, table = 4 * in * groups, panels = (s->channels + 7) / 8;
  float *a = scratch, *m = scratch + TAPS * table;
  for (int i = tiles; i < 4 * groups; i++) tile[i] = tile[tiles - 1];
  for (int g = 0; g < groups; g++) enter(s, 4 * g, a + 4 * in * g, table);
  for (int f = 0; f < TAPS; f++) {
    for (int o = 0; o < panels; o++) {
      const float *w = s->weights + (f * panels + o) * 8 * in;
      for (int g = 0; g < groups; g++) {
        F r[8];
        UNROLL for (int i = 0; i < 8; i++) r[i] = wasm_f32x4_const_splat(0);
        sums(a + f * table + 4 * in * g, w, in, r);
        float *p = m + ((o * groups + g) * TAPS + f) * 32;
        UNROLL for (int i = 0; i < 4; i++) { S(p + 8 * i, r[i]); S(p + 8 * i + 4, r[4 + i]); }
      }
    }
  }
  for (int i = 0; i < tiles; i++) {
    int rows = s->height - tile[i].y - 1;
    if (rows > 4) rows = 4;
    for (int c = 0; c < s->channels; c += 4) leave(s, m + (c / 8 * groups + i / 4) * TAPS * 32 + 8 * (i % 4) + c % 8, s->bias + c, tile[i].out + c, rows);
  }
}

static void winograd(const Step *s, int pictures) {
  /* Both tables have to fit, and should stay in the processor's own memory. */
  int room = sizeof scratch / 4, most = 4 * (room / (TAPS * (4 * s->inChannels + 32 * ((s->channels + 7) / 8)))), tiles = 0;
  if (most > TILES) most = TILES;
  for (int p = 0; p < pictures; p++) {
    for (int y = 0; y < s->height; y += 4) {
      for (int x = 0; x < s->width; x += 4) {
        tile[tiles].in = s->in + (p * s->inHeight + y - 1) * s->inRow + (x - 1) * s->inChannels;
        tile[tiles].out = s->out + (p * s->height + y) * s->row + x * s->channels;
        tile[tiles].y = y - 1;
        if (++tiles < most) continue;
        blend(s, tiles);
        tiles = 0;
      }
    }
  }
  if (tiles) blend(s, tiles);
  clearEdges(s, pictures);
}

/* --- the remaining layers ------------------------------------------------------------------------------------------- */

/* One filter per channel, four places at a time. */
static void dw(const Step *s, int pictures) {
  int size = s->size, half = size / 2, channels = s->channels, step = s->stride * channels;
  for (int p = 0; p < pictures; p++) {
    const float *in = s->in + p * s->inHeight * s->inRow;
    for (int y = 0; y < s->height; y++) {
      float *out = s->out + (p * s->height + y) * s->row;
      for (int x = 0; x < s->width; x += 4) {
        for (int c = 0; c < channels; c += 4) {
          const float *w = s->weights + c * size * size;
          F b = L(s->bias + c), r[4] = {b, b, b, b};
          for (int k = 0; k < size; k++) {
            int line = y * s->stride + k - half;
            if (line < 0 || line >= s->inHeight) { w += 4 * size; continue; }
            const float *q = in + line * s->inRow + (x * s->stride - half) * channels + c;
            for (int j = 0; j < size; j++, q += channels, w += 4) {
              F v = L(w);
              UNROLL for (int m = 0; m < 4; m++) r[m] = MADD(r[m], v, L(q + m * step));
            }
          }
          UNROLL for (int m = 0; m < 4; m++) S(out + (x + m) * channels + c, RELU(r[m]));
        }
      }
    }
  }
  clearEdges(s, pictures);
}

/* Doubles a picture and adds the kept one. */
static void up(const Step *s, int pictures) {
  int channels = s->channels;
  for (int y = 0; y < pictures * s->height; y++) {
    const float *in = s->in + (y >> 1) * s->inRow, *kept = s->other + y * s->row;
    float *out = s->out + y * s->row;
    for (int x = 0; x < s->width; x += 2, in += channels, kept += 2 * channels, out += 2 * channels) {
      for (int c = 0; c < channels; c += 4) {
        F v = L(in + c);
        S(out + c, RELU(ADD(v, L(kept + c))));
        S(out + channels + c, RELU(ADD(v, L(kept + channels + c))));
      }
    }
  }
  clearEdges(s, pictures);
}

/* Every picture becomes one place of a picture that is one row high. */
static void pool(const Step *s, int pictures) {
  int channels = s->channels;
  for (int p = 0; p < pictures; p++) {
    const float *in = s->in + p * s->inHeight * s->inRow, *w = s->weights;
    float *out = s->out + p * channels;
    for (int c = 0; c < channels; c += 4) S(out + c, L(s->bias + c));
    for (int y = 0; y < s->height; y++) {
      const float *q = in + y * s->inRow;
      for (int x = 0; x < s->width; x++, w += channels, q += channels) {
        for (int c = 0; c < channels; c += 4) S(out + c, MADD(L(out + c), L(q + c), L(w + c)));
      }
    }
  }
}

void EXPORT(run)(const Step *s, int count, int pictures) {
  for (; count > 0; count--, s++) {
    if (s->op == CONV) conv(s, pictures);
    else if (s->op == WINOGRAD) winograd(s, pictures);
    else if (s->op == DW) dw(s, pictures);
    else if (s->op == UP) up(s, pictures);
    else pool(s, pictures);
  }
}

/* --- weights -------------------------------------------------------------------------------------------------------- */

/* Eight outputs side by side; `taps` numbers of the file per output, in the order of `at`. Missing channels stay zero. */
void EXPORT(pack)(const signed char *w, const float *scale, int outputs, int inputs, int rounded, int size, float *to) {
  for (int o = 0; o < outputs; o++) {
    float *p = to + (o & ~7) * rounded * size * size + (o & 7), k = scale[o];
    for (int i = 0; i < inputs; i++) for (int t = 0; t < size * size; t++) p[8 * (t * rounded + i)] = k * *w++;
  }
}

/* The same for Winograd's way: each 3 x 3 filter becomes 6 x 6. */
void EXPORT(packWinograd)(const signed char *w, const float *scale, int outputs, int inputs, int rounded, float *to) {
  static const float G[6][3] = {{.25f, 0, 0}, {-1 / 6.f, -1 / 6.f, -1 / 6.f}, {-1 / 6.f, 1 / 6.f, -1 / 6.f}, {1 / 24.f, 1 / 12.f, 1 / 6.f}, {1 / 24.f, -1 / 12.f, 1 / 6.f}, {0, 0, 1}};
  int panels = (outputs + 7) / 8;
  for (int o = 0; o < outputs; o++) {
    for (int i = 0; i < inputs; i++, w += 9) {
      float half[6][3];
      for (int a = 0; a < 6; a++) for (int x = 0; x < 3; x++) half[a][x] = scale[o] * (G[a][0] * w[x] + G[a][1] * w[3 + x] + G[a][2] * w[6 + x]);
      for (int a = 0; a < 6; a++) for (int b = 0; b < 6; b++) {
        to[((6 * a + b) * panels + o / 8) * 8 * rounded + 8 * i + o % 8] = half[a][0] * G[b][0] + half[a][1] * G[b][1] + half[a][2] * G[b][2];
      }
    }
  }
}

/* One weight per channel and tap (dw) or place (pool). */
void EXPORT(packEach)(const signed char *w, const float *scale, int channels, int taps, int together, float *to) {
  for (int c = 0; c < channels; c++) {
    for (int t = 0; t < taps; t++) to[(c - c % together) * taps + t * together + c % together] = scale[c] * *w++;
  }
}

/* --- camera pictures: four bytes per place, red, green, blue and one that is ignored --------------------------------- */

enum { SIDE = 4096, PARTS = 16, CUT_W = 32, CUT_H = 44, CUT = CUT_W * CUT_H, SHADES = 1024 };

INLINE int least(int a, int b) { return a < b ? a : b; }

/*
 * Which places of a side of `from` go into each place of `to`, and how much of each: `most` parts per place, together 1.
 * Averages when the side gets shorter and blends neighbours when it gets longer. Returns `most`.
 */
static int share(int from, int to, int *first, float *part) {
  float step = (float)from / to;
  int most = (int)(step - 1e-3f) + 2;
  if (most > PARTS) most = PARTS;
  for (int i = 0; i < to; i++) {
    float middle = (i + .5f) * step, a = middle - (step > 1 ? step : 1) / 2, z = a + (step > 1 ? step : 1);
    if (a < 0) a = 0;
    if (z > from) z = from;
    int start = least((int)a, from - 1);
    first[i] = least(start, from > most ? from - most : 0);
    for (int k = 0; k < most; k++) {
      float low = first[i] + k, high = low + 1;
      if (low < a) low = a;
      if (high > z) high = z;
      part[i * most + k] = high > low ? (high - low) / (z - a) : 0;
    }
  }
  return most;
}

INLINE void across(const unsigned short *line, const int *first, const float *part, int most, int width, F start, float *q) {
  for (int i = 0; i < width; i++) {
    const unsigned short *p = line + 4 * first[i];
    F sum = start;
    for (int k = 0; k < most; k++) sum = MADD(sum, wasm_f32x4_convert_i32x4(wasm_u32x4_load16x4(p + 4 * k)), wasm_v128_load32_splat(part++));
    S(q + 3 * i, sum);
  }
}

/*
 * Averages the picture down to width x height and writes colour * scale + shift, three numbers per place. The last place of
 * every line and the last line are repeated until the picture is wide x tall.
 */
void EXPORT(shrink)(const byte *rgba, int w, int h, float *out, int row, int width, int height, int wide, int tall, float scale, float shift) {
  static int column[SIDE], start[SIDE];
  static float partX[SIDE * 4], partY[SIDE * 4];
  static unsigned short line[4 * SIDE + 16];
  int most = share(w, width, column, partX), lines = share(h, height, start, partY);
  for (int i = 0; i < width * most; i++) partX[i] *= scale / 257;
  for (int y = 0; y < height; y++) {
    int left = 257, begun = 0;
    for (int k = 0; k < lines; k++) { /* whole numbers that add up to 257, so that white stays white */
      int much = least(left, (int)(partY[y * lines + k] * 257 + .5f));
      if (k == lines - 1) much = left;
      left -= much;
      if (!much) continue;
      const byte *p = rgba + (start[y] + k) * w * 4;
      F times = wasm_i16x8_splat(much);
      for (int i = 0; i < 4 * w; i += 16) {
        F v = L(p + i), low = wasm_i16x8_mul(wasm_u16x8_extend_low_u8x16(v), times), high = wasm_i16x8_mul(wasm_u16x8_extend_high_u8x16(v), times);
        if (begun) { low = ADD16(low, L(line + i)); high = ADD16(high, L(line + i + 8)); }
        S(line + i, low);
        S(line + i + 8, high);
      }
      begun = 1;
    }
    float *q = out + y * row;
    if (most == 2) across(line, column, partX, 2, width, ALL(shift), q);
    else if (most == 3) across(line, column, partX, 3, width, ALL(shift), q);
    else across(line, column, partX, most, width, ALL(shift), q);
    F last = L(q + 3 * width - 3);
    for (int i = width; i < wide; i++) S(q + 3 * i, last);
    for (int i = 0; i < 3 * EDGE; i++) q[i - 3 * EDGE] = 0;
    for (int i = 3 * wide; i < row - 3 * EDGE; i++) q[i] = 0;
  }
  for (int y = height; y < tall; y++) for (int i = -3 * EDGE; i < row - 3 * EDGE; i++) out[y * row + i] = out[(height - 1) * row + i];
}

static F face[CUT];

/*
 * Cuts one tile out of the picture, upright: (x, y) is its middle, a its upper edge from left to right, b its left edge from
 * top to bottom. Every place is the average of fine x fine points between the pixels. Then the tile's own white, the mean of
 * its `bright` brightest places, is taken as white, which removes exposure and the colour of the lamp.
 */
void EXPORT(cut)(const byte *rgba, int w, int h, float x, float y, float ax, float ay, float bx, float by, int fine,
                 int bright, float floor, float tint, float clip, float mid, float scale) {
  static int home[6 * CUT_W];
  const F zero = wasm_i32x4_const_splat(0), one = wasm_i32x4_const_splat(1 << 14), unit = ALL(1 << 14), half = ALL(.5f);
  const F mostX = ALL(w - 1), mostY = ALL(h - 1), lastX = wasm_i32x4_splat(w - 2), lastY = wasm_i32x4_splat(h - 2);
  for (int i = 0; i < CUT_W * fine; i++) home[i] = i / fine;
  for (int j = 0; j < CUT_H; j++) {
    F sum[CUT_W];
    for (int i = 0; i < CUT_W; i++) sum[i] = zero;
    for (int k = 0; k < fine; k++) {
      float v = (j * fine + k + .5f) / (CUT_H * fine) - .5f;
      F left = ALL(x + v * bx - .5f), top = ALL(y + v * by - .5f);
      for (int i = 0; i < CUT_W * fine; i += 4) {
        F u = SUB(MUL(wasm_f32x4_make(i + .5f, i + 1.5f, i + 2.5f, i + 3.5f), ALL(1.f / (CUT_W * fine))), half);
        F px = wasm_f32x4_pmax(wasm_f32x4_pmin(ADD(left, MUL(u, ALL(ax))), mostX), zero), py = wasm_f32x4_pmax(wasm_f32x4_pmin(ADD(top, MUL(u, ALL(ay))), mostY), zero);
        F col = wasm_i32x4_min(WHOLE(px), lastX), line = wasm_i32x4_min(WHOLE(py), lastY);
        F fx = SUB(px, wasm_f32x4_convert_i32x4(col)), fy = SUB(py, wasm_f32x4_convert_i32x4(line));
        F wx = WHOLE(ADD(MUL(fx, unit), half)), wy = WHOLE(ADD(MUL(fy, unit), half)), both = WHOLE(ADD(MUL(MUL(fx, fy), unit), half));
        /* shares of the four pixels around a point, two in one number */
        F lower = wasm_v128_or(wasm_i32x4_sub(wy, both), wasm_i32x4_shl(both, 16)), right = wasm_i32x4_sub(wx, both);
        F upper = wasm_v128_or(wasm_v128_and(wasm_i32x4_sub(wasm_i32x4_sub(one, wy), right), wasm_i32x4_const_splat(0xffff)), wasm_i32x4_shl(right, 16));
        F at = wasm_i32x4_shl(wasm_i32x4_add(wasm_i32x4_mul(line, wasm_i32x4_splat(w)), col), 2);
#define POINT(n) { \
          const byte *p = rgba + wasm_i32x4_extract_lane(at, n); \
          F a = wasm_u16x8_load8x8(p), b = wasm_u16x8_load8x8(p + 4 * w); \
          a = wasm_i32x4_dot_i16x8(wasm_i16x8_shuffle(a, a, 0, 4, 1, 5, 2, 6, 3, 7), LANE(upper, n)); \
          b = wasm_i32x4_dot_i16x8(wasm_i16x8_shuffle(b, b, 0, 4, 1, 5, 2, 6, 3, 7), LANE(lower, n)); \
          F *s = sum + home[i + n]; \
          *s = wasm_i32x4_add(*s, wasm_i32x4_add(a, b)); }
        POINT(0) POINT(1) POINT(2) POINT(3)
      }
    }
    F share = ALL(1.f / (255 * (1 << 14)) / (fine * fine));
    for (int i = 0; i < CUT_W; i++) face[j * CUT_W + i] = MUL(wasm_f32x4_convert_i32x4(sum[i]), share);
  }

  static short shade[CUT];
  int many[SHADES] = {0}, left = bright, limit = SHADES;
  for (int i = 0; i < CUT; i++) {
    F v = face[i];
    float l = wasm_f32x4_extract_lane(v, 0) + wasm_f32x4_extract_lane(v, 1) + wasm_f32x4_extract_lane(v, 2);
    many[shade[i] = least(SHADES - 1, (int)(l * (SHADES / 3)))]++;
  }
  while (left > 0 && limit > 0) left -= many[--limit];
  /* Of the last shade only a part is needed; which of its places does not matter, so all count a little. */
  float part = many[limit] ? 1 + (float)left / many[limit] : 1;
  F sum = zero, last = zero;
  for (int i = 0; i < CUT; i++) {
    if (shade[i] > limit) sum = ADD(sum, face[i]);
    else if (shade[i] == limit) last = ADD(last, face[i]);
  }
  F white = MUL(MADD(sum, last, ALL(part)), ALL(1.f / bright));
  float top = wasm_f32x4_extract_lane(white, 0), g = wasm_f32x4_extract_lane(white, 1), b = wasm_f32x4_extract_lane(white, 2);
  if (g > top) top = g;
  if (b > top) top = b;
  float most = tint * top > floor ? tint * top : floor;
  white = wasm_f32x4_pmax(white, ALL(most));
  F gain = wasm_f32x4_div(ALL(1), white);
  for (int i = 0; i < CUT; i++) face[i] = MUL(SUB(wasm_f32x4_pmin(MUL(face[i], gain), ALL(clip)), ALL(mid)), ALL(1 / scale));
}

/* Puts the tile that was cut last into the network's picture, or the same tile upside down. */
void EXPORT(paste)(float *out, int row, int flip) {
  for (int y = 0; y < CUT_H; y++) {
    float *q = out + y * row;
    for (int x = 0; x < CUT_W; x++) S(q + 3 * x, flip ? face[CUT - 1 - y * CUT_W - x] : face[y * CUT_W + x]);
    for (int i = 0; i < 3 * EDGE; i++) q[i - 3 * EDGE] = 0;
    for (int i = 3 * CUT_W; i < row - 3 * EDGE; i++) q[i] = 0;
  }
}

/* --- a cheap look: how bright, how crisp, and a small copy to see whether anything has changed ------------------------ */

enum { CELL = 8, FAR = 8, CALM = 8, FEW = 32 };

/* The average of all colours over cells of 8 x 8 places, one byte per cell. Expects opaque pixels. */
void EXPORT(small)(const byte *rgba, int w, int h, byte *to) {
  int across = w / CELL;
  for (int y = 0; y + CELL <= h; y += CELL) {
    for (int x = 0; x < across; x++) {
      const byte *p = rgba + (y * w + x * CELL) * 4;
      F sum = wasm_i16x8_const_splat(0);
      for (int i = 0; i < CELL; i++, p += 4 * w) sum = ADD16(sum, ADD16(wasm_u16x8_extadd_pairwise_u8x16(L(p)), wasm_u16x8_extadd_pairwise_u8x16(L(p + 16))));
      sum = wasm_u32x4_extadd_pairwise_u16x8(sum);
      int all = wasm_i32x4_extract_lane(sum, 0) + wasm_i32x4_extract_lane(sum, 1) + wasm_i32x4_extract_lane(sum, 2) + wasm_i32x4_extract_lane(sum, 3);
      *to++ = (all - 255 * CELL * CELL) / (3 * CELL * CELL);
    }
  }
}

#define MEAN wasm_u8x16_avgr
#define MOST wasm_u8x16_max
#define APART(a, b) wasm_v128_or(wasm_u8x16_sub_sat(a, b), wasm_u8x16_sub_sat(b, a))

/* Green alone of 16 places: the colour cameras measure best. */
INLINE F green(const byte *p) {
  F a = wasm_i8x16_shuffle(L(p), L(p + 16), 1, 5, 9, 13, 17, 21, 25, 29, 0, 0, 0, 0, 0, 0, 0, 0);
  F b = wasm_i8x16_shuffle(L(p + 32), L(p + 48), 1, 5, 9, 13, 17, 21, 25, 29, 0, 0, 0, 0, 0, 0, 0, 0);
  return wasm_i64x2_shuffle(a, b, 0, 2);
}

INLINE int marked(F mask) { return __builtin_popcount(wasm_i8x16_bitmask(mask)); }

typedef struct { int clear, steep; } Edges;

/* `whole`: difference over FAR places. `most`: the largest difference between two neighbours on the way. */
INLINE void judge(Edges *e, F whole, F most, int least, int *calm, int *noise) {
  F still = wasm_u8x16_lt(whole, wasm_i8x16_const_splat(CALM)), clear = wasm_u8x16_ge(whole, wasm_i8x16_splat(least));
  int places = marked(still);
  if (places) {
    F sum = wasm_u32x4_extadd_pairwise_u16x8(wasm_u16x8_extadd_pairwise_u8x16(wasm_v128_and(most, still)));
    *calm += places;
    *noise += wasm_i32x4_extract_lane(sum, 0) + wasm_i32x4_extract_lane(sum, 1) + wasm_i32x4_extract_lane(sum, 2) + wasm_i32x4_extract_lane(sum, 3);
  }
  places = marked(clear);
  if (!places) return;
  F usual = wasm_i8x16_splat(*calm ? *noise / *calm : 0);
  e->clear += places;
  e->steep += marked(wasm_v128_and(clear, wasm_u8x16_gt(wasm_u8x16_sub_sat(most, usual), wasm_u8x16_shr(whole, 2))));
}

/*
 * Of all clear differences (of `least` or more) over 8 places, the share that has more than a quarter between two neighbours: about a third where
 * edges are crisp, next to none where movement has smeared them over 10 places. Across and down are measured apart, and the
 * worse one counts. Noise looks crisp too, so four lines are averaged along the edge, and what noise does in calm places is
 * taken off.
 */
float EXPORT(crisp)(const byte *rgba, int w, int h, int least) {
  static byte line[SIDE + 64];
  Edges across = {0, 0}, down = {0, 0};
  int columns = w & ~15, row = 4 * w, calm = 0, noise = 0;
  for (int y = 0; y + 16 <= h; y += 16) {
    const byte *p = rgba + y * row;
    for (int x = 0; x < columns; x += 16, p += 64) {
      S(line + x, MEAN(MEAN(green(p), green(p + row)), MEAN(green(p + 2 * row), green(p + 3 * row))));
    }
    for (int x = 0; x + 32 <= columns; x += 16) {
      const byte *q = line + x;
      F first = L(q), v = first, most = wasm_i8x16_const_splat(0);
      UNROLL for (int i = 1; i <= FAR; i++) { F next = L(q + i); most = MOST(most, APART(next, v)); v = next; }
      judge(&across, APART(v, first), most, least, &calm, &noise);
    }
    p = rgba + y * row;
    for (int x = 0; x + 32 <= columns; x += 16, p += 64) {
      F first = wasm_i8x16_const_splat(0), v = first, most = first;
      for (int i = 0; i <= FAR; i++) {
        F a = green(p + i * row), b = green(p + i * row + 64);
        F next = MEAN(MEAN(a, wasm_i8x16_shuffle(a, b, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16)),
                      MEAN(wasm_i8x16_shuffle(a, b, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17), wasm_i8x16_shuffle(a, b, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18)));
        if (i) most = MOST(most, APART(next, v));
        else first = next;
        v = next;
      }
      judge(&down, APART(v, first), most, least, &calm, &noise);
    }
  }
  float a = across.clear < FEW ? 0 : (float)across.steep / across.clear, b = down.clear < FEW ? 0 : (float)down.steep / down.clear;
  return a < b ? a : b;
}
