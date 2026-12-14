import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { orientBoardUv } from '@/scene/town/town-controller';

/** Vertical board facing +Z: bottom edge y=0, top edge y=1; `vBottom` / `vTop` are the v the mesh ships with. */
function board(vBottom: number, vTop: number, rotY = 0): THREE.Mesh {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, vBottom, 1, vBottom, 1, vTop, 0, vTop], 2));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  const mesh = new THREE.Mesh(geo);
  mesh.rotation.y = rotY;
  const parent = new THREE.Group();
  parent.position.set(4, 2, -3);
  parent.add(mesh);
  return mesh;
}

const vOf = (m: THREE.Mesh, i: number) => (m.geometry.getAttribute('uv') as THREE.BufferAttribute).getY(i);

describe('orientBoardUv (canvas boards must be upright)', () => {
  it('flips a board whose v shrinks with height (the library chalkboard was upside down)', () => {
    const upsideDown = board(1, 0);
    expect(orientBoardUv(upsideDown)).toBe(true);
    expect(vOf(upsideDown, 0)).toBe(0); // bottom
    expect(vOf(upsideDown, 2)).toBe(1); // top
  });

  it('leaves an upright board (v grows with height) alone, also when the board is turned', () => {
    const upright = board(0, 1);
    expect(orientBoardUv(upright)).toBe(false);
    expect(vOf(upright, 2)).toBe(1);
    const turned = board(0, 1, Math.PI / 2);
    expect(orientBoardUv(turned)).toBe(false);
  });

  it('does not touch the shared geometry of the source mesh when it has to flip', () => {
    const m = board(1, 0);
    const before = m.geometry;
    orientBoardUv(m);
    expect(m.geometry).not.toBe(before);
    expect((before.getAttribute('uv') as THREE.BufferAttribute).getY(0)).toBe(1);
  });
});
