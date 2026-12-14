import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { LUSH_GRASS_COLORS, isLushGrassMaterial, makeLushGrassMaterial } from '@/scene/town/lush-grass';
import { TownController } from '@/scene/town/town-controller';
import {
  SLOT_MODULE_VENUE_ID,
  SLOT_MODULES,
  SLOT_VENUE_LABELS,
  TOWN_CAMERA_PRESETS,
  TOWN_SLOTS,
  fitFocusPreset,
  type TownModuleKey,
} from '@/scene/town/town-spec';

/** Calls the private hitbox generator the way load() does for a module that loaded from GLB. */
function addModule(tc: TownController, key: TownModuleKey, root: THREE.Object3D): void {
  const anyTc = tc as unknown as {
    moduleRoots: Map<TownModuleKey, THREE.Object3D>;
    ensureModuleHitbox(root: THREE.Object3D, key: TownModuleKey): void;
    indexModule(root: THREE.Object3D, key: TownModuleKey): void;
  };
  anyTc.moduleRoots.set(key, root);
  tc.root.add(root);
  anyTc.ensureModuleHitbox(root, key);
  anyTc.indexModule(root, key);
}

function fakeBuilding(origin: [number, number, number], w: number, h: number, d: number): THREE.Group {
  const g = new THREE.Group();
  g.position.set(...origin);
  const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial());
  body.name = 'WALL_body';
  body.position.y = h / 2;
  g.add(body);
  return g;
}

describe('default slot buildings and templates are clickable like the hand-placed venues', () => {
  it('maps every slot building to a unique venue id with a label; the v2.8 work sites keep the backend ids', () => {
    const ids = Object.values(SLOT_MODULE_VENUE_ID);
    expect(new Set(ids).size).toBe(ids.length);
    expect(Object.keys(SLOT_MODULE_VENUE_ID).sort()).toEqual(Object.keys(SLOT_MODULES).sort());
    expect(SLOT_MODULE_VENUE_ID.venue_parcel).toBe('parcel_station');
    expect(SLOT_MODULE_VENUE_ID.venue_flea).toBe('flea_market');
    expect(SLOT_MODULE_VENUE_ID.venue_nightmarket).toBe('night_stall');
    for (const id of ids) {
      expect(SLOT_VENUE_LABELS[id]).toBeTruthy();
      // a slot venue must never shadow a hand-tuned preset (that one would win and point elsewhere)
      expect(TOWN_CAMERA_PRESETS[id]).toBeUndefined();
    }
  });

  it('generates a HIT_VENUE box around a slot building that the L0 raycast hits, hidden with its module', () => {
    const tc = new TownController();
    const origin = TOWN_SLOTS.s1.origin;
    const mod = fakeBuilding(origin, 6.2, 2.4, 5.2);
    addModule(tc, 'venue_parcel', mod);

    const pickable = tc.pickableVenueHitboxes();
    expect(pickable).toHaveLength(1);
    const hit = pickable[0];
    expect(hit.userData.venueId).toBe('parcel_station');
    expect(hit.name).toBe('HIT_VENUE_parcel_station');

    tc.root.updateMatrixWorld(true);
    const ray = new THREE.Raycaster(new THREE.Vector3(origin[0] + 20, origin[1] + 20, origin[2] + 20), new THREE.Vector3());
    ray.ray.direction.set(origin[0], origin[1] + 1, origin[2]).sub(ray.ray.origin).normalize();
    expect(ray.intersectObjects(tc.pickableVenueHitboxes(), false)[0]?.object.userData.venueId).toBe('parcel_station');

    // template took the slot: the module root is hidden, so its box must not swallow clicks
    mod.visible = false;
    expect(tc.pickableVenueHitboxes()).toHaveLength(0);
  });

  it('keeps a module that ships its own HIT_VENUE box and skips an empty fallback group', () => {
    const tc = new TownController();
    const own = fakeBuilding([0, 0, 0], 4, 2, 4);
    const ownHit = new THREE.Mesh(new THREE.BoxGeometry(4, 2, 4), new THREE.MeshBasicMaterial({ visible: false }));
    ownHit.name = 'HIT_VENUE_flea_market';
    ownHit.userData.venueId = 'flea_market';
    own.add(ownHit);
    addModule(tc, 'venue_flea', own);
    addModule(tc, 'venue_workshop', new THREE.Group());
    expect(tc.venueHitboxes.map((h) => h.name)).toEqual(['HIT_VENUE_flea_market']);
  });

  it('binds a template box to the approved venue that uses it, and unbinds it when the venue goes away', () => {
    const tc = new TownController();
    addModule(tc, 'tpl_cozy_shop', fakeBuilding(TOWN_SLOTS.n1.origin, 7, 2.8, 6.5));
    expect(tc.pickableVenueHitboxes()).toHaveLength(0); // no venue id yet

    tc.syncTemplateSlots([{ venue_id: 'v_board_games', scene_template: 'cozy_shop', status: 'active' }]);
    expect(tc.pickableVenueHitboxes().map((h) => h.userData.venueId)).toEqual(['v_board_games']);

    tc.syncTemplateSlots([{ venue_id: 'v_board_games', scene_template: 'cozy_shop', status: 'pending' }]);
    expect(tc.pickableVenueHitboxes()).toHaveLength(0);
  });

  it('fits an L1 focus preset to the building: centred on it, SE of it, farther for bigger buildings', () => {
    const tc = new TownController();
    addModule(tc, 'venue_pocket', fakeBuilding(TOWN_SLOTS.s3.origin, 4.8, 2.0, 3.4));
    addModule(tc, 'venue_arcade', fakeBuilding(TOWN_SLOTS.n1.origin, 7.0, 2.9, 7.0));
    tc.root.updateMatrixWorld(true);

    const small = tc.getFocusPreset('pocket_park')!;
    const big = tc.getFocusPreset('arcade')!;
    expect(small.target[0]).toBeCloseTo(TOWN_SLOTS.s3.origin[0], 1);
    expect(small.target[2]).toBeCloseTo(TOWN_SLOTS.s3.origin[2], 1);
    for (const p of [small, big]) {
      expect(p.offset.every((v) => v > 0)).toBe(true);
      const d = Math.hypot(...p.offset);
      expect(d).toBeGreaterThanOrEqual(8.99);
      expect(d).toBeLessThanOrEqual(16.01);
    }
    expect(Math.hypot(...big.offset)).toBeGreaterThan(Math.hypot(...small.offset));
    expect(tc.getFocusPreset('nowhere')).toBeNull();
  });

  it('fitFocusPreset lands near the hand-tuned cafe preset for a cafe-sized box', () => {
    const p = fitFocusPreset([-14.8, 0, -1.7], [-8.0, 2.9, 4.1]);
    expect(Math.hypot(...p.offset)).toBeCloseTo(Math.hypot(...TOWN_CAMERA_PRESETS.cafe_corner.offset), 0);
  });
});

describe('lush grass material', () => {
  it('recolours only the grass materials, keeps their names and shares one copy per source', () => {
    const grass = new THREE.MeshStandardMaterial({ color: 0x83af74 });
    grass.name = 'LP_grass';
    const stone = new THREE.MeshStandardMaterial({ color: 0x999999 });
    stone.name = 'LP_stone';
    expect(isLushGrassMaterial(grass)).toBe(true);
    expect(isLushGrassMaterial(stone)).toBe(false);
    expect(makeLushGrassMaterial(stone)).toBe(stone);

    const lush = makeLushGrassMaterial(grass) as THREE.MeshStandardMaterial;
    expect(lush).not.toBe(grass);
    expect(lush.name).toBe('LP_grass');
    expect(lush.color.getHex()).toBe(LUSH_GRASS_COLORS.LP_grass);
    expect(grass.color.getHex()).toBe(0x83af74); // the source is untouched

    // bluer-green and less bright than the dry original
    const hslNew = lush.color.getHSL({ h: 0, s: 0, l: 0 });
    const hslOld = grass.color.getHSL({ h: 0, s: 0, l: 0 });
    expect(hslNew.h).toBeGreaterThan(hslOld.h);
    expect(hslNew.s).toBeGreaterThan(hslOld.s);
    expect(hslNew.l).toBeLessThan(hslOld.l);

    const tc = new TownController();
    const terrain = new THREE.Group();
    const a = new THREE.Mesh(new THREE.BoxGeometry(), grass);
    const b = new THREE.Mesh(new THREE.BoxGeometry(), grass);
    const road = new THREE.Mesh(new THREE.BoxGeometry(), stone);
    terrain.add(a, b, road);
    (tc as unknown as { normalizeModule(n: THREE.Object3D, k: TownModuleKey, g: boolean): void }).normalizeModule(terrain, 'town_base', true);
    expect(a.material).toBe(b.material);
    expect((a.material as THREE.Material).userData.lushGrass).toBe(true);
    expect(road.material).toBe(stone);
  });
});
