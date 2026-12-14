/**
 * Exports `blender/town_layout.json` from `src/scene/town/town-greybox.ts` so Blender scripts
 * and `terrarium-spatial-audit` share the exact single-source-of-truth world coordinates.
 *
 * Run: npm run export:town-layout
 */
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { createFullTownGreybox } from '../src/scene/town/town-greybox';
import { SLOT_MODULES, TEMPLATE_SLOT_DEFAULT, TOWN_BASE_BOX, TOWN_MODULES, TOWN_RING_LANES, TOWN_SLOTS } from '../src/scene/town/town-spec';

const root = createFullTownGreybox();
root.updateMatrixWorld(true);

const nodes: Array<Record<string, unknown>> = [];
root.traverse((obj) => {
  if (!obj.name) return;
  const pos = new THREE.Vector3();
  obj.getWorldPosition(pos);
  const entry: Record<string, unknown> = {
    name: obj.name,
    type: obj.type,
    position: [+pos.x.toFixed(4), +pos.y.toFixed(4), +pos.z.toFixed(4)],
  };
  if (obj instanceof THREE.Mesh) {
    const box = new THREE.Box3().setFromObject(obj);
    const c = box.getCenter(new THREE.Vector3());
    const s = box.getSize(new THREE.Vector3());
    entry.center = [+c.x.toFixed(4), +c.y.toFixed(4), +c.z.toFixed(4)];
    entry.size = [+s.x.toFixed(4), +s.y.toFixed(4), +s.z.toFixed(4)];
  }
  if (Object.keys(obj.userData || {}).length) {
    entry.userData = obj.userData;
  }
  nodes.push(entry);
});

const outPath = path.resolve('blender/town_layout.json');
// modules / slots: module origins and the reserved slots, read by blender/build_town.py (source of truth: town-spec.ts)
const modules = Object.fromEntries(
  Object.entries(TOWN_MODULES).map(([k, m]) => [k, { position: m.position, footprint: m.footprint, maxHeight: m.maxHeight }]),
);
// slotModules: default building of each slot (footprint, height, module-local waypoints) for blender/town_<x>.py
fs.writeFileSync(
  outPath,
  JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      nodes,
      modules,
      slots: TOWN_SLOTS,
      lanes: TOWN_RING_LANES,
      templateSlots: TEMPLATE_SLOT_DEFAULT,
      slotModules: SLOT_MODULES,
      base: TOWN_BASE_BOX,
    },
    null,
    2,
  ) + '\n',
  'utf8',
);
console.log(`Exported ${nodes.length} town nodes to ${outPath}`);
