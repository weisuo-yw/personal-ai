import { assetUrl } from '@/utils/asset-url';
import { DEFAULT_LIVE2D_MOTION, LIVE2D_CHARACTERS, type Live2DCharacterId, type Live2DForm, type Live2DMotion, type Live2DView } from './types';

export const LIVE2D_MANIFEST_PATH = '/assets/live2d/manifest.json';
const FORMS: Live2DForm[] = ['portrait', 'chibi'];
export const DEFAULT_CHIBI_SIZE = 512;
export const DEFAULT_CHIBI_LOW_SIZE = 384;

export interface Live2DModelEntry {
  /** model3.json path relative to the manifest root */
  model: string;
  /** false until the artist's .moc3 set is dropped in: the entry is then never even probed */
  ready: boolean;
  /** optional framing (see Live2DView); omitted = whole model, bottom-aligned */
  view?: Live2DView;
  /** optional motion range (see Live2DMotion); omitted = default range */
  motion?: Live2DMotion;
}

export interface Live2DManifest {
  version: number;
  /** Directory the model paths are relative to (public path, no leading slash) */
  root: string;
  chibiSize: number;
  chibiLowSize: number;
  characters: Partial<Record<Live2DCharacterId, Partial<Record<Live2DForm, Live2DModelEntry>>>>;
}

export const EMPTY_MANIFEST: Live2DManifest = {
  version: 1,
  root: 'assets/live2d/',
  chibiSize: DEFAULT_CHIBI_SIZE,
  chibiLowSize: DEFAULT_CHIBI_LOW_SIZE,
  characters: {},
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function cleanModelPath(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const p = v.trim().replace(/^\.?\/+/, '');
  if (!p || p.split('/').includes('..') || /^[a-z]+:/i.test(p)) return null;
  return p;
}

function cleanSize(v: unknown, fallback: number): number {
  const n = typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) ? Math.max(128, Math.min(1024, Math.round(n))) : fallback;
}

const finite = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * `view: { fit?: 'contain' | 'width', zoom?: 1..8, centerX?: 0..1, centerY?: 0..1 }` -> Live2DView, or null when
 * absent / says nothing (so the entry keeps the default framing). Out-of-range numbers are clamped, junk ignored.
 */
export function parseLive2DView(v: unknown): Live2DView | null {
  if (!isRecord(v)) return null;
  const fit = v.fit === 'width' ? 'width' : 'contain';
  const z = finite(v.zoom);
  const zoom = z !== null && z > 0 ? Math.max(1, Math.min(8, z)) : 1;
  const cx = finite(v.centerX);
  const cy = finite(v.centerY);
  const centerX = cx === null ? null : Math.max(0, Math.min(1, cx));
  const centerY = cy === null ? null : Math.max(0, Math.min(1, cy));
  if (fit === 'contain' && zoom === 1 && centerX === null && centerY === null) return null;
  return { fit, zoom, centerX, centerY };
}

/**
 * `motion: { angleX?, angleY?, angleZ?, bodyX?, eyeBall?, gazeSpeed?, speechShapes?, mouthIdle? }` -> Live2DMotion
 * (missing keys take the defaults), or null when absent / names no known key. Out-of-range numbers are clamped,
 * junk ignored; the two switches are on only for a literal `true`.
 */
export function parseLive2DMotion(v: unknown): Live2DMotion | null {
  if (!isRecord(v)) return null;
  const pick = (k: keyof Live2DMotion, lo: number, hi: number): number | null => {
    const n = finite(v[k]);
    return n === null ? null : Math.max(lo, Math.min(hi, n));
  };
  const got = {
    angleX: pick('angleX', 0, 30),
    angleY: pick('angleY', 0, 30),
    angleZ: pick('angleZ', 0, 30),
    bodyX: pick('bodyX', 0, 10),
    eyeBall: pick('eyeBall', 0, 1),
    gazeSpeed: pick('gazeSpeed', 0.1, 2),
  };
  const speechShapes = v.speechShapes === true;
  const mouthIdle = v.mouthIdle === true;
  if (Object.values(got).every((x) => x === null) && !speechShapes && !mouthIdle) return null;
  const d = DEFAULT_LIVE2D_MOTION;
  return {
    angleX: got.angleX ?? d.angleX,
    angleY: got.angleY ?? d.angleY,
    angleZ: got.angleZ ?? d.angleZ,
    bodyX: got.bodyX ?? d.bodyX,
    eyeBall: got.eyeBall ?? d.eyeBall,
    gazeSpeed: got.gazeSpeed ?? d.gazeSpeed,
    speechShapes,
    mouthIdle,
  };
}

/** Pure + total: any malformed input degrades to fewer / no entries, never throws. */
export function parseLive2DManifest(raw: unknown): Live2DManifest {
  if (!isRecord(raw)) return { ...EMPTY_MANIFEST, characters: {} };
  const rootRaw = typeof raw.root === 'string' ? raw.root.trim().replace(/^\.?\/+/, '') : '';
  const root = rootRaw ? (rootRaw.endsWith('/') ? rootRaw : `${rootRaw}/`) : EMPTY_MANIFEST.root;
  const chibi = isRecord(raw.chibi) ? raw.chibi : {};
  const characters: Live2DManifest['characters'] = {};
  const src = isRecord(raw.characters) ? raw.characters : {};
  for (const id of LIVE2D_CHARACTERS) {
    const entry = src[id];
    if (!isRecord(entry)) continue;
    const forms: Partial<Record<Live2DForm, Live2DModelEntry>> = {};
    for (const form of FORMS) {
      const e = entry[form];
      if (!isRecord(e)) continue;
      const model = cleanModelPath(e.model);
      if (!model) continue;
      const view = parseLive2DView(e.view);
      const motion = parseLive2DMotion(e.motion);
      const out: Live2DModelEntry = { model, ready: e.ready === true };
      if (view) out.view = view;
      if (motion) out.motion = motion;
      forms[form] = out;
    }
    if (forms.portrait || forms.chibi) characters[id] = forms;
  }
  return {
    version: typeof raw.version === 'number' ? raw.version : 1,
    root,
    chibiSize: cleanSize(chibi.renderSize, DEFAULT_CHIBI_SIZE),
    chibiLowSize: cleanSize(chibi.lowSize, DEFAULT_CHIBI_LOW_SIZE),
    characters,
  };
}

export function getModelEntry(m: Live2DManifest, id: Live2DCharacterId, form: Live2DForm): Live2DModelEntry | null {
  return m.characters[id]?.[form] ?? null;
}

/** Public URL of a model3.json (works under base "/" and the wallpaper's "./" file:// base). */
export function resolveModelUrl(m: Live2DManifest, entry: Live2DModelEntry): string {
  return assetUrl(`${m.root}${entry.model}`);
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Pick<Response, 'ok' | 'status' | 'headers' | 'text'>>;

/**
 * Fetches the manifest. Returns null for every failure mode, including the dev server's SPA fallback that
 * answers a missing file with index.html and status 200 (so "not JSON" must not throw or warn).
 */
export async function fetchLive2DManifest(fetchImpl: FetchLike, url = assetUrl(LIVE2D_MANIFEST_PATH)): Promise<Live2DManifest | null> {
  try {
    const resp = await fetchImpl(url);
    if (!resp.ok) return null;
    const type = resp.headers?.get?.('content-type') || '';
    if (/text\/html/i.test(type)) return null;
    const body = await resp.text();
    const parsed: unknown = JSON.parse(body);
    if (!isRecord(parsed)) return null;
    return parseLive2DManifest(parsed);
  } catch {
    return null;
  }
}
