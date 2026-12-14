import * as THREE from 'three';
import type { DecorSlotType } from '@/api/types';
import { DYEABLE_TEMPLATES } from '@/api/v26-normalize';
import { paintPlaque, paintPoster, PLAQUE_PX, POSTER_PX } from './poster-art';

/**
 * Decoration catalogue: every placeable `DECOR_<item_key>` gets a cosy low-poly procedural model built
 * from boxes / cylinders in the same palette and material style as the furniture upgrades (upgrades.ts).
 *
 * Model conventions: origin at the bottom centre of the footprint, front faces +Z, footprint `w` along X
 * and `d` along Z, height `h`. Wall items hang from their origin (the wall face is the local XY plane).
 */

export type DecorMount = 'surface' | 'wall' | 'floor';

export interface DecorItemSpec {
  itemKey: string;
  /** Human-readable display label (exported in P1 whitelist JSON) */
  label?: string;
  /** Slot type the backend shop uses for this item (catalog slot_type) */
  slotType: DecorSlotType;
  mount: DecorMount;
  /** Footprint / size in metres at scale 1 (wall items: w = garland length) */
  w: number;
  d: number;
  h: number;
  /** Dynamic tinting channels exposed by meshes with `userData.tintChannel` */
  tintChannels?: Array<'primary' | 'accent'>;
  /** Default HEX color for preview / whitelist export */
  defaultColor?: string;
  /** Builds the model; `state` is the decoration's `state` object (posters / plaques render it) */
  build: (state?: Record<string, unknown> | null) => DecorModel;
  /**
   * Wall items that are framed pictures rather than garlands: kept at their natural size (not stretched to
   * the slot's span) and hung from the anchor downwards.
   */
  uniform?: boolean;
  /** Tried first when the backend's slot name is unknown to the front end (e.g. the honor plaque) */
  preferSlots?: string[];
}

/** Visual handles a model exposes for lightweight state feedback (lights on/off, mist, spinning platter). */
export interface DecorModel {
  root: THREE.Group;
  /** Emissive parts that follow state.active (string lights, star lamp, console screen) */
  glow?: THREE.Mesh[];
  /** Mist puffs (aroma diffuser): shown while active with charges left */
  mist?: THREE.Mesh[];
  /** Spinning part (turntable platter) */
  spin?: THREE.Object3D;
  /** Blinking part (pixel clock colon) */
  blink?: THREE.Mesh;
  /** Re-renders the model for a changed decoration `state` (posters / plaques) */
  update?: (state: Record<string, unknown> | null | undefined) => void;
}

/** Inventory-only items: consumables and gifts that can never be placed (never rendered even if sent). */
export const NON_PLACEABLE_ITEMS: ReadonlySet<string> = new Set([
  'pour_over_giftbox',
  'craft_soda_pack',
  'gacha_capsule',
  'scented_candle_refill',
]);

const matCache = new Map<string, THREE.MeshStandardMaterial>();

function mat(color: number, opts: Partial<THREE.MeshStandardMaterialParameters> = {}): THREE.MeshStandardMaterial {
  const key = `${color}|${JSON.stringify(opts)}`;
  let m = matCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness: 0.72, metalness: 0.05, ...opts });
    // Shared between instances: never disposed with a single removed decoration
    m.userData.shared = true;
    matCache.set(key, m);
  }
  return m;
}

/** A unique (non-cached) material for parts whose emissive / opacity is animated per instance. */
function ownMat(color: number, opts: Partial<THREE.MeshStandardMaterialParameters> = {}): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0.05, ...opts });
}

function mesh(geo: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number): THREE.Mesh {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function box(w: number, h: number, d: number, color: number, x: number, y: number, z: number, opts?: Partial<THREE.MeshStandardMaterialParameters>): THREE.Mesh {
  return mesh(new THREE.BoxGeometry(w, h, d), mat(color, opts), x, y, z);
}

function cyl(rt: number, rb: number, h: number, color: number, x: number, y: number, z: number, seg = 10, opts?: Partial<THREE.MeshStandardMaterialParameters>): THREE.Mesh {
  return mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat(color, opts), x, y, z);
}

function ball(r: number, color: number, x: number, y: number, z: number, opts?: Partial<THREE.MeshStandardMaterialParameters>): THREE.Mesh {
  return mesh(new THREE.IcosahedronGeometry(r, 0), mat(color, { flatShading: true, ...opts }), x, y, z);
}

function group(name: string, ...children: THREE.Object3D[]): THREE.Group {
  const g = new THREE.Group();
  g.name = name;
  for (const c of children) g.add(c);
  return g;
}

/** Tags a mesh with a tint channel and ensures an instance-owned material so dynamic coloring never leaks across instances. */
function tintable<T extends THREE.Mesh>(m: T, channel: 'primary' | 'accent' = 'primary'): T {
  const current = m.material as THREE.MeshStandardMaterial;
  if (current?.userData?.shared) {
    const cloned = current.clone();
    delete cloned.userData.shared;
    m.material = cloned;
  }
  m.userData.tintChannel = channel;
  return m;
}

/**
 * Applies a `#RRGGBB` dynamic custom color to a placed decoration model.
 * - Meshes tagged `tintChannel === 'primary'` take the exact custom color;
 * - Meshes tagged `tintChannel === 'accent'` take a harmonized lighter/warmer variant;
 * - If a legacy model has no explicit tint tags, safely clones & tints the first opaque non-emissive mesh.
 */
export function applyDecorTint(root: THREE.Object3D, hexColor: string | null | undefined): boolean {
  if (!hexColor || !/^#[0-9a-fA-F]{6}$/.test(hexColor.trim())) return false;
  const primary = new THREE.Color(hexColor.trim());
  const hsl = { h: 0, s: 0, l: 0 };
  primary.getHSL(hsl);
  const accent = new THREE.Color().setHSL((hsl.h + 0.04) % 1, Math.min(1, hsl.s * 0.85), Math.min(0.88, hsl.l + 0.14));

  let applied = 0;
  let fallbackMesh: THREE.Mesh | null = null;
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const ch = obj.userData.tintChannel as 'primary' | 'accent' | undefined;
    if (ch) {
      const matObj = obj.material as THREE.MeshStandardMaterial;
      if (matObj?.userData?.shared) {
        const cloned = matObj.clone();
        delete cloned.userData.shared;
        obj.material = cloned;
      }
      const targetMat = obj.material as THREE.MeshStandardMaterial;
      if (targetMat && 'color' in targetMat) {
        targetMat.color.copy(ch === 'accent' ? accent : primary);
        applied += 1;
      }
    } else if (!fallbackMesh && obj.material instanceof THREE.MeshStandardMaterial && !obj.material.transparent && !obj.material.userData?.disposeMap) {
      fallbackMesh = obj;
    }
  });

  if (applied === 0 && fallbackMesh) {
    const fm = fallbackMesh as THREE.Mesh;
    const matObj = fm.material as THREE.MeshStandardMaterial;
    const cloned = matObj.userData?.shared ? matObj.clone() : matObj;
    delete cloned.userData.shared;
    cloned.color.copy(primary);
    fm.material = cloned;
    fm.userData.tintChannel = 'primary';
    return true;
  }
  return applied > 0;
}

// ------------------------------------------------------------------------------------------ shared decor

function buildSwitchConsole(): DecorModel {
  const screen = mesh(new THREE.BoxGeometry(0.15, 0.075, 0.006), ownMat(0x1e293b, { emissive: 0x60a5fa, emissiveIntensity: 0.15 }), 0, 0.085, 0.013);
  const root = group(
    'DECOR_switch_console',
    // dock
    box(0.17, 0.07, 0.04, 0x2b3240, 0, 0.035, -0.02),
    box(0.15, 0.012, 0.03, 0x3b4a5e, 0, 0.071, -0.02),
    // tablet resting in the dock + joy-cons
    box(0.16, 0.085, 0.014, 0x111827, 0, 0.085, 0.01),
    box(0.03, 0.085, 0.016, 0xef4444, -0.095, 0.085, 0.01),
    box(0.03, 0.085, 0.016, 0x38bdf8, 0.095, 0.085, 0.01),
    screen,
    // a spare controller lying in front
    box(0.07, 0.016, 0.04, 0x475569, 0.04, 0.008, 0.04),
  );
  return { root, glow: [screen] };
}

function buildBoardGameBox(): DecorModel {
  const root = group(
    'DECOR_board_game_box',
    box(0.24, 0.05, 0.16, 0xf2c14e, -0.005, 0.025, 0),
    box(0.242, 0.012, 0.162, 0xe8834a, -0.005, 0.056, 0),
    box(0.08, 0.004, 0.1, 0xfef3c7, -0.03, 0.064, 0),
    // UNO deck + a werewolf card fanned beside the box
    box(0.05, 0.022, 0.075, 0xdc2626, 0.11, 0.011, 0.05),
    box(0.045, 0.003, 0.068, 0x1f2937, 0.095, 0.024, 0.045),
    cyl(0.012, 0.012, 0.018, 0x22c55e, 0.08, 0.009, -0.06, 8),
  );
  return { root };
}

/** Garland of bulbs along local X (length 1 m at scale 1), hanging from y = 0 against the wall plane. */
function buildFairyStringLights(): DecorModel {
  const root = group('DECOR_fairy_string_lights');
  const n = 9;
  const wire = mat(0x3f3f46);
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= 24; i++) {
    const t = i / 24;
    pts.push(new THREE.Vector3(-0.5 + t, -Math.sin(t * Math.PI) * 0.08, 0.012));
  }
  const tube = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 0.004, 4, false), wire);
  root.add(tube);
  // two tiny hooks
  root.add(box(0.012, 0.02, 0.012, 0x9ca3af, -0.5, 0, 0.006));
  root.add(box(0.012, 0.02, 0.012, 0x9ca3af, 0.5, 0, 0.006));
  const colors = [0xfde68a, 0xfca5a5, 0xa7f3d0, 0xbfdbfe, 0xfde68a];
  const glow: THREE.Mesh[] = [];
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    const c = colors[i % colors.length];
    const bulb = mesh(new THREE.IcosahedronGeometry(0.016, 0), ownMat(c, { emissive: c, emissiveIntensity: 1.1, flatShading: true }), -0.5 + t, -Math.sin(t * Math.PI) * 0.08 - 0.022, 0.018);
    bulb.castShadow = false;
    root.add(bulb);
    glow.push(bulb);
  }
  return { root, glow };
}

function buildCampingChair(): DecorModel {
  const frame = 0x52525b;
  const fabric = 0x5f8f6a;
  const root = group(
    'DECOR_balcony_camping_chair',
    // X legs
    box(0.03, 0.36, 0.03, frame, -0.2, 0.18, 0.12),
    box(0.03, 0.36, 0.03, frame, 0.2, 0.18, 0.12),
    box(0.03, 0.62, 0.03, frame, -0.2, 0.31, -0.16),
    box(0.03, 0.62, 0.03, frame, 0.2, 0.31, -0.16),
    // sling seat + back
    box(0.42, 0.04, 0.36, fabric, 0, 0.34, -0.01, { roughness: 0.95 }),
    box(0.42, 0.3, 0.04, fabric, 0, 0.52, -0.19, { roughness: 0.95 }),
    // arm rests + cup holder
    box(0.04, 0.03, 0.34, frame, -0.22, 0.46, -0.01),
    box(0.04, 0.03, 0.34, frame, 0.22, 0.46, -0.01),
    cyl(0.03, 0.025, 0.04, 0x1f2937, 0.24, 0.47, 0.13, 8),
  );
  root.children[4].rotation.x = -0.08;
  root.children[5].rotation.x = -0.18;
  return { root };
}

function buildKaraokeMic(): DecorModel {
  const mic = (x: number, color: number) => {
    const g = group('mic');
    const handle = cyl(0.014, 0.011, 0.12, color, 0, 0, 0, 8);
    handle.rotation.z = Math.PI / 2;
    const head = ball(0.026, 0x9ca3af, 0.075, 0, 0, { metalness: 0.5, roughness: 0.4 });
    g.add(handle, head);
    g.position.set(x, 0.03, 0);
    g.rotation.y = x > 0 ? 0.25 : -0.2;
    return g;
  };
  const root = group(
    'DECOR_karaoke_mic',
    box(0.18, 0.016, 0.1, 0xe2e8f0, 0, 0.008, 0),
    mic(-0.035, 0xec4899),
    mic(0.035, 0x6366f1),
  );
  root.children[1].position.z = -0.022;
  root.children[2].position.z = 0.022;
  return { root };
}

// ---------------------------------------------------------------------------------------- personal decor

function buildMiniTurntable(): DecorModel {
  const platter = group(
    'platter',
    cyl(0.062, 0.062, 0.008, 0x111827, 0, 0, 0, 16),
    cyl(0.018, 0.018, 0.01, 0xe8834a, 0, 0.002, 0, 10),
  );
  platter.position.set(-0.02, 0.058, 0);
  const root = group(
    'DECOR_mini_turntable',
    box(0.2, 0.05, 0.16, 0xa98463, 0, 0.025, 0),
    box(0.2, 0.004, 0.16, 0x8d6e53, 0, 0.051, 0),
    platter,
    // tone arm
    cyl(0.008, 0.008, 0.03, 0xc0c6cf, 0.07, 0.065, -0.05, 6, { metalness: 0.6 }),
    box(0.008, 0.006, 0.09, 0xc0c6cf, 0.06, 0.08, -0.01, { metalness: 0.6 }),
    box(0.03, 0.01, 0.02, 0x334155, 0.075, 0.055, 0.06),
  );
  root.children[4].rotation.y = 0.35;
  return { root, spin: platter };
}

function buildAromaDiffuser(): DecorModel {
  const led = mesh(new THREE.BoxGeometry(0.02, 0.008, 0.004), ownMat(0xfbbf24, { emissive: 0xfbbf24, emissiveIntensity: 0.8 }), 0, 0.03, 0.046);
  const mist: THREE.Mesh[] = [];
  for (let i = 0; i < 3; i++) {
    const puff = mesh(
      new THREE.IcosahedronGeometry(0.03, 0),
      new THREE.MeshStandardMaterial({ color: 0xf1f5f9, transparent: true, opacity: 0, depthWrite: false, roughness: 1 }),
      0,
      0.16,
      0,
    );
    puff.castShadow = false;
    puff.receiveShadow = false;
    puff.userData.phase = i / 3;
    mist.push(puff);
  }
  const root = group(
    'DECOR_aroma_diffuser',
    cyl(0.04, 0.048, 0.06, 0xd6c3a5, 0, 0.03, 0, 12),
    cyl(0.032, 0.04, 0.06, 0xf5efe6, 0, 0.09, 0, 12),
    cyl(0.012, 0.03, 0.02, 0xe7e5e4, 0, 0.13, 0, 10),
    led,
    ...mist,
  );
  return { root, mist, glow: [led] };
}

function buildFigureCase(): DecorModel {
  const glass = new THREE.MeshStandardMaterial({ color: 0xdbeafe, transparent: true, opacity: 0.25, roughness: 0.1, depthWrite: false });
  const pane = (w: number, h: number, d: number, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), glass);
    m.position.set(x, y, z);
    return m;
  };
  const root = group(
    'DECOR_figure_case',
    box(0.12, 0.02, 0.1, 0x1f2937, 0, 0.01, 0),
    box(0.12, 0.01, 0.1, 0x1f2937, 0, 0.175, 0),
    // the figure: tiny chibi with a cape
    cyl(0.018, 0.024, 0.06, 0x7c6ee6, 0, 0.05, 0, 8),
    ball(0.022, 0xfde2c4, 0, 0.1, 0),
    ball(0.024, 0x4b3b2a, 0, 0.11, -0.006),
    box(0.05, 0.05, 0.006, 0xdc2626, 0, 0.055, -0.02),
    pane(0.12, 0.15, 0.003, 0, 0.095, 0.0485),
    pane(0.12, 0.15, 0.003, 0, 0.095, -0.0485),
    pane(0.003, 0.15, 0.1, 0.0585, 0.095, 0),
    pane(0.003, 0.15, 0.1, -0.0585, 0.095, 0),
  );
  return { root };
}

function buildPixelClock(): DecorModel {
  const face = mesh(new THREE.BoxGeometry(0.11, 0.05, 0.004), ownMat(0x0f172a, { emissive: 0x22d3ee, emissiveIntensity: 0.08 }), 0, 0.042, 0.027);
  const root = group('DECOR_pixel_clock', box(0.13, 0.075, 0.05, 0xf8fafc, 0, 0.0375, 0, { roughness: 0.5 }), face);
  // 4 blocky digits + a colon
  const digitMat = ownMat(0x22d3ee, { emissive: 0x22d3ee, emissiveIntensity: 1.2 });
  const glow: THREE.Mesh[] = [];
  [-0.04, -0.018, 0.018, 0.04].forEach((x) => {
    const d = mesh(new THREE.BoxGeometry(0.014, 0.026, 0.003), digitMat, x, 0.042, 0.03);
    d.castShadow = false;
    root.add(d);
    glow.push(d);
  });
  const colon = mesh(new THREE.BoxGeometry(0.004, 0.016, 0.003), ownMat(0x22d3ee, { emissive: 0x22d3ee, emissiveIntensity: 1.2 }), 0, 0.042, 0.03);
  colon.castShadow = false;
  root.add(colon);
  return { root, glow, blink: colon };
}

function buildMiniCactus(): DecorModel {
  const green = 0x4f8f53;
  const root = group(
    'DECOR_mini_cactus',
    cyl(0.036, 0.028, 0.045, 0xe8834a, 0, 0.0225, 0, 10),
    cyl(0.034, 0.034, 0.006, 0x6b4f3a, 0, 0.044, 0, 10),
    cyl(0.018, 0.022, 0.07, green, 0, 0.08, 0, 7, { flatShading: true }),
    ball(0.019, green, 0, 0.116, 0),
    cyl(0.009, 0.01, 0.03, green, 0.024, 0.085, 0, 6, { flatShading: true }),
    ball(0.006, 0xf9a8d4, 0, 0.136, 0),
  );
  root.children[4].rotation.z = -0.5;
  return { root };
}

// ------------------------------------------------------------------------------------------ gacha prizes

function buildGachaDeskCat(): DecorModel {
  const fur = 0xf4c7a1;
  const root = group(
    'DECOR_gacha_desk_cat',
    ball(0.032, fur, 0, 0.03, 0),
    ball(0.026, fur, 0, 0.068, 0.012),
    box(0.012, 0.016, 0.008, fur, -0.014, 0.093, 0.012),
    box(0.012, 0.016, 0.008, fur, 0.014, 0.093, 0.012),
    box(0.008, 0.004, 0.002, 0x1f2937, -0.009, 0.072, 0.037),
    box(0.008, 0.004, 0.002, 0x1f2937, 0.009, 0.072, 0.037),
    cyl(0.006, 0.004, 0.05, fur, 0.03, 0.02, -0.02, 6),
  );
  root.children[6].rotation.z = 1.1;
  return { root };
}

function buildGachaMiniRobot(): DecorModel {
  const eye = ownMat(0x34d399, { emissive: 0x34d399, emissiveIntensity: 1 });
  const e1 = mesh(new THREE.BoxGeometry(0.01, 0.01, 0.003), eye, -0.012, 0.072, 0.024);
  const e2 = mesh(new THREE.BoxGeometry(0.01, 0.01, 0.003), eye, 0.012, 0.072, 0.024);
  const root = group(
    'DECOR_gacha_mini_robot',
    box(0.04, 0.035, 0.03, 0x94a3b8, 0, 0.03, 0, { metalness: 0.4 }),
    box(0.05, 0.035, 0.045, 0xcbd5e1, 0, 0.07, 0, { metalness: 0.4 }),
    box(0.012, 0.012, 0.03, 0x64748b, -0.013, 0.006, 0),
    box(0.012, 0.012, 0.03, 0x64748b, 0.013, 0.006, 0),
    cyl(0.002, 0.002, 0.02, 0x64748b, 0, 0.097, 0, 4),
    ball(0.005, 0xef4444, 0, 0.108, 0),
    e1,
    e2,
  );
  return { root, glow: [e1, e2] };
}

function buildGachaStarLamp(): DecorModel {
  const star = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? 0.04 : 0.018;
    const a = (i / 10) * Math.PI * 2 + Math.PI / 2;
    if (i === 0) star.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else star.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  const starMesh = mesh(
    new THREE.ExtrudeGeometry(star, { depth: 0.014, bevelEnabled: false }),
    ownMat(0xfde68a, { emissive: 0xfbbf24, emissiveIntensity: 1.1 }),
    0,
    0.085,
    -0.007,
  );
  const root = group(
    'DECOR_gacha_star_lamp',
    cyl(0.03, 0.034, 0.016, 0x7c6ee6, 0, 0.008, 0, 10),
    cyl(0.004, 0.004, 0.04, 0xe2e8f0, 0, 0.035, 0, 6),
    starMesh,
  );
  return { root, glow: [starMesh] };
}

function buildGachaPocketCactus(): DecorModel {
  const green = 0x6ba368;
  const root = group(
    'DECOR_gacha_pocket_cactus',
    cyl(0.022, 0.018, 0.03, 0xbfdbfe, 0, 0.015, 0, 8),
    ball(0.02, green, 0, 0.045, 0),
    ball(0.012, green, 0.012, 0.065, 0),
    ball(0.005, 0xfef08a, 0.012, 0.079, 0),
  );
  return { root };
}

function buildGachaGoldenCrab(): DecorModel {
  const gold = { metalness: 0.75, roughness: 0.3 };
  const body = ball(0.03, 0xf59e0b, 0, 0.022, 0, gold);
  body.scale.set(1.3, 0.6, 1);
  const root = group(
    'DECOR_gacha_golden_crab',
    body,
    ball(0.014, 0xfbbf24, -0.046, 0.03, 0.02, gold),
    ball(0.014, 0xfbbf24, 0.046, 0.03, 0.02, gold),
    cyl(0.003, 0.003, 0.016, 0x1f2937, -0.01, 0.042, 0.018, 4),
    cyl(0.003, 0.003, 0.016, 0x1f2937, 0.01, 0.042, 0.018, 4),
  );
  for (const side of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const leg = box(0.03, 0.004, 0.004, 0xd97706, side * 0.04, 0.008, -0.012 + i * 0.012, gold);
      leg.rotation.z = side * 0.4;
      root.add(leg);
    }
  }
  return { root };
}

function buildClawPlushToy(): DecorModel {
  const pink = 0xf9a8d4;
  const root = group(
    'DECOR_claw_plush_toy',
    // big round body + head (bunny-bear), sitting
    ball(0.12, pink, 0, 0.11, 0, { roughness: 0.98 }),
    ball(0.095, pink, 0, 0.245, 0.01, { roughness: 0.98 }),
    cyl(0.028, 0.032, 0.11, pink, -0.045, 0.34, 0, 6, { roughness: 0.98 }),
    cyl(0.028, 0.032, 0.11, pink, 0.045, 0.34, 0, 6, { roughness: 0.98 }),
    ball(0.045, 0xfdf2f8, 0, 0.22, 0.085, { roughness: 0.98 }),
    box(0.014, 0.014, 0.006, 0x1f2937, -0.035, 0.265, 0.09),
    box(0.014, 0.014, 0.006, 0x1f2937, 0.035, 0.265, 0.09),
    ball(0.04, pink, -0.09, 0.04, 0.07, { roughness: 0.98 }),
    ball(0.04, pink, 0.09, 0.04, 0.07, { roughness: 0.98 }),
    box(0.11, 0.024, 0.01, 0xfbbf24, 0, 0.16, 0.11),
  );
  root.children[2].rotation.z = 0.2;
  root.children[3].rotation.z = -0.2;
  return { root };
}

// --------------------------------------------------------------------------- P1 handmade craft templates

function buildCeramicMug(): DecorModel {
  const body = tintable(cyl(0.038, 0.034, 0.088, 0xd98a4e, 0, 0.044, 0, 14, { roughness: 0.35 }), 'primary');
  const rim = tintable(cyl(0.039, 0.039, 0.008, 0xf3d5b5, 0, 0.086, 0, 14, { roughness: 0.3 }), 'accent');
  const handle = tintable(
    mesh(new THREE.TorusGeometry(0.024, 0.006, 6, 12, Math.PI), ownMat(0xd98a4e, { roughness: 0.35 }), 0.036, 0.046, 0),
    'primary',
  );
  handle.rotation.z = -Math.PI / 2;
  const coffee = cyl(0.032, 0.032, 0.004, 0x4a2c1a, 0, 0.078, 0, 12, { roughness: 0.2 });
  const coaster = cyl(0.048, 0.05, 0.006, 0xc8a27a, 0, 0.003, 0, 12, { roughness: 0.85 });
  const root = group('DECOR_ceramic_mug', coaster, body, rim, handle, coffee);
  return { root };
}

function buildClayVase(): DecorModel {
  const base = tintable(cyl(0.03, 0.044, 0.065, 0xc77d5c, 0, 0.0325, 0, 12, { roughness: 0.72 }), 'primary');
  const neck = tintable(cyl(0.022, 0.03, 0.055, 0xc77d5c, 0, 0.09, 0, 12, { roughness: 0.72 }), 'primary');
  const lip = tintable(cyl(0.026, 0.022, 0.012, 0xe8b49a, 0, 0.122, 0, 12, { roughness: 0.65 }), 'accent');
  const stem1 = cyl(0.003, 0.003, 0.09, 0x4f8f53, -0.006, 0.145, 0, 6);
  const stem2 = cyl(0.003, 0.003, 0.08, 0x4f8f53, 0.008, 0.14, 0.004, 6);
  stem1.rotation.z = 0.15;
  stem2.rotation.z = -0.18;
  const flower1 = tintable(ball(0.016, 0xf4a3bd, -0.014, 0.19, 0), 'accent');
  const flower2 = tintable(ball(0.013, 0xfde68a, 0.016, 0.178, 0.006), 'accent');
  const root = group('DECOR_clay_vase', base, neck, lip, stem1, stem2, flower1, flower2);
  return { root };
}

function buildKnitCushion(): DecorModel {
  const body = tintable(box(0.22, 0.16, 0.11, 0xd9826b, 0, 0.082, 0, { roughness: 0.96 }), 'primary');
  const stripe = tintable(box(0.224, 0.036, 0.114, 0xf3d8c7, 0, 0.082, 0, { roughness: 0.96 }), 'accent');
  const btn = tintable(cyl(0.012, 0.012, 0.008, 0xfef3c7, 0, 0.082, 0.058, 8), 'accent');
  btn.rotation.x = Math.PI / 2;
  const root = group('DECOR_knit_cushion', body, stripe, btn);
  root.rotation.x = -0.18;
  return { root };
}

function buildWoodFrame(): DecorModel {
  const w = 0.34;
  const h = 0.26;
  const frame = tintable(box(w, h, 0.022, 0x8a6d4b, 0, -h / 2, 0.011, { roughness: 0.7 }), 'accent');
  const matBoard = box(w - 0.044, h - 0.044, 0.006, 0xfbf7ef, 0, -h / 2, 0.023, { roughness: 0.9 });
  const art = tintable(box(w - 0.088, h - 0.088, 0.006, 0x7c9eb2, 0, -h / 2, 0.027, { roughness: 0.85 }), 'primary');
  const sun = cyl(0.024, 0.024, 0.006, 0xf6c46a, -0.04, -h / 2 + 0.02, 0.031, 10);
  sun.rotation.x = Math.PI / 2;
  const root = group('DECOR_wood_frame', frame, matBoard, art, sun);
  return { root };
}

function buildPlushDoll(): DecorModel {
  const body = tintable(ball(0.044, 0xc9b1e8, 0, 0.042, 0, { roughness: 0.96 }), 'primary');
  const head = tintable(ball(0.036, 0xc9b1e8, 0, 0.095, 0.004, { roughness: 0.96 }), 'primary');
  const earL = tintable(ball(0.013, 0xc9b1e8, -0.024, 0.124, 0, { roughness: 0.96 }), 'primary');
  const earR = tintable(ball(0.013, 0xc9b1e8, 0.024, 0.124, 0, { roughness: 0.96 }), 'primary');
  const scarf = tintable(cyl(0.032, 0.035, 0.014, 0xf4a3bd, 0, 0.068, 0.002, 10, { roughness: 0.92 }), 'accent');
  const eyeL = box(0.007, 0.007, 0.003, 0x1f2937, -0.012, 0.098, 0.036);
  const eyeR = box(0.007, 0.007, 0.003, 0x1f2937, 0.012, 0.098, 0.036);
  const root = group('DECOR_plush_doll', body, head, earL, earR, scarf, eyeL, eyeR);
  return { root };
}

function buildScentedCandle(): DecorModel {
  const jar = tintable(cyl(0.036, 0.034, 0.072, 0xe8b49a, 0, 0.036, 0, 12, { roughness: 0.4 }), 'primary');
  const label = tintable(box(0.04, 0.03, 0.004, 0xfef3c7, 0, 0.036, 0.036, { roughness: 0.85 }), 'accent');
  const wax = cyl(0.031, 0.031, 0.008, 0xfffbeb, 0, 0.07, 0, 12, { roughness: 0.5 });
  const flame = mesh(
    new THREE.ConeGeometry(0.009, 0.026, 6),
    ownMat(0xfde047, { emissive: 0xf59e0b, emissiveIntensity: 1.3 }),
    0,
    0.088,
    0,
  );
  flame.castShadow = false;
  const root = group('DECOR_scented_candle', jar, label, wax, flame);
  return { root, glow: [flame] };
}

// --------------------------------------------------------------------------- learning: poster + honor plaque

/** A CanvasTexture-backed face; the texture is disposed with the decoration (userData.disposeMap). */
function canvasFace(px: { w: number; h: number }, paint: (ctx: CanvasRenderingContext2D, state: unknown) => void): {
  mesh: (w: number, h: number) => THREE.Mesh;
  repaint: (state: unknown) => void;
} {
  // No DOM (unit tests / SSR): a plain blank face, same geometry
  const canvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
  if (canvas) {
    canvas.width = px.w;
    canvas.height = px.h;
  }
  const ctx = canvas ? canvas.getContext('2d') : null;
  const texture = canvas ? new THREE.CanvasTexture(canvas) : null;
  if (texture) {
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
  }
  const material = new THREE.MeshStandardMaterial({ ...(texture ? { map: texture } : { color: 0xfbf6ea }), roughness: 0.85, metalness: 0 });
  material.userData.disposeMap = true;
  return {
    mesh: (w, h) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
      m.receiveShadow = true;
      return m;
    },
    repaint: (state) => {
      if (!ctx || !texture) return;
      ctx.clearRect(0, 0, px.w, px.h);
      try {
        paint(ctx, state);
      } catch {
        // a malformed state must never take the scene down: leave the blank face
      }
      texture.needsUpdate = true;
    },
  };
}

const POSTER_W = 0.46;
const POSTER_H = 0.58;
const PLAQUE_W = 0.5;
const PLAQUE_H = 0.34;

/** Poster hung from the origin (top edge) downwards; the paper shows the note's title + body. */
function buildStudyPoster(state?: Record<string, unknown> | null): DecorModel {
  const face = canvasFace(POSTER_PX, paintPoster);
  const paper = face.mesh(POSTER_W - 0.03, POSTER_H - 0.03);
  paper.position.set(0, -POSTER_H / 2, 0.011);
  const root = group(
    'DECOR_study_poster',
    box(POSTER_W, POSTER_H, 0.01, 0x8a6d4b, 0, -POSTER_H / 2, 0.005),
    paper,
    // two strips of tape on the top corners
    box(0.07, 0.022, 0.004, 0xfde68a, -POSTER_W / 2 + 0.06, -0.006, 0.014, { opacity: 0.85, transparent: true }),
    box(0.07, 0.022, 0.004, 0xfde68a, POSTER_W / 2 - 0.06, -0.006, 0.014, { opacity: 0.85, transparent: true }),
  );
  root.children[2].rotation.z = 0.25;
  root.children[3].rotation.z = -0.2;
  face.repaint(state ?? {});
  return { root, update: (next) => face.repaint(next ?? {}) };
}

/** Honor plaque (weekly learning star): wooden board + brass inlay, hung from the origin downwards. */
function buildHonorPlaque(state?: Record<string, unknown> | null): DecorModel {
  const face = canvasFace(PLAQUE_PX, paintPlaque);
  const art = face.mesh(PLAQUE_W - 0.02, PLAQUE_H - 0.02);
  art.position.set(0, -PLAQUE_H / 2, 0.0155);
  const gold = { metalness: 0.7, roughness: 0.35 };
  const root = group(
    'DECOR_honor_plaque',
    box(PLAQUE_W, PLAQUE_H, 0.014, 0x5b3d22, 0, -PLAQUE_H / 2, 0.007),
    art,
    // brass rails on the top and bottom edges
    box(PLAQUE_W - 0.04, 0.012, 0.006, 0xd4a72c, 0, -0.012, 0.0185, gold),
    box(PLAQUE_W - 0.04, 0.012, 0.006, 0xd4a72c, 0, -PLAQUE_H + 0.012, 0.0185, gold),
  );
  face.repaint(state ?? {});
  return { root, update: (next) => face.repaint(next ?? {}) };
}

/** Unknown wall decoration: a small framed picture (colour from the key), so it never crashes or disappears. */
function buildGenericWallOrnament(itemKey: string): DecorModel {
  let hash = 0;
  for (const ch of itemKey) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const palette = [0xf4c7a1, 0xcfc5f0, 0xbfdcf5, 0xbfe7d8, 0xfde68a];
  const art = palette[hash % palette.length];
  const accent = palette[(hash >> 3) % palette.length];
  const w = 0.3;
  const h = 0.22;
  const root = group(
    `DECOR_${itemKey}`,
    box(w, h, 0.02, 0x8a6d4b, 0, -h / 2, 0.01),
    box(w - 0.04, h - 0.04, 0.006, 0xfaf5ea, 0, -h / 2, 0.021),
    box(w - 0.08, h - 0.08, 0.006, art, 0, -h / 2, 0.026),
    cyl(0.03, 0.03, 0.006, accent, -0.04, -h / 2 + 0.01, 0.031, 12),
    box(0.1, 0.02, 0.006, accent, 0.05, -h / 2 - 0.03, 0.031),
  );
  root.children[3].rotation.x = Math.PI / 2;
  return { root };
}

/** Unknown future item: a small wrapped parcel so a placed decoration is never invisible. */
function buildFallbackParcel(itemKey: string): DecorModel {
  let hash = 0;
  for (const ch of itemKey) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const palette = [0xf4c7a1, 0xcfc5f0, 0xbfdcf5, 0xbfe7d8, 0xfde68a];
  const color = palette[hash % palette.length];
  const root = group(
    `DECOR_${itemKey}`,
    box(0.1, 0.08, 0.1, color, 0, 0.04, 0),
    box(0.104, 0.082, 0.02, 0xe8834a, 0, 0.041, 0),
    box(0.02, 0.082, 0.104, 0xe8834a, 0, 0.041, 0),
    ball(0.016, 0xe8834a, 0, 0.088, 0),
  );
  return { root };
}

export const DECOR_ITEMS: Record<string, DecorItemSpec> = {};

function def(
  itemKey: string,
  slotType: DecorSlotType,
  w: number,
  d: number,
  h: number,
  build: () => DecorModel,
  meta?: { label?: string; tintChannels?: Array<'primary' | 'accent'>; defaultColor?: string },
): void {
  const mount: DecorMount = slotType === 'wall' ? 'wall' : slotType === 'floor_corner' || slotType === 'balcony' ? 'floor' : 'surface';
  DECOR_ITEMS[itemKey] = {
    itemKey,
    label: meta?.label ?? itemKey,
    slotType,
    mount,
    w,
    d,
    h,
    tintChannels: meta?.tintChannels,
    defaultColor: meta?.defaultColor,
    build,
  };
}

// shared
def('switch_console', 'tv_stand', 0.25, 0.1, 0.13, buildSwitchConsole, { label: '游戏主机' });
def('board_game_box', 'table', 0.26, 0.18, 0.07, buildBoardGameBox, { label: '桌游盒', tintChannels: ['primary'], defaultColor: '#f2c14e' });
def('fairy_string_lights', 'wall', 1.0, 0.05, 0.12, buildFairyStringLights, { label: '串灯' });
def('balcony_camping_chair', 'balcony', 0.5, 0.5, 0.65, buildCampingChair, { label: '露营椅', tintChannels: ['primary'], defaultColor: '#5f8f6a' });
def('karaoke_mic', 'table', 0.18, 0.1, 0.06, buildKaraokeMic, { label: 'K歌话筒' });
// personal
def('mini_turntable', 'desk', 0.2, 0.16, 0.09, buildMiniTurntable, { label: '迷你黑胶机', tintChannels: ['primary'], defaultColor: '#a98463' });
def('aroma_diffuser', 'desk', 0.1, 0.1, 0.15, buildAromaDiffuser, { label: '香薰机', tintChannels: ['primary'], defaultColor: '#d6c3a5' });
def('figure_case', 'desk', 0.12, 0.1, 0.18, buildFigureCase, { label: '手办展示盒' });
def('pixel_clock', 'desk', 0.13, 0.05, 0.075, buildPixelClock, { label: '像素闹钟' });
def('mini_cactus', 'desk', 0.075, 0.075, 0.14, buildMiniCactus, { label: '迷你仙人掌', tintChannels: ['primary'], defaultColor: '#e8834a' });
// gacha / claw machine prizes
def('gacha_desk_cat', 'desk', 0.09, 0.08, 0.1, buildGachaDeskCat, { label: '招财桌面猫', tintChannels: ['primary'], defaultColor: '#f4c7a1' });
def('gacha_mini_robot', 'desk', 0.06, 0.05, 0.115, buildGachaMiniRobot, { label: '迷你机器人', tintChannels: ['primary'], defaultColor: '#94a3b8' });
def('gacha_star_lamp', 'desk', 0.08, 0.07, 0.13, buildGachaStarLamp, { label: '星星小夜灯', tintChannels: ['primary'], defaultColor: '#7c6ee6' });
def('gacha_pocket_cactus', 'desk', 0.05, 0.05, 0.085, buildGachaPocketCactus, { label: '口袋多肉', tintChannels: ['primary'], defaultColor: '#bfdbfe' });
def('gacha_golden_crab', 'desk', 0.12, 0.07, 0.05, buildGachaGoldenCrab, { label: '招财金蟹' });
def('claw_plush_toy', 'floor_corner', 0.3, 0.26, 0.4, buildClawPlushToy, { label: '大号毛绒熊', tintChannels: ['primary'], defaultColor: '#f9a8d4' });
// P1 handmade craft templates (explicit multi-channel dynamic tinting)
def('ceramic_mug', 'desk', 0.1, 0.1, 0.1, buildCeramicMug, { label: '手作马克杯', tintChannels: ['primary', 'accent'], defaultColor: '#d98a4e' });
def('clay_vase', 'desk', 0.1, 0.1, 0.21, buildClayVase, { label: '陶土花瓶', tintChannels: ['primary', 'accent'], defaultColor: '#c77d5c' });
def('knit_cushion', 'table', 0.24, 0.14, 0.18, buildKnitCushion, { label: '针织抱枕', tintChannels: ['primary', 'accent'], defaultColor: '#d9826b' });
def('wood_frame', 'wall', 0.34, 0.03, 0.26, buildWoodFrame, { label: '手绘相框', tintChannels: ['primary', 'accent'], defaultColor: '#7c9eb2' });
DECOR_ITEMS.wood_frame.uniform = true;
def('plush_doll', 'desk', 0.1, 0.1, 0.14, buildPlushDoll, { label: '手工玩偶', tintChannels: ['primary', 'accent'], defaultColor: '#c9b1e8' });
def('scented_candle', 'desk', 0.08, 0.08, 0.11, buildScentedCandle, { label: '手工香薰蜡烛', tintChannels: ['primary', 'accent'], defaultColor: '#e8b49a' });
// learning system: framed wall pictures (natural size, hung from the anchor downwards)
def('study_poster', 'wall', POSTER_W, 0.02, POSTER_H, buildStudyPoster, { label: '学习海报' });
DECOR_ITEMS.study_poster.uniform = true;
def('honor_plaque', 'wall', PLAQUE_W, 0.02, PLAQUE_H, buildHonorPlaque, { label: '每周荣誉牌' });
DECOR_ITEMS.honor_plaque.uniform = true;
DECOR_ITEMS.honor_plaque.preferSlots = ['honor_wall'];

/** Every placeable item key with a dedicated model. */
export const PLACEABLE_ITEM_KEYS = Object.keys(DECOR_ITEMS);

/** `DECOR_mini_cactus` / `mini_cactus` -> `mini_cactus` */
export function itemKeyFromAnchor(keyOrAnchor: string): string {
  return String(keyOrAnchor || '').replace(/^DECOR_/, '');
}

export function isPlaceableItem(itemKey: string): boolean {
  return !NON_PLACEABLE_ITEMS.has(itemKeyFromAnchor(itemKey));
}

/**
 * v2.6 L1 模型决策：任何带白名单 `template_key`（16 种可染色模型）的摆件按模板渲染（+ custom_color 染色），
 * 其余（switch_console / karaoke_mic / study_poster / honor_plaque / gacha_golden_crab ...）按 item_key。
 * 只看 template_key，不解析 anchor_key 来选模型（新摆件的 anchor_key 是 `DECOR_<template_key>`，原件是 `DECOR_<item_key>`）。
 */
export function resolveDecorModel(d: { item_key?: unknown; template_key?: unknown; anchor_key?: unknown } | null | undefined): {
  itemKey: string;
  modelKey: string;
  fromTemplate: boolean;
} {
  const itemKey = itemKeyFromAnchor(String(d?.item_key || d?.anchor_key || ''));
  const tpl = typeof d?.template_key === 'string' ? itemKeyFromAnchor(d.template_key.trim()) : '';
  if (tpl && DYEABLE_TEMPLATES.has(tpl) && DECOR_ITEMS[tpl]) return { itemKey: itemKey || tpl, modelKey: tpl, fromTemplate: true };
  return { itemKey, modelKey: itemKey, fromTemplate: false };
}

/** Spec for an item; unknown (future) placeable keys get a parcel stand-in sized for a desk slot. */
export function decorSpecFor(itemKey: string, slotType?: string): DecorItemSpec | null {
  const key = itemKeyFromAnchor(itemKey);
  if (!isPlaceableItem(key)) return null;
  const known = DECOR_ITEMS[key];
  if (known) return known;
  const type = (['desk', 'table', 'tv_stand', 'wall', 'floor_corner', 'balcony'].includes(String(slotType)) ? slotType : 'desk') as DecorSlotType;
  const mount: DecorMount = type === 'wall' ? 'wall' : type === 'floor_corner' || type === 'balcony' ? 'floor' : 'surface';
  // Unknown wall item: a generic framed ornament at its natural size
  if (mount === 'wall') {
    return { itemKey: key, slotType: 'wall', mount: 'wall', w: 0.3, d: 0.03, h: 0.22, uniform: true, build: () => buildGenericWallOrnament(key) };
  }
  return { itemKey: key, slotType: type, mount, w: 0.1, d: 0.1, h: 0.1, build: () => buildFallbackParcel(key) };
}
