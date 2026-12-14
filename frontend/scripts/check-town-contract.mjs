/**
 * Town GLB contract guard: anchors, waypoints, hit boxes, cutaway walls, roofs, NPC and board nodes
 * must keep their names and world transforms across modeling iterations.
 *
 *   node scripts/check-town-contract.mjs --snapshot   # write blender/town_contract_baseline.json from current GLBs
 *   node scripts/check-town-contract.mjs              # compare current GLBs against the baseline
 *
 * Also verifies that public/assets/models/apartment.glb still matches the recorded SHA-256.
 */
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import path from 'node:path';
import { createRequire } from 'node:module';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';

const MODELS = path.resolve('public/assets/models');
const BASELINE = path.resolve('blender/town_contract_baseline.json');
const MODULES = [
  'town_base',
  'venue_cafe',
  'venue_library',
  'venue_store',
  'tpl_outdoor_park',
  'tpl_cozy_shop',
  'tpl_quiet_corner',
  // default buildings on the reserved slots (town-spec.ts SLOT_MODULES); registered with --snapshot-add <module>
  'venue_parcel',
  'venue_flea',
  'venue_workshop',
  'venue_nightmarket',
  'venue_arcade',
  'venue_pocket',
  'venue_popup',
];
const PROTECTED = ['WP_', 'HIT_VENUE_', 'WALL_FRONT_', 'ROOF_', 'NPC_', 'BOARD_', 'ANCHOR_'];
const POS_TOL = 1e-3;

async function loadDracoDecoder() {
  const file = path.resolve('node_modules/three/examples/jsm/libs/draco/draco_decoder.js');
  const src = await fs.readFile(file, 'utf8');
  const module = { exports: {} };
  new Function('module', 'exports', 'require', '__dirname', '__filename', src)(module, module.exports, createRequire(file), path.dirname(file), file);
  return module.exports();
}

function transformPoint(m, p) {
  return [
    m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
    m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
    m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
  ];
}

async function collect(io, name) {
  const doc = await io.read(path.join(MODELS, `${name}.glb`));
  const out = {};
  for (const node of doc.getRoot().listNodes()) {
    const n = node.getName();
    if (!PROTECTED.some((p) => n.startsWith(p))) continue;
    const m = node.getWorldMatrix();
    const entry = { pos: [m[12], m[13], m[14]].map((v) => +v.toFixed(4)) };
    const mesh = node.getMesh();
    if (mesh) {
      const lo = [Infinity, Infinity, Infinity];
      const hi = [-Infinity, -Infinity, -Infinity];
      for (const prim of mesh.listPrimitives()) {
        const pos = prim.getAttribute('POSITION');
        if (!pos) continue;
        const a = pos.getMin([0, 0, 0]);
        const b = pos.getMax([0, 0, 0]);
        for (let i = 0; i < 8; i += 1) {
          const c = [i & 1 ? b[0] : a[0], i & 2 ? b[1] : a[1], i & 4 ? b[2] : a[2]];
          const w = transformPoint(m, c);
          for (let k = 0; k < 3; k += 1) {
            lo[k] = Math.min(lo[k], w[k]);
            hi[k] = Math.max(hi[k], w[k]);
          }
        }
      }
      if (Number.isFinite(lo[0])) {
        entry.min = lo.map((v) => +v.toFixed(4));
        entry.max = hi.map((v) => +v.toFixed(4));
      }
    }
    out[n] = entry;
  }
  return out;
}

async function sha(file) {
  return crypto.createHash('sha256').update(await fs.readFile(file)).digest('hex');
}

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'draco3d.decoder': await loadDracoDecoder() });
const current = {};
for (const m of MODULES) {
  try {
    current[m] = await collect(io, m);
  } catch (err) {
    if (err?.code === 'ENOENT') current[m] = {};
    else throw err;
  }
}
const apartmentSha = await sha(path.join(MODELS, 'apartment.glb'));

// --snapshot-add <module>: add (or refresh) ONE new module in the baseline without touching the v1 entries of the others.
const addIdx = process.argv.indexOf('--snapshot-add');
if (addIdx > 0) {
  const mod = process.argv[addIdx + 1];
  const base = JSON.parse(await fs.readFile(BASELINE, 'utf8'));
  base.modules[mod] = current[mod];
  await fs.writeFile(BASELINE, `${JSON.stringify(base, null, 1)}\n`);
  console.log(`Baseline updated: module ${mod} (${Object.keys(current[mod]).length} protected nodes)`);
  process.exit(0);
}

if (process.argv.includes('--snapshot')) {
  await fs.writeFile(BASELINE, `${JSON.stringify({ apartmentSha256: apartmentSha, modules: current }, null, 1)}\n`);
  const n = Object.values(current).reduce((a, v) => a + Object.keys(v).length, 0);
  console.log(`Snapshot written: ${n} protected nodes -> ${path.relative(process.cwd(), BASELINE)}`);
  process.exit(0);
}

const base = JSON.parse(await fs.readFile(BASELINE, 'utf8'));
const errors = [];
let checked = 0;
if (base.apartmentSha256 !== apartmentSha) errors.push('apartment.glb changed (SHA-256 differs from baseline)');
/**
 * `relocated`: a v1 protected node that moved into a split-out module. Its module-local position + the module origin must
 * equal the recorded v1 world transform (zero drift), e.g. HIT_VENUE_convenience_store: town_base -> venue_store.
 */
const relocated = base.relocated || {};
const shift = (v, o) => v.map((n, i) => +(n + o[i]).toFixed(4));
for (const [mod, nodes] of Object.entries(base.modules)) {
  for (const [name, ref] of Object.entries(nodes)) {
    const reloc = relocated[`${mod}:${name}`];
    let now = reloc ? current[reloc.module]?.[name] : current[mod]?.[name];
    if (reloc && now) now = { pos: shift(now.pos, reloc.offset), min: now.min && shift(now.min, reloc.offset), max: now.max && shift(now.max, reloc.offset) };
    checked += 1;
    if (!now) {
      errors.push(`${mod}: protected node missing: ${name}${reloc ? ` (expected in ${reloc.module})` : ''}`);
      continue;
    }
    const diff = (a, b) => a.some((v, i) => Math.abs(v - b[i]) > POS_TOL);
    if (diff(ref.pos, now.pos)) errors.push(`${mod}: ${name} moved ${JSON.stringify(ref.pos)} -> ${JSON.stringify(now.pos)}`);
    if (ref.min && (!now.min || diff(ref.min, now.min) || diff(ref.max, now.max))) {
      errors.push(`${mod}: ${name} bounds changed ${JSON.stringify([ref.min, ref.max])} -> ${JSON.stringify([now.min, now.max])}`);
    }
  }
}
console.log(`=== town contract check: ${checked} protected nodes, apartment.glb SHA ${apartmentSha.slice(0, 12)}... ===`);
for (const e of errors) console.error(`[FAIL] ${e}`);
if (errors.length) process.exit(1);
console.log('[PASS] Protected anchors, waypoints, hit boxes, cutaway walls, roofs, NPC and boards unchanged.');
