/**
 * v2.4 contract types: meme gallery (A), community library (B), publish policy (C), QQ requests (D),
 * season review / QQ season (I). Self-contained so `types.ts` can import from here without cycles.
 */

export type MemeResidentId = 'claude-a' | 'claude-b' | 'gemini-c' | 'deepseek-d';

export type ExpressionKey = 'happy' | 'shy' | 'angry' | 'sleepy' | 'surprised' | 'thinking';

export const EXPRESSION_KEYS: readonly ExpressionKey[] = ['happy', 'shy', 'angry', 'sleepy', 'surprised', 'thinking'];

/** The meme attached to a `resident_speak` / `room_events[].metadata.meme`. */
export interface MemeRef {
  id: string;
  label: string;
  file: string;
  /** Relative (`/api/memes/file/<id>`) or absolute; always passed through `buildMediaUrl` before `<img src>` */
  url: string;
}

/** `snapshot.memes` */
export interface MemeSummary {
  enabled: boolean;
  total: number;
  by_resident: Record<string, number>;
}

export interface MemeCatalogItem {
  id: string;
  label: string;
  description: string;
  aliases: string[];
  pure_image_ok: boolean;
  url: string;
  exists: boolean;
}

export interface MemeCatalogResident {
  resident_id: string;
  display_name: string;
  count: number;
  items: MemeCatalogItem[];
}

/** `GET /api/memes/catalog` */
export interface MemeCatalog extends MemeSummary {
  residents: MemeCatalogResident[];
}

// ------------------------------------------------------------------------------------------ library (B)

export interface LibraryCategory {
  id: string;
  label: string;
  icon: string;
}

export type LibrarySource = 'seed' | 'landlord' | 'web_lookup' | 'resident';

export interface LibraryEntry {
  entry_id: string;
  category: string;
  category_label: string;
  title: string;
  keywords: string[];
  summary: string;
  chat_tips: string;
  source: LibrarySource | string;
  added_by: string;
  hits: number;
  last_hit_at: number | null;
  created_at: number | null;
  updated_at: number | null;
}

export interface LibraryRecentLearned {
  entry_id: string;
  category: string;
  category_label: string;
  title: string;
  source: string;
  added_by: string;
  hits: number;
  updated_at: number | null;
}

/** `snapshot.library` */
export interface LibrarySnapshot {
  categories: Record<string, LibraryCategory>;
  total: number;
  meme_lexicon_count: number;
  by_category: Record<string, number>;
  by_source: Record<string, number>;
  recent_learned: LibraryRecentLearned[];
}

export interface LibraryStats {
  total: number;
  by_category: Record<string, number>;
  by_source: Record<string, number>;
  [key: string]: unknown;
}

/** `GET /api/library/knowledge` */
export interface LibraryKnowledgeList {
  categories: Record<string, LibraryCategory>;
  stats: LibraryStats | null;
  entries: LibraryEntry[];
}

export interface LibraryKnowledgeQuery {
  category?: string;
  q?: string;
  source?: 'all' | LibrarySource;
  limit?: number;
  offset?: number;
}

export interface LibraryKnowledgeInput {
  entry_id?: string;
  category?: string;
  title: string;
  keywords?: string[] | string;
  summary: string;
  chat_tips?: string;
}

export type LibraryFreshness = 'auto' | 'noLimit' | 'oneYear' | 'oneMonth' | 'oneWeek' | 'oneDay';
export type LibrarySourceHint = 'auto' | 'official' | 'forum' | 'wiki';

export interface LibraryQueryInput {
  resident_id: string;
  query: string;
  category?: string;
  freshness?: LibraryFreshness;
  source_hint?: LibrarySourceHint;
  transcript?: string;
  allow_online?: boolean;
  force_online?: boolean;
}

export interface LibraryQueryHit {
  entry_id: string;
  title: string;
  summary: string;
  source: string;
  /** Reference links the lookup used (only http(s) URLs are ever rendered as links) */
  sources: Array<{ title?: string; url: string }>;
}

/** `POST /api/library/query` */
export interface LibraryQueryResult {
  ok: boolean;
  query: string;
  carryingPhone: boolean;
  movedToLibrary: boolean;
  usedOnline: boolean;
  freshness: string;
  onlineReason: string | null;
  archivedEntry: LibraryEntry | null;
  hits: LibraryQueryHit[];
  contextBlock: string;
}

/** WS `library_lookup` */
export interface LibraryLookupPayload {
  resident_id: string;
  resident_name: string;
  venue_id: string;
  carrying_phone: boolean;
  moved_to_library: boolean;
  query: string;
  hit_titles: string[];
  used_online: boolean;
  archived_entry_id: string | null;
  ts: number;
}

// ----------------------------------------------------------------------------------- publish policy (C)

/** `POST /api/feeds/publish-policy` body (every field optional = incremental patch) */
export interface CommentPublishPolicyPatch {
  publish_enabled?: boolean;
  auto_comment_enabled?: boolean;
  tieba_enabled?: boolean;
  douyin_enabled?: boolean;
  max_per_hour?: number;
  max_per_day?: number;
}

/** WS `feeds_policy_updated` / `POST` response `policy` */
export interface CommentPublishPolicy {
  publish_enabled: boolean;
  auto_comment_enabled: boolean;
  tieba_enabled: boolean;
  douyin_enabled: boolean;
  max_per_hour: number;
  max_per_day: number;
  updated_at: number | null;
}

/** The three-state mode switch in the landlord console */
export type PublishMode = 'off' | 'approval' | 'auto';

export interface DraftPublishInfo {
  ok?: boolean;
  draftId?: string;
  platform?: string;
  targetId?: string;
  targetUrl?: string;
  commentId?: string;
  auto?: boolean;
}

// ------------------------------------------------------------------------------------ QQ request (D)

export interface QqRequestMeta {
  requestType: 'friend' | 'group';
  subType?: string;
  groupId?: string;
  groupName?: string;
  userId?: string;
  flag: string;
}

// ------------------------------------------------------------------------------ season / ops panels (I)

/** `GET /api/qq-season`: landlord-only, never shown in public bubbles / 3D overhead text */
export interface QqSeasonResident {
  resident_id: string;
  name: string;
  score: number | null;
  rank: number | null;
  opted_out: boolean;
  [key: string]: unknown;
}

export interface QqSeasonData {
  enabled: boolean;
  payout: number | null;
  residents: QqSeasonResident[];
  raw: Record<string, unknown>;
}

export interface SeasonReviewResult {
  ok: boolean;
  report_date: string | null;
  message: string;
  raw: Record<string, unknown>;
}
