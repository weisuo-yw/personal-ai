import { describe, expect, it } from 'vitest';
import layout from '../../blender/layout.json';
import { CAT_PERCH, CAT_RADIUS, PATROL, PATROL_BEANBAG, ROBOT_RADIUS, ROBOT_TRAP } from '@/scene/entities';

type Rect = { name: string; x0: number; x1: number; z0: number; z1: number };
type Node = { name: string; center: number[]; size: number[] };

/** Anything the cat (≈0.31m tall, plus a hop) could walk into: furniture / walls whose underside is below that */
const FLOOR_OBSTACLES: Rect[] = (layout as { nodes: Node[] }).nodes
  .filter((n) => /^(FURN_|WALL_)/.test(n.name))
  .filter((n) => n.center[1] - n.size[1] / 2 < 0.36 && n.center[1] + n.size[1] / 2 > 0.03) // skip rugs
  .map((n) => ({
    name: n.name,
    x0: n.center[0] - n.size[0] / 2,
    x1: n.center[0] + n.size[0] / 2,
    z0: n.center[2] - n.size[2] / 2,
    z1: n.center[2] + n.size[2] / 2,
  }));

/** Decor that only exists in the Blender model (blender/build_apartment.py) */
const DECOR: Rect[] = [
  { name: 'DECO_living_plant_tv_pot', x0: -0.39, x1: -0.01, z0: 0.16, z1: 0.54 },
  { name: 'DECO_living_plant_se_pot', x0: 1.78, x1: 2.22, z0: 4.08, z1: 4.52 },
];
/** projector_beanbag upgrade (upgrades.ts): projector box + beanbag circle */
const PROJECTOR: Rect = { name: 'UPGRADE_projector', x0: 1.09, x1: 1.31, z0: 1.67, z1: 1.83 };
const BEANBAG = { x: 1.75, z: 1.95, r: 0.36 };

function rectDist(r: Rect, x: number, z: number): number {
  const dx = Math.max(r.x0 - x, 0, x - r.x1);
  const dz = Math.max(r.z0 - z, 0, z - r.z1);
  return Math.hypot(dx, dz);
}

function clearance(x: number, z: number, rects: Rect[], beanbag: boolean): { d: number; name: string } {
  let best = { d: Infinity, name: '' };
  for (const r of rects) {
    const d = rectDist(r, x, z);
    if (d < best.d) best = { d, name: r.name };
  }
  if (beanbag) {
    const d = Math.hypot(x - BEANBAG.x, z - BEANBAG.z) - BEANBAG.r;
    if (d < best.d) best = { d, name: 'UPGRADE_beanbag' };
  }
  return best;
}

function loopClearance(route: [number, number][], rects: Rect[], beanbag: boolean) {
  let worst = { d: Infinity, name: '', at: [0, 0] as [number, number] };
  route.forEach(([ax, az], i) => {
    const [bx, bz] = route[(i + 1) % route.length];
    const steps = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.02);
    for (let s = 0; s <= steps; s++) {
      const x = ax + ((bx - ax) * s) / steps;
      const z = az + ((bz - az) * s) / steps;
      const c = clearance(x, z, rects, beanbag);
      if (c.d < worst.d) worst = { ...c, at: [x, z] };
    }
  });
  return worst;
}

describe('living-room wanderer (cat / robot vacuum) never clips into furniture', () => {
  const MARGIN = 0.03;

  it('reads the floor plan', () => {
    expect(FLOOR_OBSTACLES.some((r) => r.name === 'FURN_sofa_base')).toBe(true);
    expect(FLOOR_OBSTACLES.some((r) => r.name === 'FURN_coffee_table')).toBe(true);
  });

  it('default patrol loop keeps the robot radius clear of everything', () => {
    const worst = loopClearance(PATROL, [...FLOOR_OBSTACLES, ...DECOR], false);
    expect(worst.d, `${worst.name} at ${worst.at}`).toBeGreaterThanOrEqual(ROBOT_RADIUS + MARGIN);
  });

  it('beanbag patrol loop also clears the projector and beanbag', () => {
    const worst = loopClearance(PATROL_BEANBAG, [...FLOOR_OBSTACLES, ...DECOR, PROJECTOR], true);
    expect(worst.d, `${worst.name} at ${worst.at}`).toBeGreaterThanOrEqual(ROBOT_RADIUS + MARGIN);
  });

  it('sofa spots are outside the sofa', () => {
    const all = [...FLOOR_OBSTACLES, ...DECOR];
    expect(clearance(CAT_PERCH[0], CAT_PERCH[1], all, false).d).toBeGreaterThanOrEqual(CAT_RADIUS + MARGIN);
    // the robot may touch the sofa front edge but not go inside it
    expect(clearance(ROBOT_TRAP[0], ROBOT_TRAP[1], all, false).d).toBeGreaterThanOrEqual(ROBOT_RADIUS);
  });
});
