import { describe, expect, it, vi } from 'vitest';
import { AssetCache, imageBytes } from '@/live2d/asset-cache';
import type { CubismCoreApi, CubismCoreModel } from '@/live2d/cubism-core';
import { computeFit, computeViewFit } from '@/live2d/cubism-gl';
import { CubismPhysics, directionToRadian, normalizeParam, parsePhysics3, type PhysicsParams } from '@/live2d/cubism-physics';
import { CubismRuntime, type CubismFetch } from '@/live2d/cubism-runtime';
import { DEFAULT_LIVE2D_POLICY, Live2DManager, initialLive2DPolicy, policyBlocks } from '@/live2d/manager';
import { loadLive2DPrefs } from '@/live2d/prefs';
import { parseLive2DManifest, parseLive2DView, type FetchLike } from '@/live2d/manifest';
import type { Live2DLoadRequest, Live2DModelHandle, Live2DParamFrame, Live2DRuntime } from '@/live2d/types';

// ---- shared fakes -----------------------------------------------------------------------------------------

const IDS = ['ParamAngleX', 'ParamBodyAngleX', 'ParamHairFront', 'ParamHairBack', 'ParamHairSide'];
const MIN = [-30, -10, -1, -1, -1];
const MAX = [30, 10, 1, 1, 1];

function params(): PhysicsParams & { at(id: string): number; set(id: string, v: number): void } {
  const values = new Float32Array(IDS.length);
  const p = {
    ids: IDS,
    values,
    minimumValues: Float32Array.from(MIN),
    maximumValues: Float32Array.from(MAX),
    defaultValues: new Float32Array(IDS.length),
    at: (id: string) => values[IDS.indexOf(id)],
    set: (id: string, v: number) => {
      values[IDS.indexOf(id)] = v;
    },
  };
  return p;
}

const strand = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ Position: { X: 0, Y: i * 3 }, Mobility: i ? 0.95 : 1, Delay: i ? 0.9 : 1, Acceleration: i ? 1.5 : 1, Radius: i ? 3 : 0 }));

/** psd2live-style physics3: head angle X drives a 3-particle hair strand, output = angle of the last segment */
const PHYSICS3 = {
  Version: 3,
  Meta: { PhysicsSettingCount: 2, Fps: 60 },
  PhysicsSettings: [
    {
      Id: 'HairFront',
      Input: [
        { Source: { Target: 'Parameter', Id: 'ParamAngleX' }, Weight: 60, Type: 'X', Reflect: false },
        { Source: { Target: 'Parameter', Id: 'ParamAngleX' }, Weight: 60, Type: 'Angle', Reflect: false },
        { Source: { Target: 'Parameter', Id: 'ParamBodyAngleX' }, Weight: 40, Type: 'X', Reflect: false },
      ],
      Output: [{ Destination: { Target: 'Parameter', Id: 'ParamHairFront' }, VertexIndex: 2, Scale: 1.5, Weight: 100, Type: 'Angle', Reflect: false }],
      Vertices: strand(3),
      Normalization: { Position: { Minimum: -10, Default: 0, Maximum: 10 }, Angle: { Minimum: -10, Default: 0, Maximum: 10 } },
    },
    {
      Id: 'HairBack',
      Input: [{ Source: { Target: 'Parameter', Id: 'ParamAngleX' }, Weight: 100, Type: 'X', Reflect: false }],
      Output: [
        { Destination: { Target: 'Parameter', Id: 'ParamHairBack' }, VertexIndex: 1, Scale: 20, Weight: 50, Type: 'Angle', Reflect: true },
        { Destination: { Target: 'Parameter', Id: 'ParamNotInModel' }, VertexIndex: 1, Scale: 1, Weight: 100, Type: 'Angle', Reflect: false },
      ],
      Vertices: strand(2),
      Normalization: { Position: { Minimum: -10, Default: 0, Maximum: 10 }, Angle: { Minimum: -10, Default: 0, Maximum: 10 } },
    },
  ],
};

function run(ph: CubismPhysics, p: ReturnType<typeof params>, seconds: number, dt = 1 / 30, before?: () => void) {
  const steps = Math.round(seconds / dt);
  for (let k = 0; k < steps; k++) {
    p.values.fill(0);
    before?.();
    ph.evaluate(p, dt);
  }
}

// ---- physics ----------------------------------------------------------------------------------------------

describe('physics3 (pendulum strands)', () => {
  it('parses settings and drops malformed inputs / outputs / settings instead of throwing', () => {
    const rig = parsePhysics3(PHYSICS3)!;
    expect(rig.settings).toHaveLength(2);
    expect(rig.settings[0].inputs).toHaveLength(3);
    expect(rig.settings[0].particles).toHaveLength(3);
    expect(rig.settings[1].outputs.map((o) => o.id)).toEqual(['ParamHairBack', 'ParamNotInModel']);
    expect(parsePhysics3(null)).toBeNull();
    expect(parsePhysics3({ PhysicsSettings: 'x' })).toBeNull();
    const junk = parsePhysics3({
      PhysicsSettings: [
        null,
        { Input: [], Output: [], Vertices: [] }, // nothing usable
        {
          Input: [{ Source: { Target: 'Part', Id: 'P' }, Type: 'X' }, { Source: { Id: 'ParamAngleX' }, Type: 'Bogus' }, { Source: { Id: 'ParamAngleX' }, Type: 'X', Weight: 'heavy' }],
          Output: [
            { Destination: { Id: 'ParamHairFront' }, VertexIndex: 0, Type: 'Angle' }, // root can't be an output
            { Destination: { Id: 'ParamHairFront' }, VertexIndex: 9, Type: 'Angle' }, // out of range
            { Destination: { Id: 'ParamHairFront' }, VertexIndex: 1, Type: 'Angle', Weight: 100 },
          ],
          Vertices: strand(2),
        },
      ],
    })!;
    expect(junk.settings).toHaveLength(1);
    expect(junk.settings[0].inputs).toEqual([{ id: 'ParamAngleX', weight: 0, type: 'X', reflect: false }]);
    expect(junk.settings[0].outputs).toHaveLength(1);
    expect(junk.settings[0].outputs[0].scale).toBe(1);
  });

  it('normalises parameter values around the mid point, each side on its own scale; Reflect flips the sign', () => {
    const n = { min: -10, def: 0, max: 10 };
    expect(normalizeParam(0, -30, 30, n, true)).toBeCloseTo(0);
    expect(normalizeParam(30, -30, 30, n, true)).toBeCloseTo(10);
    expect(normalizeParam(-15, -30, 30, n, true)).toBeCloseTo(-5);
    expect(normalizeParam(30, -30, 30, n, false)).toBeCloseTo(-10); // Cubism convention: unreflected = negated
    expect(normalizeParam(99, -30, 30, n, true)).toBeCloseTo(10); // clamped to the parameter range
    expect(normalizeParam(0.5, 0, 1, { min: 0, def: 2, max: 4 }, true)).toBeCloseTo(2); // mid -> default
    expect(normalizeParam(5, 5, 5, n, true)).toBeCloseTo(0); // degenerate range
  });

  it('directionToRadian is signed and wrapped to -PI..PI', () => {
    expect(directionToRadian({ x: 1, y: 0 }, { x: 0, y: 1 })).toBeCloseTo(Math.PI / 2);
    expect(directionToRadian({ x: 0, y: 1 }, { x: 1, y: 0 })).toBeCloseTo(-Math.PI / 2);
    expect(directionToRadian({ x: -1, y: -0.0001 }, { x: -1, y: 0.0001 })).toBeCloseTo(-0.0002, 3);
  });

  it('stays at rest with neutral inputs, swings when the head turns and settles back when it returns', () => {
    const p = params();
    const ph = new CubismPhysics(parsePhysics3(PHYSICS3)!, IDS);
    run(ph, p, 1);
    expect(Math.abs(p.at('ParamHairFront'))).toBeLessThan(1e-3);

    run(ph, p, 0.3, 1 / 30, () => p.set('ParamAngleX', 30));
    const swung = p.at('ParamHairFront');
    expect(Math.abs(swung)).toBeGreaterThan(0.05);
    expect(Math.abs(p.at('ParamHairBack'))).toBeGreaterThan(0.01);

    run(ph, p, 6); // head back to 0: damped back to rest
    expect(Math.abs(p.at('ParamHairFront'))).toBeLessThan(Math.abs(swung) / 5);
    for (const v of p.values) expect(Number.isFinite(v)).toBe(true);
  });

  it('turning the other way swings the other way', () => {
    const a = params();
    const b = params();
    const pa = new CubismPhysics(parsePhysics3(PHYSICS3)!, IDS);
    const pb = new CubismPhysics(parsePhysics3(PHYSICS3)!, IDS);
    run(pa, a, 0.3, 1 / 30, () => a.set('ParamAngleX', 30));
    run(pb, b, 0.3, 1 / 30, () => b.set('ParamAngleX', -30));
    expect(Math.sign(a.at('ParamHairFront'))).toBe(-Math.sign(b.at('ParamHairFront')));
  });

  it('outputs are clamped to the parameter range and blended by weight; unknown ids are skipped', () => {
    const p = params();
    const ph = new CubismPhysics(parsePhysics3(PHYSICS3)!, IDS);
    run(ph, p, 0.5, 1 / 30, () => {
      p.set('ParamAngleX', 30);
      p.set('ParamHairBack', 0.4); // weight 50: half of the simulated value, half of what was there
    });
    // weight 50: result = 0.5 * 0.4 (what was there) + 0.5 * simulated, simulated within the -1..1 range
    const simulated = (p.at('ParamHairBack') - 0.2) / 0.5;
    expect(Math.abs(simulated)).toBeGreaterThan(0.05);
    expect(Math.abs(simulated)).toBeLessThanOrEqual(1 + 1e-6);

    // a huge scale at full weight saturates exactly at the parameter limit
    const loud = structuredClone(PHYSICS3);
    loud.PhysicsSettings[0].Output[0].Scale = 1000;
    const q = params();
    const pq = new CubismPhysics(parsePhysics3(loud)!, IDS);
    run(pq, q, 0.3, 1 / 30, () => q.set('ParamAngleX', 30));
    expect(Math.abs(q.at('ParamHairFront'))).toBeCloseTo(1, 6);
  });

  it('pauses: dt <= 0 re-applies the current pose without advancing; long gaps are capped (no explosion)', () => {
    const p = params();
    const ph = new CubismPhysics(parsePhysics3(PHYSICS3)!, IDS);
    run(ph, p, 0.2, 1 / 30, () => p.set('ParamAngleX', 30));
    const pose = p.at('ParamHairFront');
    p.values.fill(0);
    ph.evaluate(p, 0);
    expect(p.at('ParamHairFront')).toBeCloseTo(pose, 6);
    ph.evaluate(p, Number.NaN);
    expect(p.at('ParamHairFront')).toBeCloseTo(pose, 6);
    p.values.fill(0);
    ph.evaluate(p, 30); // drawer was closed for 30 s: integrated as at most 0.1 s
    for (const v of p.values) expect(Number.isFinite(v)).toBe(true);
    ph.reset();
    p.values.fill(0);
    ph.evaluate(p, 0);
    expect(Math.abs(p.at('ParamHairFront'))).toBeLessThan(1e-6);
  });

  it('frame rate independent enough: 15 fps and 60 fps land on a similar swing', () => {
    const swing = (dt: number) => {
      const p = params();
      const ph = new CubismPhysics(parsePhysics3(PHYSICS3)!, IDS);
      run(ph, p, 0.4, dt, () => p.set('ParamAngleX', 30));
      return p.at('ParamHairFront');
    };
    const slow = swing(1 / 15);
    const fast = swing(1 / 60);
    // 15 fps frames are integrated as 4 sub-steps of 1/60 s: same trajectory as real 60 fps frames
    expect(slow).toBeCloseTo(fast, 4);
  });
});

// ---- framing ----------------------------------------------------------------------------------------------

describe('portrait framing (manifest view)', () => {
  it('no view = the old computeFit exactly', () => {
    expect(computeViewFit(1000, 2000, 1000, 1.4, 'bottom', null)).toEqual(computeFit(1000, 2000, 1000, 1.4, 'bottom'));
    expect(computeViewFit(1000, 2000, 1000, 1.4, 'center')).toEqual(computeFit(1000, 2000, 1000, 1.4, 'center'));
  });

  it("fit 'width' fills the surface width and keeps the bottom edge; aspect is preserved", () => {
    const a = 1.43; // 329 x 230 drawer slot
    const f = computeViewFit(1000, 1200, 1000, a, 'bottom', { fit: 'width', zoom: 1, centerX: null, centerY: null });
    expect(f.sx * 1).toBeCloseTo(2); // canvas width (1 unit) -> 2 NDC = full width
    expect(f.sx * a).toBeCloseTo(f.sy);
    expect(-0.6 * f.sy + f.ty).toBeCloseTo(-1); // canvas bottom (-ch/2) on the bottom edge
  });

  it('zoom + center put the chosen canvas point (e.g. the face of a full-body model) at the slot centre', () => {
    const base = computeFit(1000, 2000, 1000, 1.43, 'bottom');
    const f = computeViewFit(1000, 2000, 1000, 1.43, 'bottom', { fit: 'contain', zoom: 3, centerX: 0.5, centerY: 0.15 });
    expect(f.sy).toBeCloseTo(base.sy * 3);
    // canvas point at 15% from the top: model y = (0.5 - 0.15) * 2 units
    expect(0.7 * f.sy + f.ty).toBeCloseTo(0);
    expect(f.tx).toBeCloseTo(0);
    const side = computeViewFit(1000, 2000, 1000, 1, 'bottom', { fit: 'contain', zoom: 2, centerX: 0.25, centerY: null });
    expect(-0.25 * side.sx + side.tx).toBeCloseTo(0); // x = (0.25 - 0.5) * 1 unit
    // zoom without a centre grows from the bottom edge
    const z = computeViewFit(1000, 2000, 1000, 1, 'bottom', { fit: 'contain', zoom: 2, centerX: null, centerY: null });
    expect(-1 * z.sy + z.ty).toBeCloseTo(-1 + 0.02);
  });

  it('parses view tolerantly: clamps numbers, ignores junk, drops a view that changes nothing', () => {
    expect(parseLive2DView(undefined)).toBeNull();
    expect(parseLive2DView('big')).toBeNull();
    expect(parseLive2DView({})).toBeNull();
    expect(parseLive2DView({ fit: 'contain', zoom: 1 })).toBeNull();
    expect(parseLive2DView({ fit: 'width' })).toEqual({ fit: 'width', zoom: 1, centerX: null, centerY: null });
    expect(parseLive2DView({ zoom: 40, centerY: -2, centerX: '0.5' })).toEqual({ fit: 'contain', zoom: 8, centerX: null, centerY: 0 });
    expect(parseLive2DView({ fit: 'cover', zoom: -1, centerY: Number.NaN })).toBeNull();
    expect(parseLive2DView({ zoom: 0.5, centerY: 0.2 })).toEqual({ fit: 'contain', zoom: 1, centerX: null, centerY: 0.2 });

    const m = parseLive2DManifest({
      root: 'assets/live2d/',
      characters: {
        'claude-b': { portrait: { model: 'b/p.model3.json', ready: true, view: { fit: 'width', centerY: 0.3, zoom: 1.2 } }, chibi: { model: 'b/c.model3.json', ready: true, view: 7 } },
      },
    });
    expect(m.characters['claude-b']?.portrait).toEqual({ model: 'b/p.model3.json', ready: true, view: { fit: 'width', zoom: 1.2, centerX: null, centerY: 0.3 } });
    expect(m.characters['claude-b']?.chibi).toEqual({ model: 'b/c.model3.json', ready: true });
    expect('view' in (m.characters['claude-b']?.chibi ?? {})).toBe(false);
  });

  it('the manager hands the entry view to the runtime (and nothing when there is none)', async () => {
    const seen: Live2DLoadRequest[] = [];
    const handle: Live2DModelHandle = { canvas: null, update() {}, render() {}, setExpression() {}, dispose() {} };
    const runtime: Live2DRuntime = { name: 'spy', isSupported: () => true, load: async (r) => (seen.push(r), handle) };
    const manifest = {
      version: 1,
      root: 'assets/live2d/',
      characters: {
        'claude-b': { portrait: { model: 'b/p.model3.json', ready: true, view: { zoom: 2.5, centerY: 0.18 } } },
        qwen: { portrait: { model: 'q/p.model3.json', ready: true } },
      },
    };
    const fetchImpl: FetchLike = async () => ({ ok: true, status: 200, headers: new Headers({ 'content-type': 'application/json' }), text: async () => JSON.stringify(manifest) });
    const manager = new Live2DManager({ runtime, fetchImpl });
    const a = await manager.acquire('claude-b', 'portrait');
    expect(a.kind).toBe('live2d');
    expect(seen[0].view).toEqual({ fit: 'contain', zoom: 2.5, centerX: null, centerY: 0.18 });
    await manager.acquire('qwen', 'portrait');
    expect(seen[1]).not.toHaveProperty('view');
    manager.dispose();
  });
});

// ---- asset cache ------------------------------------------------------------------------------------------

describe('AssetCache', () => {
  it('shares in-flight loads, counts hits, does not cache failures', async () => {
    const c = new AssetCache();
    const load = vi.fn(async () => ({ value: 'v', bytes: 10 }));
    const [a, b] = await Promise.all([c.get('k', load), c.get('k', load)]);
    expect([a, b]).toEqual(['v', 'v']);
    expect(await c.get('k', load)).toBe('v');
    expect(load).toHaveBeenCalledTimes(1);
    expect(c.stats()).toMatchObject({ entries: 1, bytes: 10, hits: 2, misses: 1 });

    let fail = true;
    const flaky = vi.fn(async () => {
      if (fail) throw new Error('404');
      return { value: 1, bytes: 1 };
    });
    await expect(c.get('f', flaky)).rejects.toThrow('404');
    expect(c.has('f')).toBe(false);
    fail = false;
    expect(await c.get('f', flaky)).toBe(1);
    expect(flaky).toHaveBeenCalledTimes(2);
  });

  it('evicts least recently used entries past the byte / entry budget, never the one just stored', async () => {
    const c = new AssetCache(100, 3);
    const put = (k: string, bytes: number) => c.get(k, async () => ({ value: k, bytes }));
    await put('a', 40);
    await put('b', 40);
    await put('a', 0); // touch a: b is now the oldest
    await put('c', 40); // 120 > 100 -> drop b
    expect(c.has('b')).toBe(false);
    expect(c.has('a') && c.has('c')).toBe(true);
    await put('huge', 500); // bigger than the budget on its own: everything else goes, it stays
    expect(c.has('huge')).toBe(true);
    expect(c.stats().entries).toBe(1);
    await put('x', 1);
    await put('y', 1);
    await put('z', 1);
    expect(c.stats().entries).toBeLessThanOrEqual(3);
    c.delete('z');
    c.clear();
    expect(c.stats()).toMatchObject({ entries: 0, bytes: 0 });
    expect(imageBytes({ width: 2048, height: 2048 })).toBe(2048 * 2048 * 4);
    expect(imageBytes(null)).toBe(1);
  });
});

// ---- runtime: physics + cache end to end ------------------------------------------------------------------

function coreModel(): CubismCoreModel & { updates: number } {
  const n = IDS.length;
  const quad = () => new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);
  const m = {
    updates: 0,
    parameters: { count: n, ids: [...IDS], values: new Float32Array(n), minimumValues: Float32Array.from(MIN), maximumValues: Float32Array.from(MAX), defaultValues: new Float32Array(n) },
    parts: { count: 0, ids: [], opacities: new Float32Array(0) },
    drawables: {
      count: 1,
      ids: ['body'],
      constantFlags: new Uint8Array([0]),
      dynamicFlags: new Uint8Array([1]),
      textureIndices: new Int32Array([0]),
      renderOrders: new Int32Array([0]),
      opacities: new Float32Array([1]),
      maskCounts: new Int32Array([0]),
      masks: [new Int32Array(0)],
      vertexCounts: new Int32Array([4]),
      vertexPositions: [quad()],
      vertexUvs: [quad()],
      indexCounts: new Int32Array([6]),
      indices: [new Uint16Array([0, 1, 2, 2, 1, 3])],
      resetDynamicFlags() {},
    },
    canvasinfo: { CanvasWidth: 1000, CanvasHeight: 2000, CanvasOriginX: 500, CanvasOriginY: 1000, PixelsPerUnit: 1000 },
    update() {
      m.updates++;
    },
    release() {},
  };
  return m;
}

const fakeCore = (): CubismCoreApi => ({ Moc: { fromArrayBuffer: () => ({ release() {} }) }, Model: { fromMoc: () => coreModel() } });

const BASE = '/assets/live2d/claude-b/portrait/';
const MODEL3 = { Version: 3, FileReferences: { Moc: 'm.moc3', Textures: ['t/0.png'], Physics: 'm.physics3.json', Expressions: [{ Name: 'Smile', File: 'smile.exp3.json' }] } };

function files(over: Record<string, unknown> = {}): CubismFetch & { hits: string[] } {
  const table: Record<string, unknown> = {
    [`${BASE}model.model3.json`]: MODEL3,
    [`${BASE}m.moc3`]: new ArrayBuffer(32),
    [`${BASE}t/0.png`]: 'png',
    [`${BASE}m.physics3.json`]: PHYSICS3,
    [`${BASE}smile.exp3.json`]: { Parameters: [] },
    ...over,
  };
  const fn = (async (url: string) => {
    fn.hits.push(url);
    const ok = url in table && table[url] !== undefined;
    return {
      ok,
      status: ok ? 200 : 404,
      headers: { get: () => 'application/json' },
      json: async () => table[url],
      arrayBuffer: async () => table[url] as ArrayBuffer,
      blob: async () => new Blob(['x']),
    };
  }) as unknown as CubismFetch & { hits: string[] };
  fn.hits = [];
  return fn;
}

const FRAME = (angleX: number): Live2DParamFrame => ({ angleX, angleY: 0, angleZ: 0, bodyAngleX: 0, eyeBallX: 0, eyeBallY: 0, eyeLOpen: 1, eyeROpen: 1, mouthOpenY: 0, mouthForm: 0, breath: 0 });
const req = { characterId: 'claude-b' as const, form: 'chibi' as const, url: `${BASE}model.model3.json` };

describe('CubismRuntime: physics + asset cache', () => {
  it('loads FileReferences.Physics and sways the hair params inside update()', async () => {
    const close = vi.fn();
    const rt = new CubismRuntime({ fetchImpl: files(), loadCore: async () => fakeCore(), decodeImage: async () => ({ width: 8, height: 8, close }) as unknown as TexImageSource });
    const h = (await rt.load(req)) as Live2DModelHandle & { hasPhysics: boolean };
    expect(h.hasPhysics).toBe(true);
    const model = (h as unknown as { init: { model: CubismCoreModel } }).init.model;
    const at = (id: string) => model.parameters.values[IDS.indexOf(id)];
    for (let i = 0; i < 30; i++) h.update(1 / 30, FRAME(0));
    expect(Math.abs(at('ParamHairFront'))).toBeLessThan(1e-3);
    for (let i = 0; i < 8; i++) h.update(1 / 30, FRAME(30));
    expect(Math.abs(at('ParamHairFront'))).toBeGreaterThan(0.05);
    h.dispose();
    expect(close).not.toHaveBeenCalled(); // cached texture: shared, not closed by the handle
  });

  it('a missing or broken physics3 file only loses the sway', async () => {
    for (const over of [{ [`${BASE}m.physics3.json`]: undefined }, { [`${BASE}m.physics3.json`]: { PhysicsSettings: 'nope' } }]) {
      const rt = new CubismRuntime({ fetchImpl: files(over), loadCore: async () => fakeCore(), decodeImage: async () => ({ width: 1, height: 1 }) as unknown as TexImageSource });
      const h = (await rt.load(req)) as Live2DModelHandle & { hasPhysics: boolean };
      expect(h.hasPhysics).toBe(false);
      h.update(1 / 30, FRAME(30));
      h.dispose();
    }
  });

  it('reloading the same model downloads and decodes nothing again; without a cache it does', async () => {
    const fetchImpl = files();
    const decode = vi.fn(async () => ({ width: 2048, height: 2048 }) as unknown as TexImageSource);
    const rt = new CubismRuntime({ fetchImpl, loadCore: async () => fakeCore(), decodeImage: decode });
    const a = await rt.load(req);
    a.dispose();
    const first = fetchImpl.hits.length;
    expect(first).toBe(5);
    const b = await rt.load(req);
    expect(fetchImpl.hits.length).toBe(first); // all files came from the cache
    expect(decode).toHaveBeenCalledTimes(1);
    expect(rt.cache?.stats().hits).toBeGreaterThanOrEqual(5);
    b.dispose();

    const plainFetch = files();
    const plain = new CubismRuntime({ fetchImpl: plainFetch, loadCore: async () => fakeCore(), decodeImage: decode, assetCache: null });
    (await plain.load(req)).dispose();
    (await plain.load(req)).dispose();
    expect(plainFetch.hits.length).toBe(10);
  });

  it('a failed load is not cached: the next try fetches again', async () => {
    const fetchImpl = files({ [`${BASE}m.moc3`]: undefined });
    const rt = new CubismRuntime({ fetchImpl, loadCore: async () => fakeCore(), decodeImage: async () => ({ width: 1, height: 1, close() {} }) as unknown as TexImageSource });
    await expect(rt.load(req)).rejects.toThrow();
    await expect(rt.load(req)).rejects.toThrow();
    expect(fetchImpl.hits.filter((u) => u.endsWith('m.moc3'))).toHaveLength(2);
    expect(fetchImpl.hits.filter((u) => u.endsWith('t/0.png'))).toHaveLength(2); // its textures were dropped too
  });

  it('through the manager: closing and reopening the portrait reuses the cached files', async () => {
    const fetchImpl = files();
    const rt = new CubismRuntime({
      fetchImpl,
      loadCore: async () => fakeCore(),
      decodeImage: async () => ({ width: 4, height: 4 }) as unknown as TexImageSource,
      createPortraitContext: () => null, // node: no canvas -> use chibi-free portrait-less path below
    });
    const manifest = { version: 1, root: 'assets/live2d/', characters: { 'claude-b': { chibi: { model: 'claude-b/portrait/model.model3.json', ready: true } } } };
    const manager = new Live2DManager({
      runtime: rt,
      fetchImpl: async () => ({ ok: true, status: 200, headers: new Headers({ 'content-type': 'application/json' }), text: async () => JSON.stringify(manifest) }),
      targetFactory: () => ({ texture: {}, dispose() {} }),
      renderInto: (_r, _t, draw) => draw(),
      policy: { avatarMode: 'live2d_chibi' },
    });
    for (let i = 0; i < 4; i++) {
      const r = await manager.acquire('claude-b', 'chibi');
      expect(r.kind).toBe('live2d');
      if (r.kind === 'live2d') r.session.release();
    }
    expect(fetchImpl.hits.filter((u) => u.endsWith('m.moc3'))).toHaveLength(1);
    expect(fetchImpl.hits.filter((u) => u.endsWith('.png'))).toHaveLength(1);
    manager.dispose();
  });
});

// ---- OS reduced motion: portrait keeps playing, chibi still respects it -----------------------------------

describe('prefers-reduced-motion (drawer portrait keeps Live2D)', () => {
  const both = {
    version: 1,
    root: 'assets/live2d/',
    characters: { 'claude-b': { portrait: { model: 'b/p.model3.json', ready: true }, chibi: { model: 'b/c.model3.json', ready: true } } },
  };
  function managerWith(policy: Parameters<typeof initialLive2DPolicy>) {
    const handle: Live2DModelHandle = { canvas: null, update() {}, render() {}, setExpression() {}, dispose() {} };
    const load = vi.fn(async () => handle);
    const runtime: Live2DRuntime = { name: 'spy', isSupported: () => true, load };
    const manager = new Live2DManager({
      runtime,
      fetchImpl: async () => ({ ok: true, status: 200, headers: new Headers({ 'content-type': 'application/json' }), text: async () => JSON.stringify(both) }),
      targetFactory: () => ({ texture: {}, dispose() {} }),
      policy: { ...initialLive2DPolicy(...policy), avatarMode: 'live2d_chibi' },
    });
    return { manager, load };
  }
  const prefs = (search = '', stored: string | null = null) => loadLive2DPrefs({ getItem: () => stored, setItem() {} }, search);

  it('policy: reduced motion blocks only the chibi form; staticMode blocks both', () => {
    const rm = { ...DEFAULT_LIVE2D_POLICY, avatarMode: 'live2d_chibi' as const, reducedMotion: true };
    expect(policyBlocks(rm, 'portrait')).toBeNull();
    expect(policyBlocks(rm, 'chibi')).toBe('static-mode');
    expect(policyBlocks({ ...rm, staticMode: true }, 'portrait')).toBe('static-mode');
    expect(policyBlocks({ ...rm, profile: 'eco' }, 'portrait')).toBe('low-power'); // eco rule unchanged
  });

  it('start-up policy keeps the OS hint apart from the user switch; ?live2d=on clears it, ?live2d=off wins', () => {
    expect(initialLive2DPolicy(prefs(), '', true, false)).toMatchObject({ staticMode: false, reducedMotion: true });
    expect(initialLive2DPolicy(prefs('?live2d=on'), '?live2d=on', true, false)).toMatchObject({ staticMode: false, reducedMotion: false });
    expect(initialLive2DPolicy(prefs('?live2d=off'), '?live2d=off', true, false)).toMatchObject({ staticMode: true });
    expect(initialLive2DPolicy(prefs('', JSON.stringify({ staticMode: true })), '', false, false)).toMatchObject({ staticMode: true, reducedMotion: false });
  });

  it('reduced motion: the portrait gets a session, the chibi still falls back', async () => {
    const { manager, load } = managerWith([prefs(), '', true, false]);
    expect(manager.canTry('portrait')).toBe(true);
    expect((await manager.acquire('claude-b', 'portrait')).kind).toBe('live2d');
    expect(manager.canTry('chibi')).toBe(false);
    expect(await manager.acquire('claude-b', 'chibi')).toEqual({ kind: 'fallback', reason: 'static-mode' });
    expect(load).toHaveBeenCalledTimes(1);
    expect(manager.getPrefs().staticMode).toBe(false); // the OS hint is never stored as the user's switch
    manager.dispose();
  });

  it('settings static switch and ?live2d=off still keep the portrait static (also with reduced motion)', async () => {
    for (const args of [
      [prefs('', JSON.stringify({ staticMode: true })), '', true, false],
      [prefs('?live2d=off'), '?live2d=off', true, false],
      [prefs('?live2d=off'), '?live2d=off', false, false],
    ] as Array<Parameters<typeof initialLive2DPolicy>>) {
      const { manager, load } = managerWith(args);
      expect(await manager.acquire('claude-b', 'portrait')).toEqual({ kind: 'fallback', reason: 'static-mode' });
      expect(load).not.toHaveBeenCalled();
      manager.dispose();
    }
  });

  it('turning the static switch on at runtime drops a running portrait session', async () => {
    const { manager } = managerWith([prefs(), '', true, false]);
    const r = await manager.acquire('claude-b', 'portrait');
    expect(r.kind).toBe('live2d');
    const lost = vi.fn();
    if (r.kind === 'live2d') r.session.onFallback(lost);
    manager.setPolicy({ staticMode: true });
    expect(lost).toHaveBeenCalledWith('static-mode');
    manager.dispose();
  });
});
