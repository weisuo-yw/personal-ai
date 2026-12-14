import { describe, expect, it } from 'vitest';
import { resolveViewerMode } from '@/utils/app-mode';
// @ts-expect-error ESM script without .d.ts
import { isAllowedReadApiPath, parseEnvFile, rewritePathWithToken } from '../../scripts/share-server.mjs';

describe('share viewer mode', () => {
  it('detects viewer mode from envShare or ?viewer=1', () => {
    expect(resolveViewerMode({})).toBe(false);
    expect(resolveViewerMode({ envShare: 'true' })).toBe(true);
    expect(resolveViewerMode({ envShare: '1' })).toBe(true);
    expect(resolveViewerMode({ search: '?mode=desk&viewer=1' })).toBe(true);
    expect(resolveViewerMode({ search: '?viewer=true' })).toBe(true);
    expect(resolveViewerMode({ search: '?mode=desk' })).toBe(false);
  });

  it('allows only read-only viewer API endpoints', () => {
    expect(isAllowedReadApiPath('/api/health')).toBe(true);
    expect(isAllowedReadApiPath('/api/snapshot')).toBe(true);
    expect(isAllowedReadApiPath('/api/events')).toBe(true);
    expect(isAllowedReadApiPath('/api/audit')).toBe(true);
    expect(isAllowedReadApiPath('/api/residents/claude-a/diaries')).toBe(true);
    expect(isAllowedReadApiPath('/api/wishes')).toBe(true);
    expect(isAllowedReadApiPath('/api/crafts')).toBe(true);
    expect(isAllowedReadApiPath('/api/mind-report')).toBe(true);
    expect(isAllowedReadApiPath('/api/venues/cafe_corner/npc-dialogues')).toBe(true);
    expect(isAllowedReadApiPath('/api/music/stream')).toBe(true);

    expect(isAllowedReadApiPath('/api/audit', { disableAudit: true })).toBe(false);
    expect(isAllowedReadApiPath('/api/residents/claude-a/diaries', { disableDiaries: true })).toBe(false);

    expect(isAllowedReadApiPath('/api/world/blackout')).toBe(false);
    expect(isAllowedReadApiPath('/api/blindbox/drop')).toBe(false);
    expect(isAllowedReadApiPath('/api/drafts/12/review')).toBe(false);
    expect(isAllowedReadApiPath('/api/residents/claude-a/toggle')).toBe(false);
    expect(isAllowedReadApiPath('/api/devices/shared_qq_phone/release')).toBe(false);
    expect(isAllowedReadApiPath('/api/landlord/tip')).toBe(false);
    expect(isAllowedReadApiPath('/api/upgrades/espresso/contribute')).toBe(false);
    expect(isAllowedReadApiPath('/api/decorations/replace')).toBe(false);
    expect(isAllowedReadApiPath('/ipc/host/presence')).toBe(false);
  });

  it('strips visitor tokens and injects server token when requested', () => {
    expect(rewritePathWithToken('/api/snapshot?token=bad&foo=1', 'secret', false)).toBe('/api/snapshot?foo=1');
    expect(rewritePathWithToken('/ws?token=bad&since_seq=9', 'secret', true)).toBe('/ws?since_seq=9&token=secret');
    expect(rewritePathWithToken('/api/music/stream?id=1', 'secret', true)).toBe('/api/music/stream?id=1&token=secret');
  });

  it('parses .env.local lines cleanly', () => {
    expect(parseEnvFile('# comment\nVITE_TERRARIUM_TOKEN="abc"\nVITE_PROXY_TARGET=http://1.2.3.4:3456\n')).toEqual({
      VITE_TERRARIUM_TOKEN: 'abc',
      VITE_PROXY_TARGET: 'http://1.2.3.4:3456',
    });
  });
});
