/*
 * A small software renderer for the test films. One picture is the average of several quick passes. Every pass uses
 * another moment of the exposure, another point of the lamp, another direction of the light from the room and another
 * place inside the pixel, so blur, soft shadows and smooth edges all come out of the same average. While the head is still,
 * a pass colours only every other pixel, like the fields of a chessboard, and the next pass the rest: half the work, and
 * nobody can tell. In a moving picture it would show at the edges.
 *
 * World: millimetres, x right, y away from the wearer, z up. Compiled and called by paint.py.
 */
#include <math.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

typedef struct {
  int32_t w, h, instances, passes, map, pano;
  const float *vert;     /* x y z, normal, u v */
  const int32_t *tri;    /* three corners within the mesh, material slot */
  const int32_t *mesh;   /* first corner, corners, first triangle, triangles, first shadow triangle, shadow triangles */
  const int32_t *inst;   /* mesh, owner (0 = nobody), materials of slots 0-3, casts a shadow, far behind the tiles */
  const float *open, *shut; /* 3 x 4 matrices when the shutter opens and closes */
  const float *mat;      /* r g b, texture, repeat, scale, gloss, roughness, kind, unused x 3 */
  const uint8_t *texel;
  const int32_t *tex;    /* first byte, width, height, levels */
  const float *cam;      /* open then shut: position, right, up, forward */
  const float *pass;     /* time, jitter x y, lamp x y z, room direction x y z, room light r g b */
  const float *light;    /* focal, cx, cy, lamp r g b, lamp radius, bounce r g b, room yaw, room strength */
  float *rgb;            /* h x w x 3, average of the passes; NULL when only `seen` is wanted */
  int32_t *seen;         /* pixels of each owner's face, summed over the passes; only counted when there is no rgb */
} Scene;

typedef struct { float b1[3], b2[3], q[3], iz[3]; int32_t inst, a, b, c, slot; float lod; } Face;
typedef struct { float p[3], r[3], u[3], f[3], k; } Eye;

static float linear[256];

static inline float dot(const float *a, const float *b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
static inline void unit(float *v) { float k = 1 / (sqrtf(dot(v, v)) + 1e-9f); v[0] *= k; v[1] *= k; v[2] *= k; }
static inline float clamp(float v, float a, float b) { return v < a ? a : v > b ? b : v; }

/* Good to about a thousandth, and many times faster than the exact ones. */
static inline float arc_cos(float x) {
  float a = fabsf(x), r = sqrtf(fmaxf(1 - a, 0)) * (1.5707288f + a * (-.2121144f + a * (.0742610f - .0187293f * a)));
  return x < 0 ? 3.1415927f - r : r;
}
static inline float arc_tan2(float y, float x) {
  float a = fabsf(x), b = fabsf(y), q = (a < b ? a : b) / ((a > b ? a : b) + 1e-12f), s = q * q;
  float r = ((-.0464964749f * s + .15931422f) * s - .327622764f) * s * q + q;
  if (b > a) r = 1.5707963f - r;
  if (x < 0) r = 3.1415927f - r;
  return y < 0 ? -r : r;
}

/* Level of detail comes with the triangle: `lod` is the texture's halvings. */
static void sample(const Scene *s, int t, int repeat, float u, float v, float lod, float *out) {
  const int32_t *info = s->tex + 4 * t;
  int w = info[1], h = info[2], level = (int)clamp(lod, 0, info[3] - 1);
  const uint8_t *p = s->texel + info[0];
  for (int i = 0; i < level; i++) { p += 3 * w * h; w = w > 1 ? w / 2 : 1; h = h > 1 ? h / 2 : 1; }
  if (repeat) { u -= floorf(u); v -= floorf(v); }
  float x = u * w - .5f, y = v * h - .5f;
  int x0 = (int)floorf(x), y0 = (int)floorf(y), x1 = x0 + 1, y1 = y0 + 1;
  float fx = x - x0, fy = y - y0;
  if (repeat) { x0 = (x0 + w) % w; x1 %= w; y0 = (y0 + h) % h; y1 %= h; }
  else {
    x0 = x0 < 0 ? 0 : x0 >= w ? w - 1 : x0; x1 = x1 < 0 ? 0 : x1 >= w ? w - 1 : x1;
    y0 = y0 < 0 ? 0 : y0 >= h ? h - 1 : y0; y1 = y1 < 0 ? 0 : y1 >= h ? h - 1 : y1;
  }
  const uint8_t *a = p + 3 * (y0 * w + x0), *b = p + 3 * (y0 * w + x1), *c = p + 3 * (y1 * w + x0), *d = p + 3 * (y1 * w + x1);
  for (int i = 0; i < 3; i++)
    out[i] = (linear[a[i]] * (1 - fx) + linear[b[i]] * fx) * (1 - fy) + (linear[c[i]] * (1 - fx) + linear[d[i]] * fx) * fy;
}

/* Corners of one instance as the eye sees them: x, y in pixels and 1 / depth (0 = behind). */
static void see(const Eye *e, float cx, float cy, const float *m, const float *v, int n, int stride, float *out) {
  for (int i = 0; i < n; i++, v += stride, out += 3) {
    float d[3];
    for (int j = 0; j < 3; j++) d[j] = m[4 * j] * v[0] + m[4 * j + 1] * v[1] + m[4 * j + 2] * v[2] + m[4 * j + 3] - e->p[j];
    float z = dot(d, e->f);
    if (z < 40) { out[2] = 0; continue; }
    out[2] = 1 / z;
    out[0] = cx + e->k * dot(d, e->r) * out[2];
    out[1] = cy - e->k * dot(d, e->u) * out[2];
  }
}

static void look_at(Eye *e, const float *from, const float *to, float span, int size) {
  for (int i = 0; i < 3; i++) { e->p[i] = from[i]; e->f[i] = to[i] - from[i]; }
  float far = sqrtf(dot(e->f, e->f));
  unit(e->f);
  float up[3] = {0, fabsf(e->f[2]) > .95f, fabsf(e->f[2]) <= .95f};
  e->r[0] = e->f[1] * up[2] - e->f[2] * up[1]; e->r[1] = e->f[2] * up[0] - e->f[0] * up[2]; e->r[2] = e->f[0] * up[1] - e->f[1] * up[0];
  unit(e->r);
  e->u[0] = e->r[1] * e->f[2] - e->r[2] * e->f[1]; e->u[1] = e->r[2] * e->f[0] - e->r[0] * e->f[2]; e->u[2] = e->r[0] * e->f[1] - e->r[1] * e->f[0];
  e->k = size * far / (2 * span);
}

static void blend(const Scene *s, float t, float *out) {
  for (int i = 0; i < 12 * s->instances; i++) out[i] = s->open[i] + (s->shut[i] - s->open[i]) * t;
}

/* What the light can reach: 1 / depth of the first thing it meets. */
static void shade_map(const Scene *s, const Eye *e, const float *mats, float *map, float *pts) {
  int n = s->map;
  memset(map, 0, sizeof(float) * n * n);
  for (int i = 0; i < s->instances; i++) {
    if (!s->inst[8 * i + 6]) continue;
    const int32_t *mesh = s->mesh + 6 * s->inst[8 * i];
    see(e, n * .5f, n * .5f, mats + 12 * i, s->vert + 8 * mesh[0], mesh[1], 8, pts);
    for (int t = mesh[4]; t < mesh[4] + mesh[5]; t++) {
      const float *a = pts + 3 * s->tri[4 * t], *b = pts + 3 * s->tri[4 * t + 1], *c = pts + 3 * s->tri[4 * t + 2];
      if (a[2] <= 0 || b[2] <= 0 || c[2] <= 0) continue;
      float area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (fabsf(area) < 1e-4f) continue;
      int x0 = (int)floorf(fminf(a[0], fminf(b[0], c[0]))), x1 = (int)ceilf(fmaxf(a[0], fmaxf(b[0], c[0])));
      int y0 = (int)floorf(fminf(a[1], fminf(b[1], c[1]))), y1 = (int)ceilf(fmaxf(a[1], fmaxf(b[1], c[1])));
      x0 = x0 < 0 ? 0 : x0; y0 = y0 < 0 ? 0 : y0; x1 = x1 >= n ? n - 1 : x1; y1 = y1 >= n ? n - 1 : y1;
      float k = 1 / area, b1x = (c[1] - a[1]) * k, b1y = (a[0] - c[0]) * k, b2x = (a[1] - b[1]) * k, b2y = (b[0] - a[0]) * k;
      float d1 = b[2] - a[2], d2 = c[2] - a[2];
      for (int y = y0; y <= y1; y++) {
        float *row = map + n * y, py = y + .5f - a[1];
        for (int x = x0; x <= x1; x++) {
          float px = x + .5f - a[0], w1 = px * b1x + py * b1y, w2 = px * b2x + py * b2y, q = a[2] + w1 * d1 + w2 * d2;
          int in = (w1 >= -1e-4f) & (w2 >= -1e-4f) & (w1 + w2 <= 1.0001f) & (q > row[x]);
          row[x] = in ? q : row[x];
        }
      }
    }
  }
}

/* Share of the light that arrives, smoothed over four cells. */
static float lit(const float *map, int n, const Eye *e, const float *p) {
  float d[3] = {p[0] - e->p[0], p[1] - e->p[1], p[2] - e->p[2]};
  float iz = 1 / fmaxf(dot(d, e->f), 1), x = n * .5f + e->k * dot(d, e->r) * iz - .5f, y = n * .5f - e->k * dot(d, e->u) * iz - .5f;
  if (!(x > 0 && y > 0 && x < n - 1.01f && y < n - 1.01f)) return 1;
  int xi = (int)x, yi = (int)y;
  float fx = x - xi, fy = y - yi, near = iz + 1.6f * iz * iz;
  const float *m = map + n * yi + xi;
  return ((m[0] < near) * (1 - fx) + (m[1] < near) * fx) * (1 - fy) + ((m[n] < near) * (1 - fx) + (m[n + 1] < near) * fx) * fy;
}

static void room(const Scene *s, const float *d, float lod, float *out) {
  if (s->pano < 0) { out[0] = out[1] = out[2] = .1f; return; }
  float yaw = arc_tan2(d[0], d[1]) + s->light[10], up = 1.5707963f - arc_cos(d[2]);
  sample(s, s->pano, 1, yaw / 6.2831853f, clamp(.5f - up / 3.1415927f, .002f, .998f), lod, out);
  for (int i = 0; i < 3; i++) out[i] *= s->light[11];
}

void draw(const Scene *s) {
  int w = s->w, h = s->h, most = 0, total = 0;
  if (linear[255] == 0) for (int i = 0; i < 256; i++) linear[i] = powf(i / 255.f, 2.2f);
  for (int i = 0; i < s->instances; i++) {
    const int32_t *mesh = s->mesh + 6 * s->inst[8 * i];
    most = mesh[1] > most ? mesh[1] : most; total += mesh[3];
  }
  float *zb = malloc(sizeof(float) * w * h), *pts = malloc(sizeof(float) * 3 * most), *mats = malloc(sizeof(float) * 12 * s->instances);
  float *lamp_map = malloc(sizeof(float) * s->map * s->map), *room_map = malloc(sizeof(float) * s->map * s->map);
  int32_t *ib = malloc(sizeof(int32_t) * w * h);
  uint8_t *times = calloc(w * h, 1);                     /* how often a pixel was coloured */
  Face *faces = malloc(sizeof(Face) * (total + 1));
  /* The room is far away and out of focus: while the head is still, one look at it does for all passes. */
  float turned = 0;
  for (int i = 9; i < 12; i++) turned += fabsf(s->cam[i] - s->cam[12 + i]);
  float *far = s->rgb && turned * s->light[0] < 1.5f ? malloc(sizeof(float) * 3 * w * h) : NULL;
  if (far) for (int i = 0; i < w * h; i++) far[3 * i] = -1;
  const float focal = s->light[0], *lamp_rgb = s->light + 3, *bounce = s->light + 7;

  for (int n = 0; n < s->passes; n++) {
    const float *pass = s->pass + 12 * n;
    Eye eye, lamp, sky;
    float *ev = (float *)&eye;
    for (int i = 0; i < 12; i++) ev[i] = s->cam[i] + (s->cam[12 + i] - s->cam[i]) * pass[0];
    eye.k = focal;
    float cx = s->light[1] + pass[1], cy = s->light[2] + pass[2];
    blend(s, pass[0], mats);
    const float middle[3] = {0, -40, 10};
    look_at(&lamp, pass + 3, middle, 620, s->map);
    float from[3] = {middle[0] + pass[6] * 5000, middle[1] + pass[7] * 5000, middle[2] + pass[8] * 5000};
    look_at(&sky, from, middle, 620, s->map);
    if (s->rgb) {
      shade_map(s, &lamp, mats, lamp_map, pts);
      shade_map(s, &sky, mats, room_map, pts);
    }

    memset(zb, 0, sizeof(float) * w * h);
    memset(ib, 0, sizeof(int32_t) * w * h);
    int count = 1;
    for (int i = 0; i < s->instances; i++) {
      const int32_t *inst = s->inst + 8 * i, *mesh = s->mesh + 6 * inst[0];
      const float *v = s->vert + 8 * mesh[0];
      see(&eye, cx, cy, mats + 12 * i, v, mesh[1], 8, pts);
      for (int t = mesh[2]; t < mesh[2] + mesh[3]; t++) {
        const int32_t *tri = s->tri + 4 * t;
        const float *a = pts + 3 * tri[0], *b = pts + 3 * tri[1], *c = pts + 3 * tri[2];
        if (a[2] <= 0 || b[2] <= 0 || c[2] <= 0) continue;
        float area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        if (area > -1e-3f) continue;                     /* corners run anticlockwise, and y points down */
        float lx = fminf(a[0], fminf(b[0], c[0])), hx = fmaxf(a[0], fmaxf(b[0], c[0]));
        float ly = fminf(a[1], fminf(b[1], c[1])), hy = fmaxf(a[1], fmaxf(b[1], c[1]));
        if (hx < 0 || hy < 0 || lx > w || ly > h) continue;
        int x0 = lx < 0 ? 0 : (int)lx, x1 = hx > w - 1 ? w - 1 : (int)hx, y0 = ly < 0 ? 0 : (int)ly, y1 = hy > h - 1 ? h - 1 : (int)hy;
        Face *f = faces + count;
        float k = 1 / area;
        f->b1[0] = (c[1] - a[1]) * k; f->b1[1] = (a[0] - c[0]) * k; f->b1[2] = -(a[0] * f->b1[0] + a[1] * f->b1[1]);
        f->b2[0] = (a[1] - b[1]) * k; f->b2[1] = (b[0] - a[0]) * k; f->b2[2] = -(a[0] * f->b2[0] + a[1] * f->b2[1]);
        for (int j = 0; j < 3; j++) f->q[j] = f->b1[j] * (b[2] - a[2]) + f->b2[j] * (c[2] - a[2]);
        f->q[2] += a[2];
        int any = 0;
        for (int y = y0; y <= y1; y++) {
          float *zr = zb + w * y, py = y + .5f, r1 = f->b1[1] * py + f->b1[2], r2 = f->b2[1] * py + f->b2[2], rq = f->q[1] * py + f->q[2];
          int32_t *ir = ib + w * y;
          for (int x = x0; x <= x1; x++) {
            float px = x + .5f, w1 = f->b1[0] * px + r1, w2 = f->b2[0] * px + r2, q = f->q[0] * px + rq;
            int in = (w1 >= -1e-4f) & (w2 >= -1e-4f) & (w1 + w2 <= 1.0001f) & (q > zr[x]);
            zr[x] = in ? q : zr[x];
            ir[x] = in ? count : ir[x];
            any |= in;
          }
        }
        if (!any) continue;
        f->inst = i; f->slot = tri[3];
        f->a = mesh[0] + tri[0]; f->b = mesh[0] + tri[1]; f->c = mesh[0] + tri[2];
        f->iz[0] = a[2]; f->iz[1] = b[2]; f->iz[2] = c[2];
        const float *m = s->mat + 12 * inst[2 + tri[3]];
        f->lod = 0;
        if (m[3] >= 0) {
          const float *ua = s->vert + 8 * f->a + 6, *ub = s->vert + 8 * f->b + 6, *uc = s->vert + 8 * f->c + 6;
          const int32_t *info = s->tex + 4 * (int)m[3];
          float texels = fabsf((ub[0] - ua[0]) * (uc[1] - ua[1]) - (ub[1] - ua[1]) * (uc[0] - ua[0])) * info[1] * info[2] * m[5] * m[5];
          f->lod = .5f * log2f(fmaxf(texels / -area, 1e-6f)) - .15f;
        }
        count++;
      }
    }

    if (!s->rgb) {
      for (int i = 0; i < w * h; i++) if (ib[i] && faces[ib[i]].slot == 0) s->seen[s->inst[8 * faces[ib[i]].inst + 1]]++;
      s->seen[0] = 0;
      continue;
    }
    for (int y = 0; y < h; y++) for (int x = far ? (y + n) & 1 : 0; x < w; x += far ? 2 : 1) {
      int id = ib[w * y + x];
      times[w * y + x]++;
      float *out = s->rgb + 3 * (w * y + x), px = x + .5f, py = y + .5f;
      float ray[3];
      for (int i = 0; i < 3; i++) ray[i] = eye.f[i] + eye.r[i] * (px - cx) / focal - eye.u[i] * (py - cy) / focal;
      if (!id) {
        float back[3], *kept = far ? far + 3 * (w * y + x) : back;
        if (!far || kept[0] < 0) { unit(ray); room(s, ray, 0, kept); }
        for (int i = 0; i < 3; i++) out[i] += kept[i];
        continue;
      }
      const Face *f = faces + id;
      const int32_t *inst = s->inst + 8 * f->inst;
      const float *m = s->mat + 12 * inst[2 + f->slot], *M = mats + 12 * f->inst;
      const float *va = s->vert + 8 * f->a, *vb = s->vert + 8 * f->b, *vc = s->vert + 8 * f->c;
      float z = 1 / zb[w * y + x];
      float w1 = (f->b1[0] * px + f->b1[1] * py + f->b1[2]) * f->iz[1] * z, w2 = (f->b2[0] * px + f->b2[1] * py + f->b2[2]) * f->iz[2] * z, w0 = 1 - w1 - w2;
      float p[3], nl[3], nn[3], uv[2];
      for (int i = 0; i < 3; i++) { p[i] = eye.p[i] + ray[i] * z; nl[i] = va[3 + i] * w0 + vb[3 + i] * w1 + vc[3 + i] * w2; }
      for (int i = 0; i < 2; i++) uv[i] = va[6 + i] * w0 + vb[6 + i] * w1 + vc[6 + i] * w2;
      for (int i = 0; i < 3; i++) nn[i] = M[4 * i] * nl[0] + M[4 * i + 1] * nl[1] + M[4 * i + 2] * nl[2];
      unit(nn); unit(ray);
      float col[3] = {m[0], m[1], m[2]};
      if (m[3] >= 0) {
        float t[3];
        sample(s, (int)m[3], m[4] > 0, uv[0] * m[5], uv[1] * m[5], f->lod, t);
        for (int i = 0; i < 3; i++) col[i] *= t[i];
      }
      float q[3] = {p[0] + nn[0] * 1.2f, p[1] + nn[1] * 1.2f, p[2] + nn[2] * 1.2f};
      float L[3] = {pass[3] - p[0], pass[4] - p[1], pass[5] - p[2]}, d2 = dot(L, L);
      unit(L);
      int kind = (int)m[8];
      float soft = kind == 1 ? .25f : kind == 2 ? .1f : 0;           /* skin and cloth let light creep round */
      float facing = (dot(nn, L) + soft) / (1 + soft), open = (dot(nn, pass + 6) + soft) / (1 + soft);
      /* The lamp is as bright as stated at one metre. */
      float direct = facing > 0 ? facing * 1e6f / d2 * lit(lamp_map, s->map, &lamp, q) : 0;
      float sky_part = open > 0 ? 2 * open * lit(room_map, s->map, &sky, q) : 0;
      float low = .5f - .5f * nn[2];                                    /* light thrown back by the table */
      for (int i = 0; i < 3; i++) out[i] += col[i] * (direct * lamp_rgb[i] + sky_part * pass[9 + i] + (.12f + low) * bounce[i]);
      if (m[6] > 0) {
        float facing_me = -dot(ray, nn), g = 1 - clamp(facing_me, 0, 1), g2 = g * g, fresnel = m[6] + (1 - m[6]) * g2 * g2 * g;
        float r[3], back[3];
        for (int i = 0; i < 3; i++) r[i] = ray[i] + 2 * facing_me * nn[i];
        float along = dot(r, L), wide = s->light[6] / sqrtf(d2), spread = m[7] + wide * .15f;
        float off = arc_cos(along), t = clamp((wide + spread - off) / (2 * spread), 0, 1), size = wide + spread * .6f;
        /* Lamp seen in the surface: its brightness is its light spread over the angle it fills. */
        float mirror = facing > 0 ? fresnel * t * t * (3 - 2 * t) / (size * size) * 1e6f / d2 * lit(lamp_map, s->map, &lamp, q) : 0;
        room(s, r, 3.5f, back);
        float hidden = r[2] < 0 ? .3f : 1;
        for (int i = 0; i < 3; i++) out[i] += mirror * lamp_rgb[i] + fresnel * back[i] * hidden;
      }
    }
  }
  if (s->rgb) for (int i = 0; i < w * h; i++) {
    float k = 1.f / (times[i] ? times[i] : 1);
    for (int j = 0; j < 3; j++) s->rgb[3 * i + j] *= k;
  }
  free(times); free(zb); free(ib); free(pts); free(mats); free(lamp_map); free(room_map); free(faces); free(far);
}

/* What the camera makes of the light, in two steps with a blur between them (film.py).
 * look: gain r g b, stray light, noise, darker corners, curve, colour. glow is h / 8 x w / 8. grain is a sheet of noise, `wide` numbers a row. */
void expose(const float *light, int w, int h, const float *glow, const float *grain, int wide, const float *look, float *out) {
  static float curve[4097];
  if (curve[4096] == 0) for (int i = 0; i < 4097; i++) curve[i] = powf(i / 4096.f, 1 / 2.2f);
  int gw = w / 8, gh = h / 8;
  for (int y = 0; y < h; y++) {
    float gy = clamp((y + .5f) / 8 - .5f, 0, gh - 1.001f), dy = (y + .5f) / h - .5f, row[4096];
    int y0 = (int)gy;
    const float *a = glow + 3 * gw * y0, *b = a + 3 * gw, *in = light + 3 * w * y, *g = grain + wide * y;
    float fy = gy - y0, *o = out + 3 * w * y;
    for (int x = 0; x < w; x++) {
      float gx = clamp((x + .5f) / 8 - .5f, 0, gw - 1.001f), dx = (x + .5f) / w - .5f, dark = 1 - look[5] * (dx * dx + dy * dy);
      int x0 = (int)gx;
      float fx = gx - x0;
      for (int i = 0; i < 3; i++) {
        float stray = (a[3 * x0 + i] * (1 - fx) + a[3 * x0 + 3 + i] * fx) * (1 - fy) + (b[3 * x0 + i] * (1 - fx) + b[3 * x0 + 3 + i] * fx) * fy;
        row[3 * x + i] = (in[3 * x + i] * look[i] + stray * look[3]) * dark;
      }
    }
    for (int i = 0; i < 3 * w; i++) {
      float v = row[i];
      v = fmaxf(v + g[i] * look[4] * (1.6f * sqrtf(fmaxf(v, .002f)) + .25f), 0);
      v = v * (1 + v / 4.84f) / (1 + v * .72f);                                 /* highlights roll off */
      row[i] = curve[(int)(fminf(v, 1) * 4096)];
    }
    for (int x = 0; x < w; x++) {
      float *v = row + 3 * x, grey = 0;
      for (int i = 0; i < 3; i++) { v[i] += look[6] * (v[i] - .5f) * v[i] * (1 - v[i]) * 2; grey += v[i] / 3; }
      for (int i = 0; i < 3; i++) o[3 * x + i] = grey + (v[i] - grey) * look[7];
    }
  }
}

/* Sharpens what stands out and lets faint differences, mostly noise, sink into the blur. Writes blue, green, red bytes. */
void finish(const float *in, const float *blur, int n, float sharpen, float faint, uint8_t *out) {
  for (int i = 0; i < n; i++) for (int j = 0; j < 3; j++) {
    float b = blur[3 * i + j], d = in[3 * i + j] - b, k = d * d / (d * d + faint * faint + 1e-9f);
    out[3 * i + 2 - j] = (uint8_t)(clamp(b + d * k * (1 + sharpen), 0, 1) * 255 + .5f);
  }
}
