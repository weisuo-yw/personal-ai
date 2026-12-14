import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { applyDecorTint, DECOR_ITEMS } from '@/scene/decor/catalog';
import { planDecorPlacements } from '@/scene/decor/controller';
import { buildSlotAnchors } from '@/scene/decor/slots';
import { createPinia, setActivePinia } from 'pinia';
import { useWorldStore } from '@/stores/world';

describe('P1: Dynamic craft templates, tinting, whitelist & landlord honor-plaque protection', () => {
  it('ships all 6 handmade craft templates with primary/accent tint channels', () => {
    const expected = ['ceramic_mug', 'clay_vase', 'knit_cushion', 'wood_frame', 'plush_doll', 'scented_candle'];
    for (const key of expected) {
      const spec = DECOR_ITEMS[key];
      expect(spec, `missing craft template ${key}`).toBeDefined();
      expect(spec.tintChannels).toContain('primary');
      const model = spec.build();
      expect(applyDecorTint(model.root, '#D98A4E')).toBe(true);
      let tintedCount = 0;
      model.root.traverse((o) => {
        if (o instanceof THREE.Mesh && o.userData.tintChannel === 'primary') {
          const mat = o.material as THREE.MeshStandardMaterial;
          expect(mat.color.getHexString()).toBe('d98a4e');
          expect(mat.userData.shared).toBeUndefined();
          tintedCount += 1;
        }
      });
      expect(tintedCount).toBeGreaterThan(0);
    }
  });

  it('plans custom handmade decoration using template_key and preserves custom_color & honor flag', () => {
    const anchors = buildSlotAnchors([]);
    const plan = planDecorPlacements(
      [
        {
          decor_id: 'CRAFT_12',
          item_key: 'CRAFT_12',
          template_key: 'ceramic_mug',
          display_name: '焦糖手捏杯',
          custom_color: '#D98A4E',
          is_honor_plaque: false,
          room_id: 'living_room',
          slot_key: 'coffee_table',
          placed: true,
        },
        {
          decor_id: 'HONOR_1',
          item_key: 'honor_plaque',
          is_honor_plaque: true,
          room_id: 'living_room',
          slot_key: 'honor_wall',
          placed: true,
        },
      ],
      anchors,
    );
    const mug = plan.find((p) => p.id === 'CRAFT_12');
    const honor = plan.find((p) => p.id === 'HONOR_1');
    expect(mug?.templateKey).toBe('ceramic_mug');
    expect(mug?.customColor).toBe('#D98A4E');
    expect(mug?.isHonorPlaque).toBe(false);
    expect(honor?.isHonorPlaque).toBe(true);
  });

  it('blocks honor plaque replacement unless force_replace_honor=true', async () => {
    setActivePinia(createPinia());
    const store = useWorldStore();
    store.connectionMode = 'mock';
    store.decorations = [
      {
        decor_id: 'H1',
        item_key: 'honor_plaque',
        is_honor_plaque: true,
        room_id: 'living_room',
        slot_key: 'honor_wall',
        placed: true,
      },
    ];
    const blocked = await store.replaceDecoration({
      decor_id: 'H1',
      room_id: 'living_room',
      slot_key: 'honor_wall',
      action: 'remove',
      force_replace_honor: false,
    });
    expect(blocked.ok).toBe(false);
    expect(store.decorations[0].placed).toBe(true);

    const allowed = await store.replaceDecoration({
      decor_id: 'H1',
      room_id: 'living_room',
      slot_key: 'honor_wall',
      action: 'remove',
      force_replace_honor: true,
    });
    expect(allowed.ok).toBe(true);
    expect(store.decorations[0].placed).toBe(false);
  });
});
