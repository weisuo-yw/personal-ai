import type { FaceType } from '@/api/types';

/** The 5 characters that get a Live2D model pair (roadmap: 10 independent .moc3). */
export const LIVE2D_CHARACTERS = ['claude-a', 'claude-b', 'gemini-c', 'deepseek-d', 'qwen'] as const;
export type Live2DCharacterId = (typeof LIVE2D_CHARACTERS)[number];

/** portrait = proportional half-body for 2D drawers, chibi = Q-version full body for the 3D town. */
export type Live2DForm = 'portrait' | 'chibi';

/** 3D scene character presentation: legacy sprite billboard, or a Live2D chibi render-target texture. */
export type AvatarMode = 'billboard' | 'live2d_chibi';
export type Live2DQuality = 'high' | 'standard' | 'eco';

/**
 * Why the Live2D path was not used. Every reason is a *silent* fallback to the existing WebP portrait /
 * CanvasBillboard art: none of them logs a warning or error.
 */
export type Live2DFallbackReason =
  | 'static-mode'
  | 'low-power'
  | 'mode-off'
  | 'no-runtime'
  | 'no-manifest'
  | 'unknown-character'
  | 'not-ready'
  | 'model-missing'
  | 'load-failed'
  | 'render-failed'
  | 'budget'
  | 'preempted'
  | 'disposed';

/** Cubism standard parameter values driven every frame (see docs/live2d-roadmap.md 5.4 / 5.5). */
export interface Live2DParamFrame {
  angleX: number;
  angleY: number;
  angleZ: number;
  bodyAngleX: number;
  eyeBallX: number;
  eyeBallY: number;
  eyeLOpen: number;
  eyeROpen: number;
  mouthOpenY: number;
  mouthForm: number;
  breath: number;
}

/**
 * Optional framing of a model inside its surface (manifest `view`). Without one the whole model canvas is fitted
 * ("contain") and bottom-aligned, as before.
 *  - fit: 'contain' (whole canvas visible) | 'width' (canvas width fills the surface: half-body busts)
 *  - zoom: extra magnification on top of the fit (1..8)
 *  - centerX / centerY: point of the model canvas (0..1 from its top-left) placed at the surface centre;
 *    when neither is given the model stays bottom-aligned (a zoom then grows upwards from the bottom edge)
 */
export interface Live2DView {
  fit: 'contain' | 'width';
  zoom: number;
  centerX: number | null;
  centerY: number | null;
}

/**
 * Optional per-model motion range (manifest `motion`). The driver maps the gaze target (-1..1) onto these
 * maxima; a model without one keeps the defaults (DEFAULT_LIVE2D_MOTION), i.e. the original behaviour.
 *  - angleX / angleY: head turn / nod in degrees (Cubism ParamAngleX / Y, 0..30)
 *  - angleZ: head tilt in degrees that follows the horizontal gaze (0..30)
 *  - bodyX: body turn in degrees (0..10)
 *  - eyeBall: eyeball travel (0..1)
 *  - gazeSpeed: multiplier on how fast the head follows the pointer (0.1..2, 1 = default)
 *  - speechShapes: text lip sync also varies the mouth shape per syllable (wide / round / small via
 *    ParamMouthForm), for models whose MouthForm switches mouth shapes (default false = open / close only)
 *  - mouthIdle: small idle mouth moves every 8-15 s while silent (a corner lift or a press; a small yawn
 *    when sleepy) (default false)
 */
export interface Live2DMotion {
  angleX: number;
  angleY: number;
  angleZ: number;
  bodyX: number;
  eyeBall: number;
  gazeSpeed: number;
  speechShapes: boolean;
  mouthIdle: boolean;
}

export const DEFAULT_LIVE2D_MOTION: Readonly<Live2DMotion> = Object.freeze({
  angleX: 30,
  angleY: 30,
  angleZ: 8,
  bodyX: 8,
  eyeBall: 1,
  gazeSpeed: 1,
  speechShapes: false,
  mouthIdle: false,
});

/** Where a chibi frame is drawn. `renderer` / `target` are null for self-presenting (overlay canvas) portraits. */
export interface Live2DRenderSlot {
  renderer: unknown;
  target: unknown;
  width: number;
  height: number;
  /** w/h of the surface the target is shown on (1 = square); the model is fitted into it without stretching */
  aspect?: number;
}

/** One loaded model. Implemented by the Cubism runtime plug-in (not bundled: see Live2DRuntime). */
export interface Live2DModelHandle {
  /** Portrait runtimes present into their own overlay canvas, which the manager mounts into the slot. */
  readonly canvas?: HTMLCanvasElement | null;
  update(dt: number, params: Live2DParamFrame): void;
  render(slot: Live2DRenderSlot): void;
  setExpression(face: FaceType): void;
  tap?(zone: 'head' | 'body'): void;
  dispose(): void;
}

export interface Live2DLoadRequest {
  characterId: Live2DCharacterId;
  form: Live2DForm;
  /** Absolute model3.json URL (already resolved through assetUrl) */
  url: string;
  signal?: AbortSignal;
  /** manifest framing (portrait drawers); absent = whole model, bottom-aligned */
  view?: Live2DView | null;
}

/**
 * Pluggable Cubism backend. The Cubism SDK / Core is NOT part of this repo (it must be vendored by the
 * user into public/vendor/live2d/ first); until a runtime is registered every request falls back.
 */
export interface Live2DRuntime {
  readonly name: string;
  isSupported(): boolean;
  load(req: Live2DLoadRequest): Promise<Live2DModelHandle>;
}

/** Legacy id aliases -> manifest ids (the cafe barista NPC is Qwen). */
export function normalizeCharacterId(id: string | null | undefined): Live2DCharacterId | null {
  if (!id) return null;
  if (id === 'barista_01') return 'qwen';
  return (LIVE2D_CHARACTERS as readonly string[]).includes(id) ? (id as Live2DCharacterId) : null;
}
