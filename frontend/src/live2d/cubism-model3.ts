export interface Model3Refs {
  moc: string;
  textures: string[];
  expressions: Array<{ name: string; file: string }>;
  /** FileReferences.Physics (physics3.json), null when absent / unsafe */
  physics: string | null;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A path inside the model folder: no scheme, no `..`, no absolute path (the model3.json is untrusted data). */
export function cleanRelPath(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const p = v.trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (!p || p.startsWith('/') || /^[a-z][a-z0-9+.-]*:/i.test(p) || p.split('/').includes('..')) return null;
  return p;
}

/** model3.json -> the files it references (moc3, textures, expressions); null when it is not a usable Cubism 3+ model. */
export function parseModel3(raw: unknown): Model3Refs | null {
  if (!isRecord(raw) || !isRecord(raw.FileReferences)) return null;
  const refs = raw.FileReferences;
  const moc = cleanRelPath(refs.Moc);
  if (!moc) return null;
  const textures = Array.isArray(refs.Textures) ? refs.Textures.map(cleanRelPath) : [];
  if (!textures.length || textures.some((t) => t === null)) return null;
  const expressions: Model3Refs['expressions'] = [];
  if (Array.isArray(refs.Expressions)) {
    for (const e of refs.Expressions) {
      if (!isRecord(e)) continue;
      const file = cleanRelPath(e.File);
      const name = typeof e.Name === 'string' ? e.Name.trim() : '';
      if (file && name) expressions.push({ name, file });
    }
  }
  return { moc, textures: textures as string[], expressions, physics: cleanRelPath(refs.Physics) };
}

/** Resolves a model3.json-relative path against the model3.json URL (works for "/x", "./x" and file:// bases). */
export function joinModelUrl(modelUrl: string, rel: string): string {
  const cut = modelUrl.split(/[?#]/)[0];
  const slash = cut.lastIndexOf('/');
  return `${slash >= 0 ? cut.slice(0, slash + 1) : ''}${rel}`;
}
