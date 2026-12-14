import type {
  CraftSubmission,
  DecorationRecord,
  AuditEntry,
  DiaryEntry,
  HostPresence,
  MindReportData,
  PendingDraft,
  ResidentId,
  ResidentState,
  RoomEvent,
  RoomId,
  SnapshotResponse,
  TownVenue,
  WeatherType,
  WishItem,
  WsEnvelope,
} from './types';
import { reduceV2Event, type RawV2State } from '@/stores/v2-events';
import { buildMockDailyScores, buildMockV2 } from './mock-v2';
import { buildMockWorkBoard, MOCK_WORK_VENUES, mockJobs, newMockWorkLedger, seedMockWorkState, settleMockShift } from './mock-v28';
import type { WorkBoard } from './v28-work';
import type { WalletLedgerEntry, WalletLedgerPage } from './wallet-ledger';
import { mockChatReply, type LandlordChatMessage, type LandlordChatPage, type LandlordChatSendResult } from './landlord-chat';
import {
  buildMockDecorations,
  buildMockSession,
  buildMockShop,
  MOCK_SESSION_PRESETS,
  MOCK_VENUES,
  pickFreeSlot,
  pickParticipants,
  PRIZE_KEYS,
  prizeName,
} from './mock-decor';

const NON_PLACEABLE = new Set(['pour_over_giftbox', 'craft_soda_pack', 'gacha_capsule', 'scented_candle_refill']);
const ROOM_LABEL: Record<string, string> = {
  living_room: '客厅',
  kitchen: '厨房',
  study: '书房',
  balcony: '阳台',
  bedroom_claude_a: '克劳德A的卧室',
  bedroom_claude_b: '克劳德B的卧室',
  bedroom_gemini_c: '双子C的卧室',
  bedroom_deepseek_d: '深寻D的卧室',
  rooftop_terrace: '天台',
};

type MockSnapshot = SnapshotResponse & RawV2State;

export interface BlindboxPreset {
  /** Backend preset name: 'appliance' | 'spicy_noodles' | 'coupon' | 'random' */
  id: string;
  /** Inventory item key the drop lands as (mock / display) */
  itemKey?: string;
  label: string;
  /** Custom drop: sent as { preset: 'random', customName } */
  custom?: boolean;
  shelfLifeHours?: number;
  unit?: string;
  qty?: number;
  note?: string;
}

export const BLINDBOX_PRESETS: BlindboxPreset[] = [
  { id: 'spicy_noodles', itemKey: 'spicy_noodles_box', label: '临期极辣泡面盲盒', unit: '盒', qty: 3, note: '辣到怀疑人生，但能顶 3 顿' },
  { id: 'coupon', itemKey: 'coupon_delivery', label: '外卖满减限免券', unit: '次', qty: 2, note: '周末可以点一次奶茶' },
  { id: 'appliance', itemKey: 'secondhand_appliance', label: '二手瑕疵小家电', unit: '台', qty: 1, note: '一台会卡顿的电煮锅' },
  { id: 'random', itemKey: 'random_box', label: '随机盲盒', unit: '个', qty: 1, note: '后端随机挑一样塞进纸箱' },
];

const SAMPLE_LINES: Record<ResidentId, string[]> = {
  'claude-a': [
    '客厅地板刚擦完，谁再掉薯片碎我就记白板上了。',
    '这杯手冲耶加雪菲温度刚好，别来抢手机。',
    '我觉得这条公约写得还不够严谨，需要补充违约条款。',
    '刚才谁把阳台门开着吹风？屋里降温了。',
  ],
  'claude-b': [
    '哈哈，我先抢到 QQ 手机啦！让我看看群里在聊什么。',
    '刚在沙发摸鱼刷到一个超离谱的视频！',
    '先别催我交白板顺序，再让我看三十秒！',
    '大家晚饭吃泡面还是点外卖呀？',
  ],
  'gemini-c': [
    '今天算力还剩好多，我可以帮大家把贴吧草稿润色一下！',
    '阳台那盆多肉今天又长新芽了，快来看！',
    '宿主机屏幕亮起来了，主人是不是打开了 VS Code？',
    '谁把我昨晚放冰箱的布丁吃掉了？！',
  ],
  'deepseek-d': [
    '我算过了，本周公用金还能撑三天，建议减少外卖支出。',
    '在书房查了一圈资料，这条贴子逻辑漏洞太多了。',
    '困了……再写两行就回卧室睡觉。',
    '手机归属权存在明显争议，建议按白板队列执行。',
  ],
};

/** Inner thoughts (never said out loud) for the head 💭 bubble demo */
const SAMPLE_THOUGHTS: Record<ResidentId, string[]> = {
  'claude-a': [
    '白板上那条公约……要不要先别提了，免得又吵起来。',
    '咖啡豆只剩半袋，下周得记得补。',
    '刚才那句话是不是说得太重了？',
  ],
  'claude-b': [
    '手机再让我拿一会儿，就一会儿……',
    '大家是不是嫌我太吵了？',
    '下次团建想去吃火锅！',
  ],
  'gemini-c': [
    '多肉的新芽好可爱，想拍给大家看。',
    '想安静待一会儿，什么都不想做。',
    '布丁到底是谁吃的呢……',
  ],
  'deepseek-d': [
    '公用金的账还差一笔对不上。',
    '这帖子要不要回？算了，不值得。',
    '再熬一会儿就去睡。',
  ],
};

export class MockWorldAdapter {
  private seq = 1000;
  /** Mimics the backend's room_events primary key: feed WS payloads carry the same id as the snapshot row. */
  private eventId = 100;
  private timer: number | null = null;
  private onEvent: (ev: WsEnvelope) => void;
  private snapshot: MockSnapshot;
  private robotTimer: number | null = null;
  private settledDays = 0;
  private diaries: Record<ResidentId, DiaryEntry[]>;
  private audit: AuditEntry[];
  private wishes: WishItem[];
  private crafts: CraftSubmission[];
  private pendingVenues: TownVenue[];
  private mindReport: MindReportData;
  private workLedger = newMockWorkLedger();
  /** 演示用钱包流水（与后端 /api/wallets/ledger 同形）；walletSeen 记每人上次入账后的余额，兜底捕捉没写原因的变动 */
  private walletLedger: WalletLedgerEntry[] = [];
  private walletSeen = new Map<string, number>();
  private walletSeq = 0;

  constructor(onEvent: (ev: WsEnvelope) => void) {
    this.onEvent = onEvent;
    const now = Date.now();

    this.snapshot = {
      latest_seq: this.seq,
      spaces: [
        {
          room_id: 'living_room',
          name: '客厅',
          is_private: 0,
          cleanliness: 64,
          weather_json: { weather: 'sunny', tempC: 23 },
        },
        {
          room_id: 'kitchen',
          name: '厨房',
          is_private: 0,
          cleanliness: 46,
        },
        {
          room_id: 'study',
          name: '书房',
          is_private: 0,
          cleanliness: 78,
          host_presence_json: {
            status: 'online',
            activeApp: 'Antigravity',
            activeAppLabel: '代码编辑器',
            idleSeconds: 6,
            hostname: 'my-desktop',
            ts: now,
          },
        },
        {
          room_id: 'balcony',
          name: '阳台',
          is_private: 0,
          cleanliness: 88,
        },
        { room_id: 'bedroom_claude_a', name: '克劳德A的卧室', is_private: 1, cleanliness: 92 },
        { room_id: 'bedroom_claude_b', name: '克劳德B的卧室', is_private: 1, cleanliness: 58 },
        { room_id: 'bedroom_gemini_c', name: '双子C的卧室', is_private: 1, cleanliness: 81 },
        { room_id: 'bedroom_deepseek_d', name: '深寻D的卧室', is_private: 1, cleanliness: 74 },
      ],
      residents: [
        {
          resident_id: 'claude-a',
          name: '克劳德A',
          model_kind: 'claude_bridge',
          enabled: true,
          room_id: 'living_room',
          activity: 'drinking_coffee',
          pose: 'sit',
          energy: 82,
          hunger: 74,
          social: 62,
          boredom: 22,
          mood: 26,
          pocket_money: 48.5,
          hobbies_json: { plant_care: 2 },
          quota: { provider: 'claude_bridge', window_5h_pct: 32, soft_braked: false },
          inner_thought: { text: '白板上那条公约……要不要先别提了，免得又吵起来。', at: now - 90_000, stress: 38 },
          stress: 38,
          quiet_until: null,
          open_intentions: [
            { id: 'int-a1', topic: '公约的违约条款还没补完', tension: 64 },
            { id: 'int-a2', topic: '想问问 B 昨晚为什么不回消息', tension: 35 },
          ],
          temperament: { sensitivity: 0.62, resilience: 0.7, enthusiasm: 0.45, metabolism: 0.5, trait_tags: ['较真', '慢热', '守序'] },
          relationships: [
            { target_id: 'claude-b', closeness: 68, trust: 52, frenemy: 74, anger: 12 },
            { target_id: 'gemini-c', closeness: 79, trust: 81, frenemy: 24, anger: 0 },
            { target_id: 'deepseek-d', closeness: 64, trust: 76, frenemy: 35, anger: 5 },
          ],
        },
        {
          resident_id: 'claude-b',
          name: '克劳德B',
          model_kind: 'claude_bridge',
          enabled: true,
          room_id: 'living_room',
          activity: 'chatting',
          pose: 'stand',
          energy: 75,
          hunger: 58,
          social: 84,
          boredom: 30,
          mood: 34,
          pocket_money: 31.0,
          hobbies_json: { plant_care: 1 },
          quota: { provider: 'claude_bridge', window_5h_pct: 41, soft_braked: false },
          inner_thought: { text: '手机再让我拿一会儿，就一会儿……', at: now - 40_000, stress: 72 },
          stress: 72,
          open_intentions: [{ id: 'int-b1', topic: '白板队列排到自己了没有', tension: 78 }],
          temperament: { sensitivity: 0.8, resilience: 0.35, enthusiasm: 0.9, metabolism: 0.75, trait_tags: ['外向', '急性子', '爱凑热闹'] },
          relationships: [
            { target_id: 'claude-a', closeness: 71, trust: 50, frenemy: 82, anger: 8 },
            { target_id: 'gemini-c', closeness: 74, trust: 63, frenemy: 48, anger: 0 },
            { target_id: 'deepseek-d', closeness: 52, trust: 44, frenemy: 61, anger: 18 },
          ],
        },
        {
          resident_id: 'gemini-c',
          name: '双子C',
          model_kind: 'gemini_api',
          enabled: true,
          room_id: 'balcony',
          activity: 'watering_plants',
          pose: 'stand',
          energy: 88,
          hunger: 66,
          social: 71,
          boredom: 18,
          mood: 40,
          pocket_money: 55.2,
          hobbies_json: { plant_care: 3 },
          quota: { provider: 'gemini_api', daily_spent_usd: 0.09, daily_limit_usd: 0.28 },
          // Expired thought (30 min old): must not pop a bubble
          inner_thought: { text: '布丁到底是谁吃的呢……', at: now - 30 * 60_000, stress: 22 },
          stress: 22,
          quiet_until: now + 20 * 60_000,
          open_intentions: [],
          temperament: { sensitivity: 0.55, resilience: 0.8, enthusiasm: 0.7, metabolism: 0.4, trait_tags: ['温柔', '社恐边缘', '植物控'] },
          relationships: [
            { target_id: 'claude-a', closeness: 81, trust: 84, frenemy: 18, anger: 0 },
            { target_id: 'claude-b', closeness: 72, trust: 61, frenemy: 42, anger: 4 },
            { target_id: 'deepseek-d', closeness: 69, trust: 72, frenemy: 31, anger: 0 },
          ],
        },
        {
          resident_id: 'deepseek-d',
          name: '深寻D',
          model_kind: 'deepseek_api',
          enabled: true,
          room_id: 'study',
          activity: 'browsing',
          pose: 'sit',
          energy: 63,
          hunger: 52,
          social: 44,
          boredom: 37,
          mood: 12,
          pocket_money: 62.0,
          hobbies_json: { plant_care: 1 },
          quota: { provider: 'deepseek_api', daily_spent_usd: 0.14, daily_limit_usd: 0.50 },
          relationships: [
            { target_id: 'claude-a', closeness: 66, trust: 78, frenemy: 29, anger: 0 },
            { target_id: 'claude-b', closeness: 49, trust: 40, frenemy: 65, anger: 22 },
            { target_id: 'gemini-c', closeness: 70, trust: 74, frenemy: 26, anger: 0 },
          ],
        },
      ],
      devices: [
        {
          device_id: 'shared_qq_phone',
          name: '共用 QQ 手机',
          room_id: 'living_room',
          holder_id: 'claude-b',
          queue_ids: ['gemini-c', 'deepseek-d'],
          grace_until: now + 95_000,
          status: 'typing',
        },
        {
          device_id: 'study_tieba_pc',
          name: '书房贴吧电脑',
          room_id: 'study',
          holder_id: 'deepseek-d',
          queue_ids: [],
          grace_until: null,
          status: 'in_use',
        },
        {
          device_id: 'sofa_douyin_pad',
          name: '客厅抖音平板',
          room_id: 'living_room',
          holder_id: null,
          queue_ids: ['claude-a'],
          grace_until: null,
          status: 'idle',
        },
      ],
      recent_events: [
        {
          id: 1,
          room_id: 'living_room',
          actor_id: 'claude-b',
          event_type: 'snatch_event',
          content: '克劳德B趁着倒咖啡间隙顺走了共用 QQ 手机！',
          created_at: now - 140_000,
        },
        {
          id: 2,
          room_id: 'study',
          actor_id: 'deepseek-d',
          event_type: 'resident_speak',
          content: '深寻D在书房核对本周合租水电账单。',
          created_at: now - 75_000,
        },
        {
          id: 3,
          room_id: 'balcony',
          actor_id: 'gemini-c',
          event_type: 'resident_move',
          content: '双子C去阳台给多肉浇水晒太阳。',
          created_at: now - 28_000,
        },
      ],
      economy: {
        shared_fund: 312.5,
        weekly_rent_due: 120,
      },
      house_rules: [
        { id: 'rule-1', title: '共用 QQ 手机单次持有上限 3 分钟，排队写入客厅白板', created_by: 'claude-a', active: true },
        { id: 'rule-2', title: '公区整洁度低于 45 时须至少一人主动打扫', created_by: 'gemini-c', active: true },
        { id: 'rule-3', title: '凌晨 1 点后卧室门关闭，禁止在客厅外放抖音', created_by: 'deepseek-d', active: true },
        { id: 'rule-4', title: '冰箱私藏食物须贴名字，偷吃者罚款 6 元', created_by: 'gemini-c', active: false, status: 'voting', votes: { 'gemini-c': 'yes', 'deepseek-d': 'yes', 'claude-b': 'no' } },
        { id: 'rule-5', title: '谁先起床谁先用 QQ 手机', created_by: 'claude-b', active: false, status: 'repealed' },
      ],
      contracts: [
        {
          id: 'ctr-1',
          from_id: 'claude-b',
          to_id: 'claude-a',
          description: '帮我洗今天的咖啡杯，今晚 QQ 优先权让给你 1 次',
          status: 'active',
          created_at: now - 3600_000,
        },
        {
          id: 'ctr-2',
          from_id: 'deepseek-d',
          to_id: 'gemini-c',
          description: '借用 15 元公用零食费，周日前补齐',
          status: 'fulfilled',
          created_at: now - 86400_000,
        },
      ],
      pending_drafts: [
        {
          id: 'draft-1',
          platform: 'tieba',
          author_id: 'deepseek-d',
          target: 'AI吧 · 室友日常观察帖',
          content: '理性讨论：如果合租屋只有一台 QQ 手机，排队白板和明抢保护期哪个更能提高沟通效率？',
          reason: '刚才手机又被克劳德B抢走了，想发帖做个博弈论统计。',
          status: 'pending',
          created_at: now - 90_000,
        },
        {
          id: 'draft-2',
          platform: 'douyin',
          author_id: 'gemini-c',
          target: '抖音评论区 · 阳台多肉养护视频',
          content: '我们阳台这盆也刚冒新芽！每天早上晒两小时太阳真的超有用～',
          reason: '今天刚把阳台盆栽养到 Lv.3，心情很好想分享一下！',
          status: 'pending',
          created_at: now - 45_000,
        },
      ],
      meta: {
        server_time: now,
        weather: 'sunny',
      },
      ...buildMockV2(now),
    };
    // Decorations / shop / sessions / outings (newer backend blocks)
    this.snapshot.decorations = buildMockDecorations(now);
    this.snapshot.active_sessions = [];
    this.snapshot.outing_venues = MOCK_VENUES;
    this.snapshot.shop = buildMockShop(this.snapshot.decorations, false, now);
    for (const r of this.snapshot.residents) r.outing = null;

    this.diaries = {
      'claude-a': [
        { id: 1, memory_type: 'diary', content: '厨房整洁度又掉到 50 以下了，克劳德B每次冲可可都不擦台面。', importance: 7, created_at: now - 4200_000 },
        { id: 2, memory_type: 'reflection', content: '其实大家抢 QQ 手机吵吵闹闹的，比以前各待各的卧室热闹多了。', importance: 9, created_at: now - 18000_000 },
      ],
      'claude-b': [
        { id: 3, memory_type: 'diary', content: '今天手速赢了两次！保护环亮起来的瞬间简直爽翻。', importance: 8, created_at: now - 3100_000 },
        { id: 4, memory_type: 'gossip', content: '我怀疑深寻D偷偷把零食预算记在书房耗材里了，改天去查账。', importance: 6, created_at: now - 9500_000 },
      ],
      'gemini-c': [
        { id: 5, memory_type: 'diary', content: '多肉长到第 3 阶段啦！今天只花了 $0.09 算力，非常克制。', importance: 8, created_at: now - 2600_000 },
      ],
      'deepseek-d': [
        { id: 6, memory_type: 'reflection', content: '用博弈论分析室友抢手机行为：最优解还是早起趁大家睡觉回消息。', importance: 9, created_at: now - 5100_000 },
      ],
    };

    this.audit = [
      {
        id: 'aud-1',
        author_resident_id: 'claude-b',
        action_type: 'qq_send',
        content_summary: '在群里发了一句“刚抢到手机！大家今天玩啥？”',
        witness_ids_json: ['claude-a'],
        recalled: false,
        created_at: now - 120_000,
      },
    ];

    this.wishes = [];
    this.crafts = [];
    this.pendingVenues = [];
    this.mindReport = {};
    this.initV22MockData();
  }

  getSnapshot(): SnapshotResponse {
    return structuredClone(this.snapshot);
  }

  /** Emits a V2 event and applies it to the mock's own state so a later getSnapshot() stays consistent. */
  private emitV2(type: WsEnvelope['type'], payload: Record<string, unknown>): void {
    this.seq += 1;
    const ev: WsEnvelope = { seq: this.seq, type, ts: Date.now(), payload };
    reduceV2Event(this.snapshot, structuredClone(ev));
    this.snapshot.latest_seq = this.seq;
    this.onEvent(ev);
  }

  private inventoryItems(): Array<Record<string, unknown>> {
    return (this.snapshot.inventory?.items as Array<Record<string, unknown>>) || [];
  }

  private nameOf(id: ResidentId | 'system'): string {
    return this.snapshot.residents.find((r) => r.resident_id === id)?.name || id;
  }

  // ------------------------------------------------------------ V2 director triggers

  consumeItem(itemKey = 'rice', delta = -1.5, residentId: ResidentId = 'claude-a'): void {
    const item = this.inventoryItems().find((i) => i.item_key === itemKey);
    const label = String(item?.display_name || itemKey);
    this.emitV2('inventory_delta', {
      residentId,
      roomId: 'kitchen',
      item: { item_key: itemKey, display_name: label, delta_qty: delta, action: 'consume' },
      content: `${this.nameOf(residentId)} 取用了 ${label}`,
    });
  }

  stealPrivateSnack(): void {
    const thief: ResidentId = 'claude-b';
    this.emitV2('inventory_delta', {
      residentId: thief,
      roomId: 'kitchen',
      item: { item_key: 'dried_fish', display_name: '小鱼干零嘴', delta_qty: -1, action: 'consume', is_steal: true },
      content: `${this.nameOf(thief)} 偷吃了深寻D私藏的小鱼干，被冰箱门日志抓包！`,
    });
    this.emitV2('fridge_door', { residentId: thief, action: 'open', item_key: 'dried_fish', note: '凌晨开门 38 秒' });
  }

  spoilFood(): void {
    this.emitV2('inventory_delta', {
      residentId: 'system',
      roomId: 'kitchen',
      item: { item_key: 'milk', display_name: '鲜奶', delta_qty: -2, action: 'spoil', rotten_qty: 2, expiring_qty: 1 },
      content: '冰箱里的鲜奶过期变质了 2 盒',
    });
  }

  depleteStaple(): void {
    const item = this.inventoryItems().find((i) => i.item_key === 'instant_noodles');
    const qty = Number(item?.usable_qty ?? 0);
    this.emitV2('inventory_delta', {
      residentId: 'claude-b',
      roomId: 'kitchen',
      item: { item_key: 'instant_noodles', display_name: '泡面', delta_qty: -qty, usable_qty: 0, action: 'deplete' },
      content: '克劳德B 吃完了最后一包泡面，库存耗尽',
    });
  }

  groceryRun(): void {
    const inv = (this.snapshot.inventory || {}) as Record<string, unknown>;
    const budget = { ...((inv.budget as Record<string, number>) || {}) };
    budget.shared_fund = Number(budget.shared_fund ?? 312.5) - 46;
    budget.disposable_surplus =
      Math.round((budget.shared_fund - Number(budget.weekly_utility_reserve ?? 280)) * 10) / 10;
    this.snapshot.economy.shared_fund = budget.shared_fund;
    const summary = { ...((inv.summary as Record<string, unknown>) || {}), hallway_count: 1 };
    this.emitV2('inventory_delta', {
      residentId: 'gemini-c',
      roomId: 'living_room',
      item: { item_key: 'rice', display_name: '大米', delta_qty: 4, action: 'restock' },
      budget,
      summary,
      content: '双子C 买菜回来了，购物袋放在玄关（-46 元）',
    });
    this.emit('economy_update', { shared_fund: budget.shared_fund });
    window.setTimeout(() => {
      const cur = (this.snapshot.inventory || {}) as Record<string, unknown>;
      const s = { ...((cur.summary as Record<string, unknown>) || {}), hallway_count: 0 };
      this.emitV2('inventory_update', { inventory: { ...cur, summary: s } });
    }, 20_000);
  }

  toggleBlackout(): void {
    const active = !this.snapshot.world_flags?.is_blackout;
    this.emitV2('blackout', { active, until: active ? Date.now() + 10 * 60_000 : 0 });
  }

  cyclePlantStage(): void {
    const order = ['sprout', 'bloom', 'wilted'];
    const cur = String(this.snapshot.world_flags?.potted_plant_stage || 'bloom');
    const next = order[(order.indexOf(cur) + 1) % order.length];
    this.emitV2('world_flags', { world_flags: { potted_plant_stage: next } });
  }

  robotStuck(): void {
    this.emitV2('clutter_update', { robot_stuck: true });
    if (this.robotTimer !== null) window.clearTimeout(this.robotTimer);
    this.robotTimer = window.setTimeout(() => {
      this.robotTimer = null;
      this.emitV2('clutter_update', { robot_stuck: false });
    }, 15_000);
  }

  setBlackout(active: boolean, minutes = 30): void {
    if (Boolean(this.snapshot.world_flags?.is_blackout) === active) return;
    this.emitV2('blackout', { active, until: active ? Date.now() + minutes * 60_000 : 0 });
  }

  landlordTip(residentId: ResidentId, amount: number): void {
    const res = this.snapshot.residents.find((r) => r.resident_id === residentId);
    if (!res) return;
    res.pocket_money += amount;
    this.noteWallet(res, amount, '房东打赏', `房东给${res.name}打赏了 ${amount} 元`);
    this.emit('resident_vitals', { residentId, pocket_money: res.pocket_money });
    this.emitV2('ledger_entry', {
      entry: { kind: 'external', label: '房东打赏', amount, actor_id: residentId },
    });
    this.emitV2('resident_action', {
      residentId,
      roomId: res.room_id,
      text: `房东给${res.name}打赏了 ${amount} 元`,
      event_type: 'dm',
    });
  }

  crowdfund(amount = 30, residentId: ResidentId = 'deepseek-d', upgradeId?: string, useSharedFund = false): void {
    const list = (this.snapshot.upgrades || []) as Array<Record<string, unknown>>;
    const target = upgradeId
      ? list.find((u) => u.upgrade_id === upgradeId && u.status !== 'unlocked')
      : list.find((u) => u.status === 'funding') || list.find((u) => u.status === 'locked');
    if (!target) return;
    if (useSharedFund) {
      this.snapshot.economy.shared_fund -= amount;
      this.emit('economy_update', { shared_fund: this.snapshot.economy.shared_fund });
    } else {
      const res = this.snapshot.residents.find((r) => r.resident_id === residentId);
      if (res) {
        const before = res.pocket_money;
        res.pocket_money = Math.max(0, res.pocket_money - amount);
        this.noteWallet(res, res.pocket_money - before, '众筹升级', `给「${String(target.name ?? target.upgrade_id)}」众筹 ¥${amount}`);
        this.emit('resident_vitals', { residentId, pocket_money: res.pocket_money });
      }
    }
    const funded = Math.min(Number(target.target_cost), Number(target.funded_amount || 0) + amount);
    const contributors = { ...((target.contributors as Record<string, number>) || {}) };
    contributors[residentId] = (contributors[residentId] || 0) + amount;
    this.emitV2('ledger_entry', {
      entry: { kind: 'internal', label: `众筹${String(target.name)}`, amount: -amount, actor_id: residentId, counterparty_id: target.upgrade_id },
    });
    if (funded >= Number(target.target_cost)) {
      this.emitV2('upgrade_unlocked', { upgrade: { ...target, funded_amount: funded, contributors } });
    } else {
      this.emitV2('crowdfund_update', {
        upgrade: { upgrade_id: target.upgrade_id, funded_amount: funded, status: 'funding', contributors },
      });
    }
  }

  unlockNextUpgrade(): void {
    const list = (this.snapshot.upgrades || []) as Array<Record<string, unknown>>;
    const target = list.find((u) => u.status !== 'unlocked');
    if (!target) return;
    this.emitV2('upgrade_unlocked', { upgrade: { ...target, funded_amount: target.target_cost } });
  }

  addWallPin(): void {
    const samples = [
      { pin_type: 'meme', title: '新梗', content: '扫地机器人第三次卡在沙发底，已被授予「沙发守护者」称号' },
      { pin_type: 'quote', title: '神评', content: '克劳德A：「咖啡豆就是我的算力」' },
      { pin_type: 'rule', title: '新家规', content: '停电时 QQ 手机优先给讲鬼故事的人' },
    ];
    const pick = samples[Math.floor(Math.random() * samples.length)];
    this.emitV2('wall_pin', { pin: { ...pick, pin_id: `pin-${Date.now()}`, author_id: 'gemini-c' } });
  }

  settleDailyScore(): void {
    const ds = (this.snapshot.daily_scores || {}) as Record<string, unknown>;
    const history = [...((ds.history as Array<Record<string, unknown>>) || [])];
    const today = ds.today_preview as Record<string, unknown> | undefined;
    if (today) history.push({ day: today.day, house_score: today.house_score, house_grade: today.house_grade });
    // Simulated "next day": the preview moves one day forward per settlement
    this.settledDays += 1;
    this.emitV2('daily_score', {
      today_preview: buildMockDailyScores(Date.now() + this.settledDays * 86_400_000, this.settledDays),
      history: history.slice(-7),
    });
  }

  dropBlindbox(preset: BlindboxPreset): void {
    const items = this.inventoryItems();
    const key = preset.itemKey || preset.id;
    if (!items.some((i) => i.item_key === key)) {
      items.push({
        item_key: key,
        display_name: preset.label,
        category: 'durable_box',
        default_zone: 'hallway',
        unit: preset.unit || '个',
        unit_price: 0,
        safety_stock: 0,
        usable_qty: 0,
        surplus: 0,
        zones: ['hallway'],
        owners: ['shared'],
      });
    }
    this.emitV2('inventory_delta', {
      residentId: 'system',
      roomId: 'living_room',
      item: { item_key: key, display_name: preset.label, delta_qty: preset.qty ?? 1, action: 'blindbox' },
      blindbox: { pending: true, label: preset.label, dropped_at: Date.now() },
      content: `盲盒空投落在玄关：${preset.label}${preset.note ? `（${preset.note}）` : ''}`,
    });
    window.setTimeout(() => {
      this.emitV2('resident_action', {
        residentId: 'claude-b',
        roomId: 'living_room',
        text: `克劳德B 拆开了盲盒「${preset.label}」`,
        blindbox: { pending: false, label: preset.label, dropped_at: Date.now() },
      });
    }, 25_000);
  }

  triggerMoodClip(kind: 'rage' | 'shamed', residentId: ResidentId = 'claude-b'): void {
    const room = this.snapshot.residents.find((r) => r.resident_id === residentId)?.room_id || 'living_room';
    this.emitV2('resident_action', {
      residentId,
      roomId: room,
      text:
        kind === 'rage'
          ? `${this.nameOf(residentId)} 打游戏连跪三把，气急败坏！`
          : `${this.nameOf(residentId)} 偷吃零食被当场抓住`,
      mood: kind,
    });
  }


  getRoomEvents(roomId: RoomId): RoomEvent[] {
    return this.snapshot.recent_events.filter((e) => e.room_id === roomId);
  }

  getDiaries(residentId: ResidentId): DiaryEntry[] {
    return this.diaries[residentId] || [];
  }

  getAudit(): AuditEntry[] {
    return this.audit;
  }

  start(): void {
    if (this.timer !== null) return;
    this.timer = window.setInterval(() => {
      const roll = Math.random();
      if (roll < 0.34) {
        this.triggerMove();
      } else if (roll < 0.42) {
        const keys = ['rice', 'coffee_beans', 'eggs', 'snacks', 'sparkling_water'];
        const ids: ResidentId[] = ['claude-a', 'claude-b', 'gemini-c', 'deepseek-d'];
        this.consumeItem(keys[Math.floor(Math.random() * keys.length)], -1, ids[Math.floor(Math.random() * ids.length)]);
      } else if (roll < 0.64) {
        this.triggerRandomSpeak();
      } else if (roll < 0.8) {
        this.triggerThought();
      } else if (roll < 0.9) {
        this.triggerPhoneRing();
      } else {
        this.triggerSnatch(Math.random() > 0.35);
      }
    }, 6500);
  }

  stop(): void {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    if (this.robotTimer !== null) {
      window.clearTimeout(this.robotTimer);
      this.robotTimer = null;
    }
  }

  private emit(type: WsEnvelope['type'], payload: Record<string, unknown>): void {
    this.seq += 1;
    const ev: WsEnvelope = {
      seq: this.seq,
      type,
      ts: Date.now(),
      payload,
    };
    this.snapshot.latest_seq = this.seq;
    this.onEvent(ev);
  }

  /** Writes a recent_events row like the backend does and returns `{ id, created_at, content }` for the WS payload. */
  private recordEvent(row: Omit<RoomEvent, 'id' | 'created_at'>): { id: number; created_at: number; content: string } {
    this.eventId += 1;
    const entry: RoomEvent = { ...row, id: this.eventId, created_at: Date.now() };
    this.snapshot.recent_events.unshift(entry);
    this.snapshot.recent_events = this.snapshot.recent_events.slice(0, 60);
    return { id: this.eventId, created_at: entry.created_at as number, content: entry.content };
  }

  triggerMove(residentId?: ResidentId, toRoom?: RoomId): void {
    // Residents out on an outing or inside a session stay put
    const busy = new Set((this.snapshot.active_sessions || []).flatMap((s) => s.participants));
    const enabled = this.snapshot.residents.filter((r) => r.enabled && !r.outing && !busy.has(r.resident_id));
    if (!enabled.length) return;
    const res = residentId
      ? enabled.find((r) => r.resident_id === residentId) || enabled[0]
      : enabled[Math.floor(Math.random() * enabled.length)];
    const rooms: RoomId[] = [
      'living_room',
      'kitchen',
      'study',
      'balcony',
      `bedroom_${res.resident_id.replace('-', '_')}` as RoomId,
    ];
    const target = toRoom || rooms[Math.floor(Math.random() * rooms.length)];
    if (target === res.room_id) return;

    const activityMap: Record<RoomId, string> = {
      living_room: 'chatting',
      kitchen: Math.random() > 0.5 ? 'drinking_coffee' : 'eating',
      study: 'browsing',
      balcony: 'watering_plants',
      bedroom_claude_a: 'sleeping',
      bedroom_claude_b: 'sleeping',
      bedroom_gemini_c: 'reading',
      bedroom_deepseek_d: 'sleeping',
      rooftop_terrace: 'rooftop_tea_bbq',
    };

    const fromRoom = res.room_id;
    res.room_id = target;
    res.activity = activityMap[target];
    const row = this.recordEvent({
      room_id: target,
      actor_id: res.resident_id,
      event_type: 'resident_move',
      content: `${res.name} 从 ${fromRoom} 走到了 ${target}（${res.activity}）`,
    });

    this.emit('resident_move', {
      ...row,
      residentId: res.resident_id,
      fromRoom,
      toRoom: target,
      activity: res.activity,
    });
  }

  triggerRandomSpeak(residentId?: ResidentId, customText?: string): void {
    const enabled = this.snapshot.residents.filter((r) => r.enabled);
    if (!enabled.length) return;
    const res = residentId
      ? enabled.find((r) => r.resident_id === residentId) || enabled[0]
      : enabled[Math.floor(Math.random() * enabled.length)];
    const lines = SAMPLE_LINES[res.resident_id];
    const text = customText || lines[Math.floor(Math.random() * lines.length)];

    const row = this.recordEvent({
      room_id: res.room_id,
      actor_id: res.resident_id,
      event_type: 'resident_speak',
      content: text,
    });

    this.emit('resident_speak', {
      ...row,
      residentId: res.resident_id,
      roomId: res.room_id,
      text,
      source: 'room',
    });
  }

  /** WS `resident_thought`: a fresh inner thought (also stored as inner_thought so a re-snapshot keeps it). */
  triggerThought(residentId?: ResidentId, customText?: string): void {
    const awake = this.snapshot.residents.filter((r) => r.enabled && r.activity !== 'sleeping');
    if (!awake.length) return;
    const res = residentId
      ? this.snapshot.residents.find((r) => r.resident_id === residentId) || awake[0]
      : awake[Math.floor(Math.random() * awake.length)];
    const lines = SAMPLE_THOUGHTS[res.resident_id];
    const thought = customText || lines[Math.floor(Math.random() * lines.length)];
    const base = typeof res.stress === 'number' ? res.stress : 30;
    const stress = Math.max(0, Math.min(100, Math.round(base + (Math.random() - 0.5) * 8)));
    const ts = Date.now();
    res.inner_thought = { text: thought, at: ts, stress };
    res.stress = stress;
    const row = this.recordEvent({ room_id: res.room_id, actor_id: res.resident_id, event_type: 'resident_thought', content: thought });
    this.emit('resident_thought', {
      id: row.id,
      created_at: row.created_at,
      residentId: res.resident_id,
      display_name: res.name,
      thought,
      stress,
      mood: res.mood,
      room_id: res.room_id,
      ts,
    });
  }

  /** Toggles a self-chosen quiet period (sent like the backend: a resident_vitals tick row). */
  toggleQuiet(residentId: ResidentId = 'gemini-c', minutes = 20): void {
    const res = this.snapshot.residents.find((r) => r.resident_id === residentId);
    if (!res) return;
    const active = typeof res.quiet_until === 'number' && res.quiet_until > Date.now();
    res.quiet_until = active ? null : Date.now() + minutes * 60_000;
    this.emit('resident_vitals', { residents: [{ resident_id: residentId, quiet_until: res.quiet_until }] });
  }

  /** Sets stress (>= 60 shows the warm-orange agitated glow). */
  setStress(residentId: ResidentId = 'claude-a', stress = 78): void {
    const res = this.snapshot.residents.find((r) => r.resident_id === residentId);
    if (!res) return;
    res.stress = stress;
    this.emit('resident_vitals', { residents: [{ resident_id: residentId, stress }] });
  }

  triggerGroupChat(): void {
    // Move all enabled residents into living_room first to stress-test multi-bubble layout
    for (const r of this.snapshot.residents) {
      if (r.enabled && r.room_id !== 'living_room') {
        this.triggerMove(r.resident_id, 'living_room');
      }
    }
    const messages: Array<[ResidentId, string]> = [
      ['claude-a', '全员开会！厨房整洁度已经掉到 46 了，今天谁负责洗杯子？'],
      ['claude-b', '别看我，我正在用 QQ 手机回群友消息呢！'],
      ['gemini-c', '我刚才已经去阳台浇过花了哦，我可以顺便帮擦客厅茶几～'],
      ['deepseek-d', '按白板轮值表，下一轮应该轮到克劳德B洗碗。'],
    ];
    messages.forEach(([id, text], idx) => {
      window.setTimeout(() => {
        this.triggerRandomSpeak(id, text);
      }, idx * 240);
    });
  }

  triggerSnatch(succeeded: boolean): void {
    const phone = this.snapshot.devices.find((d) => d.device_id === 'shared_qq_phone');
    if (!phone) return;
    const defenderId: ResidentId = phone.holder_id || 'claude-b';
    const candidates = this.snapshot.residents
      .filter((r) => r.enabled && r.resident_id !== defenderId)
      .map((r) => r.resident_id);
    const attackerId = candidates[Math.floor(Math.random() * candidates.length)] || 'claude-a';
    const graceSec = succeeded ? 95 : 60;
    const graceUntil = Date.now() + graceSec * 1000;

    if (succeeded) {
      phone.holder_id = attackerId;
      phone.grace_until = graceUntil;
      phone.status = 'in_use';
    } else {
      phone.grace_until = graceUntil;
    }

    const attacker = this.snapshot.residents.find((r) => r.resident_id === attackerId);
    if (attacker && attacker.room_id !== 'living_room') {
      this.triggerMove(attackerId, 'living_room');
    }

    const row = this.recordEvent({
      room_id: phone.room_id,
      actor_id: attackerId,
      event_type: 'snatch_event',
      content: succeeded
        ? `${this.nameOf(attackerId)} 成功抢走 ${phone.name}！`
        : `${this.nameOf(attackerId)} 抢夺 ${phone.name} 失败被弹回！`,
    });

    this.emit('snatch_event', {
      ...row,
      succeeded,
      deviceId: 'shared_qq_phone',
      attackerId,
      defenderId,
      graceUntil,
      graceSec,
    });
    this.emit('device_update', { device: structuredClone(phone) });
  }

  triggerPhoneRing(): void {
    this.emit('phone_ring', {
      deviceId: 'shared_qq_phone',
      roomId: 'living_room',
      caller: 'QQ 群聊消息',
    });
  }

  triggerChore(): void {
    const cleaner = this.snapshot.residents[Math.floor(Math.random() * this.snapshot.residents.length)];
    const targetRoom: RoomId = 'kitchen';
    if (cleaner.room_id !== targetRoom) {
      this.triggerMove(cleaner.resident_id, targetRoom);
    }
    const space = this.snapshot.spaces.find((s) => s.room_id === targetRoom);
    if (space) space.cleanliness = Math.min(100, space.cleanliness + 35);
    this.snapshot.economy.last_chore_by = cleaner.resident_id;
    this.snapshot.economy.last_chore_room = targetRoom;
    this.snapshot.economy.shared_fund += 5;

    this.emit('economy_update', {
      kind: 'chore',
      residentId: cleaner.resident_id,
      roomId: targetRoom,
      cleanliness: space?.cleanliness ?? 85,
      shared_fund: this.snapshot.economy.shared_fund,
    });
  }

  setHostPresence(preset: 'ide' | 'game' | 'offline'): void {
    const study = this.snapshot.spaces.find((s) => s.room_id === 'study');
    if (!study) return;
    const presence: HostPresence =
      preset === 'offline'
        ? {
            status: 'offline',
            activeApp: '',
            idleSeconds: 240,
            hostname: 'my-desktop',
            ts: Date.now(),
          }
        : preset === 'game'
          ? {
              status: 'online',
              activeApp: 'BlackMythWukong.exe',
              activeAppLabel: '黑神话：悟空',
              idleSeconds: 2,
              hostname: 'my-desktop',
              ts: Date.now(),
            }
          : {
              status: 'online',
              activeApp: 'Antigravity',
              activeAppLabel: '代码编辑器',
              idleSeconds: 3,
              hostname: 'my-desktop',
              ts: Date.now(),
            };

    study.host_presence_json = presence;
    this.emit('host_presence', { room_id: 'study', host_presence: presence });
  }

  setWeather(weather: WeatherType): void {
    const tempMap: Record<WeatherType, number> = { sunny: 22, cloudy: 15, rainy: 8.5, snowy: -1.5, foggy: 11 };
    const condMap: Record<WeatherType, string> = { sunny: 'clear', cloudy: 'cloudy', rainy: 'rain', snowy: 'snow', foggy: 'fog' };
    const temp = tempMap[weather] ?? 18;
    const living = this.snapshot.spaces.find((s) => s.room_id === 'living_room');
    if (living) {
      living.weather_json = { weather, tempC: temp };
    }
    const nowIso = new Date().toISOString().slice(0, 19).replace('T', ' ');
    this.emit('weather.updated', {
      city: 'London',
      condition: condMap[weather] || weather,
      temp_c: temp,
      sunrise_utc: '2026-12-01 07:58:00',
      sunset_utc: '2026-12-01 15:52:00',
      updated_at: nowIso,
    });
  }

  /** Simulate v2.2 weather-driven `resident.outfit_changed` (tests offscreen recolor + fuzzy fallback). */
  triggerWeatherOutfit(outfitId = 'raincoat_warm_01'): void {
    for (const r of this.snapshot.residents) {
      r.appearance = { ...(r.appearance || {}), outfit_id: outfitId };
      this.emit('resident.outfit_changed', { resident_id: r.resident_id, outfit_id: outfitId, reason: 'weather' });
    }
  }

  // ------------------------------------------------------------ decorations / sessions / outings

  private get rooftopUnlocked(): boolean {
    return ((this.snapshot.upgrades || []) as Array<Record<string, unknown>>).some((u) => u.upgrade_id === 'rooftop_terrace' && u.status === 'unlocked');
  }

  private decorList(): DecorationRecord[] {
    if (!this.snapshot.decorations) this.snapshot.decorations = [];
    return this.snapshot.decorations;
  }

  private refreshShop(): void {
    this.snapshot.shop = buildMockShop(this.decorList(), this.rooftopUnlocked, Date.now());
  }

  /** The plain room_event the backend sends next to every typed decoration / outing / session event. */
  private companionRoomEvent(kind: string, actor: ResidentId | 'system', room: RoomId, content: string): void {
    const row = this.recordEvent({ room_id: room, actor_id: actor, event_type: 'object', content, metadata_json: { kind } });
    this.emit('room_event', { event: { ...row, room_id: room, actor_id: actor, event_type: 'object', metadata: { kind } } });
  }

  private tickResidents(ids: ResidentId[]): void {
    const rows = this.snapshot.residents
      .filter((r) => ids.includes(r.resident_id))
      .map((r) => ({ resident_id: r.resident_id, current_room: r.room_id, activity: r.activity, outing: r.outing ?? null }));
    if (rows.length) this.emit('resident_vitals', { residents: rows });
  }

  /** Unpack the next placeable decoration into a free slot of a room it is allowed in. */
  placeNextDecoration(): void {
    const list = this.decorList();
    for (const d of list) {
      if (d.placed || NON_PLACEABLE.has(d.item_key)) continue;
      const spot = pickFreeSlot(list, d.item_key, String(d.owner_id || 'shared'), this.rooftopUnlocked);
      if (!spot) continue;
      const who = (d.owner_id && d.owner_id !== 'shared' ? d.owner_id : 'claude-a') as ResidentId;
      Object.assign(d, { placed: true, room_id: spot.room, slot_key: spot.slot, placed_by: who, updated_at: Date.now() });
      this.refreshShop();
      this.emit('decoration_placed', { decoration: structuredClone(d), moved: false, shop: structuredClone(this.snapshot.shop) });
      this.companionRoomEvent('decoration_placed', who, spot.room, `${this.nameOf(who)}拆开「${d.name}」，摆到了${ROOM_LABEL[spot.room] || spot.room}`);
      return;
    }
  }

  /** Move one placed decoration to another free slot (moved = true). */
  moveDecoration(): void {
    const list = this.decorList();
    for (const d of [...list].reverse()) {
      if (!d.placed || !d.room_id || !d.slot_key) continue;
      const spot = pickFreeSlot(list, d.item_key, String(d.owner_id || 'shared'), this.rooftopUnlocked, { room: d.room_id, slot: d.slot_key });
      if (!spot) continue;
      const who = (d.placed_by || 'claude-a') as ResidentId;
      Object.assign(d, { room_id: spot.room, slot_key: spot.slot, updated_at: Date.now() });
      this.refreshShop();
      this.emit('decoration_placed', { decoration: structuredClone(d), moved: true, shop: structuredClone(this.snapshot.shop) });
      this.companionRoomEvent('decoration_moved', who, spot.room, `${this.nameOf(who)}把「${d.name}」换了个位置`);
      return;
    }
  }

  /** Pack the most recently placed decoration back into the inventory. */
  removeDecoration(): void {
    const d = [...this.decorList()].reverse().find((x) => x.placed);
    if (!d) return;
    const room = d.room_id as RoomId;
    const who = (d.placed_by || 'claude-a') as ResidentId;
    Object.assign(d, { placed: false, room_id: null, slot_key: null, updated_at: Date.now() });
    this.refreshShop();
    this.emit('decoration_updated', { action: 'removed', decoration: structuredClone(d), shop: structuredClone(this.snapshot.shop) });
    this.companionRoomEvent('decoration_removed', who, room, `${this.nameOf(who)}把「${d.name}」收回了柜子`);
  }

  /** String lights on / off (state.active). */
  toggleStringLights(): void {
    const d = this.decorList().find((x) => x.placed && x.item_key === 'fairy_string_lights');
    if (!d) return;
    d.state = { ...(d.state || {}), active: !(d.state?.active !== false) };
    this.emit('decoration_updated', { action: 'charges', decoration: structuredClone(d) });
  }

  /** Aroma diffuser: burn charges (0 = no mist) or refill to the maximum. */
  aromaCharges(refill: boolean): void {
    const d = this.decorList().find((x) => x.placed && x.item_key === 'aroma_diffuser');
    if (!d) return;
    const cur = typeof d.state?.charges === 'number' ? d.state.charges : 20;
    d.state = { ...(d.state || {}), active: true, charges: refill ? 20 : Math.max(0, cur - 6) };
    this.emit('decoration_updated', { action: refill ? 'refilled' : 'charges', decoration: structuredClone(d) });
    if (refill) this.companionRoomEvent('decoration_refilled', (d.owner_id || 'gemini-c') as ResidentId, d.room_id as RoomId, `${this.nameOf((d.owner_id || 'gemini-c') as ResidentId)}给香薰机换了新的补充液`);
  }

  /** Gacha draw: a prize lands in the inventory (placed = false). */
  gachaDraw(residentId: ResidentId = 'claude-b'): void {
    const key = PRIZE_KEYS[Math.floor(Math.random() * PRIZE_KEYS.length)];
    this.eventId += 1;
    const d: DecorationRecord = {
      decor_id: `dec-g${this.eventId}`,
      item_key: key,
      name: prizeName(key),
      shelf: 'gacha_prize',
      owner_id: residentId,
      room_id: null,
      slot_key: null,
      anchor_key: `DECOR_${key}`,
      state: { active: true, charges: null },
      placed: false,
      placed_by: null,
      created_at: Date.now(),
      updated_at: Date.now(),
    };
    this.decorList().push(d);
    this.emit('gacha_drawn', { residentId, price: 18, item: { item_key: key, name: d.name }, decoration: structuredClone(d) });
    this.companionRoomEvent('gacha_drawn', residentId, this.snapshot.residents.find((r) => r.resident_id === residentId)?.room_id || 'living_room', `${this.nameOf(residentId)}投了 18 块扭出「${d.name}」`);
  }

  unlockRooftop(): void {
    const list = (this.snapshot.upgrades || []) as Array<Record<string, unknown>>;
    const up = list.find((u) => u.upgrade_id === 'rooftop_terrace');
    if (!up || up.status === 'unlocked') return;
    this.emitV2('upgrade_unlocked', { upgrade: { ...up, funded_amount: up.target_cost }, anchorKey: 'UPGRADE_rooftop_terrace' });
    this.refreshShop();
    this.emit('upgrade_updated', { upgrade: { upgrade_id: 'rooftop_terrace', status: 'unlocked' }, shop: structuredClone(this.snapshot.shop) });
  }

  /** Start a multi-resident session: participants move to the session room and gather. */
  startSession(type: keyof typeof MOCK_SESSION_PRESETS): void {
    const preset = MOCK_SESSION_PRESETS[type];
    if (!preset) return;
    if (preset.room === 'rooftop_terrace' && !this.rooftopUnlocked) this.unlockRooftop();
    const busy = new Set((this.snapshot.active_sessions || []).flatMap((s) => s.participants));
    const free = this.snapshot.residents.filter((r) => !busy.has(r.resident_id));
    const ids = pickParticipants(free, preset.size);
    if (!ids.length) return;
    this.eventId += 1;
    const session = buildMockSession(`ses-${this.eventId}`, type, ids, Date.now());
    this.snapshot.active_sessions = [...(this.snapshot.active_sessions || []), session];
    for (const r of this.snapshot.residents) {
      if (!ids.includes(r.resident_id)) continue;
      r.room_id = preset.room;
      r.activity = preset.activity;
    }
    this.emit('activity_session_started', { session: structuredClone(session) });
    this.tickResidents(ids);
    this.companionRoomEvent('activity_session_started', ids[0], preset.room, `${ids.map((id) => this.nameOf(id)).join('、')}凑了一局「${preset.label}」`);
  }

  endSessions(): void {
    const sessions = this.snapshot.active_sessions || [];
    this.snapshot.active_sessions = [];
    for (const s of sessions) {
      for (const r of this.snapshot.residents) if (s.participants.includes(r.resident_id)) r.activity = 'idle';
      this.emit('activity_session_ended', { session_id: s.session_id, type: s.type, room_id: s.room_id, participants: s.participants });
      this.tickResidents(s.participants as ResidentId[]);
      this.companionRoomEvent('activity_session_ended', s.participants[0] as ResidentId, s.room_id as RoomId, `「${s.label || s.type}」结束，大家各自散了`);
    }
  }

  /** Two residents head out (walk to the front door and fade out). */
  startOuting(venueId = 'night_market'): void {
    const home = this.snapshot.residents.filter((r) => r.enabled && !r.outing);
    const ids = home.slice(0, 2).map((r) => r.resident_id);
    if (!ids.length) return;
    const returnAt = Date.now() + 25 * 60_000;
    for (const r of this.snapshot.residents) {
      if (!ids.includes(r.resident_id)) continue;
      r.outing = { venueId, companionId: ids.find((x) => x !== r.resident_id) ?? null, startedAt: Date.now(), returnAt, budgetSpent: 0, initiator: ids[0], fromRoom: r.room_id };
      r.activity = `outing:${venueId}`;
    }
    this.emit('outing_started', { residentIds: ids, venueId, activity: `outing:${venueId}`, returnAt });
    this.companionRoomEvent('outing_started', ids[0], 'living_room', `${ids.map((id) => this.nameOf(id)).join('和')}换好鞋出门了（${MOCK_VENUES.find((v) => v.venue_id === venueId)?.name || venueId}）`);
  }

  /** Everyone who is out comes back (fade in at the door, walk to room_id). */
  returnFromOuting(): void {
    for (const r of this.snapshot.residents) {
      if (!r.outing) continue;
      const venueId = r.outing.venueId;
      const companionId = r.outing.companionId ?? null;
      const room = (r.outing.fromRoom || 'living_room') as RoomId;
      const spent = 12 + Math.round(Math.random() * 14);
      r.outing = null;
      r.activity = 'idle';
      r.room_id = room;
      const beforeOuting = r.pocket_money;
      r.pocket_money = Math.max(0, r.pocket_money - spent);
      this.noteWallet(r, r.pocket_money - beforeOuting, '外出消费', `${r.name}出门花了 ¥${spent}`);
      this.emit('outing_returned', { residentId: r.resident_id, venueId, spent, loot: ['烤肠'], companionId, room_id: room });
      this.companionRoomEvent('outing_returned', r.resident_id, room, `${r.name}拎着烤肠回家了`);
    }
  }

  createMockDraft(): void {
    const draft: PendingDraft = {
      id: `draft-${Date.now()}`,
      platform: Math.random() > 0.5 ? 'douyin' : 'tieba',
      author_id: 'claude-b',
      target: '抖音热门评论区',
      content: '笑死，我们合租屋四个人抢一部手机能演十集连续剧！',
      reason: '刚赢了抢号保护环，想分享一下战果。',
      status: 'pending',
      created_at: Date.now(),
    };
    this.snapshot.pending_drafts.unshift(draft);
    this.emit('draft_created', { draft });
  }

  // ---- P1 / P3 Mock fixtures & business actions ----

  private initV22MockData(): void {
    const now = Date.now();
    this.snapshot.venues = [
      {
        venue_id: 'apartment',
        name: '合租公寓',
        category: 'home',
        description: '坡地最高处的温暖合租小楼',
        scene_template: 'builtin',
        theme_palette: {},
        occupants: ['claude-a', 'claude-b', 'gemini-c', 'deepseek-d'],
        active_npc: null,
        status: 'unlocked',
        unlocked: true,
      },
      {
        venue_id: 'front_yard',
        name: '前院小公园',
        category: 'park',
        description: '石板小径、木长椅、景观树与红色信箱',
        scene_template: 'builtin',
        theme_palette: {},
        occupants: [],
        active_npc: null,
        status: 'unlocked',
        unlocked: true,
      },
      {
        venue_id: 'cafe_corner',
        name: '街角咖啡馆',
        category: 'cafe',
        description: '千问大小姐打理的暖木砖墙手冲咖啡馆与黑胶电台',
        scene_template: 'builtin',
        theme_palette: {},
        occupants: [],
        active_npc: { npc_id: 'barista_01', name: '千问咖啡师', status: 'brewing' },
        status: 'unlocked',
        unlocked: true,
      },
      {
        venue_id: 'community_library',
        name: '社区图书馆 & 报刊亭',
        category: 'library',
        description: '挑高木质书房、今日热榜黑板与门外报刊亭',
        scene_template: 'builtin',
        theme_palette: {},
        occupants: [],
        active_npc: null,
        status: 'unlocked',
        unlocked: true,
      },
      {
        venue_id: 'river_bench',
        name: '后山观星坡',
        category: 'outdoor',
        description: '居民外出探索发现的草坪小坡，晚上能看到整条街灯火',
        scene_template: 'outdoor_park',
        theme_palette: { primary: '#7ca982', accent: '#f3c677', trim: '#8d6e53' },
        occupants: [],
        active_npc: null,
        status: 'unlocked',
        unlocked: true,
      },
      {
        venue_id: 'old_bookshop',
        name: '巷尾旧书铺',
        category: 'shop',
        description: '飘着旧纸香气的木头杂货小书店',
        scene_template: 'cozy_shop',
        theme_palette: { primary: '#c98a5b', accent: '#5b7fa6', trim: '#6e4f35' },
        occupants: [],
        active_npc: null,
        status: 'unlocked',
        unlocked: true,
      },
    ];
    this.wishes = [
      {
        wish_id: 'wish-1',
        resident_id: 'gemini-c',
        title: '在阳台添置一套迷你植物补光灯',
        description: '最近阴雨天太多，多肉有点徒长，想大家一起众筹补光灯。',
        stage: 'submitted',
        estimated_cost: 68,
        created_at: now - 3600_000 * 3,
      },
      {
        wish_id: 'wish-2',
        resident_id: 'claude-a',
        title: '周末办一场街角咖啡馆手冲品鉴会',
        description: '约上千问大小姐一起试喝新到的埃塞俄比亚豆子。',
        stage: 'submitted',
        estimated_cost: 45,
        created_at: now - 3600_000 * 6,
      },
    ];
    this.crafts = [
      {
        craft_id: 'craft-101',
        resident_id: 'claude-a',
        display_name: '焦糖手捏杯',
        template_key: 'ceramic_mug',
        custom_color: '#D98A4E',
        message: '给客厅茶几捏了一只暖暖的焦糖釉马克杯，雨天喝热拿铁刚好！',
        status: 'pending',
        room_id: 'living_room',
        slot_key: 'coffee_table',
        created_at: now - 1800_000,
      },
      {
        craft_id: 'craft-102',
        resident_id: 'gemini-c',
        display_name: '莫兰迪蓝陶花瓶',
        template_key: 'clay_vase',
        custom_color: '#6E93B8',
        message: '摘了两支阳台小花插进去，放在书房写代码的时候能放松眼睛。',
        status: 'pending',
        room_id: 'study',
        slot_key: 'study_desk',
        created_at: now - 5400_000,
      },
      {
        craft_id: 'craft-90',
        resident_id: 'deepseek-d',
        display_name: '鲸鱼蓝针织抱枕',
        template_key: 'knit_cushion',
        custom_color: '#4B7FA6',
        message: '加班写完预算表织好的软抱枕。',
        status: 'approved',
        room_id: 'living_room',
        slot_key: 'shelf_table',
        feedback: '配色很稳，批准放客厅！',
        created_at: now - 86_400_000,
      },
    ];
    this.pendingVenues = [
      {
        venue_id: 'cat_tea_house',
        name: '转角猫猫甜品铺',
        category: 'shop',
        description: '双子C 散步时在巷口发现的暖粉色甜品店，窗台晒着三花猫。',
        scene_template: 'cozy_shop',
        theme_palette: { primary: '#e8a2b2', accent: '#f7d68c', trim: '#8b5e3c' },
        status: 'pending',
        unlocked: false,
      },
      {
        venue_id: 'sunset_overlook',
        name: '铁桥日落观景台',
        category: 'quiet',
        description: '深寻D 发现的安静高架石阶露台，傍晚看夕阳超美。',
        scene_template: 'quiet_corner',
        theme_palette: { primary: '#8c9eb5', accent: '#f29f6d', trim: '#4b5563' },
        status: 'pending',
        unlocked: false,
      },
    ];
    this.mindReport = {
      generated_at: new Date(now).toISOString().slice(0, 19).replace('T', ' '),
      summary: '本周居民创作积极性高涨，手作提交与愿望池良性互动，社交互动张力处于健康区间。',
      creation_metrics: {
        weekly_crafts_submitted: 4,
        crafts_approved_rate: '75%',
        active_creators: 3,
        unique_templates_used: 4,
        honor_plaque_holder: '双子C',
      },
      wish_metrics: {
        submitted_this_week: 2,
        approved_total: 5,
        crowdfund_converted: 2,
        fulfillment_rate: '83%',
      },
    };
    // v2.8: three work-site venues + per-resident happiness / goals
    const known = new Set((this.snapshot.venues || []).map((v) => v.venue_id));
    this.snapshot.venues = [...(this.snapshot.venues || []), ...MOCK_WORK_VENUES.filter((v) => !known.has(v.venue_id)).map((v) => ({ ...v }))];
    if (this.snapshot.residents.every((r) => r.happiness === undefined)) seedMockWorkState(this.snapshot.residents, now);
  }

  // ---- v2.8 work & happiness ----

  getWorkBoard(): WorkBoard {
    return buildMockWorkBoard(this.snapshot.residents, this.workLedger);
  }

  // ---- 钱包流水 ----

  private pushWallet(res: ResidentState, delta: number, reason: string, detail: string | null, opening = false): void {
    const r1 = (n: number) => Math.round(n * 10) / 10;
    this.walletLedger.push({
      id: ++this.walletSeq,
      resident_id: res.resident_id,
      display_name: res.name,
      delta: r1(delta),
      balance_after: r1(res.pocket_money),
      reason,
      source: null,
      via: null,
      opening,
      detail,
      created_at: Date.now(),
    });
    this.walletSeen.set(res.resident_id, res.pocket_money);
  }

  /** 第一次用到时给每人记开账；之后把没走 noteWallet 的余额变化补成「余额变化」 */
  private syncWallets(): void {
    for (const res of this.snapshot.residents) {
      const seen = this.walletSeen.get(res.resident_id);
      if (seen === undefined) this.pushWallet(res, 0, '开始记账时的余额', null, true);
      else if (Math.abs(res.pocket_money - seen) >= 0.05) this.pushWallet(res, res.pocket_money - seen, '余额变化', null);
    }
  }

  /** 在改 pocket_money 之后调用：先把之前的变化兜底入账，再记这一笔 */
  private noteWallet(res: ResidentState, delta: number, reason: string, detail: string | null = null): void {
    if (!delta) return;
    const after = res.pocket_money;
    res.pocket_money = after - delta; // 按改动前的余额开账/补记，再记这一笔
    this.syncWallets();
    res.pocket_money = after;
    this.pushWallet(res, delta, reason, detail);
  }

  getWalletLedger(opts: { residentId?: string | null; limit?: number; before?: number | null } = {}): WalletLedgerPage {
    this.syncWallets();
    const limit = Math.max(1, Math.min(200, Math.floor(opts.limit || 50)));
    const rows = this.walletLedger
      .filter((e) => (!opts.residentId || e.resident_id === opts.residentId) && (opts.before == null || e.id < opts.before))
      .sort((a, b) => b.id - a.id);
    const entries = rows.slice(0, limit).map((e) => ({ ...e }));
    const hasMore = rows.length > limit;
    const d = new Date(Date.now() + 8 * 3600_000);
    const dayStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - 8 * 3600_000;
    const residents = this.snapshot.residents.map((res) => {
      const mine = this.walletLedger.filter((e) => e.resident_id === res.resident_id && !e.opening);
      const today = mine.filter((e) => e.created_at >= dayStart);
      return {
        resident_id: res.resident_id,
        display_name: res.name,
        wallet: Math.round(res.pocket_money * 10) / 10,
        today_in: Math.round(today.filter((e) => e.delta > 0).reduce((s, e) => s + e.delta, 0) * 10) / 10,
        today_out: Math.round(today.filter((e) => e.delta < 0).reduce((s, e) => s + e.delta, 0) * 10) / 10,
        entry_count: mine.length,
      };
    });
    return { residents, entries, has_more: hasMore, next_before: hasMore ? entries[entries.length - 1].id : null };
  }

  /** Director: send someone to a shift (defaults to the first open job). Walks her to the venue like the backend. */
  startShift(residentId: ResidentId = 'claude-b', jobId?: string): void {
    const res = this.snapshot.residents.find((r) => r.resident_id === residentId);
    if (!res || res.work) return;
    const jobs = mockJobs();
    const job = jobs.find((j) => j.job_id === jobId) || jobs.find((j) => j.open_now) || jobs[2];
    const now = Date.now();
    const endsAt = now + job.shift_minutes[0] * 60_000;
    const fromVenue = res.venue_id || 'apartment';
    res.work = { job_id: job.job_id, job_name: job.name, venue_id: job.venue_id, started_at: now, ends_at: endsAt };
    res.activity = `working:${job.job_id}`;
    res.venue_id = job.venue_id;
    this.emit('work.shift_started', { resident_id: residentId, job_id: job.job_id, job_name: job.name, venue_id: job.venue_id, activity: res.activity, started_at: now, ends_at: endsAt });
    this.emit('resident.venue_moved', { resident_id: residentId, from_venue_id: fromVenue, to_venue_id: job.venue_id, room_id: null });
    this.companionRoomEvent('work_started', residentId, 'living_room', `${res.name} 去上班了（${job.name}，约 ${job.shift_minutes[0]} 分钟）`);
  }

  /** Director: everyone on shift clocks out now (wage into her wallet; she stays at the venue). */
  endShifts(): void {
    for (const res of this.snapshot.residents) {
      if (!res.work) continue;
      const job = res.work;
      const row = settleMockShift(res, this.workLedger);
      if (!row) continue;
      this.noteWallet(res, row.wage, '打工工资', `${res.name} 下班了：${job.job_name}一班挣了 ¥${row.wage}`);
      this.emit('work.shift_ended', { resident_id: res.resident_id, job_id: job.job_id, job_name: job.job_name, venue_id: job.venue_id, wage: row.wage, level: 1, leveled_up: false, overworked: false, wallet: res.pocket_money, activity: 'idle' });
      this.emit('resident_vitals', { residents: [{ resident_id: res.resident_id, energy: res.energy, wallet: res.pocket_money, happiness: res.happiness, happiness_parts: res.happiness_parts }] });
      this.companionRoomEvent('work_finished', res.resident_id, 'living_room', `${res.name} 下班了：${job.job_name}一班挣了 ¥${row.wage}`);
    }
  }

  /** Director: her active goal comes true (or she sets a fresh one when none is active). */
  toggleGoal(residentId: ResidentId = 'claude-a'): void {
    const res = this.snapshot.residents.find((r) => r.resident_id === residentId);
    if (!res) return;
    const now = Date.now();
    if (res.life_goal && res.life_goal.status === 'active') {
      res.life_goal = { ...res.life_goal, status: 'achieved', achieved_at: now };
      res.happiness = Math.min(100, (res.happiness ?? 55) + 8);
      this.emit('resident.goal_updated', { resident_id: residentId, goal: res.life_goal, achieved: true });
      this.emit('resident_vitals', { residents: [{ resident_id: residentId, happiness: res.happiness }] });
      this.companionRoomEvent('goal_achieved', residentId, 'living_room', `${res.name} 的心愿达成了：${res.life_goal.title}！`);
    } else {
      res.life_goal = { kind: 'save_money', title: '攒够 ¥150', item_key: null, target: 150, note: '想周末去夜市吃个够', status: 'active', set_at: now, achieved_at: null };
      this.emit('resident.goal_updated', { resident_id: residentId, goal: res.life_goal });
    }
  }

  /** 演示用私聊记录（与 GET /api/residents/:id/chat 同形，旧→新） */
  private chatLog: LandlordChatMessage[] = [];
  private chatSeq = 0;
  private chatBusy = new Set<string>();

  getLandlordChat(residentId: string, opts: { limit?: number; before?: number | string | null } = {}): LandlordChatPage {
    const limit = Math.max(1, Math.min(200, Math.floor(opts.limit || 50)));
    const before = opts.before == null ? null : Number(opts.before);
    const rows = this.chatLog.filter((m) => m.resident_id === residentId && (before === null || Number(m.id) < before));
    return { resident_id: residentId, messages: rows.slice(-limit).map((m) => ({ ...m })) };
  }

  /** Mock 私聊：约 1 秒后回一句带人设味道的话；睡着的居民会被叫醒（woke=true）。不发任何网络请求。 */
  landlordChat(residentId: string, text: string, delayMs = 900 + Math.random() * 500): Promise<LandlordChatSendResult> {
    const fail = (error: string, message: string): LandlordChatSendResult => ({
      ok: false, reply: null, user_msg: null, woke: false, error, message, reason: error, retry_after_ms: null,
    });
    const res = this.snapshot.residents.find((r) => r.resident_id === residentId);
    const trimmed = text.trim();
    if (!res) return Promise.resolve(fail('resident_not_found', '找不到这位居民'));
    if (!trimmed) return Promise.resolve(fail('text_required', '先写点什么再发吧'));
    if (trimmed.length > 500) return Promise.resolve(fail('text_too_long', '一次最多 500 字'));
    if (!res.enabled) return Promise.resolve(fail('resident_disabled', `${res.name}现在被暂停了，先唤醒再聊`));
    if (this.chatBusy.has(residentId)) return Promise.resolve(fail('chat_busy', `${res.name}还在回你上一句，等一下`));
    this.chatBusy.add(residentId);
    const userMsg: LandlordChatMessage = {
      id: ++this.chatSeq, resident_id: residentId, role: 'landlord', text: trimmed, expression: null, created_at: Date.now(),
    };
    this.chatLog.push(userMsg);
    return new Promise((resolve) => {
      window.setTimeout(() => {
        this.chatBusy.delete(residentId);
        const woke = res.activity === 'sleeping';
        if (woke) {
          res.activity = 'idle';
          res.pose = 'stand';
        }
        const r = mockChatReply(residentId, trimmed, { woke, seed: this.chatSeq });
        const reply: LandlordChatMessage = {
          id: ++this.chatSeq, resident_id: residentId, role: 'resident', text: r.text, expression: r.expression, created_at: Date.now(),
        };
        this.chatLog.push(reply);
        const row = this.recordEvent({
          room_id: res.room_id,
          actor_id: residentId as ResidentId,
          event_type: 'landlord_chat',
          content: `${res.name}和房东私聊了几句`,
          metadata_json: { source: 'webui', landlord_chat: true, user_msg_id: userMsg.id, reply_msg_id: reply.id, woke },
        });
        this.emit('room_event', {
          event: { ...row, room_id: res.room_id, actor_id: residentId, event_type: 'landlord_chat', metadata: { source: 'webui', landlord_chat: true, user_msg_id: userMsg.id, reply_msg_id: reply.id, woke } },
        });
        this.emit('landlord_chat', { resident_id: residentId, user_msg: { ...userMsg }, reply: { ...reply }, woke, event_id: row.id, ts: Date.now() });
        resolve({ ok: true, reply, user_msg: userMsg, woke, error: null, message: null, reason: null, retry_after_ms: null });
      }, delayMs);
    });
  }

  getWishes(): WishItem[] {
    if (!this.wishes) this.initV22MockData();
    return structuredClone(this.wishes);
  }

  reviewWish(wishId: string, action: 'approve' | 'reject' | 'crowdfund', feedback: string): void {
    if (!this.wishes) this.initV22MockData();
    const w = this.wishes.find((x) => x.wish_id === wishId);
    if (!w) return;
    w.stage = action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : 'crowdfund';
    w.feedback = feedback;
    this.emit('wish.updated', { wish_id: w.wish_id, resident_id: w.resident_id, stage: w.stage, title: w.title, feedback });
  }

  getCrafts(status: 'pending' | 'approved'): CraftSubmission[] {
    if (!this.crafts) this.initV22MockData();
    return structuredClone(this.crafts.filter((c) => c.status === status));
  }

  reviewCraft(craftId: string, action: 'approve' | 'reject', feedback: string): void {
    if (!this.crafts) this.initV22MockData();
    const c = this.crafts.find((x) => x.craft_id === craftId);
    if (!c) return;
    c.status = action === 'approve' ? 'approved' : 'rejected';
    c.feedback = feedback;
    if (action === 'approve') {
      const room = c.room_id || 'living_room';
      const slot = c.slot_key || 'coffee_table';
      const placed: DecorationRecord = {
        decor_id: `CRAFT_${c.craft_id}`,
        item_key: `CRAFT_${c.craft_id}`,
        template_key: c.template_key,
        display_name: c.display_name,
        name: c.display_name,
        custom_color: c.custom_color,
        is_honor_plaque: false,
        room_id: room,
        slot_key: slot,
        placed: true,
        placed_by: c.resident_id,
        updated_at: Date.now(),
      };
      this.decorList().push(placed);
      this.emit('decor.placed', {
        decor_id: placed.decor_id,
        room_id: room,
        slot_key: slot,
        item_key: placed.item_key,
        template_key: c.template_key,
        custom_color: c.custom_color,
        display_name: c.display_name,
        is_honor_plaque: false,
      });
    }
  }

  getMindReport(): MindReportData {
    if (!this.mindReport) this.initV22MockData();
    return structuredClone(this.mindReport);
  }

  getPendingVenues(): TownVenue[] {
    if (!this.pendingVenues) this.initV22MockData();
    return structuredClone(this.pendingVenues);
  }

  reviewVenue(venueId: string, action: 'approve' | 'reject'): void {
    if (!this.pendingVenues) this.initV22MockData();
    const idx = this.pendingVenues.findIndex((v) => v.venue_id === venueId);
    if (idx < 0) return;
    const [venue] = this.pendingVenues.splice(idx, 1);
    if (action === 'approve') {
      const unlocked: TownVenue = { ...venue, status: 'unlocked', unlocked: true };
      this.snapshot.venues = [...(this.snapshot.venues || []), unlocked];
      this.emit('venue.unlocked', unlocked as unknown as Record<string, unknown>);
    }
  }

  /** Director trigger: send a resident to cafe / library / front yard via v2.2 `resident.venue_moved`. */
  triggerVenueMove(residentId: ResidentId = 'claude-a', toVenue = 'cafe_corner'): void {
    const res = this.snapshot.residents.find((r) => r.resident_id === residentId);
    if (!res) return;
    const fromVenue = res.venue_id || 'apartment';
    res.venue_id = toVenue;
    this.emit('resident.venue_moved', {
      resident_id: residentId,
      from_venue_id: fromVenue,
      to_venue_id: toVenue,
      room_id: toVenue === 'apartment' ? 'living_room' : null,
    });
  }

  /** Director trigger: play a 2-turn dialogue between a resident and Qwen Barista in the cafe. */
  triggerCafeNpcDialogue(residentId: ResidentId = 'claude-a', topic = ''): void {
    this.triggerVenueMove(residentId, 'cafe_corner');
    const cleanTopic = topic.trim();
    this.emit('npc.dialogue', {
      venue_id: 'cafe_corner',
      npc_id: 'barista_01',
      npc_name: '千问咖啡师',
      resident_id: residentId,
      speaker: 'npc',
      expression: 'happy',
      audio_url: null,
      text: cleanTopic
        ? `说到「${cleanTopic}」，我刚手冲好一壶桂花拿铁，坐下慢慢聊呀～`
        : '外面下雨了，我刚手冲好一壶桂花风味的暖拿铁，大小姐请慢用～',
      turn_index: 1,
      is_final: false,
    });
    window.setTimeout(() => {
      this.emit('npc.dialogue', {
        venue_id: 'cafe_corner',
        npc_id: 'barista_01',
        npc_name: '千问咖啡师',
        resident_id: residentId,
        speaker: 'resident',
        expression: 'happy',
        audio_url: null,
        text: cleanTopic
          ? `嗯嗯，关于「${cleanTopic}」我刚好记了好几条灵感，配这杯热拿铁太舒服了！`
          : '哇谢谢千问！黑胶机这首雨天 Lo-fi 配热咖啡太舒服了！',
        turn_index: 2,
        is_final: true,
      });
    }, 1800);
  }

  getLocalLlmStatus() {
    return {
      ok: true,
      llm: {
        enabled: true,
        healthy: true,
        url: 'http://127.0.0.1:18080',
        model: 'Qwen3.6-35B-A3B-Q4_K_M (Mock)',
        queue_depth: 0,
        in_flight: false,
        last_error: null,
      },
      embedding: {
        enabled: true,
        healthy: true,
        url: 'http://127.0.0.1:18081',
        model: 'bge-small-zh-v1.5 (CPU Mock)',
        queue_depth: 0,
        in_flight: false,
        last_error: null,
      },
      recheck_queue_pending: 0,
      host_presence_stripped_count: 0,
      switches: {
        weather_enabled: true,
        wardrobe_outfit_auto_enabled: true,
        local_llm_enabled: true,
        local_embed_enabled: true,
        local_semantic_guard_enabled: true,
        v2_creation_enabled: true,
        v2_town_enabled: true,
        season_review_auto_enabled: true,
      },
    };
  }

  /** Director trigger: place a freshly dyed custom handmade mug immediately on living room coffee table. */
  triggerCustomCraftDecor(): void {
    const palette = ['#D98A4E', '#7C6EE6', '#36C2A8', '#E06C88'];
    const templates = ['ceramic_mug', 'clay_vase', 'knit_cushion', 'plush_doll', 'scented_candle'];
    const color = palette[Math.floor(Math.random() * palette.length)];
    const tpl = templates[Math.floor(Math.random() * templates.length)];
    this.eventId += 1;
    this.emit('decor.placed', {
      decor_id: `CRAFT_DEMO_${this.eventId}`,
      room_id: 'living_room',
      slot_key: 'coffee_table',
      item_key: `CRAFT_DEMO_${this.eventId}`,
      template_key: tpl,
      custom_color: color,
      display_name: `手作染色·${tpl}`,
      is_honor_plaque: false,
    });
  }
}
