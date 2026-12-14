import * as THREE from 'three';
import { TOWN_MODULES, TOWN_RING_LANES, TOWN_SLOTS, TOWN_WAYPOINTS, type TownModuleKey } from './town-spec';

/**
 * Deterministic Three.js greybox builders for the 6 P3 town modules.
 * Serves two purposes (same architecture as `greybox-builder.ts`):
 *  1. Single source of truth for `scripts/export-town-layout.ts` -> `blender/town_layout.json`;
 *  2. Automatic fallback if any Blender GLB is absent at runtime or in unit tests.
 */

function stdMat(color: number, name?: string, opts: Partial<THREE.MeshStandardMaterialParameters> = {}): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.8, metalness: 0.04, ...opts });
  if (name) m.name = name;
  return m;
}

function box(
  name: string,
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.name = name;
  m.position.set(x, y, z);
  m.castShadow = !name.startsWith('HIT_') && !name.startsWith('ROOF_');
  m.receiveShadow = !name.startsWith('HIT_') && !name.startsWith('ROOF_');
  return m;
}

function hitBox(name: string, venueId: string, w: number, h: number, d: number, x: number, y: number, z: number): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ visible: false }));
  m.name = name;
  m.position.set(x, y, z);
  m.userData.venueId = venueId;
  return m;
}

function wp(name: string, pos: [number, number, number]): THREE.Object3D {
  const o = new THREE.Object3D();
  o.name = name;
  o.position.set(...pos);
  return o;
}

function lamp(name: string, x: number, y: number, z: number): THREE.Group {
  const g = new THREE.Group();
  g.name = `GROUP_${name}`;
  g.add(box(`POST_${name}`, 0.08, 2.1, 0.08, stdMat(0x3f4a5a), x, y + 1.05, z));
  const shade = box(
    `LAMP_SHADE_${name}`,
    0.26,
    0.26,
    0.26,
    stdMat(0xfff3d6, undefined, { emissive: 0xffd28a, emissiveIntensity: 0.2 }),
    x,
    y + 2.2,
    z,
  );
  g.add(shade);
  const pt = new THREE.PointLight(0xffd28a, 0, 6.0, 1.6);
  pt.name = `LIGHT_lamp_${name}`;
  pt.position.set(x, y + 2.05, z);
  pt.userData.three_distance = 6.0;
  pt.userData.three_decay = 1.6;
  g.add(pt);
  return g;
}

function tree(name: string, x: number, y: number, z: number, scale = 1): THREE.Group {
  const g = new THREE.Group();
  g.name = `TREE_${name}`;
  g.position.set(x, y, z);
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.1 * scale, 0.14 * scale, 1.1 * scale, 7), stdMat(0x7c5a40));
  trunk.position.y = 0.55 * scale;
  trunk.castShadow = true;
  g.add(trunk);
  const crown = new THREE.Group();
  crown.name = `FOLIAGE_${name}`;
  crown.position.y = 1.1 * scale;
  const c1 = new THREE.Mesh(new THREE.IcosahedronGeometry(0.75 * scale, 0), stdMat(0x5e9e6b, undefined, { flatShading: true }));
  c1.position.y = 0.55 * scale;
  c1.castShadow = true;
  const c2 = new THREE.Mesh(new THREE.IcosahedronGeometry(0.55 * scale, 0), stdMat(0x76b878, undefined, { flatShading: true }));
  c2.position.set(0.32 * scale, 0.9 * scale, 0.12 * scale);
  c2.castShadow = true;
  crown.add(c1, c2);
  g.add(crown);
  return g;
}

export function createTownBaseGreybox(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'TOWN_base';

  // Named like the Blender material so the fallback lawn gets the same lush treatment (lush-grass.ts)
  const grassMat = stdMat(0x88b57d, 'LP_grass');
  const soilMat = stdMat(0x7b5d46);
  const stoneMat = stdMat(0xc8bfb2);
  const cobbleMat = stdMat(0xb6afa4, 'MAT_cobble', { roughness: 0.85 });

  // Solid diorama base plinth (v4 ring layout: X: -15.0..16.5, Z: -18.6..25.5, bottom Y=-3.4)
  root.add(box('TERRAIN_plinth', 31.5, 1.4, 44.1, soilMat, 0.75, -2.7, 3.45));
  // High terrace plateau Y=0: apartment, rooftop stilts, the ring lanes and the north/west/east wings (Z -18.6..4.6)
  // top at y=-0.02: apartment FLOOR_base tops out at exactly y=0, a coplanar top z-fights through the floor
  root.add(box('TERRAIN_plateau_high', 31.5, 1.96, 23.2, grassMat, 0.75, -1.02, -7.0));
  // Mid terrace (front yard park) Y=-0.8, Z=4.6..11.2
  root.add(box('TERRAIN_terrace_yard', 31.5, 1.2, 6.6, grassMat, 0.75, -1.4, 7.9));
  // Lower street terrace Y=-1.6, Z=11.2..19.2
  root.add(box('TERRAIN_terrace_street', 31.5, 0.4, 8.0, grassMat, 0.75, -1.8, 15.2));
  // Foreground corner plaza Y=-2.0, Z=19.2..25.5
  root.add(box('TERRAIN_terrace_corner', 31.5, 0.2, 6.3, grassMat, 0.75, -2.1, 22.35));

  // Ring road around the apartment (back lane, east leg, west lane) + the south-west stair down to the yard
  for (const [id, [x0, x1, z0, z1]] of Object.entries(TOWN_RING_LANES)) {
    root.add(box(`ROAD_cobble_ring_${id}`, x1 - x0, 0.06, z1 - z0, cobbleMat, (x0 + x1) / 2, 0.03, (z0 + z1) / 2));
  }
  for (let i = 0; i < 5; i++) {
    const t = (i + 1) / 5;
    root.add(box(`STAIR_sw_yard_${i}`, 1.6, 0.16, 0.34, stoneMat, -6.8, -0.8 * t + 0.08, 4.7 + i * 0.32));
  }

  // Reserved slots: a stone pad and a small wooden sign (hidden by the controller once a module occupies the slot)
  for (const slot of Object.values(TOWN_SLOTS)) {
    const [sx, sy, sz] = slot.origin;
    root.add(box(`SLOT_${slot.id}_pad`, slot.footprint[0], 0.06, slot.footprint[1], stoneMat, sx, sy + 0.03, sz));
    root.add(box(`SLOT_${slot.id}_sign`, 0.9, 0.5, 0.06, stdMat(0xd9bb98), sx, sy + 1.0, sz + slot.footprint[1] / 2 - 0.4));
  }

  // Retaining stone wall along apartment south edge + balustrade
  root.add(box('WALL_retaining_south', 18.0, 0.8, 0.3, stoneMat, -1.5, -0.4, 4.75));
  // East porch & 5-step garden stair (X=6.2..8.2, Z=-1.6..6.4)
  root.add(box('ROAD_cobble_porch', 2.8, 0.08, 3.2, cobbleMat, 7.0, -0.04, 0.0));
  for (let i = 0; i < 5; i++) {
    const t = (i + 1) / 5;
    root.add(box(`STAIR_apt_yard_${i}`, 1.6, 0.16, 0.34, stoneMat, 7.2, -0.8 * t + 0.08, 4.7 + i * 0.32));
  }
  root.add(box('ROAD_cobble_east_walk', 1.6, 0.06, 3.2, cobbleMat, 7.2, -0.02, 3.0));

  // Front yard cobble plaza, bench, trees, red mailbox
  root.add(box('ROAD_cobble_yard', 10.0, 0.06, 4.4, cobbleMat, 0, -0.82, 8.8));
  root.add(box('FURN_yard_bench', 1.5, 0.45, 0.5, stdMat(0xb6895b), -2.4, -0.57, 8.1));
  const mailbox = box('PROP_red_mailbox', 0.4, 1.05, 0.35, stdMat(0xd64545), 4.8, -0.27, 8.1);
  mailbox.userData.propKey = 'red_mailbox';
  root.add(mailbox);
  root.add(tree('yard_tree_w', -5.5, -0.8, 10.3, 1.15));
  root.add(tree('yard_tree_e', 8.8, -0.8, 9.2, 1.0));

  // Central cobblestone stair (5 steps, 1.8m transition Z=11.2..13.0) + wide 6.8m main cobblestone alley
  for (let i = 0; i < 5; i++) {
    const t = (i + 1) / 5;
    root.add(box(`STAIR_alley_mid_${i}`, 3.6, 0.16, 0.34, stoneMat, 0, -0.8 - 0.8 * t + 0.08, 11.35 + i * 0.32));
  }
  root.add(box('ROAD_cobble_alley', 6.4, 0.06, 7.0, cobbleMat, 0, -1.62, 16.2));
  // Street-to-corner 3 steps (Z=19.2..20.4)
  for (let i = 0; i < 3; i++) {
    const t = (i + 1) / 3;
    root.add(box(`STAIR_alley_south_${i}`, 3.6, 0.14, 0.36, stoneMat, 0, -1.6 - 0.4 * t + 0.07, 19.35 + i * 0.36));
  }
  root.add(box('ROAD_cobble_corner', 12.0, 0.06, 4.2, cobbleMat, 0, -2.02, 22.4));

  // Convenience store placeholder (west side of the front yard, flat roof <= 2.4m, X=-11.0, Z=9.2)
  root.add(box('BLDG_store_body', 5.4, 2.2, 4.0, stdMat(0xeef2f6), -11.0, 0.3, 9.2));
  root.add(box('BLDG_store_fascia', 5.5, 0.28, 4.1, stdMat(0x2d8a68), -11.0, 1.45, 9.2));
  root.add(
    box(
      'WINDOW_GLOW_store_front',
      3.0,
      1.2,
      0.08,
      stdMat(0xfff1c9, undefined, { emissive: 0xffd580, emissiveIntensity: 0.4 }),
      -11.0,
      0.3,
      11.22,
    ),
  );

  // Wooden signpost & exploration clearing (SE foreground corner — lowest landmark)
  const signpost = box('PROP_signpost', 0.2, 1.5, 0.2, stdMat(0x8d6e53), 5.2, -1.25, 22.4);
  signpost.userData.propKey = 'signpost';
  root.add(signpost);
  root.add(box('PROP_signpost_board', 1.1, 0.36, 0.08, stdMat(0xd9bb98), 5.2, -0.75, 22.4));
  root.add(tree('corner_tree_e', 9.2, -2.0, 22.6, 0.85));

  // Street lamps (synced with blender/build_town.py v2 spacing)
  root.add(lamp('street_yard_w', -4.2, -0.8, 10.6));
  root.add(lamp('street_yard_e', 4.2, -0.8, 10.6));
  root.add(lamp('street_alley_w', -2.7, -1.6, 18.6));
  root.add(lamp('street_alley_e', 2.7, -1.6, 18.6));

  // Anchors + Venue hitboxes
  for (const [name, p] of [
    ['ANCHOR_apartment', [0, 0, 0]],
    ['ANCHOR_cafe', TOWN_MODULES.venue_cafe.position],
    ['ANCHOR_library', TOWN_MODULES.venue_library.position],
  ] as Array<[string, [number, number, number]]>) {
    root.add(wp(name, p));
  }
  root.add(hitBox('HIT_VENUE_apartment', 'apartment', 11.4, 3.0, 9.4, 0, 1.4, 0));
  root.add(hitBox('HIT_VENUE_front_yard', 'front_yard', 12.0, 1.8, 5.2, 0, 0.1, 8.8));
  root.add(hitBox('HIT_VENUE_convenience_store', 'convenience_store', 5.8, 2.4, 4.4, -11.0, 0.4, 9.2));
  root.add(hitBox('HIT_VENUE_signpost', 'signpost', 4.6, 1.8, 4.2, 5.2, -1.1, 22.4));

  for (const [k, pos] of Object.entries(TOWN_WAYPOINTS)) {
    if (k.startsWith('WP_TOWN_')) root.add(wp(k, pos));
  }
  return root;
}

export function createCafeGreybox(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'VENUE_cafe_corner';
  const [ox, oy, oz] = TOWN_MODULES.venue_cafe.position;
  root.position.set(ox, oy, oz);

  const brick = stdMat(0xb86f54);
  const wood = stdMat(0xa7774f);
  const floorMat = stdMat(0xd9bb98);
  const roofMat = stdMat(0x5d453a);

  root.add(box('FLOOR_cafe', 6.8, 0.12, 5.8, floorMat, 0, 0.06, 0));
  // Solid North (-Z) and West (-X) walls
  root.add(box('WALL_cafe_n', 6.8, 2.5, 0.16, brick, 0, 1.25, -2.82));
  root.add(box('WALL_cafe_w', 0.16, 2.5, 5.8, brick, -3.32, 1.25, 0));
  // Cutaway South (+Z) and East (+X) walls + Roof (fade on L1 entry)
  root.add(box('WALL_FRONT_cafe_corner_s', 6.8, 2.5, 0.16, brick, 0, 1.25, 2.82));
  root.add(box('WALL_FRONT_cafe_corner_e', 0.16, 2.5, 5.8, brick, 3.32, 1.25, 0));
  root.add(box('ROOF_cafe_corner', 7.2, 0.36, 6.2, roofMat, 0, 2.68, 0));
  // Rain window glow
  root.add(
    box(
      'WINDOW_GLOW_cafe_rain',
      0.08,
      1.3,
      2.2,
      stdMat(0xffe9b5, undefined, { emissive: 0xffc970, emissiveIntensity: 0.45 }),
      3.38,
      1.35,
      -0.6,
    ),
  );
  // Interior furniture against North / West solid walls
  const counter = box('PROP_cafe_counter', 3.4, 0.96, 0.72, wood, 0.2, 0.54, -1.65);
  counter.userData.propKey = 'cafe_counter';
  root.add(counter);
  const jukebox = box('PROP_jukebox', 0.72, 1.35, 0.56, stdMat(0x6e4f35), -2.4, 0.74, -1.9);
  jukebox.userData.propKey = 'jukebox';
  root.add(jukebox);
  root.add(box('FURN_cafe_booth_1', 1.2, 0.75, 0.85, stdMat(0xc88a5a), -2.2, 0.44, 0.2));
  root.add(box('FURN_cafe_booth_2', 1.2, 0.75, 0.85, stdMat(0xc88a5a), -2.2, 0.44, 1.6));

  // NPC anchor behind counter facing +Z
  const npc = wp('NPC_barista_01', [0.2, 0.12, -2.25]);
  npc.userData.npcId = 'barista_01';
  root.add(npc);

  // Indoor lamps
  const shade = box('LAMP_SHADE_cafe_main', 0.36, 0.2, 0.36, stdMat(0xfff3d6, undefined, { emissive: 0xffd28a, emissiveIntensity: 0.3 }), 0, 2.2, -0.3);
  root.add(shade);
  const pt = new THREE.PointLight(0xffd28a, 0, 6.5, 1.6);
  pt.name = 'LIGHT_lamp_cafe_main';
  pt.position.set(0, 2.0, -0.3);
  pt.userData.three_distance = 6.5;
  pt.userData.three_decay = 1.6;
  root.add(pt);

  root.add(hitBox('HIT_VENUE_cafe_corner', 'cafe_corner', 7.2, 2.9, 6.2, 0, 1.45, 0));
  for (const [k, pos] of Object.entries(TOWN_WAYPOINTS)) {
    if (k.startsWith('WP_cafe_')) root.add(wp(k, [pos[0] - ox, pos[1] - oy, pos[2] - oz]));
  }
  return root;
}

export function createLibraryGreybox(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'VENUE_community_library';
  const [ox, oy, oz] = TOWN_MODULES.venue_library.position;
  root.position.set(ox, oy, oz);

  const wallMat = stdMat(0xe9dfd0);
  const wood = stdMat(0x8a6446);
  const roofMat = stdMat(0x4b5d67);

  root.add(box('FLOOR_library', 7.2, 0.12, 6.0, stdMat(0xd6be9e), 0, 0.06, 0));
  // Solid North (-Z) and West (-X) walls
  root.add(box('WALL_lib_n', 7.2, 2.55, 0.16, wallMat, 0, 1.275, -2.92));
  root.add(box('WALL_lib_w', 0.16, 2.55, 6.0, wallMat, -3.52, 1.275, 0));
  // Cutaway South (+Z) and East (+X) walls (AUDITED: _s & _e for SE camera!)
  root.add(box('WALL_FRONT_community_library_s', 7.2, 2.55, 0.16, wallMat, 0, 1.275, 2.92));
  root.add(box('WALL_FRONT_community_library_e', 0.16, 2.55, 6.0, wallMat, 3.52, 1.275, 0));
  root.add(box('ROOF_community_library', 7.6, 0.34, 6.4, roofMat, 0, 2.72, 0));

  // Tall bookshelves & Hot-list blackboard along North wall (-Z)
  root.add(box('FURN_lib_shelf_1', 2.4, 2.1, 0.45, wood, 1.2, 1.15, -2.55));
  const board = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 1.05), stdMat(0x233830));
  board.name = 'BOARD_library';
  board.position.set(-1.5, 1.45, -2.78);
  root.add(board);
  root.add(box('FURN_lib_table', 2.4, 0.76, 1.1, stdMat(0xb88f64), 0.2, 0.44, 0.2));

  // Outdoor newsstand on the west street side + alert lamp
  const newsstand = box('PROP_newsstand', 0.75, 1.5, 1.4, stdMat(0x5f8f6a), -3.95, 0.75, 1.4);
  newsstand.userData.propKey = 'newsstand';
  root.add(newsstand);
  root.add(
    box(
      'LAMP_SHADE_newsstand_alert',
      0.2,
      0.2,
      0.2,
      stdMat(0xfef08a, undefined, { emissive: 0xf59e0b, emissiveIntensity: 0.4 }),
      -3.95,
      1.68,
      1.4,
    ),
  );
  const alertLight = new THREE.PointLight(0xf59e0b, 0, 3.2, 1.8);
  alertLight.name = 'LIGHT_lamp_newsstand_alert';
  alertLight.position.set(-3.95, 1.85, 1.4);
  alertLight.userData.three_distance = 3.2;
  alertLight.userData.three_decay = 1.8;
  root.add(alertLight);

  root.add(
    box(
      'WINDOW_GLOW_lib_front',
      2.6,
      1.3,
      0.08,
      stdMat(0xffecc2, undefined, { emissive: 0xffd28a, emissiveIntensity: 0.35 }),
      0,
      1.35,
      2.98,
    ),
  );
  root.add(box('LAMP_SHADE_lib_main', 0.36, 0.2, 0.36, stdMat(0xfff3d6, undefined, { emissive: 0xffd28a, emissiveIntensity: 0.3 }), 0, 2.25, 0));
  const pt = new THREE.PointLight(0xffd28a, 0, 6.8, 1.6);
  pt.name = 'LIGHT_lamp_lib_main';
  pt.position.set(0, 2.05, 0);
  pt.userData.three_distance = 6.8;
  pt.userData.three_decay = 1.6;
  root.add(pt);

  root.add(hitBox('HIT_VENUE_community_library', 'community_library', 7.6, 2.9, 6.4, 0, 1.45, 0));
  for (const [k, pos] of Object.entries(TOWN_WAYPOINTS)) {
    if (k.startsWith('WP_lib_')) root.add(wp(k, [pos[0] - ox, pos[1] - oy, pos[2] - oz]));
  }
  return root;
}

export function createTemplateGreybox(kind: 'outdoor_park' | 'cozy_shop' | 'quiet_corner'): THREE.Group {
  const modKey = `tpl_${kind}` as TownModuleKey;
  const spec = TOWN_MODULES[modKey];
  const [ox, oy, oz] = spec.position;
  const root = new THREE.Group();
  root.name = `TPL_${kind}`;
  root.position.set(ox, oy, oz);

  const primaryMat = stdMat(0xe8e6e1, 'MAT_TINT_primary');
  const accentMat = stdMat(0xe8e6e1, 'MAT_TINT_accent');
  const trimMat = stdMat(0x8d6e53, 'MAT_TINT_trim');

  root.add(box(`FLOOR_tpl_${kind}`, spec.footprint[0], 0.16, spec.footprint[1], primaryMat, 0, -0.08, 0));
  if (kind === 'outdoor_park') {
    root.add(box('FURN_tpl_bench', 1.8, 0.48, 0.55, accentMat, -0.8, 0.24, -1.4));
    root.add(tree('tpl_park_tree', -2.4, 0, -2.0, 1.1));
    root.add(lamp('tpl_park', 2.4, 0, -1.8));
  } else if (kind === 'cozy_shop') {
    root.add(box('WALL_tpl_n', 7.0, 2.5, 0.16, primaryMat, 0, 1.25, -3.17));
    root.add(box('WALL_tpl_w', 0.16, 2.5, 6.5, primaryMat, -3.42, 1.25, 0));
    root.add(box('FURN_tpl_shelf', 2.4, 1.8, 0.45, trimMat, 0.8, 0.9, -2.8));
    root.add(box('FURN_tpl_table', 1.1, 0.75, 1.1, accentMat, -1.0, 0.375, 0.2));
    root.add(lamp('tpl_shop', 0, 0.2, 0));
  } else {
    root.add(box('WALL_tpl_parapet_n', 7.0, 0.95, 0.2, primaryMat, 0, 0.475, -3.3));
    root.add(box('FURN_tpl_bench', 1.8, 0.48, 0.55, accentMat, 0, 0.24, -2.4));
    root.add(lamp('tpl_quiet', 2.5, 0, -2.4));
  }

  const sign = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.65), stdMat(0xfaf5eb));
  sign.name = 'BOARD_tpl_sign';
  sign.position.set(-1.6, 1.35, -2.85);
  root.add(sign);

  root.add(wp('WP_tpl_entry', [0, 0, 2.2]));
  root.add(wp('WP_tpl_spot_1', [-0.6, 0, 0.8]));
  root.add(wp('WP_tpl_spot_2', [1.0, 0, -0.4]));
  return root;
}

export function createFullTownGreybox(): THREE.Group {
  const g = new THREE.Group();
  g.name = 'TERRARIUM_TOWN_ROOT';
  g.add(
    createTownBaseGreybox(),
    createCafeGreybox(),
    createLibraryGreybox(),
    createTemplateGreybox('outdoor_park'),
    createTemplateGreybox('cozy_shop'),
    createTemplateGreybox('quiet_corner'),
  );
  return g;
}
