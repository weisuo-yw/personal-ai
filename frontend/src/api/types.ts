import type { LibrarySnapshot, MemeSummary, QqRequestMeta } from './v24-types';
import type { HappinessParts, LifeGoal, ResidentWork } from './v28-work';
import type { DopamineLast } from './emotion';

export type RoomId =
  | 'living_room'
  | 'kitchen'
  | 'study'
  | 'balcony'
  | 'bedroom_claude_a'
  | 'bedroom_claude_b'
  | 'bedroom_gemini_c'
  | 'bedroom_deepseek_d'
  /** Shared roof terrace, unlocked by the `rooftop_terrace` upgrade (UPGRADE_rooftop_terrace) */
  | 'rooftop_terrace';

export type ResidentId = 'claude-a' | 'claude-b' | 'gemini-c' | 'deepseek-d';

export type DeviceId = 'shared_qq_phone' | 'study_tieba_pc' | 'sofa_douyin_pad';

export type PoseType = 'stand' | 'sit' | 'sleep';

export type FaceType =
  | 'neutral'
  | 'happy'
  | 'smug'
  | 'annoyed'
  | 'sleepy'
  | 'panic'
  | 'focused'
  | 'shamed'
  | 'rage';

export type ActionClipName =
  | 'idle'
  | 'walk'
  | 'sleep'
  | 'work'
  | 'focused'
  | 'coffee'
  | 'eat'
  | 'happy'
  | 'smug'
  | 'annoyed'
  | 'panic'
  | 'sleepy'
  | 'speak'
  | 'clean'
  | 'shamed'
  | 'rage'
  | 'phone'
  | 'clicked'
  | 'stretch'
  | 'sigh'
  | 'rich'
  | 'rain';

export type WeatherType = 'sunny' | 'cloudy' | 'rainy' | 'snowy' | 'foggy';

export interface WorldWeather {
  city: string;
  condition: string;
  renderCondition: WeatherType;
  temp_c: number | null;
  sunrise_utc: string | null;
  sunset_utc: string | null;
  sunrise_ms: number | null;
  sunset_ms: number | null;
  updated_at: string | null;
  updated_ms: number | null;
}

export interface VenueNpcInfo {
  npc_id: string;
  name: string;
  status?: string;
}

export type DynamicSceneTemplate = 'builtin' | 'outdoor_park' | 'cozy_shop' | 'quiet_corner';

export interface TownVenue extends OutingVenue {
  category?: string;
  description?: string;
  scene_template?: DynamicSceneTemplate | string;
  theme_palette?: Record<string, string>;
  occupants?: string[];
  active_npc?: VenueNpcInfo | null;
  status?: 'unlocked' | 'pending' | 'locked' | string;
}

export interface WishItem {
  wish_id: string;
  resident_id: ResidentId | string;
  title: string;
  description?: string;
  stage: 'submitted' | 'approved' | 'rejected' | 'crowdfund' | string;
  estimated_cost?: number;
  feedback?: string;
  created_at?: number | string;
}

export interface CraftSubmission {
  craft_id: string;
  resident_id: ResidentId | string;
  display_name: string;
  template_key: string;
  custom_color: string;
  message?: string;
  status: 'pending' | 'approved' | 'rejected' | string;
  room_id?: string | null;
  slot_key?: string | null;
  feedback?: string;
  created_at?: number | string;
}

/** 真实后端 /api/mind-report 的单居民行（V2 形态：msgs / template_rate / bets…） */
export interface MindResidentReport {
  resident_id: string;
  display_name: string;
  msgs: number;
  template_rate: number;
  repeat_events: number;
  dislike_events: number;
  beg_events: number;
  bets_total: number;
  bets_resolved: number;
  bets_hit_rate: number;
  owner_share: number;
  joined: boolean;
  intent: string;
  scaffold: string;
}

export interface MindReportData {
  generated_at?: string | number;
  creation_metrics?: Record<string, number | string>;
  wish_metrics?: Record<string, number | string>;
  summary?: string;
  /** 真实后端（V2）形态：统计窗口天数 / 赛季 / 文风距离 / 每居民指标 */
  days?: number;
  season_key?: string;
  style_distance?: number;
  residents?: MindResidentReport[];
  [key: string]: unknown;
}

export interface NpcDialogueTurn {
  id: string;
  venue_id: string;
  npc_id: string;
  resident_id: ResidentId | string;
  speaker: 'npc' | 'resident' | string;
  speaker_name?: string;
  text: string;
  turn_index: number;
  is_final: boolean;
  /** Backend v2.3 zero-cost Live2D expression tag (happy | shy | angry | sleepy | surprised | thinking | neutral) */
  expression?: string | null;
  /** Optional TTS audio URL (null until P4 voice synthesis is enabled) */
  audio_url?: string | null;
  ts: number;
}

export interface WeatherSettingsPayload {
  city: string;
  lat?: number | null;
  lon?: number | null;
  mode?: 'auto' | 'manual';
}

export interface LocalLlmEndpointStatus {
  enabled: boolean;
  healthy: boolean;
  url?: string;
  model?: string;
  queue_depth?: number;
  in_flight?: boolean;
  last_error?: string | null;
}

/** `GET /api/local-llm/status` (backend v2.3 local 35B LLM + CPU Embedding + feature switches). */
export interface LocalLlmStatus {
  ok: boolean;
  llm: LocalLlmEndpointStatus;
  embedding: LocalLlmEndpointStatus;
  recheck_queue_pending: number;
  host_presence_stripped_count: number;
  switches: Record<string, boolean>;
  raw?: Record<string, unknown>;
}

export type WsEventType =
  | 'resident_move'
  | 'resident_speak'
  | 'resident_vitals'
  | 'device_update'
  | 'snatch_event'
  | 'host_presence'
  | 'economy_update'
  | 'draft_created'
  | 'draft_reviewed'
  | 'quota_sync'
  /** v2.5: cognition stats push; carries `quotaUnlimitedUntil` (ms epoch | null) */
  | 'cognition_status'
  | 'phone_ring'
  | 'resident_thought'
  /** Wardrobe change (outfit / accessories) of one resident: { residentId, appearance } */
  | 'appearance_updated'
  // --- V2 incremental events (6 families). Unknown future types are still routed by payload keys. ---
  // 1. actions & devices
  | 'resident_action'
  // 2. inventory & surplus
  | 'inventory_update'
  | 'inventory_delta'
  | 'fridge_door'
  // 3. clutter & blackout
  | 'clutter_update'
  | 'blackout'
  | 'world_flags'
  // 4. economy & contracts
  | 'contract_update'
  | 'ledger_entry'
  | 'iou_update'
  // 5. crowdfunding & upgrades
  | 'crowdfund_update'
  | 'upgrade_unlocked'
  // 6. photo wall / house rules / daily score
  | 'wall_pin'
  | 'house_rule_update'
  | 'daily_score'
  // --- names used by the live V2 backend (aliases of the families above) ---
  | 'snapshot'
  | 'room_event'
  | 'fridge_door_log'
  | 'blackout_changed'
  | 'hallway_drop'
  | 'upgrade_updated'
  | 'wall_pin_added'
  | 'gemini.vision_ingested'
  | 'gemini.digest_ready'
  | 'director.event'
  // 居民在门牌上改名（choose_name）：{ resident_id, old_name, new_name, reason, ts }
  | 'resident_renamed'
  // 房东私聊：{ resident_id, user_msg, reply, woke, event_id, ts }（摘要另走 room_event event_type=landlord_chat）
  | 'landlord_chat'
  | 'house_rule_updated'
  | 'daily_score_settled'
  | 'periodic_event'
  // --- decorations / shop / outings / activity sessions (all optional: older backends never send them) ---
  | 'decoration_placed'
  | 'decoration_updated'
  | 'shop_purchase'
  | 'gift_given'
  | 'gacha_drawn'
  | 'outing_started'
  | 'outing_returned'
  // --- v2.8 work & happiness ---
  | 'work.shift_started'
  | 'work.shift_ended'
  | 'resident.goal_updated'
  | 'activity_session_started'
  | 'activity_session_ended'
  // --- music / learning / feeds (all optional: older backends never send them) ---
  | 'music_track_changed'
  | 'music_stopped'
  | 'music_requested'
  | 'music_library_updated'
  | 'music_track_unavailable'
  | 'taste_level_up'
  | 'learning_note_posted'
  | 'learning_level_up'
  | 'learning_reaction'
  | 'learning_star'
  | 'feed_browsed'
  | 'feed_status'
  // --- Terrarium v2.2 dot-notation incremental events ---
  | 'weather.updated'
  | 'resident.outfit_changed'
  | 'decor.crafted'
  | 'decor.placed'
  | 'decor.removed'
  | 'wish.updated'
  | 'resident.venue_moved'
  | 'npc.dialogue'
  | 'venue.unlocked'
  | 'music.state_changed'
  // --- v2.4: async vision merge / library / comment publishing ---
  | 'room_event_updated'
  | 'library_lookup'
  | 'library_knowledge_updated'
  | 'feeds_policy_updated'
  | 'draft_published';

export interface HostPresence {
  status: 'online' | 'offline';
  activeApp: string;
  activeAppLabel?: string | null;
  windowTitle?: string;
  idleSeconds: number;
  hostname: string;
  ts: number;
  screenThumbnail?: string;
}

export interface WorldSpace {
  room_id: RoomId;
  name: string;
  is_private: 0 | 1;
  cleanliness: number;
  weather_json?: string | { weather: WeatherType; tempC?: number };
  host_presence_json?: string | HostPresence;
  objects_json?: string | Array<{ id: string; slot: string; name: string }>;
}

export interface ResidentRelationship {
  target_id: ResidentId;
  closeness: number;
  trust: number;
  frenemy: number;
  anger: number;
  /** V2 backend impression tags ("默契室友", "老熟人互怼") */
  tags?: string[];
}

export interface ResidentQuota {
  provider: 'claude_bridge' | 'gemini_api' | 'deepseek_api';
  daily_limit_usd?: number;
  daily_spent_usd?: number;
  window_5h_pct?: number;
  count?: number;
  limit?: number;
  soft_braked?: boolean;
  official_balance_text?: string;
  /** V2: Claude weekly water level 0-100 */
  weekly_pct?: number;
  /** V2: DeepSeek monthly budget / spend (USD) */
  monthly_budget_usd?: number;
  monthly_spent_usd?: number;
}

export interface ResidentState {
  resident_id: ResidentId;
  name: string;
  model_kind: 'claude_bridge' | 'gemini_api' | 'deepseek_api';
  enabled: boolean;
  room_id: RoomId;
  activity: string;
  pose?: PoseType;
  energy: number;
  hunger: number;
  social: number;
  boredom: number;
  mood: number;
  pocket_money: number;
  hobbies_json?: string | { plant_care?: number; [key: string]: unknown };
  quota?: ResidentQuota;
  relationships?: ResidentRelationship[];
  // --- "digital life" inner drive (all optional: older backends omit them) ---
  /** Latest ordinary inner thought, valid for 15 minutes; null = none */
  inner_thought?: InnerThought | null;
  /** Psychological stress 0-100, drifts slowly */
  stress?: number;
  /** Epoch ms; > now means she chose a do-not-disturb quiet period */
  quiet_until?: number | null;
  /** Things currently on her mind */
  open_intentions?: OpenIntention[];
  temperament?: Temperament;
  /** Out of the flat (venue trip); null / absent = at home */
  outing?: ResidentOuting | null;
  /** v2.2 active venue id ('apartment' | 'front_yard' | 'cafe_corner' | 'community_library' | dynamic venue id) */
  venue_id?: string | null;
  /** Wardrobe (outfit pack + head accessories); absent = the frontend's local wardrobe choice applies */
  appearance?: ResidentAppearance | null;
  // --- v2.8 work & happiness (all optional: older backends omit them) ---
  /** Happiness 0-100, a slow variable (2 h half-life toward a weighted target) */
  happiness?: number;
  /** The six weighted parts behind happiness, each 0-100 */
  happiness_parts?: HappinessParts;
  /** On shift right now (activity = `working:<job_id>`); null = not working */
  work?: ResidentWork | null;
  /** The goal she is saving towards (or just achieved) */
  life_goal?: LifeGoal | null;
  // --- dopamine / reward layer (12-10; optional: older backends omit them) ---
  /** Dopamine 0-100, a fast variable (40 min half-life toward dopamine_baseline) */
  dopamine?: number;
  dopamine_baseline?: number;
  /** 兴奋 / 干劲足 / 平稳 / 有点空落 / 提不起劲 */
  dopamine_label?: string;
  /** What she is looking forward to (pending craft / open wish / crowdfund she paid into), up to 3 */
  anticipation?: string[];
  /** Last reward or letdown: kind (happiness event kind), delta (dopamine change), at (epoch ms) */
  dopamine_last?: DopamineLast | null;
}

/** Accessory anchor slots on the sprite head (see src/scene/avatar/accessories.ts) */
export type AccessorySlot = 'head_top' | 'hair_side' | 'back_halo';

/** `residents[].appearance` / WS `appearance_updated`: what she wears */
export interface ResidentAppearance {
  /** Outfit pack id (public/assets/residents/<id>/outfits/<outfit_id>/); null / absent = default outfit */
  outfit_id?: string | null;
  /** slot -> accessory id; a missing slot = nothing worn there */
  accessories?: Partial<Record<AccessorySlot, string>>;
}

/** `residents[].outing` while she is out */
export interface ResidentOuting {
  venueId: string;
  companionId?: ResidentId | null;
  startedAt?: number | string;
  returnAt?: number | string;
  budgetSpent?: number;
  initiator?: ResidentId | string;
  fromRoom?: RoomId | null;
}

export interface InnerThought {
  text: string;
  /** Epoch ms / unix seconds / ISO string */
  at: number | string;
  stress?: number;
}

export interface OpenIntention {
  id: string | number;
  topic: string;
  /** 0-100 (or 0-1) how much it is nagging her */
  tension?: number;
}

export interface Temperament {
  sensitivity?: number;
  resilience?: number;
  enthusiasm?: number;
  metabolism?: number;
  trait_tags?: string[];
}

/** WS `resident_thought`: a fresh inner thought (not said out loud) */
export interface ResidentThoughtPayload {
  residentId: ResidentId;
  display_name?: string;
  thought: string;
  stress?: number;
  mood?: number | string;
  room_id?: RoomId;
  ts?: number;
}

export interface SharedDevice {
  device_id: DeviceId;
  name: string;
  room_id: RoomId;
  holder_id: ResidentId | null;
  queue_ids: ResidentId[];
  grace_until: number | null;
  status: 'idle' | 'in_use' | 'typing';
  /** Raw backend phase (v2.4 portable phone): HELD / GRACE_LOCK / THROTTLED / IDLE, lower-cased */
  phase?: 'idle' | 'held' | 'grace_lock' | 'throttled' | 'typing';
}

export interface RoomEvent {
  id: number | string;
  room_id: RoomId;
  actor_id: ResidentId | 'system' | 'landlord';
  event_type: string;
  content: string;
  metadata_json?: string | Record<string, unknown>;
  created_at: number | string;
}

export interface AuditEntry {
  id: number | string;
  author_resident_id: ResidentId;
  action_type: string;
  content_summary: string;
  witness_ids_json: string | ResidentId[];
  recalled: boolean;
  created_at: number | string;
}

export interface DiaryEntry {
  id: number | string;
  memory_type: 'diary' | 'reflection' | 'gossip';
  content: string;
  importance: number;
  created_at: number | string;
}

export interface EconomyInventoryItem {
  item_key: string;
  category?: string;
  quantity: number;
  unit?: string;
  unit_price?: number;
}

export interface EconomyState {
  shared_fund: number;
  weekly_rent_due?: number;
  last_chore_by?: ResidentId;
  last_chore_room?: RoomId;
  inventory?: EconomyInventoryItem[];
}

export interface HouseRule {
  id: string;
  title: string;
  created_by: ResidentId | 'admin';
  active: boolean;
  /** V2: active | repealed | voting (derived from backend `status`) */
  status?: 'active' | 'repealed' | 'voting';
  votes?: Record<string, string>;
  created_at?: number | string;
}

export interface ContractItem {
  id: string;
  from_id: ResidentId;
  to_id: ResidentId;
  description: string;
  status: 'active' | 'fulfilled' | 'breached';
  created_at: number | string;
  /** V2: IOUs / trade contracts carry an amount and a kind */
  amount?: number;
  kind?: string;
  due_at?: number | string;
}

export interface PendingDraft {
  id: string;
  /** `qq_request` = pending QQ friend request / group invitation (v2.4) */
  platform: 'douyin' | 'tieba' | 'qq_request';
  author_id: ResidentId;
  target: string;
  content: string;
  reason: string;
  status: 'pending' | 'approved' | 'rejected' | 'published';
  created_at: number | string;
  /** Parsed `target_ref` JSON of a `qq_request` draft (null when absent / malformed) */
  qq_request?: QqRequestMeta | null;
  /** Public URL of the real comment once `published` (only ever http(s)) */
  target_url?: string | null;
  /** true = the resident published it on their own (auto mode), false = after landlord approval */
  auto?: boolean;
}

// ---------------------------------------------------------------- decorations / shop / outings / sessions

/** Semantic slot kinds the backend assigns decorations to (the front end owns the 3D anchors). */
export type DecorSlotType = 'desk' | 'table' | 'tv_stand' | 'wall' | 'floor_corner' | 'balcony';

/** `snapshot.decorations[]`: both packed (inventory) and placed items. Only `placed` ones are rendered. */
export interface DecorationRecord {
  decor_id: string | number;
  item_key: string;
  name?: string;
  shelf?: string;
  /** 'shared' or a resident id */
  owner_id?: string;
  room_id: RoomId | string | null;
  slot_key: string | null;
  /** `DECOR_<item_key>` */
  anchor_key?: string;
  /** v2.2 craft template whitelist key (e.g. 'ceramic_mug') */
  template_key?: string | null;
  /** v2.2 display title (e.g. '焦糖手捏杯') */
  display_name?: string | null;
  /** v2.2 dynamic tint HEX color (e.g. '#D98A4E') */
  custom_color?: string | null;
  /** v2.2 honor plaque guard flag */
  is_honor_plaque?: boolean;
  state?: { active?: boolean; charges?: number | null; [key: string]: unknown } | null;
  placed: boolean;
  placed_by?: string | null;
  created_at?: number | string;
  updated_at?: number | string;
}

/** `snapshot.active_sessions[]` (expired ones are already filtered out by `ends_at`). */
export interface ActiveSession {
  session_id: string | number;
  type: string;
  mode: 'solo' | 'multi';
  room_id: RoomId | string;
  anchor_key?: string | null;
  participants: string[];
  label?: string;
  activity?: string;
  started_at?: number | string;
  ends_at?: number | string;
}

export interface ShopSlotState {
  type: DecorSlotType | string;
  occupied: boolean;
  decor_id: string | number | null;
  item_key: string | null;
}

export interface ShopCatalogItem {
  item_key: string;
  name: string;
  shelf?: string;
  price?: number;
  allowed_rooms?: string[];
  slot_type?: string;
  anchor_key?: string;
  max_charges?: number | null;
  effects?: Record<string, unknown>;
  unlocks_activity?: string | null;
  today_price?: number;
  on_sale?: boolean;
  /** v2.7 导演限时折扣：同一时间最多 1 件，到期后字段消失 */
  flash_sale?: { discount_pct: number; expires_at: number };
  /** v2.6: 16 种可染色模型之一（选 3D 模型只看它）；原 14 件 / 礼盒 / 消耗品为 null */
  template_key?: string | null;
  custom_color?: string | null;
  [key: string]: unknown;
}

/** `snapshot.shop` */
export interface ShopState {
  day?: string;
  daily_deals?: Array<Record<string, unknown>>;
  catalog?: ShopCatalogItem[];
  /** slots[room_id][slot_key] */
  slots?: Record<string, Record<string, ShopSlotState>>;
  gacha?: Record<string, unknown>;
  shared_fund_reserve?: number;
  /** v2.6: 固定 6 项（含件数）；旧后端没有 → 商店面板退化为单列表 */
  shelves?: Array<{ id: string; label?: string; count?: number }>;
  /** v2.6: 超市单次最多份数（10） */
  grocery_max_qty?: number;
}

/** `snapshot.outing_venues[]` */
export interface OutingVenue {
  venue_id: string;
  name: string;
  min_spend?: number;
  max_spend?: number;
  unlocked?: boolean;
  open_now?: boolean;
  hours?: string;
}

/** WS `decoration_placed` */
export interface DecorationPlacedPayload {
  decoration: DecorationRecord;
  moved?: boolean;
}

/** WS `decoration_updated` */
export interface DecorationUpdatedPayload {
  action: 'removed' | 'discarded' | 'refilled' | 'charges' | string;
  decoration: DecorationRecord;
  [key: string]: unknown;
}

/** WS `outing_started` */
export interface OutingStartedPayload {
  residentIds: ResidentId[];
  venueId: string;
  activity?: string;
  returnAt?: number | string;
}

/** WS `outing_returned` */
export interface OutingReturnedPayload {
  residentId: ResidentId;
  venueId?: string;
  spent?: number;
  loot?: unknown;
  companionId?: ResidentId | null;
  room_id?: RoomId;
}

/** WS `activity_session_started` */
export interface ActivitySessionStartedPayload {
  session: ActiveSession;
}

/** WS `activity_session_ended` */
export interface ActivitySessionEndedPayload {
  session_id: string | number;
  type?: string;
  room_id?: string;
  participants?: string[];
}

// ---------------------------------------------------------------- music / learning / feeds

/** Rooms / venues with real audio streaming support (living_room, study, and P3 cafe_corner). */
export type MusicRoomId = 'living_room' | 'study' | 'cafe_corner';

export interface MusicTrack {
  track_id: string;
  title: string;
  artist: string;
  album: string;
  axis: string;
  axis_label: string;
  duration_ms: number;
  /** Path (or absolute URL) to stream from; the user's token is appended as `?token=` by the player. */
  stream_url: string;
}

/** `snapshot.music.rooms[room]` (all times normalized to epoch ms; `received_at` is the local clock). */
export interface MusicRoomState {
  playing: boolean;
  track: MusicTrack | null;
  started_at: number | null;
  ends_at: number | null;
  /** Position in the track at `received_at` (server-computed for snapshots, derived for events) */
  elapsed_ms: number;
  /** Local `Date.now()` when this room state arrived; the seek adds the time since */
  received_at: number;
  picked_by: string | null;
  mode: 'auto' | 'request';
  listeners: string[];
  queue: MusicTrack[];
}

export interface MusicTasteRow {
  resident_id: string;
  name: string;
  level: number;
  score: number;
  top_axes: string[];
  cultivation: Record<string, unknown>;
  favorites: unknown[];
  listens_today: number;
}

export interface MusicState {
  enabled: boolean;
  library: { count: number; by_axis: Record<string, number> };
  axes: Array<{ key: string; label: string }>;
  rooms: Partial<Record<MusicRoomId, MusicRoomState>>;
  taste: MusicTasteRow[];
  taste_level_score: number[];
}

export interface LearningResidentRow {
  resident_id: string;
  name: string;
  level: number;
  xp: number;
  streak: number;
  notes_total: number;
  notes_today: number;
  xp_today: number;
}

export interface LearningNote {
  note_id: string;
  resident_id: string;
  platform: string;
  topic: string;
  title: string;
  body: string;
  quality: number;
  xp: number;
  reactions: number;
  decor_id: string | number | null;
  draft_id: string | number | null;
  created_at: number | string;
}

export interface HonorPlaque {
  decor_id: string | number | null;
  title: string;
  winner_id: string;
  winner_name: string;
  score: number;
  notes: number;
  week: string;
}

export interface LearningState {
  day: string;
  residents: LearningResidentRow[];
  recent_notes: LearningNote[];
  honor_plaque: HonorPlaque | null;
  level_xp: number[];
  note_daily_cap: number;
}

export interface FeedPlatformStatus {
  blocked_until: number | null;
  last_load_at: number | null;
  /** v2.4: this platform may currently receive comments */
  publish_enabled?: boolean;
  /** v2.4: comments actually published today */
  comments_today?: number;
  [key: string]: unknown;
}

/** `snapshot.feeds_status` */
export interface FeedsStatus {
  enabled: boolean;
  browser_available: boolean;
  publish_enabled: boolean;
  /** v2.4: true = residents publish on their own, false = landlord approves first */
  auto_comment_enabled?: boolean;
  publish_platforms?: { tieba: boolean; douyin: boolean };
  comment_limits?: { max_per_hour: number; max_per_day: number };
  loads_today: number;
  daily_cap: number;
  douyin: FeedPlatformStatus;
  tieba: FeedPlatformStatus;
  /** Douyin's official CLI (landlord favorites feed); null = backend has no CLI / older backend */
  douyin_cli?: DouyinCliStatus | null;
}

/** `feeds_status.douyin_cli`: read-only state of the official douyin-open-cli on the backend machine */
export interface DouyinCliStatus {
  enabled: boolean;
  installed: boolean;
  /** null = not checked yet */
  logged_in: boolean | null;
  token_expires_at: number | null;
  reauthorization_required: boolean | null;
  last_ok_at: number | null;
  last_error: { error: string; message: string | null; at: number | null } | null;
  capabilities: string[];
}

/** `POST /api/feeds/douyin-cli/login/{begin,complete}` -> `login` */
export type DouyinCliLogin =
  | { status: 'success'; expires_at: number | null }
  | {
      status: 'pending';
      expires_at: number | null;
      retry_after_seconds: number;
      /** `data:image/png;base64,...` (only the landlord who started the login sees it) */
      qr_data_url: string | null;
      verification_url: string | null;
    }
  | { status: 'error'; error: string; message: string | null };

/** `DECOR_study_poster` `state` */
export interface StudyPosterState {
  note_id: string;
  title: string;
  body: string;
  author_id: string;
  platform: string;
  topic: string;
  quality: number;
  posted_at: number | string | null;
}

/** `DECOR_honor_plaque` `state` */
export interface HonorPlaqueState {
  /** `qq_season` = QQ recognition board champion plaque (v2.4); anything else = weekly learning star */
  kind: 'qq_season' | 'learning_star';
  title: string;
  winner_id: string;
  winner_name: string;
  score: number;
  notes: number;
  week: string;
}

export interface SnapshotResponse {
  latest_seq: number;
  spaces: WorldSpace[];
  residents: ResidentState[];
  devices: SharedDevice[];
  recent_events: RoomEvent[];
  economy: EconomyState;
  house_rules: HouseRule[];
  contracts: ContractItem[];
  pending_drafts: PendingDraft[];
  meta?: {
    server_time?: number;
    weather?: WeatherType;
  };
  // --- optional newer blocks ---
  weather?: WorldWeather;
  venues?: TownVenue[];
  placed_decorations?: DecorationRecord[];
  decorations?: DecorationRecord[];
  active_sessions?: ActiveSession[];
  shop?: ShopState;
  outing_venues?: OutingVenue[];
  music?: MusicState;
  learning?: LearningState;
  feeds_status?: FeedsStatus;
  // --- v2.4 ---
  memes?: MemeSummary;
  library?: LibrarySnapshot;
}

export interface WsEnvelope<T = Record<string, unknown>> {
  seq: number;
  type: WsEventType;
  ts: number;
  payload: T;
}

export interface SnatchEventPayload {
  succeeded: boolean;
  deviceId: DeviceId;
  attackerId: ResidentId;
  defenderId: ResidentId;
  graceUntil: number;
  graceSec: number;
}

export interface ResidentMovePayload {
  residentId: ResidentId;
  fromRoom: RoomId;
  toRoom: RoomId;
  activity: string;
}

export interface ResidentSpeakPayload {
  residentId: ResidentId;
  roomId: RoomId;
  text: string;
  targetId?: ResidentId;
  source?: 'room' | 'qq' | 'self';
}

export type { LandlordChatMessage, LandlordChatPage, LandlordChatRole, LandlordChatSendResult, LandlordChatWsPayload } from './landlord-chat';
