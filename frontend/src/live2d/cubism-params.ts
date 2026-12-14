import type { FaceType } from '@/api/types';
import { mapExpressionToFace } from '@/api/normalize';
import type { Live2DParamFrame } from './types';

/** Cubism "standard parameter" ids the driver / expressions write (see docs/live2d-roadmap.md 5.4). */
export const PARAM = {
  angleX: 'ParamAngleX',
  angleY: 'ParamAngleY',
  angleZ: 'ParamAngleZ',
  bodyAngleX: 'ParamBodyAngleX',
  eyeBallX: 'ParamEyeBallX',
  eyeBallY: 'ParamEyeBallY',
  eyeLOpen: 'ParamEyeLOpen',
  eyeROpen: 'ParamEyeROpen',
  mouthOpenY: 'ParamMouthOpenY',
  mouthForm: 'ParamMouthForm',
  breath: 'ParamBreath',
  eyeLSmile: 'ParamEyeLSmile',
  eyeRSmile: 'ParamEyeRSmile',
  browLY: 'ParamBrowLY',
  browRY: 'ParamBrowRY',
  browLAngle: 'ParamBrowLAngle',
  browRAngle: 'ParamBrowRAngle',
  browLForm: 'ParamBrowLForm',
  browRForm: 'ParamBrowRForm',
  cheek: 'ParamCheek',
} as const;

/** The 6 + neutral expression tags the v2.3 backend sends in `expression` (-> FaceType via mapExpressionToFace). */
export const BACKEND_EXPRESSIONS = ['happy', 'shy', 'angry', 'sleepy', 'surprised', 'thinking', 'neutral'] as const;
export type BackendExpression = (typeof BACKEND_EXPRESSIONS)[number];

/** Backend `expression` string (or an already-valid FaceType) -> the FaceType the Live2D layer is driven with. */
export function backendExpressionToFace(expr: unknown, fallback: FaceType = 'neutral'): FaceType {
  return mapExpressionToFace(expr, fallback);
}

export type ParamEntry = readonly [id: string, value: number];

/**
 * Driver frame -> Cubism parameter writes (Overwrite). The frame's ranges already follow the Cubism defaults
 * (angles -30..30, eyeBall -1..1, open 0..1), so this is a rename; `ParamTable` clamps to each model's own range.
 */
export function frameToParamEntries(f: Live2DParamFrame): ParamEntry[] {
  return [
    [PARAM.angleX, f.angleX],
    [PARAM.angleY, f.angleY],
    [PARAM.angleZ, f.angleZ],
    [PARAM.bodyAngleX, f.bodyAngleX],
    [PARAM.eyeBallX, f.eyeBallX],
    [PARAM.eyeBallY, f.eyeBallY],
    [PARAM.eyeLOpen, f.eyeLOpen],
    [PARAM.eyeROpen, f.eyeROpen],
    [PARAM.mouthOpenY, f.mouthOpenY],
    [PARAM.mouthForm, f.mouthForm],
    [PARAM.breath, f.breath],
  ];
}

export type BlendMode = 'Add' | 'Multiply' | 'Overwrite';

export interface ExpressionParam {
  id: string;
  value: number;
  blend: BlendMode;
}

export interface ExpressionDef {
  name: string;
  fadeIn: number;
  fadeOut: number;
  params: ExpressionParam[];
}

/**
 * Parametric stand-in for a `.exp3.json` when the model ships no matching expression file: brows / smile eyes /
 * cheek blush per face (eye openness + mouth form already come from the driver's face bias). Additive.
 */
const FACE_PRESETS: Record<FaceType, Array<[string, number]>> = {
  neutral: [],
  happy: [[PARAM.eyeLSmile, 1], [PARAM.eyeRSmile, 1], [PARAM.cheek, 0.4], [PARAM.browLY, 0.3], [PARAM.browRY, 0.3]],
  smug: [[PARAM.eyeLSmile, 0.5], [PARAM.eyeRSmile, 0.5], [PARAM.browLY, 0.2], [PARAM.browRY, -0.2], [PARAM.browRAngle, 0.3]],
  annoyed: [[PARAM.browLY, -0.4], [PARAM.browRY, -0.4], [PARAM.browLAngle, -0.5], [PARAM.browRAngle, -0.5], [PARAM.browLForm, -0.5], [PARAM.browRForm, -0.5]],
  sleepy: [[PARAM.browLY, -0.2], [PARAM.browRY, -0.2], [PARAM.eyeLSmile, 0.2], [PARAM.eyeRSmile, 0.2]],
  panic: [[PARAM.browLY, 0.9], [PARAM.browRY, 0.9], [PARAM.browLForm, 0.5], [PARAM.browRForm, 0.5]],
  focused: [[PARAM.browLY, -0.1], [PARAM.browRY, -0.1], [PARAM.browLAngle, -0.2], [PARAM.browRAngle, -0.2]],
  shamed: [[PARAM.cheek, 1], [PARAM.browLY, -0.3], [PARAM.browRY, -0.3], [PARAM.browLAngle, 0.5], [PARAM.browRAngle, 0.5]],
  rage: [[PARAM.browLY, -0.8], [PARAM.browRY, -0.8], [PARAM.browLAngle, -1], [PARAM.browRAngle, -1], [PARAM.browLForm, -0.8], [PARAM.browRForm, -0.8]],
};

export function presetExpression(face: FaceType): ExpressionDef {
  return {
    name: `preset:${face}`,
    fadeIn: 0.35,
    fadeOut: 0.35,
    params: (FACE_PRESETS[face] ?? []).map(([id, value]) => ({ id, value, blend: 'Add' as const })),
  };
}

/** Candidate `.exp3.json` names per face (the artist names them freely: the English tags + the backend synonyms). */
const EXPRESSION_ALIASES: Record<FaceType, string[]> = {
  neutral: ['neutral', 'default', 'normal', 'idle'],
  happy: ['happy', 'smile', 'joy', 'cheerful'],
  smug: ['smug', 'proud', 'playful'],
  annoyed: ['annoyed', 'sad', 'upset', 'grumpy'],
  sleepy: ['sleepy', 'tired', 'drowsy'],
  panic: ['surprised', 'panic', 'shocked'],
  focused: ['thinking', 'focused', 'serious', 'curious'],
  shamed: ['shy', 'shamed', 'embarrassed', 'blush'],
  rage: ['angry', 'rage', 'mad'],
};

const stripExp = (n: string) => n.toLowerCase().replace(/\.exp3\.json$/, '').replace(/\.json$/, '');

/** The model's own expression for this face (case-insensitive, by alias order), or null -> parametric preset. */
export function pickExpressionName(face: FaceType, available: readonly string[]): string | null {
  if (!available.length) return null;
  const norm = available.map((n) => [stripExp(n), n] as const);
  for (const alias of EXPRESSION_ALIASES[face] ?? []) {
    const hit = norm.find(([k]) => k === alias);
    if (hit) return hit[1];
  }
  for (const alias of EXPRESSION_ALIASES[face] ?? []) {
    const hit = norm.find(([k]) => k.includes(alias));
    if (hit) return hit[1];
  }
  return null;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** `.exp3.json` (Type "Live2D Expression"); null when malformed. */
export function parseExp3(name: string, raw: unknown): ExpressionDef | null {
  if (!isRecord(raw) || !Array.isArray(raw.Parameters)) return null;
  const params: ExpressionParam[] = [];
  for (const p of raw.Parameters) {
    if (!isRecord(p) || typeof p.Id !== 'string' || typeof p.Value !== 'number' || !Number.isFinite(p.Value)) continue;
    const blend: BlendMode = p.Blend === 'Multiply' ? 'Multiply' : p.Blend === 'Overwrite' ? 'Overwrite' : 'Add';
    params.push({ id: p.Id, value: p.Value, blend });
  }
  const fade = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, 0.05, 2) : 0.5);
  return { name, fadeIn: fade(raw.FadeInTime), fadeOut: fade(raw.FadeOutTime), params };
}

/** Parameter table of a loaded model: id -> index, clamped writes, defaults reset. */
export class ParamTable {
  private readonly index = new Map<string, number>();

  constructor(
    private readonly values: Float32Array,
    private readonly min: Float32Array,
    private readonly max: Float32Array,
    private readonly defaults: Float32Array,
    ids: readonly string[],
  ) {
    ids.forEach((id, i) => this.index.set(id, i));
  }

  has(id: string): boolean {
    return this.index.has(id);
  }

  get(id: string): number | undefined {
    const i = this.index.get(id);
    return i === undefined ? undefined : this.values[i];
  }

  set(id: string, value: number): void {
    const i = this.index.get(id);
    if (i === undefined || !Number.isFinite(value)) return;
    this.values[i] = clamp(value, this.min[i], this.max[i]);
  }

  resetToDefaults(): void {
    this.values.set(this.defaults);
  }

  apply(entries: Iterable<ParamEntry>): void {
    for (const [id, v] of entries) this.set(id, v);
  }

  blend(p: ExpressionParam, weight: number): void {
    const i = this.index.get(p.id);
    if (i === undefined || weight <= 0) return;
    const cur = this.values[i];
    let next: number;
    if (p.blend === 'Add') next = cur + p.value * weight;
    else if (p.blend === 'Multiply') next = cur * (1 + (p.value - 1) * weight);
    else next = cur * (1 - weight) + p.value * weight;
    this.values[i] = clamp(next, this.min[i], this.max[i]);
  }
}

interface Layer {
  def: ExpressionDef;
  weight: number;
  target: 0 | 1;
}

/** Cross-fades expressions (exp3 FadeIn/FadeOut): selecting a new one fades the others out. */
export class ExpressionMixer {
  private layers: Layer[] = [];

  /** null = back to no expression. Re-selecting the current one is a no-op. */
  select(def: ExpressionDef | null): void {
    const current = this.layers.find((l) => l.target === 1);
    if (current && def && current.def.name === def.name) return;
    for (const l of this.layers) l.target = 0;
    if (def) this.layers.push({ def, weight: 0, target: 1 });
  }

  current(): string | null {
    return this.layers.find((l) => l.target === 1)?.def.name ?? null;
  }

  step(dt: number): void {
    for (const l of this.layers) {
      const dur = l.target === 1 ? l.def.fadeIn : l.def.fadeOut;
      const k = dt / Math.max(0.01, dur);
      l.weight = l.target === 1 ? Math.min(1, l.weight + k) : Math.max(0, l.weight - k);
    }
    this.layers = this.layers.filter((l) => l.target === 1 || l.weight > 0);
  }

  /** Sine ease so the cross-fade does not start / stop abruptly. */
  apply(table: ParamTable): void {
    for (const l of this.layers) {
      const w = 0.5 - 0.5 * Math.cos(Math.PI * l.weight);
      if (w <= 0) continue;
      for (const p of l.def.params) table.blend(p, w);
    }
  }

  get layerCount(): number {
    return this.layers.length;
  }
}
