import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FaceType } from '@/api/types';
import { analyserFromUrl, isSafeAudioUrl, resetAudioContextForTests, speakWithAudio, type LipSyncTarget } from '@/live2d/audio';
import { Live2DChibiBinding } from '@/live2d/chibi-binding';
import { getLoadedCore, loadCubismCore, resetCubismCoreCacheForTests, type CubismCoreApi, type CubismCoreModel } from '@/live2d/cubism-core';
import { computeFit, maskKeyOf, sortDrawOrder } from '@/live2d/cubism-gl';
import { cleanRelPath, joinModelUrl, parseModel3 } from '@/live2d/cubism-model3';
import {
  BACKEND_EXPRESSIONS,
  ExpressionMixer,
  PARAM,
  ParamTable,
  backendExpressionToFace,
  frameToParamEntries,
  parseExp3,
  pickExpressionName,
  presetExpression,
} from '@/live2d/cubism-params';
import { CubismRuntime, type CubismFetch } from '@/live2d/cubism-runtime';
import { Live2DModelMissingError, Live2DRuntimeUnavailableError } from '@/live2d/errors';
import { createLazyCubismRuntime } from '@/live2d/lazy-runtime';
import { Live2DManager } from '@/live2d/manager';
import type { FetchLike } from '@/live2d/manifest';
import { Live2DParamDriver } from '@/live2d/driver';
import { LIVE2D_CHARACTERS, type Live2DParamFrame } from '@/live2d/types';

// ---- fakes ------------------------------------------------------------------------------------------------

const f32 = (...v: number[]) => new Float32Array(v);

interface FakeModel extends CubismCoreModel {
  updates: number;
  flagResets: number;
  released: boolean;
}

const PARAM_IDS = [PARAM.angleX, PARAM.eyeLOpen, PARAM.eyeROpen, PARAM.mouthOpenY, PARAM.mouthForm, PARAM.breath, PARAM.eyeLSmile, PARAM.browLY, PARAM.cheek];

/** 3 drawables: [0] clip source (visible), [1] body clipped by [0], [2] hidden. Render order puts the body first. */
function fakeModel(): FakeModel {
  const n = PARAM_IDS.length;
  const quad = () => f32(-1, -1, 1, -1, -1, 1, 1, 1);
  const uv = () => f32(0, 0, 1, 0, 0, 1, 1, 1);
  const idx = () => new Uint16Array([0, 1, 2, 2, 1, 3]);
  const m: FakeModel = {
    updates: 0,
    flagResets: 0,
    released: false,
    parameters: {
      count: n,
      ids: [...PARAM_IDS],
      values: new Float32Array(n),
      minimumValues: new Float32Array(n).fill(-1).map((_, i) => (PARAM_IDS[i] === PARAM.angleX ? -30 : PARAM_IDS[i].includes('Open') || PARAM_IDS[i] === PARAM.breath || PARAM_IDS[i] === PARAM.eyeLSmile || PARAM_IDS[i] === PARAM.cheek ? 0 : -1)),
      maximumValues: new Float32Array(n).fill(1).map((_, i) => (PARAM_IDS[i] === PARAM.angleX ? 30 : 1)),
      defaultValues: new Float32Array(n).map((_, i) => (PARAM_IDS[i] === PARAM.eyeLOpen || PARAM_IDS[i] === PARAM.eyeROpen ? 1 : 0)),
    },
    parts: { count: 0, ids: [], opacities: new Float32Array(0) },
    drawables: {
      count: 3,
      ids: ['mask', 'body', 'hidden'],
      constantFlags: new Uint8Array([0, 0, 0]),
      dynamicFlags: new Uint8Array([1, 1, 0]),
      textureIndices: new Int32Array([0, 0, 0]),
      renderOrders: new Int32Array([1, 0, 2]),
      opacities: f32(1, 1, 1),
      maskCounts: new Int32Array([0, 1, 0]),
      masks: [new Int32Array(0), new Int32Array([0]), new Int32Array(0)],
      vertexCounts: new Int32Array([4, 4, 4]),
      vertexPositions: [quad(), quad(), quad()],
      vertexUvs: [uv(), uv(), uv()],
      indexCounts: new Int32Array([6, 6, 6]),
      indices: [idx(), idx(), idx()],
      resetDynamicFlags() {
        m.flagResets++;
      },
    },
    canvasinfo: { CanvasWidth: 1000, CanvasHeight: 2000, CanvasOriginX: 500, CanvasOriginY: 1000, PixelsPerUnit: 1000 },
    update() {
      m.updates++;
    },
    release() {
      m.released = true;
    },
  };
  return m;
}

function fakeCore(model: FakeModel = fakeModel(), mocOk = true): CubismCoreApi & { moc: { release: ReturnType<typeof vi.fn> }; model: FakeModel } {
  const moc = { release: vi.fn() };
  return { moc, model, Moc: { fromArrayBuffer: () => (mocOk ? moc : null) }, Model: { fromMoc: () => model } };
}

/** Recording WebGL2 stand-in: constants are unique numbers, create* hand out objects, delete* are counted. */
function fakeGL(viewport = [0, 0, 512, 512]) {
  const calls: string[] = [];
  const consts = new Map<string, number>();
  let n = 1000;
  let id = 0;
  const gl = new Proxy(
    {},
    {
      get(_t, prop: string) {
        if (/^[A-Z][A-Z0-9_]+$/.test(prop)) {
          if (!consts.has(prop)) consts.set(prop, n++);
          return consts.get(prop);
        }
        return (...args: unknown[]) => {
          calls.push(prop);
          if (prop.startsWith('create')) return { id: ++id, kind: prop };
          if (prop === 'getShaderParameter' || prop === 'getProgramParameter') return true;
          if (prop === 'isEnabled' || prop === 'isContextLost') return false;
          if (prop === 'getUniformLocation') return {};
          if (prop === 'getExtension') return { loseContext: () => calls.push('loseContext') };
          if (prop === 'getParameter') {
            const name = [...consts.entries()].find(([, v]) => v === args[0])?.[0];
            if (name === 'VIEWPORT') return Int32Array.from(viewport);
            if (name === 'COLOR_WRITEMASK') return [true, true, true, true];
            if (name === 'COLOR_CLEAR_VALUE') return f32(0, 0, 0, 0);
            return null;
          }
          return undefined;
        };
      },
    },
  ) as unknown as WebGL2RenderingContext;
  const count = (name: string) => calls.filter((c) => c === name).length;
  return { gl, calls, count };
}

function fakeResponse(body: unknown, init: { ok?: boolean; type?: string } = {}) {
  return {
    ok: init.ok ?? true,
    status: init.ok === false ? 404 : 200,
    headers: { get: (k: string) => (k.toLowerCase() === 'content-type' ? (init.type ?? 'application/json') : null) },
    json: async () => (typeof body === 'string' ? JSON.parse(body) : body),
    arrayBuffer: async () => (body instanceof ArrayBuffer ? body : new ArrayBuffer(8)),
    blob: async () => new Blob(['x']),
  };
}

const MODEL3 = {
  Version: 3,
  FileReferences: {
    Moc: 'qwen.moc3',
    Textures: ['textures/t0.png'],
    Expressions: [
      { Name: 'happy', File: 'expressions/happy.exp3.json' },
      { Name: 'broken', File: 'expressions/broken.exp3.json' },
    ],
  },
};
const EXP_HAPPY = { Type: 'Live2D Expression', FadeInTime: 0.1, FadeOutTime: 0.1, Parameters: [{ Id: PARAM.cheek, Value: 0.8, Blend: 'Add' }, { Id: 'ParamNotInModel', Value: 1, Blend: 'Add' }] };

function modelFetch(files: Record<string, unknown> = {}): CubismFetch & { hits: string[] } {
  const base = '/assets/live2d/qwen/chibi/';
  const table: Record<string, unknown> = {
    [`${base}model.model3.json`]: MODEL3,
    [`${base}qwen.moc3`]: new ArrayBuffer(16),
    [`${base}textures/t0.png`]: 'png',
    [`${base}expressions/happy.exp3.json`]: EXP_HAPPY,
    [`${base}expressions/broken.exp3.json`]: 'not json{',
    ...files,
  };
  const fn = (async (rawUrl: string) => {
    fn.hits.push(rawUrl);
    const url = rawUrl.replace('/qwen/portrait/', '/qwen/chibi/'); // the portrait pair shares the same fake files
    if (!(url in table)) return fakeResponse('', { ok: false });
    const v = table[url];
    if (v === 'not json{') return { ...fakeResponse(''), json: async () => Promise.reject(new SyntaxError('bad json')) };
    if (v === '<html>') return fakeResponse('<html>', { type: 'text/html' });
    return fakeResponse(v);
  }) as CubismFetch & { hits: string[] };
  fn.hits = [];
  return fn;
}

const FRAME: Live2DParamFrame = {
  angleX: 45, // beyond the model's 30 limit: must be clamped
  angleY: 0,
  angleZ: 0,
  bodyAngleX: 0,
  eyeBallX: 0,
  eyeBallY: 0,
  eyeLOpen: 0.5,
  eyeROpen: 0.25,
  mouthOpenY: 0.7,
  mouthForm: 0.4,
  breath: 0.9,
};

/** the vitest environment is node (no DOM): a canvas / host element stand-in */
function fakeCanvas() {
  const c = {
    clientWidth: 300,
    clientHeight: 400,
    width: 0,
    height: 0,
    parent: null as ReturnType<typeof fakeHost> | null,
    remove() {
      c.parent?.children.splice(c.parent.children.indexOf(c), 1);
      c.parent = null;
    },
  };
  return c as unknown as HTMLCanvasElement & { parent: ReturnType<typeof fakeHost> | null };
}

function fakeHost() {
  const h = {
    children: [] as unknown[],
    appendChild(c: { parent: unknown }) {
      h.children.push(c);
      c.parent = h;
    },
    contains: (c: unknown) => h.children.includes(c),
  };
  return h as typeof h & HTMLElement;
}

function runtimeWith(over: ConstructorParameters<typeof CubismRuntime>[0] = {}) {
  const core = fakeCore();
  const portraitGl = fakeGL([0, 0, 300, 400]);
  const canvas = fakeCanvas();
  const fetchImpl = modelFetch();
  const rt = new CubismRuntime({
    fetchImpl,
    loadCore: async () => core,
    decodeImage: async () => ({ width: 4, height: 4, close: vi.fn() }) as unknown as TexImageSource,
    createPortraitContext: () => ({ canvas, gl: portraitGl.gl }),
    ...over,
  });
  return { rt, core, fetchImpl, portraitGl, canvas };
}

const chibiReq = { characterId: 'qwen' as const, form: 'chibi' as const, url: '/assets/live2d/qwen/chibi/model.model3.json' };

// ---- Core loader ------------------------------------------------------------------------------------------

describe('Cubism Core lazy loader', () => {
  beforeEach(() => resetCubismCoreCacheForTests());

  it('uses an already defined Live2DCubismCore without probing or injecting', async () => {
    const host = { Live2DCubismCore: fakeCore() };
    const probe = vi.fn(async () => true);
    expect(await loadCubismCore('/vendor/x.js', { host, probe })).toBe(host.Live2DCubismCore);
    expect(probe).not.toHaveBeenCalled();
  });

  it('a missing Core resolves null quietly: no script is injected and nothing is logged', async () => {
    const spies = (['warn', 'error', 'log', 'info'] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => {}));
    const inject = vi.fn(async () => {});
    expect(await loadCubismCore('/vendor/x.js', { host: {}, probe: async () => false, injectScript: inject })).toBeNull();
    expect(inject).not.toHaveBeenCalled();
    // a script that fails to run, and one that runs but defines no Core
    expect(await loadCubismCore('/vendor/x.js', { host: {}, probe: async () => true, injectScript: async () => Promise.reject(new Error('boom')) })).toBeNull();
    expect(await loadCubismCore('/vendor/x.js', { host: {}, probe: async () => true, injectScript: async () => {} })).toBeNull();
    for (const s of spies) {
      expect(s).not.toHaveBeenCalled();
      s.mockRestore();
    }
  });

  it('injects when the probe passes and picks the Core the script defines', async () => {
    const host: { Live2DCubismCore?: unknown } = {};
    const core = fakeCore();
    const got = await loadCubismCore('/vendor/x.js', {
      host,
      probe: async () => true,
      injectScript: async () => {
        host.Live2DCubismCore = core;
      },
    });
    expect(got).toBe(core);
    expect(getLoadedCore(host)).toBe(core);
  });

  it('probes a missing Core exactly once per URL', async () => {
    const probe = vi.fn(async () => false);
    await loadCubismCore('/vendor/once.js', { probe });
    await loadCubismCore('/vendor/once.js', { probe });
    expect(probe).toHaveBeenCalledTimes(1);
  });
});

// ---- pure mapping -----------------------------------------------------------------------------------------

describe('Cubism standard parameter mapping', () => {
  it('maps the driver frame to the Cubism standard ids', () => {
    const e = new Map(frameToParamEntries(FRAME));
    expect(e.get('ParamAngleX')).toBe(45);
    expect(e.get('ParamMouthOpenY')).toBe(0.7);
    expect(e.get('ParamEyeLOpen')).toBe(0.5);
    expect(e.get('ParamEyeROpen')).toBe(0.25);
    expect(e.get('ParamMouthForm')).toBe(0.4);
    expect(e.get('ParamBreath')).toBe(0.9);
    expect(e.size).toBe(11);
  });

  it('every driver parameter is a real Cubism standard id and the driver stays inside the Cubism ranges', () => {
    const d = new Live2DParamDriver({ random: () => 0.5 });
    d.lookAt(1, -1);
    d.speak('你好，世界！这是一句比较长的话用来测试口型。');
    for (let i = 0; i < 400; i++) {
      const f = d.step(1 / 30);
      for (const [id, v] of frameToParamEntries(f)) {
        expect(id).toMatch(/^Param[A-Z]/);
        expect(Number.isFinite(v)).toBe(true);
      }
      expect(f.mouthOpenY).toBeGreaterThanOrEqual(0);
      expect(f.mouthOpenY).toBeLessThanOrEqual(1);
      expect(Math.abs(f.angleX)).toBeLessThanOrEqual(30);
      expect(Math.abs(f.eyeBallX)).toBeLessThanOrEqual(1);
    }
  });

  it('ParamTable clamps to the model range, ignores unknown ids and resets to defaults', () => {
    const m = fakeModel();
    const p = m.parameters;
    const t = new ParamTable(p.values, p.minimumValues, p.maximumValues, p.defaultValues, p.ids);
    t.apply(frameToParamEntries(FRAME));
    expect(t.get(PARAM.angleX)).toBe(30);
    expect(t.get(PARAM.mouthOpenY)).toBeCloseTo(0.7);
    t.set('ParamDoesNotExist', 5);
    expect(t.has('ParamDoesNotExist')).toBe(false);
    t.set(PARAM.mouthOpenY, Number.NaN);
    expect(t.get(PARAM.mouthOpenY)).toBeCloseTo(0.7);
    t.resetToDefaults();
    expect(t.get(PARAM.eyeLOpen)).toBe(1);
    expect(t.get(PARAM.angleX)).toBe(0);
  });

  it('exp3 blend modes: Add, Multiply, Overwrite (weighted)', () => {
    const m = fakeModel();
    const p = m.parameters;
    const t = new ParamTable(p.values, p.minimumValues, p.maximumValues, p.defaultValues, p.ids);
    t.set(PARAM.cheek, 0.4);
    t.blend({ id: PARAM.cheek, value: 0.4, blend: 'Add' }, 1);
    expect(t.get(PARAM.cheek)).toBeCloseTo(0.8);
    t.blend({ id: PARAM.cheek, value: 0.5, blend: 'Multiply' }, 1);
    expect(t.get(PARAM.cheek)).toBeCloseTo(0.4);
    t.blend({ id: PARAM.cheek, value: 1, blend: 'Overwrite' }, 0.5);
    expect(t.get(PARAM.cheek)).toBeCloseTo(0.7);
    t.blend({ id: PARAM.cheek, value: 1, blend: 'Add' }, 0);
    expect(t.get(PARAM.cheek)).toBeCloseTo(0.7);
  });

  it('maps the backend expression tags onto FaceType (6 tags + neutral)', () => {
    const expected: Record<string, FaceType> = { happy: 'happy', shy: 'shamed', angry: 'rage', sleepy: 'sleepy', surprised: 'panic', thinking: 'focused', neutral: 'neutral' };
    expect([...BACKEND_EXPRESSIONS].sort()).toEqual(Object.keys(expected).sort());
    for (const tag of BACKEND_EXPRESSIONS) expect(backendExpressionToFace(tag)).toBe(expected[tag]);
    expect(backendExpressionToFace('???', 'smug')).toBe('smug');
    expect(backendExpressionToFace(null)).toBe('neutral');
  });

  it('picks the model\'s own .exp3 by alias, else falls back to a parametric preset for every face', () => {
    const names = ['Neutral', 'HAPPY', 'shy', 'angry.exp3.json'];
    expect(pickExpressionName('happy', names)).toBe('HAPPY');
    expect(pickExpressionName('shamed', names)).toBe('shy');
    expect(pickExpressionName('rage', names)).toBe('angry.exp3.json');
    expect(pickExpressionName('sleepy', names)).toBeNull();
    expect(pickExpressionName('happy', [])).toBeNull();
    const faces: FaceType[] = ['neutral', 'happy', 'smug', 'annoyed', 'sleepy', 'panic', 'focused', 'shamed', 'rage'];
    for (const f of faces) {
      const def = presetExpression(f);
      for (const p of def.params) expect(p.id).toMatch(/^Param(Brow|Eye|Cheek)/);
    }
    expect(presetExpression('happy').params.length).toBeGreaterThan(0);
    expect(presetExpression('neutral').params).toEqual([]);
  });

  it('parses exp3 files and drops malformed entries', () => {
    const def = parseExp3('happy', EXP_HAPPY)!;
    expect(def.fadeIn).toBeCloseTo(0.1);
    expect(def.params).toHaveLength(2);
    expect(parseExp3('x', { Parameters: [{ Id: 'A', Value: 'x' }, { Id: 'B', Value: 1, Blend: 'Multiply' }, null] })!.params).toEqual([{ id: 'B', value: 1, blend: 'Multiply' }]);
    expect(parseExp3('x', 'nope')).toBeNull();
    expect(parseExp3('x', { Type: 'Live2D Expression' })).toBeNull();
  });

  it('cross-fades expressions: new one fades in while the old one fades out, then is dropped', () => {
    const m = fakeModel();
    const p = m.parameters;
    const t = new ParamTable(p.values, p.minimumValues, p.maximumValues, p.defaultValues, p.ids);
    const mixer = new ExpressionMixer();
    mixer.select(parseExp3('happy', EXP_HAPPY));
    mixer.select(parseExp3('happy', EXP_HAPPY)); // same name: no-op
    expect(mixer.layerCount).toBe(1);
    mixer.step(0.05);
    t.resetToDefaults();
    mixer.apply(t);
    const half = t.get(PARAM.cheek)!;
    expect(half).toBeGreaterThan(0);
    expect(half).toBeLessThan(0.8);
    mixer.step(1);
    t.resetToDefaults();
    mixer.apply(t);
    expect(t.get(PARAM.cheek)).toBeCloseTo(0.8);
    mixer.select(presetExpression('neutral'));
    expect(mixer.current()).toBe('preset:neutral');
    for (let i = 0; i < 30; i++) mixer.step(0.1);
    expect(mixer.layerCount).toBe(1); // faded-out happy is gone
  });
});

describe('model3.json / geometry helpers', () => {
  it('parses model3.json references and rejects unsafe or incomplete ones', () => {
    expect(parseModel3(MODEL3)).toEqual({
      moc: 'qwen.moc3',
      textures: ['textures/t0.png'],
      expressions: [
        { name: 'happy', file: 'expressions/happy.exp3.json' },
        { name: 'broken', file: 'expressions/broken.exp3.json' },
      ],
      physics: null,
    });
    expect(parseModel3({ FileReferences: { Moc: 'a.moc3', Textures: ['a.png'], Physics: 'a.physics3.json' } })?.physics).toBe('a.physics3.json');
    expect(parseModel3({ FileReferences: { Moc: 'a.moc3', Textures: ['a.png'], Physics: '../x.physics3.json' } })?.physics).toBeNull();
    expect(parseModel3({ FileReferences: { Moc: '../x.moc3', Textures: ['a.png'] } })).toBeNull();
    expect(parseModel3({ FileReferences: { Moc: 'https://evil/x.moc3', Textures: ['a.png'] } })).toBeNull();
    expect(parseModel3({ FileReferences: { Moc: 'a.moc3', Textures: [] } })).toBeNull();
    expect(parseModel3({ FileReferences: { Moc: 'a.moc3', Textures: ['/abs.png'] } })).toBeNull();
    expect(parseModel3(null)).toBeNull();
    expect(cleanRelPath('.\\textures\\a.png')).toBe('textures/a.png');
    expect(joinModelUrl('./assets/live2d/q/model3.json?v=1', 'a/b.png')).toBe('./assets/live2d/q/a/b.png');
    expect(joinModelUrl('model3.json', 'a.png')).toBe('a.png');
  });

  it('fits the model without stretching: contain by height / width, bottom aligned', () => {
    // model canvas 1:2 (w:h), square surface -> limited by height
    const sq = computeFit(1000, 2000, 1000, 1, 'bottom', 1);
    expect(sq.sy).toBeCloseTo(1); // 2 / ch(2)
    expect(sq.sx).toBeCloseTo(1);
    expect(sq.ty).toBeCloseTo(0);
    // wide model into a tall surface -> limited by width, sits on the bottom edge
    const wide = computeFit(2000, 1000, 1000, 0.5, 'bottom', 1);
    expect(wide.sx * 2000 / 1000).toBeCloseTo(2); // full surface width
    expect(wide.ty).toBeLessThan(0);
    expect(-0.5 * (1 / 1) * wide.sy + wide.ty).toBeCloseTo(-1);
    // on-screen aspect is preserved: dx per model unit in display space equals dy per unit
    const f = computeFit(800, 1200, 1000, 0.7, 'center');
    expect((f.sx * 0.7) / 2).toBeCloseTo(f.sy / 2 / 1);
    expect(computeFit(1, 1, 0, Number.NaN).sy).toBeGreaterThan(0);
  });

  it('sorts draw order from Core renderOrders and keys clip masks', () => {
    expect(sortDrawOrder(new Int32Array([2, 0, 1]))).toEqual([1, 2, 0]);
    expect(sortDrawOrder(new Int32Array([1, 1, 0]))).toEqual([2, 0, 1]);
    expect(maskKeyOf(new Int32Array([3, 1]), 2)).toBe('1,3');
    expect(maskKeyOf(new Int32Array(0), 0)).toBe('');
    expect(maskKeyOf(undefined, 2)).toBe('');
  });
});

// ---- runtime with a fake Core -----------------------------------------------------------------------------

describe('CubismRuntime (fake Core + fake WebGL2)', () => {
  it('loads model3 + moc3 + textures + expressions; a broken expression file only loses that expression', async () => {
    const { rt, fetchImpl } = runtimeWith();
    const handle = await rt.load(chibiReq);
    expect(handle.canvas).toBeNull();
    expect(fetchImpl.hits).toEqual(expect.arrayContaining(['/assets/live2d/qwen/chibi/model.model3.json', '/assets/live2d/qwen/chibi/qwen.moc3', '/assets/live2d/qwen/chibi/textures/t0.png', '/assets/live2d/qwen/chibi/expressions/happy.exp3.json']));
    handle.dispose();
  });

  it('update() writes the driver frame (clamped) into the model and runs Core update + flag reset', async () => {
    const { rt, core } = runtimeWith();
    const handle = await rt.load(chibiReq);
    const v = core.model.parameters.values;
    const at = (id: string) => v[core.model.parameters.ids.indexOf(id)];
    handle.update(1 / 30, FRAME);
    expect(core.model.updates).toBe(1);
    expect(core.model.flagResets).toBe(1);
    expect(at(PARAM.angleX)).toBe(30);
    expect(at(PARAM.eyeLOpen)).toBeCloseTo(0.5);
    expect(at(PARAM.eyeROpen)).toBeCloseTo(0.25);
    expect(at(PARAM.mouthOpenY)).toBeCloseTo(0.7);
    expect(at(PARAM.mouthForm)).toBeCloseTo(0.4);
    expect(at(PARAM.breath)).toBeCloseTo(0.9);
    handle.dispose();
  });

  it('setExpression: the model\'s own happy.exp3 fades in; faces without one use the parametric preset', async () => {
    const { rt, core } = runtimeWith();
    const handle = await rt.load(chibiReq);
    const at = (id: string) => core.model.parameters.values[core.model.parameters.ids.indexOf(id)];
    handle.setExpression('happy');
    for (let i = 0; i < 12; i++) handle.update(0.05, FRAME);
    expect(at(PARAM.cheek)).toBeCloseTo(0.8, 1); // exp3 value, not the 0.4 preset
    handle.setExpression('rage'); // no rage/angry file: preset brows
    for (let i = 0; i < 30; i++) handle.update(0.05, FRAME);
    expect(at(PARAM.browLY)).toBeCloseTo(-0.8, 1);
    expect(at(PARAM.cheek)).toBeCloseTo(0, 1); // happy faded out and was dropped
    handle.setExpression('neutral');
    for (let i = 0; i < 30; i++) handle.update(0.05, FRAME);
    expect(at(PARAM.browLY)).toBeCloseTo(0, 1);
    handle.dispose();
  });

  it('tap() flashes a happy face and then returns to the base expression', async () => {
    const { rt, core } = runtimeWith();
    const handle = await rt.load(chibiReq);
    const at = (id: string) => core.model.parameters.values[core.model.parameters.ids.indexOf(id)];
    handle.setExpression('neutral');
    handle.tap?.('head');
    for (let i = 0; i < 10; i++) handle.update(0.05, FRAME);
    expect(at(PARAM.cheek)).toBeGreaterThan(0.5);
    for (let i = 0; i < 80; i++) handle.update(0.05, FRAME);
    expect(at(PARAM.cheek)).toBeCloseTo(0, 1);
    handle.dispose();
  });

  it('chibi render uses the host renderer\'s own context: scratch pass + resolve into the bound target, nothing created on teardown', async () => {
    const { rt } = runtimeWith();
    const handle = await rt.load(chibiReq);
    const { gl, count } = fakeGL();
    handle.update(1 / 30, FRAME);
    handle.render({ renderer: { getContext: () => gl }, target: null, width: 512, height: 512, aspect: 0.8 });
    // mask drawable + clipped body (+ its mask pass) = 3 indexed draws; hidden drawable skipped; 1 resolve triangle
    expect(count('drawElements')).toBe(3);
    expect(count('drawArrays')).toBe(1);
    expect(count('getContext')).toBe(0);
    handle.render({ renderer: { getContext: () => gl }, target: null, width: 512, height: 512, aspect: 0.8 });
    expect(count('createProgram')).toBe(3); // built once, reused by the second frame
    handle.dispose();
    for (const kind of ['VertexArray', 'Buffer', 'Texture', 'Framebuffer', 'Program']) {
      expect(count(`delete${kind}`), kind).toBe(count(`create${kind}`));
    }
  });

  it('a renderer without WebGL2 turns into a (silent) render failure instead of drawing', async () => {
    const { rt } = runtimeWith();
    const handle = await rt.load(chibiReq);
    expect(() => handle.render({ renderer: { getContext: () => null }, target: null, width: 512, height: 512 })).toThrow(Live2DRuntimeUnavailableError);
    handle.dispose();
  });

  it('portrait handle owns an overlay canvas + context, draws straight into it and frees the context', async () => {
    const { rt, portraitGl, canvas } = runtimeWith();
    const handle = await rt.load({ ...chibiReq, form: 'portrait', url: '/assets/live2d/qwen/chibi/model.model3.json' });
    expect(handle.canvas).toBe(canvas);
    handle.update(1 / 30, FRAME);
    handle.render({ renderer: null, target: null, width: 0, height: 0, aspect: 1 });
    expect(canvas.width).toBeGreaterThan(0);
    expect(portraitGl.count('drawElements')).toBe(3);
    expect(portraitGl.count('drawArrays')).toBe(0); // direct mode: no resolve pass
    handle.dispose();
    expect(portraitGl.count('loseContext')).toBe(1);
  });

  it('Core missing -> Live2DRuntimeUnavailableError once, then the runtime reports unsupported (no more probing)', async () => {
    const loadCore = vi.fn(async () => null);
    const { rt } = runtimeWith({ loadCore });
    expect(rt.isSupported()).toBe(true);
    await expect(rt.load(chibiReq)).rejects.toBeInstanceOf(Live2DRuntimeUnavailableError);
    expect(rt.isSupported()).toBe(false);
  });

  it('missing / HTML-fallback model files are "model missing"; bad model3 / rejected moc3 are plain load failures with no leaks', async () => {
    const base = '/assets/live2d/qwen/chibi/';
    const f404 = (async () => fakeResponse('', { ok: false })) as unknown as CubismFetch;
    await expect(runtimeWith({ fetchImpl: f404 }).rt.load(chibiReq)).rejects.toBeInstanceOf(Live2DModelMissingError);
    await expect(runtimeWith({ fetchImpl: modelFetch({ [`${base}model.model3.json`]: '<html>' }) }).rt.load(chibiReq)).rejects.toBeInstanceOf(Live2DModelMissingError);
    await expect(runtimeWith({ fetchImpl: modelFetch({ [`${base}qwen.moc3`]: '<html>' }) }).rt.load(chibiReq)).rejects.toBeInstanceOf(Live2DModelMissingError);
    await expect(runtimeWith({ fetchImpl: modelFetch({ [`${base}model.model3.json`]: { nope: true } }) }).rt.load(chibiReq)).rejects.toThrow('invalid model3.json');

    const bad = fakeCore(fakeModel(), false);
    const close = vi.fn();
    const r = runtimeWith({ loadCore: async () => bad, decodeImage: async () => ({ close }) as unknown as TexImageSource });
    await expect(r.rt.load(chibiReq)).rejects.toThrow('moc3 rejected');
    expect(close).toHaveBeenCalled(); // decoded textures released
  });

  it('lazy runtime: unsupported without WebGL2, imports the adapter only on the first load', async () => {
    const lazy = createLazyCubismRuntime({ loadCore: async () => null, fetchImpl: modelFetch() });
    expect(typeof WebGL2RenderingContext).toBe('undefined'); // jsdom
    expect(lazy.isSupported()).toBe(false);
    await expect(lazy.load(chibiReq)).rejects.toBeInstanceOf(Live2DRuntimeUnavailableError);
  });
});

// ---- through the manager ----------------------------------------------------------------------------------

describe('Live2DManager + CubismRuntime end to end (fake Core)', () => {
  const readyManifest = {
    version: 1,
    root: 'assets/live2d/',
    chibi: { renderSize: 512, lowSize: 384 },
    characters: Object.fromEntries(LIVE2D_CHARACTERS.map((id) => [id, { portrait: { model: `${id}/portrait/model.model3.json`, ready: id === 'qwen' }, chibi: { model: `${id}/chibi/model.model3.json`, ready: id === 'qwen' } }])),
  };
  const manifestFetch: FetchLike = async () => ({
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': 'application/json' }),
    text: async () => JSON.stringify(readyManifest),
  });

  function setup(rtOver: ConstructorParameters<typeof CubismRuntime>[0] = {}) {
    const { rt, core, fetchImpl, portraitGl, canvas } = runtimeWith(rtOver);
    const manager = new Live2DManager({
      runtime: rt,
      fetchImpl: manifestFetch,
      targetFactory: () => ({ texture: {}, dispose() {} }),
      renderInto: (_r, _t, draw) => draw(),
      policy: { avatarMode: 'live2d_chibi' },
    });
    return { manager, rt, core, fetchImpl, portraitGl, canvas };
  }

  it('qwen chibi: acquire -> tickChibi draws into the shared renderer\'s context and reports a frame', async () => {
    const { manager, core } = setup();
    const res = await manager.acquire('barista_01', 'chibi', { aspect: 0.8 });
    if (res.kind !== 'live2d') throw new Error(`expected a session, got ${res.reason}`);
    const { gl, count } = fakeGL();
    const renderer = { getContext: () => gl };
    res.session.setFace('happy');
    res.session.speak('你好呀');
    expect(manager.tickChibi(1000, renderer as never)).toBe(1);
    expect(res.session.hasFrame).toBe(true);
    expect(core.model.updates).toBe(1);
    expect(count('drawElements')).toBe(3);
    res.session.release();
    expect(core.model.released).toBe(true);
    expect(core.moc.release).toHaveBeenCalled();
    expect(manager.poolStats().inUse).toBe(0);
    manager.dispose();
  });

  it('characters whose model is not ready never reach the runtime (no model request at all)', async () => {
    const { manager, fetchImpl } = setup();
    expect(await manager.acquire('claude-a', 'chibi')).toEqual({ kind: 'fallback', reason: 'not-ready' });
    expect(fetchImpl.hits).toEqual([]);
    manager.dispose();
  });

  it('no Core: silent fallback (no-runtime), no console output, and later requests are blocked up front', async () => {
    const spies = (['warn', 'error', 'log', 'info'] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => {}));
    const { manager, rt } = setup({ loadCore: async () => null });
    expect(await manager.acquire('qwen', 'chibi')).toEqual({ kind: 'fallback', reason: 'no-runtime' });
    expect(rt.isSupported()).toBe(false);
    expect(manager.canTry('chibi')).toBe(false);
    expect(await manager.acquire('qwen', 'portrait')).toEqual({ kind: 'fallback', reason: 'no-runtime' });
    for (const s of spies) {
      expect(s).not.toHaveBeenCalled();
      s.mockRestore();
    }
    manager.dispose();
  });

  it('a GL failure mid-run closes the session with a silent render-failed fallback', async () => {
    const { manager } = setup();
    const res = await manager.acquire('qwen', 'chibi');
    if (res.kind !== 'live2d') throw new Error('expected a session');
    const lost = vi.fn();
    res.session.onFallback(lost);
    const { gl } = fakeGL();
    (gl as unknown as { isContextLost: () => boolean }).isContextLost = () => true;
    // a Proxy keeps returning functions for unknown props, so wrap it to flag the loss
    const lostGl = new Proxy(gl, { get: (t, p) => (p === 'isContextLost' ? () => true : (t as never)[p]) });
    manager.tickChibi(1000, { getContext: () => lostGl } as never);
    expect(lost).toHaveBeenCalledWith('render-failed');
    expect(manager.sessionCount()).toBe(0);
    manager.dispose();
  });

  it('portrait: the overlay canvas is mounted into the host and removed on release', async () => {
    const { manager, canvas } = setup();
    const host = fakeHost();
    const res = await manager.acquire('qwen', 'portrait', { host });
    if (res.kind !== 'live2d') throw new Error('expected a session');
    expect(host.contains(canvas)).toBe(true);
    expect(manager.tickPortrait(1000)).toBe(1);
    res.session.release();
    expect(host.contains(canvas)).toBe(false);
    manager.dispose();
  });
});

describe('Live2DChibiBinding', () => {
  it('re-applies the remembered face / mood to a session that arrives later and reports activation', async () => {
    const { rt } = runtimeWith();
    const manager = new Live2DManager({
      runtime: rt,
      fetchImpl: async () => ({ ok: true, status: 200, headers: new Headers({ 'content-type': 'application/json' }), text: async () => JSON.stringify({ version: 1, root: 'assets/live2d/', characters: { qwen: { chibi: { model: 'qwen/chibi/model.model3.json', ready: true } } } }) }),
      targetFactory: () => ({ texture: { id: 'rt' }, dispose() {} }),
      renderInto: (_r, _t, draw) => draw(),
      policy: { avatarMode: 'live2d_chibi' },
    });
    const material = { map: 'sprite' as unknown, needsUpdate: false };
    const changes: boolean[] = [];
    const binding = new Live2DChibiBinding('qwen', material, manager, { aspect: 0.8, onActiveChange: (a) => changes.push(a) });
    binding.setFace('smug'); // before the session exists
    binding.setMood(30);
    await vi.waitFor(() => expect(manager.sessionCount('chibi')).toBe(1));
    expect(binding.active).toBe(false);
    binding.update();
    expect(material.map).toBe('sprite'); // no frame yet: sprite stays
    const { gl } = fakeGL();
    manager.tickChibi(1000, { getContext: () => gl } as never);
    binding.update();
    expect(material.map).toEqual({ id: 'rt' });
    expect(changes).toEqual([true]);
    binding.dispose();
    expect(material.map).toBe('sprite');
    expect(changes).toEqual([true, false]);
    expect(manager.sessionCount()).toBe(0);
    manager.dispose();
  });
});

// ---- audio ------------------------------------------------------------------------------------------------

function fakeAudioEnv(playResult: 'ok' | 'reject' = 'ok') {
  const listeners = new Map<string, Array<() => void>>();
  const el = {
    crossOrigin: '',
    preload: '',
    volume: 1,
    muted: false,
    src: '',
    addEventListener: (t: string, cb: () => void) => listeners.set(t, [...(listeners.get(t) ?? []), cb]),
    removeEventListener: (t: string, cb: () => void) => listeners.set(t, (listeners.get(t) ?? []).filter((c) => c !== cb)),
    play: vi.fn(async () => {
      if (playResult === 'reject') throw new DOMException('blocked', 'NotAllowedError');
    }),
    pause: vi.fn(),
    removeAttribute: vi.fn(),
    emit: (t: string) => (listeners.get(t) ?? []).forEach((cb) => cb()),
  };
  const analyser = { fftSize: 0, smoothingTimeConstant: 0, connect: vi.fn(), disconnect: vi.fn(), getByteTimeDomainData: vi.fn() };
  const source = { connect: vi.fn(), disconnect: vi.fn() };
  const ctx = {
    state: 'running',
    destination: {},
    resume: vi.fn(async () => {}),
    createAnalyser: () => analyser,
    createMediaElementSource: vi.fn(() => source),
    createMediaStreamSource: vi.fn(() => source),
  };
  const deps = { createContext: () => ctx as unknown as AudioContext, createAudio: () => el as unknown as HTMLAudioElement };
  return { el, ctx, analyser, deps };
}

describe('audio_url -> AnalyserNode lip sync plumbing', () => {
  beforeEach(() => resetAudioContextForTests());
  afterEach(() => resetAudioContextForTests());

  it('accepts http(s) / blob / data:audio / relative URLs only', () => {
    for (const u of ['https://tts.example/a.mp3', 'http://x/a.wav', 'blob:abc', 'data:audio/wav;base64,AAA', '/media/a.mp3', 'a/b.mp3']) expect(isSafeAudioUrl(u), u).toBe(true);
    for (const u of ['javascript:alert(1)', 'data:text/html,hi', 'file:///c:/a.mp3', '', '   ', null, undefined, 3]) expect(isSafeAudioUrl(u), String(u)).toBe(false);
  });

  it('builds element -> analyser -> destination for an audio_url and a muted/CORS-safe element', () => {
    const env = fakeAudioEnv();
    const lip = analyserFromUrl('https://tts.example/a.mp3', { ...env.deps, volume: 0.5 })!;
    expect(lip.analyser).toBe(env.analyser);
    expect(env.el.crossOrigin).toBe('anonymous');
    expect(env.el.volume).toBe(0.5);
    expect(env.el.src).toBe('https://tts.example/a.mp3');
    expect(env.analyser.connect).toHaveBeenCalledWith(env.ctx.destination);
    lip.dispose();
    expect(env.el.removeAttribute).toHaveBeenCalledWith('src');
    expect(analyserFromUrl('javascript:alert(1)', env.deps)).toBeNull();
  });

  it('speakWithAudio: the mouth follows the analyser while audio plays and stops when it ends', async () => {
    const env = fakeAudioEnv();
    const target: LipSyncTarget = { speak: vi.fn(), stopSpeaking: vi.fn() };
    const lip = speakWithAudio(target, '你好', 'https://tts.example/a.mp3', env.deps)!;
    expect(target.speak).toHaveBeenCalledWith('你好', env.analyser);
    await vi.waitFor(() => expect(env.el.play).toHaveBeenCalled());
    env.el.emit('ended');
    expect(target.stopSpeaking).toHaveBeenCalledTimes(1);
    lip.dispose();
  });

  it('autoplay refused / no URL / unsafe URL -> text-rhythm lip sync, nothing thrown', async () => {
    const env = fakeAudioEnv('reject');
    const target: LipSyncTarget = { speak: vi.fn(), stopSpeaking: vi.fn() };
    speakWithAudio(target, '你好', 'https://tts.example/a.mp3', env.deps);
    await vi.waitFor(() => expect(target.speak).toHaveBeenLastCalledWith('你好'));
    expect(target.speak).toHaveBeenCalledTimes(2);

    const t2: LipSyncTarget = { speak: vi.fn() };
    expect(speakWithAudio(t2, 'a', null)).toBeNull();
    expect(speakWithAudio(t2, 'b', 'javascript:1')).toBeNull();
    expect(t2.speak).toHaveBeenNthCalledWith(1, 'a');
    expect(t2.speak).toHaveBeenNthCalledWith(2, 'b');
  });

  it('the analyser drives ParamMouthOpenY through the driver (RMS), and releases to the text path afterwards', () => {
    const d = new Live2DParamDriver({ random: () => 0.5 });
    const loud = { fftSize: 8, getByteTimeDomainData: (buf: Uint8Array) => buf.fill(200) };
    d.speak('x', loud as unknown as AnalyserNode);
    let mouth = 0;
    for (let i = 0; i < 10; i++) mouth = d.step(1 / 30).mouthOpenY;
    expect(mouth).toBeGreaterThan(0.5);
    d.stopSpeaking();
    for (let i = 0; i < 30; i++) mouth = d.step(1 / 30).mouthOpenY;
    expect(mouth).toBe(0);
  });
});
