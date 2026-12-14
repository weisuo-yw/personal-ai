import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { live2dTargetFps, LIVE2D_MAX_FPS, DEFAULT_LIVE2D_POLICY } from '@/live2d/manager';
import { capToFps, computeTargetFps, computeTargetPixelRatio, paceFrame, preferSinglePassTransparency, type BudgetInputs } from '@/scene/render-budget';
import { LAYER_BATCH, LAYER_BATCHED_SOURCE, RENDER_ALL_MASK, StaticBatcher, materialKey } from '@/scene/static-batcher';
import { createPinia, setActivePinia } from 'pinia';
import { DEFAULT_DESK_FPS_CAP, normalizeFpsCap, normalizePixelRatioCap, useWorldStore } from '@/stores/world';

const base: BudgetInputs = { profile: 'standard', pureMode: false, hidden: false, fpsCap: 30, wallpaper: false, isActive: true };

/** Frames rendered in one second of vsync ticks at `hz` with a `fps` target. */
function renderedPerSecond(hz: number, fps: number): number {
  let last = 0;
  let frames = 0;
  for (let i = 1; i <= hz; i++) {
    const now = (i * 1000) / hz;
    const next = paceFrame(now, last, fps);
    if (next !== null) {
      last = next;
      frames++;
    }
  }
  return frames;
}

describe('high-refresh frame budget', () => {
  it('cap 0 means "follow the display"', () => {
    expect(capToFps(0)).toBe(Number.POSITIVE_INFINITY);
    expect(computeTargetFps({ ...base, fpsCap: 0 })).toBe(Number.POSITIVE_INFINITY);
    expect(computeTargetFps({ ...base, fpsCap: 0, isActive: false })).toBe(Number.POSITIVE_INFINITY);
  });

  it('120 / 144 tiers hold their cap when idle; pure-mode idle still drops to 30', () => {
    expect(computeTargetFps({ ...base, fpsCap: 144 })).toBe(144);
    expect(computeTargetFps({ ...base, fpsCap: 144, isActive: false })).toBe(144);
    expect(computeTargetFps({ ...base, fpsCap: 120, isActive: false })).toBe(120);
    expect(computeTargetFps({ ...base, fpsCap: 144, isActive: false, pureMode: true })).toBe(30);
  });

  it('30 / 60 caps, eco, gaming and wallpaper keep their old behaviour', () => {
    expect(computeTargetFps({ ...base, fpsCap: 60 })).toBe(60);
    expect(computeTargetFps({ ...base, fpsCap: 60, isActive: false })).toBe(30);
    expect(computeTargetFps({ ...base, fpsCap: 30 })).toBe(30);
    expect(computeTargetFps({ ...base, fpsCap: 144, profile: 'eco' })).toBe(15);
    expect(computeTargetFps({ ...base, fpsCap: 144, profile: 'gaming' })).toBe(45);
    expect(computeTargetFps({ ...base, fpsCap: 24, wallpaper: true })).toBe(24);
    expect(computeTargetFps({ ...base, fpsCap: 144, hidden: true })).toBe(0);
  });

  it('paceFrame averages the cap instead of snapping to a vsync divisor', () => {
    expect(renderedPerSecond(144, 120)).toBeGreaterThanOrEqual(118);
    expect(renderedPerSecond(144, 120)).toBeLessThanOrEqual(121);
    expect(renderedPerSecond(144, 144)).toBeGreaterThanOrEqual(142);
    expect(renderedPerSecond(60, 30)).toBe(30);
    expect(renderedPerSecond(165, Number.POSITIVE_INFINITY)).toBe(165);
  });

  it('paceFrame re-anchors after a stall instead of bursting', () => {
    const next = paceFrame(5000, 1000, 120);
    expect(next).toBe(5000);
    expect(paceFrame(5004, 5000, 120)).toBeNull();
  });

  it('pixel ratio is the user cap, constant at high-refresh tiers', () => {
    const p = { profile: 'standard' as const, wallpaper: false, renderScale: 1 };
    expect(computeTargetPixelRatio(2, { ...p, isActive: true, pixelRatioCap: 1.5, fpsCap: 144 })).toBe(1.5);
    expect(computeTargetPixelRatio(2, { ...p, isActive: false, pixelRatioCap: 1.5, fpsCap: 144 })).toBe(1.5);
    expect(computeTargetPixelRatio(2, { ...p, isActive: false, pixelRatioCap: 2, fpsCap: 60 })).toBe(1.25);
    expect(computeTargetPixelRatio(2, { ...p, isActive: true, pixelRatioCap: 2, fpsCap: 60 })).toBe(2);
    expect(computeTargetPixelRatio(1, { ...p, isActive: true, pixelRatioCap: 2, fpsCap: 0 })).toBe(1);
  });

  it('saved / URL caps normalize to the offered tiers', () => {
    expect(normalizeFpsCap(144)).toBe(144);
    expect(normalizeFpsCap('120')).toBe(120);
    expect(normalizeFpsCap('0')).toBe(0);
    expect(normalizeFpsCap(75)).toBe(30);
    expect(normalizeFpsCap(undefined, 60)).toBe(60);
    expect(normalizePixelRatioCap('1.25')).toBe(1.25);
    expect(normalizePixelRatioCap(3)).toBe(1.5);
  });

  it('a fresh install follows the display refresh; a saved cap is kept', () => {
    expect(DEFAULT_DESK_FPS_CAP).toBe(0);
    const ls = (globalThis as { localStorage?: Storage }).localStorage;
    if (ls) ls.clear();
    setActivePinia(createPinia());
    expect(useWorldStore().fpsCap).toBe(0);
    expect(normalizeFpsCap(undefined, DEFAULT_DESK_FPS_CAP)).toBe(0);
    expect(normalizeFpsCap(30, DEFAULT_DESK_FPS_CAP)).toBe(30);
  });

  it('Live2D chibis stay at 60 even when the scene runs at 144', () => {
    expect(live2dTargetFps({ ...DEFAULT_LIVE2D_POLICY, fpsCap: 144 })).toBe(LIVE2D_MAX_FPS);
    expect(live2dTargetFps({ ...DEFAULT_LIVE2D_POLICY, fpsCap: 0 })).toBe(LIVE2D_MAX_FPS);
  });

  it('transparent double-sided materials are drawn in one pass', () => {
    const scene = new THREE.Scene();
    const glass = new THREE.MeshStandardMaterial({ transparent: true, side: THREE.DoubleSide });
    const solid = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide });
    scene.add(new THREE.Mesh(new THREE.BoxGeometry(), glass), new THREE.Mesh(new THREE.BoxGeometry(), solid));
    preferSinglePassTransparency(scene);
    expect(glass.forceSinglePass).toBe(true);
  });
});

function box(name: string, mat: THREE.Material, x: number): THREE.Mesh {
  const geo = new THREE.BoxGeometry(1, 1, 1);
  geo.clearGroups(); // glTF primitives carry no groups; a 6-group box would be skipped as multi-material
  const m = new THREE.Mesh(geo, mat);
  m.name = name;
  m.position.set(x, 0, 0);
  return m;
}

describe('static batcher', () => {
  function town() {
    const scene = new THREE.Scene();
    const root = new THREE.Group();
    scene.add(root);
    const stone = new THREE.MeshStandardMaterial({ color: 0xc9c1b4, name: 'LP_stone' });
    const stone2 = new THREE.MeshStandardMaterial({ color: 0xc9c1b4, name: 'LP_stone_copy' });
    const grass = new THREE.MeshStandardMaterial({ color: 0x52a35e, name: 'LP_grass' });
    const tint = new THREE.MeshStandardMaterial({ color: 0xe8e6e1, name: 'MAT_TINT_primary' });
    const glass = new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.4, name: 'LP_glass' });
    const meshes = {
      wallA: box('WALL_a', stone, 0),
      wallB: box('WALL_b', stone2, 2),
      lawn: box('TERRAIN_lawn', grass, 4),
      floor: box('FLOOR_tpl_outdoor_park', tint, 6),
      floor2: box('DECO_tpl_bench', tint, 8),
      hit: box('HIT_VENUE_cafe', stone, 10),
      glass: box('WINDOW_a', glass, 12),
    };
    root.add(...Object.values(meshes));
    const batcher = new StaticBatcher(scene);
    batcher.add(root, { dedupeMaterials: true });
    scene.add(batcher.group);
    return { scene, root, batcher, meshes, tint };
  }

  it('batches opaque static meshes and leaves hitboxes / transparent meshes alone', () => {
    const { batcher, meshes } = town();
    expect(batcher.stats.batches).toBeGreaterThan(0);
    for (const m of [meshes.wallA, meshes.wallB, meshes.lawn]) expect(m.layers.isEnabled(LAYER_BATCHED_SOURCE)).toBe(true);
    expect(meshes.hit.layers.isEnabled(LAYER_BATCHED_SOURCE)).toBe(false);
    expect(meshes.glass.layers.isEnabled(LAYER_BATCHED_SOURCE)).toBe(false);
    for (const b of batcher.group.children) expect(b.layers.isEnabled(LAYER_BATCH)).toBe(true);
    expect(RENDER_ALL_MASK & (1 << LAYER_BATCHED_SOURCE)).toBe(0);
  });

  it('identical materials are deduplicated, tint targets never', () => {
    const a = new THREE.MeshStandardMaterial({ color: 0x123456 });
    const b = new THREE.MeshStandardMaterial({ color: 0x123456 });
    expect(materialKey(a)).toBe(materialKey(b));
    expect(materialKey(new THREE.MeshStandardMaterial({ name: 'MAT_TINT_accent' }))).toBeNull();
  });

  it('tint targets keep their own material (template recolouring finds them by name)', () => {
    const { meshes, tint } = town();
    expect(meshes.floor.material).toBe(tint);
    expect(meshes.floor2.material).toBe(tint);
    expect((meshes.floor.material as THREE.Material).name).toBe('MAT_TINT_primary');
  });

  it('sync mirrors visibility, transforms and material swaps of batched sources', () => {
    const { batcher, meshes, root } = town();
    type E = { mesh: THREE.Mesh; batch: THREE.BatchedMesh; instanceId: number; inBatch: boolean };
    const entry = (m: THREE.Mesh) => (batcher as unknown as { entries: E[] }).entries.find((e) => e.mesh === m)!;
    root.updateMatrixWorld(true);
    batcher.sync();
    const lawn = entry(meshes.lawn);
    expect(lawn.batch.getVisibleAt(lawn.instanceId)).toBe(true);

    meshes.lawn.visible = false;
    batcher.sync();
    expect(lawn.batch.getVisibleAt(lawn.instanceId)).toBe(false);
    meshes.lawn.visible = true;
    root.visible = false;
    batcher.sync();
    expect(lawn.batch.getVisibleAt(lawn.instanceId)).toBe(false);
    root.visible = true;

    meshes.wallA.position.x = 1.5;
    root.updateMatrixWorld(true);
    batcher.sync();
    const wall = entry(meshes.wallA);
    const m = new THREE.Matrix4();
    wall.batch.getMatrixAt(wall.instanceId, m);
    expect(m.elements[12]).toBeCloseTo(1.5);

    // a swapped material (hover tint, cutaway fade) takes the mesh out of the batch until it is restored
    const own = meshes.wallB.material;
    meshes.wallB.material = new THREE.MeshStandardMaterial({ color: 0xff0000 });
    batcher.sync();
    expect(entry(meshes.wallB).inBatch).toBe(false);
    expect(meshes.wallB.layers.isEnabled(0)).toBe(true);
    meshes.wallB.material = own;
    batcher.sync();
    expect(entry(meshes.wallB).inBatch).toBe(true);

    batcher.dispose();
    expect(meshes.wallA.layers.isEnabled(LAYER_BATCHED_SOURCE)).toBe(false);
    expect(meshes.wallA.layers.isEnabled(0)).toBe(true);
  });
});
