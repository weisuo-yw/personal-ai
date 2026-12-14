import * as THREE from 'three';
import type { ObstacleRect } from '../collision';

/**
 * Extracts tight 2.5D collision rectangles (`ObstacleRect`) from visible town GLB / greybox meshes.
 *
 * Small standalone props (`FURN_planter_*`, `FURN_yard_bench`, `TRUNK_*`, `LAMPPOST_*`, `PROP_*`, etc.)
 * become a single world-space AABB. Large merged Blender `Batch` meshes (`FURN_lib_shelves`, `FURN_lib_nook`,
 * `FURN_nightmarket_tables`, `FURN_parcel_counter`, `FURN_tpl_railing`, `FURN_tpl_island`, `WALL_FRONT_*`, ...)
 * are decomposed from their real triangle geometry on a 0.30 m XZ grid within the walkable height band,
 * preserving doorways, interior aisles, and open courtyards automatically while blocking every solid surface.
 */

const OBSTACLE_PREFIX = /^(FURN_|PROP_|WALL_|TRUNK_|LAMPPOST_)/;

const TOWN_NON_BLOCKING: RegExp[] = [
  // Floor rugs / mats
  /^FURN_flea_rugs$/,
  /^FURN_rug_/,
  /^FURN_doormat/,
  // Overhead lights, wires, beams, awnings, brackets, signage details & small tabletop clutter
  /^FURN_pendant_/,
  /_(wires?|bulb_wire|beams?|awning(_\w+)?|fascia|lamp_arm|lamp_hanger|lamp_bracket|tube_housing|lantern_caps|photo_line|board_notes|bar_props|desk_lamp_\d+|newsstand_beacon|claw_glass|claw_prizes|tricycle_load|board_detail|entry_bits)$/,
  // Cutaway decorative facade shells, rain glass & openable doorway panels (solid walls remain via WALL_FRONT_*_e/_s)
  /^WALL_FRONT_.*_(awning_\d+|facade|fascia|rain|door)$/,
  /^FURN_lib_door$/,
  // Sit-on / stand-on surfaces where venue waypoints intentionally sit on/at the surface
  /^FURN_(cafe_booths|cafe_stools|lib_chairs|store_window_bar|popup_stage)$/,
];

const DOORED_WALL_RE = /^WALL_(FRONT_|cafe_|lib_|store_)/;
const CELL_SIZE = 0.3;
const SOLID_BAND_MIN = 0.08;
const SOLID_BAND_MAX = 1.52;

/** True when a town mesh node name represents a solid obstacle residents must not clip through. */
export function isBlockingTownNodeName(name: string): boolean {
  if (!OBSTACLE_PREFIX.test(name)) return false;
  return !TOWN_NON_BLOCKING.some((re) => re.test(name));
}

interface CellStat {
  yMin: number;
  yMax: number;
}

/**
 * Decomposes a merged / hollowed `THREE.Mesh` into minimal solid `ObstacleRect`s by rasterizing triangles
 * that intersect the mesh's walkable vertical band `[meshFloorY + 0.08, meshFloorY + 1.52]`.
 */
export function decomposeMeshToObstacles(mesh: THREE.Mesh, box: THREE.Box3): ObstacleRect[] {
  const geo = mesh.geometry;
  const posAttr = geo?.getAttribute('position');
  if (!posAttr || posAttr.count < 3) {
    return [
      {
        name: mesh.name,
        x0: box.min.x,
        x1: box.max.x,
        z0: box.min.z,
        z1: box.max.z,
        yMin: box.min.y,
        yMax: box.max.y,
      },
    ];
  }

  const sizeX = box.max.x - box.min.x;
  const sizeZ = box.max.z - box.min.z;
  const cols = Math.max(1, Math.min(80, Math.ceil(sizeX / CELL_SIZE)));
  const rows = Math.max(1, Math.min(80, Math.ceil(sizeZ / CELL_SIZE)));
  const dx = sizeX / cols;
  const dz = sizeZ / rows;

  const bandLo = box.min.y + SOLID_BAND_MIN;
  const bandHi = box.min.y + SOLID_BAND_MAX;
  const grid: Array<CellStat | null> = new Array(cols * rows).fill(null);

  const index = geo.getIndex();
  const triCount = index ? Math.floor(index.count / 3) : Math.floor(posAttr.count / 3);
  const v0 = new THREE.Vector3();
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const mat = mesh.matrixWorld;

  const markCell = (c: number, r: number, ty0: number, ty1: number) => {
    const idx = r * cols + c;
    const prev = grid[idx];
    if (!prev) {
      grid[idx] = { yMin: ty0, yMax: ty1 };
    } else {
      if (ty0 < prev.yMin) prev.yMin = ty0;
      if (ty1 > prev.yMax) prev.yMax = ty1;
    }
  };

  for (let t = 0; t < triCount; t++) {
    const i0 = index ? index.getX(t * 3) : t * 3;
    const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;
    v0.fromBufferAttribute(posAttr, i0).applyMatrix4(mat);
    v1.fromBufferAttribute(posAttr, i1).applyMatrix4(mat);
    v2.fromBufferAttribute(posAttr, i2).applyMatrix4(mat);

    const ty0 = Math.min(v0.y, v1.y, v2.y);
    const ty1 = Math.max(v0.y, v1.y, v2.y);
    // Ignore overhead canopies / doorway lintels above 1.52 m and flat floor trims below 0.08 m
    if (ty0 >= bandHi || ty1 <= bandLo) continue;

    const tx0 = Math.min(v0.x, v1.x, v2.x);
    const tx1 = Math.max(v0.x, v1.x, v2.x);
    const tz0 = Math.min(v0.z, v1.z, v2.z);
    const tz1 = Math.max(v0.z, v1.z, v2.z);

    const c0 = Math.max(0, Math.min(cols - 1, Math.floor((tx0 - box.min.x) / dx)));
    const c1 = Math.max(0, Math.min(cols - 1, Math.floor((tx1 - box.min.x - 1e-6) / dx)));
    const r0 = Math.max(0, Math.min(rows - 1, Math.floor((tz0 - box.min.z) / dz)));
    const r1 = Math.max(0, Math.min(rows - 1, Math.floor((tz1 - box.min.z - 1e-6) / dz)));

    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        markCell(c, r, ty0, ty1);
      }
    }
  }

  // Greedy 2D rectangle merge: merge horizontal runs per row, then extend matching runs across rows
  interface ActiveRun {
    c0: number;
    c1: number;
    r0: number;
    r1: number;
    yMin: number;
    yMax: number;
  }
  const finished: ActiveRun[] = [];
  let active = new Map<string, ActiveRun>();

  for (let r = 0; r < rows; r++) {
    const nextActive = new Map<string, ActiveRun>();
    let c = 0;
    while (c < cols) {
      const cell = grid[r * cols + c];
      if (!cell) {
        c++;
        continue;
      }
      const start = c;
      let yMin = cell.yMin;
      let yMax = cell.yMax;
      c++;
      while (c < cols) {
        const cur = grid[r * cols + c];
        if (!cur) break;
        if (cur.yMin < yMin) yMin = cur.yMin;
        if (cur.yMax > yMax) yMax = cur.yMax;
        c++;
      }
      const end = c - 1;
      const key = `${start}:${end}`;
      const prev = active.get(key);
      if (prev) {
        prev.r1 = r;
        if (yMin < prev.yMin) prev.yMin = yMin;
        if (yMax > prev.yMax) prev.yMax = yMax;
        nextActive.set(key, prev);
        active.delete(key);
      } else {
        nextActive.set(key, { c0: start, c1: end, r0: r, r1: r, yMin, yMax });
      }
    }
    for (const run of active.values()) finished.push(run);
    active = nextActive;
  }
  for (const run of active.values()) finished.push(run);

  return finished.map((run, idx) => ({
    name: finished.length === 1 ? mesh.name : `${mesh.name}#${idx}`,
    x0: box.min.x + run.c0 * dx,
    x1: box.min.x + (run.c1 + 1) * dx,
    z0: box.min.z + run.r0 * dz,
    z1: box.min.z + (run.r1 + 1) * dz,
    yMin: run.yMin,
    yMax: run.yMax,
  }));
}

export interface ExtractTownObstaclesOptions {
  /** Meshes whose visual `visible` flag may be toggled by L1 cutaway fade (still solid for collision). */
  alwaysSolidMeshes?: ReadonlySet<THREE.Object3D>;
}

/**
 * Extracts collision `ObstacleRect`s from all visible subtrees under `root`.
 * Hidden modules (unused dynamic templates, replaced slot buildings) are skipped completely.
 */
export function extractTownObstacles(
  root: THREE.Object3D,
  options: ExtractTownObstaclesOptions = {},
): ObstacleRect[] {
  root.updateMatrixWorld(true);
  const alwaysSolid = options.alwaysSolidMeshes;
  const out: ObstacleRect[] = [];
  const box = new THREE.Box3();
  const size = new THREE.Vector3();

  const walk = (obj: THREE.Object3D) => {
    if (!obj.visible && !(alwaysSolid && alwaysSolid.has(obj))) return;
    if (obj instanceof THREE.Mesh && obj.name && isBlockingTownNodeName(obj.name)) {
      box.setFromObject(obj);
      if (!box.isEmpty()) {
        box.getSize(size);
        // Skip flat ground decals / degenerate slivers
        if (size.y >= 0.04 && size.x >= 0.02 && size.z >= 0.02) {
          const needDecompose = (size.x > 2.0 && size.z > 2.0) || DOORED_WALL_RE.test(obj.name);
          if (needDecompose) {
            out.push(...decomposeMeshToObstacles(obj, box));
          } else {
            out.push({
              name: obj.name,
              x0: box.min.x,
              x1: box.max.x,
              z0: box.min.z,
              z1: box.max.z,
              yMin: box.min.y,
              yMax: box.max.y,
            });
          }
        }
      }
    }
    for (const child of obj.children) walk(child);
  };

  walk(root);
  return out;
}
