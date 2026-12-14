import type { FaceType } from '@/api/types';
import { DEFAULT_LIVE2D_MOTION, type Live2DMotion, type Live2DParamFrame } from './types';

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Per-face parameter bias: resting eye openness + mouth form (-1 frown .. +1 smile). */
const FACE_BIAS: Record<FaceType, { eye: number; form: number }> = {
  neutral: { eye: 1, form: 0.1 },
  happy: { eye: 0.85, form: 0.8 },
  smug: { eye: 0.6, form: 0.5 },
  annoyed: { eye: 0.75, form: -0.5 },
  sleepy: { eye: 0.3, form: 0 },
  panic: { eye: 1, form: -0.3 },
  focused: { eye: 0.85, form: 0 },
  shamed: { eye: 0.7, form: -0.1 },
  rage: { eye: 0.8, form: -0.9 },
};

export interface SpeechSegment {
  start: number;
  end: number;
  amp: number;
  /** ParamMouthForm for this syllable (only with mouth shapes: wide +0.9 / round -1 / small +0.5) */
  form?: number;
}

/** Syllable mouth shapes for models whose ParamMouthForm switches drawn mouths (manifest motion.speechShapes). */
export const SPEECH_SHAPES = {
  wide: { form: 0.9, amp: [0.45, 0.85] },
  round: { form: -1, amp: [0.25, 0.5] },
  small: { form: 0.5, amp: [0.15, 0.3] },
} as const;
/** a clause's last syllable closes down before the pause */
const CLAUSE_END_AMP = 0.6;

const PUNCT = /[，。！？、；：,.!?;:…\n—~～]/;
const SYLLABLE_SEC = 0.14; // ~7 Hz, inside the roadmap's 6-8 Hz band
const PAUSE_SEC = 0.22;
const MAX_SPEECH_SEC = 12;

/** Deterministic 0.45..0.95 mouth amplitude per character (vowel-ish variety without any audio). */
function ampFor(ch: string): number {
  return 0.45 + ((ch.codePointAt(0)! * 2654435761) % 1000) / 1000 * 0.5;
}

/** Deterministic syllable shape per character: about half wide, a quarter round, a quarter small. */
function shapeFor(ch: string): { form: number; amp: number } {
  const cp = ch.codePointAt(0)!;
  const pick = (cp * 2246822519) % 997 % 100;
  const r = ((cp * 3266489917) % 1009) / 1009;
  const s = pick < 50 ? SPEECH_SHAPES.wide : pick < 75 ? SPEECH_SHAPES.round : SPEECH_SHAPES.small;
  return { form: s.form, amp: s.amp[0] + (s.amp[1] - s.amp[0]) * r };
}

/**
 * Text-rhythm pseudo lip sync: one open/close beat per character, a short rest on punctuation. With `shapes`
 * every syllable also gets a mouth shape (form) and the opening that suits it, and a clause's last syllable
 * closes down (x0.6) before the pause.
 */
export function buildSpeechTimeline(text: string, shapes = false): SpeechSegment[] {
  const segs: SpeechSegment[] = [];
  const chars = Array.from(text);
  let t = 0;
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (t > MAX_SPEECH_SEC) break;
    if (/\s/.test(ch)) {
      t += SYLLABLE_SEC * 0.5;
    } else if (PUNCT.test(ch)) {
      t += PAUSE_SEC;
    } else if (shapes) {
      const { form, amp } = shapeFor(ch);
      const next = chars.slice(i + 1).find((c) => !/\s/.test(c));
      const clauseEnd = next === undefined || PUNCT.test(next);
      segs.push({ start: t, end: t + SYLLABLE_SEC, amp: +(amp * (clauseEnd ? CLAUSE_END_AMP : 1)).toFixed(3), form });
      t += SYLLABLE_SEC;
    } else {
      segs.push({ start: t, end: t + SYLLABLE_SEC, amp: ampFor(ch) });
      t += SYLLABLE_SEC;
    }
  }
  return segs;
}

/** RMS 0..1 from an AnalyserNode (P4 audio path); 0 when the node is missing or silent. */
export function readAnalyserLevel(node: Pick<AnalyserNode, 'fftSize' | 'getByteTimeDomainData'> | null | undefined, buf?: Uint8Array): number {
  if (!node) return 0;
  const data = buf && buf.length >= node.fftSize ? buf : new Uint8Array(node.fftSize);
  node.getByteTimeDomainData(data as Uint8Array<ArrayBuffer>);
  let sum = 0;
  for (let i = 0; i < node.fftSize; i++) {
    const v = (data[i] - 128) / 128;
    sum += v * v;
  }
  return clamp(Math.sqrt(sum / node.fftSize) * 3, 0, 1);
}

export interface DriverOptions {
  /** injectable randomness (tests) */
  random?: () => number;
  /** per-model motion range (manifest `motion`); missing keys = DEFAULT_LIVE2D_MOTION */
  motion?: Partial<Live2DMotion> | null;
}

/**
 * Pure per-frame parameter driver: emotion -> eye / mouth bias, text-rhythm (or audio RMS) -> ParamMouthOpenY,
 * random blinks, smoothed pointer gaze and breathing. It owns its own clock (advanced by `step(dt)`), so it
 * is deterministic and independent of the Cubism runtime.
 */
export class Live2DParamDriver {
  private clock = 0;
  private face: FaceType = 'neutral';
  private mood = 0;
  private timeline: SpeechSegment[] = [];
  private speechStart = 0;
  private audioNode: Parameters<typeof readAnalyserLevel>[0] = null;
  private audioBuf: Uint8Array | undefined;
  private mouth = 0;
  /** smoothed per-syllable mouth shape while speaking with speechShapes (null = use the face's form) */
  private speechForm: number | null = null;
  /** idle mouth move (motion.mouthIdle): next start time and the running one */
  private nextMouthIdleAt = -1; // -1 = not scheduled yet (no randomness is drawn unless mouthIdle is on)
  private mouthIdle: { start: number; dur: number; kind: 'lift' | 'press' | 'yawn' } | null = null;
  private gazeTarget = { x: 0, y: 0 };
  private gaze = { x: 0, y: 0 };
  private nextBlinkAt: number;
  private blinkStart = -1;
  private readonly rand: () => number;
  private motion: Live2DMotion = { ...DEFAULT_LIVE2D_MOTION };

  constructor(opts: DriverOptions = {}) {
    this.rand = opts.random ?? Math.random;
    this.setMotion(opts.motion);
    this.nextBlinkAt = this.blinkInterval();
  }

  private blinkInterval(): number {
    return 2.5 + this.rand() * 3.5;
  }

  private mouthIdleInterval(): number {
    return 8 + this.rand() * 7;
  }

  /** null / undefined restores the default range */
  setMotion(motion: Partial<Live2DMotion> | null | undefined): void {
    this.motion = { ...DEFAULT_LIVE2D_MOTION, ...(motion ?? {}) };
  }

  setFace(face: FaceType): void {
    this.face = face;
  }

  /** resident.mood (-50..50 in the backend): nudges the smile / frown on top of the face preset */
  setMood(mood: number): void {
    this.mood = Number.isFinite(mood) ? clamp(mood / 50, -1, 1) : 0;
  }

  speak(text: string, audioNode?: Parameters<typeof readAnalyserLevel>[0]): void {
    this.audioNode = audioNode ?? null;
    this.timeline = audioNode ? [] : buildSpeechTimeline(text, this.motion.speechShapes);
    this.speechStart = this.clock;
    this.mouthIdle = null;
  }

  stopSpeaking(): void {
    this.timeline = [];
    this.audioNode = null;
  }

  /** nx / ny in -1..1 (pointer relative to the portrait centre, y up positive) */
  lookAt(nx: number, ny: number): void {
    this.gazeTarget = { x: clamp(nx || 0, -1, 1), y: clamp(ny || 0, -1, 1) };
  }

  isSpeaking(): boolean {
    return this.audioNode !== null || this.timeline.length > 0;
  }

  /** current syllable's opening, and its shape (undefined between syllables / without shapes) */
  private textMouth(): { open: number; form?: number } {
    const t = this.clock - this.speechStart;
    const last = this.timeline[this.timeline.length - 1];
    if (!last || t > last.end) {
      this.timeline = [];
      return { open: 0 };
    }
    for (const s of this.timeline) {
      if (t >= s.start && t < s.end) return { open: s.amp * Math.sin(((t - s.start) / (s.end - s.start)) * Math.PI), form: s.form };
    }
    return { open: 0 };
  }

  /**
   * Idle mouth move (motion.mouthIdle, silent only): every 8-15 s a short corner lift or press on MouthForm,
   * or, when sleepy, now and then a small yawn (round mouth opening to ~0.45 and closing over 2.4 s).
   */
  private idleMouth(): { formOffset: number; open: number; form: number | null } {
    const none = { formOffset: 0, open: 0, form: null };
    if (!this.motion.mouthIdle) return none;
    if (this.nextMouthIdleAt < 0) this.nextMouthIdleAt = this.clock + this.mouthIdleInterval();
    if (this.isSpeaking()) {
      // talking replaces the idle move; the next one comes a full interval after the speech
      this.mouthIdle = null;
      this.nextMouthIdleAt = Math.max(this.nextMouthIdleAt, this.clock + 8);
      return none;
    }
    if (!this.mouthIdle && this.clock >= this.nextMouthIdleAt) {
      const r = this.rand();
      const kind = this.face === 'sleepy' && r < 0.6 ? 'yawn' : r < 0.55 ? 'lift' : 'press';
      this.mouthIdle = { start: this.clock, dur: kind === 'yawn' ? 2.4 : kind === 'lift' ? 0.8 : 1, kind };
    }
    const m = this.mouthIdle;
    if (!m) return none;
    const p = (this.clock - m.start) / m.dur;
    if (p >= 1) {
      this.mouthIdle = null;
      this.nextMouthIdleAt = this.clock + this.mouthIdleInterval();
      return none;
    }
    if (m.kind === 'yawn') {
      // rise 0..0.35, hold, fall 0.6..1 (smoothstep ends)
      const ss = (x: number) => x * x * (3 - 2 * x);
      const env = p < 0.35 ? ss(p / 0.35) : p < 0.6 ? 1 : ss(1 - (p - 0.6) / 0.4);
      return { formOffset: 0, open: 0.45 * env, form: -1 };
    }
    const env = Math.sin(p * Math.PI);
    return { formOffset: (m.kind === 'lift' ? 0.4 : -0.55) * env, open: 0, form: null };
  }

  step(dt: number): Live2DParamFrame {
    const d = clamp(dt, 0, 0.25);
    this.clock += d;

    const text = this.audioNode ? { open: readAnalyserLevel(this.audioNode, this.audioBuf) } : this.textMouth();
    const rawMouth = text.open;
    // fast attack / slower release so the mouth neither snaps nor sticks
    this.mouth += (rawMouth - this.mouth) * (rawMouth > this.mouth ? 0.6 : 0.3);
    if (this.mouth < 0.01) this.mouth = 0;
    const bias = FACE_BIAS[this.face] ?? FACE_BIAS.neutral;
    const restForm = clamp(bias.form + this.mood * 0.3, -1, 1);
    // syllable shapes: move quickly toward each syllable's form; at a punctuation pause drift back to the rest
    // form, so the closed mouth there is the face's own (not a pressed line left over from a round syllable)
    if (this.motion.speechShapes && this.isSpeaking()) {
      const target = text.form ?? restForm;
      const rate = text.form === undefined ? 0.25 : 0.6;
      this.speechForm = this.speechForm === null ? target : this.speechForm + (target - this.speechForm) * rate;
    } else {
      this.speechForm = null;
    }
    const idle = this.idleMouth();

    let blink = 1;
    if (this.blinkStart < 0 && this.clock >= this.nextBlinkAt) this.blinkStart = this.clock;
    if (this.blinkStart >= 0) {
      const p = (this.clock - this.blinkStart) / 0.16;
      if (p >= 1) {
        this.blinkStart = -1;
        this.nextBlinkAt = this.clock + this.blinkInterval();
      } else {
        blink = Math.abs(p * 2 - 1); // 1 -> 0 -> 1
      }
    }
    const eye = clamp(bias.eye * blink, 0, 1);

    const mo = this.motion;
    const k = 1 - Math.pow(0.001, d * mo.gazeSpeed); // ~ frame-rate independent smoothing
    this.gaze.x += (this.gazeTarget.x - this.gaze.x) * k;
    this.gaze.y += (this.gazeTarget.y - this.gaze.y) * k;

    return {
      angleX: this.gaze.x * mo.angleX,
      angleY: this.gaze.y * mo.angleY,
      angleZ: this.gaze.x * -mo.angleZ,
      bodyAngleX: this.gaze.x * mo.bodyX,
      eyeBallX: this.gaze.x * mo.eyeBall,
      eyeBallY: this.gaze.y * mo.eyeBall,
      eyeLOpen: eye,
      eyeROpen: eye,
      mouthOpenY: clamp(Math.max(this.mouth, idle.open), 0, 1),
      mouthForm:
        this.speechForm !== null
          ? clamp(this.speechForm, -1, 1)
          : idle.form !== null
            ? idle.form
            : clamp(bias.form + this.mood * 0.3 + (this.mouth > 0.05 ? 0.1 : 0) + idle.formOffset, -1, 1),
      breath: 0.5 + 0.5 * Math.sin(this.clock * 1.4),
    };
  }
}
