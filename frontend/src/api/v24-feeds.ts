import type { FeedsStatus } from './types';
import { normalizePublishPolicy } from './v24-normalize';

/** `blocked_until` is a cooldown for the landlord UI only: never an invitation to retry or bypass a captcha. */
export function feedCooldownLeftMs(blockedUntil: number | null | undefined, now = Date.now()): number {
  return typeof blockedUntil === 'number' && blockedUntil > now ? blockedUntil - now : 0;
}

export function formatCooldown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}小时${String(m).padStart(2, '0')}分`;
  return m > 0 ? `${m}分${String(s).padStart(2, '0')}秒` : `${s}秒`;
}

/** Merge a policy (WS `feeds_policy_updated` / POST response) into the feeds status. Pure; null status stays null. */
export function applyPolicyToFeedsStatus(status: FeedsStatus | null, rawPolicy: unknown): FeedsStatus | null {
  const policy = normalizePublishPolicy(rawPolicy);
  if (!policy) return status;
  const base: FeedsStatus =
    status ?? {
      enabled: true,
      browser_available: false,
      publish_enabled: false,
      loads_today: 0,
      daily_cap: 0,
      douyin: { blocked_until: null, last_load_at: null },
      tieba: { blocked_until: null, last_load_at: null },
    };
  return {
    ...base,
    publish_enabled: policy.publish_enabled,
    auto_comment_enabled: policy.auto_comment_enabled,
    publish_platforms: { tieba: policy.tieba_enabled, douyin: policy.douyin_enabled },
    comment_limits: { max_per_hour: policy.max_per_hour, max_per_day: policy.max_per_day },
    tieba: { ...base.tieba, publish_enabled: policy.publish_enabled && policy.tieba_enabled },
    douyin: { ...base.douyin, publish_enabled: policy.publish_enabled && policy.douyin_enabled },
  };
}

/** `draft_published`: one more real comment on that platform today. Pure. */
export function bumpCommentsToday(status: FeedsStatus | null, platform: string): FeedsStatus | null {
  if (!status || (platform !== 'tieba' && platform !== 'douyin')) return status;
  const cur = status[platform];
  return { ...status, [platform]: { ...cur, comments_today: (cur.comments_today ?? 0) + 1 } };
}
