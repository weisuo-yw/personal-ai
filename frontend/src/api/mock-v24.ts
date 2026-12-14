/** Offline fixtures for the v2.4 panels (`?source=mock`). Deterministic, no network, no real images. */
import type { LibraryEntry, LibrarySnapshot, MemeCatalog } from './v24-types';

const RESIDENTS: Array<[string, string, Array<[string, string]>]> = [
  ['claude-a', '知橘', [['listening_coffee', '端着咖啡听你说'], ['orange_nod', '点头认同'], ['tiny_cheer', '小声加油']]],
  ['claude-b', '阿砚', [['quiet_book', '安静看书'], ['raised_brow', '挑眉']]],
  ['gemini-c', '青禾', [['gem_melon', '吃瓜'], ['star_wink', '星星眨眼'], ['sleepy_cat', '困成猫']]],
  ['deepseek-d', '夜猫小深', [['whale_hi', '鲸鱼打招呼'], ['maid_bow', '鞠躬']]],
];

export function buildMockMemeCatalog(): MemeCatalog {
  const by_resident: Record<string, number> = {};
  const residents = RESIDENTS.map(([resident_id, display_name, items]) => {
    by_resident[resident_id] = items.length;
    return {
      resident_id,
      display_name,
      count: items.length,
      items: items.map(([id, label]) => ({
        id,
        label,
        description: label,
        aliases: [],
        pure_image_ok: true,
        url: `/api/memes/file/${id}`,
        exists: false,
      })),
    };
  });
  return { enabled: true, total: Object.values(by_resident).reduce((a, b) => a + b, 0), by_resident, residents };
}

const NOW = 1_780_000_000_000;

const MOCK_ENTRIES: LibraryEntry[] = [
  {
    entry_id: 'mock-wow-1',
    category: 'wow',
    category_label: '魔兽世界',
    title: '团队副本 CD',
    keywords: ['副本', 'CD', '周常'],
    summary: '团队副本通常每周重置一次，同一角色在重置前只能获得一次首领掉落。',
    chat_tips: '聊到「锁 CD」时可以问对方是不是又在等周三重置。',
    source: 'seed',
    added_by: 'system',
    hits: 4,
    last_hit_at: NOW - 3_600_000,
    created_at: NOW - 86_400_000 * 10,
    updated_at: NOW - 86_400_000,
  },
  {
    entry_id: 'mock-meme-1',
    category: 'internet_memes',
    category_label: '网络热梗',
    title: '电子榨菜',
    keywords: ['榨菜', '下饭'],
    summary: '指一边吃饭一边看的轻松视频或节目。',
    chat_tips: '可用来吐槽自己吃饭时手停不下来。',
    source: 'landlord',
    added_by: 'landlord',
    hits: 2,
    last_hit_at: NOW - 7_200_000,
    created_at: NOW - 86_400_000 * 3,
    updated_at: NOW - 86_400_000 * 3,
  },
  {
    entry_id: 'mock-web-1',
    category: 'general_gaming',
    category_label: '综合游戏',
    title: '某新作首周更新要点',
    keywords: ['更新', '补丁'],
    summary: '联网查证后沉淀的示例词条（仅 Mock 演示）。',
    chat_tips: '',
    source: 'web_lookup',
    added_by: 'claude-a',
    hits: 1,
    last_hit_at: NOW - 600_000,
    created_at: NOW - 600_000,
    updated_at: NOW - 600_000,
  },
];

export function buildMockLibrary(): { snapshot: LibrarySnapshot; entries: LibraryEntry[] } {
  const by_category: Record<string, number> = {};
  const by_source: Record<string, number> = {};
  for (const e of MOCK_ENTRIES) {
    by_category[e.category] = (by_category[e.category] ?? 0) + 1;
    by_source[e.source] = (by_source[e.source] ?? 0) + 1;
  }
  const categories: LibrarySnapshot['categories'] = {
    internet_memes: { id: 'internet_memes', label: '网络热梗', icon: '🔥' },
    wow: { id: 'wow', label: '魔兽世界', icon: '⚔️' },
    lol: { id: 'lol', label: '英雄联盟', icon: '🏆' },
    deadlock: { id: 'deadlock', label: '死锁', icon: '🔒' },
    trpg: { id: 'trpg', label: '跑团', icon: '🎲' },
    fps: { id: 'fps', label: 'FPS', icon: '🎯' },
    warhammer: { id: 'warhammer', label: '战锤', icon: '🛡️' },
    general_gaming: { id: 'general_gaming', label: '综合游戏', icon: '🎮' },
    custom: { id: 'custom', label: '自定义', icon: '📌' },
  };
  return {
    snapshot: {
      categories,
      total: MOCK_ENTRIES.length,
      meme_lexicon_count: 6792,
      by_category,
      by_source,
      recent_learned: MOCK_ENTRIES.filter((e) => e.source === 'web_lookup').map((e) => ({
        entry_id: e.entry_id,
        category: e.category,
        category_label: e.category_label,
        title: e.title,
        source: e.source,
        added_by: e.added_by,
        hits: e.hits,
        updated_at: e.updated_at,
      })),
    },
    entries: MOCK_ENTRIES.map((e) => ({ ...e })),
  };
}
