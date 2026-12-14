import * as THREE from 'three';
import type { DecorationRecord, RoomId, ShopCatalogItem, ShopState } from '@/api/types';
import { layoutBoxesFromObject, setDynamicObstacles, type LayoutBox, type ObstacleRect } from '../collision';
import type { VfxManager } from '../vfx';
import { applyDecorTint, decorSpecFor, isPlaceableItem, resolveDecorModel, type DecorItemSpec, type DecorModel } from './catalog';
import { anchorForSlot, buildSlotAnchors, fitScale, mountedBounds, type SlotAnchor, type SlotAnchorMap } from './slots';

/** One decoration as it should appear in the scene. */
export interface PlannedDecor {
  id: string;
  itemKey: string;
  templateKey: string;
  displayName: string;
  customColor: string | null;
  isHonorPlaque: boolean;
  roomId: RoomId;
  ownerId: string;
  anchor: SlotAnchor;
  spec: DecorItemSpec;
  scale: number;
  active: boolean;
  charges: number | null;
  /** The decoration's raw `state` (posters / plaques render it) */
  state: Record<string, unknown>;
}

/** Cheap content signature of a decoration state (poster text, plaque winner ...). */
function stateSig(state: unknown): string {
  if (!state || typeof state !== 'object') return '';
  try {
    return JSON.stringify(state);
  } catch {
    return '';
  }
}

function slotId(a: SlotAnchor): string {
  return `${a.roomId}/${a.slotKey}`;
}

/**
 * Pure placement plan: only `placed === true`, never the four inventory-only items, each in its semantic
 * slot (unknown slot names / taken slots fall back to a compatible free slot of the same room).
 */
export function planDecorPlacements(
  decorations: DecorationRecord[] | null | undefined,
  anchors: SlotAnchorMap,
  catalog: ShopCatalogItem[] | null | undefined = [],
  shopSlots: ShopState['slots'] | null = null,
): PlannedDecor[] {
  if (!Array.isArray(decorations)) return [];
  const catalogType = new Map<string, string>();
  for (const c of catalog || []) if (c?.item_key && c.slot_type) catalogType.set(c.item_key, String(c.slot_type));

  const rows = decorations
    .filter((d) => d && d.placed === true)
    .map((d) => {
      // v2.6: whitelisted template_key -> template model (+ custom_color); everything else by item_key
      const r = resolveDecorModel(d);
      return { d, key: r.itemKey, templateKey: r.modelKey };
    })
    .filter(({ key, templateKey }) => (key || templateKey) && isPlaceableItem(key || templateKey) && isPlaceableItem(templateKey || key))
    // Exact slots claim first, then stable order by id
    .sort((a, b) => Number(!a.d.slot_key) - Number(!b.d.slot_key) || String(a.d.decor_id).localeCompare(String(b.d.decor_id)));

  const taken = new Set<string>();
  const out: PlannedDecor[] = [];
  for (const { d, key, templateKey } of rows) {
    // The slot's own type tells an unknown item what it is (a wall slot -> a generic wall ornament)
    const backendType = d.room_id && d.slot_key ? shopSlots?.[d.room_id]?.[d.slot_key]?.type : undefined;
    const knownSlotType = d.room_id && d.slot_key ? anchors.get(d.room_id as RoomId)?.get(d.slot_key)?.type : undefined;
    const modelKey = templateKey || key;
    const spec = decorSpecFor(modelKey, catalogType.get(key) ?? catalogType.get(modelKey) ?? (backendType as string | undefined) ?? knownSlotType);
    if (!spec) continue;
    // Unknown slot names: the backend's slot type (shop.slots) picks the fallback, else the item's own type
    let anchor: SlotAnchor | null = null;
    const roomAnchors = d.room_id ? anchors.get(d.room_id as RoomId) : undefined;
    if (spec.preferSlots && (!d.slot_key || !roomAnchors?.has(d.slot_key))) {
      for (const s of spec.preferSlots) {
        const a = roomAnchors?.get(s);
        if (a && !taken.has(slotId(a))) {
          anchor = a;
          break;
        }
      }
    }
    if (!anchor) anchor = anchorForSlot(anchors, d.room_id, d.slot_key, String(backendType || spec.slotType), taken);
    // A slot of the wrong kind (a desk toy sent to a wall slot): use a compatible slot in that room instead
    if (anchor && anchor.mount !== spec.mount) anchor = anchorForSlot(anchors, d.room_id, null, spec.slotType, taken);
    if (!anchor || anchor.mount !== spec.mount) continue;
    taken.add(slotId(anchor));
    const state = d.state && typeof d.state === 'object' ? d.state : {};
    const charges = typeof state.charges === 'number' && Number.isFinite(state.charges) ? state.charges : null;
    out.push({
      id: String(d.decor_id),
      itemKey: key || modelKey,
      templateKey: modelKey,
      displayName: String(d.display_name || d.name || spec.label || key || modelKey),
      customColor: d.custom_color ?? null,
      isHonorPlaque: Boolean(d.is_honor_plaque) || key === 'honor_plaque' || modelKey === 'honor_plaque',
      roomId: anchor.roomId,
      ownerId: String(d.owner_id ?? 'shared'),
      anchor,
      spec,
      scale: spec.uniform ? 1 : fitScale(anchor, spec.w, spec.d, spec.h),
      active: state.active !== false,
      charges,
      state: state as Record<string, unknown>,
    });
  }
  return out;
}

/** Floor decorations become obstacles so standing spots / soft repulsion keep clear of them. */
export function floorDecorObstacles(plan: PlannedDecor[]): ObstacleRect[] {
  return plan
    .filter((p) => p.anchor.mount === 'floor')
    .map((p) => {
      const b = mountedBounds(p.anchor, p.spec.w, p.spec.d, p.spec.h, p.scale);
      return { name: `${p.itemKey}#${p.id}`, x0: b.x0, x1: b.x1, z0: b.z0, z1: b.z1, yMin: b.y0, yMax: b.y1 };
    });
}

export interface DecorFrameContext {
  /** 0 = day, 1 = night: string lights / star lamp glow harder in the dark */
  night: number;
  /** Rooms where someone is listening to vinyl (turntable spins) */
  vinylRooms: ReadonlySet<string>;
  /** Active session types (switch screen lights up for couch gaming) */
  sessionTypes: ReadonlySet<string>;
}

interface Instance {
  plan: PlannedDecor;
  model: DecorModel;
  pop: number;
  removing: number;
  from: THREE.Vector3 | null;
  moveT: number;
  baseGlow: number[];
  phase: number;
  stateSig: string;
}

const easeOutBack = (t: number): number => {
  const c1 = 1.6;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

function disposeObject(root: THREE.Object3D): void {
  root.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.geometry.dispose();
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        if (m.userData?.shared) continue;
        // Canvas faces (posters / plaques) own their texture
        if (m.userData?.disposeMap) (m as THREE.MeshStandardMaterial).map?.dispose();
        m.dispose();
      }
    }
  });
}

/**
 * Mounts placed decorations on their slot anchors and keeps them in sync with snapshots and the
 * `decoration_placed` / `decoration_updated` increments: pop in, hop to a new slot when moved, shrink away
 * when removed / discarded, and show `state.active` / `charges` (lights on / off, diffuser mist).
 */
export class DecorController {
  readonly group = new THREE.Group();
  private anchors: SlotAnchorMap = new Map();
  private instances = new Map<string, Instance>();
  private lastSig = '';
  private synced = false;
  private obstacleSig = '';

  constructor() {
    this.group.name = 'DECOR_items';
  }

  /** Resolve slot anchors against the loaded model (furniture tops, wall faces, accent panels). */
  attach(root: THREE.Object3D): void {
    this.attachBoxes(layoutBoxesFromObject(root, /^(FURN_|WALL_|DECO_|ROOM_HIT_)/));
  }

  attachBoxes(boxes: LayoutBox[]): void {
    this.anchors = buildSlotAnchors(boxes);
  }

  getAnchors(): SlotAnchorMap {
    return this.anchors;
  }

  /** Currently shown decorations (for activity planning: admiring_decor walks up to one). */
  getPlaced(): PlannedDecor[] {
    return Array.from(this.instances.values())
      .filter((i) => i.removing <= 0)
      .map((i) => i.plan);
  }

  sync(decorations: DecorationRecord[] | undefined, shop: ShopState | null | undefined, vfx: VfxManager | null): void {
    if (!this.anchors.size) return;
    const sig = JSON.stringify(
      (decorations || []).map((d) => [
        d?.decor_id,
        d?.item_key,
        d?.template_key,
        d?.custom_color,
        d?.display_name,
        d?.is_honor_plaque,
        d?.placed,
        d?.room_id,
        d?.slot_key,
        d?.state?.active,
        d?.state?.charges,
        stateSig(d?.state),
      ]),
    );
    if (sig === this.lastSig) return;
    this.lastSig = sig;
    const plan = planDecorPlacements(decorations, this.anchors, shop?.catalog, shop?.slots ?? null);
    const animate = this.synced;
    this.synced = true;
    const keep = new Set<string>();

    for (const p of plan) {
      keep.add(p.id);
      const inst = this.instances.get(p.id);
      // A colour that went away (custom_color -> null) can't be un-tinted in place: rebuild the model
      if (inst && inst.plan.templateKey === p.templateKey && inst.removing <= 0 && !(inst.plan.customColor && !p.customColor)) {
        const moved = slotId(inst.plan.anchor) !== slotId(p.anchor);
        if (moved) {
          inst.from = inst.model.root.position.clone();
          inst.moveT = 0;
          if (vfx) vfx.spawnDust(new THREE.Vector3(p.anchor.x, p.anchor.y, p.anchor.z));
        }
        if (p.customColor && p.customColor !== inst.plan.customColor) {
          applyDecorTint(inst.model.root, p.customColor);
        }
        inst.plan = p;
        inst.model.root.userData.decorId = p.id;
        inst.model.root.userData.isHonorPlaque = p.isHonorPlaque;
        // Posters / plaques re-render when their note / winner changes
        const sSig = stateSig(p.state);
        if (sSig !== inst.stateSig) {
          inst.stateSig = sSig;
          inst.model.update?.(p.state);
        }
        this.applyTransform(inst, !moved);
        continue;
      }
      if (inst) this.removeNow(p.id);
      this.mount(p, animate, vfx);
    }
    for (const [id, inst] of this.instances) {
      if (!keep.has(id) && inst.removing <= 0) {
        inst.removing = 1e-6;
        if (vfx && animate) vfx.spawnDust(inst.model.root.position.clone());
      }
    }
    this.updateObstacles(plan);
  }

  private updateObstacles(plan: PlannedDecor[]): void {
    const rects = floorDecorObstacles(plan);
    const sig = JSON.stringify(rects.map((r) => [r.name, r.x0.toFixed(2), r.z0.toFixed(2)]));
    if (sig === this.obstacleSig) return;
    this.obstacleSig = sig;
    setDynamicObstacles('decor', rects);
  }

  private mount(p: PlannedDecor, animate: boolean, vfx: VfxManager | null): void {
    const model = p.spec.build(p.state);
    if (p.customColor) applyDecorTint(model.root, p.customColor);
    model.root.name = `DECORITEM_${p.itemKey}_${p.id}`;
    model.root.userData.decorId = p.id;
    model.root.userData.roomId = p.roomId;
    model.root.userData.slotKey = p.anchor.slotKey;
    model.root.userData.displayName = p.displayName;
    model.root.userData.isHonorPlaque = p.isHonorPlaque;
    model.root.traverse((o) => {
      o.userData.decorId = p.id;
    });
    const baseGlow = (model.glow || []).map((m) => (m.material as THREE.MeshStandardMaterial).emissiveIntensity);
    const inst: Instance = { plan: p, model, pop: animate ? 0 : 1, removing: 0, from: null, moveT: 1, baseGlow, phase: Math.random() * 6, stateSig: stateSig(p.state) };
    this.instances.set(p.id, inst);
    this.group.add(model.root);
    this.applyTransform(inst, true);
    if (animate && vfx) {
      const c = new THREE.Vector3(p.anchor.x, p.anchor.y, p.anchor.z);
      for (let i = 0; i < 5; i++) vfx.spawnDust(c);
    }
  }

  /** All mounted decoration roots (for raycasting clicks to open the landlord slot replace modal). */
  getHitRoots(): THREE.Object3D[] {
    return Array.from(this.instances.values())
      .filter((i) => i.removing <= 0)
      .map((i) => i.model.root);
  }

  private scaleVector(inst: Instance, k: number): THREE.Vector3 {
    const s = inst.plan.scale;
    // Garlands stretch along the wall only; everything else scales uniformly to fit its slot
    return inst.plan.anchor.mount === 'wall' && !inst.plan.spec.uniform ? new THREE.Vector3(s * k, k, k) : new THREE.Vector3(s * k, s * k, s * k);
  }

  private applyTransform(inst: Instance, snap: boolean): void {
    const a = inst.plan.anchor;
    const root = inst.model.root;
    root.rotation.set(0, a.rotY, 0);
    if (snap) root.position.set(a.x, a.y, a.z);
    root.scale.copy(this.scaleVector(inst, inst.pop >= 1 ? 1 : Math.max(0.001, easeOutBack(inst.pop))));
  }

  private removeNow(id: string): void {
    const inst = this.instances.get(id);
    if (!inst) return;
    inst.model.root.removeFromParent();
    disposeObject(inst.model.root);
    this.instances.delete(id);
  }

  update(dt: number, ctx: DecorFrameContext): void {
    for (const [id, inst] of this.instances) {
      const root = inst.model.root;
      const a = inst.plan.anchor;
      inst.phase += dt;

      if (inst.removing > 0) {
        inst.removing += dt / 0.3;
        const k = Math.max(0, 1 - inst.removing);
        root.scale.copy(this.scaleVector(inst, Math.max(0.001, k)));
        if (inst.removing >= 1) this.removeNow(id);
        continue;
      }
      if (inst.pop < 1) {
        inst.pop = Math.min(1, inst.pop + dt / 0.45);
        root.scale.copy(this.scaleVector(inst, Math.max(0.001, easeOutBack(inst.pop))));
      }
      if (inst.from && inst.moveT < 1) {
        inst.moveT = Math.min(1, inst.moveT + dt / 0.6);
        const t = inst.moveT;
        const e = t * t * (3 - 2 * t);
        root.position.set(
          THREE.MathUtils.lerp(inst.from.x, a.x, e),
          THREE.MathUtils.lerp(inst.from.y, a.y, e) + Math.sin(t * Math.PI) * 0.25,
          THREE.MathUtils.lerp(inst.from.z, a.z, e),
        );
        if (t >= 1) inst.from = null;
      }

      const p = inst.plan;
      const m = inst.model;
      // Lights: follow state.active; the string lights / star lamp glow harder at night
      const tpl = p.templateKey;
      const lightBoost = tpl === 'fairy_string_lights' || tpl === 'gacha_star_lamp' ? 0.55 + 0.65 * ctx.night : 1;
      let on = p.active;
      if (tpl === 'switch_console') on = p.active && ctx.sessionTypes.has('gaming_couch');
      // Sleep-aid items (diffuser / candle) go dark when state.active is false or the charges ran out
      if (tpl === 'aroma_diffuser' || tpl === 'scented_candle') on = p.active && (p.charges === null || p.charges > 0);
      m.glow?.forEach((g, i) => {
        const mat = g.material as THREE.MeshStandardMaterial;
        let target = on ? (inst.baseGlow[i] ?? 1) * lightBoost : 0.04;
        // Gentle twinkle on the garland
        if (on && tpl === 'fairy_string_lights') target *= 0.82 + 0.18 * Math.sin(inst.phase * 2.2 + i * 1.7);
        if (tpl === 'switch_console' && !on) target = 0.12;
        mat.emissiveIntensity += (target - mat.emissiveIntensity) * Math.min(1, dt * 6);
      });
      if (m.blink) m.blink.visible = Math.floor(inst.phase * 2) % 2 === 0;
      if (m.spin) {
        const spinning = p.active && ctx.vinylRooms.has(p.roomId);
        m.spin.rotation.y += dt * (spinning ? 3.5 : 0);
      }
      if (m.mist) {
        m.mist.forEach((puff) => {
          const mat = puff.material as THREE.MeshStandardMaterial;
          const t = (inst.phase * 0.45 + Number(puff.userData.phase || 0)) % 1;
          puff.position.set(Math.sin(t * 6 + puff.userData.phase * 9) * 0.015, 0.15 + t * 0.16, 0);
          puff.scale.setScalar(0.5 + t * 1.1);
          const target = on ? 0.5 * Math.sin(t * Math.PI) : 0;
          mat.opacity += (target - mat.opacity) * Math.min(1, dt * 5);
          puff.visible = mat.opacity > 0.01;
        });
      }
    }
  }

  dispose(): void {
    for (const id of Array.from(this.instances.keys())) this.removeNow(id);
    setDynamicObstacles('decor', []);
    this.group.removeFromParent();
  }
}
