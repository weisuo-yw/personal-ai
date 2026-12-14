import type * as THREE from 'three';
import type { ActionClipName, FaceType, PoseType, ResidentId } from '@/api/types';
import type { PartStat } from './recolor';
import type { NormalizedAppearance } from './wardrobe';

/** Per-frame head anchors in frame pixels (scripts/lib/head-anchor.mjs): top line, centre x, width, tilt deg */
export interface HeadAnchorTrack {
  top: number[];
  cx: number[];
  w: number[];
  r: number[];
}

export interface SheetActionSpec {
  url: string;
  cols: number;
  rows: number;
  frames: number;
  fps: number;
  frameW: number;
  frameH: number;
  /** Ground line as a fraction of the full frame height (stable across the clip) */
  footBottomRatio: number;
  /** Union alpha bbox of the clip inside one frame cell (px), with a small safety margin */
  cropX?: number;
  cropY?: number;
  cropW?: number;
  cropH?: number;
  /** Multiplier normalising the body to the resident's idle standing height (1.0 = same drawing scale) */
  scaleCorrection?: number;
  effectiveHeightPx?: number;
  source?: string;
  /** Head anchors for accessories; absent = accessories are not drawn on this clip */
  head?: HeadAnchorTrack;
  /** 'hide' on lying / umbrella / unstable clips */
  accessoryMode?: 'show' | 'hide';
  /** Outfit-part sheet on the same grid (scripts/segment-outfit-parts.mjs): R = part + 1, G = owner part + 1 */
  partsUrl?: string;
  /** largest frame-to-frame part-area change of the clip (segmentation QA) */
  partsQA?: number;
}

export interface ResidentAvatarManifest {
  residentId: ResidentId;
  displayName: string;
  accentColor: string;
  worldHeight: number;
  bubbleY: number;
  portraitUrl: string;
  variant?: {
    badge?: string;
    accentColor?: string;
  };
  /** Missing clips fall back to idle */
  actions: Partial<Record<ActionClipName, SheetActionSpec>>;
  /** idle's resting head tilt (deg), already subtracted from head.r */
  headTiltBaseline?: number;
  /** idle head width (px): unit of the look patterns */
  headWidthRef?: number;
  /** Outfit part names (index = parts-sheet value - 1) and their reference colours, for the looks (looks.ts) */
  parts?: string[];
  partStats?: Record<string, PartStat>;
}

/**
 * Unified avatar view interface so Stage A/B animated spritesheets can be swapped
 * for Spine 2D / Live2D in the future without touching pathfinding or drama orchestration.
 */
export interface IResidentAvatar {
  readonly residentId: ResidentId;
  readonly group: THREE.Group;
  setPose(pose: PoseType): void;
  setFace(face: FaceType): void;
  /** Spoken line (text-rhythm lip sync, or real audio level with an AnalyserNode); only the Live2D mode reacts */
  speak?(text: string, audioNode?: AnalyserNode | null): void;
  stopSpeaking?(): void;
  setAction(action: ActionClipName): void;
  setProp(prop: 'none' | 'phone' | 'pad' | 'coffee' | 'snack' | 'broom'): void;
  setFacing(dir: 1 | -1): void;
  setHighlighted(active: boolean): void;
  setColorTint(color: THREE.Color): void;
  /** Outfit look (recoloured in place, looks.ts) + head accessories (cheap when unchanged) */
  setAppearance(appearance: NormalizedAppearance): void;
  getWorldBubblePosition(out: THREE.Vector3): THREE.Vector3;
  update(dt: number, camera: THREE.Camera, jumpOffsetY: number): void;
  dispose(): void;
}
