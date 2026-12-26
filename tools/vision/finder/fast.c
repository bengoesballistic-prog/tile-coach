/* What the finder should say about a square training picture, cell by cell. gcc -O3 -shared -fPIC -o fast.so fast.c -lm
   lab: m rows of x y ax ay bx by kind seen short standing, in pixels of this picture, doubtful tiles first.
   n cells of 8 pixels a side. t score, r nine numbers per cell (n*n each), st standing 0/1, use = this cell counts,
   w three weights: place and shape, which way is up, standing. */
#include <math.h>
#include <string.h>
#define PI 3.14159265358979f

static float inside(const float *q, float size) {            /* share of the face that lies in the picture */
  int k = 0;
  for (int i = 0; i < 8; i++) for (int j = 0; j < 8; j++) {
    float u = (i - 3.5f) / 4, v = (j - 3.5f) / 4, x = q[0] + u * q[2] + v * q[4], y = q[1] + u * q[3] + v * q[5];
    k += x > 0 && y > 0 && x < size && y < size;
  }
  return k / 64.f;
}

void targets(const float *lab, int m, int n, float least, const unsigned char *either, float *t, float *r, float *st, float *use, float *w) {
  int nn = n * n;
  memset(t, 0, nn * 4); memset(r, 0, 9 * nn * 4); memset(st, 0, nn * 4); memset(w, 0, 3 * nn * 4);
  for (int i = 0; i < nn; i++) use[i] = 1;
  for (int turn = 0; turn < 2; turn++) for (int i = 0; i < m; i++) {
    const float *q = lab + 10 * i;
    float x = q[0], y = q[1], ax = q[2], ay = q[3], bx = q[4], by = q[5], det = ax * by - ay * bx;
    int kind = (int)q[6], stand = (int)q[9];
    float thick = 2 * det / fmaxf(hypotf(ax, ay), hypotf(bx, by));                           /* a face seen from its edge is thin even when its sides are long */
    int good = q[7] * inside(q, n * 8.f) >= .75f && kind != 35 && q[8] >= least && thick >= .7f * least;
    if (det < .5f || good != turn) continue;                  /* covered, cut off, tiny or unclear ones first */
    float ex = fabsf(ax) + fabsf(bx) + 8, ey = fabsf(ay) + fabsf(by) + 8;
    int x0 = (int)floorf((x - ex) / 8), x1 = (int)floorf((x + ex) / 8) + 1, y0 = (int)floorf((y - ey) / 8), y1 = (int)floorf((y + ey) / 8) + 1;
    if (x0 < 0) x0 = 0; if (y0 < 0) y0 = 0; if (x1 > n) x1 = n; if (y1 > n) y1 = n;
    if (x0 >= x1 || y0 >= y1) continue;
    if (!good) {
      for (int gy = y0; gy < y1; gy++) for (int gx = x0; gx < x1; gx++) {
        float dx = gx * 8 + 4 - x, dy = gy * 8 + 4 - y, u = fabsf((dx * by - dy * bx) / det), v = fabsf((dy * ax - dx * ay) / det);
        if (u < 1.02f && v < 1.02f) use[gy * n + gx] = 0;
      }
      continue;
    }
    float ta = atan2f(ay, ax), skew = atan2f(by, bx) - PI / 2 - ta; skew = skew - 2 * PI * floorf((skew + PI) / (2 * PI));
    float say[9] = {0, 0, logf(2 * hypotf(ax, ay) / 24), logf(2 * hypotf(bx, by) / 32), cosf(2 * ta + skew), sinf(2 * ta + skew), skew, cosf(ta + skew / 2), sinf(ta + skew / 2)};
    float top = 0, cells = det * 4 / 64, weigh = cells > 4 ? powf(4 / cells, .75f) : 1;      /* a near tile covers many cells and must not drown the small ones */
    for (int pass = 0; pass < 2; pass++) for (int gy = y0; gy < y1; gy++) for (int gx = x0; gx < x1; gx++) {
      float dx = gx * 8 + 4 - x, dy = gy * 8 + 4 - y, u = (dx * by - dy * bx) / det, v = (dy * ax - dx * ay) / det, h = expf(-(u * u + v * v) / (2 * .42f * .42f));
      if (pass == 0) { if (h > top) top = h; continue; }
      if (top < 1e-6f) break;
      int c = gy * n + gx; float edge = fmaxf(fabsf(u), fabsf(v)); h /= top;
      if (edge < 1.02f) use[c] = weigh;
      if (h <= t[c]) continue;
      t[c] = h; st[c] = stand == 1; say[0] = -dx / 8; say[1] = -dy / 8;
      for (int k = 0; k < 9; k++) r[k * nn + c] = say[k];
      float g = h > .3f && edge < .9f ? h * weigh : 0;
      w[c] = g; w[nn + c] = either[kind] ? 0 : g; w[2 * nn + c] = stand < 0 ? 0 : g;
    }
  }
}

/* Shrinks a cut of a picture by averaging, as the reader does: w x h RGB pixels, `stride` bytes a line, to nw x nh in a
   picture of n x n whose edges are repeated. tmp holds 3 * w + 8 numbers. Also enlarges a little (nearest areas). */
void shrink(const unsigned char *src, long stride, int w, int h, int nw, int nh, int n, float *tmp, unsigned char *out) {
  float rx = (float)w / nw, ry = (float)h / nh; int from[2048], to[2048]; float first[2048], last[2048];
  for (int i = 0; i < nw; i++) {
    float a = i * rx, z = (i + 1) * rx; if (z > w) z = w;
    from[i] = (int)a; to[i] = (int)ceilf(z - 1e-4f) - 1; if (to[i] < from[i]) to[i] = from[i]; if (to[i] > w - 1) to[i] = w - 1;
    first[i] = (to[i] > from[i] ? from[i] + 1 - a : z - a) / (z - a); last[i] = to[i] > from[i] ? (z - to[i]) / (z - a) : 0;
  }
  for (int y = 0; y < nh; y++) {
    float a = y * ry, z = (y + 1) * ry; if (z > h) z = h;
    int y0 = (int)a, y1 = (int)ceilf(z - 1e-4f) - 1; if (y1 < y0) y1 = y0; if (y1 > h - 1) y1 = h - 1;
    memset(tmp, 0, 12 * w);
    for (int j = y0; j <= y1; j++) {
      float lo = j < a ? a : j, hi = j + 1 > z ? z : j + 1, k = (hi - lo) / (z - a); const unsigned char *s = src + j * stride;
      for (int i = 0; i < 3 * w; i++) tmp[i] += s[i] * k;
    }
    unsigned char *q = out + 3L * n * y; float inner = 1 / rx;
    for (int i = 0; i < nw; i++) {
      const float *p = tmp + 3 * from[i], *e = tmp + 3 * to[i]; float r = p[0] * first[i], g = p[1] * first[i], b = p[2] * first[i];
      if (e > p) { r += e[0] * last[i]; g += e[1] * last[i]; b += e[2] * last[i]; for (p += 3; p < e; p += 3) { r += p[0] * inner; g += p[1] * inner; b += p[2] * inner; } }
      q[3 * i] = r + .5f; q[3 * i + 1] = g + .5f; q[3 * i + 2] = b + .5f;
    }
    for (int i = nw; i < n; i++) memcpy(q + 3 * i, q + 3 * nw - 3, 3);
  }
  for (int y = nh; y < n; y++) memcpy(out + 3L * n * y, out + 3L * n * (nh - 1), 3 * n);
}
