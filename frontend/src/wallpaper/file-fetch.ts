/**
 * Wallpaper Engine loads web wallpapers from file://, where Chromium's fetch() refuses the "file" scheme.
 * three's FileLoader (GLB, Draco wasm) and our manifest loads all use fetch, so under file:// we route
 * local requests through XMLHttpRequest (which WE's CEF allows) and wrap the result in a Response.
 * Remote http(s) requests (the backend API) keep the native fetch.
 */

function isLocalUrl(input: RequestInfo | URL): string | null {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  let url: URL;
  try {
    url = new URL(raw, window.location.href);
  } catch {
    return null;
  }
  return url.protocol === 'file:' ? url.href : null;
}

function guessType(url: string): string {
  if (url.endsWith('.json')) return 'application/json';
  if (url.endsWith('.wasm')) return 'application/wasm';
  if (url.endsWith('.js')) return 'text/javascript';
  if (url.endsWith('.glb')) return 'model/gltf-binary';
  if (url.endsWith('.webp')) return 'image/webp';
  return 'application/octet-stream';
}

function xhrFetch(url: string, init?: RequestInit): Promise<Response> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(init?.method && init.method !== 'HEAD' ? init.method : 'GET', url, true);
    xhr.responseType = 'arraybuffer';
    xhr.onload = () => {
      // file:// XHR reports status 0 on success
      const ok = xhr.status === 0 ? xhr.response !== null : xhr.status >= 200 && xhr.status < 300;
      if (!ok) {
        resolve(new Response(null, { status: xhr.status || 404, statusText: 'Not Found' }));
        return;
      }
      const body = init?.method === 'HEAD' ? null : (xhr.response as ArrayBuffer);
      resolve(new Response(body, { status: 200, headers: { 'Content-Type': guessType(url) } }));
    };
    xhr.onerror = () => reject(new TypeError(`Failed to load ${url}`));
    if (init?.signal) {
      init.signal.addEventListener('abort', () => {
        xhr.abort();
        reject(new DOMException('Aborted', 'AbortError'));
      });
    }
    xhr.send();
  });
}

export function installFileProtocolFetch(): void {
  if (typeof window === 'undefined' || window.location.protocol !== 'file:') return;
  const nativeFetch = window.fetch.bind(window);
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const local = isLocalUrl(input);
    return local ? xhrFetch(local, init) : nativeFetch(input, init);
  }) as typeof window.fetch;
}
