import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';

const GLB_PATH = path.resolve(process.argv[2] || 'public/assets/models/apartment.glb');
const BASENAME = path.basename(GLB_PATH);
const MAX_TEX_DIM = 1024;

const MODULE_SPECS = {
  'apartment.glb': {
    maxBytes: 12 * 1024 * 1024,
    maxTris: 45_000,
    required: null, // loaded from blender/layout.json
  },
  'town_base.glb': {
    maxBytes: 10 * 1024 * 1024,
    maxTris: 38_000,
    required: [
      'ANCHOR_apartment',
      'ANCHOR_cafe',
      'ANCHOR_library',
      'HIT_VENUE_apartment',
      'HIT_VENUE_front_yard',
      'HIT_VENUE_signpost',
      'WP_TOWN_store_front',
      'WP_TOWN_porch_e',
      'WP_TOWN_apt_stair_top',
      'WP_TOWN_yard_entry',
      'WP_TOWN_yard_center',
      'WP_TOWN_alley_stair_top',
      'WP_TOWN_alley_stair_bot',
      'WP_TOWN_alley_mid',
      'WP_TOWN_cafe_door',
      'WP_TOWN_library_door',
      'ROAD_cobble_yard',
      'ROAD_cobble_alley',
      'PROP_red_mailbox',
      'PROP_signpost',
    ],
  },
  'venue_cafe.glb': {
    maxBytes: 6 * 1024 * 1024,
    maxTris: 22_000,
    required: [
      'HIT_VENUE_cafe_corner',
      'ROOF_cafe_corner',
      'WALL_FRONT_cafe_corner_s',
      'WALL_FRONT_cafe_corner_e',
      'NPC_barista_01',
      'PROP_cafe_counter',
      'PROP_jukebox',
      'WINDOW_GLOW_cafe_rain',
      'WP_cafe_entry',
      'WP_cafe_bar_1',
      'LIGHT_lamp_cafe_main',
    ],
  },
  'venue_library.glb': {
    maxBytes: 6 * 1024 * 1024,
    maxTris: 22_000,
    required: [
      'HIT_VENUE_community_library',
      'ROOF_community_library',
      'WALL_FRONT_community_library_s',
      'WALL_FRONT_community_library_e',
      'BOARD_library',
      'PROP_newsstand',
      'LAMP_SHADE_newsstand_alert',
      'LIGHT_lamp_newsstand_alert',
      'WP_lib_entry',
      'WP_lib_table_1',
      'LIGHT_lamp_lib_main',
    ],
  },
  'venue_store.glb': {
    maxBytes: 6 * 1024 * 1024,
    maxTris: 22_000,
    required: [
      'HIT_VENUE_convenience_store',
      'ROOF_convenience_store',
      'WALL_FRONT_convenience_store_s',
      'WALL_FRONT_convenience_store_e',
      'NPC_clerk_01',
      'PROP_store_counter',
      'PROP_store_cooler',
      'PROP_store_vending',
      'WINDOW_GLOW_store_front',
      'WINDOW_GLOW_store_sign',
      'WINDOW_GLOW_store_door',
      'LAMP_SHADE_store_tube_n',
      'WP_store_entry',
      'WP_store_counter',
      'WP_store_shelf_1',
      'WP_store_window',
      'LIGHT_lamp_store_main',
    ],
  },
  'tpl_outdoor_park.glb': {
    maxBytes: 3 * 1024 * 1024,
    maxTris: 12_000,
    required: ['BOARD_tpl_sign', 'WP_tpl_entry', 'WP_tpl_spot_1', 'WP_tpl_spot_2'],
    requiredMaterials: ['MAT_TINT_primary', 'MAT_TINT_accent'],
  },
  'tpl_cozy_shop.glb': {
    maxBytes: 3 * 1024 * 1024,
    maxTris: 14_000,
    required: ['BOARD_tpl_sign', 'WP_tpl_entry', 'WP_tpl_spot_1', 'WP_tpl_spot_2'],
    requiredMaterials: ['MAT_TINT_primary', 'MAT_TINT_accent'],
  },
  'tpl_quiet_corner.glb': {
    maxBytes: 3 * 1024 * 1024,
    maxTris: 12_000,
    required: ['BOARD_tpl_sign', 'WP_tpl_entry', 'WP_tpl_spot_1', 'WP_tpl_spot_2'],
    requiredMaterials: ['MAT_TINT_primary', 'MAT_TINT_accent'],
  },
  // Default buildings on the reserved slots (town-spec.ts SLOT_MODULES). Their WP_* empties are added from
  // blender/town_layout.json (slotModules.<key>.waypoints) below, so the nav graph and the GLB cannot drift apart.
  'venue_parcel.glb': {
    maxBytes: 2 * 1024 * 1024,
    maxTris: 8_000,
    required: ['ROAD_cobble_parcel_paving', 'BLDG_parcel_canopy', 'FURN_parcel_lockers', 'LAMP_SHADE_parcel_door', 'LIGHT_lamp_parcel_door'],
    slotModule: 'venue_parcel',
  },
  'venue_flea.glb': {
    maxBytes: 2 * 1024 * 1024,
    maxTris: 8_000,
    required: ['ROAD_cobble_flea_paving', 'BOARD_flea_news', 'FURN_flea_stall', 'LAMP_SHADE_flea_board', 'LIGHT_lamp_flea_board'],
    slotModule: 'venue_flea',
  },
  'venue_workshop.glb': {
    maxBytes: 2 * 1024 * 1024,
    maxTris: 12_000,
    required: [
      'BLDG_workshop_walls', 'BLDG_workshop_roof', 'BLDG_workshop_door', 'ROAD_cobble_workshop_yard',
      'WINDOW_GLOW_workshop_front', 'WINDOW_GLOW_workshop_east', 'LAMP_SHADE_workshop_door', 'LIGHT_lamp_workshop_door',
    ],
    slotModule: 'venue_workshop',
  },
  'venue_nightmarket.glb': {
    maxBytes: 2 * 1024 * 1024,
    maxTris: 8_000,
    required: [
      'ROAD_cobble_nightmarket_paving', 'BLDG_nightmarket_pergola', 'FURN_nightmarket_kitchen',
      'LAMP_SHADE_nightmarket_bulbs', 'LAMP_SHADE_nightmarket_lanterns', 'LAMP_SHADE_nightmarket_grill', 'LIGHT_lamp_nightmarket_main',
    ],
    slotModule: 'venue_nightmarket',
  },
  'venue_arcade.glb': {
    maxBytes: 2 * 1024 * 1024,
    maxTris: 12_000,
    required: [
      'BLDG_arcade_walls', 'BLDG_arcade_roof', 'ROAD_cobble_arcade_plaza', 'WINDOW_GLOW_arcade_front_l', 'WINDOW_GLOW_arcade_front_r',
      'WINDOW_GLOW_arcade_door', 'WINDOW_GLOW_arcade_east', 'LAMP_SHADE_arcade_neon', 'LAMP_SHADE_arcade_sign', 'LAMP_SHADE_arcade_claw',
      'LIGHT_lamp_arcade_front',
    ],
    slotModule: 'venue_arcade',
  },
  'venue_pocket.glb': {
    maxBytes: 2 * 1024 * 1024,
    maxTris: 8_000,
    required: ['GROUND_pocket_lawn', 'ROAD_cobble_pocket_path', 'FURN_pocket_bench', 'LAMP_SHADE_pocket_bollard', 'LIGHT_lamp_pocket'],
    slotModule: 'venue_pocket',
  },
  'venue_popup.glb': {
    maxBytes: 2 * 1024 * 1024,
    maxTris: 8_000,
    required: [
      'ROAD_cobble_popup_plaza', 'BLDG_popup_tents', 'DECO_popup_season_tree', 'DECO_popup_season_goods',
      'LAMP_SHADE_popup_bulbs', 'LAMP_SHADE_popup_star', 'LIGHT_lamp_popup_main',
    ],
    slotModule: 'venue_popup',
  },
};

async function loadSlotModuleWaypoints(key) {
  const raw = await fs.readFile(path.resolve('blender/town_layout.json'), 'utf8').catch(() => null);
  const spec = raw ? JSON.parse(raw).slotModules?.[key] : null;
  if (!spec) throw new Error(`blender/town_layout.json has no slotModules.${key}: run \`npm run export:town-layout\``);
  return Object.keys(spec.waypoints);
}

const ANCHOR_PREFIXES = ['WP_', 'PROP_', 'SCREEN_', 'BOARD_', 'CLUTTER_', 'ROOF_', 'LIGHT_lamp_', 'LAMP_SHADE_', 'DECOR_slot_', 'ROOM_HIT_', 'PLANT_stage_'];
const LAYOUT_PATH = path.resolve('blender/layout.json');

async function loadRequiredApartmentNodes() {
  const raw = await fs.readFile(LAYOUT_PATH, 'utf8').catch(() => null);
  if (!raw) return [];
  return JSON.parse(raw)
    .nodes.map((n) => n.name)
    .filter((name) => ANCHOR_PREFIXES.some((p) => name.startsWith(p)));
}

async function loadDracoDecoder() {
  const file = path.resolve('node_modules/three/examples/jsm/libs/draco/draco_decoder.js');
  const src = await fs.readFile(file, 'utf8');
  const module = { exports: {} };
  new Function('module', 'exports', 'require', '__dirname', '__filename', src)(
    module,
    module.exports,
    createRequire(file),
    path.dirname(file),
    file,
  );
  return module.exports();
}

async function main() {
  const stat = await fs.stat(GLB_PATH).catch(() => null);
  if (!stat) {
    console.error(`[FAIL] File not found: ${GLB_PATH}`);
    process.exit(1);
  }

  const spec = MODULE_SPECS[BASENAME] || { maxBytes: 12 * 1024 * 1024, maxTris: 45_000, required: [] };
  const errors = [];
  const warnings = [];

  if (stat.size > spec.maxBytes) {
    errors.push(`File size ${(stat.size / 1024 / 1024).toFixed(2)}MB exceeds ${(spec.maxBytes / 1024 / 1024).toFixed(0)}MB budget.`);
  }

  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'draco3d.decoder': await loadDracoDecoder() });
  const doc = await io.read(GLB_PATH);
  const root = doc.getRoot();

  const REQUIRED_NODES = spec.required === null ? await loadRequiredApartmentNodes() : [...spec.required];
  if (spec.slotModule) REQUIRED_NODES.push(...(await loadSlotModuleWaypoints(spec.slotModule)));
  const nodeNames = new Set();
  for (const node of root.listNodes()) {
    const name = node.getName();
    if (name) nodeNames.add(name);
    if (name.startsWith('ROOM_HIT_')) {
      const extras = node.getExtras() || {};
      if (extras.roomId !== name.slice('ROOM_HIT_'.length)) {
        errors.push(`Node "${name}" needs custom property roomId="${name.slice('ROOM_HIT_'.length)}".`);
      }
      if (!node.getMesh()) errors.push(`Node "${name}" must be a mesh.`);
    }
    if (name.startsWith('HIT_VENUE_')) {
      const extras = node.getExtras() || {};
      if (extras.venueId !== name.slice('HIT_VENUE_'.length)) {
        errors.push(`Node "${name}" needs custom property venueId="${name.slice('HIT_VENUE_'.length)}".`);
      }
      if (!node.getMesh()) errors.push(`Node "${name}" must be a mesh.`);
    }
    if (name.startsWith('WALL_FRONT_') && /_w$|_n$/i.test(name)) {
      errors.push(`Node "${name}" uses West/North suffix; SE camera cutaway requires _s or _e.`);
    }
    if (name.startsWith('LIGHT_lamp_')) {
      const light = node.getExtension('KHR_lights_punctual');
      if (!light || light.getType() !== 'point') {
        errors.push(`Node "${name}" must carry a KHR_lights_punctual point light.`);
      }
    }
    const s = node.getScale();
    if (Math.abs(s[0] - 1) > 0.01 || Math.abs(s[1] - 1) > 0.01 || Math.abs(s[2] - 1) > 0.01) {
      warnings.push(`Node "${name || '(unnamed)'}" has non-unit scale [${s.join(', ')}].`);
    }
  }

  for (const req of REQUIRED_NODES) {
    if (!nodeNames.has(req)) {
      errors.push(`Missing required anchor node: ${req}`);
    }
  }

  if (spec.requiredMaterials) {
    const matNames = new Set(root.listMaterials().map((m) => m.getName()));
    for (const mName of spec.requiredMaterials) {
      if (!matNames.has(mName)) errors.push(`Missing required tintable material: ${mName}`);
    }
  }

  let totalTris = 0;
  for (const mesh of root.listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const idx = prim.getIndices();
      if (idx) totalTris += idx.getCount() / 3;
      else {
        const pos = prim.getAttribute('POSITION');
        if (pos) totalTris += pos.getCount() / 3;
      }
    }
  }
  if (totalTris > spec.maxTris) {
    errors.push(`Triangle count ${Math.round(totalTris)} exceeds budget ${spec.maxTris}.`);
  }

  for (const tex of root.listTextures()) {
    const size = tex.getSize();
    if (size && (size[0] > MAX_TEX_DIM || size[1] > MAX_TEX_DIM)) {
      errors.push(`Texture "${tex.getName() || tex.getMimeType()}" is ${size[0]}x${size[1]}, exceeds ${MAX_TEX_DIM}x${MAX_TEX_DIM}.`);
    }
  }

  console.log(`=== validate:glb (${BASENAME}) ===`);
  console.log(`Size: ${(stat.size / 1024 / 1024).toFixed(2)} MB | Tris: ${Math.round(totalTris)} | Nodes: ${nodeNames.size}`);
  for (const w of warnings) console.warn(`[WARN] ${w}`);
  for (const e of errors) console.error(`[FAIL] ${e}`);
  if (errors.length) process.exit(1);
  console.log('[PASS] All GLB contract checks succeeded.');
}

void main();
