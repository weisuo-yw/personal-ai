import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Live2DParamDriver, buildSpeechTimeline } from '@/live2d/driver';
import { Live2DModelMissingError, Live2DManager, chibiRenderSize, live2dTargetFps, policyBlocks, DEFAULT_LIVE2D_POLICY } from '@/live2d/manager';
import { fetchLive2DManifest, getModelEntry, parseLive2DManifest, resolveModelUrl, type FetchLike } from '@/live2d/manifest';
import { loadLive2DPrefs } from '@/live2d/prefs';
import { RenderTargetPool } from '@/live2d/render-target-pool';
import { createChibiRenderTarget } from '@/live2d/three-target';
import { LIVE2D_CHARACTERS, normalizeCharacterId, type Live2DModelHandle, type Live2DRuntime } from '@/live2d/types';

import repoManifest from '../../public/assets/live2d/manifest.json';

const readyManifest = (ready = true) => ({
  version: 1,
  root: 'assets/live2d/',
  chibi: { renderSize: 512, lowSize: 384 },
  characters: Object.fromEntries(
    LIVE2D_CHARACTERS.map((id) => [
      id,
      { portrait: { model: `${id}/portrait/model.model3.json`, ready }, chibi: { model: `${id}/chibi/model.model3.json`, ready } },
    ]),
  ),
});

function jsonFetch(body: unknown, init: { ok?: boolean; type?: string } = {}): FetchLike {
  return vi.fn(async () => ({
    ok: init.ok ?? true,
    status: init.ok === false ? 404 : 200,
    headers: new Headers({ 'content-type': init.type ?? 'application/json' }),
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  }));
}

function fakeHandle(over: Partial<Live2DModelHandle> = {}): Live2DModelHandle & { updates: number; renders: number; disposed: boolean } {
  const h = {
    updates: 0,
    renders: 0,
    disposed: false,
    canvas: null,
    update() {
      h.updates++;
    },
    render() {
      h.renders++;
    },
    setExpression: vi.fn(),
    dispose() {
      h.disposed = true;
    },
    ...over,
  };
  return h;
}

function fakeRuntime(load?: Live2DRuntime['load']) {
  const handles: Array<ReturnType<typeof fakeHandle>> = [];
  const rt: Live2DRuntime = {
    name: 'fake',
    isSupported: () => true,
    load: load ?? (async () => {
      const h = fakeHandle();
      handles.push(h);
      return h;
    }),
  };
  return { rt, handles };
}

/** pool targets that count GPU frees without a WebGL context */
function countingFactory() {
  const made: Array<{ size: number; texture: object; disposed: number; dispose(): void }> = [];
  const factory = (size: number) => {
    const t = {
      size,
      texture: { id: made.length },
      disposed: 0,
      dispose() {
        t.disposed++;
      },
    };
    made.push(t);
    return t;
  };
  return { made, factory };
}

const renderer = () =>
  ({
    getRenderTarget: vi.fn(() => null),
    setRenderTarget: vi.fn(),
    getClearAlpha: vi.fn(() => 1),
    getClearColor: vi.fn((c: THREE.Color) => c),
    setClearColor: vi.fn(),
    clear: vi.fn(),
    resetState: vi.fn(),
  }) as unknown as Parameters<Live2DManager['tickChibi']>[1];

const passthroughRenderInto = (_r: unknown, target: unknown, draw: () => void) => {
  void target;
  draw();
};

function makeManager(opts: { ready?: boolean; runtime?: Live2DRuntime | null; policy?: Partial<typeof DEFAULT_LIVE2D_POLICY>; maxChibiTargets?: number; fetchImpl?: FetchLike } = {}) {
  const cf = countingFactory();
  const manager = new Live2DManager({
    runtime: opts.runtime === undefined ? fakeRuntime().rt : opts.runtime,
    fetchImpl: opts.fetchImpl ?? jsonFetch(readyManifest(opts.ready ?? true)),
    targetFactory: cf.factory,
    renderInto: passthroughRenderInto,
    maxChibiTargets: opts.maxChibiTargets,
    policy: { avatarMode: 'live2d_chibi', ...opts.policy },
  });
  return { manager, ...cf };
}

afterEach(() => vi.restoreAllMocks());

describe('Live2D manifest', () => {
  it('registers the 5 characters with portrait + chibi paths', () => {
    const m = parseLive2DManifest(readyManifest());
    expect(Object.keys(m.characters).sort()).toEqual([...LIVE2D_CHARACTERS].sort());
    for (const id of LIVE2D_CHARACTERS) {
      expect(getModelEntry(m, id, 'portrait')?.model).toBe(`${id}/portrait/model.model3.json`);
      expect(getModelEntry(m, id, 'chibi')?.model).toBe(`${id}/chibi/model.model3.json`);
    }
    expect(resolveModelUrl(m, getModelEntry(m, 'qwen', 'chibi')!)).toBe('/assets/live2d/qwen/chibi/model.model3.json');
  });

  it('the shipped public manifest parses to 5 characters; none is ready until models are added locally', () => {
    const m = parseLive2DManifest(repoManifest);
    expect(Object.keys(m.characters)).toHaveLength(5);
    for (const id of LIVE2D_CHARACTERS) {
      // 仓库不分发 Live2D 模型，所以默认没有任何角色是 ready
      expect(getModelEntry(m, id, 'portrait')?.ready).toBe(false);
      expect(getModelEntry(m, id, 'chibi')?.ready).toBe(false);
    }
    expect(getModelEntry(m, 'claude-b', 'portrait')?.view).toMatchObject({ fit: 'width' });
  });

  it('drops malformed / unsafe entries instead of throwing', () => {
    expect(parseLive2DManifest(null).characters).toEqual({});
    expect(parseLive2DManifest('x').characters).toEqual({});
    const m = parseLive2DManifest({
      characters: {
        qwen: { portrait: { model: '../evil/model.model3.json', ready: true }, chibi: { model: 'https://x.test/m.json', ready: true } },
        'claude-a': { portrait: { model: 42 }, chibi: { model: 'a/c.model3.json' } },
        stranger: { portrait: { model: 'x/model.model3.json', ready: true } },
      },
    });
    expect(m.characters.qwen).toBeUndefined();
    expect(m.characters['claude-a']?.portrait).toBeUndefined();
    expect(m.characters['claude-a']?.chibi).toEqual({ model: 'a/c.model3.json', ready: false });
    expect(Object.keys(m.characters)).toEqual(['claude-a']);
  });

  it('fetch: HTTP 404, an SPA index.html (200) and invalid JSON all yield null without throwing', async () => {
    expect(await fetchLive2DManifest(jsonFetch('', { ok: false }))).toBeNull();
    expect(await fetchLive2DManifest(jsonFetch('<!doctype html><html></html>', { type: 'text/html' }))).toBeNull();
    expect(await fetchLive2DManifest(jsonFetch('<!doctype html>', { type: 'application/octet-stream' }))).toBeNull();
    expect(await fetchLive2DManifest(vi.fn(async () => { throw new TypeError('offline'); }))).toBeNull();
    expect(await fetchLive2DManifest(jsonFetch(readyManifest()))).not.toBeNull();
  });

  it('maps the cafe barista NPC id to qwen', () => {
    expect(normalizeCharacterId('barista_01')).toBe('qwen');
    expect(normalizeCharacterId('claude-b')).toBe('claude-b');
    expect(normalizeCharacterId('nobody')).toBeNull();
  });

  it('prefs: stored values + URL overrides', () => {
    const store = new Map<string, string>([['terrarium_live2d_prefs_v1', JSON.stringify({ avatarMode: 'live2d_chibi', quality: 'high' })]]);
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    expect(loadLive2DPrefs(storage)).toMatchObject({ avatarMode: 'live2d_chibi', quality: 'high', staticMode: false });
    expect(loadLive2DPrefs(storage, '?avatar=billboard&live2d=off')).toMatchObject({ avatarMode: 'billboard', staticMode: true });
    expect(loadLive2DPrefs(null, '')).toMatchObject({ avatarMode: 'billboard' });
  });
});

describe('Live2D fallback (silent, no warnings)', () => {
  it('never logs and never touches the network when no runtime is registered', async () => {
    const warn = vi.spyOn(console, 'warn');
    const error = vi.spyOn(console, 'error');
    const fetchImpl = jsonFetch(readyManifest());
    const { manager } = makeManager({ runtime: null, fetchImpl });
    expect(await manager.acquire('qwen', 'portrait')).toEqual({ kind: 'fallback', reason: 'no-runtime' });
    expect(await manager.acquire('barista_01', 'chibi')).toEqual({ kind: 'fallback', reason: 'no-runtime' });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it('shipped manifest (every model but the claude-b portrait not ready): a registered runtime still falls back with not-ready, loading nothing', async () => {
    const { rt, handles } = fakeRuntime();
    const { manager } = makeManager({ runtime: rt, fetchImpl: jsonFetch(repoManifest) });
    for (const id of LIVE2D_CHARACTERS) {
      if (id !== 'claude-b') expect(await manager.acquire(id, 'portrait')).toEqual({ kind: 'fallback', reason: 'not-ready' });
      expect(await manager.acquire(id, 'chibi')).toEqual({ kind: 'fallback', reason: 'not-ready' });
    }
    expect(handles).toHaveLength(0);
    expect(manager.poolStats().created).toBe(0);
  });

  it('missing / unusable manifest and unknown characters fall back', async () => {
    const miss = makeManager({ fetchImpl: jsonFetch('', { ok: false }) });
    expect(await miss.manager.acquire('qwen', 'portrait')).toEqual({ kind: 'fallback', reason: 'no-manifest' });
    const ok = makeManager();
    expect(await ok.manager.acquire('someone', 'portrait')).toEqual({ kind: 'fallback', reason: 'unknown-character' });
  });

  it('a model file that 404s (or throws while loading) falls back and frees the leased target', async () => {
    const warn = vi.spyOn(console, 'warn');
    const missing = makeManager({ runtime: fakeRuntime(async () => { throw new Live2DModelMissingError(); }).rt });
    expect(await missing.manager.acquire('qwen', 'chibi')).toEqual({ kind: 'fallback', reason: 'model-missing' });
    expect(missing.manager.poolStats()).toMatchObject({ inUse: 0, free: 1 });
    const broken = makeManager({ runtime: fakeRuntime(async () => { throw new Error('moc3 corrupt'); }).rt });
    expect(await broken.manager.acquire('qwen', 'portrait')).toEqual({ kind: 'fallback', reason: 'load-failed' });
    expect(warn).not.toHaveBeenCalled();
  });

  it('low-power / static / mode-off policy blocks before any I/O', async () => {
    const fetchImpl = jsonFetch(readyManifest());
    expect(policyBlocks({ ...DEFAULT_LIVE2D_POLICY, staticMode: true }, 'portrait')).toBe('static-mode');
    expect(policyBlocks({ ...DEFAULT_LIVE2D_POLICY, profile: 'eco' }, 'portrait')).toBe('low-power');
    expect(policyBlocks({ ...DEFAULT_LIVE2D_POLICY, wallpaper: true, quality: 'eco' }, 'chibi')).toBe('low-power');
    expect(policyBlocks({ ...DEFAULT_LIVE2D_POLICY, avatarMode: 'billboard' }, 'chibi')).toBe('mode-off');
    expect(policyBlocks({ ...DEFAULT_LIVE2D_POLICY, avatarMode: 'billboard' }, 'portrait')).toBeNull();

    const billboard = makeManager({ fetchImpl, policy: { avatarMode: 'billboard' } });
    expect(await billboard.manager.acquire('qwen', 'chibi')).toEqual({ kind: 'fallback', reason: 'mode-off' });
    const eco = makeManager({ fetchImpl, policy: { profile: 'eco' } });
    expect(await eco.manager.acquire('qwen', 'portrait')).toEqual({ kind: 'fallback', reason: 'low-power' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('switching to eco / static while a session runs drops it and notifies the owner', async () => {
    const { manager, made } = makeManager();
    const res = await manager.acquire('qwen', 'chibi');
    if (res.kind !== 'live2d') throw new Error('expected a session');
    const lost = vi.fn();
    res.session.onFallback(lost);
    manager.setPolicy({ profile: 'eco' });
    expect(lost).toHaveBeenCalledWith('low-power');
    expect(manager.sessionCount()).toBe(0);
    expect(manager.poolStats().inUse).toBe(0);
    expect(made[0].disposed).toBe(0); // returned to the pool, not destroyed
  });

  it('a throwing render drops the session to the fallback instead of crashing the frame loop', async () => {
    const rt = fakeRuntime(async () => fakeHandle({ render() { throw new Error('gl lost'); } })).rt;
    const { manager } = makeManager({ runtime: rt });
    const res = await manager.acquire('qwen', 'chibi');
    if (res.kind !== 'live2d') throw new Error('expected a session');
    const lost = vi.fn();
    res.session.onFallback(lost);
    expect(manager.tickChibi(1000, renderer())).toBe(0);
    expect(lost).toHaveBeenCalledWith('render-failed');
    expect(manager.sessionCount()).toBe(0);
  });
});

describe('RenderTarget reuse & release', () => {
  it('reuses one GPU target across characters (create once, no leak)', async () => {
    const { manager, made } = makeManager();
    const a = await manager.acquire('claude-a', 'chibi');
    if (a.kind !== 'live2d') throw new Error('expected a session');
    expect(manager.poolStats()).toMatchObject({ created: 1, inUse: 1 });
    a.session.release();
    expect(manager.poolStats()).toMatchObject({ created: 1, inUse: 0, free: 1 });
    const b = await manager.acquire('qwen', 'chibi');
    if (b.kind !== 'live2d') throw new Error('expected a session');
    expect(manager.poolStats()).toMatchObject({ created: 1, inUse: 1, free: 0 });
    expect(b.session.texture).toBe(made[0].texture);
    b.session.release();
    manager.dispose();
    expect(manager.poolStats()).toMatchObject({ inUse: 0, free: 0, created: 1, disposed: 1 });
    expect(made.every((t) => t.disposed === 1)).toBe(true);
  });

  it('five chibis hold five targets, the pool cap says no to a sixth, and dispose frees all', async () => {
    const { manager, made } = makeManager({ maxChibiTargets: 5 });
    for (const id of LIVE2D_CHARACTERS) {
      expect((await manager.acquire(id, 'chibi')).kind).toBe('live2d');
    }
    expect(manager.poolStats()).toMatchObject({ created: 5, inUse: 5, peak: 5 });
    const small = makeManager({ maxChibiTargets: 1 });
    expect((await small.manager.acquire('claude-a', 'chibi')).kind).toBe('live2d');
    expect(await small.manager.acquire('qwen', 'chibi')).toEqual({ kind: 'fallback', reason: 'budget' });
    manager.dispose();
    expect(made).toHaveLength(5);
    expect(made.every((t) => t.disposed === 1)).toBe(true);
    expect(manager.sessionCount()).toBe(0);
    expect(await manager.acquire('qwen', 'chibi')).toEqual({ kind: 'fallback', reason: 'disposed' });
  });

  it('re-acquiring the same character replaces the session without a second GPU allocation', async () => {
    const { rt, handles } = fakeRuntime();
    const { manager } = makeManager({ runtime: rt });
    const first = await manager.acquire('qwen', 'chibi');
    if (first.kind !== 'live2d') throw new Error('expected a session');
    const lost = vi.fn();
    first.session.onFallback(lost);
    const second = await manager.acquire('qwen', 'chibi');
    expect(second.kind).toBe('live2d');
    expect(lost).toHaveBeenCalledWith('preempted');
    expect(handles[0].disposed).toBe(true);
    expect(manager.poolStats()).toMatchObject({ created: 1, inUse: 1 });
  });

  it('wallpaper uses the 384px tier unless quality is high; desk uses 512', () => {
    const m = { chibiSize: 512, chibiLowSize: 384 };
    expect(chibiRenderSize({ ...DEFAULT_LIVE2D_POLICY, wallpaper: true }, m)).toBe(384);
    expect(chibiRenderSize({ ...DEFAULT_LIVE2D_POLICY, wallpaper: true, quality: 'high' }, m)).toBe(512);
    expect(chibiRenderSize(DEFAULT_LIVE2D_POLICY, m)).toBe(512);
  });

  it('pool: size change swaps the target, trim frees the free list', () => {
    const { made, factory } = countingFactory();
    const pool = new RenderTargetPool(factory, 3);
    const l1 = pool.acquire('a', 512)!;
    pool.release(l1);
    const l2 = pool.acquire('a', 384)!; // different size: stale 512 target is dropped, not leaked
    expect(made.map((t) => t.disposed)).toEqual([1, 0]);
    pool.release(l2);
    pool.trim();
    expect(pool.stats()).toMatchObject({ free: 0, inUse: 0, created: 2, disposed: 2 });
  });

  it('the default factory builds a real alpha RenderTarget that disposes cleanly', () => {
    const rt = createChibiRenderTarget(384);
    expect(rt.width).toBe(384);
    expect(rt.depthBuffer).toBe(false);
    const spy = vi.spyOn(rt, 'dispose');
    const pool = new RenderTargetPool(() => rt, 1);
    pool.release(pool.acquire('x', 384)!);
    pool.dispose();
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe('queued rendering follows the scene budget', () => {
  it('draws at most 2 chibis per tick on the desk, 1 on the wallpaper, honouring fps and visibility', async () => {
    const desk = makeManager();
    for (const id of ['claude-a', 'claude-b', 'qwen'] as const) await desk.manager.acquire(id, 'chibi');
    const r = renderer();
    expect(desk.manager.tickChibi(1000, r)).toBe(2);
    expect(desk.manager.tickChibi(1000, r)).toBe(1); // third one was still due
    expect(desk.manager.tickChibi(1001, r)).toBe(0); // all rendered this frame: next due after one interval
    expect(desk.manager.tickChibi(1000 + 1000 / 30, r)).toBe(2);

    const wall = makeManager({ policy: { wallpaper: true, fpsCap: 24 } });
    for (const id of ['claude-a', 'qwen'] as const) await wall.manager.acquire(id, 'chibi');
    expect(live2dTargetFps(wall.manager.getPolicy())).toBe(24);
    expect(wall.manager.tickChibi(5000, r)).toBe(1);

    const hidden = makeManager();
    const res = await hidden.manager.acquire('qwen', 'chibi');
    if (res.kind !== 'live2d') throw new Error('expected a session');
    res.session.setVisible(false);
    expect(hidden.manager.tickChibi(1000, r)).toBe(0);
    res.session.setVisible(true);
    hidden.manager.setPolicy({ hidden: true });
    expect(live2dTargetFps(hidden.manager.getPolicy())).toBe(0);
    expect(hidden.manager.tickChibi(2000, r)).toBe(0);
  });

  it('the shared renderer is bound per draw and the first frame flips hasFrame', async () => {
    const calls: unknown[] = [];
    const manager = new Live2DManager({
      runtime: fakeRuntime().rt,
      fetchImpl: jsonFetch(readyManifest()),
      targetFactory: countingFactory().factory,
      renderInto: (_r, target, draw) => {
        calls.push(target);
        draw();
      },
      policy: { avatarMode: 'live2d_chibi' },
    });
    const res = await manager.acquire('qwen', 'chibi');
    if (res.kind !== 'live2d') throw new Error('expected a session');
    expect(res.session.hasFrame).toBe(false);
    manager.tickChibi(1000, renderer());
    expect(calls).toHaveLength(1);
    expect(res.session.hasFrame).toBe(true);
  });

  it('portrait is a single overlay session: a second drawer preempts the first', async () => {
    const { rt, handles } = fakeRuntime();
    const { manager } = makeManager({ runtime: rt });
    const first = await manager.acquire('claude-a', 'portrait');
    if (first.kind !== 'live2d') throw new Error('expected a session');
    const lost = vi.fn();
    first.session.onFallback(lost);
    const second = await manager.acquire('qwen', 'portrait');
    expect(second.kind).toBe('live2d');
    expect(lost).toHaveBeenCalledWith('preempted');
    expect(handles[0].disposed).toBe(true);
    expect(manager.sessionCount('portrait')).toBe(1);
    expect(manager.tickPortrait(1000)).toBe(1);
    expect(manager.poolStats().created).toBe(0); // portraits never lease a GPU target
  });
});

describe('Live2D parameter driver (emotion / lip sync / blink / gaze)', () => {
  it('text rhythm opens the mouth in ~7Hz beats and pauses on punctuation, then closes', () => {
    const segs = buildSpeechTimeline('你好，世界。');
    expect(segs).toHaveLength(4);
    expect(segs[1].end).toBeLessThan(segs[2].start); // the comma rests
    const d = new Live2DParamDriver({ random: () => 0.5 });
    d.speak('你好，世界。');
    let peak = 0;
    for (let i = 0; i < 60; i++) peak = Math.max(peak, d.step(1 / 60).mouthOpenY);
    expect(peak).toBeGreaterThan(0.2);
    expect(peak).toBeLessThanOrEqual(1);
    for (let i = 0; i < 120; i++) d.step(1 / 30);
    expect(d.step(1 / 30).mouthOpenY).toBe(0);
    expect(d.isSpeaking()).toBe(false);
  });

  it('an AnalyserNode overrides the text rhythm with real RMS', () => {
    const loud = { fftSize: 32, getByteTimeDomainData: (a: Uint8Array) => a.forEach((_, i) => (a[i] = i % 2 ? 255 : 0)) };
    const d = new Live2DParamDriver();
    d.speak('ignored', loud as unknown as AnalyserNode);
    let open = 0;
    for (let i = 0; i < 10; i++) open = d.step(1 / 60).mouthOpenY;
    expect(open).toBeGreaterThan(0.8);
    d.stopSpeaking();
    for (let i = 0; i < 30; i++) open = d.step(1 / 60).mouthOpenY;
    expect(open).toBe(0);
  });

  it('face + mood bias the mouth form / eyes; blinks close the eyes briefly; gaze follows the pointer', () => {
    const d = new Live2DParamDriver({ random: () => 0 }); // first blink at 2.5s
    d.setFace('happy');
    d.setMood(50);
    const happy = d.step(0.016);
    d.setFace('rage');
    d.setMood(-50);
    const rage = d.step(0.016);
    expect(happy.mouthForm).toBeGreaterThan(rage.mouthForm);
    d.setFace('sleepy');
    expect(d.step(0.016).eyeLOpen).toBeLessThan(0.5);

    d.setFace('neutral');
    let minEye = 1;
    for (let i = 0; i < 80; i++) minEye = Math.min(minEye, d.step(0.05).eyeLOpen);
    expect(minEye).toBeLessThan(0.3);
    expect(d.step(0.016).eyeLOpen).toBeGreaterThan(0.5);

    d.lookAt(1, -1);
    let f = d.step(0.016);
    for (let i = 0; i < 60; i++) f = d.step(0.05);
    expect(f.eyeBallX).toBeCloseTo(1, 1);
    expect(f.angleY).toBeLessThan(0);
  });
});
