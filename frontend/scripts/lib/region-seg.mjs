/**
 * Line-art bounded region segmentation for the chibi sprite frames (pure JS: node scripts + dev pages).
 *
 * Colour alone cannot tell clothes from hair (Claude's orange skirt panel = hair hue, DeepSeek's navy dress =
 * hair hue), but the art is cel-shaded with dark line art around every part. So:
 *   1. thin dark pixels are line art (`LINE`); thick dark areas (a black skirt layer, a navy dress) stay fills;
 *   2. the remaining opaque pixels are grown into flat colour regions that never cross line art;
 *   3. small regions (anti-aliasing, lossy-webp speckle) are later labelled by geodesic diffusion from
 *      the big ones, see `diffuseLabels`.
 */

export const ALPHA_ON = 128;
/** CIE L* below this is "dark" (line art candidate) */
export const DARK_L = 28;
/** dark pixels more colourful than this (C*ab) are cloth / hair, never line art */
export const LINE_CHROMA = 20;
/** a dark pixel with at least this many dark pixels in its 5x5 window is a dark *fill*, not line art */
export const SOLID_DARK_NEIGHBOURS = 19;
/** region growing: neighbour step / distance-to-mean limits (Delta E 76) */
export const STEP_DE = 9;
export const MEAN_DE = 20;
/** regions at least this big are classified directly; smaller ones inherit by diffusion */
export const MIN_REGION = 25;
/** diffusion: a colour step of EDGE_DE costs 1 extra, cost grows quadratically; crossing line art = LINE_COST^2 */
export const EDGE_DE = 5;
export const LINE_COST = 5;

export const TRANSPARENT = -1;
export const LINE = -2;

function srgbToLinear(v) {
  v /= 255;
  return v > 0.04045 ? ((v + 0.055) / 1.055) ** 2.4 : v / 12.92;
}
const LIN = new Float32Array(256).map((_, i) => srgbToLinear(i));
const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);

export function rgbToLab(r, g, b) {
  const R = LIN[r],
    G = LIN[g],
    B = LIN[b];
  const x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
  const y = R * 0.2126 + G * 0.7152 + B * 0.0722;
  const z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const fy = f(y);
  return [116 * fy - 16, 500 * (f(x) - fy), 200 * (fy - f(z))];
}

/**
 * Copies one frame out of a sheet as Lab (Float32Array w*h*3) + opacity mask.
 * `raw` is the sheet RGBA, `sheetW` its width, (ox, oy) the frame origin.
 */
export function frameLab(raw, sheetW, ox, oy, w, h) {
  const lab = new Float32Array(w * h * 3);
  const opaque = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const s = ((oy + y) * sheetW + ox + x) * 4;
      const i = y * w + x;
      if (raw[s + 3] < ALPHA_ON) continue;
      opaque[i] = 1;
      const [L, A, B] = rgbToLab(raw[s], raw[s + 1], raw[s + 2]);
      lab[i * 3] = L;
      lab[i * 3 + 1] = A;
      lab[i * 3 + 2] = B;
    }
  }
  return { lab, opaque, w, h };
}

function de(lab, i, j) {
  const a = i * 3,
    b = j * 3;
  return Math.hypot(lab[a] - lab[b], lab[a + 1] - lab[b + 1], lab[a + 2] - lab[b + 2]);
}

/**
 * Segments one frame. Returns `reg` (Int32Array: region id, TRANSPARENT or LINE per pixel) and region stats
 * `{ id, n, L, A, B, x, y, x0, y0, x1, y1 }` (mean Lab, centroid, bbox in frame pixels).
 */
export function segmentFrame({ lab, opaque, w, h }) {
  const n = w * h;
  const dark = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!opaque[i]) continue;
    const L = lab[i * 3];
    // coloured darks (navy cloth, deep hair shadows) are fills; line art is near-neutral or very dark
    if (L < DARK_L && (L < 12 || Math.hypot(lab[i * 3 + 1], lab[i * 3 + 2]) < LINE_CHROMA)) dark[i] = 1;
  }
  // integral image of the dark mask -> 5x5 counts
  const ii = new Int32Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += dark[y * w + x];
      ii[(y + 1) * (w + 1) + x + 1] = ii[y * (w + 1) + x + 1] + row;
    }
  }
  const box = (x0, y0, x1, y1) => ii[y1 * (w + 1) + x1] - ii[y0 * (w + 1) + x1] - ii[y1 * (w + 1) + x0] + ii[y0 * (w + 1) + x0];
  const reg = new Int32Array(n).fill(TRANSPARENT);
  for (let i = 0; i < n; i++) {
    if (!opaque[i]) continue;
    if (!dark[i]) {
      reg[i] = -3; // unassigned fill
      continue;
    }
    const x = i % w,
      y = (i / w) | 0;
    const c = box(Math.max(0, x - 2), Math.max(0, y - 2), Math.min(w, x + 3), Math.min(h, y + 3));
    reg[i] = c >= SOLID_DARK_NEIGHBOURS ? -3 : LINE;
  }

  const regions = [];
  const stack = new Int32Array(n);
  for (let s = 0; s < n; s++) {
    if (reg[s] !== -3) continue;
    const id = regions.length;
    let sp = 0;
    stack[sp++] = s;
    reg[s] = id;
    let cnt = 0,
      sl = 0,
      sa = 0,
      sb = 0,
      sx = 0,
      sy = 0,
      x0 = w,
      y0 = h,
      x1 = 0,
      y1 = 0;
    while (sp > 0) {
      const p = stack[--sp];
      const px = p % w,
        py = (p / w) | 0;
      cnt++;
      sl += lab[p * 3];
      sa += lab[p * 3 + 1];
      sb += lab[p * 3 + 2];
      sx += px;
      sy += py;
      if (px < x0) x0 = px;
      if (px > x1) x1 = px;
      if (py < y0) y0 = py;
      if (py > y1) y1 = py;
      const mL = sl / cnt,
        mA = sa / cnt,
        mB = sb / cnt;
      for (const q of [px > 0 ? p - 1 : -1, px < w - 1 ? p + 1 : -1, py > 0 ? p - w : -1, py < h - 1 ? p + w : -1]) {
        if (q < 0 || reg[q] !== -3) continue;
        if (de(lab, p, q) >= STEP_DE) continue;
        const k = q * 3;
        if (Math.hypot(lab[k] - mL, lab[k + 1] - mA, lab[k + 2] - mB) >= MEAN_DE) continue;
        reg[q] = id;
        stack[sp++] = q;
      }
    }
    regions.push({ id, n: cnt, L: sl / cnt, A: sa / cnt, B: sb / cnt, x: sx / cnt, y: sy / cnt, x0, y0, x1, y1 });
  }
  return { reg, regions };
}

/** Tiny binary min-heap keyed by Float32 cost. */
class Heap {
  constructor(cap) {
    this.k = new Float32Array(cap);
    this.v = new Int32Array(cap);
    this.n = 0;
  }
  push(key, val) {
    let i = this.n++;
    this.k[i] = key;
    this.v[i] = val;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.k[p] <= this.k[i]) break;
      this.swap(i, p);
      i = p;
    }
  }
  pop() {
    const val = this.v[0];
    this.n--;
    if (this.n > 0) {
      this.k[0] = this.k[this.n];
      this.v[0] = this.v[this.n];
      let i = 0;
      for (;;) {
        const l = 2 * i + 1,
          r = l + 1;
        let m = i;
        if (l < this.n && this.k[l] < this.k[m]) m = l;
        if (r < this.n && this.k[r] < this.k[m]) m = r;
        if (m === i) break;
        this.swap(i, m);
        i = m;
      }
    }
    return val;
  }
  swap(a, b) {
    [this.k[a], this.k[b]] = [this.k[b], this.k[a]];
    [this.v[a], this.v[b]] = [this.v[b], this.v[a]];
  }
}

/**
 * Fills every opaque pixel with a part label by geodesic (Dijkstra) diffusion from the seeded pixels.
 * `seed` is an Int16Array of part indices (-1 = unlabelled). Step cost = Delta E + 1, so a speckle takes the label
 * of the colour-closest big neighbour. Line pixels are diffused too (= their *owner* part) but crossing line art
 * is expensive so owners stay local. Returns the owner labels (Int16Array).
 */
export function diffuseLabels({ lab, opaque, w, h }, reg, seed) {
  const n = w * h;
  const out = Int16Array.from(seed);
  const cost = new Float32Array(n).fill(Infinity);
  const heap = new Heap(n * 4 + 16);
  for (let i = 0; i < n; i++) {
    if (out[i] >= 0) {
      cost[i] = 0;
      heap.push(0, i);
    }
  }
  while (heap.n > 0) {
    const p = heap.pop();
    const c = cost[p];
    const px = p % w,
      py = (p / w) | 0;
    for (const q of [px > 0 ? p - 1 : -1, px < w - 1 ? p + 1 : -1, py > 0 ? p - w : -1, py < h - 1 ? p + w : -1]) {
      if (q < 0 || !opaque[q] || seed[q] >= 0) continue;
      // edge-aware ("lazy brush"): flat colour is cheap to cross, colour edges and line art are expensive
      const e = reg[q] === LINE ? LINE_COST : de(lab, p, q) / EDGE_DE;
      const step = 1 + e * e;
      if (c + step < cost[q]) {
        cost[q] = c + step;
        out[q] = out[p];
        heap.push(cost[q], q);
      }
    }
  }
  return out;
}
