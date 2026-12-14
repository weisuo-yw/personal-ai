import { describe, expect, it } from 'vitest';
import { LOOKS, getLook, looksFor } from '@/scene/avatar/looks';
import { applyLook, compileLook, hexToLab, rgbToLab } from '@/scene/avatar/recolor';

/**
 * Synthetic 16x8 sprite: columns 0-7 "skirt" (a lightness ramp), 8-11 "apron", 12-13 "skin", 14 "line" owned by
 * the apron, 15 transparent. Parts sheet: R = part + 1, G = owner + 1.
 */
const NAMES = ['line', 'skin', 'eye', 'prop', 'fx', 'other', 'skirt', 'apron'];
const IDX = Object.fromEntries(NAMES.map((n, i) => [n, i]));
const W = 16,
  H = 8;
const STATS = {
  skirt: { L: 50, a: 10, b: -30 },
  apron: { L: 88, a: 0, b: 2 },
  skin: { L: 90, a: 6, b: 10 },
};

function sprite(): { px: Uint8ClampedArray; parts: Uint8ClampedArray } {
  const px = new Uint8ClampedArray(W * H * 4);
  const parts = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4;
      if (x === 15) continue;
      let part = 'skirt',
        owner = 'skirt',
        rgb: [number, number, number];
      if (x < 8) rgb = [40 + x * 20, 60 + x * 18, 140 + x * 12];
      else if (x < 12) ((part = owner = 'apron'), (rgb = [230 - (x - 8) * 8, 228 - (x - 8) * 8, 225]));
      else if (x < 14) ((part = owner = 'skin'), (rgb = [250, 220, 200]));
      else ((part = 'line'), (owner = 'apron'), (rgb = [30, 30, 40]));
      px.set([...rgb, 255], o);
      parts.set([IDX[part] + 1, IDX[owner] + 1, 0, 255], o);
    }
  }
  return { px, parts };
}

const GEO = { ox: 8, oy: 8, unit: 8, seed: 1 };
const L = (px: Uint8ClampedArray, x: number, y = 0) => rgbToLab(px[(y * W + x) * 4], px[(y * W + x) * 4 + 1], px[(y * W + x) * 4 + 2]);

describe('recolor: in-place looks', () => {
  it('keeps the shading order inside a recoloured part and lands on the target hue', () => {
    const { px, parts } = sprite();
    applyLook(px, parts, W, H, compileLook({ skirt: { color: '#b23a44' } }, NAMES, STATS), GEO);
    const ls = Array.from({ length: 8 }, (_, x) => L(px, x)[0]);
    for (let x = 1; x < 8; x++) expect(ls[x]).toBeGreaterThan(ls[x - 1]);
    // the pixel at the part's reference lightness becomes (about) the target colour
    const [, ta, tb] = hexToLab('#b23a44');
    const [, a, b] = L(px, 3);
    expect(Math.sign(a)).toBe(Math.sign(ta));
    expect(Math.abs(b - tb)).toBeLessThan(25);
  });

  it('leaves parts without a recipe byte-identical (skin, line art, transparent)', () => {
    const { px, parts } = sprite();
    const before = px.slice();
    applyLook(px, parts, W, H, compileLook({ skirt: { color: '#2f8f7a' } }, NAMES, STATS), GEO);
    for (let y = 0; y < H; y++) {
      for (const x of [8, 9, 10, 11, 12, 13, 14, 15]) {
        const o = (y * W + x) * 4;
        expect([...px.subarray(o, o + 4)]).toEqual([...before.subarray(o, o + 4)]);
      }
    }
  });

  it('patterns stay inside their part', () => {
    const { px, parts } = sprite();
    const before = px.slice();
    const look = compileLook({ skirt: { color: '#f4f2ee', pattern: { type: 'stripes', color: '#2a3a66', scale: 0.3, angle: 90 } } }, NAMES, STATS);
    applyLook(px, parts, W, H, look, GEO);
    let changedOutside = 0;
    for (let i = 0; i < W * H; i++) if (parts[i * 4] - 1 !== IDX.skirt && px[i * 4] !== before[i * 4]) changedOutside++;
    expect(changedOutside).toBe(0);
    // and the pattern actually shows: skirt rows differ from each other
    const rows = new Set(Array.from({ length: H }, (_, y) => Math.round(L(px, 3, y)[0])));
    expect(rows.size).toBeGreaterThan(1);
  });

  it('a removed part is painted in the colour of the part it becomes, and its inner lines fade', () => {
    const { px, parts } = sprite();
    const before = px.slice();
    applyLook(px, parts, W, H, compileLook({ apron: { as: 'skirt', flatten: 0.9 } }, NAMES, STATS), GEO);
    for (const x of [8, 9, 10, 11]) {
      const [l, a, b] = L(px, x);
      expect(Math.abs(l - STATS.skirt.L)).toBeLessThan(10);
      expect(b).toBeLessThan(-12); // blue like the skirt, not the cream apron
      expect(a).toBeGreaterThan(-5);
    }
    // the apron-owned line moved towards the skirt colour
    expect(L(px, 14)[0]).toBeGreaterThan(rgbToLab(before[14 * 4], before[14 * 4 + 1], before[14 * 4 + 2])[0]);
  });

  it('every shipped look only names parts of its character and well-formed colours', () => {
    const PARTS: Record<string, string[]> = {
      claude: ['hair', 'hair_flower', 'hair_ribbon', 'blouse', 'skirt', 'skirt_panel', 'skirt_dark', 'trim_gold', 'shoes'],
      gemini: ['hair', 'ear_inner', 'star_clip', 'top_white', 'top_navy', 'frill', 'socks', 'shoes', 'tail'],
      deepseek: ['hair', 'headdress', 'hair_bow', 'fin_ear', 'dress', 'apron', 'apron_print', 'collar', 'lace_hem', 'shoes'],
    };
    const ids = new Set<string>();
    for (const look of LOOKS) {
      expect(ids.has(look.id), `duplicate look id ${look.id}`).toBe(false);
      ids.add(look.id);
      expect(look.id).toMatch(/^[a-z0-9_]+$/);
      for (const [part, r] of Object.entries(look.parts)) {
        expect(PARTS[look.character], `${look.id}.${part}`).toContain(part);
        if (r.as) expect(PARTS[look.character]).toContain(r.as);
        for (const c of [r.color, r.pattern?.color]) if (c) expect(c).toMatch(/^#[0-9a-f]{6}$/i);
      }
    }
    expect(looksFor('claude-b').map((l) => l.id)).toEqual(looksFor('claude-a').map((l) => l.id));
    expect(getLook('gemini-c', 'winter_red')).toBeNull();
    expect(getLook('deepseek-d', 'casual')?.name).toBe('便装');
  });
});
