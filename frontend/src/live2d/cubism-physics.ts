/**
 * `.physics3.json` pendulum simulation (hair / clothes sway), written for this repo from the published physics3
 * file format and the algorithm the Cubism Framework documents (pendulum strands, normalised inputs, angle / X / Y
 * outputs). No Framework source is copied: the Framework ships under the Live2D Open Software License, so this is
 * an independent implementation.
 *
 * Flow per frame (after the driver + expressions wrote the standard params, before `model.update()`):
 *   inputs  : read params (ParamAngleX, ParamBodyAngleX ...) -> normalised translation / angle of the strand root
 *   strands : verlet-like pendulum chain driven by gravity + root motion + air resistance
 *   outputs : particle direction / offset -> written (weighted) into hair / skirt params
 * The caller only steps it while the model is actually drawn, so static mode / hidden / throttled frames pause it.
 */

export interface PhysicsVec {
  x: number;
  y: number;
}

type ComponentType = 'X' | 'Y' | 'Angle';

interface PhysicsNormalization {
  min: number;
  def: number;
  max: number;
}

interface PhysicsInput {
  id: string;
  weight: number;
  type: ComponentType;
  reflect: boolean;
}

interface PhysicsOutput {
  id: string;
  vertexIndex: number;
  scale: number;
  weight: number;
  type: ComponentType;
  reflect: boolean;
}

interface PhysicsParticle {
  mobility: number;
  delay: number;
  acceleration: number;
  radius: number;
}

export interface PhysicsSetting {
  inputs: PhysicsInput[];
  outputs: PhysicsOutput[];
  particles: PhysicsParticle[];
  position: PhysicsNormalization;
  angle: PhysicsNormalization;
}

export interface PhysicsRig {
  settings: PhysicsSetting[];
}

/** The parameter arrays of a Core model (only what the simulation reads / writes). */
export interface PhysicsParams {
  ids: readonly string[];
  values: Float32Array;
  minimumValues: Float32Array;
  maximumValues: Float32Array;
  defaultValues: Float32Array;
}

const AIR_RESISTANCE = 5;
const MAXIMUM_WEIGHT = 100;
const MOVEMENT_THRESHOLD = 0.001;
/** longer gaps (tab was hidden, drawer was closed) are not integrated in one go */
const MAX_STEP = 0.1;
/** split a frame into sub-steps no longer than this (physics3 files are authored at 60 fps), so a 15 / 30 fps frame
 * integrates like the editor preview does */
const SUB_STEP = 1 / 60;
const MAX_SUB_STEPS = 6;
/** sane caps for untrusted files */
const MAX_SETTINGS = 256;
const MAX_PARTICLES = 64;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const comp = (v: unknown): ComponentType | null => (v === 'X' || v === 'Y' || v === 'Angle' ? v : null);

function paramId(v: unknown): string | null {
  if (!isRecord(v)) return null;
  if (v.Target !== undefined && v.Target !== 'Parameter') return null;
  return typeof v.Id === 'string' && v.Id ? v.Id : null;
}

function norm(v: unknown): PhysicsNormalization {
  const r = isRecord(v) ? v : {};
  return { min: num(r.Minimum), def: num(r.Default), max: num(r.Maximum) };
}

/** physics3.json -> rig; null when there is nothing usable. Malformed entries are dropped, never thrown. */
export function parsePhysics3(raw: unknown): PhysicsRig | null {
  if (!isRecord(raw) || !Array.isArray(raw.PhysicsSettings)) return null;
  const settings: PhysicsSetting[] = [];
  for (const s of raw.PhysicsSettings.slice(0, MAX_SETTINGS)) {
    if (!isRecord(s)) continue;
    const inputs: PhysicsInput[] = [];
    for (const i of Array.isArray(s.Input) ? s.Input : []) {
      if (!isRecord(i)) continue;
      const id = paramId(i.Source);
      const type = comp(i.Type);
      if (id && type) inputs.push({ id, weight: num(i.Weight), type, reflect: i.Reflect === true });
    }
    const particles: PhysicsParticle[] = [];
    for (const p of (Array.isArray(s.Vertices) ? s.Vertices : []).slice(0, MAX_PARTICLES)) {
      if (!isRecord(p)) continue;
      particles.push({ mobility: num(p.Mobility), delay: num(p.Delay), acceleration: num(p.Acceleration), radius: num(p.Radius) });
    }
    const outputs: PhysicsOutput[] = [];
    for (const o of Array.isArray(s.Output) ? s.Output : []) {
      if (!isRecord(o)) continue;
      const id = paramId(o.Destination);
      const type = comp(o.Type);
      const vertexIndex = Math.trunc(num(o.VertexIndex, -1));
      if (!id || !type || vertexIndex < 1 || vertexIndex >= particles.length) continue;
      outputs.push({ id, vertexIndex, scale: num(o.Scale, 1), weight: num(o.Weight), type, reflect: o.Reflect === true });
    }
    if (!inputs.length || !outputs.length || particles.length < 2) continue;
    const n = isRecord(s.Normalization) ? s.Normalization : {};
    settings.push({ inputs, outputs, particles, position: norm(n.Position), angle: norm(n.Angle) });
  }
  return settings.length ? { settings } : null;
}

/**
 * Maps a parameter value onto the normalised range: the parameter's mid point -> `def`, its ends -> `min` / `max`
 * (each side scaled on its own). Sign flipped unless `reflect`, matching the Cubism convention (screen y is down).
 */
export function normalizeParam(value: number, pMin: number, pMax: number, n: PhysicsNormalization, reflect: boolean): number {
  const lo = Math.min(pMin, pMax);
  const hi = Math.max(pMin, pMax);
  const v = Math.max(lo, Math.min(hi, value));
  const nLo = Math.min(n.min, n.max);
  const nHi = Math.max(n.min, n.max);
  const mid = lo + (hi - lo) / 2;
  const d = v - mid;
  let r = n.def;
  if (d > 0 && hi - mid !== 0) r = d * ((nHi - n.def) / (hi - mid)) + n.def;
  else if (d < 0 && lo - mid !== 0) r = d * ((nLo - n.def) / (lo - mid)) + n.def;
  return reflect ? r : -r;
}

/** signed angle (radians, -PI..PI) that turns direction `from` onto direction `to` */
export function directionToRadian(from: PhysicsVec, to: PhysicsVec): number {
  let r = Math.atan2(to.y, to.x) - Math.atan2(from.y, from.x);
  while (r < -Math.PI) r += Math.PI * 2;
  while (r > Math.PI) r -= Math.PI * 2;
  return r;
}

interface Strand {
  pos: PhysicsVec[];
  last: PhysicsVec[];
  vel: PhysicsVec[];
  lastGravity: PhysicsVec[];
}

/** One model's physics state. `evaluate` mutates the model's parameter values in place. */
export class CubismPhysics {
  readonly gravity: PhysicsVec = { x: 0, y: -1 };
  readonly wind: PhysicsVec = { x: 0, y: 0 };
  private readonly strands: Strand[];
  /** parameter index per input / output id (-1 = not in this model: skipped) */
  private readonly index = new Map<string, number>();

  constructor(
    readonly rig: PhysicsRig,
    ids: readonly string[],
  ) {
    ids.forEach((id, i) => this.index.set(id, i));
    this.strands = rig.settings.map((s) => this.initialStrand(s));
  }

  private initialStrand(s: PhysicsSetting): Strand {
    const pos: PhysicsVec[] = [];
    let y = 0;
    for (let i = 0; i < s.particles.length; i++) {
      if (i > 0) y += s.particles[i].radius;
      pos.push({ x: 0, y });
    }
    return {
      pos,
      last: pos.map((p) => ({ ...p })),
      vel: pos.map(() => ({ x: 0, y: 0 })),
      lastGravity: pos.map(() => ({ x: 0, y: 1 })),
    };
  }

  /** Back to the rest pose (e.g. after a long pause, so hair does not whip on resume). */
  reset(): void {
    this.rig.settings.forEach((s, i) => (this.strands[i] = this.initialStrand(s)));
  }

  /** Steps the simulation by `dt` seconds and writes every output. dt <= 0 (paused) only re-applies the pose. */
  evaluate(p: PhysicsParams, dt: number): void {
    const step = Math.min(MAX_STEP, Math.max(0, Number.isFinite(dt) ? dt : 0));
    const subs = step > 0 ? Math.min(MAX_SUB_STEPS, Math.ceil(step / SUB_STEP)) : 0;
    const sub = subs ? step / subs : 0;
    for (let si = 0; si < this.rig.settings.length; si++) {
      const s = this.rig.settings[si];
      const strand = this.strands[si];
      if (subs) {
        const { translation, angle } = this.inputs(s, p);
        for (let k = 0; k < subs; k++) this.updateStrand(s, strand, translation, angle, sub);
      }
      this.outputs(s, strand, p);
    }
  }

  private inputs(s: PhysicsSetting, p: PhysicsParams): { translation: PhysicsVec; angle: number } {
    const t = { x: 0, y: 0 };
    let angle = 0;
    for (const input of s.inputs) {
      const i = this.index.get(input.id);
      if (i === undefined) continue;
      const w = input.weight / MAXIMUM_WEIGHT;
      const v = p.values[i];
      if (input.type === 'X') t.x += normalizeParam(v, p.minimumValues[i], p.maximumValues[i], s.position, input.reflect) * w;
      else if (input.type === 'Y') t.y += normalizeParam(v, p.minimumValues[i], p.maximumValues[i], s.position, input.reflect) * w;
      else angle += normalizeParam(v, p.minimumValues[i], p.maximumValues[i], s.angle, input.reflect) * w;
    }
    const r = (-angle * Math.PI) / 180;
    return { translation: { x: t.x * Math.cos(r) - t.y * Math.sin(r), y: t.x * Math.sin(r) + t.y * Math.cos(r) }, angle };
  }

  private updateStrand(s: PhysicsSetting, st: Strand, root: PhysicsVec, angleDeg: number, dt: number): void {
    const threshold = MOVEMENT_THRESHOLD * s.position.max;
    st.pos[0] = { x: root.x, y: root.y };
    const r = (angleDeg * Math.PI) / 180;
    // the gravity direction tilts with the head: (sin, cos) of the input angle
    let gx = Math.sin(r);
    let gy = Math.cos(r);
    const gl = Math.hypot(gx, gy) || 1;
    gx /= gl;
    gy /= gl;
    for (let i = 1; i < s.particles.length; i++) {
      const pt = s.particles[i];
      const prev = st.pos[i - 1];
      const cur = st.pos[i];
      const fx = gx * pt.acceleration + this.wind.x;
      const fy = gy * pt.acceleration + this.wind.y;
      st.last[i] = { x: cur.x, y: cur.y };
      const delay = pt.delay * dt * 30;
      // carry the segment along with the change of gravity direction, damped by air resistance
      const rad = directionToRadian(st.lastGravity[i], { x: gx, y: gy }) / AIR_RESISTANCE;
      const dx = cur.x - prev.x;
      const dy = cur.y - prev.y;
      const c = Math.cos(rad);
      const sn = Math.sin(rad);
      let nx = prev.x + (c * dx - sn * dy) + st.vel[i].x * delay + fx * delay * delay;
      let ny = prev.y + (sn * dx + c * dy) + st.vel[i].y * delay + fy * delay * delay;
      // keep the segment length (radius)
      const ex = nx - prev.x;
      const ey = ny - prev.y;
      const len = Math.hypot(ex, ey);
      if (len > 0) {
        nx = prev.x + (ex / len) * pt.radius;
        ny = prev.y + (ey / len) * pt.radius;
      }
      if (Math.abs(nx) < threshold) nx = 0;
      st.pos[i] = { x: nx, y: ny };
      st.vel[i] = delay !== 0 ? { x: ((nx - st.last[i].x) / delay) * pt.mobility, y: ((ny - st.last[i].y) / delay) * pt.mobility } : { x: 0, y: 0 };
      st.lastGravity[i] = { x: gx, y: gy };
    }
  }

  private outputs(s: PhysicsSetting, st: Strand, p: PhysicsParams): void {
    for (const o of s.outputs) {
      const i = this.index.get(o.id);
      if (i === undefined) continue;
      const a = st.pos[o.vertexIndex];
      const b = st.pos[o.vertexIndex - 1];
      const t = { x: a.x - b.x, y: a.y - b.y };
      let out: number;
      if (o.type === 'X') out = t.x;
      else if (o.type === 'Y') out = t.y;
      else {
        const parent = o.vertexIndex >= 2 ? { x: b.x - st.pos[o.vertexIndex - 2].x, y: b.y - st.pos[o.vertexIndex - 2].y } : { x: -this.gravity.x, y: -this.gravity.y };
        out = directionToRadian(parent, t);
      }
      if (o.reflect) out = -out;
      let v = out * o.scale;
      if (!Number.isFinite(v)) continue;
      v = Math.max(p.minimumValues[i], Math.min(p.maximumValues[i], v));
      const w = o.weight / MAXIMUM_WEIGHT;
      p.values[i] = w >= 1 ? v : p.values[i] * (1 - w) + v * w;
    }
  }
}
