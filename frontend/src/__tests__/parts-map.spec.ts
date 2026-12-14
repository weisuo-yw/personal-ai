import { describe, expect, it } from 'vitest';
import { LOOKS, RESIDENT_CHARACTER } from '@/scene/avatar/looks';
import type { ResidentAvatarManifest } from '@/scene/avatar/types';

/**
 * Shipped outfit-part maps (npm.cmd run parts:avatars): every clip of every resident has a parts sheet on disk,
 * the manifest names its parts, every part a look recolours has a reference colour, and the segmentation is
 * temporally stable (no frame relabels a big share of the body).
 */
const FILES = import.meta.glob<ResidentAvatarManifest>('../../public/assets/residents/*/manifest.json', { eager: true, import: 'default' });
/** parts sheets on disk (lazy glob: only the keys are used) */
const ON_DISK = new Set(Object.keys(import.meta.glob('../../public/assets/residents/*/sheets/*.parts.webp')).map((f) => f.replace(/^.*\/public/, '')));
/** largest allowed frame-to-frame part-area change */
const MAX_QA = 0.25;

describe('outfit part maps in the shipped manifests', () => {
  const all = Object.entries(FILES).map(([file, m]) => ({ name: file.replace(/^.*\/residents\//, '').replace(/\/manifest\.json$/, ''), m }));

  it('covers the four residents', () => {
    expect(all.map((x) => x.name).sort()).toEqual(['claude-a', 'claude-b', 'deepseek-d', 'gemini-c']);
  });

  for (const { name, m } of all) {
    it(`${name}: every clip has a parts sheet and stable labels`, () => {
      expect(m.parts?.slice(0, 6)).toEqual(['line', 'skin', 'eye', 'prop', 'fx', 'other']);
      for (const [clip, spec] of Object.entries(m.actions)) {
        if (!spec) continue;
        expect(spec.partsUrl, `${name}.${clip}`).toBe(spec.url.replace(/\.webp$/, '.parts.webp'));
        // 角色贴图不随仓库发布；本地放好资源后才检查文件是否存在
        if (ON_DISK.size > 0) expect(ON_DISK.has(spec.partsUrl!), `${spec.partsUrl} on disk`).toBe(true);
        expect(spec.partsQA ?? 1, `${name}.${clip} part-area jump`).toBeLessThanOrEqual(MAX_QA);
      }
    });

    it(`${name}: every part its looks touch has a reference colour`, () => {
      const looks = LOOKS.filter((l) => l.character === RESIDENT_CHARACTER[name]);
      expect(looks.length).toBeGreaterThan(0);
      for (const look of looks) {
        for (const [part, r] of Object.entries(look.parts)) {
          expect(m.parts, `${look.id}.${part}`).toContain(part);
          expect(m.partStats?.[part], `${name} partStats.${part}`).toBeTruthy();
          if (r.as) expect(m.partStats?.[r.as], `${name} partStats.${r.as}`).toBeTruthy();
        }
      }
    });
  }
});
