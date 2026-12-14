import type { AvatarMode, Live2DQuality } from './types';

const KEY = 'terrarium_live2d_prefs_v1';

export interface Live2DPrefs {
  /** 3D scene Q-version: sprite billboard (default) or Live2D chibi render-target texture */
  avatarMode: AvatarMode;
  quality: Live2DQuality;
  /** master off switch / "pure static" mode: always the WebP portrait + billboard */
  staticMode: boolean;
}

export const DEFAULT_LIVE2D_PREFS: Live2DPrefs = { avatarMode: 'billboard', quality: 'standard', staticMode: false };

export interface PrefsStorage {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}

function pickMode(v: unknown): AvatarMode | null {
  return v === 'billboard' || v === 'live2d_chibi' ? v : null;
}
function pickQuality(v: unknown): Live2DQuality | null {
  return v === 'high' || v === 'standard' || v === 'eco' ? v : null;
}

/**
 * Stored prefs, overridable per-session by URL: `?avatar=live2d_chibi|billboard`, `?live2d=off|on`,
 * `?live2d_quality=high|standard|eco` (handy for the Wallpaper Engine URL and quick QA; no settings-dialog change).
 */
export function loadLive2DPrefs(storage: PrefsStorage | null, search = ''): Live2DPrefs {
  const prefs: Live2DPrefs = { ...DEFAULT_LIVE2D_PREFS };
  try {
    const raw = storage?.getItem(KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<Live2DPrefs>;
      prefs.avatarMode = pickMode(p.avatarMode) ?? prefs.avatarMode;
      prefs.quality = pickQuality(p.quality) ?? prefs.quality;
      prefs.staticMode = p.staticMode === true;
    }
  } catch {
    // corrupt storage: defaults
  }
  const q = new URLSearchParams(search);
  prefs.avatarMode = pickMode(q.get('avatar')) ?? prefs.avatarMode;
  prefs.quality = pickQuality(q.get('live2d_quality')) ?? prefs.quality;
  const sw = q.get('live2d');
  if (sw === 'off') prefs.staticMode = true;
  else if (sw === 'on') prefs.staticMode = false;
  return prefs;
}

export function saveLive2DPrefs(storage: PrefsStorage | null, prefs: Live2DPrefs): void {
  try {
    storage?.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // quota / privacy mode
  }
}

/** prefers-reduced-motion counts as the "pure static" low-power mode */
export function prefersReducedMotion(): boolean {
  try {
    return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}
