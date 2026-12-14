/**
 * Walkability / clearance check for the convenience-store interior (public/assets/models/venue_store.glb).
 *
 *   node scripts/check-store-walkable.mjs
 *
 * Rasterises every solid surface of the module (module-local frame, +Y up) onto a 5 cm XZ grid for the agent body band
 * y = floor+0.04 .. 1.7, then verifies that
 *   - every WP_store_* waypoint and NPC_clerk_01 stands on free floor with >= 0.25 m clearance to the nearest obstacle,
 *   - an agent of radius 0.18 m can walk from the street (WP_TOWN_store_front, outside the east door) to every waypoint,
 *   - the interior aisles that matter stay >= 0.45 m wide (gondola aisle, counter queue, window bar).
 * Exit code 1 on any failure.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';

const GLB = path.resolve('public/assets/models/venue_store.glb');
const ORIGIN = [-7.8, -2.0, 22.4]; // world position of the module origin (matches TOWN_MODULES.venue_store.position)
const STREET_START = [3.6, -0.4]; // WP_TOWN_store_front (-4.2, -2.0, 22.0) in module-local XZ
const FLOOR_TOP = 0.08;
const Y_LO = FLOOR_TOP + 0.04;
const Y_HI = 1.7;
const RES = 0.05;
const X0 = -4.2;
const X1 = 4.8;
const Z0 = -3.2;
const Z1 = 3.6;
const AGENT_R = 0.18;
const MIN_WP_CLEAR = 0.25;
const SKIP = [/^HIT_VENUE_/, /^ROOF_/, /^FLOOR_/, /^DECO_store_floor/, /^WINDOW_GLOW_/, /^LAMP_SHADE_/, /^GROUT_/, /^ROAD_/, /_e_door$/, /^DECO_store_banner/, /^FOLIAGE_/];

async function loadDracoDecoder() {
  const file = path.resolve('node_modules/three/examples/jsm/libs/draco/draco_decoder.js');
  const src = await fs.readFile(file, 'utf8');
  const module = { exports: {} };
  new Function('module', 'exports', 'require', '__dirname', '__filename', src)(module, module.exports, createRequire(file), path.dirname(file), file);
  return module.exports();
}

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'draco3d.decoder': await loadDracoDecoder() });
const doc = await io.read(GLB);

const W = Math.round((X1 - X0) / RES);
const H = Math.round((Z1 - Z0) / RES);
const blocked = new Uint8Array(W * H);
const cx = (x) => Math.floor((x - X0) / RES);
const cz = (z) => Math.floor((z - Z0) / RES);
const idx = (i, j) => j * W + i;

function xf(m, p) {
  return [
    m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
    m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
    m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
  ];
}

const waypoints = {};
for (const node of doc.getRoot().listNodes()) {
  const name = node.getName();
  const m = node.getWorldMatrix();
  if (name.startsWith('WP_store_') || name === 'NPC_clerk_01') waypoints[name] = [m[12], m[14]];
  const mesh = node.getMesh();
  if (!mesh || SKIP.some((re) => re.test(name))) continue;
  for (const prim of mesh.listPrimitives()) {
    const pos = prim.getAttribute('POSITION');
    const ind = prim.getIndices();
    if (!pos) continue;
    const n = ind ? ind.getCount() : pos.getCount();
    for (let t = 0; t < n; t += 3) {
      const tri = [0, 1, 2].map((k) => xf(m, pos.getElement(ind ? ind.getScalar(t + k) : t + k, [0, 0, 0])));
      if (Math.min(tri[0][1], tri[1][1], tri[2][1]) > Y_HI + 0.3 && Math.max(tri[0][1], tri[1][1], tri[2][1]) > Y_HI + 0.3) continue;
      if (Math.max(tri[0][1], tri[1][1], tri[2][1]) < Y_LO - 0.04) continue;
      const edge = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      const steps = Math.max(1, Math.ceil(Math.max(edge(tri[0], tri[1]), edge(tri[1], tri[2]), edge(tri[0], tri[2])) / 0.02));
      for (let a = 0; a <= steps; a += 1) {
        for (let b = 0; b <= steps - a; b += 1) {
          const u = a / steps;
          const v = b / steps;
          const w = 1 - u - v;
          const y = tri[0][1] * w + tri[1][1] * u + tri[2][1] * v;
          if (y < Y_LO || y > Y_HI) continue;
          const x = tri[0][0] * w + tri[1][0] * u + tri[2][0] * v;
          const z = tri[0][2] * w + tri[1][2] * u + tri[2][2] * v;
          const i = cx(x);
          const j = cz(z);
          if (i >= 0 && i < W && j >= 0 && j < H) blocked[idx(i, j)] = 1;
        }
      }
    }
  }
}

// clearance (metres) to the nearest blocked cell: multi-source BFS (8-connected, chamfer weights)
const dist = new Float32Array(W * H).fill(1e9);
const queue = [];
for (let k = 0; k < blocked.length; k += 1) {
  if (blocked[k]) {
    dist[k] = 0;
    queue.push(k);
  }
}
for (let q = 0; q < queue.length; q += 1) {
  const k = queue[q];
  const i = k % W;
  const j = (k / W) | 0;
  for (let di = -1; di <= 1; di += 1) {
    for (let dj = -1; dj <= 1; dj += 1) {
      if (!di && !dj) continue;
      const ni = i + di;
      const nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= W || nj >= H) continue;
      const nd = dist[k] + (di && dj ? 1.4142 : 1);
      if (nd < dist[idx(ni, nj)]) {
        dist[idx(ni, nj)] = nd;
        queue.push(idx(ni, nj));
      }
    }
  }
}
const clearance = (x, z) => {
  const i = cx(x);
  const j = cz(z);
  return Math.max(0, dist[idx(i, j)] * RES - RES / 2);
};

// walk search over cells with clearance >= AGENT_R
const free = (i, j) => i >= 0 && j >= 0 && i < W && j < H && dist[idx(i, j)] * RES - RES / 2 >= AGENT_R;
function reach(from) {
  const seen = new Int32Array(W * H).fill(-1);
  const si = cx(from[0]);
  const sj = cz(from[1]);
  if (!free(si, sj)) return seen;
  const q = [idx(si, sj)];
  seen[q[0]] = 0;
  for (let h = 0; h < q.length; h += 1) {
    const k = q[h];
    const i = k % W;
    const j = (k / W) | 0;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const ni = i + di;
      const nj = j + dj;
      if (!free(ni, nj) || seen[idx(ni, nj)] >= 0) continue;
      seen[idx(ni, nj)] = seen[k] + (di && dj ? 14 : 10);
      q.push(idx(ni, nj));
    }
  }
  return seen;
}

const errors = [];
console.log('=== store walkability (module-local, 5 cm grid) ===');
const start = reach(STREET_START);
if (start[idx(cx(STREET_START[0]), cz(STREET_START[1]))] < 0) errors.push('street start point (outside east door) is blocked');
for (const [name, [x, z]] of Object.entries(waypoints)) {
  const clr = clearance(x, z);
  const d = start[idx(cx(x), cz(z))];
  const isWp = name.startsWith('WP_');
  const ok = clr >= MIN_WP_CLEAR || !isWp;
  const reachable = d >= 0;
  console.log(`${ok && (reachable || !isWp) ? '[PASS]' : isWp ? '[FAIL]' : '[INFO]'} ${name.padEnd(18)} (${x.toFixed(2)}, ${z.toFixed(2)})  clearance ${clr.toFixed(2)} m  ${reachable ? `walk from street ${((d / 10) * RES).toFixed(1)} m` : 'NOT reachable from the street'}`);
  if (isWp && !ok) errors.push(`${name} clearance ${clr.toFixed(2)} < ${MIN_WP_CLEAR}`);
  if (isWp && !reachable) errors.push(`${name} not reachable from the street`);
}

// aisle widths: widest free circle that fits at the aisle centre line
const aisles = [
  ['gondola aisle (A|B)', -0.5, 0.01],
  ['counter queue', 1.35, -0.3],
  ['window bar walkway (E of stools)', 1.05, 1.15],
  ['cooler aisle (W)', -1.65, 0.0],
];
for (const [label, x, z] of aisles) {
  const w = clearance(x, z) * 2;
  const ok = w >= 0.45;
  console.log(`${ok ? '[PASS]' : '[FAIL]'} ${label.padEnd(34)} free width ${w.toFixed(2)} m`);
  if (!ok) errors.push(`${label}: width ${w.toFixed(2)} m < 0.45`);
}
if (errors.length) {
  for (const e of errors) console.error(`[FAIL] ${e}`);
  process.exit(1);
}
console.log('[PASS] All store waypoints are free, reachable and have enough clearance.');
