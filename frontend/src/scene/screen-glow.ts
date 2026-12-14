import type { HostPresence, SharedDevice } from '@/api/types';

/** Desk tint cast by the two study monitors. */
export type ScreenGlowMode = 'game' | 'tieba' | 'code' | 'off';

export const SCREEN_GLOW_COLORS: Record<Exclude<ScreenGlowMode, 'off'>, number> = {
  game: 0x9b2226, // dark red
  tieba: 0x2f6fe0, // forum blue
  code: 0x2ab7b7, // cold cyan
};

export const SCREEN_GLOW_INTENSITY: Record<ScreenGlowMode, number> = {
  game: 1.5,
  tieba: 1.2,
  code: 1.1,
  off: 0,
};

const GAME_RE = /(game|steam|epic|wukong|genshin|valorant|league|lol\b|minecraft|游戏|悟空|黑神话|原神|\.exe$)/i;
const TIEBA_RE = /(tieba|贴吧|baidu)/i;

/** Host PC: game -> red, tieba -> blue, anything else while someone is there -> code cyan; away -> off. */
export function resolveHostGlowMode(presence: HostPresence | null): ScreenGlowMode {
  if (!presence || presence.status !== 'online') return 'off';
  if (presence.idleSeconds > 900) return 'off';
  const label = `${presence.activeAppLabel || ''} ${presence.activeApp || ''} ${presence.windowTitle || ''}`;
  if (TIEBA_RE.test(label)) return 'tieba';
  if (GAME_RE.test(label)) return 'game';
  return 'code';
}

/** Shared tieba PC: blue while a resident holds it, dark otherwise. */
export function resolveTiebaGlowMode(device: SharedDevice | undefined): ScreenGlowMode {
  return device?.holder_id ? 'tieba' : 'off';
}
