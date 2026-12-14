/** A runtime throws this (e.g. on a 404 for model3.json / moc3 / textures) when a model file is simply not there. */
export class Live2DModelMissingError extends Error {
  constructor(message = 'Live2D model file missing') {
    super(message);
    this.name = 'Live2DModelMissingError';
  }
}

/**
 * The runtime itself cannot work in this environment (Cubism Core script absent, WebGL2 unavailable).
 * The manager maps it to the silent `no-runtime` fallback and the lazy runtime stops trying.
 */
export class Live2DRuntimeUnavailableError extends Error {
  constructor(message = 'Live2D runtime unavailable') {
    super(message);
    this.name = 'Live2DRuntimeUnavailableError';
  }
}
