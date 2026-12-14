import { DoubleSide, type Material, type Object3D, type WebGLRenderer } from 'three';
import type { PerfProfile } from '@/stores/world';

/** Hard cap for every shadow map in the scene (VRAM + fill-rate budget on a shared desktop GPU). */
export const MAX_SHADOW_MAP_SIZE = 1024;

/** Default desk pixel-ratio ceiling (settings: 1 / 1.25 / 1.5 / 2). */
export const DEFAULT_PIXEL_RATIO_CAP = 1.5;
/** Caps from here up (and 0 = "follow the display") are the high-refresh tiers: no idle drop, constant pixel ratio. */
export const HIGH_REFRESH_MIN_FPS = 90;

export interface BudgetInputs {
  profile: PerfProfile;
  pureMode: boolean;
  hidden: boolean;
  /**
   * Admin / desk cap: 30 / 60 (power saving, idle drops to 30), 120 / 144, or 0 = no cap (vsync, i.e. the display's
   * own refresh rate). Wallpaper fps_cap is 24 / 30.
   */
  fpsCap: number;
  wallpaper: boolean;
  isActive: boolean;
}

/** fps cap 0 means "as fast as the display refreshes". */
export function capToFps(cap: number): number {
  return !Number.isFinite(cap) || cap <= 0 ? Number.POSITIVE_INFINITY : cap;
}

export function isHighRefreshCap(cap: number): boolean {
  return capToFps(cap) >= HIGH_REFRESH_MIN_FPS;
}

/**
 * Pure FPS policy (unit-testable). Infinity = render on every animation frame.
 *  - eco 15, gaming 45 / 24 idle, wallpaper its fps_cap — unchanged;
 *  - 30 / 60 caps: active 60, idle (no input for 5 s) 30, pure mode idle 30 — unchanged;
 *  - 120 / 144 / display caps: the cap, active or idle (residents keep walking: an idle drop to 30 reads as stutter),
 *    except pure-mode idle which stays at 30.
 */
export function computeTargetFps(i: BudgetInputs): number {
  if (i.hidden) return 0;
  const cap = capToFps(i.fpsCap);
  if (i.profile === 'eco') return Math.min(15, cap);
  if (i.wallpaper) return cap;
  let fps: number;
  if (i.profile === 'gaming') fps = i.isActive ? 45 : 24;
  else if (i.pureMode && !i.isActive) fps = 30;
  else if (cap >= HIGH_REFRESH_MIN_FPS) fps = cap;
  else fps = i.isActive ? 60 : 30;
  return Math.min(fps, cap);
}

/**
 * Pure pixel-ratio policy: wallpaper follows render_scale; the desk uses min(native, pixelRatioCap). At 30 / 60 caps an
 * idle scene drops to <= 1.25 (as before). High-refresh tiers keep it constant: every change reallocates the canvas
 * and the AO targets, a visible hitch each time the 5 s activity window opens or closes.
 */
export function computeTargetPixelRatio(
  native: number,
  i: { profile: PerfProfile; isActive: boolean; wallpaper: boolean; renderScale: number; pixelRatioCap?: number; fpsCap?: number },
): number {
  if (i.wallpaper) return Math.max(0.5, Math.min(native, 2) * i.renderScale);
  if (i.profile === 'eco') return 1.0;
  const userCap = Math.max(0.75, Math.min(3, i.pixelRatioCap ?? DEFAULT_PIXEL_RATIO_CAP));
  if (i.profile === 'gaming') return Math.min(native, 1.2, userCap);
  if (i.fpsCap !== undefined && isHighRefreshCap(i.fpsCap)) return Math.min(native, userCap);
  return Math.min(native, i.isActive ? userCap : Math.min(userCap, 1.25));
}

/**
 * Frame pacing for a finite target: render when at least one target interval (minus 1 ms of rAF jitter) has passed,
 * and advance the schedule by exactly one interval, so a 120 cap on a 144 Hz display averages 120 (5 of 6 vsyncs)
 * instead of snapping down to every other vsync (72). Returns the new schedule time, or null to skip this vsync.
 */
export function paceFrame(now: number, lastScheduled: number, fps: number): number | null {
  if (!Number.isFinite(fps)) return now;
  const interval = 1000 / fps;
  const elapsed = now - lastScheduled;
  if (elapsed < interval - 1) return null;
  // after a stall (tab switch, long frame) re-anchor instead of bursting to catch up
  return elapsed > interval * 2 ? now : lastScheduled + interval;
}

/**
 * three draws a transparent DoubleSide material in two passes (back faces, then front faces) and flips
 * `material.needsUpdate` around each, which re-resolves the shader program twice per draw, every frame. The fading
 * cutaway shells, glass and hover ring are all transparent + DoubleSide; one pass looks the same for these thin
 * low-poly shells and costs a fraction. Clones made later (occlusion fade) inherit the flag.
 */
export function preferSinglePassTransparency(scene: Object3D): number {
  let n = 0;
  scene.traverse((obj) => {
    const mesh = obj as unknown as { material?: Material | Material[] };
    if (!mesh.material) return;
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      if (m && m.side === DoubleSide && !m.forceSinglePass) {
        m.forceSinglePass = true;
        n++;
      }
    }
  });
  return n;
}

export function capShadowMaps(scene: Object3D, max = MAX_SHADOW_MAP_SIZE): void {
  scene.traverse((obj) => {
    const light = obj as unknown as { isLight?: boolean; shadow?: { mapSize: { x: number; y: number; set(x: number, y: number): void }; map: { dispose(): void } | null } };
    if (!light.isLight || !light.shadow) return;
    const { mapSize } = light.shadow;
    if (mapSize.x > max || mapSize.y > max) {
      mapSize.set(Math.min(mapSize.x, max), Math.min(mapSize.y, max));
      light.shadow.map?.dispose();
      light.shadow.map = null;
    }
  });
}

export class RenderBudgetController {
  private profile: PerfProfile = 'standard';
  private pureMode = false;
  private lastActivityMs = performance.now();
  private dramaUntilMs = 0;
  private lastRenderMs = 0;
  private hidden = typeof document !== 'undefined' ? document.hidden : false;
  private currentDpr = 1;
  private fpsCap = 30;
  private pixelRatioCap = DEFAULT_PIXEL_RATIO_CAP;
  private wallpaper = false;
  private renderScale = 0.85;

  setProfile(profile: PerfProfile): void {
    this.profile = profile;
  }

  setPureMode(pure: boolean): void {
    this.pureMode = pure;
  }

  /** 0 = follow the display; otherwise 10..240 (the desk offers 30 / 60 / 120 / 144, the wallpaper 24 / 30). */
  setFpsCap(cap: number): void {
    if (!Number.isFinite(cap)) cap = 30;
    this.fpsCap = cap <= 0 ? 0 : Math.max(10, Math.min(240, cap));
  }

  setPixelRatioCap(cap: number): void {
    if (Number.isFinite(cap) && cap > 0) this.pixelRatioCap = cap;
  }

  setWallpaper(wallpaper: boolean, renderScale?: number): void {
    this.wallpaper = wallpaper;
    if (typeof renderScale === 'number') this.renderScale = Math.max(0.5, Math.min(1, renderScale));
  }

  markActivity(durationMs = 5000): void {
    const now = performance.now();
    this.lastActivityMs = Math.max(this.lastActivityMs, now);
    if (durationMs > 5000) {
      this.dramaUntilMs = Math.max(this.dramaUntilMs, now + durationMs);
    }
  }

  markDrama(durationMs = 4000): void {
    this.dramaUntilMs = Math.max(this.dramaUntilMs, performance.now() + durationMs);
  }

  setHidden(hidden: boolean): void {
    this.hidden = hidden;
  }

  private isActive(now: number): boolean {
    return now - this.lastActivityMs < 5000 || now < this.dramaUntilMs;
  }

  getTargetFps(now = performance.now()): number {
    return computeTargetFps({
      profile: this.profile,
      pureMode: this.pureMode,
      hidden: this.hidden,
      fpsCap: this.fpsCap,
      wallpaper: this.wallpaper,
      isActive: this.isActive(now),
    });
  }

  getTargetPixelRatio(now = performance.now()): number {
    const native = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    return computeTargetPixelRatio(native, {
      profile: this.profile,
      isActive: this.isActive(now),
      wallpaper: this.wallpaper,
      renderScale: this.renderScale,
      pixelRatioCap: this.pixelRatioCap,
      fpsCap: this.fpsCap,
    });
  }

  shouldRender(now: number, renderer: WebGLRenderer): boolean {
    const fps = this.getTargetFps(now);
    if (fps <= 0) return false;

    const next = paceFrame(now, this.lastRenderMs, fps);
    if (next === null) return false;
    this.lastRenderMs = next;

    const desiredDpr = this.getTargetPixelRatio(now);
    if (Math.abs(desiredDpr - this.currentDpr) > 0.05) {
      this.currentDpr = desiredDpr;
      renderer.setPixelRatio(desiredDpr);
    }
    return true;
  }
}
