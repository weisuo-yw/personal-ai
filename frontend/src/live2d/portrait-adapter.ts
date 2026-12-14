import type { FaceType } from '@/api/types';
import { getLive2DManager, type Live2DManager, type Live2DSession } from './manager';
import type { Live2DFallbackReason } from './types';

/** Roadmap 2.1 adapter contract (superset of the original mount / setExpression / speak / dispose). */
export interface Live2DPortraitAdapter {
  mount(host: HTMLElement, characterId: string): Promise<void> | void;
  setExpression?(face: FaceType): void;
  /** text drives the pseudo lip-sync; an AnalyserNode (P4 TTS stream) switches to real RMS lip-sync */
  speak?(text: string, audioNode?: AnalyserNode | null): void;
  setMood?(mood: number): void;
  /** ends the current line's lip sync (audio finished / replaced) */
  stopSpeaking?(): void;
  /** -1..1 normalised pointer position relative to the portrait centre */
  lookAt?(nx: number, ny: number): void;
  triggerTap?(zone: 'head' | 'body'): void;
  /** the slot registers this to drop back to the static portrait if the session is lost mid-run */
  onLost?(cb: () => void): void;
  dispose(): void;
}

/** Thrown by mount() when Live2D is unavailable: the slot catches it and keeps the WebP portrait (no logging). */
export class Live2DFallbackError extends Error {
  constructor(readonly reason: Live2DFallbackReason) {
    super(`live2d fallback: ${reason}`);
    this.name = 'Live2DFallbackError';
  }
}

/** Default adapter: a portrait session from the shared manager, driven by its own RAF loop while mounted. */
export class ManagedPortraitAdapter implements Live2DPortraitAdapter {
  private session: Live2DSession | null = null;
  private host: HTMLElement | null = null;
  private raf = 0;
  private disposed = false;
  private lostCb: (() => void) | null = null;
  private pending: { face?: FaceType; mood?: number } = {};

  constructor(private readonly manager: Live2DManager = getLive2DManager()) {}

  async mount(host: HTMLElement, characterId: string): Promise<void> {
    if (!this.manager.canTry('portrait')) throw new Live2DFallbackError('no-runtime');
    const res = await this.manager.acquire(characterId, 'portrait', { host });
    if (this.disposed) {
      if (res.kind === 'live2d') res.session.release();
      throw new Live2DFallbackError('disposed');
    }
    if (res.kind === 'fallback') throw new Live2DFallbackError(res.reason);
    this.session = res.session;
    this.host = host;
    res.session.onFallback(() => {
      this.stop();
      this.session = null;
      this.lostCb?.();
    });
    if (this.pending.face) res.session.setFace(this.pending.face);
    if (this.pending.mood !== undefined) res.session.setMood(this.pending.mood);
    window.addEventListener('pointermove', this.onPointerMove, { passive: true });
    this.raf = requestAnimationFrame(this.frame);
  }

  private frame = (t: number): void => {
    this.raf = requestAnimationFrame(this.frame);
    // closed drawer / hidden tab: the loop keeps ticking cheaply but draws nothing
    if (typeof document !== 'undefined' && document.hidden) return;
    this.manager.tickPortrait(t);
  };

  private onPointerMove = (e: PointerEvent): void => {
    const rect = this.host?.getBoundingClientRect();
    if (!rect || !rect.width || !rect.height) return;
    const nx = ((e.clientX - (rect.left + rect.width / 2)) / rect.width) * 2;
    const ny = (-(e.clientY - (rect.top + rect.height * 0.4)) / rect.height) * 2;
    this.session?.lookAt(nx, ny);
  };

  setExpression(face: FaceType): void {
    this.pending.face = face;
    this.session?.setFace(face);
  }

  setMood(mood: number): void {
    this.pending.mood = mood;
    this.session?.setMood(mood);
  }

  speak(text: string, audioNode?: AnalyserNode | null): void {
    this.session?.speak(text, audioNode);
  }

  stopSpeaking(): void {
    this.session?.stopSpeaking();
  }

  lookAt(nx: number, ny: number): void {
    this.session?.lookAt(nx, ny);
  }

  triggerTap(zone: 'head' | 'body'): void {
    this.session?.tap(zone);
  }

  onLost(cb: () => void): void {
    this.lostCb = cb;
  }

  private stop(): void {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    window.removeEventListener('pointermove', this.onPointerMove);
  }

  dispose(): void {
    this.disposed = true;
    this.stop();
    this.session?.release();
    this.session = null;
    this.host = null;
  }
}
