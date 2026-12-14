/**
 * In-place outfit looks: recolours the *original* sprite pixels part by part (no extra art).
 *
 * Every sheet has a parts sheet (scripts/segment-outfit-parts.mjs): R = part index + 1, G = owner part + 1
 * (line-art pixels are part `line`, their owner is the part they outline). A look is a recipe per part:
 *   - color:   new base colour; the original shading is kept (L' = L_target + (L - L_ref) * contrast);
 *   - pattern: stripes / dots / plaid / check / stars inside the part, laid out in head-width units from the
 *              body anchor, shaded by the original lightness;
 *   - finish:  satin (more highlight contrast) / metal (gold-like ramp) / sparkle (sparse glints);
 *   - as:      "remove" the part by painting it as another part (e.g. apron -> dress); `flatten` evens out
 *              its internal detail and fades its inner line art.
 * Parts without a recipe (line, skin, eye, prop, fx, ...) are left byte-identical.
 * Pure functions, unit-tested in recolor.spec.ts; also used by scripts/preview-outfit-looks.mjs.
 */

export type PatternType = 'stripes' | 'dots' | 'plaid' | 'check' | 'stars';

export interface PatternSpec {
  type: PatternType;
  color: string;
  /** period in head widths (default 0.16) */
  scale?: number;
  /** degrees, stripes / plaid only */
  angle?: number;
  /** ink coverage 0..1 (stripe width / dot radius share, default 0.35) */
  width?: number;
}

export interface PartRecipe {
  color?: string;
  /** shading contrast multiplier (default 1) */
  contrast?: number;
  pattern?: PatternSpec;
  finish?: 'satin' | 'metal' | 'sparkle';
  /** paint this part as another part ("remove" it) */
  as?: string;
  /** 0..1, with `as`: how much the removed part's own detail is evened out */
  flatten?: number;
}

/** CIE Lab median of a part's fill pixels (manifest.partStats) */
export interface PartStat {
  L: number;
  a: number;
  b: number;
}

export interface FrameGeo {
  /** pattern origin (body anchor) and unit (head width) in buffer pixels */
  ox: number;
  oy: number;
  unit: number;
  /** per-frame seed for sparkles */
  seed: number;
}

interface PartOp {
  /** reference lightness of the source part (its own shading is measured against this) */
  refL: number;
  /** target base colour (Lab) */
  L: number;
  a: number;
  b: number;
  contrast: number;
  flatten: number;
  pattern: { type: PatternType; L: number; a: number; b: number; scale: number; cos: number; sin: number; width: number } | null;
  finish: PartRecipe['finish'] | null;
}

export interface CompiledLook {
  /** indexed by part index; null = untouched */
  ops: Array<PartOp | null>;
  /**
   * owner part -> how its line art follows: removed parts fade their inner lines into the replacement colour;
   * parts whose lightness changes a lot (dark dress -> white) shift their lines part of the way, so dark detail
   * strokes inside the part do not stay pitch black on the new colour.
   */
  fadeLines: Map<number, { L: number; a: number; b: number; amount: number; shift: number }>;
  lineIdx: number;
}

// ---------- colour maths (sRGB <-> CIE Lab, D65) ----------

const LIN = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const v = i / 255;
  LIN[i] = v > 0.04045 ? ((v + 0.055) / 1.055) ** 2.4 : v / 12.92;
}
const fLab = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
const fInv = (t: number) => (t > 0.206893 ? t * t * t : (t - 16 / 116) / 7.787);
/** linear -> sRGB byte, tabulated (the per-pixel pow was the hot spot of applyLook) */
const GAMMA_N = 8192;
const GAMMA = new Uint8Array(GAMMA_N + 1);
for (let i = 0; i <= GAMMA_N; i++) {
  const v = i / GAMMA_N;
  const c = v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
  GAMMA[i] = Math.round(Math.min(1, Math.max(0, c)) * 255);
}
const gamma = (v: number) => (v <= 0 ? 0 : v >= 1 ? 255 : GAMMA[(v * GAMMA_N + 0.5) | 0]);

export function rgbToLab(r: number, g: number, b: number): [number, number, number] {
  const R = LIN[r],
    G = LIN[g],
    B = LIN[b];
  const fx = fLab((R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047);
  const fy = fLab(R * 0.2126 + G * 0.7152 + B * 0.0722);
  const fz = fLab((R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export function labToRgb(L: number, a: number, b: number): [number, number, number] {
  const fy = (L + 16) / 116;
  const x = 0.95047 * fInv(fy + a / 500);
  const y = fInv(fy);
  const z = 1.08883 * fInv(fy - b / 200);
  return [
    gamma(x * 3.2406 + y * -1.5372 + z * -0.4986),
    gamma(x * -0.9689 + y * 1.8758 + z * 0.0415),
    gamma(x * 0.0557 + y * -0.204 + z * 1.057),
  ];
}

export function hexToLab(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.replace(/./g, '$&$&') : h, 16);
  return rgbToLab((n >> 16) & 255, (n >> 8) & 255, n & 255);
}

// ---------- compile ----------

/** a part whose base lightness moves more than this also moves its line art by LINE_SHIFT of the change */
const LINE_SHIFT_MIN_DL = 25;
const LINE_SHIFT = 0.45;

export function compileLook(
  parts: Record<string, PartRecipe>,
  partNames: string[],
  partStats: Record<string, PartStat>,
): CompiledLook {
  const ops: Array<PartOp | null> = partNames.map(() => null);
  const fadeLines = new Map<number, { L: number; a: number; b: number; amount: number; shift: number }>();
  const baseOp = (name: string, recipe: PartRecipe | undefined, refL: number): PartOp | null => {
    const stat = partStats[name];
    if (!stat) return null;
    const [L, a, b] = recipe?.color ? hexToLab(recipe.color) : [stat.L, stat.a, stat.b];
    const p = recipe?.pattern;
    let pattern: PartOp['pattern'] = null;
    if (p) {
      const [pl, pa, pb] = hexToLab(p.color);
      const ang = ((p.angle ?? 45) * Math.PI) / 180;
      pattern = { type: p.type, L: pl, a: pa, b: pb, scale: p.scale ?? 0.16, cos: Math.cos(ang), sin: Math.sin(ang), width: p.width ?? 0.35 };
    }
    return { refL, L, a, b, contrast: recipe?.contrast ?? 1, flatten: 0, pattern, finish: recipe?.finish ?? null };
  };
  partNames.forEach((name, idx) => {
    const recipe = parts[name];
    const stat = partStats[name];
    if (!recipe || !stat) return;
    if (recipe.as) {
      const target = recipe.as;
      const op = baseOp(target, parts[target] && !parts[target].as ? parts[target] : undefined, stat.L);
      if (!op) return;
      op.flatten = Math.min(1, Math.max(0, recipe.flatten ?? 0.6));
      ops[idx] = op;
      fadeLines.set(idx, { L: op.L, a: op.a, b: op.b, amount: op.flatten * 0.75, shift: 0 });
      return;
    }
    const op = baseOp(name, recipe, stat.L);
    ops[idx] = op;
    if (op && Math.abs(op.L - op.refL) > LINE_SHIFT_MIN_DL) {
      fadeLines.set(idx, { L: op.L, a: op.a, b: op.b, amount: 0, shift: (op.L - op.refL) * LINE_SHIFT });
    }
  });
  return { ops, fadeLines, lineIdx: partNames.indexOf('line') };
}

export function isEmptyLook(c: CompiledLook): boolean {
  return c.ops.every((o) => !o);
}

// ---------- patterns ----------

const fract = (v: number) => v - Math.floor(v);
const smooth = (e0: number, e1: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};
function hash2(x: number, y: number, s: number): number {
  let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** pattern ink coverage 0..1 at (u, v) in head-width units */
export function patternInk(p: NonNullable<PartOp['pattern']>, u: number, v: number): number {
  const s = p.scale;
  const aa = 0.12; // soft edge (in cell units)
  switch (p.type) {
    case 'stripes': {
      const t = fract((u * p.cos + v * p.sin) / s);
      return 1 - smooth(p.width - aa, p.width + aa, Math.min(t, 1 - t) * 2);
    }
    case 'plaid': {
      const t1 = fract((u * p.cos + v * p.sin) / s);
      const t2 = fract((-u * p.sin + v * p.cos) / s);
      const a = 1 - smooth(p.width - aa, p.width + aa, Math.min(t1, 1 - t1) * 2);
      const b = 1 - smooth(p.width - aa, p.width + aa, Math.min(t2, 1 - t2) * 2);
      return Math.min(1, 0.55 * a + 0.55 * b);
    }
    case 'check': {
      const cx = Math.floor(u / s),
        cy = Math.floor(v / s);
      return (cx + cy) & 1 ? 0.9 : 0;
    }
    case 'dots': {
      const row = Math.floor(v / s);
      const uu = u / s + (row & 1 ? 0.5 : 0);
      const dx = fract(uu) - 0.5,
        dy = fract(v / s) - 0.5;
      const r = p.width * 0.5;
      return 1 - smooth(r - 0.08, r + 0.08, Math.hypot(dx, dy));
    }
    case 'stars': {
      const cx = Math.floor(u / s),
        cy = Math.floor(v / s);
      if (hash2(cx, cy, 7) > 0.45) return 0;
      const ox = 0.25 + 0.5 * hash2(cx, cy, 11),
        oy = 0.25 + 0.5 * hash2(cx, cy, 13);
      const dx = Math.abs(u / s - cx - ox),
        dy = Math.abs(v / s - cy - oy);
      // four-point star: thin cross with a bright core
      const arm = Math.min(dx, dy) < 0.05 && Math.max(dx, dy) < 0.22 ? 1 : 0;
      return Math.max(arm, 1 - smooth(0.04, 0.1, Math.hypot(dx, dy)));
    }
  }
}

// ---------- apply ----------

/**
 * Recolours `rgba` in place. `parts` is the matching parts-sheet RGBA (same size): R = part+1, G = owner+1.
 */
export function applyLook(rgba: Uint8ClampedArray | Uint8Array, parts: Uint8ClampedArray | Uint8Array, w: number, h: number, look: CompiledLook, geo: FrameGeo): void {
  const { ops, fadeLines, lineIdx } = look;
  const unit = Math.max(1, geo.unit);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      if (rgba[o + 3] === 0) continue;
      const pi = parts[o] - 1;
      if (pi < 0) continue;
      if (pi === lineIdx) {
        const fade = fadeLines.get(parts[o + 1] - 1);
        if (!fade) continue;
        const [L, a, b] = rgbToLab(rgba[o], rgba[o + 1], rgba[o + 2]);
        const k = fade.amount;
        const ks = fade.shift ? 0.5 : 0;
        const [r, g, bb] = labToRgb(
          Math.min(100, Math.max(0, L + (fade.L - L) * k + fade.shift)),
          a + (fade.a - a) * (k + ks),
          b + (fade.b - b) * (k + ks),
        );
        rgba[o] = r;
        rgba[o + 1] = g;
        rgba[o + 2] = bb;
        continue;
      }
      const op = ops[pi];
      if (!op) continue;
      const [L0] = rgbToLab(rgba[o], rgba[o + 1], rgba[o + 2]);
      let dL = (L0 - op.refL) * op.contrast * (1 - op.flatten);
      let tL = op.L,
        ta = op.a,
        tb = op.b;
      if (op.pattern) {
        const u = (x - geo.ox) / unit,
          v = (y - geo.oy) / unit;
        const ink = patternInk(op.pattern, u, v);
        if (ink > 0) {
          tL += (op.pattern.L - tL) * ink;
          ta += (op.pattern.a - ta) * ink;
          tb += (op.pattern.b - tb) * ink;
        }
      }
      if (op.finish === 'satin') dL *= 1.45;
      let L = tL + dL;
      if (op.finish === 'metal') {
        // gold-like ramp: crush mids, lift highlights
        const t = Math.min(1, Math.max(0, (L0 - op.refL) / 40 + 0.5));
        L = tL + (t * t * (3 - 2 * t) - 0.5) * 70;
      }
      if (op.finish === 'sparkle' && L0 > op.refL && hash2(x + Math.round(geo.ox), y, geo.seed) > 0.985) L = Math.min(100, L + 30);
      // keep chroma believable in deep shadow / strong highlight
      const chroma = 1 - Math.min(0.6, Math.abs(L - tL) / 90);
      const [r, g, b] = labToRgb(Math.min(100, Math.max(0, L)), ta * chroma, tb * chroma);
      rgba[o] = r;
      rgba[o + 1] = g;
      rgba[o + 2] = b;
    }
  }
}
