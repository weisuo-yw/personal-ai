/**
 * Town layout sandbox: apply candidate coordinate patches to the frozen v3 baseline and print the metrics side by side.
 *
 *   npx vite-node scripts/town-layout-sandbox.ts            # baseline vs candidates
 *   npx vite-node scripts/town-layout-sandbox.ts --json     # machine readable
 *
 * The baseline is `scripts/lib/town-layout-v3-baseline.json` (the layout before the ring re-arrangement), so the
 * comparison keeps working after town-spec.ts has been updated to the chosen candidate.
 */
import { readFileSync } from 'node:fs';
import {
  APARTMENT_BOX,
  currentLayout,
  footprintOverlaps,
  maxSafeHeight,
  stairEdges,
  summarize,
  vistaWidth,
  type LayoutInput,
  type Vec3,
} from '../src/scene/town/layout-metrics';
import { TOWN_SLOTS } from '../src/scene/town/town-spec';

const baseline = JSON.parse(readFileSync(new URL('./lib/town-layout-v3-baseline.json', import.meta.url), 'utf8')) as LayoutInput;

function clone(l: LayoutInput): LayoutInput {
  return JSON.parse(JSON.stringify(l)) as LayoutInput;
}

interface VenueMove {
  module: string;
  /** new module origin */
  to: Vec3;
  /** waypoint name prefixes that travel with the module (all of them shift by the same delta) */
  prefixes: string[];
}

function moveVenue(l: LayoutInput, mv: VenueMove): void {
  const m = l.modules[mv.module];
  const d: Vec3 = [mv.to[0] - m.position[0], mv.to[1] - m.position[1], mv.to[2] - m.position[2]];
  m.position = [...mv.to];
  for (const [id, p] of Object.entries(l.waypoints)) {
    if (mv.prefixes.some((pre) => id.startsWith(pre))) l.waypoints[id] = [p[0] + d[0], p[1] + d[1], p[2] + d[2]];
  }
}

function addEdges(l: LayoutInput, edges: Array<[string, string]>): void {
  for (const e of edges) l.edges.push(e);
}

function dropEdges(l: LayoutInput, edges: Array<[string, string]>): void {
  l.edges = l.edges.filter(([a, b]) => !edges.some(([x, y]) => (a === x && b === y) || (a === y && b === x)));
}

export interface RingParams {
  library: Vec3;
  cafe: Vec3;
  store: Vec3;
}

export const RING_R: RingParams = {
  library: [12.6, 0, -6.4],
  cafe: [-11.4, 0, 1.2],
  store: [-11.0, -0.8, 9.2],
};

/** Candidate "ring": library NE, cafe W, store at the west side of the front yard, old street sites freed. */
export function ringCandidate(base: LayoutInput, p: RingParams = RING_R): LayoutInput {
  const l = clone(base);
  moveVenue(l, { module: 'venue_library', to: p.library, prefixes: ['WP_lib_', 'WP_TOWN_library_door'] });
  moveVenue(l, { module: 'venue_cafe', to: p.cafe, prefixes: ['WP_cafe_', 'WP_TOWN_cafe_door'] });
  moveVenue(l, { module: 'venue_store', to: p.store, prefixes: ['WP_store_', 'WP_TOWN_store_front'] });

  const wp: Record<string, Vec3> = {
    // ring road around the apartment (plateau Y = 0): east leg, back lane, west lane
    WP_TOWN_ring_e1: [7.2, 0, -3.0],
    WP_TOWN_ring_ne: [7.2, 0, -6.4],
    WP_TOWN_ring_ne2: [7.2, 0, -9.4],
    WP_TOWN_ring_n: [0, 0, -9.4],
    WP_TOWN_ring_nw: [-6.8, 0, -9.4],
    WP_TOWN_ring_w1: [-6.8, 0, -4.0],
    WP_TOWN_ring_w2: [-6.8, 0, p.cafe[2]],
    WP_TOWN_ring_w3: [-6.8, 0, 3.4],
    WP_TOWN_sw_stair_top: [-6.8, 0, 4.6],
    WP_TOWN_sw_stair_bot: [-6.8, -0.8, 6.4],
    WP_TOWN_yard_west: [-5.0, -0.8, 7.4],
    // reserved slots: where a new venue's door will connect
    WP_TOWN_slot_e1: [10.0, 0, 3.5],
    WP_TOWN_slot_n1: [-8.5, 0, -10.4],
    WP_TOWN_slot_n2: [0, 0, -10.4],
    WP_TOWN_slot_ye: [9.6, -0.8, 9.2],
    WP_TOWN_slot_s1: [-3.4, -1.6, 16.1],
    WP_TOWN_slot_s2: [3.4, -1.6, 16.1],
    WP_TOWN_slot_s3: [-4.2, -2.0, 22.0],
  };
  Object.assign(l.waypoints, wp);

  dropEdges(l, [
    ['WP_TOWN_alley_mid', 'WP_TOWN_cafe_door'],
    ['WP_TOWN_alley_mid', 'WP_TOWN_library_door'],
    ['WP_TOWN_alley_south', 'WP_TOWN_store_front'],
  ]);
  addEdges(l, [
    ['WP_TOWN_porch_e', 'WP_TOWN_ring_e1'],
    ['WP_TOWN_ring_e1', 'WP_TOWN_ring_ne'],
    ['WP_TOWN_ring_ne', 'WP_TOWN_library_door'],
    ['WP_TOWN_ring_ne', 'WP_TOWN_ring_ne2'],
    ['WP_TOWN_ring_ne2', 'WP_TOWN_ring_n'],
    ['WP_TOWN_ring_n', 'WP_TOWN_ring_nw'],
    ['WP_TOWN_ring_nw', 'WP_TOWN_ring_w1'],
    ['WP_TOWN_ring_w1', 'WP_TOWN_ring_w2'],
    ['WP_TOWN_ring_w2', 'WP_TOWN_cafe_door'],
    ['WP_TOWN_ring_w2', 'WP_TOWN_ring_w3'],
    ['WP_TOWN_ring_w3', 'WP_TOWN_sw_stair_top'],
    ['WP_TOWN_sw_stair_top', 'WP_TOWN_sw_stair_bot'],
    ['WP_TOWN_sw_stair_bot', 'WP_TOWN_yard_west'],
    ['WP_TOWN_yard_west', 'WP_TOWN_yard_bench'],
    ['WP_TOWN_yard_west', 'WP_TOWN_store_front'],
    ['WP_TOWN_slot_e1', 'WP_TOWN_apt_stair_top'],
    ['WP_TOWN_slot_n1', 'WP_TOWN_ring_nw'],
    ['WP_TOWN_slot_n2', 'WP_TOWN_ring_n'],
    ['WP_TOWN_slot_ye', 'WP_TOWN_yard_entry'],
    ['WP_TOWN_slot_s1', 'WP_TOWN_alley_mid'],
    ['WP_TOWN_slot_s2', 'WP_TOWN_alley_mid'],
    ['WP_TOWN_slot_s3', 'WP_TOWN_alley_south'],
  ]);
  return l;
}

const CANDIDATES: Record<string, LayoutInput> = {
  baseline,
  R: ringCandidate(baseline),
};

function row(label: string, l: LayoutInput) {
  const s = summarize(l);
  const fp = footprintOverlaps(l, ['venue_cafe', 'venue_library', 'venue_store', 'apartment'], 0.8);
  return {
    label,
    cafe: +s.trips.cafe_corner.length.toFixed(1),
    library: +s.trips.community_library.length.toFixed(1),
    store: +s.trips.convenience_store.length.toFixed(1),
    yard: +s.trips.front_yard.length.toFixed(1),
    mean: +s.meanVenueTrip.toFixed(1),
    straightMax: +Math.max(...['cafe_corner', 'community_library', 'convenience_store'].map((k) => s.trips[k].straight)).toFixed(1),
    loops: s.loops,
    cuts: s.cutPoints.length,
    aptBlocked: +s.occlusion.apartmentBlocked.toFixed(2),
    porchBlocked: +s.occlusion.porchBlocked.toFixed(2),
    hidden: Object.fromEntries(Object.entries(s.occlusion.buildingHidden).map(([k, v]) => [k.replace('venue_', ''), +v.toFixed(2)])),
    vista: +vistaWidth(l, 13, 19.2).toFixed(1),
    overlaps: fp.map((p) => p.join('+')),
    maxStairSlope: +Math.max(0, ...stairEdges(l).map((e) => e.slope)).toFixed(1),
  };
}

const rows = Object.entries(CANDIDATES).map(([k, l]) => row(k, l));
if (process.argv.includes('--json')) {
  console.log(JSON.stringify(rows, null, 2));
} else {
  console.table(rows.map((r) => ({ ...r, hidden: JSON.stringify(r.hidden), overlaps: r.overlaps.join(',') || '-' })));
  const ring = CANDIDATES.R;
  console.log('R cut points:', summarize(ring).cutPoints.join(', '));
  console.log('slot safe max height (design limit):');
  for (const s of Object.values(TOWN_SLOTS)) {
    const id = s.id;
    const safe = maxSafeHeight(ring, { position: s.origin, footprint: s.footprint }, 6);
    const probe: LayoutInput = { ...ring, modules: { ...ring.modules, ['slot_' + id]: { position: s.origin, footprint: s.footprint, maxHeight: s.maxHeight } } };
    const ov = footprintOverlaps(probe, ['slot_' + id, 'venue_cafe', 'venue_library', 'venue_store', 'apartment'], 0.8).filter((p) =>
      p.includes('slot_' + id),
    );
    console.log(`  ${id}: safe ${safe} m, design ${s.maxHeight} m${safe < s.maxHeight ? '  <-- TOO TALL' : ''}${ov.length ? '  overlaps ' + ov.map((p) => p.join('+')).join(',') : ''}`);
  }
  const live = row('live (town-spec.ts)', currentLayout());
  console.log('live layout:', JSON.stringify(live));
  console.log('apartment box:', JSON.stringify(APARTMENT_BOX));
}
