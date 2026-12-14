import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { DeviceId, RoomId, SharedDevice, WorldSpace } from '@/api/types';
import { assetUrl } from '@/utils/asset-url';
import { createGreyboxApartment } from './greybox-builder';
import { buildEntranceWaypoints, buildRooftopTerrace } from './rooftop';

/** Anchors whose material is mutated per-instance at runtime (opacity fades, canvas maps, emissive glow). */
const UNIQUE_MATERIAL_PREFIXES = ['ROOF_', 'SCREEN_', 'BOARD_', 'NOTE_', 'LAMP_SHADE_'];
const NO_SHADOW_PREFIXES = ['ROOF_', 'ROOM_HIT_', 'WALL_balcony_glass'];

/**
 * Brings a Blender-exported apartment.glb in line with what the procedural greybox
 * produces, so SceneAnchorRegistry / EnvironmentController behave identically.
 */
/**
 * glTF stores UVs with a top-left origin, while the whiteboard / monitor CanvasTextures use three's
 * default flipY=true (bottom-left origin) so they also work on the greybox's PlaneGeometry.
 * Flip V back on the GLB surfaces instead, otherwise the canvas renders upside down.
 */
function flipGltfUvForCanvasTexture(mesh: THREE.Mesh): void {
  const geometry = mesh.geometry.clone();
  const uv = geometry.getAttribute('uv') as THREE.BufferAttribute | undefined;
  if (!uv) return;
  for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
  uv.needsUpdate = true;
  mesh.geometry = geometry;
}

function normalizeGlbScene(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const name = obj.name || '';

    if (obj instanceof THREE.Mesh) {
      if (name.startsWith('ROOM_HIT_')) {
        obj.material = new THREE.MeshBasicMaterial({ visible: false });
        obj.userData.roomId ??= name.slice('ROOM_HIT_'.length);
        obj.castShadow = false;
        obj.receiveShadow = false;
        return;
      }

      if (UNIQUE_MATERIAL_PREFIXES.some((p) => name.startsWith(p))) {
        obj.material = (obj.material as THREE.Material).clone();
      }
      // NOTE_* (fridge sticky note) also receives a CanvasTexture -> same V flip
      if (name.startsWith('SCREEN_') || name.startsWith('BOARD_') || name.startsWith('NOTE_')) {
        flipGltfUvForCanvasTexture(obj);
      }
      if (name.startsWith('ROOF_')) {
        const mat = obj.material as THREE.MeshStandardMaterial;
        mat.transparent = true;
        mat.depthWrite = false;
      }

      const noShadow = NO_SHADOW_PREFIXES.some((p) => name.startsWith(p));
      obj.castShadow = !noShadow;
      obj.receiveShadow = !name.startsWith('ROOF_');
    } else if (obj instanceof THREE.PointLight) {
      // glTF has no distance/decay; Blender keeps the greybox values as custom props.
      obj.distance = Number(obj.userData.three_distance ?? 5.2);
      obj.decay = Number(obj.userData.three_decay ?? 1.6);
      obj.intensity = 0; // driven by EnvironmentController
      obj.castShadow = false;
    }
  });
}

export class SceneAnchorRegistry {
  readonly root = new THREE.Group();
  readonly waypoints = new Map<string, THREE.Object3D>();
  readonly props = new Map<DeviceId, THREE.Object3D>();
  readonly screens = new Map<string, THREE.Mesh>();
  readonly clutter = new Map<RoomId, THREE.Object3D[]>();
  readonly roofs = new Map<RoomId, THREE.Mesh>();
  readonly lamps: THREE.PointLight[] = [];
  readonly lampShades: THREE.Mesh[] = [];
  readonly decorSlots = new Map<string, THREE.Object3D>();
  readonly roomHitboxes: THREE.Mesh[] = [];
  boardLiving: THREE.Mesh | null = null;
  plantStages: THREE.Object3D[] = [];
  loadedFromGlb = false;

  async load(): Promise<void> {
    let modelGroup: THREE.Object3D | null = null;
    try {
      const glbUrl = assetUrl('/assets/models/apartment.glb');
      // Wallpaper Engine serves the bundle from file:// where HEAD is unsupported: load directly there.
      const isFileProtocol = typeof location !== 'undefined' && location.protocol === 'file:';
      let canLoad = isFileProtocol;
      if (!isFileProtocol) {
        const resp = await fetch(glbUrl, { method: 'HEAD' });
        const contentType = resp.headers.get('content-type') || '';
        canLoad = resp.ok && !contentType.includes('text/html');
      }
      if (canLoad) {
        const loader = new GLTFLoader();
        const draco = new DRACOLoader();
        draco.setDecoderPath(assetUrl('/draco/'));
        loader.setDRACOLoader(draco);
        const gltf = await loader.loadAsync(glbUrl);
        draco.dispose();
        modelGroup = gltf.scene;
        normalizeGlbScene(modelGroup);
        this.loadedFromGlb = true;
      }
    } catch {
      // Fallback to deterministic greybox
    }

    if (!modelGroup) {
      modelGroup = createGreyboxApartment();
      this.loadedFromGlb = false;
    }

    // Entrance + roof terrace anchors the current GLB does not ship yet (procedural stand-ins, rooftop.ts)
    if (!modelGroup.getObjectByName('WP_entry_mat')) modelGroup.add(buildEntranceWaypoints());
    if (!modelGroup.getObjectByName('ROOM_HIT_rooftop_terrace')) modelGroup.add(buildRooftopTerrace());

    this.root.clear();
    this.root.add(modelGroup);
    this.indexAnchors(modelGroup);
  }

  private indexAnchors(node: THREE.Object3D): void {
    this.waypoints.clear();
    this.props.clear();
    this.screens.clear();
    this.clutter.clear();
    this.roofs.clear();
    this.lamps.length = 0;
    this.lampShades.length = 0;
    this.decorSlots.clear();
    this.roomHitboxes.length = 0;
    this.boardLiving = null;
    this.plantStages = [];

    node.traverse((obj) => {
      const name = obj.name || '';
      if (name.startsWith('WP_')) {
        this.waypoints.set(name, obj);
      } else if (name.startsWith('PROP_')) {
        const devId = name.slice('PROP_'.length) as DeviceId;
        this.props.set(devId, obj);
      } else if (name.startsWith('SCREEN_') && obj instanceof THREE.Mesh) {
        this.screens.set(name, obj);
      } else if (name === 'BOARD_living' && obj instanceof THREE.Mesh) {
        this.boardLiving = obj;
      } else if (name.startsWith('CLUTTER_')) {
        const match = /^CLUTTER_(.+)_(\d+)$/.exec(name);
        if (match) {
          const roomId = match[1] as RoomId;
          const arr = this.clutter.get(roomId) || [];
          arr.push(obj);
          this.clutter.set(roomId, arr);
        }
      } else if (name.startsWith('ROOF_') && obj instanceof THREE.Mesh) {
        const roomId = name.slice('ROOF_'.length) as RoomId;
        this.roofs.set(roomId, obj);
      } else if (name.startsWith('LIGHT_lamp_') && obj instanceof THREE.PointLight) {
        this.lamps.push(obj);
      } else if (name.startsWith('LAMP_SHADE_') && obj instanceof THREE.Mesh) {
        this.lampShades.push(obj);
      } else if (name.startsWith('DECOR_slot_')) {
        this.decorSlots.set(name, obj);
      } else if (name.startsWith('ROOM_HIT_') && obj instanceof THREE.Mesh) {
        this.roomHitboxes.push(obj);
      } else if (name.startsWith('PLANT_stage_')) {
        this.plantStages.push(obj);
      }
    });
  }

  getWorldPos(nodeName: string): THREE.Vector3 {
    const obj = this.waypoints.get(nodeName) || this.root.getObjectByName(nodeName);
    const v = new THREE.Vector3();
    if (obj) {
      obj.getWorldPosition(v);
    }
    return v;
  }

  syncWorldObjects(
    spaces: WorldSpace[],
    devices: SharedDevice[],
    plantCareLevel: number,
    focusedRoomId: RoomId | null,
  ): void {
    // 1. Clutter visibility by cleanliness
    for (const space of spaces) {
      const items = this.clutter.get(space.room_id);
      if (!items) continue;
      const thresholds = [70, 50, 35];
      items.forEach((obj, idx) => {
        obj.visible = space.cleanliness < (thresholds[idx] ?? 35);
      });
    }

    // 2. Shared device prop visibility (hidden on table when held by a resident)
    for (const dev of devices) {
      const prop = this.props.get(dev.device_id);
      if (prop) {
        // v2.4: the portable phone follows its holder (HELD / GRACE_LOCK / THROTTLED); only IDLE stays on the table
        prop.visible = !(dev.holder_id && dev.phase !== 'idle');
      }
    }

    // 3. Bedroom roof opacity
    for (const [roomId, mesh] of this.roofs.entries()) {
      const mat = mesh.material as THREE.MeshStandardMaterial;
      const targetOpacity = focusedRoomId === roomId ? 0.0 : 0.22;
      mat.opacity += (targetOpacity - mat.opacity) * 0.14;
      mesh.visible = mat.opacity > 0.015;
    }

    // 4. Plant care level
    this.plantStages.forEach((p, idx) => {
      p.visible = idx + 1 <= Math.max(1, plantCareLevel);
    });
  }
}
