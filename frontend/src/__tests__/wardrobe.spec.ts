import { describe, expect, it } from 'vitest';
import { normalizeResident } from '@/api/normalize';
import type { ShopState } from '@/api/types';
import { ACCESSORIES, getAccessory } from '@/scene/avatar/accessories';
import { accessoryPads } from '@/scene/avatar/canvas-billboard';
import type { SheetActionSpec } from '@/scene/avatar/types';
import {
  CORE_ACTIONS,
  CLIP_FALLBACK,
  appearanceKey,
  normalizeAppearance,
  ownedWardrobeIds,
  resolveAppearance,
  resolveClipFor,
  visibleAccessorySlots,
} from '@/scene/avatar/wardrobe';

const OUTFITS = ['test-tint', 'winter'];
const ACCS = ACCESSORIES.map((a) => a.id);

describe('wardrobe: appearance precedence', () => {
  it('backend appearance beats the local wardrobe, local beats default', () => {
    const local = { outfit_id: 'winter', accessories: { head_top: 'cat_ears' as const } };
    const server = { outfit_id: 'test-tint', accessories: { hair_side: 'ribbon_bow' } };
    const s = resolveAppearance(server, local, OUTFITS, ACCS);
    expect(s.source).toBe('server');
    expect(s.outfit_id).toBe('test-tint');
    expect(s.accessories).toEqual({ hair_side: 'ribbon_bow' });

    const l = resolveAppearance(null, local, OUTFITS, ACCS);
    expect(l.source).toBe('local');
    expect(l.outfit_id).toBe('winter');
    expect(l.accessories).toEqual({ head_top: 'cat_ears' });

    const d = resolveAppearance(undefined, null, OUTFITS, ACCS);
    expect(d).toMatchObject({ source: 'default', outfit_id: null, accessories: {} });
  });

  it('an explicit default from the backend still wins over the local choice', () => {
    const r = resolveAppearance({ outfit_id: null, accessories: {} }, { outfit_id: 'winter' }, OUTFITS, ACCS);
    expect(r.source).toBe('server');
    expect(r.outfit_id).toBeNull();
  });

  it('unknown outfit / accessory ids fall back to the default outfit / an empty slot', () => {
    const r = resolveAppearance(null, { outfit_id: 'no-such-pack', accessories: { head_top: 'jetpack', back_halo: 'angel_halo' } }, OUTFITS, ACCS);
    expect(r.outfit_id).toBeNull();
    expect(r.accessories).toEqual({ back_halo: 'angel_halo' });
  });

  it('appearanceKey changes only when something visible changes', () => {
    const a = resolveAppearance(null, { outfit_id: 'winter', accessories: { head_top: 'cat_ears' } }, OUTFITS, ACCS);
    const b = resolveAppearance(null, { accessories: { head_top: 'cat_ears' }, outfit_id: 'winter' }, OUTFITS, ACCS);
    expect(appearanceKey(a)).toBe(appearanceKey(b));
    const c = resolveAppearance(null, { outfit_id: 'winter', accessories: { head_top: 'straw_hat' } }, OUTFITS, ACCS);
    expect(appearanceKey(c)).not.toBe(appearanceKey(a));
  });
});

describe('wardrobe: backend payload normalisation', () => {
  it('accepts snake / camel case, JSON strings, slot arrays and OUTFIT_ / ACC_ item keys', () => {
    expect(normalizeAppearance({ outfitId: 'winter', accessories: { head_top: 'cat_ears', bogus: 'x' } })).toEqual({
      outfit_id: 'winter',
      accessories: { head_top: 'cat_ears' },
    });
    expect(normalizeAppearance('{"outfit_id":"OUTFIT_WINTER","accessories":[{"slot":"hair_side","id":"ACC_RIBBON_BOW"}]}')).toEqual({
      outfit_id: 'winter',
      accessories: { hair_side: 'ribbon_bow' },
    });
    expect(normalizeAppearance(null)).toBeNull();
    expect(normalizeAppearance('not json')).toBeNull();
  });

  it('normalizeResident keeps appearance only when the backend sends the key', () => {
    const base = { resident_id: 'claude-a', name: 'A', room_id: 'living_room', activity: 'idle' };
    expect('appearance' in normalizeResident(base)).toBe(false);
    expect(normalizeResident({ ...base, appearance: { outfit_id: 'winter' } }).appearance).toEqual({ outfit_id: 'winter', accessories: {} });
    expect(normalizeResident({ ...base, appearance: null }).appearance).toBeNull();
  });

  it('shop wardrobe shelf limits the local picks to owned items; no shelf = everything', () => {
    expect(ownedWardrobeIds(null)).toBeNull();
    expect(ownedWardrobeIds({ catalog: [{ item_key: 'switch_console', name: 'x' }] } as unknown as ShopState)).toBeNull();
    const owned = ownedWardrobeIds({
      catalog: [
        { item_key: 'OUTFIT_WINTER', shelf: 'wardrobe', owned: true },
        { item_key: 'ACC_CAT_EARS', shelf: 'wardrobe', quantity: 1 },
        { item_key: 'ACC_STRAW_HAT', shelf: 'wardrobe', owned: false },
      ],
    } as unknown as ShopState)!;
    expect([...owned.outfits]).toEqual(['winter']);
    expect([...owned.accessories]).toEqual(['cat_ears']);
  });
});

describe('wardrobe: clips and accessory visibility', () => {
  it('a clip a resident does not ship maps to the closest core clip', () => {
    const pack = Object.fromEntries(CORE_ACTIONS.map((a) => [a, {}]));
    expect(resolveClipFor(pack, 'phone')).toBe('work');
    expect(resolveClipFor(pack, 'happy')).toBe('speak');
    expect(resolveClipFor(pack, 'sleepy')).toBe('sleep');
    expect(resolveClipFor(pack, 'rain')).toBe('idle');
    expect(resolveClipFor(pack, 'walk')).toBe('walk');
    expect(resolveClipFor({}, 'walk')).toBeNull();
    // every fallback target is a core clip
    for (const target of Object.values(CLIP_FALLBACK)) expect(CORE_ACTIONS).toContain(target);
  });

  it('outfit hides + hidden clips suppress accessories', () => {
    const worn = { outfit_id: 'winter', accessories: { head_top: 'santa_hat', hair_side: 'sakura_clip' } };
    expect(visibleAccessorySlots(worn, undefined, 'show')).toEqual(['head_top', 'hair_side']);
    expect(visibleAccessorySlots(worn, ['head_top'], 'show')).toEqual(['hair_side']);
    expect(visibleAccessorySlots(worn, undefined, 'hide')).toEqual([]);
  });

  it('every accessory has a slot, art and sane extents', () => {
    for (const a of ACCESSORIES) {
      expect(['head_top', 'hair_side', 'back_halo']).toContain(a.slot);
      expect(a.draw || a.png).toBeTruthy();
      expect(a.extentUp).toBeGreaterThanOrEqual(0);
      expect(a.extentSide).toBeGreaterThan(0);
      expect(a.extentSide).toBeLessThan(1);
    }
    expect(new Set(ACCESSORIES.map((a) => a.id)).size).toBe(ACCESSORIES.length);
  });
});

describe('accessory canvas headroom', () => {
  const spec = (cropY: number, top: number): SheetActionSpec => ({
    url: 'x',
    cols: 8,
    rows: 1,
    frames: 2,
    fps: 12,
    frameW: 320,
    frameH: 180,
    footBottomRatio: 0.9,
    cropX: 94,
    cropY,
    cropW: 135,
    cropH: 150,
    head: { top: [top, top], cx: [160, 160], w: [88, 88], r: [0, 0] },
  });

  it('pads the window above the crop so a tall hat is never cut off', () => {
    const santa = getAccessory('santa_hat')!;
    const pads = accessoryPads(spec(15, 27), [santa]);
    // hat tip reaches 27 - 0.44*88 = -11.7 -> 15 - (-11.7) = 26.7 above the crop
    expect(pads.top).toBe(27);
    // a wide straw-hat brim also needs room beside the crop (cx 160, reach (0.68+0.12)*88 = 70.4 px)
    const brim = accessoryPads(spec(15, 27), [getAccessory('straw_hat')!]);
    expect(brim.left).toBe(5);
    expect(brim.right).toBe(2);
    // canvas 384x240: crop + pads always fit
    expect(150 + pads.top).toBeLessThanOrEqual(240);
    expect(135 + pads.left + pads.right).toBeLessThanOrEqual(384);
  });

  it('no accessories / no anchors = no padding', () => {
    expect(accessoryPads(spec(15, 27), [])).toEqual({ top: 0, left: 0, right: 0 });
    // lying frames (w = 0) never ask for headroom
    const lying = spec(15, 27);
    lying.head = { top: [0, 0], cx: [10, 10], w: [0, 0], r: [0, 0] };
    expect(accessoryPads(lying, [getAccessory('santa_hat')!])).toEqual({ top: 0, left: 0, right: 0 });
    const { head: _h, ...noHead } = spec(15, 27);
    expect(accessoryPads(noHead as SheetActionSpec, [getAccessory('cat_ears')!])).toEqual({ top: 0, left: 0, right: 0 });
  });
});
