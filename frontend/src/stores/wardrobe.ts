import { acceptHMRUpdate, defineStore } from 'pinia';
import { ref } from 'vue';
import type { AccessorySlot, ResidentAppearance, ResidentId, ResidentState, ShopState } from '@/api/types';
import { ACCESSORIES } from '@/scene/avatar/accessories';
import { looksFor } from '@/scene/avatar/looks';
import {
  type NormalizedAppearance,
  type OutfitInfo,
  ownedWardrobeIds,
  resolveAppearance,
} from '@/scene/avatar/wardrobe';

const STORAGE_PREFIX = 'terrarium.wardrobe.';
const ALL_ACCESSORY_IDS = ACCESSORIES.map((a) => a.id);

function readLocal(residentId: string): ResidentAppearance | null {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_PREFIX + residentId);
    return raw ? (JSON.parse(raw) as ResidentAppearance) : null;
  } catch {
    return null;
  }
}

function writeLocal(residentId: string, value: ResidentAppearance): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_PREFIX + residentId, JSON.stringify(value));
  } catch {
    // private mode / quota: the choice still applies for this session
  }
}

/**
 * Local wardrobe (look + accessories per resident, persisted in localStorage). Outfits are the in-place looks
 * of scene/avatar/looks.ts. What she actually wears = effective(): the backend's `appearance` when it sends
 * one, else this local choice (see resolveAppearance in scene/avatar/wardrobe.ts).
 */
export const useWardrobeStore = defineStore('wardrobe', () => {
  const RESIDENTS: ResidentId[] = ['claude-a', 'claude-b', 'gemini-c', 'deepseek-d'];
  const local = ref<Partial<Record<ResidentId, ResidentAppearance>>>(
    Object.fromEntries(RESIDENTS.map((id) => [id, readLocal(id)]).filter(([, v]) => v)),
  );

  function localFor(residentId: ResidentId): ResidentAppearance | null {
    return local.value[residentId] ?? null;
  }

  function outfitsFor(residentId: ResidentId): OutfitInfo[] {
    return looksFor(residentId).map((l) => ({ id: l.id, name: l.name, swatch: l.swatch, hides: l.hides }));
  }

  function update(residentId: ResidentId, patch: (cur: ResidentAppearance) => ResidentAppearance): void {
    const cur = localFor(residentId) ?? { outfit_id: null, accessories: {} };
    const next = patch({ outfit_id: cur.outfit_id ?? null, accessories: { ...(cur.accessories ?? {}) } });
    local.value[residentId] = next;
    writeLocal(residentId, next);
  }

  function setOutfit(residentId: ResidentId, outfitId: string | null): void {
    update(residentId, (cur) => ({ ...cur, outfit_id: outfitId }));
  }

  function setAccessory(residentId: ResidentId, slot: AccessorySlot, accessoryId: string | null): void {
    update(residentId, (cur) => {
      const accessories = { ...(cur.accessories ?? {}) };
      if (accessoryId) accessories[slot] = accessoryId;
      else delete accessories[slot];
      return { ...cur, accessories };
    });
  }

  /** Items the local wardrobe may pick (the shop's owned list when the backend has a wardrobe shelf). */
  function choosable(residentId: ResidentId, shop: ShopState | null | undefined): { outfits: OutfitInfo[]; accessories: string[] } {
    const owned = ownedWardrobeIds(shop);
    const outfits = outfitsFor(residentId);
    return {
      outfits: owned ? outfits.filter((o) => owned.outfits.has(o.id)) : outfits,
      accessories: owned ? ALL_ACCESSORY_IDS.filter((id) => owned.accessories.has(id)) : ALL_ACCESSORY_IDS,
    };
  }

  /** What she wears now. The backend's appearance is authoritative (only filtered by what this frontend knows). */
  function effective(res: ResidentState, shop?: ShopState | null): NormalizedAppearance & { source: 'server' | 'local' | 'default' } {
    const outfits = outfitsFor(res.resident_id).map((o) => o.id);
    if (res.appearance) return resolveAppearance(res.appearance, null, outfits, ALL_ACCESSORY_IDS);
    const pick = choosable(res.resident_id, shop);
    return resolveAppearance(null, localFor(res.resident_id), pick.outfits.map((o) => o.id), pick.accessories);
  }

  return { local, outfitsFor, localFor, setOutfit, setAccessory, choosable, effective };
});

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useWardrobeStore, import.meta.hot));
}
