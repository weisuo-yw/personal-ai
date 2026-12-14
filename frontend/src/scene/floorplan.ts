import type { RoomId } from '@/api/types';

/**
 * Single source of truth for room footprints (meters, three.js world space, Y-up, +Z toward the camera).
 * Used by room hitboxes (greybox-builder), privacy fog boxes (environment) and room camera targets (engine).
 * Full plan with walls / doors / waypoints: blender/floorplan.md
 *
 *   North (Z -4.46)  | bed A | bed B | bed C | bed D |
 *   Z -1.25..-0.05   |============ corridor =========| entrance (X 5.6)
 *   South (to Z 4.6) | bath    | living room  | study  |
 *                    | balcony | + dining     |kitchen |
 */
export interface RoomBounds {
  /** Center X */
  x: number;
  /** Center Z */
  z: number;
  /** Width along X */
  w: number;
  /** Depth along Z */
  d: number;
  /** Floor height (0 = ground floor; the roof terrace sits on top of the north wall) */
  y?: number;
}

export const ROOM_BOUNDS: Record<RoomId, RoomBounds> = {
  living_room: { x: -0.5, z: 2.325, w: 5.3, d: 4.55 },
  balcony: { x: -4.35, z: 3.125, w: 2.2, d: 2.95 },
  study: { x: 3.925, z: 1.0, w: 3.35, d: 1.9 },
  kitchen: { x: 3.925, z: 3.325, w: 3.35, d: 2.55 },
  bedroom_claude_a: { x: -4.125, z: -2.9, w: 2.65, d: 3.1 },
  bedroom_claude_b: { x: -1.375, z: -2.9, w: 2.65, d: 3.1 },
  bedroom_gemini_c: { x: 1.375, z: -2.9, w: 2.65, d: 3.1 },
  bedroom_deepseek_d: { x: 4.125, z: -2.9, w: 2.65, d: 3.1 },
  // Procedural until apartment.glb ships it (rooftop.ts ROOFTOP_RECT / ROOFTOP_Y)
  rooftop_terrace: { x: 3.6, z: -5.785, w: 4.3, d: 2.33, y: 2.62 },
};

/** Corridor strip connecting every bedroom door, the study door, the living room and the entrance. */
export const CORRIDOR = { x0: -5.46, x1: 5.6, z0: -1.25, z1: -0.05 } as const;

/** Decorative shared bathroom (not a RoomId): north end of the old balcony, door off the corridor's west end. */
export const BATHROOM = { x: -4.35, z: 0.83, w: 2.2, d: 1.5 } as const;
