import * as THREE from 'three';
// Read as text through Vite (no node:fs typings in this project): the glTF JSON chunk is plain UTF-8
import glbText from '../../../public/assets/models/apartment.glb?raw';
import type { LayoutBox } from '@/scene/collision';

/** The first top-level JSON object in the file (the GLB JSON chunk), found with a string-aware brace scan. */
function extractJsonChunk(text: string): string {
  const start = text.indexOf('{');
  let depth = 0;
  let inStr = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (ch === '\\') i++;
      else if (ch === '"') inStr = false;
    } else if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return text.slice(start, i + 1);
  }
  throw new Error('no glTF JSON chunk');
}

/**
 * World AABBs of every named node of public/assets/models/apartment.glb, read straight from the glTF JSON
 * (node transforms + POSITION accessor min/max, so no Draco decoding is needed). Same records as
 * collision.layoutBoxesFromObject() produces at runtime from the loaded model's Box3.
 */
export function glbLayoutBoxes(): LayoutBox[] {
  const gltf = JSON.parse(extractJsonChunk(glbText)) as {
    scene?: number;
    scenes: Array<{ nodes: number[] }>;
    nodes: Array<{ name?: string; mesh?: number; children?: number[]; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }>;
    meshes: Array<{ primitives: Array<{ attributes: { POSITION: number } }> }>;
    accessors: Array<{ min: number[]; max: number[] }>;
  };
  const out: LayoutBox[] = [];
  const visit = (idx: number, parent: THREE.Matrix4): THREE.Box3 => {
    const n = gltf.nodes[idx];
    const local = new THREE.Matrix4();
    if (n.matrix) local.fromArray(n.matrix);
    else
      local.compose(
        new THREE.Vector3(...((n.translation || [0, 0, 0]) as [number, number, number])),
        new THREE.Quaternion(...((n.rotation || [0, 0, 0, 1]) as [number, number, number, number])),
        new THREE.Vector3(...((n.scale || [1, 1, 1]) as [number, number, number])),
      );
    const world = parent.clone().multiply(local);
    const box = new THREE.Box3();
    if (n.mesh !== undefined) {
      for (const p of gltf.meshes[n.mesh].primitives) {
        const a = gltf.accessors[p.attributes.POSITION];
        box.union(new THREE.Box3(new THREE.Vector3(...(a.min as [number, number, number])), new THREE.Vector3(...(a.max as [number, number, number]))).applyMatrix4(world));
      }
    }
    for (const c of n.children || []) box.union(visit(c, world));
    if (n.name && !box.isEmpty()) {
      const c = box.getCenter(new THREE.Vector3());
      const s = box.getSize(new THREE.Vector3());
      out.push({ name: n.name, center: [c.x, c.y, c.z], size: [s.x, s.y, s.z] });
    }
    return box;
  };
  for (const r of gltf.scenes[gltf.scene ?? 0].nodes) visit(r, new THREE.Matrix4());
  return out;
}
