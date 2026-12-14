import { Live2DRuntimeUnavailableError } from './errors';
import type { Live2DLoadRequest, Live2DModelHandle, Live2DRuntime } from './types';
import type { CubismRuntimeDeps } from './cubism-runtime';

/**
 * Registered by default (see getLive2DManager). It costs nothing until a model that the manifest marks `ready` is
 * requested: only then is the Cubism adapter code imported, and the optional Core script probed / injected.
 * No WebGL2 (or a Core that turned out to be absent) makes it permanently unsupported -> silent fallback.
 */
export function createLazyCubismRuntime(deps: CubismRuntimeDeps = {}): Live2DRuntime {
  let impl: Promise<Live2DRuntime> | null = null;
  let dead = false;
  return {
    name: 'cubism-webgl2 (lazy)',
    isSupported: () => !dead && typeof WebGL2RenderingContext !== 'undefined',
    async load(req: Live2DLoadRequest): Promise<Live2DModelHandle> {
      impl ??= import('./cubism-runtime').then((m) => new m.CubismRuntime(deps));
      try {
        const rt = await impl;
        return await rt.load(req);
      } catch (e) {
        if (e instanceof Live2DRuntimeUnavailableError) dead = true;
        throw e;
      }
    },
  };
}
