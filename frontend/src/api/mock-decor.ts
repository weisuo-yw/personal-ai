import type {
  ActiveSession,
  DecorationRecord,
  OutingVenue,
  ResidentId,
  ResidentState,
  RoomId,
  ShopCatalogItem,
  ShopState,
} from './types';

/**
 * Mock data + director moves for decorations, the shop, activity sessions and outings. Shapes follow the
 * live backend (snapshot.decorations / shop / active_sessions / outing_venues, residents[].outing) and every
 * move emits the typed WS event plus the companion `room_event` (event_type `object`, metadata.kind) the
 * backend sends alongside, so the feed de-duplication is exercised too.
 */

export const MOCK_CATALOG: ShopCatalogItem[] = [
  { item_key: 'gacha_capsule', name: '潮玩盲盒扭蛋', shelf: 'consumable_fun', price: 18, allowed_rooms: [], slot_type: 'none' },
  { item_key: 'scented_candle_refill', name: '香薰补充液', shelf: 'consumable_fun', price: 18, allowed_rooms: [], slot_type: 'none', effects: { refill: 'aroma_diffuser' } },
  { item_key: 'mini_cactus', name: '多肉小盆栽', shelf: 'decor_personal', price: 28, allowed_rooms: ['own_bedroom', 'balcony'], slot_type: 'desk' },
  { item_key: 'pixel_clock', name: '桌面像素时钟', shelf: 'decor_personal', price: 48, allowed_rooms: ['own_bedroom', 'study'], slot_type: 'desk' },
  { item_key: 'aroma_diffuser', name: '雪松香薰扩香机', shelf: 'decor_personal', price: 88, allowed_rooms: ['own_bedroom', 'living_room'], slot_type: 'desk', max_charges: 20 },
  { item_key: 'figure_case', name: '手办亚克力展示盒', shelf: 'decor_personal', price: 66, allowed_rooms: ['own_bedroom'], slot_type: 'desk' },
  { item_key: 'mini_turntable', name: '桌面黑胶小唱机', shelf: 'decor_personal', price: 128, allowed_rooms: ['own_bedroom'], slot_type: 'desk', unlocks_activity: 'listen_vinyl' },
  { item_key: 'fairy_string_lights', name: '氛围串灯', shelf: 'decor_shared', price: 58, allowed_rooms: ['living_room', 'balcony', 'loft', 'rooftop_terrace'], slot_type: 'wall' },
  { item_key: 'board_game_box', name: '桌游合集盒（UNO/狼人杀）', shelf: 'decor_shared', price: 76, allowed_rooms: ['living_room', 'loft'], slot_type: 'table', unlocks_activity: 'board_game' },
  { item_key: 'balcony_camping_chair', name: '阳台折叠露营椅', shelf: 'decor_shared', price: 98, allowed_rooms: ['balcony', 'rooftop_terrace'], slot_type: 'balcony' },
  { item_key: 'karaoke_mic', name: '双人无线 K 歌麦', shelf: 'decor_shared', price: 118, allowed_rooms: ['living_room'], slot_type: 'table', unlocks_activity: 'karaoke_duet' },
  { item_key: 'switch_console', name: 'Switch 客厅联机主机', shelf: 'decor_shared', price: 260, allowed_rooms: ['living_room'], slot_type: 'tv_stand', unlocks_activity: 'couch_gaming' },
  { item_key: 'craft_soda_pack', name: '微醺气泡果饮', shelf: 'gift_treat', price: 24, allowed_rooms: [], slot_type: 'none' },
  { item_key: 'pour_over_giftbox', name: '手冲挂耳咖啡礼盒', shelf: 'gift_treat', price: 36, allowed_rooms: [], slot_type: 'none' },
];

/** Gacha / claw machine prizes (not sold, drawn) */
const PRIZES: Array<{ item_key: string; name: string; slot_type: string }> = [
  { item_key: 'gacha_desk_cat', name: '扭蛋·桌面小猫', slot_type: 'desk' },
  { item_key: 'gacha_mini_robot', name: '扭蛋·迷你机器人', slot_type: 'desk' },
  { item_key: 'gacha_star_lamp', name: '扭蛋·星星小夜灯', slot_type: 'desk' },
  { item_key: 'gacha_pocket_cactus', name: '扭蛋·口袋仙人掌', slot_type: 'desk' },
  { item_key: 'gacha_golden_crab', name: '扭蛋·金色招财蟹', slot_type: 'desk' },
  { item_key: 'claw_plush_toy', name: '抓娃娃·软萌玩偶', slot_type: 'floor_corner' },
];

const SLOT_TYPE_OF = new Map<string, string>([...MOCK_CATALOG.map((c) => [c.item_key, String(c.slot_type)] as [string, string]), ...PRIZES.map((p) => [p.item_key, p.slot_type] as [string, string])]);
const NAME_OF = new Map<string, string>([...MOCK_CATALOG.map((c) => [c.item_key, c.name] as [string, string]), ...PRIZES.map((p) => [p.item_key, p.name] as [string, string])]);

/** Same slot table as the live backend (`snapshot.shop.slots`), rooftop slots once the terrace exists. */
const SLOT_TABLE: Record<string, Record<string, string>> = {
  living_room: { tv_stand: 'tv_stand', coffee_table: 'table', shelf_table: 'table', side_desk: 'desk', wall_left: 'wall', wall_right: 'wall', floor_corner: 'floor_corner' },
  balcony: { balcony_rail: 'balcony', balcony_table: 'desk', balcony_wall: 'wall' },
  kitchen: { counter: 'table' },
  study: { study_desk: 'desk', study_wall: 'wall', study_corner: 'floor_corner' },
  bedroom_claude_a: { desk: 'desk', desk_2: 'desk', shelf: 'table', wall: 'wall', floor_corner: 'floor_corner' },
  bedroom_claude_b: { desk: 'desk', desk_2: 'desk', shelf: 'table', wall: 'wall', floor_corner: 'floor_corner' },
  bedroom_gemini_c: { desk: 'desk', desk_2: 'desk', shelf: 'table', wall: 'wall', floor_corner: 'floor_corner' },
  bedroom_deepseek_d: { desk: 'desk', desk_2: 'desk', shelf: 'table', wall: 'wall', floor_corner: 'floor_corner' },
};
const ROOF_SLOTS = { roof_table: 'table', roof_deck: 'balcony', roof_wall: 'wall' };

export const MOCK_VENUES: OutingVenue[] = [
  { venue_id: 'convenience_store', name: '楼下便利店', min_spend: 10, max_spend: 20, unlocked: true, open_now: true, hours: '24h' },
  { venue_id: 'street_cafe', name: '街角咖啡奶茶铺', min_spend: 16, max_spend: 30, unlocked: true, open_now: true, hours: '24h' },
  { venue_id: 'arcade_plaza', name: '电玩抓娃娃厅', min_spend: 15, max_spend: 28, unlocked: true, open_now: true, hours: '24h' },
  { venue_id: 'night_market', name: '夜市小吃街', min_spend: 20, max_spend: 36, unlocked: true, open_now: true, hours: '18:00-02:00' },
];

function deco(id: string, itemKey: string, owner: string, room: RoomId | null, slot: string | null, placed: boolean, now: number, state: DecorationRecord['state'] = { active: true, charges: null }): DecorationRecord {
  return {
    decor_id: id,
    item_key: itemKey,
    name: NAME_OF.get(itemKey) || itemKey,
    shelf: MOCK_CATALOG.find((c) => c.item_key === itemKey)?.shelf || 'gacha_prize',
    owner_id: owner,
    room_id: room,
    slot_key: slot,
    anchor_key: `DECOR_${itemKey}`,
    state,
    placed,
    placed_by: placed ? (owner === 'shared' ? 'claude-a' : owner) : null,
    created_at: now - 86_400_000,
    updated_at: now - 3_600_000,
  };
}

export function buildMockDecorations(now: number): DecorationRecord[] {
  return [
    deco('dec-1', 'fairy_string_lights', 'shared', 'living_room', 'wall_right', true, now),
    deco('dec-2', 'switch_console', 'shared', 'living_room', 'tv_stand', true, now),
    deco('dec-3', 'mini_cactus', 'claude-a', 'bedroom_claude_a', 'desk', true, now),
    deco('dec-4', 'aroma_diffuser', 'gemini-c', 'bedroom_gemini_c', 'desk', true, now, { active: true, charges: 12 }),
    deco('dec-5', 'gacha_star_lamp', 'deepseek-d', 'bedroom_deepseek_d', 'desk_2', true, now),
    deco('dec-6', 'claw_plush_toy', 'claude-b', 'bedroom_claude_b', 'floor_corner', true, now),
    // Packed in the inventory (placed = false): placeable later from the director panel
    deco('dec-7', 'board_game_box', 'shared', null, null, false, now),
    deco('dec-8', 'karaoke_mic', 'shared', null, null, false, now),
    deco('dec-9', 'balcony_camping_chair', 'shared', null, null, false, now),
    deco('dec-10', 'mini_turntable', 'claude-b', null, null, false, now),
    deco('dec-11', 'pixel_clock', 'gemini-c', null, null, false, now),
    deco('dec-12', 'figure_case', 'claude-a', null, null, false, now),
    deco('dec-13', 'gacha_golden_crab', 'deepseek-d', null, null, false, now),
    deco('dec-14', 'fairy_string_lights', 'shared', null, null, false, now),
    // Consumables / gifts sit in the inventory too and must never be rendered
    deco('dec-15', 'pour_over_giftbox', 'claude-a', null, null, false, now),
    deco('dec-16', 'gacha_capsule', 'claude-b', null, null, false, now),
    deco('dec-17', 'scented_candle_refill', 'gemini-c', null, null, false, now),
    deco('dec-18', 'craft_soda_pack', 'deepseek-d', null, null, false, now),
  ];
}

export function buildMockShop(decorations: DecorationRecord[], rooftop: boolean, now: number): ShopState {
  const slots: NonNullable<ShopState['slots']> = {};
  const table: Record<string, Record<string, string>> = rooftop ? { ...SLOT_TABLE, rooftop_terrace: ROOF_SLOTS } : SLOT_TABLE;
  for (const [room, defs] of Object.entries(table)) {
    slots[room] = {};
    for (const [key, type] of Object.entries(defs)) {
      const d = decorations.find((x) => x.placed && x.room_id === room && x.slot_key === key);
      slots[room][key] = { type, occupied: !!d, decor_id: d?.decor_id ?? null, item_key: d?.item_key ?? null };
    }
  }
  const day = new Date(now).toISOString().slice(0, 10);
  return {
    day,
    daily_deals: [{ item_key: 'mini_cactus', name: '多肉小盆栽', price: 28, deal_price: 22.4, discount: 0.8, day }],
    catalog: MOCK_CATALOG,
    slots,
    gacha: { price: 18, daily_limit: 2 },
    shared_fund_reserve: 30,
  };
}

/** Rooms an item may go to for its owner (own_bedroom -> that resident's bedroom). */
function allowedRooms(itemKey: string, owner: string, rooftop: boolean): string[] {
  const cat = MOCK_CATALOG.find((c) => c.item_key === itemKey);
  const raw = cat?.allowed_rooms?.length ? cat.allowed_rooms : ['own_bedroom'];
  return raw
    .map((r) => (r === 'own_bedroom' ? (owner !== 'shared' ? `bedroom_${owner.replace('-', '_')}` : 'living_room') : r))
    .filter((r) => r in SLOT_TABLE || (rooftop && r === 'rooftop_terrace'));
}

const COMPAT: Record<string, string[]> = {
  desk: ['desk', 'table', 'tv_stand'],
  table: ['table', 'desk'],
  tv_stand: ['tv_stand', 'table'],
  wall: ['wall'],
  floor_corner: ['floor_corner', 'balcony'],
  balcony: ['balcony', 'floor_corner'],
};

/** A free compatible slot for an item (null when every allowed room is full). */
export function pickFreeSlot(decorations: DecorationRecord[], itemKey: string, owner: string, rooftop: boolean, exclude?: { room: string; slot: string }): { room: RoomId; slot: string } | null {
  const type = SLOT_TYPE_OF.get(itemKey) || 'desk';
  const table: Record<string, Record<string, string>> = rooftop ? { ...SLOT_TABLE, rooftop_terrace: ROOF_SLOTS } : SLOT_TABLE;
  for (const room of allowedRooms(itemKey, owner, rooftop)) {
    for (const t of COMPAT[type] || [type]) {
      for (const [slot, st] of Object.entries(table[room] || {})) {
        if (st !== t) continue;
        if (exclude && exclude.room === room && exclude.slot === slot) continue;
        if (decorations.some((d) => d.placed && d.room_id === room && d.slot_key === slot)) continue;
        return { room: room as RoomId, slot };
      }
    }
  }
  return null;
}

export const PRIZE_KEYS = PRIZES.map((p) => p.item_key);
export function prizeName(key: string): string {
  return NAME_OF.get(key) || key;
}

export const MOCK_SESSION_PRESETS: Record<string, { room: RoomId; label: string; activity: string; size: number }> = {
  gaming_couch: { room: 'living_room', label: '沙发 Switch 联机', activity: 'gaming_couch', size: 3 },
  playing_board_game: { room: 'living_room', label: '餐桌 UNO 局', activity: 'playing_board_game', size: 4 },
  singing_karaoke: { room: 'living_room', label: '客厅 K 歌二重唱', activity: 'singing_karaoke', size: 2 },
  watching_projector: { room: 'living_room', label: '投影吃瓜夜', activity: 'watching_projector', size: 3 },
  rooftop_tea_bbq: { room: 'rooftop_terrace', label: '天台茶话烧烤', activity: 'rooftop_tea_bbq', size: 4 },
};

export function pickParticipants(residents: ResidentState[], size: number): ResidentId[] {
  return residents
    .filter((r) => r.enabled && !r.outing)
    .slice(0, size)
    .map((r) => r.resident_id);
}

export function buildMockSession(id: string, type: string, participants: ResidentId[], now: number): ActiveSession {
  const preset = MOCK_SESSION_PRESETS[type];
  return {
    session_id: id,
    type,
    mode: participants.length > 1 ? 'multi' : 'solo',
    room_id: preset?.room || 'living_room',
    anchor_key: type === 'rooftop_tea_bbq' ? 'UPGRADE_rooftop_terrace' : null,
    participants,
    label: preset?.label || type,
    activity: preset?.activity || type,
    started_at: now,
    ends_at: now + 20 * 60_000,
  };
}
