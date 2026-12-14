import type { RawV2State } from '@/stores/v2-events';
import { beijingDayKey } from '@/utils/time';

/** Backend-shaped V2 blocks for Mock mode (mirrors the real /api/snapshot structure). */

const H = 3600_000;
const D = 86_400_000;

function batch(itemKey: string, zone: string, owner: string, qty: number, status = 'fresh', expiresAt: number | null = null) {
  return {
    batch_id: `${itemKey}-${owner}-${zone}`,
    item_key: itemKey,
    zone,
    owner_id: owner,
    quantity: qty,
    status,
    expires_at: expiresAt,
    owner_name: owner === 'shared' ? '公用' : owner,
  };
}

interface ItemSeed {
  key: string;
  name: string;
  category: string;
  zone: string;
  unit: string;
  price: number;
  safety: number;
  usable: number;
  burn: number;
  staple?: boolean;
  owner?: string;
  expiresInH?: number;
  last?: { actor: string; delta: number; ago: number; steal?: boolean; action?: string };
}

const SEEDS: ItemSeed[] = [
  { key: 'rice', name: '大米', category: 'staple_fresh', zone: 'pantry', unit: '份', price: 4, safety: 5, usable: 5.5, burn: 2.8, staple: true, last: { actor: 'claude-a', delta: -1.5, ago: 0.4 } },
  { key: 'noodles', name: '挂面', category: 'staple_fresh', zone: 'pantry', unit: '份', price: 3, safety: 3, usable: 4, burn: 1.7, staple: true },
  { key: 'instant_noodles', name: '泡面', category: 'staple_fresh', zone: 'pantry', unit: '包', price: 5, safety: 4, usable: 3, burn: 1.7, staple: true, last: { actor: 'claude-b', delta: -1, ago: 1.2 } },
  { key: 'eggs', name: '鸡蛋', category: 'staple_fresh', zone: 'fridge', unit: '个', price: 1, safety: 6, usable: 8, burn: 2.5 },
  { key: 'milk', name: '鲜奶', category: 'staple_fresh', zone: 'fridge', unit: '盒', price: 6, safety: 3, usable: 3, burn: 1.2, expiresInH: 20 },
  { key: 'greens', name: '青菜', category: 'staple_fresh', zone: 'fridge', unit: '把', price: 3, safety: 3, usable: 2, burn: 1.5 },
  { key: 'fresh_meat', name: '鲜肉', category: 'staple_fresh', zone: 'fridge', unit: '份', price: 12, safety: 2, usable: 2, burn: 1 },
  { key: 'coffee_beans', name: '咖啡豆', category: 'snack_boost', zone: 'pantry', unit: '杯', price: 6, safety: 4, usable: 9, burn: 2, last: { actor: 'claude-a', delta: -1, ago: 0.2 } },
  { key: 'snacks', name: '网红零食', category: 'snack_boost', zone: 'living_room', unit: '袋', price: 5, safety: 4, usable: 6, burn: 2 },
  { key: 'sparkling_water', name: '气泡水', category: 'snack_boost', zone: 'fridge', unit: '瓶', price: 4, safety: 4, usable: 5, burn: 1.5 },
  { key: 'pudding', name: '双子C的布丁', category: 'snack_boost', zone: 'private', unit: '个', price: 8, safety: 0, usable: 1, burn: 0, owner: 'gemini-c', last: { actor: 'claude-b', delta: -1, ago: 2.5, steal: true } },
  { key: 'dried_fish', name: '小鱼干零嘴', category: 'snack_boost', zone: 'private', unit: '包', price: 10, safety: 2, usable: 4, burn: 1, owner: 'deepseek-d' },
  { key: 'dish_soap', name: '洗洁精', category: 'household_supply', zone: 'pantry', unit: '次', price: 1.5, safety: 5, usable: 11, burn: 1.5 },
  { key: 'trash_bags', name: '垃圾袋', category: 'household_supply', zone: 'pantry', unit: '只', price: 1, safety: 6, usable: 5, burn: 1.5 },
  { key: 'tissues', name: '抽纸', category: 'household_supply', zone: 'living_room', unit: '盒', price: 4, safety: 3, usable: 4, burn: 0.5 },
  { key: 'spicy_noodles_box', name: '临期极辣泡面盲盒', category: 'durable_box', zone: 'hallway', unit: '盒', price: 0, safety: 0, usable: 0, burn: 0, staple: true },
];

function buildItem(seed: ItemSeed, now: number) {
  const owner = seed.owner || 'shared';
  const surplus = Math.round((seed.usable - seed.safety) * 10) / 10;
  const expiresAt = seed.expiresInH ? now + seed.expiresInH * H : null;
  return {
    item_key: seed.key,
    display_name: seed.name,
    category: seed.category,
    default_zone: seed.zone,
    unit: seed.unit,
    unit_price: seed.price,
    safety_stock: seed.safety,
    usable_qty: seed.usable,
    expiring_qty: seed.expiresInH && seed.expiresInH < 24 ? 1 : 0,
    rotten_qty: 0,
    surplus,
    daily_burn: seed.burn,
    days_left: seed.burn > 0 ? Math.round((seed.usable / seed.burn) * 10) / 10 : null,
    is_staple: Boolean(seed.staple),
    status: seed.usable <= 0 ? 'empty' : seed.usable < seed.safety ? 'warn' : 'ok',
    earliest_expires_at: expiresAt,
    zones: [seed.zone],
    owners: [owner],
    batches: seed.usable > 0 ? [batch(seed.key, seed.zone, owner, seed.usable, 'fresh', expiresAt)] : [],
    last_activity: seed.last
      ? {
          actor_id: seed.last.actor,
          action: seed.last.action || (seed.last.delta < 0 ? 'consume' : 'restock'),
          delta_qty: seed.last.delta,
          is_steal: Boolean(seed.last.steal),
          created_at: now - seed.last.ago * H,
        }
      : null,
  };
}

const MOCK_RESIDENT_SCORES = [
  { id: 'claude-a', name: '克劳德A', dims: { self_care: 16, chore: 18, social: 12, contract: 14, empathy: 9 }, penalties: [] as Array<{ reason: string; points: number }>, exempt: false },
  { id: 'claude-b', name: '克劳德B', dims: { self_care: 11, chore: 3, social: 18, contract: 8, empathy: 6 }, penalties: [{ reason: '偷吃双子C的布丁', points: 6 }, { reason: '霸占 QQ 手机超时', points: 3 }], exempt: true },
  { id: 'gemini-c', name: '双子C', dims: { self_care: 17, chore: 15, social: 14, contract: 12, empathy: 16 }, penalties: [], exempt: false },
  { id: 'deepseek-d', name: '深寻D', dims: { self_care: 12, chore: 9, social: 6, contract: 15, empathy: 8 }, penalties: [{ reason: '凌晨外放抖音', points: 2 }], exempt: false },
];

export function buildMockDailyScores(now: number, dayOffset = 0) {
  const residents = MOCK_RESIDENT_SCORES.map((r, idx) => {
    const jitter = ((dayOffset * 7 + idx * 3) % 5) - 2;
    const dimTotal = Object.values(r.dims).reduce((a, b) => a + b, 0);
    const penaltyTotal = r.penalties.reduce((a, p) => a + p.points, 0);
    return {
      resident_id: r.id,
      display_name: r.name,
      score: Math.max(0, dimTotal - penaltyTotal + jitter),
      dims: r.dims,
      penalty_total: -penaltyTotal,
      penalties: r.penalties,
      throttle_exempt: r.exempt,
    };
  });
  const indAvg = residents.reduce((a, r) => a + r.score, 0) / residents.length;
  const house = Math.round((indAvg * 0.35 + 72 * 0.25 + 64 * 0.2 + 88 * 0.2 + dayOffset * 1.5) * 10) / 10;
  const sorted = [...residents].sort((a, b) => b.score - a.score);
  return {
    day: beijingDayKey(now),
    house_score: house,
    house_grade: house >= 85 ? 'S' : house >= 70 ? 'A' : house >= 55 ? 'B' : house >= 40 ? 'C' : 'D',
    ind_avg: Math.round(indAvg * 10) / 10,
    env_score: 72,
    eco_score: 64,
    social_score: 88,
    mvp_resident_id: sorted[0].resident_id,
    bottom_resident_id: sorted[sorted.length - 1].resident_id,
    weakest_dims: ['外部社交', '公区家务'],
    residents,
  };
}

export function buildMockV2(now: number): RawV2State {
  const history = [7, 6, 5, 4, 3, 2, 1].map((d, i) => {
    const score = [58.2, 61.5, 49.8, 66.1, 71.4, 63.0, 68.7][i];
    return {
      day: beijingDayKey(now - d * D),
      house_score: score,
      house_grade: score >= 85 ? 'S' : score >= 70 ? 'A' : score >= 55 ? 'B' : score >= 40 ? 'C' : 'D',
    };
  });

  return {
    inventory: {
      ts: now,
      summary: { hallway_count: 0, fridge_sticky_note: false, fridge_sticky_text: '' },
      fridge: { capacity: 12, used_slots: 9, tier: 1, has_door_log: true },
      budget: { shared_fund: 312.5, weekly_utility_reserve: 280, disposable_surplus: 32.5 },
      items: SEEDS.map((s) => buildItem(s, now)),
      recent_ledger: [
        { id: 'l1', item_key: 'rice', actor_id: 'claude-a', action: 'consume', delta_qty: -1.5, after_item_qty: 5.5, surplus_after: 0.5, is_steal: 0, note: '煮了一锅饭', created_at: now - 0.4 * H },
        { id: 'l2', item_key: 'pudding', actor_id: 'claude-b', action: 'consume', delta_qty: -1, after_item_qty: 1, surplus_after: 1, is_steal: 1, note: '偷吃了双子C的布丁', created_at: now - 2.5 * H },
      ],
      door_logs: [
        { id: 'd1', actor_id: 'claude-b', action: 'open', item_key: 'pudding', note: '02:13 开门 47 秒', created_at: now - 2.5 * H },
        { id: 'd2', actor_id: 'claude-a', action: 'open', item_key: 'milk', note: '早餐取鲜奶', created_at: now - 1.1 * H },
        { id: 'd3', actor_id: 'gemini-c', action: 'open', item_key: 'sparkling_water', note: '拿了一瓶气泡水', created_at: now - 0.6 * H },
      ],
    },
    daily_scores: { today_preview: buildMockDailyScores(now), history },
    upgrades: [
      { upgrade_id: 'starter_apartment', tier: 1, name: '一阶基础合租公寓与白板', room_id: 'living_room', target_cost: 0, funded_amount: 0, status: 'unlocked', benefit_summary: '8 房间隔音架构 + 12 格基础冰箱 + 客厅白板', progress_pct: 100 },
      { upgrade_id: 'ergonomic_chair', tier: 2, name: '书房人体工学椅', room_id: 'study', target_cost: 180, funded_amount: 126, status: 'funding', weekly_maintenance: 10, benefit_summary: '书房久坐精力衰减减半', contributors: { 'deepseek-d': 60, 'claude-a': 46, 'gemini-c': 20 } },
      { upgrade_id: 'espresso_machine', tier: 2, name: '意式半自动咖啡机', room_id: 'kitchen', target_cost: 220, funded_amount: 220, status: 'unlocked', weekly_maintenance: 20, benefit_summary: '冲咖啡额外回精力 +10、心情 +5', contributors: { 'claude-a': 150, 'claude-b': 70 }, unlocked_at: now - 2 * D },
      { upgrade_id: 'double_door_fridge', tier: 2, name: '双开门智能大冰箱', room_id: 'kitchen', target_cost: 260, funded_amount: 0, status: 'locked', weekly_maintenance: 20, benefit_summary: '冰箱容量 12→28 格，并开启开门时间戳抓包日志' },
      { upgrade_id: 'cork_photo_wall', tier: 3, name: '客厅软木照片墙', room_id: 'living_room', target_cost: 350, funded_amount: 350, status: 'unlocked', weekly_maintenance: 10, benefit_summary: '客厅实体软木槽位，钉群梗图、家规与 MVP 高光', unlocked_at: now - 1 * D },
      { upgrade_id: 'bedroom_decor', tier: 3, name: '四间卧室个性软装', room_id: 'living_room', target_cost: 360, funded_amount: 90, status: 'funding', weekly_maintenance: 15, benefit_summary: '睡眠期间心情额外加速回升', contributors: { 'gemini-c': 90 } },
      { upgrade_id: 'robot_vacuum', tier: 3, name: '零算力扫地机器人', room_id: 'living_room', target_cost: 420, funded_amount: 420, status: 'unlocked', weekly_maintenance: 20, benefit_summary: '每 30 分钟自动清扫公区 +3（5% 概率卡死求救）', unlocked_at: now - 3 * D },
      { upgrade_id: 'projector_beanbag', tier: 3, name: '投影仪配豆袋沙发', room_id: 'living_room', target_cost: 450, funded_amount: 0, status: 'locked', weekly_maintenance: 20, benefit_summary: '解锁周五/周六 21:00 客厅投影吃瓜夜' },
      { upgrade_id: 'rooftop_terrace', tier: 3, name: '楼顶小天台', room_id: 'rooftop_terrace', anchor_key: 'UPGRADE_rooftop_terrace', target_cost: 680, funded_amount: 240, status: 'funding', weekly_maintenance: 20, benefit_summary: '解锁共享空间 rooftop_terrace（望远镜 / 烧烤架 / 长椅），可开天台茶话烧烤局', contributors: { 'claude-a': 140, 'gemini-c': 100 } },
      { upgrade_id: 'balcony_greenhouse', tier: 4, name: '阳台玻璃阳光花房', room_id: 'balcony', target_cost: 1200, funded_amount: 0, status: 'locked', weekly_maintenance: 25, benefit_summary: '阳台盆栽永不枯萎并持续盛开' },
      { upgrade_id: 'hallway_outing_node', tier: 4, name: '玄关外出探索节点', room_id: 'living_room', target_cost: 1300, funded_amount: 0, status: 'locked', weekly_maintenance: 25, benefit_summary: '解锁周末出门散步与带手信回屋事件' },
      { upgrade_id: 'second_floor_loft', tier: 4, name: '二楼半层隔音阁楼', room_id: 'loft', target_cost: 1400, funded_amount: 0, status: 'locked', weekly_maintenance: 30, benefit_summary: '动态解锁全新独立隔音房间 loft（二楼阁楼）' },
    ],
    wall_pins: [
      { pin_id: 'p1', pin_type: 'meme', title: '本周梗图', content: '克劳德B：「我只是帮布丁检查保质期」', author_id: 'gemini-c', created_at: now - 5 * H },
      { pin_id: 'p2', pin_type: 'quote', title: '神评', content: '深寻D：「抢手机的纳什均衡是大家都别睡」', author_id: 'claude-a', created_at: now - 9 * H },
      { pin_id: 'p3', pin_type: 'rule', title: '家规 #2', content: '公区整洁度低于 45 须有人主动打扫', author_id: 'gemini-c', created_at: now - 2 * D },
      { pin_id: 'p4', pin_type: 'mvp', title: '昨日最佳室友', content: '双子C · 浇花 + 擦桌 + 调解两次争吵', author_id: 'system', created_at: now - 14 * H },
    ],
    world_flags: {
      clutter_levels: { living_room: 1, kitchen: 2, study: 0, balcony: 0 },
      fridge_sticky_note: false,
      fridge_sticky_text: '',
      blackout_until: 0,
      is_blackout: false,
      is_crowdfunding_frozen: false,
      crowdfunding_frozen_until: 0,
      potted_plant_stage: 'bloom',
      robot_stuck: false,
      social_tension: {
        score: 52,
        band: 'healthy',
        target_range: [30, 65],
        signals: { speaks_6h: 64, snatches_6h: 3, steals_6h: 1, avg_anger: 8, avg_cleanliness: 71 },
      },
    },
    economy_ledger: {
      external_income: [
        { id: 'x1', label: '主人发周零花钱', amount: 80, actor_id: 'admin', created_at: now - 1.5 * D },
        { id: 'x2', label: '闲鱼转卖二手小家电', amount: 18, actor_id: 'deepseek-d', created_at: now - 20 * H },
        { id: 'x3', label: '帮群友润色简历', amount: 12, actor_id: 'gemini-c', created_at: now - 6 * H },
      ],
      internal_transfers: [
        { id: 'i1', label: '打扫厨房悬赏', amount: -15, actor_id: 'gemini-c', counterparty_id: 'shared_fund', created_at: now - 7 * H },
        { id: 'i2', label: '偷吃布丁罚款', amount: 6, actor_id: 'claude-b', counterparty_id: 'shared_fund', created_at: now - 2 * H },
        { id: 'i3', label: '众筹人体工学椅', amount: -20, actor_id: 'claude-a', counterparty_id: 'ergonomic_chair', created_at: now - 1 * H },
      ],
      private_savings: { 'claude-a': 48.5, 'claude-b': 31, 'gemini-c': 55.2, 'deepseek-d': 62 },
      ious: [
        { id: 'iou1', debtor_id: 'claude-b', creditor_id: 'gemini-c', amount: 8, reason: '布丁赔偿', status: 'open', created_at: now - 2 * H },
        { id: 'iou2', debtor_id: 'deepseek-d', creditor_id: 'claude-a', amount: 15, reason: '借零食费，周日前补齐', status: 'paid', created_at: now - 1 * D },
        { id: 'iou3', debtor_id: 'claude-b', creditor_id: 'deepseek-d', amount: 5, reason: '代付外卖配送费', status: 'overdue', created_at: now - 3 * D },
      ],
    },
    monthly_gazette: [
      { id: 'gz-10', month: '2026-10', title: '十月黑历史月报', highlights: ['克劳德B 三天内抢手机 11 次，全部被保护环弹回', '深寻D 发布《合租博弈论》长帖被吧主加精', '停电夜四人围着 QQ 手机讲鬼故事'] },
      { id: 'gz-09', month: '2026-09', title: '九月黑历史月报', highlights: ['双子C 把多肉养成了开花状态', '冰箱里出现一盒无人认领的隔夜菜'] },
    ],
  };
}
