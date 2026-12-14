/**
 * Wallpaper Engine bridge.
 *
 * WE calls `window.wallpaperPropertyListener.applyUserProperties(props)` with every property once on
 * load and afterwards only with the ones the user changed; `setPaused` when the wallpaper is covered;
 * `window.wallpaperRegisterAudioListener(cb)` streams 128 spectrum bins (64 left + 64 right, ~30 Hz)
 * when project.json sets "supportsaudioprocessing": true.
 */

export interface WallpaperSettings {
  serverUrl: string;
  accessToken: string;
  adminUrl: string;
  /** Framing shift, fraction of width (+ = house moves right, leaving room for desktop icons) */
  camOffsetX: number;
  /** Framing shift, fraction of height (+ = house moves up, clear of the taskbar) */
  camOffsetY: number;
  /** Left-edge vignette strength 0..1 (icon legibility) */
  leftVignette: number;
  /** Mouse parallax amplitude in degrees, 0..3 */
  parallaxDeg: number;
  audioReactive: boolean;
  /** Speech bubble lifetime in seconds */
  bubbleSec: number;
  fpsCap: 24 | 30;
  /** Pixel-ratio multiplier 0.75..1 */
  renderScale: number;
  /** Default wallpaper camera view ('apartment' | 'L0_HUB') */
  defaultView: 'apartment' | 'L0_HUB';
  /** Auto cut-in when NPC dialogue / cafe music changes occur */
  directorAutoCam: boolean;
  /** Manual audio override in Wallpaper Engine (strictly false by default) */
  enableAudio: boolean;
}

export const DEFAULT_WALLPAPER_SETTINGS: WallpaperSettings = {
  serverUrl: '',
  accessToken: '',
  adminUrl: '',
  camOffsetX: 0.14,
  camOffsetY: 0.06,
  leftVignette: 0.35,
  parallaxDeg: 1.5,
  audioReactive: true,
  bubbleSec: 4,
  fpsCap: 30,
  renderScale: 0.85,
  defaultView: 'apartment',
  directorAutoCam: false,
  enableAudio: false,
};

/** WE property payload: `{ name: { value, type? } }` */
export type WeProperties = Record<string, { value?: unknown; type?: string } | undefined>;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

function num(v: unknown): number | null {
  const n = typeof v === 'string' ? Number(v.trim()) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) ? n : null;
}

function bool(v: unknown): boolean | null {
  if (typeof v === 'boolean') return v;
  if (v === 'true' || v === 1 || v === '1') return true;
  if (v === 'false' || v === 0 || v === '0') return false;
  return null;
}

/** Percent-or-fraction: 14 -> 0.14, 0.14 -> 0.14 */
function fraction(v: unknown): number | null {
  const n = num(v);
  if (n === null) return null;
  return Math.abs(n) > 1 ? n / 100 : n;
}

function cleanUrl(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim().replace(/\/+$/, '');
  if (!s) return '';
  return /^https?:\/\//i.test(s) ? s : null;
}

/**
 * Pure merge of a (possibly partial) WE property payload into the current settings.
 * Invalid values keep the previous setting. Returns the new settings and the keys that changed.
 */
export function parseWallpaperProperties(
  props: WeProperties,
  prev: WallpaperSettings = DEFAULT_WALLPAPER_SETTINGS,
): { settings: WallpaperSettings; changed: Array<keyof WallpaperSettings> } {
  const next: WallpaperSettings = { ...prev };
  const val = (key: string) => props[key]?.value;

  if (props.server_url) {
    const u = cleanUrl(val('server_url'));
    if (u !== null) next.serverUrl = u;
  }
  if (props.access_token) {
    const t = val('access_token');
    if (typeof t === 'string') next.accessToken = t.trim();
  }
  if (props.admin_url) {
    const u = cleanUrl(val('admin_url'));
    if (u !== null) next.adminUrl = u;
  }
  if (props.cam_offset_x) {
    const f = fraction(val('cam_offset_x'));
    if (f !== null) next.camOffsetX = clamp(f, -0.4, 0.4);
  }
  if (props.cam_offset_y) {
    const f = fraction(val('cam_offset_y'));
    if (f !== null) next.camOffsetY = clamp(f, -0.3, 0.3);
  }
  if (props.left_vignette) {
    const raw = val('left_vignette');
    const b = bool(raw);
    const f = typeof raw === 'boolean' ? null : fraction(raw);
    if (f !== null) next.leftVignette = clamp(f, 0, 1);
    else if (b !== null) next.leftVignette = b ? DEFAULT_WALLPAPER_SETTINGS.leftVignette : 0;
  }
  if (props.parallax_deg) {
    const n = num(val('parallax_deg'));
    if (n !== null) next.parallaxDeg = clamp(n, 0, 3);
  }
  if (props.audio_reactive) {
    const b = bool(val('audio_reactive'));
    if (b !== null) next.audioReactive = b;
  }
  if (props.bubble_sec) {
    const n = num(val('bubble_sec'));
    if (n !== null) next.bubbleSec = clamp(n, 2, 15);
  }
  if (props.fps_cap) {
    const n = num(val('fps_cap'));
    if (n !== null) next.fpsCap = n <= 24 ? 24 : 30;
  }
  if (props.render_scale) {
    const f = fraction(val('render_scale'));
    if (f !== null) next.renderScale = clamp(f, 0.75, 1);
  }
  if (props.default_view) {
    const v = String(val('default_view') || '');
    if (v === 'L0_HUB' || v === 'apartment') next.defaultView = v;
  }
  if (props.director_autocam) {
    const b = bool(val('director_autocam'));
    if (b !== null) next.directorAutoCam = b;
  }
  if (props.enable_audio) {
    const b = bool(val('enable_audio'));
    if (b !== null) next.enableAudio = b;
  }

  const changed = (Object.keys(next) as Array<keyof WallpaperSettings>).filter((k) => next[k] !== prev[k]);
  return { settings: next, changed };
}

/** Low-frequency energy (0..1) from WE's 128-bin spectrum: first 8 bins of each channel. */
export function computeBassLevel(audio: ArrayLike<number>): number {
  if (!audio || audio.length === 0) return 0;
  const half = audio.length >= 128 ? 64 : audio.length;
  let sum = 0;
  let n = 0;
  for (let i = 0; i < 8 && i < half; i++) {
    sum += Number(audio[i]) || 0;
    n++;
    if (audio.length >= 128) {
      sum += Number(audio[half + i]) || 0;
      n++;
    }
  }
  return n ? Math.max(0, Math.min(1, sum / n)) : 0;
}

/** Fast attack / slow release envelope so lights pulse with the beat without flicker. */
export class AudioSmoother {
  private level = 0;
  constructor(
    private readonly attack = 0.55,
    private readonly release = 0.08,
  ) {}

  next(sample: number): number {
    const k = sample > this.level ? this.attack : this.release;
    this.level += (sample - this.level) * k;
    if (this.level < 1e-4) this.level = 0;
    return this.level;
  }

  get value(): number {
    return this.level;
  }
}

export interface WallpaperBridgeHandlers {
  onSettings(settings: WallpaperSettings, changed: Array<keyof WallpaperSettings>): void;
  onPaused?(paused: boolean): void;
  onAudio?(level: number): void;
}

interface WeWindow {
  wallpaperPropertyListener?: {
    applyUserProperties?: (props: WeProperties) => void;
    setPaused?: (paused: boolean) => void;
  };
  wallpaperRegisterAudioListener?: (cb: ((audio: number[]) => void) | null) => void;
}

/**
 * Installs the WE listeners. Outside Wallpaper Engine (e.g. `?mode=wallpaper` in a browser) it simply
 * emits the defaults once so the scene uses wallpaper framing.
 */
export function installWallpaperBridge(handlers: WallpaperBridgeHandlers): () => void {
  const w = window as unknown as WeWindow;
  let current = { ...DEFAULT_WALLPAPER_SETTINGS };
  const smoother = new AudioSmoother();

  w.wallpaperPropertyListener = {
    applyUserProperties(props: WeProperties) {
      const { settings, changed } = parseWallpaperProperties(props || {}, current);
      current = settings;
      if (changed.length) handlers.onSettings(current, changed);
    },
    setPaused(paused: boolean) {
      handlers.onPaused?.(Boolean(paused));
    },
  };

  let audioRegistered = false;
  if (typeof w.wallpaperRegisterAudioListener === 'function') {
    w.wallpaperRegisterAudioListener((audio) => {
      handlers.onAudio?.(current.audioReactive ? smoother.next(computeBassLevel(audio)) : 0);
    });
    audioRegistered = true;
  }

  handlers.onSettings(current, Object.keys(current) as Array<keyof WallpaperSettings>);

  return () => {
    if (audioRegistered) w.wallpaperRegisterAudioListener?.(null);
    delete w.wallpaperPropertyListener;
  };
}
