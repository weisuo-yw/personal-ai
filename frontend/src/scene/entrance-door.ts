import * as THREE from 'three';

/**
 * Front door that swings open while someone walks through it (outings leave and return here, the roof
 * terrace stair starts just outside). The leaf + its handle / panels are re-parented under a hinge pivot on
 * the south jamb so it opens outward, away from the stair foot; the handle is mirrored to the free edge.
 */
const DOOR_PARTS = /^FURN_entry_door(_handle|_panel_\d+|_number)?$/;
/** Hinge on the south jamb (door leaf spans z -1.14 .. -0.16 at x 5.57) */
const HINGE = new THREE.Vector3(5.57, 0, -0.16);
const DOOR_CENTRE = { x: 5.57, z: -0.65 };
const OPEN_ANGLE = -Math.PI * 0.48;
const TRIGGER_RADIUS = 1.0;

export class EntranceDoor {
  private pivot: THREE.Group | null = null;
  private angle = 0;

  attach(root: THREE.Object3D): void {
    const door = root.getObjectByName('FURN_entry_door');
    if (!door?.parent) return;
    const parent = door.parent;
    parent.updateMatrixWorld(true);
    const pivot = new THREE.Group();
    pivot.name = 'ENTRY_door_pivot';
    // Pivot lives in the parent's space at the hinge's world position
    pivot.position.copy(parent.worldToLocal(HINGE.clone()));
    parent.add(pivot);
    pivot.updateMatrixWorld(true);
    const parts: THREE.Object3D[] = [];
    root.traverse((o) => {
      if (DOOR_PARTS.test(o.name || '')) parts.push(o);
    });
    for (const part of parts) {
      pivot.attach(part);
      if (part.name === 'FURN_entry_door_handle') {
        // Handle belongs on the free (north) edge now that the hinge is on the south jamb
        const w = part.getWorldPosition(new THREE.Vector3());
        w.z = DOOR_CENTRE.z - (w.z - DOOR_CENTRE.z);
        part.position.copy(pivot.worldToLocal(w));
      }
    }
    this.pivot = pivot;
  }

  /** `walkers` = visible resident positions. */
  update(dt: number, walkers: THREE.Vector3[]): void {
    if (!this.pivot) return;
    const near = walkers.some((p) => Math.hypot(p.x - DOOR_CENTRE.x, p.z - DOOR_CENTRE.z) < TRIGGER_RADIUS && p.y < 1);
    const target = near ? OPEN_ANGLE : 0;
    this.angle += (target - this.angle) * Math.min(1, dt * (near ? 7 : 3));
    this.pivot.rotation.y = this.angle;
  }

  get openness(): number {
    return this.angle / OPEN_ANGLE;
  }
}
