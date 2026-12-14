import type { FaceType } from '@/api/types';
import { getLive2DManager, type Live2DManager, type Live2DSession } from './manager';

/** The bit of a three.js material the binding touches (MeshBasicMaterial / MeshStandardMaterial both fit). */
export interface MapMaterialLike {
  map: unknown;
  needsUpdate: boolean;
}

/**
 * Optional Live2D "dynamic texture" mode for a 3D billboard: while the manager grants a chibi session (avatar
 * mode `live2d_chibi`, runtime + model ready, not low-power), the billboard's `map` is swapped for the shared
 * pool's render-target texture; on any loss (mode off, eco, preempted, error, dispose) the original sprite
 * texture is restored, so the town never shows an empty card.
 */
export interface ChibiBindingOptions {
  /** w/h of the quad the texture is shown on, so the model is fitted without stretching (default 1) */
  aspect?: number;
  /** fired when the texture swap becomes active / is undone (e.g. the avatar switches its card layout) */
  onActiveChange?: (active: boolean) => void;
}

export class Live2DChibiBinding {
  private session: Live2DSession | null = null;
  private original: unknown = null;
  private swapped = false;
  private attempting = false;
  private disposed = false;
  /** last requested face / mood, applied when a session arrives later */
  private face: FaceType | null = null;
  private mood: number | null = null;
  private readonly unsub: () => void;

  constructor(
    private readonly characterId: string,
    private readonly material: MapMaterialLike,
    private readonly manager: Live2DManager = getLive2DManager(),
    private readonly opts: ChibiBindingOptions = {},
  ) {
    this.unsub = manager.subscribe(() => this.refresh());
    this.refresh();
  }

  /** (Re)try to obtain a session; cheap no-op when blocked by policy or nothing changed. */
  refresh(): void {
    if (this.disposed || this.session || this.attempting || !this.manager.canTry('chibi')) return;
    this.attempting = true;
    void this.manager
      .acquire(this.characterId, 'chibi', { aspect: this.opts.aspect })
      .then((res) => {
        if (res.kind !== 'live2d') return;
        if (this.disposed) {
          res.session.release();
          return;
        }
        this.session = res.session;
        if (this.face) res.session.setFace(this.face);
        if (this.mood !== null) res.session.setMood(this.mood);
        res.session.onFallback(() => {
          this.session = null;
          this.restore();
        });
      })
      .finally(() => {
        this.attempting = false;
      });
  }

  /** Per frame (cheap): swaps the texture in after the first rendered frame so there is no blank flash. */
  update(visible = true): void {
    const s = this.session;
    if (!s) return;
    s.setVisible(visible);
    if (!this.swapped && s.hasFrame && s.texture) {
      this.original = this.material.map;
      this.material.map = s.texture;
      this.material.needsUpdate = true;
      this.swapped = true;
      this.opts.onActiveChange?.(true);
    }
  }

  setFace(face: FaceType): void {
    if (face === this.face) return;
    this.face = face;
    this.session?.setFace(face);
  }

  setMood(mood: number): void {
    if (mood === this.mood) return;
    this.mood = mood;
    this.session?.setMood(mood);
  }

  /** text rhythm lip sync, or the real audio level when an AnalyserNode (P4 audio_url) is given */
  speak(text: string, audioNode?: AnalyserNode | null): void {
    this.session?.speak(text, audioNode);
  }

  stopSpeaking(): void {
    this.session?.stopSpeaking();
  }

  get active(): boolean {
    return this.swapped;
  }

  private restore(): void {
    if (!this.swapped) return;
    this.material.map = this.original;
    this.material.needsUpdate = true;
    this.swapped = false;
    this.original = null;
    this.opts.onActiveChange?.(false);
  }

  dispose(): void {
    this.disposed = true;
    this.unsub();
    const s = this.session;
    this.session = null;
    this.restore();
    s?.release();
  }
}
