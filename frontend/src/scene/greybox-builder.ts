import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { RoomId } from '@/api/types';
import {
  getBalconyDeckTexture,
  getBirchFloorTexture,
  getContactShadowTexture,
  getKitchenTileTexture,
  getLinenFabricTexture,
  getOakPlankTexture,
  getPlasterWallTexture,
  getRugTexture,
} from './textures';
import { ROOM_BOUNDS, type RoomBounds } from './floorplan';

/** Bedroom centers along X and their corridor door centers (door sits 0.7m east of center; bed is west). */
const BEDROOM_X = [-4.125, -1.375, 1.375, 4.125] as const;
const BEDROOM_DOOR_X = BEDROOM_X.map((x) => x + 0.7);
/** Dining chairs around the round table at (1.15, 3.55): [side, x, z]. Seat waypoints sit on them. */
const DINING_SEATS: Array<[string, number, number]> = [
  ['n', 1.15, 2.93],
  ['s', 1.15, 4.17],
  ['w', 0.53, 3.55],
  ['e', 1.77, 3.55],
];

function makeWp(name: string, x: number, y: number, z: number, yawDeg = 0): THREE.Object3D {
  const empty = new THREE.Object3D();
  empty.name = name;
  empty.position.set(x, y, z);
  empty.rotation.y = (yawDeg * Math.PI) / 180;
  return empty;
}

function makeRoundedBox(
  name: string,
  w: number,
  h: number,
  d: number,
  color: number,
  x: number,
  y: number,
  z: number,
  opts?: {
    radius?: number;
    segments?: number;
    roughness?: number;
    metalness?: number;
    opacity?: number;
    castShadow?: boolean;
    map?: THREE.Texture;
    emissive?: number;
    emissiveIntensity?: number;
  },
): THREE.Mesh {
  const radius = Math.min(opts?.radius ?? 0.03, w * 0.45, h * 0.45, d * 0.45);
  const geo = new RoundedBoxGeometry(w, h, d, opts?.segments ?? 3, radius);
  const mat = new THREE.MeshStandardMaterial({
    color: opts?.map ? 0xffffff : color,
    map: opts?.map ?? null,
    roughness: opts?.roughness ?? 0.82,
    metalness: opts?.metalness ?? 0.04,
    transparent: opts?.opacity !== undefined && opts.opacity < 1,
    opacity: opts?.opacity ?? 1,
    emissive: opts?.emissive !== undefined ? new THREE.Color(opts.emissive) : new THREE.Color(0x000000),
    emissiveIntensity: opts?.emissiveIntensity ?? 0,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  mesh.position.set(x, y, z);
  mesh.castShadow = opts?.castShadow ?? true;
  mesh.receiveShadow = true;
  return mesh;
}

function makeBox(
  name: string,
  w: number,
  h: number,
  d: number,
  color: number,
  x: number,
  y: number,
  z: number,
  opts?: {
    roughness?: number;
    metalness?: number;
    opacity?: number;
    castShadow?: boolean;
    map?: THREE.Texture;
  },
): THREE.Mesh {
  const geo = new THREE.BoxGeometry(w, h, d);
  const mat = new THREE.MeshStandardMaterial({
    color: opts?.map ? 0xffffff : color,
    map: opts?.map ?? null,
    roughness: opts?.roughness ?? 0.85,
    metalness: opts?.metalness ?? 0.04,
    transparent: opts?.opacity !== undefined && opts.opacity < 1,
    opacity: opts?.opacity ?? 1,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  mesh.position.set(x, y, z);
  mesh.castShadow = opts?.castShadow ?? true;
  mesh.receiveShadow = true;
  return mesh;
}

function makeCylinder(name: string, r: number, h: number, color: number, x: number, y: number, z: number): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(r, r, h, 24),
    new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0.04 }),
  );
  mesh.name = name;
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function addContactShadow(root: THREE.Group, x: number, z: number, w: number, d: number, y = 0.014): void {
  const geo = new THREE.PlaneGeometry(w, d);
  const mat = new THREE.MeshBasicMaterial({
    map: getContactShadowTexture(),
    transparent: true,
    depthWrite: false,
    opacity: 0.72,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(x, y, z);
  root.add(mesh);
}

function addRoomHitbox(
  root: THREE.Group,
  roomId: RoomId,
  x: number,
  z: number,
  w: number,
  d: number,
): void {
  const geo = new THREE.BoxGeometry(w, 0.2, d);
  const mat = new THREE.MeshBasicMaterial({ visible: false });
  const hit = new THREE.Mesh(geo, mat);
  hit.name = `ROOM_HIT_${roomId}`;
  hit.position.set(x, 0.1, z);
  hit.userData = { roomId };
  root.add(hit);
}

/**
 * Generates the upgraded 11m x 9m miniature cutaway diorama with procedural PBR textures,
 * rounded furniture, contact shadows, and anti-clipping elevated/clear waypoints.
 */
export function createGreyboxApartment(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'TerrariumApartmentRoot';

  const oakFloorTex = getOakPlankTexture(4, 3);
  const plasterTex = getPlasterWallTexture();
  const kitchenTileTex = getKitchenTileTexture();
  const balconyDeckTex = getBalconyDeckTexture();

  // Base floor slab (11m x 9m)
  root.add(
    makeBox('FLOOR_base', 11.2, 0.16, 9.2, 0xd8c3a5, 0, -0.08, 0, {
      castShadow: false,
      roughness: 0.72,
      map: oakFloorTex,
    }),
  );

  // Bedroom floors (Z: -4.5 .. -1.3)
  root.add(
    makeBox('FLOOR_bed_a', 2.7, 0.02, 3.15, 0xead7c3, -4.125, 0.01, -2.9, {
      castShadow: false,
      roughness: 0.74,
      map: getBirchFloorTexture('#ead7c3'),
    }),
  );
  root.add(
    makeBox('FLOOR_bed_b', 2.7, 0.02, 3.15, 0xddd7ec, -1.375, 0.01, -2.9, {
      castShadow: false,
      roughness: 0.74,
      map: getBirchFloorTexture('#dfd8ee'),
    }),
  );
  root.add(
    makeBox('FLOOR_bed_c', 2.7, 0.02, 3.15, 0xd7e7f5, 1.375, 0.01, -2.9, {
      castShadow: false,
      roughness: 0.74,
      map: getBirchFloorTexture('#d7e7f5'),
    }),
  );
  root.add(
    makeBox('FLOOR_bed_d', 2.7, 0.02, 3.15, 0xd5ebe3, 4.125, 0.01, -2.9, {
      castShadow: false,
      roughness: 0.74,
      map: getBirchFloorTexture('#d6ebe2'),
    }),
  );

  // Corridor runner (Z: -1.25 .. -0.05), balcony / kitchen / study floors
  root.add(
    makeBox('FLOOR_hall', 11.06, 0.02, 1.2, 0xe6d2b8, 0.07, 0.01, -0.65, {
      castShadow: false,
      roughness: 0.74,
      map: getBirchFloorTexture('#e6d2b8'),
    }),
  );
  root.add(
    makeBox('FLOOR_balcony', 2.25, 0.03, 2.95, 0xcbd5c0, -4.35, 0.015, 3.125, {
      castShadow: false,
      roughness: 0.85,
      map: balconyDeckTex,
    }),
  );
  root.add(
    makeBox('FLOOR_kitchen', 3.35, 0.025, 2.55, 0xe8e4dc, 3.925, 0.012, 3.325, {
      castShadow: false,
      roughness: 0.55,
      map: kitchenTileTex,
    }),
  );
  root.add(
    makeBox('FLOOR_study', 3.35, 0.025, 1.9, 0xdfd3c3, 3.925, 0.012, 1.0, {
      castShadow: false,
      roughness: 0.72,
      map: getBirchFloorTexture('#dfc9ae'),
    }),
  );

  // Exterior back wall (Z = -4.5) & left wall (X = -5.5), cutaway front/right
  root.add(makeBox('WALL_north_outer', 11.2, 2.6, 0.16, 0xf3ece1, 0, 1.3, -4.54, { map: plasterTex }));
  root.add(makeBox('WALL_west_outer', 0.16, 2.6, 9.1, 0xf3ece1, -5.54, 1.3, 0, { map: plasterTex }));
  // Warm wood baseboards along outer walls
  root.add(makeBox('TRIM_north_baseboard', 11.0, 0.1, 0.04, 0x8f6b49, 0, 0.05, -4.44, { castShadow: false }));
  root.add(makeBox('TRIM_west_baseboard', 0.04, 0.1, 8.9, 0x8f6b49, -5.44, 0.05, 0, { castShadow: false }));

  // --- Floor plan (see blender/floorplan.md) ---
  // North row: 4 bedrooms (Z -4.46..-1.35). Corridor (Z -1.25..-0.05) spans the full width,
  // entrance at its east end. South row: balcony | open living room | study (north) + open kitchen (south).
  // East-west interior walls are dollhouse "cut" walls (CUT_H tall + wood cap) so every room stays
  // visible from the orbit camera; north-south partitions and outer walls keep full height.
  const CUT_H = 1.1;
  const addCutWall = (name: string, x0: number, x1: number, z: number) => {
    const w = x1 - x0;
    const cx = (x0 + x1) / 2;
    root.add(makeBox(name, w, CUT_H, 0.1, 0xede5d8, cx, CUT_H / 2, z, { map: plasterTex }));
    root.add(makeBox(`TRIM_cap_${name.slice('WALL_'.length)}`, w + 0.02, 0.04, 0.14, 0xb08a66, cx, CUT_H + 0.02, z, { castShadow: false }));
  };

  // Bedroom partition walls (X = -2.75, 0, +2.75), full height
  for (const x of [-2.75, 0, 2.75]) {
    root.add(makeBox(`WALL_bed_div_${x}`, 0.1, 2.4, 3.2, 0xede5d8, x, 1.2, -2.9, { map: plasterTex }));
  }
  // Corridor north wall (Z = -1.3) with 4 bedroom doors offset toward each room's east side
  for (const [i, [x0, x1]] of ([
    [-5.46, BEDROOM_DOOR_X[0] - 0.45],
    [BEDROOM_DOOR_X[0] + 0.45, BEDROOM_DOOR_X[1] - 0.45],
    [BEDROOM_DOOR_X[1] + 0.45, BEDROOM_DOOR_X[2] - 0.45],
    [BEDROOM_DOOR_X[2] + 0.45, BEDROOM_DOOR_X[3] - 0.45],
    [BEDROOM_DOOR_X[3] + 0.45, 5.6],
  ] as Array<[number, number]>).entries()) {
    addCutWall(`WALL_hall_${i}`, x0, x1, -1.3);
  }
  // Corridor south wall (Z = 0): bathroom side (door -4.65..-3.85) + study side (door 2.25..3.15);
  // the living room stays open to the corridor (TV console acts as a low divider)
  addCutWall('WALL_hall_south_bath_w', -5.46, -4.65, 0);
  addCutWall('WALL_hall_south_bath_e', -3.85, -3.2, 0);
  addCutWall('WALL_hall_south_study', 3.15, 5.6, 0);

  // Entrance at the corridor's east end: door jambs, lintel, front door, shoe cabinet, doormat
  root.add(makeBox('WALL_entry_jamb_n', 0.1, 2.2, 0.1, 0xede5d8, 5.55, 1.1, -1.2));
  root.add(makeBox('WALL_entry_jamb_s', 0.1, 2.2, 0.1, 0xede5d8, 5.55, 1.1, -0.1));
  root.add(makeBox('WALL_entry_lintel', 0.1, 0.16, 1.2, 0xede5d8, 5.55, 2.12, -0.65));
  root.add(makeRoundedBox('FURN_entry_door', 0.05, 2.02, 0.98, 0x8d6e53, 5.57, 1.01, -0.65, { radius: 0.01 }));
  root.add(makeBox('FURN_entry_door_handle', 0.06, 0.04, 0.14, 0x64748b, 5.52, 1.0, -0.32, { metalness: 0.6 }));
  root.add(makeRoundedBox('FURN_shoe_cabinet', 0.8, 0.9, 0.32, 0xc9a882, 5.1, 0.45, -0.25, { radius: 0.02 }));
  root.add(makeBox('FURN_doormat', 0.5, 0.012, 0.8, 0x9c785c, 5.22, 0.026, -0.65, { castShadow: false }));

  // Balcony sliding glass wall (X = -3.2, Z 1.65..4.5), door opening Z 1.7..2.6
  for (const [i, z] of [1.65, 2.62, 4.5].entries()) {
    root.add(makeBox(`WALL_balcony_frame_${i + 1}`, 0.09, 2.22, 0.08, 0x475569, -3.2, 1.11, z));
  }
  root.add(
    makeBox('WALL_balcony_glass_1', 0.04, 2.15, 1.8, 0x99c2d6, -3.2, 1.08, 3.56, {
      opacity: 0.36,
      roughness: 0.15,
      metalness: 0.1,
      castShadow: false,
    }),
  );

  // Study west wall (X = +2.2) is cut too: it sits right in the orbit camera's line of sight to the
  // living room's NE corner (whiteboard). Living room <-> kitchen boundary is open.
  root.add(makeBox('WALL_east_mid_1', 0.1, CUT_H, 1.9, 0xede5d8, 2.2, CUT_H / 2, 1.0, { map: plasterTex }));
  root.add(makeBox('TRIM_cap_east_mid_1', 0.14, 0.04, 1.92, 0xb08a66, 2.2, CUT_H + 0.02, 1.0, { castShadow: false }));
  addCutWall('WALL_study_kitchen', 2.25, 5.6, 2.0);

  // === LIVING ROOM (TV wall on the corridor side facing south, L-sofa facing north, dining SE) ===
  root.add(
    makeRoundedBox('FURN_rug_living', 3.0, 0.024, 2.3, 0xd1b392, -1.3, 0.012, 2.35, {
      radius: 0.01,
      castShadow: false,
      roughness: 0.95,
      map: getRugTexture('#d5b999', '#9c7858'),
    }),
  );

  // TV console doubles as a low divider between corridor and living room; screen faces the camera
  addContactShadow(root, -1.4, 0.3, 1.95, 0.6);
  root.add(makeRoundedBox('FURN_tv_stand', 1.84, 0.4, 0.45, 0x5c4f44, -1.4, 0.22, 0.3, { radius: 0.03, roughness: 0.62 }));
  root.add(makeBox('FURN_tv_neck', 0.18, 0.14, 0.08, 0x334155, -1.4, 0.49, 0.26, { metalness: 0.4 }));
  root.add(makeRoundedBox('FURN_tv_bezel', 1.42, 0.8, 0.06, 0x1e293b, -1.4, 0.95, 0.28, { radius: 0.02, roughness: 0.3 }));
  root.add(makeBox('FURN_tv_screen', 1.34, 0.72, 0.02, 0x0f172a, -1.4, 0.95, 0.32, { roughness: 0.15, metalness: 0.2 }));

  // L-sofa facing north toward the TV; chaise on the west side reaching north. Seat top y=0.47.
  const sofaTex = getLinenFabricTexture('#71879c');
  addContactShadow(root, -1.36, 3.3, 2.45, 1.05);
  addContactShadow(root, -1.96, 2.37, 1.0, 1.1);
  for (const [i, [lx, lz]] of ([
    [-2.5, 1.95],
    [-2.5, 3.66],
    [-0.22, 3.66],
    [-0.22, 2.92],
    [-1.6, 1.95],
  ] as Array<[number, number]>).entries()) {
    root.add(makeBox(`FURN_sofa_foot_${i}`, 0.08, 0.08, 0.08, 0x5c4028, lx, 0.04, lz));
  }
  root.add(makeRoundedBox('FURN_sofa_base', 2.02, 0.22, 0.88, 0x62778b, -1.36, 0.19, 3.29, { radius: 0.04, map: sofaTex }));
  root.add(makeRoundedBox('FURN_sofa_chaise', 0.82, 0.22, 0.97, 0x62778b, -1.96, 0.19, 2.365, { radius: 0.04, map: sofaTex }));
  root.add(makeRoundedBox('FURN_sofa_back', 2.02, 0.48, 0.18, 0x5c7084, -1.36, 0.54, 3.64, { radius: 0.06, map: sofaTex }));
  root.add(makeRoundedBox('FURN_sofa_arm_l', 0.18, 0.5, 1.85, 0x64798e, -2.46, 0.33, 2.805, { radius: 0.05, map: sofaTex }));
  root.add(makeRoundedBox('FURN_sofa_arm_r', 0.18, 0.5, 0.88, 0x64798e, -0.26, 0.33, 3.29, { radius: 0.05, map: sofaTex }));
  root.add(makeRoundedBox('FURN_sofa_cushion_l', 0.99, 0.16, 0.6, 0x7b91a6, -1.865, 0.39, 3.16, { radius: 0.05, map: sofaTex }));
  root.add(makeRoundedBox('FURN_sofa_cushion_r', 0.99, 0.16, 0.6, 0x7b91a6, -0.865, 0.39, 3.16, { radius: 0.05, map: sofaTex }));
  root.add(makeRoundedBox('FURN_sofa_cushion_chaise', 0.8, 0.16, 0.96, 0x7b91a6, -1.96, 0.39, 2.37, { radius: 0.05, map: sofaTex }));
  root.add(makeRoundedBox('FURN_pillow_1', 0.34, 0.26, 0.12, 0xe8834a, -2.15, 0.62, 3.42, { radius: 0.05, roughness: 0.9 }));
  root.add(makeRoundedBox('FURN_pillow_2', 0.34, 0.26, 0.12, 0xf3c677, -0.55, 0.62, 3.42, { radius: 0.05, roughness: 0.9 }));

  // Coffee table between sofa and TV (top surface y=0.37)
  addContactShadow(root, -0.9, 2.06, 1.25, 0.78);
  for (const [i, [tx, tz]] of ([
    [-1.4, 1.8],
    [-0.4, 1.8],
    [-1.4, 2.32],
    [-0.4, 2.32],
  ] as Array<[number, number]>).entries()) {
    root.add(makeBox(`FURN_table_leg_${i}`, 0.06, 0.32, 0.06, 0x6e4f35, tx, 0.16, tz));
  }
  root.add(
    makeRoundedBox('FURN_coffee_table', 1.1, 0.06, 0.62, 0xb88f67, -0.9, 0.34, 2.06, {
      radius: 0.025,
      roughness: 0.52,
      map: oakFloorTex,
    }),
  );

  // Living whiteboard (BOARD_living): freestanding rolling board in the NE corner, facing south (+Z)
  // toward the sofa and the orbit camera. Same 1.95:1 aspect as the canvas.
  root.add(makeRoundedBox('FURN_board_frame', 1.3, 0.72, 0.05, 0x8d6e63, 1.55, 1.3, 0.22, { radius: 0.02 }));
  for (const lx of [0.95, 2.15]) {
    root.add(makeBox(`FURN_board_leg_${lx}`, 0.04, 1.0, 0.04, 0x475569, lx, 0.5, 0.22, { metalness: 0.4 }));
    root.add(makeBox(`FURN_board_foot_${lx}`, 0.06, 0.04, 0.42, 0x475569, lx, 0.02, 0.22, { metalness: 0.4 }));
  }
  root.add(
    makeBox('BOARD_living', 1.2, 0.62, 0.02, 0xffffff, 1.55, 1.3, 0.25, {
      roughness: 0.4,
      castShadow: false,
    }),
  );

  // Floor lamp behind the sofa's west end
  root.add(makeBox('FURN_living_lamp_pole', 0.05, 1.38, 0.05, 0x475569, -2.85, 0.69, 4.15, { metalness: 0.4 }));
  root.add(
    makeRoundedBox('LAMP_SHADE_living', 0.32, 0.24, 0.32, 0xfff3d6, -2.85, 1.45, 4.15, {
      radius: 0.06,
      emissive: 0xffb76b,
      emissiveIntensity: 0,
    }),
  );

  // === DINING (round 4-seat table between the sofa and the open kitchen; seats are living_room slots) ===
  addContactShadow(root, 1.15, 3.55, 1.7, 1.7);
  root.add(makeCylinder('FURN_dining_table', 0.45, 0.05, 0xb88f67, 1.15, 0.74, 3.55));
  root.add(makeCylinder('FURN_dining_table_leg', 0.05, 0.7, 0x6e4f35, 1.15, 0.36, 3.55));
  root.add(makeCylinder('FURN_dining_table_base', 0.24, 0.03, 0x6e4f35, 1.15, 0.015, 3.55));
  for (const [side, cx, cz] of DINING_SEATS) {
    root.add(makeRoundedBox(`FURN_dining_chair_${side}`, 0.4, 0.44, 0.4, 0xd8a47f, cx, 0.22, cz, { radius: 0.05 }));
  }

  // === KITCHEN (L-counter: north run with sink + coffee, east run with stove; fridge at the living-room end) ===
  // Fridge sits at the west end so it never hides the study desks from the south-east orbit camera.
  addContactShadow(root, 2.66, 2.46, 0.96, 0.92);
  root.add(
    makeRoundedBox('FURN_fridge', 0.82, 1.82, 0.78, 0xdce6ee, 2.66, 0.91, 2.46, {
      radius: 0.04,
      roughness: 0.32,
      metalness: 0.25,
    }),
  );
  root.add(makeBox('FURN_fridge_handle_1', 0.04, 0.42, 0.03, 0x64748b, 2.96, 1.35, 2.87, { metalness: 0.6 }));
  root.add(makeBox('FURN_fridge_handle_2', 0.04, 0.36, 0.03, 0x64748b, 2.96, 0.65, 2.87, { metalness: 0.6 }));
  addContactShadow(root, 4.325, 2.37, 2.6, 0.75);
  addContactShadow(root, 5.25, 3.285, 0.75, 1.35);
  root.add(makeRoundedBox('FURN_counter', 2.45, 0.84, 0.6, 0xd4c7b7, 4.325, 0.42, 2.37, { radius: 0.02 }));
  root.add(makeRoundedBox('FURN_counter_top', 2.49, 0.05, 0.64, 0xf8f6f2, 4.325, 0.865, 2.37, { radius: 0.02, roughness: 0.35 }));
  root.add(makeRoundedBox('FURN_counter_east', 0.6, 0.84, 1.23, 0xd4c7b7, 5.25, 0.42, 3.285, { radius: 0.02 }));
  root.add(makeRoundedBox('FURN_counter_east_top', 0.64, 0.05, 1.27, 0xf8f6f2, 5.25, 0.865, 3.285, { radius: 0.02, roughness: 0.35 }));
  root.add(makeBox('FURN_sink', 0.5, 0.02, 0.36, 0x94a3b8, 3.6, 0.895, 2.35, { metalness: 0.5, castShadow: false }));
  root.add(makeBox('FURN_stove', 0.48, 0.02, 0.5, 0x1f2937, 5.25, 0.895, 3.3, { castShadow: false }));
  root.add(makeRoundedBox('FURN_coffee_machine', 0.34, 0.38, 0.32, 0x332e2b, 4.1, 1.08, 2.28, { radius: 0.03, metalness: 0.3 }));

  // === STUDY FURNITURE (desks along the corridor wall, screens face south toward the camera) ===
  addContactShadow(root, 3.82, 0.4, 1.15, 0.78);
  root.add(makeRoundedBox('FURN_desk_tieba_top', 1.04, 0.06, 0.66, 0xb28962, 3.82, 0.72, 0.4, { radius: 0.02, roughness: 0.55 }));
  root.add(makeBox('FURN_desk_tieba_leg_l', 0.06, 0.7, 0.58, 0x475569, 3.33, 0.35, 0.4, { metalness: 0.3 }));
  root.add(makeBox('FURN_desk_tieba_leg_r', 0.06, 0.7, 0.58, 0x475569, 4.31, 0.35, 0.4, { metalness: 0.3 }));
  root.add(makeBox('FURN_monitor_tieba_stand', 0.12, 0.14, 0.08, 0x334155, 3.82, 0.82, 0.2));
  root.add(makeRoundedBox('FURN_monitor_tieba_back', 0.68, 0.42, 0.05, 0x262c38, 3.82, 1.04, 0.2, { radius: 0.02 }));
  root.add(makeBox('SCREEN_tieba_pc', 0.62, 0.36, 0.02, 0x1e293b, 3.82, 1.04, 0.23, { castShadow: false }));
  root.add(makeRoundedBox('FURN_chair_tieba', 0.46, 0.44, 0.44, 0x64748b, 3.82, 0.24, 0.9, { radius: 0.05 }));

  addContactShadow(root, 4.97, 0.4, 1.2, 0.8);
  root.add(makeRoundedBox('FURN_desk_host_top', 1.1, 0.06, 0.7, 0x9b7450, 4.97, 0.72, 0.4, { radius: 0.02, roughness: 0.55 }));
  root.add(makeBox('FURN_desk_host_leg_l', 0.06, 0.7, 0.62, 0x334155, 4.45, 0.35, 0.4, { metalness: 0.3 }));
  root.add(makeBox('FURN_desk_host_leg_r', 0.06, 0.7, 0.62, 0x334155, 5.49, 0.35, 0.4, { metalness: 0.3 }));
  root.add(makeBox('FURN_monitor_host_stand', 0.14, 0.15, 0.08, 0x1e293b, 4.97, 0.82, 0.18));
  root.add(makeRoundedBox('FURN_monitor_host_back', 0.84, 0.48, 0.05, 0x181e29, 4.97, 1.07, 0.18, { radius: 0.02 }));
  root.add(makeBox('SCREEN_host_pc', 0.78, 0.42, 0.02, 0x111827, 4.97, 1.07, 0.21, { castShadow: false }));
  root.add(makeRoundedBox('FURN_chair_host', 0.48, 0.44, 0.46, 0x334155, 4.97, 0.24, 0.92, { radius: 0.05 }));

  // Low bookshelf against the study/kitchen cut wall, books standing on top
  addContactShadow(root, 5.0, 1.78, 1.1, 0.42);
  root.add(makeRoundedBox('FURN_bookshelf', 1.0, 1.0, 0.3, 0x7b5d44, 5.0, 0.5, 1.78, { radius: 0.02 }));
  const bookColors = [0xe8834a, 0x4c9aff, 0x36c2a8, 0xf472b6, 0xfbbf24];
  bookColors.forEach((col, i) => {
    root.add(makeBox(`FURN_book_${i}`, 0.08, 0.24, 0.22, col, 4.66 + i * 0.17, 1.12, 1.78));
  });

  // === BATHROOM (decorative, not a RoomId): carved from the balcony's north end, door off the corridor ===
  root.add(
    makeBox('FLOOR_bath', 2.2, 0.02, 1.5, 0xdde6ea, -4.35, 0.012, 0.83, {
      castShadow: false,
      roughness: 0.5,
      map: kitchenTileTex,
    }),
  );
  addCutWall('WALL_bath_south', -5.46, -3.2, 1.6);
  root.add(makeBox('WALL_bath_east', 0.1, CUT_H, 1.5, 0xede5d8, -3.2, CUT_H / 2, 0.83, { map: plasterTex }));
  root.add(makeBox('TRIM_cap_bath_east', 0.14, 0.04, 1.52, 0xb08a66, -3.2, CUT_H + 0.02, 0.83, { castShadow: false }));
  // Shower (west), vanity (south wall), toilet (east wall)
  root.add(makeRoundedBox('FURN_bath_shower_tray', 0.88, 0.06, 0.84, 0xf8fafc, -5.0, 0.03, 1.1, { radius: 0.02 }));
  root.add(
    makeBox('FURN_bath_shower_glass', 0.02, 1.9, 0.84, 0xbfdbe8, -4.55, 0.98, 1.1, {
      opacity: 0.3,
      roughness: 0.1,
      castShadow: false,
    }),
  );
  root.add(makeBox('FURN_bath_shower_pole', 0.03, 1.9, 0.03, 0x94a3b8, -5.4, 0.95, 1.1, { metalness: 0.6 }));
  root.add(makeRoundedBox('FURN_bath_vanity', 0.7, 0.8, 0.42, 0xc9a882, -4.0, 0.4, 1.34, { radius: 0.02 }));
  root.add(makeRoundedBox('FURN_bath_basin', 0.42, 0.06, 0.3, 0xf8fafc, -4.0, 0.83, 1.32, { radius: 0.03 }));
  root.add(makeRoundedBox('FURN_bath_toilet', 0.55, 0.42, 0.38, 0xf8fafc, -3.55, 0.21, 0.55, { radius: 0.08 }));
  root.add(makeRoundedBox('FURN_bath_toilet_tank', 0.18, 0.36, 0.4, 0xf8fafc, -3.36, 0.6, 0.55, { radius: 0.04 }));

  // === BALCONY FURNITURE (south part, glass sliding door from the living room) ===
  root.add(makeRoundedBox('FURN_planter_box', 1.54, 0.42, 0.55, 0x9c785c, -4.45, 0.21, 3.9, { radius: 0.03 }));
  root.add(makeRoundedBox('PLANT_pot_1', 0.24, 0.18, 0.24, 0xc26d4a, -4.75, 0.51, 3.9, { radius: 0.03 }));
  root.add(makeRoundedBox('PLANT_stage_1', 0.22, 0.24, 0.22, 0x6ba368, -4.75, 0.7, 3.9, { radius: 0.08 }));
  root.add(makeRoundedBox('PLANT_pot_2', 0.28, 0.2, 0.28, 0xc26d4a, -4.35, 0.52, 3.9, { radius: 0.03 }));
  root.add(makeRoundedBox('PLANT_stage_2', 0.3, 0.42, 0.3, 0x4f8f53, -4.35, 0.8, 3.9, { radius: 0.1 }));
  root.add(makeRoundedBox('PLANT_pot_3', 0.24, 0.18, 0.24, 0xc26d4a, -3.95, 0.51, 3.9, { radius: 0.03 }));
  root.add(makeRoundedBox('PLANT_stage_3', 0.26, 0.32, 0.26, 0xe88d9c, -3.95, 0.74, 3.9, { radius: 0.1 }));
  root.add(makeRoundedBox('FURN_balcony_chair', 0.68, 0.44, 0.68, 0xd8a47f, -4.5, 0.22, 2.4, { radius: 0.06 }));
  root.add(makeCylinder('FURN_balcony_side_table', 0.2, 0.45, 0x9c785c, -5.1, 0.225, 2.4));

  // === 4 PRIVATE BEDROOMS ===
  const beds: Array<{ id: string; x: number; bedHex: string; bedColor: number; accent: number }> = [
    { id: 'claude_a', x: -4.125, bedHex: '#e8834a', bedColor: 0xe8834a, accent: 0xf4c095 },
    { id: 'claude_b', x: -1.375, bedHex: '#7c6ee6', bedColor: 0x7c6ee6, accent: 0xc2b8f5 },
    { id: 'gemini_c', x: 1.375, bedHex: '#4c9aff', bedColor: 0x4c9aff, accent: 0xa6d1ff },
    { id: 'deepseek_d', x: 4.125, bedHex: '#36c2a8', bedColor: 0x36c2a8, accent: 0x9ee8da },
  ];
  for (const b of beds) {
    addContactShadow(root, b.x - 0.52, -3.35, 1.4, 2.05);
    root.add(
      makeRoundedBox(`FURN_bed_rug_${b.id}`, 1.35, 0.015, 1.1, 0xf2ece4, b.x + 0.075, 0.018, -2.45, {
        radius: 0.01,
        castShadow: false,
        map: getRugTexture('#f4eee6', b.bedHex),
      }),
    );
    // Tall wardrobe tucked into the NE corner (against the north wall, so it never blocks the camera)
    addContactShadow(root, b.x + 1.08, -3.86, 0.62, 1.2);
    root.add(makeRoundedBox(`FURN_wardrobe_${b.id}`, 0.48, 1.9, 1.1, 0xe9dccb, b.x + 1.08, 0.95, -3.86, { radius: 0.03 }));
    root.add(makeBox(`FURN_wardrobe_trim_${b.id}`, 0.02, 1.7, 0.04, b.accent, b.x + 0.835, 0.95, -3.86, { castShadow: false }));
    // Personal corner on the east wall: desk, chair in the resident's accent color, a notebook in their color
    addContactShadow(root, b.x + 1.0, -2.75, 0.8, 1.05);
    root.add(makeRoundedBox(`FURN_desk_${b.id}`, 0.44, 0.05, 0.9, 0xb28962, b.x + 1.1, 0.72, -2.75, { radius: 0.02 }));
    for (const [side, lz] of [['n', -3.16], ['s', -2.34]] as Array<[string, number]>) {
      root.add(makeBox(`FURN_desk_leg_${b.id}_${side}`, 0.4, 0.7, 0.04, 0x8d6e53, b.x + 1.1, 0.35, lz));
    }
    root.add(makeRoundedBox(`FURN_desk_chair_${b.id}`, 0.4, 0.44, 0.4, b.accent, b.x + 0.62, 0.22, -2.75, { radius: 0.05 }));
    root.add(makeRoundedBox(`FURN_desk_item_${b.id}`, 0.3, 0.02, 0.22, b.bedColor, b.x + 1.1, 0.755, -2.9, { radius: 0.01 }));
    root.add(makeRoundedBox(`FURN_bed_head_${b.id}`, 1.28, 0.76, 0.1, 0x7b5c43, b.x - 0.52, 0.38, -4.3, { radius: 0.03 }));
    root.add(makeRoundedBox(`FURN_bed_frame_${b.id}`, 1.26, 0.28, 1.92, 0x8d6e53, b.x - 0.52, 0.14, -3.35, { radius: 0.03 }));
    root.add(makeRoundedBox(`FURN_bed_mattress_${b.id}`, 1.18, 0.14, 1.84, 0xfaf6f0, b.x - 0.52, 0.33, -3.35, { radius: 0.04 }));
    root.add(
      makeRoundedBox(`FURN_bed_blanket_${b.id}`, 1.2, 0.16, 1.32, b.bedColor, b.x - 0.52, 0.38, -3.08, {
        radius: 0.05,
        map: getLinenFabricTexture(b.bedHex),
      }),
    );
    root.add(makeRoundedBox(`FURN_bed_pillow_${b.id}`, 0.74, 0.14, 0.38, 0xfefcf8, b.x - 0.52, 0.44, -4.02, { radius: 0.05 }));
    root.add(makeRoundedBox(`FURN_nightstand_${b.id}`, 0.5, 0.48, 0.48, b.accent, b.x + 0.56, 0.24, -4.0, { radius: 0.04 }));
    root.add(
      makeRoundedBox(`LAMP_SHADE_${b.id}`, 0.22, 0.2, 0.22, 0xfff3d6, b.x + 0.56, 0.62, -4.0, {
        radius: 0.04,
        emissive: 0xffb76b,
        emissiveIntensity: 0,
      }),
    );

    const roof = makeBox(`ROOF_bedroom_${b.id}`, 2.68, 0.06, 3.15, 0x273043, b.x, 2.46, -2.9, {
      opacity: 0.22,
      castShadow: false,
    });
    root.add(roof);
  }

  // === 3 SHARED DEVICES (PROP_*) ===
  root.add(makeRoundedBox('PROP_shared_qq_phone', 0.14, 0.03, 0.24, 0x22d3ee, -0.95, 0.39, 2.02, { radius: 0.01 }));
  root.add(makeRoundedBox('PROP_study_tieba_pc', 0.44, 0.04, 0.18, 0x94a3b8, 3.82, 0.77, 0.58, { radius: 0.01 }));
  root.add(makeRoundedBox('PROP_sofa_douyin_pad', 0.28, 0.03, 0.2, 0xf472b6, -1.96, 0.48, 2.3, { radius: 0.01 }));

  // === CLUTTER TIERS (CLUTTER_<room>_<1..3>) ===
  const clutterCoords: Array<{ room: RoomId; items: Array<[number, number, number]> }> = [
    {
      room: 'living_room',
      items: [
        [-0.62, 0.37, 2.12],
        [-0.1, 0.09, 1.45],
        [-1.25, 0.09, 1.3],
      ],
    },
    {
      room: 'kitchen',
      items: [
        [3.25, 0.89, 2.35],
        [3.0, 0.12, 4.25],
        [4.6, 0.12, 4.25],
      ],
    },
    {
      room: 'study',
      items: [
        [4.15, 0.77, 0.5],
        [3.6, 0.1, 1.7],
        [2.5, 0.1, 1.75],
      ],
    },
  ];
  for (const grp of clutterCoords) {
    grp.items.forEach(([x, y, z], idx) => {
      const clutter = new THREE.Group();
      clutter.name = `CLUTTER_${grp.room}_${idx + 1}`;
      clutter.position.set(x, y, z);
      clutter.add(makeRoundedBox(`c_${idx}_a`, 0.22, 0.14, 0.18, 0xd97706, 0, 0.07, 0, { radius: 0.02 }));
      clutter.add(makeRoundedBox(`c_${idx}_b`, 0.14, 0.1, 0.14, 0xe5e7eb, 0.14, 0.05, 0.08, { radius: 0.02 }));
      clutter.visible = false;
      root.add(clutter);
    });
  }

  // === DECOR SLOTS (DECOR_slot_01..08) ===
  const decorPositions: Array<[number, number, number]> = [
    [-0.7, 0.45, 0.3],
    [-2.1, 0.45, 0.3],
    [3.45, 0.76, 0.25],
    [5.4, 0.76, 0.3],
    // Bedroom desks (south end of each personal desk)
    ...BEDROOM_X.map((x): [number, number, number] => [x + 1.1, 0.76, -2.55]),
  ];
  decorPositions.forEach(([x, y, z], idx) => {
    root.add(makeWp(`DECOR_slot_0${idx + 1}`, x, y, z));
  });

  // === INDOOR WARM LAMPS (LIGHT_lamp_*) ===
  const lampSpecs: Array<[string, number, number, number]> = [
    ['LIGHT_lamp_living', -2.85, 1.45, 4.15],
    ['LIGHT_lamp_kitchen', 3.85, 1.95, 3.3],
    ['LIGHT_lamp_study', 4.4, 1.6, 0.7],
    ['LIGHT_lamp_bedroom_claude_a', -3.55, 0.9, -4.0],
    ['LIGHT_lamp_bedroom_claude_b', -0.8, 0.9, -4.0],
    ['LIGHT_lamp_bedroom_gemini_c', 1.95, 0.9, -4.0],
    ['LIGHT_lamp_bedroom_deepseek_d', 4.7, 0.9, -4.0],
  ];
  for (const [name, x, y, z] of lampSpecs) {
    const light = new THREE.PointLight(0xffb76b, 0, 5.2, 1.6);
    light.name = name;
    light.position.set(x, y, z);
    root.add(light);
  }

  // === ANTI-CLIPPING WAYPOINTS (WP_*) ===
  const waypoints: Array<[string, number, number, number]> = [
    // Living room: seated cushions at y=0.46 (sofa faces north toward the TV console)
    ['WP_living_sofa_1', -1.8, 0.46, 3.12],
    ['WP_living_sofa_2', -0.85, 0.46, 3.12],
    ['WP_living_table', 0.1, 0, 2.05],
    ['WP_living_board', 1.55, 0, 0.85],
    ['WP_living_center', 0.45, 0, 1.1],
    ['WP_living_nw', -2.75, 0, 0.9],
    ['WP_living_sw', -2.85, 0, 2.2],
    ['WP_living_se', 0.25, 0, 4.3],
    // Dining seats (y=0.46 on the chairs)
    ...DINING_SEATS.map(([side, x, z]): [string, number, number, number] => [`WP_living_dining_${side}`, x, 0.46, z]),
    // Kitchen (open floor in front of the L-counter)
    ['WP_kitchen_fridge', 2.75, 0, 3.25],
    ['WP_kitchen_coffee', 4.1, 0, 3.05],
    ['WP_kitchen_center', 3.7, 0, 3.7],
    // Study (behind the chairs)
    ['WP_study_tieba', 3.82, 0, 1.3],
    ['WP_study_host', 4.97, 0, 1.3],
    ['WP_study_center', 2.8, 0, 1.25],
    // Balcony (south part)
    ['WP_balcony_plant', -4.3, 0, 3.2],
    ['WP_balcony_chair', -4.5, 0.44, 2.4],
    // Bedroom desks (seated on the desk chair)
    ['WP_desk_claude_a', BEDROOM_X[0] + 0.62, 0.46, -2.75],
    ['WP_desk_claude_b', BEDROOM_X[1] + 0.62, 0.46, -2.75],
    ['WP_desk_gemini_c', BEDROOM_X[2] + 0.62, 0.46, -2.75],
    ['WP_desk_deepseek_d', BEDROOM_X[3] + 0.62, 0.46, -2.75],
    // Bedrooms (standing between bed and wardrobe, just inside the door)
    ['WP_bed_claude_a', BEDROOM_X[0] + 0.4, 0, -2.0],
    ['WP_bed_claude_b', BEDROOM_X[1] + 0.4, 0, -2.0],
    ['WP_bed_gemini_c', BEDROOM_X[2] + 0.4, 0, -2.0],
    ['WP_bed_deepseek_d', BEDROOM_X[3] + 0.4, 0, -2.0],
    // Doors
    ['WP_door_living_balcony', -3.2, 0, 2.15],
    ['WP_door_living_kitchen', 2.2, 0, 3.3],
    ['WP_door_hall_study', 2.7, 0, 0.0],
    ['WP_door_hall_bed_a', BEDROOM_DOOR_X[0], 0, -1.3],
    ['WP_door_hall_bed_b', BEDROOM_DOOR_X[1], 0, -1.3],
    ['WP_door_hall_bed_c', BEDROOM_DOOR_X[2], 0, -1.3],
    ['WP_door_hall_bed_d', BEDROOM_DOOR_X[3], 0, -1.3],
    // Corridor spine (Z = -0.65), west -> east
    ['WP_hall_west', -3.43, 0, -0.65],
    ['WP_hall_north_1', -1.4, 0, -0.65],
    ['WP_hall_center', 0.7, 0, -0.65],
    ['WP_hall_north_2', 2.7, 0, -0.65],
    ['WP_hall_east', 4.8, 0, -0.65],
  ];
  for (const [name, x, y, z] of waypoints) {
    root.add(makeWp(name, x, y, z));
  }

  // === CLICKABLE ROOM HITBOXES ===
  for (const [roomId, b] of Object.entries(ROOM_BOUNDS) as Array<[RoomId, RoomBounds]>) {
    addRoomHitbox(root, roomId, b.x, b.z, b.w, b.d);
  }

  return root;
}
