import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { UpgradeItemV2 } from '@/api/v2-types';
import { assetUrl } from '@/utils/asset-url';
import type { VfxManager } from './vfx';

/**
 * Tier 1-4 house upgrades. Each unlocked upgrade mounts at `UPGRADE_<id>` (GLB anchor) or a built-in
 * fallback anchor, hides the furniture it replaces and pops in with a 0.5s elastic scale + dust.
 * An anchor may carry a Blender custom property `glb` ("upgrades/espresso.glb") to lazy-load a low-poly
 * model; otherwise a procedural low-poly stand-in is built (zero extra requests).
 */

type Vec3 = [number, number, number];

interface UpgradeSpec {
  anchor: Vec3;
  rotY?: number;
  hide: string[];
  build: () => THREE.Object3D;
}

function mat(color: number, opts: Partial<THREE.MeshStandardMaterialParameters> = {}): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.72, metalness: 0.05, ...opts });
}

function box(w: number, h: number, d: number, color: number, x: number, y: number, z: number, opts?: Partial<THREE.MeshStandardMaterialParameters>): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(color, opts));
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function cyl(rt: number, rb: number, h: number, color: number, x: number, y: number, z: number, seg = 14, opts?: Partial<THREE.MeshStandardMaterialParameters>): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat(color, opts));
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function group(...children: THREE.Object3D[]): THREE.Group {
  const g = new THREE.Group();
  for (const c of children) g.add(c);
  return g;
}

const BEDROOM_X = [-4.125, -1.375, 1.375, 4.125];
const BEDROOM_RUGS = [0xf4c7a1, 0xcfc5f0, 0xbfdcf5, 0xbfe7d8];

const UPGRADE_SPECS: Record<string, UpgradeSpec> = {
  ergonomic_chair: {
    anchor: [4.97, 0, 0.92],
    hide: ['FURN_chair_host'],
    build: () =>
      group(
        cyl(0.26, 0.26, 0.04, 0x2b3240, 0, 0.05, 0, 5),
        cyl(0.03, 0.03, 0.34, 0x9aa4b2, 0, 0.24, 0, 8, { metalness: 0.6 }),
        box(0.5, 0.08, 0.48, 0x3b4a5e, 0, 0.44, 0),
        box(0.46, 0.62, 0.07, 0x3b4a5e, 0, 0.8, 0.22),
        box(0.3, 0.12, 0.08, 0x52637a, 0, 1.18, 0.24),
        box(0.06, 0.2, 0.32, 0x2b3240, -0.27, 0.58, 0.02),
        box(0.06, 0.2, 0.32, 0x2b3240, 0.27, 0.58, 0.02),
      ),
  },
  espresso_machine: {
    anchor: [4.1, 0.89, 2.28],
    hide: ['FURN_coffee_machine'],
    build: () =>
      group(
        box(0.42, 0.34, 0.34, 0xc0c6cf, 0, 0.17, 0, { metalness: 0.75, roughness: 0.3 }),
        box(0.42, 0.06, 0.34, 0x8d6e53, 0, 0.37, 0),
        cyl(0.035, 0.035, 0.08, 0x2a2a2a, -0.08, 0.12, 0.2, 10),
        cyl(0.035, 0.035, 0.08, 0x2a2a2a, 0.08, 0.12, 0.2, 10),
        cyl(0.045, 0.04, 0.06, 0xf8f5ef, 0, 0.03, 0.22, 12),
        box(0.08, 0.06, 0.02, 0x22d3ee, 0.12, 0.27, 0.175, { emissive: 0x22d3ee, emissiveIntensity: 0.6 }),
      ),
  },
  double_door_fridge: {
    anchor: [2.66, 0, 2.46],
    hide: ['FURN_fridge', 'FURN_fridge_handle_1', 'FURN_fridge_handle_2'],
    build: () => {
      const body = box(0.92, 1.9, 0.8, 0xe8eef3, 0, 0.95, 0, { roughness: 0.35, metalness: 0.15 });
      body.name = 'UPGRADE_body_double_door_fridge';
      return group(
        body,
        box(0.012, 1.8, 0.01, 0x9aa7b4, 0, 0.95, 0.402),
        box(0.03, 0.5, 0.03, 0x64748b, -0.05, 1.15, 0.42, { metalness: 0.6 }),
        box(0.03, 0.5, 0.03, 0x64748b, 0.05, 1.15, 0.42, { metalness: 0.6 }),
        box(0.16, 0.1, 0.012, 0x0f172a, 0.24, 1.45, 0.405, { emissive: 0x38bdf8, emissiveIntensity: 0.45 }),
      );
    },
  },
  bedroom_decor: {
    anchor: [0, 0, 0],
    hide: [],
    build: () =>
      group(
        ...BEDROOM_X.map((x, i) =>
          box(1.1, 0.012, 0.8, BEDROOM_RUGS[i], x + 0.15, 0.022, -2.35, { roughness: 0.95 }),
        ),
        ...BEDROOM_X.map((x, i) => cyl(0.09, 0.11, 0.18, BEDROOM_RUGS[(i + 1) % 4], x - 0.85, 0.09, -1.75, 10)),
      ),
  },
  robot_vacuum: {
    // Charging dock; the robot itself is an entity (entities.ts)
    anchor: [-2.95, 0, 0.62],
    hide: [],
    build: () =>
      group(
        box(0.3, 0.12, 0.08, 0x334155, 0, 0.06, 0),
        box(0.05, 0.02, 0.01, 0x34d399, 0, 0.1, 0.045, { emissive: 0x34d399, emissiveIntensity: 0.9 }),
      ),
  },
  projector_beanbag: {
    anchor: [1.75, 0, 1.95],
    hide: [],
    build: () => {
      const bag = new THREE.Mesh(new THREE.SphereGeometry(0.36, 14, 10), mat(0xe9a86a, { roughness: 0.95 }));
      bag.scale.set(1, 0.62, 1);
      bag.position.set(0, 0.22, 0);
      bag.castShadow = true;
      bag.receiveShadow = true;
      return group(bag, box(0.22, 0.1, 0.16, 0xf8fafc, -0.55, 0.05, -0.2), cyl(0.03, 0.03, 0.02, 0x0ea5e9, -0.55, 0.06, -0.11, 10, { emissive: 0x7dd3fc, emissiveIntensity: 0.8 }));
    },
  },
  balcony_greenhouse: {
    anchor: [-4.45, 0, 3.9],
    hide: [],
    build: () => {
      const glass = mat(0xbfe3ec, { transparent: true, opacity: 0.28, roughness: 0.1, metalness: 0.1, depthWrite: false });
      const frame = 0x5f7a5a;
      const g = group(
        box(0.04, 1.2, 0.04, frame, -0.82, 0.6, -0.34),
        box(0.04, 1.2, 0.04, frame, 0.82, 0.6, -0.34),
        box(0.04, 1.2, 0.04, frame, -0.82, 0.6, 0.34),
        box(0.04, 1.2, 0.04, frame, 0.82, 0.6, 0.34),
        box(1.68, 0.04, 0.72, frame, 0, 1.2, 0),
      );
      for (const [w, d, x, z] of [
        [1.64, 0.01, 0, 0.34],
        [0.01, 0.68, -0.82, 0],
        [0.01, 0.68, 0.82, 0],
      ] as Array<[number, number, number, number]>) {
        const pane = new THREE.Mesh(new THREE.BoxGeometry(w, 1.16, d), glass);
        pane.position.set(x, 0.6, z);
        g.add(pane);
      }
      return g;
    },
  },
  hallway_outing_node: {
    anchor: [5.2, 0, -1.08],
    hide: [],
    build: () =>
      group(
        cyl(0.09, 0.08, 0.42, 0x475569, -0.25, 0.21, 0, 10),
        cyl(0.012, 0.012, 0.7, 0x1e40af, -0.25, 0.5, 0, 6),
        box(0.28, 0.36, 0.16, 0x0f766e, 0.12, 0.18, 0.02),
        box(0.2, 0.08, 0.04, 0x115e59, 0.12, 0.24, 0.11),
      ),
  },
  second_floor_loft: {
    anchor: [-5.25, 0, -0.75],
    hide: [],
    build: () => {
      const g = group(box(0.04, 2.3, 0.04, 0x8d6e53, -0.0, 1.15, -0.22), box(0.04, 2.3, 0.04, 0x8d6e53, 0, 1.15, 0.22));
      for (let i = 0; i < 7; i++) g.add(box(0.04, 0.03, 0.44, 0xa98463, 0, 0.25 + i * 0.3, 0));
      g.rotation.z = -0.12;
      return g;
    },
  },
};

const easeOutElastic = (t: number): number => {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const c4 = (2 * Math.PI) / 3;
  return Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * c4) + 1;
};

interface Mounted {
  id: string;
  object: THREE.Object3D;
  hidden: THREE.Object3D[];
  popT: number;
}

export class UpgradeController {
  readonly group = new THREE.Group();
  private root: THREE.Object3D | null = null;
  private mounted = new Map<string, Mounted>();
  private pending = new Set<string>();
  private initialized = false;
  private shoppingBag: THREE.Object3D | null = null;
  private blindbox: THREE.Object3D | null = null;
  private onLayoutChange?: () => void;

  constructor(onLayoutChange?: () => void) {
    this.group.name = 'V2_upgrades';
    this.onLayoutChange = onLayoutChange;
  }

  attach(root: THREE.Object3D): void {
    this.root = root;
    // Entry props: prefer GLB nodes, otherwise procedural
    this.shoppingBag = root.getObjectByName('PROP_shopping_bag') || this.buildShoppingBag();
    this.blindbox = root.getObjectByName('PROP_blindbox') || this.buildBlindbox();
    this.shoppingBag.visible = false;
    this.blindbox.visible = false;
  }

  private buildShoppingBag(): THREE.Object3D {
    const bag = group(
      box(0.3, 0.32, 0.18, 0xf2e3c6, 0, 0.16, 0, { roughness: 0.95 }),
      box(0.02, 0.12, 0.02, 0xc9a882, -0.08, 0.37, 0),
      box(0.02, 0.12, 0.02, 0xc9a882, 0.08, 0.37, 0),
      box(0.18, 0.02, 0.02, 0xc9a882, 0, 0.43, 0),
      cyl(0.04, 0.04, 0.16, 0x6ba368, 0.06, 0.36, 0.02, 8),
    );
    bag.name = 'PROP_shopping_bag_auto';
    bag.position.set(4.95, 0, -1.0);
    bag.rotation.y = 0.3;
    this.group.add(bag);
    return bag;
  }

  private buildBlindbox(): THREE.Object3D {
    const crate = group(
      box(0.42, 0.34, 0.42, 0xd6a35c, 0, 0.17, 0, { roughness: 0.9 }),
      box(0.44, 0.04, 0.06, 0x8d6e53, 0, 0.36, 0),
      box(0.06, 0.04, 0.44, 0x8d6e53, 0, 0.36, 0),
      box(0.16, 0.16, 0.01, 0xf8fafc, 0, 0.18, 0.215),
      box(0.04, 0.1, 0.012, 0xe8834a, 0, 0.18, 0.222),
    );
    crate.name = 'PROP_blindbox_auto';
    crate.position.set(4.55, 0, -0.95);
    crate.rotation.y = -0.25;
    this.group.add(crate);
    return crate;
  }

  setEntryProps(showBag: boolean, showBlindbox: boolean, vfx: VfxManager): void {
    if (this.shoppingBag) this.shoppingBag.visible = showBag;
    if (this.blindbox) {
      if (showBlindbox && !this.blindbox.visible) {
        const p = new THREE.Vector3();
        this.blindbox.getWorldPosition(p);
        for (let i = 0; i < 6; i++) vfx.spawnDust(p);
      }
      this.blindbox.visible = showBlindbox;
    }
  }

  sync(upgrades: UpgradeItemV2[], vfx: VfxManager): void {
    if (!this.root) return;
    const unlocked = new Set(upgrades.filter((u) => u.status === 'unlocked').map((u) => u.upgrade_id));
    for (const id of unlocked) {
      if (this.mounted.has(id) || this.pending.has(id)) continue;
      if (!UPGRADE_SPECS[id] && !this.root.getObjectByName(`UPGRADE_${id}`)) continue;
      void this.mount(id, this.initialized, vfx);
    }
    for (const [id, m] of this.mounted) {
      if (!unlocked.has(id)) {
        m.object.removeFromParent();
        for (const h of m.hidden) h.visible = true;
        this.mounted.delete(id);
        this.onLayoutChange?.();
      }
    }
    // Upgrades present in the first real snapshot appear without the pop animation
    if (upgrades.length) this.initialized = true;
  }

  private async mount(id: string, animate: boolean, vfx: VfxManager): Promise<void> {
    if (!this.root) return;
    this.pending.add(id);
    const spec = UPGRADE_SPECS[id];
    const anchor = this.root.getObjectByName(`UPGRADE_${id}`);
    let object: THREE.Object3D | null = null;

    const glbPath = anchor?.userData?.glb as string | undefined;
    if (glbPath) object = await this.loadGlb(glbPath);
    if (!object && spec) object = spec.build();
    this.pending.delete(id);
    if (!object) return;

    object.name = object.name || `UPGRADE_model_${id}`;
    if (anchor) {
      anchor.updateWorldMatrix(true, false);
      anchor.getWorldPosition(object.position);
      object.quaternion.copy(anchor.getWorldQuaternion(new THREE.Quaternion()));
    } else if (spec) {
      object.position.set(...spec.anchor);
      object.rotation.y = spec.rotY ?? 0;
    }
    const hidden: THREE.Object3D[] = [];
    for (const name of spec?.hide || []) {
      const old = this.root.getObjectByName(name);
      if (old) {
        old.visible = false;
        hidden.push(old);
      }
    }
    this.group.add(object);
    const entry: Mounted = { id, object, hidden, popT: animate ? 0 : 1 };
    object.scale.setScalar(animate ? 0.001 : 1);
    this.mounted.set(id, entry);
    if (animate) {
      const p = object.position;
      for (let i = 0; i < 12; i++) {
        vfx.spawnDust(new THREE.Vector3(p.x + Math.cos(i) * 0.35, p.y, p.z + Math.sin(i) * 0.35));
      }
    }
    this.onLayoutChange?.();
  }

  private async loadGlb(path: string): Promise<THREE.Object3D | null> {
    try {
      const loader = new GLTFLoader();
      const draco = new DRACOLoader();
      draco.setDecoderPath(assetUrl('/draco/'));
      loader.setDRACOLoader(draco);
      const gltf = await loader.loadAsync(assetUrl(`/assets/models/${path.replace(/^\/+/, '')}`));
      draco.dispose();
      gltf.scene.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });
      return gltf.scene;
    } catch {
      return null;
    }
  }

  update(dt: number): void {
    for (const m of this.mounted.values()) {
      if (m.popT >= 1) continue;
      m.popT = Math.min(1, m.popT + dt / 0.5);
      m.object.scale.setScalar(Math.max(0.001, easeOutElastic(m.popT)));
    }
  }

  isMounted(id: string): boolean {
    return this.mounted.has(id);
  }

  dispose(): void {
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.dispose());
      }
    });
    this.group.removeFromParent();
  }
}
