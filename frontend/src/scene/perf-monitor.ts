import type { WebGLRenderer } from 'three';

/** One measurement window, as `window.__terrariumPerf.snapshot()` / `.measure()` return it. */
export interface PerfSnapshot {
  /** Rendered frames per second over the window */
  fps: number;
  /** Average fps of the slowest 1 % of frames (1000 / mean of the longest 1 % frame intervals) */
  low1: number;
  /** Mean / 99th percentile interval between two rendered frames, ms */
  frameMs: number;
  frameMsP99: number;
  /** Mean JS time spent inside one engine tick (simulation + all render() calls), ms */
  cpuMs: number;
  /** Per frame, summed over every render() of the frame (AO opaque + overlay passes, shadow maps, Live2D) */
  drawCalls: number;
  triangles: number;
  textures: number;
  geometries: number;
  programs: number;
  pixelRatio: number;
  canvas: string;
  frames: number;
}

const WINDOW = 600;

function mean(a: ArrayLike<number>, n: number): number {
  let s = 0;
  for (let i = 0; i < n; i++) s += a[i];
  return n ? s / n : 0;
}

/**
 * Frame-time probe for the scene engine. Always records (a few float writes per frame, no allocation); the
 * on-screen HUD only exists with `?perf=1`. `window.__terrariumPerf.measure(5)` resolves with a PerfSnapshot
 * after 5 s, so benchmarks can be scripted from DevTools or an automated browser.
 */
export class PerfMonitor {
  private readonly intervals = new Float32Array(WINDOW);
  private readonly cpu = new Float32Array(WINDOW);
  private count = 0;
  private head = 0;
  private lastFrameAt = 0;
  private tickStart = 0;
  private pendingInterval = -1;
  private calls = 0;
  private triangles = 0;
  private hud: HTMLDivElement | null = null;
  private hudAt = 0;
  private readonly sorted = new Float32Array(WINDOW);

  constructor(private readonly renderer: WebGLRenderer) {
    // Several render() calls per frame (AO passes, Live2D chibis): count the whole frame, reset by hand
    renderer.info.autoReset = false;
    if (typeof window === 'undefined') return;
    const w = window as unknown as { __terrariumPerf?: PerfMonitor };
    w.__terrariumPerf = this;
    if (new URLSearchParams(window.location.search).get('perf') === '1') this.createHud();
  }

  /** Call right after the budget decided to render this frame. */
  begin(now: number): void {
    this.pendingInterval = this.lastFrameAt > 0 ? now - this.lastFrameAt : -1;
    this.lastFrameAt = now;
    this.tickStart = performance.now();
    this.renderer.info.reset();
  }

  /** Call after the last render() of the frame. */
  end(): void {
    const info = this.renderer.info.render;
    this.calls = info.calls;
    this.triangles = info.triangles;
    if (this.pendingInterval < 0) return;
    this.intervals[this.head] = this.pendingInterval;
    this.cpu[this.head] = performance.now() - this.tickStart;
    this.head = (this.head + 1) % WINDOW;
    if (this.count < WINDOW) this.count++;
    if (this.hud && this.tickStart - this.hudAt > 250) {
      this.hudAt = this.tickStart;
      this.paintHud();
    }
  }

  /** Statistics over the last `frames` rendered frames (default: the whole 600-frame window). */
  snapshot(frames = this.count): PerfSnapshot {
    const n = Math.max(0, Math.min(frames, this.count));
    // the most recent n entries of the ring buffer
    for (let i = 0; i < n; i++) this.sorted[i] = this.intervals[(this.head - 1 - i + WINDOW * 2) % WINDOW];
    const recent = this.sorted.subarray(0, n);
    const avg = mean(recent, n);
    const cpuRecent = new Float32Array(n);
    for (let i = 0; i < n; i++) cpuRecent[i] = this.cpu[(this.head - 1 - i + WINDOW * 2) % WINDOW];
    recent.sort();
    const worst = Math.max(1, Math.floor(n * 0.01));
    let worstSum = 0;
    for (let i = n - worst; i < n; i++) worstSum += recent[i];
    const mem = this.renderer.info.memory;
    const el = this.renderer.domElement;
    return {
      fps: avg > 0 ? round(1000 / avg) : 0,
      low1: worstSum > 0 ? round(1000 / (worstSum / worst)) : 0,
      frameMs: round(avg, 2),
      frameMsP99: n ? round(recent[Math.min(n - 1, Math.floor(n * 0.99))], 2) : 0,
      cpuMs: round(mean(cpuRecent, n), 2),
      drawCalls: this.calls,
      triangles: this.triangles,
      textures: mem.textures,
      geometries: mem.geometries,
      programs: this.renderer.info.programs?.length ?? 0,
      pixelRatio: round(this.renderer.getPixelRatio(), 2),
      canvas: `${el.width}x${el.height}`,
      frames: n,
    };
  }

  /** Clears the window, waits `seconds`, then returns the statistics of exactly that period. */
  measure(seconds = 5): Promise<PerfSnapshot> {
    this.count = 0;
    this.head = 0;
    this.lastFrameAt = 0;
    return new Promise((resolve) => setTimeout(() => resolve(this.snapshot()), seconds * 1000));
  }

  private createHud(): void {
    if (typeof document === 'undefined') return;
    const d = document.createElement('div');
    d.style.cssText =
      'position:fixed;left:8px;bottom:8px;z-index:9999;pointer-events:none;font:11px/1.45 ui-monospace,Consolas,monospace;' +
      'color:#e2f2eb;background:rgba(15,23,42,.78);padding:6px 9px;border-radius:6px;white-space:pre;';
    document.body.appendChild(d);
    this.hud = d;
  }

  private paintHud(): void {
    if (!this.hud) return;
    const s = this.snapshot(Math.min(this.count, 240));
    this.hud.textContent =
      `${s.fps} fps  1%low ${s.low1}  ${s.frameMs} ms (p99 ${s.frameMsP99})\n` +
      `cpu ${s.cpuMs} ms  calls ${s.drawCalls}  tris ${(s.triangles / 1000).toFixed(1)}k\n` +
      `tex ${s.textures}  geo ${s.geometries}  prog ${s.programs}  dpr ${s.pixelRatio}  ${s.canvas}`;
  }

  dispose(): void {
    this.hud?.remove();
    this.hud = null;
    this.renderer.info.autoReset = true;
    const w = typeof window !== 'undefined' ? (window as unknown as { __terrariumPerf?: PerfMonitor }) : null;
    if (w?.__terrariumPerf === this) delete w.__terrariumPerf;
  }
}

function round(v: number, digits = 1): number {
  const k = 10 ** digits;
  return Math.round(v * k) / k;
}
