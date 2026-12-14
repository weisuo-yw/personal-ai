/** Beijing time (UTC+8, no DST) helpers shared by cycles, countdowns and daily-score keys. */
const BJ_OFFSET_MS = 8 * 3600_000;
const DAY_MS = 86_400_000;

/** Returns a Date whose getUTC*() fields read as Beijing wall-clock time. */
export function beijingWallClock(ms: number): Date {
  return new Date(ms + BJ_OFFSET_MS);
}

export function beijingDayKey(ms: number): string {
  const d = beijingWallClock(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

/** Next occurrence of HH:MM Beijing time strictly after `now`. */
export function nextBeijingDaily(now: number, hour: number, minute = 0): number {
  const d = beijingWallClock(now);
  const todayStartBj = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - BJ_OFFSET_MS;
  let at = todayStartBj + (hour * 60 + minute) * 60_000;
  if (at <= now) at += DAY_MS;
  return at;
}

/** Next `weekday` (0 = Sunday) at HH:MM Beijing time strictly after `now`. */
export function nextBeijingWeekly(now: number, weekday: number, hour: number, minute = 0): number {
  let at = nextBeijingDaily(now, hour, minute);
  for (let i = 0; i < 8; i++) {
    if (beijingWallClock(at).getUTCDay() === weekday) return at;
    at += DAY_MS;
  }
  return at;
}

export function formatCountdown(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '即将开始';
  const totalMin = Math.floor(ms / 60_000);
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  if (days > 0) return `${days}天 ${hours}小时`;
  if (hours > 0) return `${hours}小时 ${mins}分`;
  return `${Math.max(1, mins)}分钟`;
}

export function toEpochMs(val: unknown): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val) {
    const n = Number(val);
    if (Number.isFinite(n)) return n;
    const parsed = Date.parse(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}
