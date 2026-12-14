import type { FaceType } from '@/api/types';
import { assetUrl } from '@/utils/asset-url';
import { AssetCache, imageBytes } from './asset-cache';
import { DEFAULT_CORE_PATH, loadCubismCore, type CubismCoreApi, type CubismCoreModel } from './cubism-core';
import { CubismGLRenderer } from './cubism-gl';
import { joinModelUrl, parseModel3 } from './cubism-model3';
import {
  ExpressionMixer,
  ParamTable,
  frameToParamEntries,
  parseExp3,
  pickExpressionName,
  presetExpression,
  type ExpressionDef,
} from './cubism-params';
import { CubismPhysics, parsePhysics3 } from './cubism-physics';
import { Live2DModelMissingError, Live2DRuntimeUnavailableError } from './errors';
import type { Live2DLoadRequest, Live2DModelHandle, Live2DParamFrame, Live2DRenderSlot, Live2DRuntime, Live2DView } from './types';

type FetchResponse = { ok: boolean; status: number; headers: { get(name: string): string | null }; json(): Promise<unknown>; arrayBuffer(): Promise<ArrayBuffer>; blob(): Promise<Blob> };
export type CubismFetch = (url: string, init?: { signal?: AbortSignal }) => Promise<FetchResponse>;

/** the "happy" flash a tap triggers (seconds) */
const TAP_SEC = 1.4;
const PORTRAIT_MAX_PX = 1024;

interface GLHost {
  getContext(): unknown;
}

function isWebGL2(gl: unknown): gl is WebGL2RenderingContext {
  return !!gl && typeof (gl as WebGL2RenderingContext).createVertexArray === 'function' && typeof (gl as WebGL2RenderingContext).drawElements === 'function';
}

export interface CubismHandleInit {
  model: CubismCoreModel;
  moc: { release?(): void };
  textures: TexImageSource[];
  expressions: ExpressionDef[];
  /** portrait: an overlay canvas that owns its own WebGL2 context (the DOM cannot show a shared one) */
  portrait?: { canvas: HTMLCanvasElement; gl: WebGL2RenderingContext } | null;
  /** physics3 simulation, stepped in update() (hair / clothes sway) */
  physics?: CubismPhysics | null;
  /** manifest framing passed to the renderer */
  view?: Live2DView | null;
  /** false when the textures belong to the runtime's asset cache (shared: never closed by the handle) */
  ownsTextures?: boolean;
}

/**
 * One Cubism model: parameter driving (driver frame + expressions -> standard params), physics, `model.update()`,
 * and drawing through CubismGLRenderer. Chibi handles draw into the town renderer's own context / bound target
 * (no extra WebGL context); portrait handles draw into their overlay canvas.
 */
export class CubismModelHandle implements Live2DModelHandle {
  readonly canvas: HTMLCanvasElement | null;
  private readonly table: ParamTable;
  private readonly mixer = new ExpressionMixer();
  private readonly expressions = new Map<string, ExpressionDef>();
  private renderer: CubismGLRenderer | null = null;
  private rendererGl: unknown = null;
  private baseFace: FaceType = 'neutral';
  private tapLeft = 0;
  private disposed = false;

  constructor(private readonly init: CubismHandleInit) {
    const { model } = init;
    const p = model.parameters;
    this.table = new ParamTable(p.values, p.minimumValues, p.maximumValues, p.defaultValues, p.ids.slice(0, p.count));
    for (const e of init.expressions) this.expressions.set(e.name, e);
    this.canvas = init.portrait?.canvas ?? null;
    if (init.portrait) {
      // overlay canvases are fully built up front (their GL context already exists)
      this.renderer = new CubismGLRenderer(init.portrait.gl, model, init.textures, 'direct');
      this.rendererGl = init.portrait.gl;
    }
    this.applyFace('neutral');
  }

  /** true when the model ships a physics3 file the runtime could use */
  get hasPhysics(): boolean {
    return !!this.init.physics;
  }

  private applyFace(face: FaceType): void {
    const name = pickExpressionName(face, [...this.expressions.keys()]);
    this.mixer.select((name && this.expressions.get(name)) || presetExpression(face));
  }

  setExpression(face: FaceType): void {
    if (face === this.baseFace) return;
    this.baseFace = face;
    if (this.tapLeft <= 0) this.applyFace(face);
  }

  tap(_zone: 'head' | 'body'): void {
    this.tapLeft = TAP_SEC;
    this.applyFace('happy');
  }

  update(dt: number, f: Live2DParamFrame): void {
    if (this.disposed) return;
    if (this.tapLeft > 0) {
      this.tapLeft -= dt;
      if (this.tapLeft <= 0) this.applyFace(this.baseFace);
    }
    this.table.resetToDefaults();
    this.table.apply(frameToParamEntries(f));
    this.mixer.step(dt);
    this.mixer.apply(this.table);
    // physics reads the head / body angles just written and drives the hair / clothes params on top. It only
    // advances here, i.e. while the model is drawn: static mode, hidden tab, closed drawer = paused.
    if (this.init.physics) {
      const p = this.init.model.parameters;
      this.init.physics.evaluate(p, dt);
    }
    this.init.model.update();
    this.init.model.drawables.resetDynamicFlags();
  }

  render(slot: Live2DRenderSlot): void {
    if (this.disposed) return;
    const portrait = this.init.portrait;
    const view = this.init.view ?? null;
    if (portrait) {
      const c = portrait.canvas;
      const dpr = Math.min(2, typeof devicePixelRatio === 'number' ? devicePixelRatio || 1 : 1);
      const w = Math.min(PORTRAIT_MAX_PX, Math.round((c.clientWidth || 0) * dpr));
      const h = Math.min(PORTRAIT_MAX_PX, Math.round((c.clientHeight || 0) * dpr));
      if (w < 2 || h < 2) return; // host not laid out (drawer closing): nothing to draw
      if (c.width !== w || c.height !== h) {
        c.width = w;
        c.height = h;
      }
      portrait.gl.viewport(0, 0, w, h);
      portrait.gl.clearColor(0, 0, 0, 0);
      portrait.gl.clear(portrait.gl.COLOR_BUFFER_BIT);
      this.renderer!.render(w, h, w / h, 'bottom', view);
      return;
    }
    const gl = (slot.renderer as GLHost | null)?.getContext?.();
    if (!isWebGL2(gl)) throw new Live2DRuntimeUnavailableError('shared renderer has no WebGL2 context');
    if (this.rendererGl !== gl) {
      this.renderer?.dispose();
      this.renderer = new CubismGLRenderer(gl, this.init.model, this.init.textures, 'resolve');
      this.rendererGl = gl;
    }
    this.renderer!.render(slot.width, slot.height, slot.aspect ?? 1, 'bottom', view);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    try {
      this.renderer?.dispose();
    } catch {
      // context already gone
    }
    this.renderer = null;
    const portrait = this.init.portrait;
    if (portrait) {
      // an overlay canvas owns its context: release it right away instead of waiting for GC
      portrait.gl.getExtension('WEBGL_lose_context')?.loseContext();
      portrait.canvas.remove();
    }
    if (this.init.ownsTextures !== false) for (const t of this.init.textures) (t as ImageBitmap).close?.();
    this.init.model.release();
    this.init.moc.release?.();
  }
}

export interface CubismRuntimeDeps {
  /** Core script URL (default public/vendor/live2d/live2dcubismcore.min.js through assetUrl) */
  coreUrl?: string;
  fetchImpl?: CubismFetch;
  loadCore?: () => Promise<CubismCoreApi | null>;
  decodeImage?: (blob: Blob) => Promise<TexImageSource>;
  createPortraitContext?: () => { canvas: HTMLCanvasElement; gl: WebGL2RenderingContext } | null;
  /**
   * Downloaded / decoded files shared across loads for the page's lifetime (reopening a drawer refetches nothing).
   * Default: a 96 MB LRU cache. `null` disables caching (every load downloads + decodes again).
   */
  assetCache?: AssetCache | null;
}

function defaultDecode(blob: Blob): Promise<TexImageSource> {
  if (typeof createImageBitmap !== 'function') return Promise.reject(new Error('createImageBitmap unavailable'));
  return createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
}

function defaultPortraitContext(): { canvas: HTMLCanvasElement; gl: WebGL2RenderingContext } | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.className = 'live2d-canvas';
  canvas.style.cssText = 'display:block;width:100%;height:100%;pointer-events:none';
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true, preserveDrawingBuffer: false });
  return gl ? { canvas, gl } : null;
}

/** rough size of parsed JSON for the cache budget (files are small: an estimate is enough) */
const JSON_BYTES = 16 * 1024;

/**
 * The real Cubism 4/5 backend. Needs `Live2DCubismCore` (user-vendored, optional script) and WebGL2; if either is
 * missing, load() throws Live2DRuntimeUnavailableError and the manager keeps the WebP / billboard art, silently.
 */
export class CubismRuntime implements Live2DRuntime {
  readonly name = 'cubism-webgl2';
  private unavailable = false;
  private readonly fetchImpl: CubismFetch;
  readonly cache: AssetCache | null;

  constructor(private readonly deps: CubismRuntimeDeps = {}) {
    this.fetchImpl = deps.fetchImpl ?? ((url, init) => fetch(url, init) as unknown as Promise<FetchResponse>);
    this.cache = deps.assetCache === undefined ? new AssetCache() : deps.assetCache;
  }

  isSupported(): boolean {
    return !this.unavailable && (this.deps.loadCore !== undefined || typeof WebGL2RenderingContext !== 'undefined');
  }

  private async get(url: string, signal?: AbortSignal): Promise<FetchResponse> {
    let res: FetchResponse;
    try {
      res = await this.fetchImpl(url, { signal });
    } catch (e) {
      if (signal?.aborted) throw e;
      throw new Live2DModelMissingError(`fetch failed: ${url}`);
    }
    const type = res.headers.get('content-type') ?? '';
    // the SPA fallback answers a missing file with 200 + index.html
    if (!res.ok || /text\/html/i.test(type)) throw new Live2DModelMissingError(`missing: ${url}`);
    return res;
  }

  /** through the asset cache when there is one (the loader never sees an aborted signal of a later caller) */
  private cached<T>(key: string, load: () => Promise<{ value: T; bytes: number }>): Promise<T> {
    return this.cache ? this.cache.get(key, load) : load().then((r) => r.value);
  }

  private getJson(url: string, signal?: AbortSignal): Promise<unknown> {
    return this.cached(`json:${url}`, async () => ({ value: await (await this.get(url, this.cache ? undefined : signal)).json(), bytes: JSON_BYTES }));
  }

  private getBytes(url: string, signal?: AbortSignal): Promise<ArrayBuffer> {
    return this.cached(`bin:${url}`, async () => {
      const buf = await (await this.get(url, this.cache ? undefined : signal)).arrayBuffer();
      return { value: buf, bytes: buf.byteLength };
    });
  }

  private getImage(url: string, signal?: AbortSignal): Promise<TexImageSource> {
    const decode = this.deps.decodeImage ?? defaultDecode;
    return this.cached(`img:${url}`, async () => {
      const img = await decode(await (await this.get(url, this.cache ? undefined : signal)).blob());
      return { value: img, bytes: imageBytes(img) };
    });
  }

  async load(req: Live2DLoadRequest): Promise<Live2DModelHandle> {
    const core = await (this.deps.loadCore ?? (() => loadCubismCore(this.deps.coreUrl ?? assetUrl(DEFAULT_CORE_PATH))))();
    if (!core) {
      this.unavailable = true; // stop probing: the Core is simply not installed
      throw new Live2DRuntimeUnavailableError('Live2DCubismCore not found');
    }
    const aborted = () => {
      if (req.signal?.aborted) throw new Error('aborted');
    };

    const modelJson = await this.getJson(req.url, req.signal).catch((e) => {
      if (e instanceof Live2DModelMissingError) throw e;
      return null; // unparsable JSON -> "invalid model3.json" below
    });
    const refs = parseModel3(modelJson);
    if (!refs) {
      this.cache?.delete(`json:${req.url}`);
      throw new Error('invalid model3.json');
    }
    aborted();

    const textureUrls = refs.textures.map((t) => joinModelUrl(req.url, t));
    const textures: TexImageSource[] = [];
    let moc: { release?(): void } | null = null;
    let model: CubismCoreModel | null = null;
    try {
      const [mocBuf, images, exps, physicsRaw] = await Promise.all([
        this.getBytes(joinModelUrl(req.url, refs.moc), req.signal),
        Promise.all(textureUrls.map((u) => this.getImage(u, req.signal))),
        Promise.all(
          refs.expressions.map(async (e) => {
            try {
              return parseExp3(e.name, await this.getJson(joinModelUrl(req.url, e.file), req.signal));
            } catch {
              return null; // a broken expression file only loses that expression
            }
          }),
        ),
        // physics is optional: a missing / broken physics3 file just means no sway
        refs.physics ? this.getJson(joinModelUrl(req.url, refs.physics), req.signal).catch(() => null) : Promise.resolve(null),
      ]);
      textures.push(...images);
      aborted();

      moc = core.Moc.fromArrayBuffer(mocBuf);
      if (!moc) throw new Error('moc3 rejected by Core (version too new?)');
      model = core.Model.fromMoc(moc);
      if (!model) throw new Error('model creation failed');

      let portrait: CubismHandleInit['portrait'] = null;
      if (req.form === 'portrait') {
        portrait = (this.deps.createPortraitContext ?? defaultPortraitContext)();
        if (!portrait) {
          this.unavailable = true;
          throw new Live2DRuntimeUnavailableError('WebGL2 unavailable');
        }
      }
      const rig = parsePhysics3(physicsRaw);
      const p = model.parameters;
      return new CubismModelHandle({
        model,
        moc,
        textures,
        expressions: exps.filter((e): e is ExpressionDef => !!e),
        portrait,
        physics: rig ? new CubismPhysics(rig, p.ids.slice(0, p.count)) : null,
        view: req.view ?? null,
        ownsTextures: !this.cache,
      });
    } catch (e) {
      model?.release();
      moc?.release?.();
      // a model that cannot be built is not worth keeping: drop its files from the cache and free the bitmaps
      if (this.cache) {
        this.cache.delete(`bin:${joinModelUrl(req.url, refs.moc)}`);
        for (const u of textureUrls) this.cache.delete(`img:${u}`);
      }
      for (const t of textures) (t as ImageBitmap).close?.();
      throw e;
    }
  }
}
