import type { InnerThought, OpenIntention, ResidentState, Temperament } from '@/api/types';
import { eventTimeMs } from '@/stores/event-feed';
import { isSleepActivity } from './expression';

/**
 * "Digital life" inner drive: pure parsing + display rules for the head thought bubble, the quiet marker and
 * the stress glow. Every field is optional — an older backend without them must render exactly as before.
 */

/** An inner thought stays meaningful for 15 minutes after `at` */
export const THOUGHT_TTL_MS = 15 * 60_000;
/** Full bubble lifetime bounds (s): longer thoughts linger a bit longer */
export const THOUGHT_BUBBLE_MIN_MS = 12_000;
export const THOUGHT_BUBBLE_MAX_MS = 18_000;
const THOUGHT_BUBBLE_MS_PER_CHAR = 200;
/** The last part of the bubble lifetime is a linear fade-out */
export const THOUGHT_FADE_MS = 1_600;
/** Stress at / above this reads as agitated (warm orange tint) */
export const STRESS_THRESHOLD = 60;

type Raw = Record<string, unknown>;

function parseMaybeJson(val: unknown): unknown {
  if (typeof val !== 'string') return val;
  const s = val.trim();
  if (!s || (s[0] !== '{' && s[0] !== '[')) return val;
  try {
    return JSON.parse(s);
  } catch {
    return val;
  }
}

function finiteNumber(val: unknown): number | undefined {
  const n = typeof val === 'string' && val.trim() ? Number(val) : val;
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined;
}

function clamp100(n: number): number {
  return Math.max(0, Math.min(100, n));
}

export function normalizeInnerThought(raw: unknown): InnerThought | null {
  const obj = parseMaybeJson(raw);
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const o = obj as Raw;
  const text = String(o.text ?? o.thought ?? o.content ?? '').trim();
  const at = (o.at ?? o.ts ?? o.created_at) as InnerThought['at'] | undefined;
  if (!text || at === undefined || at === null || at === '') return null;
  const stress = finiteNumber(o.stress);
  return { text, at, ...(stress !== undefined ? { stress: clamp100(stress) } : {}) };
}

export function normalizeIntentions(raw: unknown): OpenIntention[] {
  const list = parseMaybeJson(raw);
  if (!Array.isArray(list)) return [];
  const out: OpenIntention[] = [];
  list.forEach((item, idx) => {
    if (typeof item === 'string') {
      if (item.trim()) out.push({ id: `i-${idx}`, topic: item.trim() });
      return;
    }
    if (!item || typeof item !== 'object') return;
    const o = item as Raw;
    const topic = String(o.topic ?? o.title ?? o.text ?? '').trim();
    if (!topic) return;
    const tension = finiteNumber(o.tension);
    out.push({
      id: (o.id as OpenIntention['id']) ?? `i-${idx}`,
      topic,
      ...(tension !== undefined ? { tension } : {}),
    });
  });
  return out;
}

export function normalizeTemperament(raw: unknown): Temperament | undefined {
  const obj = parseMaybeJson(raw);
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return undefined;
  const o = obj as Raw;
  const tagsRaw = parseMaybeJson(o.trait_tags);
  const tags = Array.isArray(tagsRaw)
    ? tagsRaw.map((t) => String(t).trim()).filter(Boolean)
    : typeof tagsRaw === 'string'
      ? tagsRaw.split(/[,，、]/).map((t) => t.trim()).filter(Boolean)
      : [];
  const out: Temperament = { trait_tags: tags };
  for (const key of ['sensitivity', 'resilience', 'enthusiasm', 'metabolism'] as const) {
    const n = finiteNumber(o[key]);
    if (n !== undefined) out[key] = n;
  }
  return out;
}

/**
 * The inner-life fields present on a raw resident row (snapshot or `resident_vitals` tick), normalized.
 * Absent keys stay absent so a partial tick never wipes what the snapshot gave.
 */
export function extractInnerLife(raw: Raw): Partial<Pick<ResidentState, 'inner_thought' | 'stress' | 'quiet_until' | 'open_intentions' | 'temperament'>> {
  const out: ReturnType<typeof extractInnerLife> = {};
  if ('inner_thought' in raw) out.inner_thought = normalizeInnerThought(raw.inner_thought);
  const stress = finiteNumber(raw.stress);
  if (stress !== undefined) out.stress = clamp100(stress);
  if ('quiet_until' in raw) {
    const ms = raw.quiet_until === null || raw.quiet_until === undefined ? NaN : eventTimeMs(raw.quiet_until);
    out.quiet_until = Number.isFinite(ms) ? ms : null;
  }
  if ('open_intentions' in raw) out.open_intentions = normalizeIntentions(raw.open_intentions);
  if ('temperament' in raw) {
    const t = normalizeTemperament(raw.temperament);
    if (t) out.temperament = t;
  }
  return out;
}

function sleeping(activity: string | undefined): boolean {
  return isSleepActivity(String(activity || ''));
}

/** Thought is shown when it has text, is at most 15 min old and she is not asleep. */
export function isThoughtActive(
  thought: InnerThought | null | undefined,
  activity: string | undefined,
  now: number,
): boolean {
  if (!thought || typeof thought.text !== 'string' || !thought.text.trim()) return false;
  if (sleeping(activity)) return false;
  const at = eventTimeMs(thought.at);
  if (!Number.isFinite(at)) return false;
  return now - at <= THOUGHT_TTL_MS;
}

export function thoughtBubbleDurationMs(text: string): number {
  const len = Array.from(String(text || '').trim()).length;
  return Math.max(THOUGHT_BUBBLE_MIN_MS, Math.min(THOUGHT_BUBBLE_MAX_MS, THOUGHT_BUBBLE_MIN_MS + len * THOUGHT_BUBBLE_MS_PER_CHAR));
}

/** 1 while fully shown, linear fade over the last THOUGHT_FADE_MS, 0 once the lifetime is over. */
export function thoughtBubbleOpacity(elapsedMs: number, durationMs: number): number {
  if (elapsedMs < 0) return 1;
  if (elapsedMs >= durationMs) return 0;
  const fadeStart = durationMs - THOUGHT_FADE_MS;
  return elapsedMs <= fadeStart ? 1 : Math.max(0, (durationMs - elapsedMs) / THOUGHT_FADE_MS);
}

/** Do-not-disturb quiet period she chose herself (not shown while asleep: sleep is its own state). */
export function isQuietNow(quietUntil: unknown, activity: string | undefined, now: number): boolean {
  if (quietUntil === null || quietUntil === undefined || sleeping(activity)) return false;
  const ms = eventTimeMs(quietUntil);
  return Number.isFinite(ms) && ms > now;
}

export function isStressed(stress: unknown): boolean {
  return typeof stress === 'number' && Number.isFinite(stress) && stress >= STRESS_THRESHOLD;
}

/** 0 below the threshold, then 0.4 → 1 as stress climbs from 60 to 100 (drives the head glow strength). */
export function stressGlowLevel(stress: unknown): number {
  if (!isStressed(stress)) return 0;
  return 0.4 + 0.6 * Math.min(1, ((stress as number) - STRESS_THRESHOLD) / (100 - STRESS_THRESHOLD));
}

export type ThoughtMode = 'none' | 'bubble' | 'badge';

export interface ThoughtView {
  mode: ThoughtMode;
  text: string;
  /** Bubble opacity (1 for the badge) */
  opacity: number;
}

interface ShownThought {
  key: string;
  shownAt: number;
  durationMs: number;
}

const NO_THOUGHT: ThoughtView = { mode: 'none', text: '', opacity: 0 };

/**
 * Per-resident bubble lifecycle. A thought (identified by text + timestamp) pops a bubble once, lingers
 * 12-18 s, fades out and then shrinks to a light 💭 corner badge until its 15-minute validity ends.
 * Re-delivery of the same thought (snapshot refresh, vitals tick, WS event) never restarts the bubble.
 */
export class ThoughtBubbleTracker {
  private shown = new Map<string, ShownThought>();

  view(id: string, thought: InnerThought | null | undefined, activity: string | undefined, now: number): ThoughtView {
    if (!thought || !isThoughtActive(thought, activity, now)) return NO_THOUGHT;
    const key = `${thought.text.trim()}\u0001${eventTimeMs(thought.at)}`;
    let entry = this.shown.get(id);
    if (!entry || entry.key !== key) {
      entry = { key, shownAt: now, durationMs: thoughtBubbleDurationMs(thought.text) };
      this.shown.set(id, entry);
    }
    const opacity = thoughtBubbleOpacity(now - entry.shownAt, entry.durationMs);
    return opacity > 0
      ? { mode: 'bubble', text: thought.text.trim(), opacity }
      : { mode: 'badge', text: thought.text.trim(), opacity: 1 };
  }

  /** Ends the current bubble early (she starts speaking out loud): only the corner badge remains. */
  collapse(id: string, now: number): void {
    const entry = this.shown.get(id);
    if (entry) entry.shownAt = Math.min(entry.shownAt, now - entry.durationMs);
  }
}
