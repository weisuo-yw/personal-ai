/**
 * Dumps every named node of the procedural greybox (the single source of truth for
 * anchor names / positions / furniture footprints) to blender/layout.json, so the
 * Blender build scripts never hand-copy coordinates.
 *
 * Usage:  npx vite-node scripts/export-layout.ts
 * Coordinates are three.js world space (meters, Y-up). Blender scripts convert
 * (x, y, z) -> (x, -z, y).
 */
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { createGreyboxApartment } from '@/scene/greybox-builder';

type Vec3 = [number, number, number];
const r = (n: number) => Math.round(n * 1000) / 1000;
const v3 = (v: THREE.Vector3): Vec3 => [r(v.x), r(v.y), r(v.z)];

interface NodeRecord {
  name: string;
  kind: 'mesh' | 'empty' | 'point_light' | 'group';
  parent: string | null;
  position: Vec3;
  rotation: Vec3;
  /** World-space AABB size (meshes only). */
  size?: Vec3;
  /** World-space AABB center (meshes only). */
  center?: Vec3;
  material?: {
    color: string;
    opacity: number;
    transparent: boolean;
    visible: boolean;
    roughness?: number;
    metalness?: number;
    emissive?: string;
    emissiveIntensity?: number;
    textured: boolean;
  };
  light?: { color: string; intensity: number; distance: number; decay: number };
  userData?: Record<string, unknown>;
}

const root = createGreyboxApartment();
root.updateMatrixWorld(true);

const nodes: NodeRecord[] = [];
root.traverse((obj) => {
  if (!obj.name || obj === root) return;
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  obj.getWorldPosition(pos);
  obj.getWorldQuaternion(quat);
  const euler = new THREE.Euler().setFromQuaternion(quat);

  const rec: NodeRecord = {
    name: obj.name,
    kind: 'empty',
    parent: obj.parent && obj.parent !== root ? obj.parent.name || null : null,
    position: v3(pos),
    rotation: [r(euler.x), r(euler.y), r(euler.z)],
  };

  if (obj instanceof THREE.Mesh) {
    rec.kind = 'mesh';
    const box = new THREE.Box3().setFromObject(obj);
    rec.size = v3(box.getSize(new THREE.Vector3()));
    rec.center = v3(box.getCenter(new THREE.Vector3()));
    const m = (Array.isArray(obj.material) ? obj.material[0] : obj.material) as THREE.Material & {
      color?: THREE.Color;
      roughness?: number;
      metalness?: number;
      emissive?: THREE.Color;
      emissiveIntensity?: number;
      map?: THREE.Texture | null;
    };
    rec.material = {
      color: m.color ? `#${m.color.getHexString()}` : '#ffffff',
      opacity: m.opacity,
      transparent: m.transparent,
      visible: m.visible,
      roughness: m.roughness,
      metalness: m.metalness,
      emissive: m.emissive ? `#${m.emissive.getHexString()}` : undefined,
      emissiveIntensity: m.emissiveIntensity,
      textured: !!m.map,
    };
  } else if (obj instanceof THREE.PointLight) {
    rec.kind = 'point_light';
    rec.light = {
      color: `#${obj.color.getHexString()}`,
      intensity: obj.intensity,
      distance: obj.distance,
      decay: obj.decay,
    };
  } else if (obj.children.length > 0 && obj.type === 'Group') {
    rec.kind = 'group';
  }

  if (obj.userData && Object.keys(obj.userData).length > 0) rec.userData = { ...obj.userData };
  if (!obj.visible) rec.userData = { ...(rec.userData ?? {}), initiallyHidden: true };
  nodes.push(rec);
});

const out = {
  generatedFrom: 'src/scene/greybox-builder.ts',
  units: 'meters, three.js Y-up',
  nodeCount: nodes.length,
  nodes,
};

const outPath = path.resolve('blender/layout.json');
fs.writeFileSync(outPath, JSON.stringify(out, null, 2) + '\n', 'utf8');
console.log(`Wrote ${nodes.length} nodes -> ${outPath}`);
