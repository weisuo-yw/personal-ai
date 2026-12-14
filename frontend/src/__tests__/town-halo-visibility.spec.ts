import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { visibleInTree } from '@/scene/town/town-controller';

// Halo sprites follow their source lamp mesh. A default slot building is hidden by hiding its module root
// (template override), never the lamp itself, so the halo must look at every ancestor, not only the lamp.
describe('visibleInTree (lamp halos over hidden slot buildings)', () => {
  function lampInModule() {
    const root = new THREE.Group();
    root.name = 'venue_workshop';
    const batch = new THREE.Group();
    const lamp = new THREE.Mesh();
    lamp.name = 'LAMP_SHADE_workshop_door';
    root.add(batch);
    batch.add(lamp);
    return { root, batch, lamp };
  }

  it('is true when the lamp and all its ancestors are visible', () => {
    const { lamp } = lampInModule();
    expect(visibleInTree(lamp)).toBe(true);
  });

  it('is false when the module root is hidden (template took the slot), even though the lamp itself is visible', () => {
    const { root, lamp } = lampInModule();
    root.visible = false;
    expect(lamp.visible).toBe(true);
    expect(visibleInTree(lamp)).toBe(false);
  });

  it('is false when an intermediate group or the lamp itself is hidden', () => {
    const a = lampInModule();
    a.batch.visible = false;
    expect(visibleInTree(a.lamp)).toBe(false);
    const b = lampInModule();
    b.lamp.visible = false;
    expect(visibleInTree(b.lamp)).toBe(false);
  });

  it('turns true again once the slot building is shown', () => {
    const { root, lamp } = lampInModule();
    root.visible = false;
    root.visible = true;
    expect(visibleInTree(lamp)).toBe(true);
  });
});
