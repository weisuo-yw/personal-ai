import type { CorpusBoard, CorpusRunResult, CorpusStyle } from './v25-types';

/** Mock-mode fixtures for the corpus panel (shadow week, 2 days to go). Contains no real post text. */
export function mockCorpusBoard(now = Date.now()): CorpusBoard {
  const h = 3600_000;
  return {
    enabled: true,
    use_active: false,
    use_after: now + 2 * 24 * h,
    generated_at: now,
    stats: { raw: 3, understood: 14, skipped: 4, failed: 1 },
    digests: [
      {
        id: 'tb-1001',
        platform: 'tieba',
        community: '英雄联盟',
        title: '（示例）赛季末上分心得与翻车现场',
        url: 'https://tieba.baidu.com/',
        topic: '上分心得',
        summary: '楼主总结了赛季末的上分思路，楼中楼里大家在玩梗吐槽翻车的对局。',
        key_points: ['稳住心态比操作重要', '队友菜是常态，别带情绪', '梗：别笑，你也进不去'],
        mood: '自嘲调侃',
        background: '赛季末冲分期，玩家普遍焦虑，用玩笑缓解。',
        at: now - 2 * h,
      },
      {
        id: 'dy-2002',
        platform: 'douyin',
        community: '日常碎片',
        title: '（示例）下班路上的一杯奶茶',
        url: '',
        topic: '生活小确幸',
        summary: '视频文案很短，评论区在比谁的下班路更治愈，几乎都是短句加语气词。',
        key_points: ['短句为主', '常用「绝了」「好家伙」', '互相安慰'],
        mood: '轻松温暖',
        background: '晚高峰，评论区以共鸣为主。',
        at: now - 5 * h,
      },
    ],
    terms: [
      { term: '好家伙', meaning: '表示惊讶，常带一点无语', vibe: '惊叹', usage: 'can_use', source_count: 5, occurrences: 12, platforms: ['tieba', 'douyin'], last_seen: now - h },
      { term: '绝了', meaning: '夸张地赞叹', vibe: '赞叹', usage: 'can_use', source_count: 3, occurrences: 7, platforms: ['douyin'], last_seen: now - 3 * h },
      { term: '格局打开', meaning: '劝人想开一点，偶尔带点讽刺', vibe: '调侃', usage: 'candidate', source_count: 1, occurrences: 2, platforms: ['tieba'], last_seen: now - 6 * h },
      { term: '（示例攻击词）', meaning: '带攻击性的称呼，只需要听懂', vibe: '攻击', usage: 'understand_only', source_count: 4, occurrences: 9, platforms: ['tieba'], last_seen: now - 8 * h },
    ],
    styles: [
      {
        key: 'tieba|英雄联盟',
        samples: 120,
        avg_len: 14.2,
        short_ratio: 0.62,
        particles: ['啊', '吧', '嘛', '呢'],
        registers: ['吐槽', '自嘲'],
        phrases: [{ scene: '吐槽队友', pattern: '这把怎么说呢，只能说…', n: 6 }],
      },
      {
        key: 'douyin|日常碎片',
        samples: 86,
        avg_len: 9.8,
        short_ratio: 0.78,
        particles: ['呀', '啦', '哇'],
        registers: ['共鸣', '安慰'],
        phrases: [{ scene: '表示共鸣', pattern: '我也是！', n: 11 }],
      },
    ],
    bars: [
      { name: '英雄联盟', score: 8.4, from: ['tieba_hot', 'library_hits'], valid: true, checked_at: now - 4 * h, last_collect_at: now - 2 * h, seen: 31 },
      { name: '奶茶', score: 5.1, from: ['douyin_tag'], valid: null, checked_at: 0, last_collect_at: 0, seen: 0 },
      { name: '某冷门吧', score: 2.0, from: ['seed'], valid: false, checked_at: now - 9 * h, last_collect_at: 0, seen: 0 },
    ],
    spend_today_usd: 0.021,
  };
}

export function mockCorpusStyle(): CorpusStyle {
  return {
    use_active: false,
    residents: [
      {
        resident_id: 'claude-a',
        lines: ['语感：偏口语，句子短，偶尔拖长音', '可顺口用：啊、嘛'],
        features: { len: [8, 22], particles: ['啊', '嘛'], short_ratio: 0.55, phrases: [{ scene: '表示共鸣', pattern: '我也是！' }], note: '性格偏温柔，少用攻击性说法', day: '2026-12-03' },
      },
      {
        resident_id: 'claude-b',
        lines: ['语感：偏冷静，少用语气词'],
        features: { len: [10, 28], particles: ['吧'], short_ratio: 0.4, phrases: [], note: '', day: '2026-12-03' },
      },
      { resident_id: 'gemini-c', lines: [], features: null },
      {
        resident_id: 'deepseek-d',
        lines: ['语感：爱吐槽，句子更短', '今日句式：这把怎么说呢，只能说…'],
        features: { len: [6, 16], particles: ['啊', '呢'], short_ratio: 0.7, phrases: [{ scene: '吐槽队友', pattern: '这把怎么说呢，只能说…' }], note: '', day: '2026-12-03' },
      },
    ],
  };
}

export function mockCorpusRun(): CorpusRunResult {
  return {
    ok: true,
    collected: { platform: 'tieba', bar: '英雄联盟', saved: { status: 'raw', chars: 1840 } },
    understood: [{ id: 'tb-1001', ok: true, status: 'understood', by: 'mock', terms: 3 }],
    purged: 0,
  };
}
