/**
 * Three front-ends share one bundle:
 *  - admin     (default) full management console
 *  - desk      desktop "桌搭" companion: slim top bar + draft badge, no drawers by default
 *  - wallpaper Wallpaper Engine web wallpaper: HUD-free scene, WE property bridge, audio reactive
 */
export type AppMode = 'admin' | 'desk' | 'wallpaper';

export interface AppModeInputs {
  search: string;
  /** Wallpaper Engine hooks present on window (WE injects wallpaperRegisterAudioListener) */
  hasWallpaperHost: boolean;
  /** import.meta.env.VITE_WALLPAPER_MODE */
  envWallpaper?: string | boolean;
}

export function resolveAppMode(inputs: AppModeInputs): AppMode {
  const env = String(inputs.envWallpaper ?? '').toLowerCase();
  if (env === 'true' || env === '1') return 'wallpaper';
  if (inputs.hasWallpaperHost) return 'wallpaper';
  const param = new URLSearchParams(inputs.search).get('mode')?.toLowerCase();
  if (param === 'desk' || param === 'wallpaper' || param === 'admin') return param;
  return 'admin';
}

function detectWallpaperHost(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as Record<string, unknown>;
  return 'wallpaperPropertyListener' in w || typeof w.wallpaperRegisterAudioListener === 'function';
}

let cached: AppMode | null = null;

export function getAppMode(): AppMode {
  if (cached) return cached;
  cached = resolveAppMode({
    search: typeof window !== 'undefined' ? window.location.search : '',
    hasWallpaperHost: detectWallpaperHost(),
    envWallpaper: import.meta.env.VITE_WALLPAPER_MODE,
  });
  return cached;
}

export const isWallpaperMode = (): boolean => getAppMode() === 'wallpaper';
export const isDeskMode = (): boolean => getAppMode() === 'desk';

export function resolveViewerMode(inputs: { envShare?: string | boolean; search?: string }): boolean {
  const env = String(inputs.envShare ?? '').toLowerCase();
  if (env === 'true' || env === '1') return true;
  const param = new URLSearchParams(inputs.search ?? '').get('viewer')?.toLowerCase();
  return param === '1' || param === 'true';
}
