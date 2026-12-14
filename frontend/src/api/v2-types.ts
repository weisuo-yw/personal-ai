import type { ResidentId, RoomId } from './types';

/**
 * V2 "ecosystem" state that lives next to the V1 snapshot: inventory with safety lines, daily scores,
 * crowdfunding / upgrades, photo wall, world flags (blackout, plant, tension), economy ledger, cycles.
 *
 * Every field is optional on the wire. `normalizeV2Extras()` fills gaps from V1 fields so Live mode
 * renders without errors on older backends, and new backend fields light up without frontend changes.
 */

export type InventoryZone = 'fridge' | 'pantry' | 'living_room' | 'private' | 'hallway' | string;
export type StockLevel = 'critical' | 'warn' | 'ok' | 'abundant' | 'empty';

export interface InventoryLastActivity {
  actor_id: ResidentId | 'system' | string;
  actor_name?: string;
  action: string;
  delta_qty: number;
  is_steal: boolean;
  created_at: number;
}

export interface InventoryItemV2 {
  item_key: string;
  display_name: string;
  category: string;
  zone: InventoryZone;
  zones: InventoryZone[];
  owners: Array<ResidentId | 'shared' | string>;
  unit: string;
  unit_price: number;
  usable_qty: number;
  safety_stock: number;
  /** usable - safety (negative = shortfall) */
  surplus: number;
  daily_burn: number;
  /** usable / daily_burn, null when nothing burns */
  days_left: number | null;
  is_staple: boolean;
  level: StockLevel;
  expiring_qty: number;
  rotten_qty: number;
  earliest_expires_at: number | null;
  last_activity: InventoryLastActivity | null;
  /** true when the numbers were derived on the client (old backend without safety lines) */
  derived: boolean;
}

export interface InventoryLedgerEntry {
  id: string | number;
  item_key: string;
  actor_id: string;
  action: string;
  delta_qty: number;
  after_item_qty: number | null;
  surplus_after: number | null;
  zone?: string;
  owner_id?: string;
  is_steal: boolean;
  note?: string;
  created_at: number;
}

export interface FridgeDoorLog {
  id: string | number;
  actor_id: string;
  actor_name?: string;
  action: string;
  item_key?: string;
  item_name?: string;
  is_steal?: boolean;
  note?: string;
  created_at: number;
}

export interface InventoryStateV2 {
  items: InventoryItemV2[];
  fridge: { capacity: number; used_slots: number; tier: number; has_door_log: boolean };
  budget: { shared_fund: number; weekly_utility_reserve: number; disposable_surplus: number };
  sticky_note: { show: boolean; text: string };
  counts: { critical: number; warn: number; expiring_or_rotten: number; hallway: number };
  ledger: InventoryLedgerEntry[];
  door_logs: FridgeDoorLog[];
  derived: boolean;
}

export type HouseGrade = 'S' | 'A' | 'B' | 'C' | 'D';

export interface DailyScoreDims {
  self_care: number;
  chore: number;
  social: number;
  contract: number;
  empathy: number;
}

export interface DailyScorePenalty {
  label: string;
  points: number;
}

export interface ResidentDailyScore {
  resident_id: ResidentId;
  display_name: string;
  score: number;
  dims: DailyScoreDims;
  penalty_total: number;
  penalties: DailyScorePenalty[];
  /** Compute throttled (soft-brake / missing key) -> exempt from low-activity penalties */
  throttle_exempt: boolean;
}

export interface DailyScoreToday {
  day: string;
  house_score: number;
  house_grade: HouseGrade;
  grade_label: string;
  /** 4 components of the house score */
  components: Array<{ key: 'ind' | 'env' | 'eco' | 'social'; label: string; value: number }>;
  mvp_resident_id: ResidentId | null;
  bottom_resident_id: ResidentId | null;
  weakest_dims: string[];
  residents: ResidentDailyScore[];
  preview: boolean;
}

export interface DailyScoreHistoryPoint {
  day: string;
  house_score: number;
  house_grade: HouseGrade;
}

export interface DailyScoreStateV2 {
  today: DailyScoreToday | null;
  history: DailyScoreHistoryPoint[];
  derived: boolean;
}

export type UpgradeStatus = 'locked' | 'funding' | 'unlocked';

export interface UpgradeItemV2 {
  upgrade_id: string;
  tier: number;
  name: string;
  room_id: RoomId | string;
  anchor_key: string;
  target_cost: number;
  funded_amount: number;
  progress_pct: number;
  status: UpgradeStatus;
  weekly_maintenance: number;
  benefit_summary: string;
  contributors: Record<string, number>;
  unlocked_at: number | null;
}

/** `study` (a learning note) and `honor` (weekly learning star) come with the learning system. */
export type WallPinType = 'meme' | 'quote' | 'rule' | 'mvp' | 'photo' | 'study' | 'honor' | string;

export interface WallPinV2 {
  pin_id: string;
  pin_type: WallPinType;
  title: string;
  content: string;
  author_id: string;
  created_at: number;
  /** v2.7 Gemini Vision optional enrichments (safe when omitted by older backends) */
  mood?: string;
  tags?: string[];
  resident_hook?: string;
  image_url?: string;
}

export type PlantStage = 'sprout' | 'bloom' | 'wilted';

export interface SocialTension {
  score: number;
  band: 'low' | 'healthy' | 'high' | string;
  target_range: [number, number];
  signals: Record<string, number>;
}

export interface WorldFlagsV2 {
  is_blackout: boolean;
  blackout_until: number;
  clutter_levels: Partial<Record<RoomId, number>>;
  potted_plant_stage: PlantStage;
  is_crowdfunding_frozen: boolean;
  crowdfunding_frozen_until: number;
  robot_stuck: boolean;
  /** world_flags.robot_vacuum.unlocked (falls back to the robot_vacuum upgrade) */
  robot_unlocked: boolean;
  social_tension: SocialTension;
}

export interface LedgerFlow {
  id: string;
  label: string;
  amount: number;
  actor_id?: string;
  counterparty_id?: string;
  created_at: number;
}

export interface IouNote {
  id: string;
  debtor_id: string;
  creditor_id: string;
  amount: number;
  reason: string;
  status: 'open' | 'paid' | 'overdue';
  created_at: number;
}

export interface EconomyLedgerV2 {
  /** Money entering the house (allowance, bounties, side gigs) */
  external_income: LedgerFlow[];
  /** Money moving between residents / fund (chore bounty, fines, transfers) */
  internal_transfers: LedgerFlow[];
  private_savings: Partial<Record<ResidentId, number>>;
  ious: IouNote[];
  /** Next Sunday utility/grocery settlement (ms epoch) */
  next_settlement_at: number;
  weekly_reserve: number;
  /** economy_summary.today_external_income */
  today_external_income: number;
  /** economy_summary.per_resident_income: { qq, external, diary_hobby, reward, total } per resident */
  per_resident_income: Partial<Record<ResidentId, Record<string, number>>>;
  derived: boolean;
}

export interface GazetteIssue {
  id: string;
  month: string;
  title: string;
  highlights: string[];
}

export interface CycleEvent {
  id: string;
  label: string;
  next_at: number;
  description?: string;
}

export interface BlindboxState {
  pending: boolean;
  label: string;
  dropped_at: number;
}

export interface V2Extras {
  inventory: InventoryStateV2;
  dailyScores: DailyScoreStateV2;
  upgrades: UpgradeItemV2[];
  wallPins: WallPinV2[];
  flags: WorldFlagsV2;
  ledger: EconomyLedgerV2;
  gazette: GazetteIssue[];
  cycles: CycleEvent[];
  blindbox: BlindboxState;
}
