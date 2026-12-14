/**
 * Minimal typing of Live2D's `Live2DCubismCore` (the closed-source `live2dcubismcore.min.js` the user vendors into
 * public/vendor/live2d/). Only what our WebGL renderer needs: parameters, parts, drawables, canvas info.
 * Nothing here ships or downloads the Core: it is looked up on `globalThis` or injected from an optional script.
 */
export interface CubismCoreModel {
  parameters: {
    count: number;
    ids: string[];
    values: Float32Array;
    minimumValues: Float32Array;
    maximumValues: Float32Array;
    defaultValues: Float32Array;
  };
  parts: { count: number; ids: string[]; opacities: Float32Array };
  drawables: {
    count: number;
    ids: string[];
    constantFlags: Uint8Array;
    dynamicFlags: Uint8Array;
    textureIndices: Int32Array;
    /** index in draw order (sortedIndex[renderOrders[i]] = i) */
    renderOrders: Int32Array;
    opacities: Float32Array;
    maskCounts: Int32Array;
    masks: Int32Array[];
    vertexCounts: Int32Array;
    vertexPositions: Float32Array[];
    vertexUvs: Float32Array[];
    indexCounts: Int32Array;
    indices: Uint16Array[];
    resetDynamicFlags(): void;
  };
  canvasinfo: { CanvasWidth: number; CanvasHeight: number; CanvasOriginX: number; CanvasOriginY: number; PixelsPerUnit: number };
  update(): void;
  release(): void;
}

export interface CubismCoreApi {
  Moc: { fromArrayBuffer(buffer: ArrayBuffer): { release?(): void } | null };
  Model: { fromMoc(moc: unknown): CubismCoreModel | null };
}

/** Core drawable flag bits (csmFlags in the Cubism Core headers) */
export const ConstantFlag = { BlendAdditive: 1, BlendMultiplicative: 2, IsDoubleSided: 4, IsInvertedMask: 8 } as const;
export const DynamicFlag = {
  IsVisible: 1,
  VisibilityDidChange: 2,
  OpacityDidChange: 4,
  DrawOrderDidChange: 8,
  RenderOrderDidChange: 16,
  VertexPositionsDidChange: 32,
} as const;

/** Where the optional Core script lives (public path, resolved through assetUrl by the caller). */
export const DEFAULT_CORE_PATH = '/vendor/live2d/live2dcubismcore.min.js';

type CoreHost = { Live2DCubismCore?: unknown };

function asCore(v: unknown): CubismCoreApi | null {
  const c = v as Partial<CubismCoreApi> | undefined;
  return c && c.Moc && typeof c.Moc.fromArrayBuffer === 'function' && c.Model && typeof c.Model.fromMoc === 'function' ? (c as CubismCoreApi) : null;
}

/** The Core if some script already defined it (e.g. a <script> tag the user added), else null. */
export function getLoadedCore(host: CoreHost = globalThis as CoreHost): CubismCoreApi | null {
  return asCore(host.Live2DCubismCore);
}

export interface CoreLoaderDeps {
  /** HEAD-probe before touching the DOM so a missing file never produces a script error (default: fetch) */
  probe?: (url: string) => Promise<boolean>;
  /** injects the script and resolves once it ran (default: a <script> element) */
  injectScript?: (url: string) => Promise<void>;
  host?: CoreHost;
  timeoutMs?: number;
}

/** Probe: the URL answers 200 with something that is not the SPA fallback HTML. Skipped under file:// (WE). */
async function defaultProbe(url: string): Promise<boolean> {
  if (typeof location !== 'undefined' && location.protocol === 'file:') return true;
  try {
    const res = await fetch(url, { method: 'HEAD' });
    if (!res.ok) return false;
    const type = res.headers.get('content-type') ?? '';
    return !/html/i.test(type);
  } catch {
    return false;
  }
}

function defaultInject(url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (typeof document === 'undefined') return reject(new Error('no document'));
    const el = document.createElement('script');
    el.src = url;
    el.async = true;
    el.onload = () => resolve();
    el.onerror = () => {
      el.remove();
      reject(new Error('core script failed'));
    };
    document.head.appendChild(el);
  });
}

const cache = new Map<string, Promise<CubismCoreApi | null>>();

/**
 * Lazily provides `Live2DCubismCore`: the existing global, else the optional external script. Resolves to null
 * (never rejects, never logs) when the Core is not there: the caller treats that as "no runtime".
 * The result is memoised per URL so a missing Core is probed exactly once.
 */
export function loadCubismCore(url: string, deps: CoreLoaderDeps = {}): Promise<CubismCoreApi | null> {
  const host = deps.host ?? (globalThis as CoreHost);
  const loaded = getLoadedCore(host);
  if (loaded) return Promise.resolve(loaded);
  const hit = cache.get(url);
  if (hit && !deps.host) return hit;

  const run = (async () => {
    const probe = deps.probe ?? defaultProbe;
    const inject = deps.injectScript ?? defaultInject;
    if (!(await probe(url))) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        inject(url),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('core timeout')), deps.timeoutMs ?? 15000);
        }),
      ]);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
    return getLoadedCore(host);
  })();
  if (!deps.host) cache.set(url, run);
  return run;
}

export function resetCubismCoreCacheForTests(): void {
  cache.clear();
}
