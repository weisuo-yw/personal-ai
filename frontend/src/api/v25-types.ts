/**
 * v2.5 increments (landlord-only): corpus board / style cards, quota "unlimited until" window.
 * Every field is optional on the wire: normalizers in `v25-normalize.ts` fill safe defaults.
 */

export type CorpusPlatform = 'tieba' | 'douyin';
export type CorpusTermUsage = 'candidate' | 'can_use' | 'understand_only';

export interface CorpusStats {
  raw: number;
  understood: number;
  skipped: number;
  failed: number;
}

export interface CorpusDigest {
  id: string;
  platform: CorpusPlatform;
  community: string;
  title: string;
  /** http(s) only, or '' */
  url: string;
  topic: string;
  summary: string;
  key_points: string[];
  mood: string;
  background: string;
  at: number;
}

export interface CorpusTerm {
  term: string;
  meaning: string;
  vibe: string;
  usage: CorpusTermUsage;
  source_count: number;
  occurrences: number;
  platforms: CorpusPlatform[];
  last_seen: number;
}

export interface CorpusPhrase {
  scene: string;
  pattern: string;
  n?: number;
}

export interface CorpusSharedStyle {
  key: string;
  samples: number;
  avg_len: number;
  /** 0..1 */
  short_ratio: number;
  particles: string[];
  registers: string[];
  phrases: CorpusPhrase[];
}

export interface CorpusBar {
  name: string;
  score: number;
  from: string[];
  /** null = not verified yet; false = not enough threads */
  valid: boolean | null;
  checked_at: number;
  last_collect_at: number;
  seen: number;
}

export interface CorpusBoard {
  enabled: boolean;
  /** false = shadow week: collect only, never used outwards */
  use_active: boolean;
  /** ms epoch when use_active flips to true (0 = unknown) */
  use_after: number;
  generated_at: number;
  stats: CorpusStats;
  digests: CorpusDigest[];
  terms: CorpusTerm[];
  styles: CorpusSharedStyle[];
  bars: CorpusBar[];
  spend_today_usd: number;
}

export interface CorpusResidentFeatures {
  len: [number, number];
  particles: string[];
  short_ratio: number;
  phrases: CorpusPhrase[];
  note: string;
  day: string;
}

export interface CorpusResidentStyle {
  resident_id: string;
  lines: string[];
  /** null = the shared style has no data yet ("waiting for collection") */
  features: CorpusResidentFeatures | null;
}

export interface CorpusStyle {
  use_active: boolean;
  residents: CorpusResidentStyle[];
}

export interface CorpusRunUnderstood {
  id: string;
  ok: boolean;
  status?: 'understood' | 'skipped';
  reason?: string;
  by?: string;
  terms?: number;
}

export interface CorpusRunCollected {
  platform?: CorpusPlatform;
  bar?: string;
  saved?: { status: 'raw' | 'skipped'; chars?: number; skipReason?: string };
  blocked?: boolean;
  error?: string;
  skipped?: string;
}

export interface CorpusRunResult {
  ok: boolean;
  collected: CorpusRunCollected | null;
  understood: CorpusRunUnderstood[];
  purged: number;
}

/** What the corpus endpoints can say about themselves on this backend. */
export type CorpusAvailability = 'unknown' | 'ok' | 'missing';
