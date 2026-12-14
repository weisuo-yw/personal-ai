import { bjDate } from './v27-normalize';
import type {
  ClerkLine,
  ClerkPreviewRequest,
  DirectorEvent,
  DirectorKind,
  GeminiStatus,
  SidecarFailure,
  SidecarOutcome,
  VisionIngestRequest,
  VisionRecord,
  WorldDigest,
} from './v27-types';

/**
 * v2.7 Gemini 旁路 mock：形状与真实后端 `src/gemini/*.mjs` 的输出一致（字段名、嵌套、时间戳都是 epoch ms）。
 * 只用于离线开发 / MockDirectorPanel，不发任何网络请求。
 */

const H = 3600_000;

export function mockGeminiStatus(now = Date.now()): GeminiStatus {
  return {
    enabled: true,
    disabled_reason: null,
    key_source: 'GEMINI_SIDECAR_API_KEY',
    models: { fast: 'gemini-4-hydrogen', batch: 'gemini-4-hydrogen', clerk: 'gemini-3.5-flash-lite' },
    timeout_ms: 15000,
    day: bjDate(now),
    daily_cap: 200,
    used_today: 17,
    remaining_today: 183,
    today_by_status: { ok: 15, filtered: 1, error: 1 },
    breaker: { open: false, open_until: null, consecutive_failures: 0, last_error: null },
    last_by_module: {
      vision: { status: 'ok', reason: null, at: now - 2 * H },
      digest: { status: 'ok', reason: null, at: now - 7 * H },
      director: { status: 'ok', reason: null, at: now - 40 * 60_000 },
      clerk: null,
    },
    director: {
      dry_run: true,
      interval_ms: H,
      active_hours_bj: [8, 24],
      last_run_at: now - 40 * 60_000,
      next_run_at: now + 20 * 60_000,
      last_result: { ok: true, status: 'dry_run', reason: null, event_id: 3 },
    },
    digest: {
      auto_after_bj_hour: 4,
      latest_date: bjDate(now, -1),
      last_result: { at: now - 7 * H, ok: true, status: 'ok', reason: null, date: bjDate(now, -1) },
    },
    busy: [],
  };
}

const DIGEST_SAMPLES: Array<Pick<WorldDigest, 'headline' | 'summary' | 'highlights' | 'resident_diaries' | 'tags'>> = [
  {
    headline: '冰箱酸奶之争和平落幕，晚上四人凑了一局桌游',
    summary:
      '早上厨房为最后一盒草莓酸奶僵持了一阵，双子C带回热拿铁后气氛缓和。下午深寻D整理了采购清单，克劳德A在客厅贴了新照片。晚上大家在餐桌开了一局桌游，屋里一直挺整洁。',
    highlights: [
      { time: '08:12', text: '克劳德B发现最后一盒草莓酸奶不见了' },
      { time: '09:40', text: '双子C从咖啡馆带回四杯热拿铁' },
      { time: '15:05', text: '深寻D把本周采购清单贴上了冰箱' },
      { time: '20:30', text: '四人在餐桌开了一局桌游' },
    ],
    resident_diaries: [
      { resident_id: 'claude-a', display_name: '克劳德A', text: '下午光线很好，给客厅拍了一张照片贴上墙。' },
      { resident_id: 'claude-b', display_name: '克劳德B', text: '酸奶的事算了，拿铁挺好喝的。' },
      { resident_id: 'gemini-c', display_name: '双子C', text: '顺路买了咖啡，早上的小别扭就这么过去了。' },
      { resident_id: 'deepseek-d', display_name: '深寻D', text: '清单列好了，桌游赢了两局，今天不错。' },
    ],
    tags: ['冰箱', '咖啡', '桌游'],
  },
  {
    headline: '雨天宅家日：图书馆新增两条咖啡豆笔记',
    summary: '一整天都在下雨，大家基本没出门。克劳德A和深寻D在图书馆查资料，双子C在客厅听歌，晚饭是大家一起煮的面。',
    highlights: [
      { time: '10:20', text: '克劳德A在图书馆记下咖啡豆烘焙度笔记' },
      { time: '18:45', text: '四人一起煮了一锅番茄面' },
    ],
    resident_diaries: [
      { resident_id: 'claude-a', display_name: '克劳德A', text: '雨天适合看书，笔记又多了两条。' },
      { resident_id: 'gemini-c', display_name: '双子C', text: '雨声配歌单，刚刚好。' },
    ],
    tags: ['雨天', '图书馆'],
  },
];

export function mockDigest(date: string, now = Date.now(), sample = 0): WorldDigest {
  const s = DIGEST_SAMPLES[sample % DIGEST_SAMPLES.length];
  const speak: Record<string, number> = {};
  for (const d of s.resident_diaries) speak[d.resident_id] = 6 + d.text.length % 9;
  const total = 40 + s.highlights.length * 7;
  return {
    date,
    ...s,
    highlights: s.highlights.map((h) => ({ ...h })),
    resident_diaries: s.resident_diaries.map((d) => ({ ...d })),
    tags: [...s.tags],
    stats: { total, by_type: { speak: total - 18, move: 12, object: 6 }, speak_by_resident: speak },
    event_count: total,
    model: 'gemini-4-hydrogen',
    log_id: 100 + sample,
    created_at: now,
    updated_at: now,
  };
}

/** 最近 3 天的日报，新→旧 */
export function mockDigestList(now = Date.now()): WorldDigest[] {
  return [1, 2, 3].map((d, i) => mockDigest(bjDate(now, -d), now - (d * 24 - 4) * H, i));
}

const fail = (http: number, status: SidecarFailure['status'], reason: string, message: string): { ok: false; error: SidecarFailure } => ({
  ok: false,
  error: { http, status, reason, message },
});

export function mockRunDigest(
  existing: WorldDigest[],
  date?: string,
  force = false,
  now = Date.now(),
): SidecarOutcome<{ digest: WorldDigest | null; cached: boolean }> {
  const day = date || bjDate(now, -1);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return fail(400, 'rejected', 'bad_date', '日期格式不对');
  if (day > bjDate(now)) return fail(503, 'skipped', 'no_events', '这一天没有可写的记录');
  const hit = existing.find((d) => d.date === day);
  if (hit && !force) return { ok: true, data: { digest: hit, cached: true } };
  return { ok: true, data: { digest: mockDigest(day, now, Number(day.slice(-1)) % DIGEST_SAMPLES.length), cached: false } };
}

const RESIDENTS = new Set(['claude-a', 'claude-b', 'gemini-c', 'deepseek-d']);
/** 自增 id：同一秒内连投两张也不会撞号（mockVisionRecent 里的样本是 41） */
let mockVisionSeq = 1000;
const REDLINE_TEST = /(测试红线|违禁)/;

/** 校验顺序与后端 validateVisionInput / ingestVision 一致 */
export function mockVisionIngest(req: VisionIngestRequest, status: GeminiStatus | null, now = Date.now()): SidecarOutcome<VisionRecord | null> {
  const b64 = (req.image_base64 || '').replace(/^data:[^;]+;base64,/, '');
  if (!b64) return fail(400, 'rejected', 'missing_image', '还没有选择图片');
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(req.mime_type)) {
    return fail(400, 'rejected', 'unsupported_mime_type', '不支持的图片格式（仅 PNG / JPEG / WebP）');
  }
  if ((b64.length * 3) / 4 > 2.5 * 1024 * 1024) return fail(400, 'rejected', 'image_too_large', '图片超过 2.5MB，请压缩后再传');
  const uploader = req.uploader || 'landlord';
  if (uploader !== 'landlord' && !RESIDENTS.has(uploader)) return fail(400, 'rejected', 'bad_uploader', '上传者无效');
  const caption = (req.caption || '').trim();
  if ([...caption].length > 100) return fail(400, 'rejected', 'caption_too_long', '附言超过 100 字');
  if (caption && REDLINE_TEST.test(caption)) return fail(422, 'filtered', 'input_redline', '输入含敏感内容，已拦截');
  if (status?.breaker.open) return fail(503, 'skipped', 'breaker_open', '连续失败，已暂停 10 分钟');
  if (status && status.remaining_today <= 0) return fail(503, 'skipped', 'daily_cap', '今日额度已用完');
  if (caption.includes('不宜')) return fail(422, 'filtered', 'model_unsafe', '该图片未通过内容检查，已丢弃');
  const capture = req.source === 'webui_capture';
  return {
    ok: true,
    data: {
      vision_id: ++mockVisionSeq,
      at: now,
      uploader,
      caption,
      source: req.source || 'webui_upload',
      mime_type: req.mime_type,
      bytes: Math.floor((b64.length * 3) / 4),
      model: 'gemini-4-hydrogen',
      result: capture
        ? {
            description: '公寓客厅的俯视画面，暖色灯光下沙发和餐桌摆放整齐。',
            scene: 'room',
            tags: ['客厅', '暖光', '整洁'],
            mood: '温馨',
            detected_items: [{ item_key: 'moss_cushion', name: '苔绿针织抱枕' }],
          }
        : {
            description: caption ? `一张生活照片，附言提到「${caption.slice(0, 20)}」。` : '一张日常生活照片，画面明亮。',
            scene: 'object',
            tags: ['日常', '生活'],
            mood: '轻松',
            detected_items: [{ item_key: 'cat_paw_mug', name: '猫爪马克杯' }],
          },
    },
  };
}

export function mockVisionRecent(now = Date.now()): VisionRecord[] {
  return [
    {
      vision_id: 41,
      at: now - 2 * H,
      uploader: 'landlord',
      caption: '阳台的多肉',
      source: 'webui_upload',
      mime_type: 'image/jpeg',
      bytes: 182_344,
      model: 'gemini-4-hydrogen',
      result: {
        description: '阳台栏杆上摆着三盆多肉，阳光照在叶片上。',
        scene: 'outdoor',
        tags: ['阳台', '植物'],
        mood: '惬意',
        detected_items: [],
      },
    },
  ];
}

let mockDirSeq = 100;

export function mockDirectorEvent(kind: DirectorKind, dryRun = true, now = Date.now(), id = ++mockDirSeq): DirectorEvent {
  const status = dryRun ? 'dry_run' : 'applied';
  if (kind === 'flash_sale') {
    const duration = 60;
    return {
      id,
      kind,
      status,
      dry_run: dryRun,
      room_id: null,
      text: '超市广播：猫爪马克杯限时八五折，一小时内有效。',
      rationale: '马克杯最近没人买，适合做一次小促销。',
      item_key: 'cat_paw_mug',
      item_name: '猫爪马克杯',
      list_price: 38,
      sale_price: 32.3,
      discount_pct: 15,
      duration_min: duration,
      starts_at: now,
      expires_at: now + duration * 60_000,
      room_event_id: dryRun ? null : 90000 + id,
      created_at: now,
    };
  }
  return {
    id,
    kind: 'ambient_event',
    status,
    dry_run: dryRun,
    room_id: 'living_room',
    text: '窗外下起了小雨，雨点轻轻敲在客厅的玻璃上。',
    rationale: '下午没什么动静，加一点天气描写。',
    item_key: null,
    item_name: null,
    list_price: null,
    sale_price: null,
    discount_pct: null,
    duration_min: null,
    starts_at: now,
    // 与后端 director.mjs 一致：ambient 的 expires_at 等于 starts_at
    expires_at: now,
    room_event_id: dryRun ? null : 90000 + id,
    created_at: now,
  };
}

export function mockClerkLine(body: ClerkPreviewRequest): ClerkLine {
  const who = (body.resident_name || '').trim();
  const topic = (body.topic || '').trim();
  return {
    line: `${who ? `${who}，` : ''}${topic ? `${topic.slice(0, 12)}？我帮你看看。` : '今天想喝点什么？'}`.slice(0, 40),
    tone: 'warm',
  };
}
