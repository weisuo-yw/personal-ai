import type { FaceType } from '@/api/types';
import { computeTargetFps } from '@/scene/render-budget';
import type { PerfProfile } from '@/stores/world';
import { isWallpaperMode } from '@/utils/app-mode';
import { Live2DParamDriver } from './driver';
import { Live2DModelMissingError, Live2DRuntimeUnavailableError } from './errors';
import { createLazyCubismRuntime } from './lazy-runtime';
import { fetchLive2DManifest, getModelEntry, resolveModelUrl, type FetchLike, type Live2DManifest } from './manifest';
import { DEFAULT_LIVE2D_PREFS, loadLive2DPrefs, prefersReducedMotion, saveLive2DPrefs, type Live2DPrefs } from './prefs';
import { RenderTargetPool, type RenderTargetLease } from './render-target-pool';
import { createChibiRenderTarget, renderIntoTarget, type RendererLike } from './three-target';
import {
  normalizeCharacterId,
  type AvatarMode,
  type Live2DCharacterId,
  type Live2DFallbackReason,
  type Live2DForm,
  type Live2DModelHandle,
  type Live2DQuality,
  type Live2DRuntime,
} from './types';

export { Live2DModelMissingError, Live2DRuntimeUnavailableError };

/** Mirrors RenderBudgetController's inputs so Live2D follows the same FPS / power policy as the scene. */
export interface Live2DPolicy {
  wallpaper: boolean;
  profile: PerfProfile;
  pureMode: boolean;
  hidden: boolean;
  fpsCap: number;
  /** wallpaper render_scale (0.5..1) */
  renderScale: number;
  quality: Live2DQuality;
  /** "pure static" mode (settings switch / ?live2d=off): never use Live2D */
  staticMode: boolean;
  avatarMode: AvatarMode;
  /**
   * OS prefers-reduced-motion. Only the 3D-scene chibis respect it; the drawer portrait keeps playing (the user
   * chose that: Windows "animation effects" off must not freeze the portrait). Explicit ?live2d=on clears it.
   */
  reducedMotion?: boolean;
}

export const DEFAULT_LIVE2D_POLICY: Live2DPolicy = {
  wallpaper: false,
  profile: 'standard',
  pureMode: false,
  hidden: false,
  fpsCap: 30,
  renderScale: 0.85,
  quality: DEFAULT_LIVE2D_PREFS.quality,
  staticMode: false,
  avatarMode: DEFAULT_LIVE2D_PREFS.avatarMode,
  reducedMotion: false,
};

/** Cheap, synchronous gate evaluated before any network / GPU work. null = Live2D allowed. */
export function policyBlocks(p: Live2DPolicy, form: Live2DForm): Live2DFallbackReason | null {
  if (p.staticMode) return 'static-mode';
  if (form === 'chibi' && p.reducedMotion) return 'static-mode';
  if (p.profile === 'eco' || (p.wallpaper && p.quality === 'eco')) return 'low-power';
  if (form === 'chibi' && p.avatarMode !== 'live2d_chibi') return 'mode-off';
  return null;
}

/** Live2D chibis never animate faster than this, even when the scene runs at 120 / 144 Hz (texture redraw cost x4). */
export const LIVE2D_MAX_FPS = 60;

/** Render FPS for Live2D: the scene's budget (wallpaper fps_cap, eco 15, hidden 0), at most LIVE2D_MAX_FPS. */
export function live2dTargetFps(p: Live2DPolicy): number {
  const fps = computeTargetFps({ profile: p.profile, pureMode: p.pureMode, hidden: p.hidden, fpsCap: p.fpsCap, wallpaper: p.wallpaper, isActive: true });
  return Math.min(LIVE2D_MAX_FPS, fps);
}

/** 512 on the desk; the wallpaper (and the "standard" tier) drops to 384 unless quality is "high". */
export function chibiRenderSize(p: Live2DPolicy, m: Pick<Live2DManifest, 'chibiSize' | 'chibiLowSize'>): number {
  if (p.wallpaper) return p.quality === 'high' ? m.chibiSize : m.chibiLowSize;
  return p.quality === 'eco' ? m.chibiLowSize : m.chibiSize;
}

export interface Live2DSession {
  readonly key: string;
  readonly characterId: Live2DCharacterId;
  readonly form: Live2DForm;
  /** chibi: the shared-pool render-target texture to map onto a billboard (a THREE.Texture) */
  readonly texture: unknown | null;
  /** portrait: the runtime's overlay canvas (already mounted into the host) */
  readonly canvas: HTMLCanvasElement | null;
  /** true once at least one frame has been rendered (a binding swaps textures only after this) */
  readonly hasFrame: boolean;
  readonly active: boolean;
  setFace(face: FaceType): void;
  setMood(mood: number): void;
  speak(text: string, audioNode?: AnalyserNode | null): void;
  /** ends text / audio lip sync right away (audio finished, line cut off) */
  stopSpeaking(): void;
  lookAt(nx: number, ny: number): void;
  tap(zone: 'head' | 'body'): void;
  /** false = off-screen / occluded: 0 fps, physics asleep */
  setVisible(visible: boolean): void;
  setPriority(priority: number): void;
  /** called once when the session is lost for any reason except the owner's own release() */
  onFallback(cb: (reason: Live2DFallbackReason) => void): void;
  release(): void;
}

export type Live2DAcquireResult = { kind: 'live2d'; session: Live2DSession } | { kind: 'fallback'; reason: Live2DFallbackReason };

type ManagedTarget = { texture: unknown; dispose(): void };

export interface Live2DManagerOptions {
  runtime?: Live2DRuntime | null;
  fetchImpl?: FetchLike;
  manifestUrl?: string;
  policy?: Partial<Live2DPolicy>;
  /** GPU target factory (default: three.js 512/384 RGBA target) */
  targetFactory?: (size: number) => ManagedTarget;
  /** binds a target, clears it, draws, restores renderer state */
  renderInto?: (renderer: RendererLike, target: unknown, draw: () => void) => void;
  maxChibiTargets?: number;
  storage?: { getItem(k: string): string | null; setItem(k: string, v: string): void } | null;
}

class SessionImpl implements Live2DSession {
  readonly driver = new Live2DParamDriver();
  texture: unknown | null = null;
  canvas: HTMLCanvasElement | null;
  hasFrame = false;
  active = true;
  visible = true;
  priority = 0;
  nextDue = 0;
  lastUpdate = 0;
  /** w/h of the quad this chibi is shown on (1 = square card); lets the runtime fit the model without stretch */
  aspect = 1;
  lease: RenderTargetLease<ManagedTarget> | null = null;
  private fallbackCbs: Array<(r: Live2DFallbackReason) => void> = [];

  constructor(
    readonly key: string,
    readonly characterId: Live2DCharacterId,
    readonly form: Live2DForm,
    readonly handle: Live2DModelHandle,
    private readonly closeFn: (s: SessionImpl, reason: Live2DFallbackReason | null) => void,
  ) {
    this.canvas = handle.canvas ?? null;
  }

  setFace(face: FaceType): void {
    this.driver.setFace(face);
    if (this.active) this.handle.setExpression(face);
  }
  setMood(mood: number): void {
    this.driver.setMood(mood);
  }
  speak(text: string, audioNode?: AnalyserNode | null): void {
    this.driver.speak(text, audioNode ?? undefined);
  }
  stopSpeaking(): void {
    this.driver.stopSpeaking();
  }
  lookAt(nx: number, ny: number): void {
    this.driver.lookAt(nx, ny);
  }
  tap(zone: 'head' | 'body'): void {
    if (this.active) this.handle.tap?.(zone);
  }
  setVisible(v: boolean): void {
    this.visible = v;
  }
  setPriority(p: number): void {
    this.priority = p;
  }
  onFallback(cb: (reason: Live2DFallbackReason) => void): void {
    this.fallbackCbs.push(cb);
  }
  release(): void {
    this.closeFn(this, null);
  }
  /** manager-internal: notify owners (each callback isolated) */
  notify(reason: Live2DFallbackReason): void {
    const cbs = this.fallbackCbs;
    this.fallbackCbs = [];
    for (const cb of cbs) {
      try {
        cb(reason);
      } catch {
        // a misbehaving owner must not break the queue
      }
    }
  }
}

const fallback = (reason: Live2DFallbackReason): Live2DAcquireResult => ({ kind: 'fallback', reason });

/**
 * One manager for every Live2D surface in the app:
 *  - chibi (3D town): each visible character leases a render target from ONE pool and is drawn into it with the
 *    town's own WebGLRenderer (no extra WebGL context, no GPU->CPU readback); the target texture is mapped onto
 *    the existing billboard plane.
 *  - portrait (2D drawers): a single overlay session at a time (a new drawer preempts the old one).
 * Rendering is queued: `tickChibi` / `tickPortrait` draw at most a few due sessions per call, at the scene's
 * own FPS budget. Anything unavailable (no runtime, no manifest, model not ready, low power, static mode, errors)
 * resolves to a *silent* fallback so the caller keeps showing the WebP portrait / CanvasBillboard.
 */
export class Live2DManager {
  private runtime: Live2DRuntime | null;
  private readonly fetchImpl: FetchLike;
  private readonly manifestUrl: string | undefined;
  private policy: Live2DPolicy;
  private manifestPromise: Promise<Live2DManifest | null> | null = null;
  private readonly pool: RenderTargetPool<ManagedTarget>;
  private readonly renderIntoFn: NonNullable<Live2DManagerOptions['renderInto']>;
  private readonly sessions = new Map<string, SessionImpl>();
  private readonly generation = new Map<string, number>();
  private readonly listeners = new Set<(p: Live2DPolicy) => void>();
  private readonly storage: Live2DManagerOptions['storage'];
  private prefs: Live2DPrefs = { ...DEFAULT_LIVE2D_PREFS };
  private disposed = false;

  constructor(opts: Live2DManagerOptions = {}) {
    this.runtime = opts.runtime ?? null;
    this.fetchImpl = opts.fetchImpl ?? ((input, init) => fetch(input, init));
    this.manifestUrl = opts.manifestUrl;
    this.policy = { ...DEFAULT_LIVE2D_POLICY, ...opts.policy };
    this.prefs = { avatarMode: this.policy.avatarMode, quality: this.policy.quality, staticMode: this.policy.staticMode };
    this.storage = opts.storage ?? null;
    this.pool = new RenderTargetPool<ManagedTarget>(opts.targetFactory ?? createChibiRenderTarget, opts.maxChibiTargets ?? 5);
    this.renderIntoFn = opts.renderInto ?? renderIntoTarget;
  }

  // ---- configuration -------------------------------------------------------------------------------

  /** Registers the Cubism backend. Without one every acquire() falls back (no network is touched). */
  registerRuntime(runtime: Live2DRuntime | null): void {
    if (this.runtime === runtime) return;
    // sessions of the previous backend cannot be driven by the new one
    this.closeAll('no-runtime');
    this.runtime = runtime;
    for (const cb of [...this.listeners]) cb(this.getPolicy()); // bindings retry with the new backend
  }

  /** @see registerRuntime (kept for the original API / tests) */
  setRuntime(runtime: Live2DRuntime | null): void {
    this.registerRuntime(runtime);
  }

  hasRuntime(): boolean {
    return this.runtime !== null;
  }

  getPolicy(): Live2DPolicy {
    return { ...this.policy };
  }

  setPolicy(patch: Partial<Live2DPolicy>): void {
    let changed = false;
    for (const k of Object.keys(patch) as Array<keyof Live2DPolicy>) {
      if (patch[k] !== undefined && this.policy[k] !== patch[k]) {
        (this.policy as unknown as Record<string, unknown>)[k] = patch[k];
        changed = true;
      }
    }
    if (!changed) return;
    // Sessions that are no longer allowed fall back right away (low power / static / chibi switched off)
    for (const s of [...this.sessions.values()]) {
      const why = policyBlocks(this.policy, s.form);
      if (why) this.close(s, why);
    }
    if (this.policy.hidden) this.pool.trim();
    for (const cb of [...this.listeners]) cb(this.getPolicy());
  }

  /** Persists the 3D-scene presentation switch (billboard | live2d_chibi) and applies it immediately. */
  setAvatarMode(mode: AvatarMode): void {
    this.prefs.avatarMode = mode;
    saveLive2DPrefs(this.storage ?? null, this.prefs);
    this.setPolicy({ avatarMode: mode });
  }

  subscribe(cb: (p: Live2DPolicy) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  /** True when a request for this form would not be blocked by policy / missing runtime (no I/O). */
  canTry(form: Live2DForm): boolean {
    return !this.disposed && !policyBlocks(this.policy, form) && !!this.runtime?.isSupported();
  }

  // ---- manifest ------------------------------------------------------------------------------------

  ensureManifest(): Promise<Live2DManifest | null> {
    this.manifestPromise ??= fetchLive2DManifest(this.fetchImpl, this.manifestUrl);
    return this.manifestPromise;
  }

  /** Forget the cached manifest (e.g. after the user dropped new models into public/assets/live2d). */
  reloadManifest(): void {
    this.manifestPromise = null;
  }

  // ---- acquire / release ---------------------------------------------------------------------------

  async acquire(rawId: string, form: Live2DForm, opts: { host?: HTMLElement; aspect?: number } = {}): Promise<Live2DAcquireResult> {
    if (this.disposed) return fallback('disposed');
    const id = normalizeCharacterId(rawId);
    if (!id) return fallback('unknown-character');
    const blocked = policyBlocks(this.policy, form);
    if (blocked) return fallback(blocked);
    const runtime = this.runtime;
    if (!runtime || !runtime.isSupported()) return fallback('no-runtime');

    const key = form === 'portrait' ? 'portrait' : `chibi:${id}`;
    const gen = (this.generation.get(key) ?? 0) + 1;
    this.generation.set(key, gen);
    const stale = () => this.disposed || this.generation.get(key) !== gen;

    const manifest = await this.ensureManifest();
    if (stale()) return fallback(this.disposed ? 'disposed' : 'preempted');
    if (!manifest) return fallback('no-manifest');
    const entry = getModelEntry(manifest, id, form);
    if (!entry || !entry.ready) return fallback('not-ready');
    const again = policyBlocks(this.policy, form);
    if (again) return fallback(again);

    // A newer request for the same slot replaces the running one (portrait: one drawer at a time)
    const prev = this.sessions.get(key);
    if (prev) this.close(prev, 'preempted');

    let lease: RenderTargetLease<ManagedTarget> | null = null;
    if (form === 'chibi') {
      lease = this.pool.acquire(key, chibiRenderSize(this.policy, manifest));
      if (!lease) return fallback('budget');
    }

    let handle: Live2DModelHandle;
    try {
      handle = await runtime.load(
        entry.view ? { characterId: id, form, url: resolveModelUrl(manifest, entry), view: entry.view } : { characterId: id, form, url: resolveModelUrl(manifest, entry) },
      );
    } catch (e) {
      if (lease) this.pool.release(lease);
      if (e instanceof Live2DRuntimeUnavailableError) return fallback('no-runtime');
      return fallback(e instanceof Live2DModelMissingError ? 'model-missing' : 'load-failed');
    }
    if (stale()) {
      safeDispose(handle);
      if (lease) this.pool.release(lease);
      return fallback(this.disposed ? 'disposed' : 'preempted');
    }

    const session = new SessionImpl(key, id, form, handle, (s, reason) => this.close(s, reason));
    if (entry.motion) session.driver.setMotion(entry.motion);
    session.lease = lease;
    if (opts.aspect && Number.isFinite(opts.aspect) && opts.aspect > 0) session.aspect = Math.max(0.25, Math.min(4, opts.aspect));
    session.texture = lease ? lease.target.texture : null;
    if (form === 'portrait' && session.canvas && opts.host) opts.host.appendChild(session.canvas);
    this.sessions.set(key, session);
    return { kind: 'live2d', session };
  }

  private close(s: SessionImpl, reason: Live2DFallbackReason | null): void {
    if (!s.active) return;
    s.active = false;
    if (this.sessions.get(s.key) === s) this.sessions.delete(s.key);
    s.canvas?.remove();
    safeDispose(s.handle);
    if (s.lease) this.pool.release(s.lease);
    s.lease = null;
    s.texture = null;
    if (reason) s.notify(reason);
  }

  private closeAll(reason: Live2DFallbackReason | null): void {
    for (const s of [...this.sessions.values()]) this.close(s, reason);
  }

  // ---- queued rendering ----------------------------------------------------------------------------

  /** Draw due chibi sessions into their pool targets with the scene's renderer. Returns frames drawn. */
  tickChibi(now: number, renderer: RendererLike): number {
    return this.drain('chibi', now, renderer);
  }

  /** Update + present the (single) portrait session. Called from the portrait adapter's RAF loop. */
  tickPortrait(now: number): number {
    return this.drain('portrait', now, null);
  }

  private drain(form: Live2DForm, now: number, renderer: RendererLike | null): number {
    if (this.disposed) return 0;
    const fps = live2dTargetFps(this.policy);
    if (fps <= 0) return 0;
    const interval = 1000 / fps;
    // never more than 1 chibi per call on the wallpaper (GPU budget), 2 on the desk
    const limit = form === 'portrait' ? 1 : this.policy.wallpaper ? 1 : 2;

    const due = [...this.sessions.values()]
      .filter((s) => s.form === form && s.active && s.visible && now >= s.nextDue)
      .sort((a, b) => b.priority - a.priority || a.nextDue - b.nextDue);

    let drawn = 0;
    for (const s of due) {
      if (drawn >= limit) break;
      const first = s.lastUpdate === 0;
      const dt = first ? 1 / fps : Math.min(0.1, (now - s.lastUpdate) / 1000);
      s.lastUpdate = now;
      s.nextDue = now + interval * 0.92;
      try {
        s.handle.update(dt, s.driver.step(dt));
        if (form === 'chibi') {
          if (!renderer || !s.lease) continue;
          const { target, size } = s.lease;
          this.renderIntoFn(renderer, target, () => s.handle.render({ renderer, target, width: size, height: size, aspect: s.aspect }));
        } else {
          s.handle.render({ renderer: null, target: null, width: 0, height: 0, aspect: 1 });
        }
        s.hasFrame = true;
        drawn++;
      } catch {
        this.close(s, 'render-failed');
      }
    }
    return drawn;
  }

  // ---- introspection / teardown --------------------------------------------------------------------

  poolStats() {
    return this.pool.stats();
  }

  sessionCount(form?: Live2DForm): number {
    return form ? [...this.sessions.values()].filter((s) => s.form === form).length : this.sessions.size;
  }

  /** Free unleased GPU targets (scene idle / hidden). */
  trimIdle(): void {
    this.pool.trim();
  }

  dispose(): void {
    if (this.disposed) return;
    this.closeAll('disposed');
    this.disposed = true;
    this.pool.dispose();
    this.listeners.clear();
  }

  /** Test / HMR hook */
  getPrefs(): Live2DPrefs {
    return { ...this.prefs };
  }
}

function safeDispose(h: Live2DModelHandle): void {
  try {
    h.dispose();
  } catch {
    // the runtime may already be torn down
  }
}

let singleton: Live2DManager | null = null;

/**
 * Start-up policy from the stored / URL prefs and the OS reduced-motion hint. `staticMode` is only the user's own
 * switch (settings / ?live2d=off); reduced motion is kept apart so it pauses the 3D chibis but not the drawer
 * portrait, and an explicit ?live2d=on clears it.
 */
export function initialLive2DPolicy(prefs: Live2DPrefs, search: string, reducedMotion: boolean, wallpaper: boolean): Partial<Live2DPolicy> {
  const forcedOn = new URLSearchParams(search).get('live2d') === 'on';
  return {
    wallpaper,
    avatarMode: prefs.avatarMode,
    quality: prefs.quality,
    staticMode: prefs.staticMode,
    reducedMotion: reducedMotion && !forcedOn,
  };
}

/** App-wide manager: prefs from localStorage + URL, wallpaper / reduced-motion detected once. */
export function getLive2DManager(): Live2DManager {
  if (!singleton) {
    const storage = typeof localStorage !== 'undefined' ? localStorage : null;
    const search = typeof location !== 'undefined' ? location.search : '';
    singleton = new Live2DManager({
      storage,
      policy: initialLive2DPolicy(loadLive2DPrefs(storage, search), search, prefersReducedMotion(), isWallpaperMode()),
      // The Cubism adapter is a lazy import and Core is an optional external script: nothing is fetched until a
      // model is marked ready in the manifest, and every failure resolves to the silent WebP / billboard fallback.
      runtime: createLazyCubismRuntime(),
    });
  }
  return singleton;
}

export function resetLive2DManagerForTests(): void {
  singleton?.dispose();
  singleton = null;
}
