/**
 * Export the REAL town GLBs (not the greybox) as a world-space layout JSON for terrarium-spatial-audit.
 *
 *   node scripts/export-town-glb-layout.mjs                      # writes blender/town_layout_glb.json
 *   node .claude/skills/terrarium-spatial-audit/scripts/audit-layout.mjs blender/town_layout_glb.json --mode town
 *
 * Each node carries `position` (world) and, for meshes, `center` / `size` of the world-space bounding box.
 * Module origins come from TOWN_MODULES (src/scene/town/town-spec.ts) through blender/town_layout.json, so run
 * `npm run export:town-layout` first. Modules without a GLB on disk are skipped and listed.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';

const MODELS = path.resolve('public/assets/models');
const OUT = path.resolve('blender/town_layout_glb.json');
const LAYOUT = path.resolve('blender/town_layout.json');
const layout = JSON.parse(await fs.readFile(LAYOUT, 'utf8'));
/** module key -> world origin, e.g. venue_store: [-11.0, -0.8, 9.2] since the v4 ring layout */
const ORIGINS = Object.fromEntries(Object.entries(layout.modules).map(([k, m]) => [k, m.position]));
const KEEP = /^(WALL_FRONT_|ROOF_|HIT_VENUE_|WP_|NPC_|TERRAIN_|ANCHOR_|BLDG_|STAIR_|SLOT_)/;

async function loadDracoDecoder() {
  const file = path.resolve('node_modules/three/examples/jsm/libs/draco/draco_decoder.js');
  const src = await fs.readFile(file, 'utf8');
  const module = { exports: {} };
  new Function('module', 'exports', 'require', '__dirname', '__filename', src)(module, module.exports, createRequire(file), path.dirname(file), file);
  return module.exports();
}
const xf = (m, p) => [
  m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
  m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
  m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
];
const r = (v) => +v.toFixed(4);

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'draco3d.decoder': await loadDracoDecoder() });
const nodes = [];
const missing = [];
for (const [mod, origin] of Object.entries(ORIGINS)) {
  const file = path.join(MODELS, `${mod}.glb`);
  const exists = await fs.stat(file).then(() => true, () => false);
  if (!exists) {
    missing.push(mod);
    continue;
  }
  const doc = await io.read(file);
  for (const node of doc.getRoot().listNodes()) {
    const name = node.getName();
    if (!KEEP.test(name)) continue;
    const m = node.getWorldMatrix();
    const entry = { name, module: mod, type: node.getMesh() ? 'Mesh' : 'Empty', position: [m[12] + origin[0], m[13] + origin[1], m[14] + origin[2]].map(r) };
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
          const w = xf(m, [i & 1 ? b[0] : a[0], i & 2 ? b[1] : a[1], i & 4 ? b[2] : a[2]]);
          for (let k = 0; k < 3; k += 1) {
            lo[k] = Math.min(lo[k], w[k]);
            hi[k] = Math.max(hi[k], w[k]);
          }
        }
      }
      if (Number.isFinite(lo[0])) {
        entry.center = lo.map((v, k) => r((v + hi[k]) / 2 + origin[k]));
        entry.size = lo.map((v, k) => r(hi[k] - v));
      }
    }
    nodes.push(entry);
  }
}
await fs.writeFile(
  OUT,
  `${JSON.stringify({ generatedAt: new Date().toISOString(), source: 'public/assets/models/*.glb', origins: ORIGINS, nodes }, null, 1)}\n`,
);
console.log(`Wrote ${nodes.length} nodes -> ${path.relative(process.cwd(), OUT)}`);
if (missing.length) console.warn(`[WARN] no GLB on disk, skipped: ${missing.join(', ')}`);
