import type { AccessorySlot, ActionClipName, ResidentAppearance, ShopState } from '@/api/types';

/**
 * Wardrobe rules (pure, unit-tested in wardrobe.spec.ts):
 *  - appearance precedence: backend (snapshot / WS appearance_updated) > local wardrobe choice > default;
 *  - unknown outfit (= look, see looks.ts) / accessory ids are dropped (default clothes, empty slot) instead of
 *    breaking the avatar;
 *  - a clip a resident does not ship maps to the closest core clip (e.g. gemini-c has no rain clip).
 * Outfits are in-place looks recoloured on the original sprites (recolor.ts); the old outfit packs (whole new
 * sprite sheets, scripts/import-outfit-packs.mjs) are no longer used by the runtime.
 */

export const ACCESSORY_SLOTS: AccessorySlot[] = ['head_top', 'hair_side', 'back_halo'];

/** Clips loaded first (everything else streams in afterwards) */
export const CORE_ACTIONS: ActionClipName[] = ['idle', 'walk', 'speak', 'sleep', 'work'];

/** Closest core clip for each non-core clip (used when a resident does not ship that clip) */
export const CLIP_FALLBACK: Partial<Record<ActionClipName, ActionClipName>> = {
  focused: 'work',
  phone: 'work',
  clean: 'work',
  coffee: 'idle',
  eat: 'idle',
  sleepy: 'sleep',
  happy: 'speak',
  smug: 'speak',
  rich: 'speak',
  clicked: 'speak',
  annoyed: 'idle',
  panic: 'idle',
  shamed: 'idle',
  rage: 'idle',
  sigh: 'idle',
  stretch: 'idle',
  rain: 'idle',
};

/** Wardrobe entry for one look (looks.ts) */
export interface OutfitInfo {
  id: string;
  name: string;
  /** chip colour */
  swatch?: string;
  /** accessory slots this look already covers */
  hides?: AccessorySlot[];
}

export interface NormalizedAppearance {
  outfit_id: string | null;
  accessories: Partial<Record<AccessorySlot, string>>;
}

export const DEFAULT_APPEARANCE: NormalizedAppearance = Object.freeze({ outfit_id: null, accessories: {} }) as NormalizedAppearance;

/** Backend payload -> ResidentAppearance (snake / camel case, JSON strings, arrays of {slot,id}). null = none. */
export function normalizeAppearance(raw: unknown): ResidentAppearance | null {
  let o = raw;
  if (typeof o === 'string') {
    try {
      o = JSON.parse(o);
    } catch {
      return null;
    }
  }
  if (!o || typeof o !== 'object') return null;
  const r = o as Record<string, unknown>;
  const outfitRaw = r.outfit_id ?? r.outfitId ?? r.outfit;
  const accRaw = r.accessories ?? r.accessory;
  const accessories: Partial<Record<AccessorySlot, string>> = {};
  if (Array.isArray(accRaw)) {
    for (const item of accRaw) {
      const it = item as Record<string, unknown>;
      const slot = String(it?.slot ?? '') as AccessorySlot;
      const id = String(it?.id ?? it?.accessory_id ?? '');
      if (ACCESSORY_SLOTS.includes(slot) && id) accessories[slot] = id;
    }
  } else if (accRaw && typeof accRaw === 'object') {
    for (const slot of ACCESSORY_SLOTS) {
      const v = (accRaw as Record<string, unknown>)[slot];
      if (typeof v === 'string' && v) accessories[slot] = v;
    }
  }
  return {
    outfit_id: typeof outfitRaw === 'string' && outfitRaw ? stripPrefix(outfitRaw, 'OUTFIT_') : null,
    accessories: Object.fromEntries(Object.entries(accessories).map(([k, v]) => [k, stripPrefix(v!, 'ACC_')])),
  };
}

function stripPrefix(v: string, prefix: string): string {
  return v.startsWith(prefix) ? v.slice(prefix.length).toLowerCase() : v;
}

/**
 * Fuzzy weather/semantic prefix fallback so backend ids like `raincoat_warm_01` or `winter_coat`
 * map to a known look recipe instead of silently reverting to default clothes.
 */
export function resolveOutfitId(rawId: string | null | undefined, outfits: ReadonlySet<string>): string | null {
  if (!rawId) return null;
  const clean = stripPrefix(String(rawId).trim(), 'OUTFIT_').toLowerCase();
  if (!clean) return null;
  if (outfits.has(clean)) return clean;
  // Strip trailing numeric version suffix (_01, -2, etc.)
  const withoutVer = clean.replace(/[_-]\d+$/, '');
  if (outfits.has(withoutVer)) return withoutVer;
  // Semantic weather / seasonal fallback mapping
  if (/(rain|umbrella|drizzle|storm)/.test(clean)) {
    for (const cand of ['raincoat_warm', 'raincoat_honey', 'raincoat_amber', 'navy_stripe', 'casual']) {
      if (outfits.has(cand)) return cand;
    }
  }
  if (/(snow|winter|cold|frost|coat|scarf)/.test(clean)) {
    for (const cand of ['snow_coat', 'snow_berry', 'snow_navy', 'winter_red', 'starry_night', 'plaid_academy']) {
      if (outfits.has(cand)) return cand;
    }
  }
  if (/(sun|summer|breeze|warm|spring|clear|light)/.test(clean)) {
    for (const cand of ['breeze_light', 'breeze_sky', 'breeze_mint', 'sakura', 'mint', 'casual']) {
      if (outfits.has(cand)) return cand;
    }
  }
  if (/(night|party|formal|gala|dress)/.test(clean)) {
    for (const cand of ['noir_gold', 'starry_night', 'wine_maid']) if (outfits.has(cand)) return cand;
  }
  return null;
}

/**
 * What she actually wears. `server` wins when present (even an explicit default), `local` otherwise.
 * `knownOutfits` / `knownAccessories` filter out ids this frontend has no art for.
 */
export function resolveAppearance(
  server: ResidentAppearance | null | undefined,
  local: ResidentAppearance | null | undefined,
  knownOutfits: Iterable<string>,
  knownAccessories: Iterable<string>,
): NormalizedAppearance & { source: 'server' | 'local' | 'default' } {
  const src = server ?? local ?? null;
  const source = server ? 'server' : local ? 'local' : 'default';
  if (!src) return { ...DEFAULT_APPEARANCE, accessories: {}, source };
  const outfits = new Set(knownOutfits);
  const accs = new Set(knownAccessories);
  const outfit_id = resolveOutfitId(src.outfit_id, outfits);
  const accessories: Partial<Record<AccessorySlot, string>> = {};
  for (const slot of ACCESSORY_SLOTS) {
    const id = src.accessories?.[slot];
    if (id && accs.has(id)) accessories[slot] = id;
  }
  return { outfit_id, accessories, source };
}

/** Slots that are actually drawn this frame (clip may hide accessories, outfit may cover slots). */
export function visibleAccessorySlots(
  appearance: NormalizedAppearance,
  outfitHides: AccessorySlot[] | undefined,
  clipAccessoryMode: 'show' | 'hide' | undefined,
): AccessorySlot[] {
  if (clipAccessoryMode === 'hide') return [];
  const hidden = new Set(outfitHides ?? []);
  return ACCESSORY_SLOTS.filter((s) => appearance.accessories[s] && !hidden.has(s));
}

/**
 * Clip actually played from a manifest: the clip itself, the closest core clip, idle.
 * Returns null only when the manifest has no idle either.
 */
export function resolveClipFor(actions: Partial<Record<ActionClipName, unknown>>, action: ActionClipName): ActionClipName | null {
  const chain = [action, CLIP_FALLBACK[action], 'idle' as ActionClipName];
  for (const c of chain) if (c && actions[c]) return c;
  return null;
}

/** Stable key for "did anything visible change" checks. */
export function appearanceKey(a: NormalizedAppearance): string {
  return `${a.outfit_id ?? ''}|${ACCESSORY_SLOTS.map((s) => a.accessories[s] ?? '').join(',')}`;
}

/**
 * Wardrobe items the shop lets her wear. null = the backend has no wardrobe shelf (everything is free);
 * otherwise the set of owned ids (catalog item_key OUTFIT_<id> / ACC_<id> with owned / quantity > 0).
 */
export function ownedWardrobeIds(shop: ShopState | null | undefined): { outfits: Set<string>; accessories: Set<string> } | null {
  const items = (shop?.catalog ?? []).filter((it) => it && (it.shelf === 'wardrobe' || /^(OUTFIT|ACC)_/.test(String(it.item_key ?? ''))));
  if (!items.length) return null;
  const outfits = new Set<string>();
  const accessories = new Set<string>();
  for (const it of items) {
    const rec = it as unknown as Record<string, unknown>;
    const owned = rec.owned === true || (typeof rec.quantity === 'number' && rec.quantity > 0) || (typeof rec.owned_count === 'number' && rec.owned_count > 0);
    if (!owned) continue;
    const key = String(it.item_key ?? '');
    if (key.startsWith('OUTFIT_')) outfits.add(key.slice(7).toLowerCase());
    else if (key.startsWith('ACC_')) accessories.add(key.slice(4).toLowerCase());
  }
  return { outfits, accessories };
}
