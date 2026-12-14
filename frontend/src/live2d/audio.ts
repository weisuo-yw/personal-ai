import { readAnalyserLevel } from './driver';

export { readAnalyserLevel };

/**
 * Real-audio lip sync plumbing (reserved for P4 TTS): the backend's `audio_url` / a MediaStream / an element that
 * is already playing -> AnalyserNode -> Live2DParamDriver (RMS -> ParamMouthOpenY). Nothing here plays sound
 * unless asked to, every failure (autoplay policy, CORS, decode) resolves quietly, and callers fall back to the
 * text-rhythm lip sync.
 */

export interface LipSyncTarget {
  speak(text: string, audioNode?: AnalyserNode | null): void;
  stopSpeaking?(): void;
}

export interface LipSyncAudio {
  readonly analyser: AnalyserNode;
  /** resolves false when playback was refused (autoplay policy) or failed */
  play(): Promise<boolean>;
  stop(): void;
  onEnded(cb: () => void): void;
  dispose(): void;
}

export interface AudioDeps {
  createContext?: () => AudioContext;
  createAudio?: () => HTMLAudioElement;
}

let sharedCtx: AudioContext | null = null;

/** One AudioContext for the whole app (browsers cap them); created lazily, resumed on demand. */
export function getAudioContext(deps: AudioDeps = {}): AudioContext | null {
  if (sharedCtx && sharedCtx.state !== 'closed') return sharedCtx;
  try {
    const Ctor = (globalThis as { AudioContext?: new () => AudioContext; webkitAudioContext?: new () => AudioContext }).AudioContext;
    sharedCtx = deps.createContext ? deps.createContext() : Ctor ? new Ctor() : null;
  } catch {
    sharedCtx = null;
  }
  return sharedCtx;
}

export function resetAudioContextForTests(): void {
  sharedCtx = null;
}

/** http(s) / blob / data:audio / same-origin relative paths only (the URL comes from backend payloads). */
export function isSafeAudioUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  const u = url.trim();
  if (!u) return false;
  if (/^(https?:|blob:)/i.test(u)) return true;
  if (/^data:audio\//i.test(u)) return true;
  return !/^[a-z][a-z0-9+.-]*:/i.test(u); // relative path
}

export function createLipSyncAnalyser(ctx: AudioContext, fftSize = 512, smoothing = 0.4): AnalyserNode {
  const a = ctx.createAnalyser();
  a.fftSize = fftSize;
  a.smoothingTimeConstant = smoothing;
  return a;
}

const elementSources = new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>();

function wrap(analyser: AnalyserNode, el: HTMLAudioElement | null, cleanup: () => void): LipSyncAudio {
  const endedCbs: Array<() => void> = [];
  const onEnded = () => {
    for (const cb of endedCbs.splice(0)) cb();
  };
  el?.addEventListener('ended', onEnded);
  el?.addEventListener('error', onEnded);
  return {
    analyser,
    async play() {
      if (!el) return true;
      try {
        await sharedCtx?.resume?.();
        await el.play();
        return true;
      } catch {
        return false;
      }
    },
    stop() {
      try {
        el?.pause();
      } catch {
        // already detached
      }
      onEnded();
    },
    onEnded(cb) {
      endedCbs.push(cb);
    },
    dispose() {
      el?.removeEventListener('ended', onEnded);
      el?.removeEventListener('error', onEnded);
      try {
        el?.pause();
      } catch {
        // already detached
      }
      cleanup();
      endedCbs.length = 0;
    },
  };
}

/** Taps an <audio>/<video> element that is (or will be) playing: stays audible, adds an analyser branch. */
export function analyserFromElement(el: HTMLAudioElement, deps: AudioDeps = {}): LipSyncAudio | null {
  const ctx = getAudioContext(deps);
  if (!ctx) return null;
  try {
    let src = elementSources.get(el);
    if (!src) {
      src = ctx.createMediaElementSource(el);
      elementSources.set(el, src);
    }
    const analyser = createLipSyncAnalyser(ctx);
    src.connect(analyser);
    analyser.connect(ctx.destination);
    return wrap(analyser, el, () => {
      try {
        src!.disconnect(analyser);
        analyser.disconnect();
      } catch {
        // graph already torn down
      }
    });
  } catch {
    return null;
  }
}

/** New <audio> for an `audio_url` (CORS-anonymous so the analyser may read it). null for unsafe URLs / no Web Audio. */
export function analyserFromUrl(url: string, opts: { volume?: number; muted?: boolean } & AudioDeps = {}): LipSyncAudio | null {
  if (!isSafeAudioUrl(url)) return null;
  try {
    const el = opts.createAudio ? opts.createAudio() : new Audio();
    el.crossOrigin = 'anonymous';
    el.preload = 'auto';
    el.volume = Math.max(0, Math.min(1, opts.volume ?? 1));
    el.muted = !!opts.muted;
    el.src = url.trim();
    const lip = analyserFromElement(el, opts);
    if (!lip) return null;
    const dispose = lip.dispose;
    lip.dispose = () => {
      dispose();
      el.removeAttribute?.('src');
    };
    return lip;
  } catch {
    return null;
  }
}

/** A live MediaStream (WebRTC / streamed TTS). `monitor:false` (default) analyses without playing it again. */
export function analyserFromStream(stream: MediaStream, opts: { monitor?: boolean } & AudioDeps = {}): LipSyncAudio | null {
  const ctx = getAudioContext(opts);
  if (!ctx) return null;
  try {
    const src = ctx.createMediaStreamSource(stream);
    const analyser = createLipSyncAnalyser(ctx);
    src.connect(analyser);
    if (opts.monitor) analyser.connect(ctx.destination);
    return wrap(analyser, null, () => {
      try {
        src.disconnect();
        analyser.disconnect();
      } catch {
        // graph already torn down
      }
    });
  } catch {
    return null;
  }
}

/**
 * One call for the P4 path: speak `text` on a Live2D target; with a usable `audioUrl` the mouth follows the real
 * audio (RMS), otherwise (no URL, bad URL, autoplay refused) the text-rhythm lip sync runs. Returns the audio
 * handle (dispose it when the line is replaced) or null.
 */
export function speakWithAudio(target: LipSyncTarget, text: string, audioUrl: string | null | undefined, opts: AudioDeps & { muted?: boolean; volume?: number } = {}): LipSyncAudio | null {
  const lip = audioUrl ? analyserFromUrl(audioUrl, opts) : null;
  if (!lip) {
    target.speak(text);
    return null;
  }
  target.speak(text, lip.analyser);
  lip.onEnded(() => target.stopSpeaking?.());
  void lip.play().then((ok) => {
    if (!ok) {
      lip.dispose();
      target.speak(text); // autoplay refused / failed: text rhythm instead
    }
  });
  return lip;
}
