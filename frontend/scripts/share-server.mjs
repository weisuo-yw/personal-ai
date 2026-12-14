import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
  '.wasm': 'application/wasm',
  '.moc3': 'application/octet-stream',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

const READ_ONLY_API_PATTERNS = [
  /^\/api\/health$/,
  /^\/api\/snapshot$/,
  /^\/api\/events$/,
  /^\/api\/wishes$/,
  /^\/api\/crafts$/,
  /^\/api\/mind-report$/,
  /^\/api\/local-llm\/status$/,
  /^\/api\/venues$/,
  /^\/api\/venues\/pending$/,
  /^\/api\/venues\/[^/]+\/npc-dialogues$/,
  /^\/api\/music(?:\/.*)?$/,
  /^\/audio(?:\/.*)?$/,
];

const AUDIT_PATTERN = /^\/api\/audit$/;
const DIARY_PATTERN = /^\/api\/residents\/[^/]+\/diaries$/;

/** Parse simple KEY=VALUE lines from an env file without mutating process.env. */
export function parseEnvFile(text) {
  const out = {};
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

/** Check if a request path is on the strict read-only viewer API allowlist. */
export function isAllowedReadApiPath(pathname, options = {}) {
  const disableAudit = Boolean(options.disableAudit);
  const disableDiaries = Boolean(options.disableDiaries);
  if (!disableAudit && AUDIT_PATTERN.test(pathname)) return true;
  if (!disableDiaries && DIARY_PATTERN.test(pathname)) return true;
  return READ_ONLY_API_PATTERNS.some((re) => re.test(pathname));
}

/** Strip visitor-supplied `token` query parameter and optionally inject the server token. */
export function rewritePathWithToken(rawUrl, token, injectQueryToken) {
  const u = new URL(rawUrl || '/', 'http://127.0.0.1');
  u.searchParams.delete('token');
  if (injectQueryToken && token) {
    u.searchParams.set('token', token);
  }
  return `${u.pathname}${u.search}`;
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function loadShareConfig(env = process.env) {
  const envLocalPath = path.join(ROOT_DIR, '.env.local');
  const fileEnv = fs.existsSync(envLocalPath) ? parseEnvFile(fs.readFileSync(envLocalPath, 'utf8')) : {};
  const upstreamRaw = env.SHARE_UPSTREAM || fileEnv.VITE_PROXY_TARGET || fileEnv.VITE_TERRARIUM_URL || 'http://localhost:3456';
  const upstream = new URL(upstreamRaw);
  const token = env.SHARE_TOKEN ?? fileEnv.VITE_TERRARIUM_TOKEN ?? '';
  const port = Number(env.SHARE_PORT || 4174);
  const host = env.SHARE_HOST || '127.0.0.1';
  const distDir = path.resolve(ROOT_DIR, env.SHARE_DIR || 'dist-share');
  const disableAudit = env.SHARE_DISABLE_AUDIT === '1';
  const disableDiaries = env.SHARE_DISABLE_DIARIES === '1';
  return { upstream, token, port, host, distDir, disableAudit, disableDiaries };
}

function makeUpstreamHeaders(incomingHeaders, upstream, token) {
  const headers = {};
  for (const [k, v] of Object.entries(incomingHeaders)) {
    if (v === undefined) continue;
    const low = k.toLowerCase();
    if (low === 'host' || low === 'connection' || low === 'x-terrarium-token' || low === 'authorization' || low === 'cookie') {
      continue;
    }
    headers[k] = v;
  }
  headers.host = upstream.host;
  if (token) headers['x-terrarium-token'] = token;
  return headers;
}

function serveStaticFile(req, res, distDir, pathname) {
  const decoded = decodeURIComponent(pathname || '/');
  const rel = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  let target = path.resolve(distDir, rel);
  if (!target.startsWith(distDir)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
    // Only fall back to index.html for navigation routes (without a file extension)
    if (path.extname(rel)) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    target = path.join(distDir, 'index.html');
  }
  if (!fs.existsSync(target)) {
    res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('dist-share/ not found. Run: npm run build:share');
    return;
  }

  const ext = path.extname(target).toLowerCase();
  const mime = MIME_TYPES[ext] || 'application/octet-stream';
  const isImmutable = rel.startsWith('assets/') || rel.startsWith('assets\\');
  const stat = fs.statSync(target);
  const headers = {
    'Content-Type': mime,
    'Content-Length': stat.size,
    'Cache-Control': isImmutable ? 'public, max-age=31536000, immutable' : 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  };
  res.writeHead(200, headers);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  fs.createReadStream(target).pipe(res);
}

export function createShareServer(cfg = loadShareConfig()) {
  const clientMod = cfg.upstream.protocol === 'https:' ? https : http;
  const basePath = cfg.upstream.pathname.replace(/\/+$/, '');

  const server = http.createServer((req, res) => {
    const method = (req.method || 'GET').toUpperCase();
    let reqUrl;
    try {
      reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    } catch {
      sendJson(res, 400, { ok: false, error: 'Bad request URL' });
      return;
    }

    const pathname = reqUrl.pathname;
    if (pathname.startsWith('/ipc/')) {
      sendJson(res, 403, { ok: false, error: 'Read-only share mode forbids /ipc/*' });
      return;
    }

    if (pathname.startsWith('/api/') || pathname.startsWith('/audio/')) {
      if (method !== 'GET' && method !== 'HEAD') {
        sendJson(res, 403, { ok: false, error: 'Read-only share mode forbids write methods' });
        return;
      }
      if (!isAllowedReadApiPath(pathname, cfg)) {
        sendJson(res, 403, { ok: false, error: 'Endpoint not exposed in read-only share mode' });
        return;
      }

      const injectQueryToken = pathname.startsWith('/api/music') || pathname.startsWith('/audio');
      const rewritten = rewritePathWithToken(req.url || '/', cfg.token, injectQueryToken);
      const upstreamPath = `${basePath}${rewritten}`;
      const proxyReq = clientMod.request(
        {
          protocol: cfg.upstream.protocol,
          hostname: cfg.upstream.hostname,
          port: cfg.upstream.port || (cfg.upstream.protocol === 'https:' ? 443 : 80),
          method,
          path: upstreamPath,
          headers: makeUpstreamHeaders(req.headers, cfg.upstream, cfg.token),
          timeout: 15_000,
        },
        (proxyRes) => {
          const outHeaders = { ...proxyRes.headers };
          delete outHeaders['set-cookie'];
          res.writeHead(proxyRes.statusCode || 502, outHeaders);
          proxyRes.pipe(res);
        },
      );

      proxyReq.on('timeout', () => {
        proxyReq.destroy(new Error('Upstream timeout'));
      });
      proxyReq.on('error', (err) => {
        if (!res.headersSent) {
          sendJson(res, 502, { ok: false, error: `Upstream unreachable: ${err.message}` });
        } else {
          res.destroy();
        }
      });
      req.pipe(proxyReq);
      return;
    }

    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405);
      res.end('Method Not Allowed');
      return;
    }
    serveStaticFile(req, res, cfg.distDir, pathname);
  });

  server.on('upgrade', (req, socket, head) => {
    let reqUrl;
    try {
      reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    } catch {
      socket.destroy();
      return;
    }

    if (reqUrl.pathname !== '/ws') {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const upstreamPath = `${basePath}${rewritePathWithToken(req.url || '/ws', cfg.token, true)}`;
    const headers = {
      ...makeUpstreamHeaders(req.headers, cfg.upstream, cfg.token),
      connection: req.headers.connection || 'Upgrade',
      upgrade: req.headers.upgrade || 'websocket',
    };

    const proxyReq = clientMod.request({
      protocol: cfg.upstream.protocol,
      hostname: cfg.upstream.hostname,
      port: cfg.upstream.port || (cfg.upstream.protocol === 'https:' ? 443 : 80),
      method: 'GET',
      path: upstreamPath,
      headers,
    });

    proxyReq.on('upgrade', (proxyRes, proxySocket, proxyHead) => {
      let rawHead = `HTTP/1.1 ${proxyRes.statusCode || 101} ${proxyRes.statusMessage || 'Switching Protocols'}\r\n`;
      for (const [k, v] of Object.entries(proxyRes.headers)) {
        if (v === undefined) continue;
        if (Array.isArray(v)) {
          for (const item of v) rawHead += `${k}: ${item}\r\n`;
        } else {
          rawHead += `${k}: ${v}\r\n`;
        }
      }
      rawHead += '\r\n';
      socket.write(rawHead);
      if (proxyHead?.length) socket.write(proxyHead);
      if (head?.length) proxySocket.write(head);
      proxySocket.pipe(socket);
      socket.pipe(proxySocket);
      proxySocket.on('error', () => socket.destroy());
      socket.on('error', () => proxySocket.destroy());
    });

    proxyReq.on('response', (proxyRes) => {
      socket.write(`HTTP/1.1 ${proxyRes.statusCode || 502} ${proxyRes.statusMessage || 'Bad Gateway'}\r\nConnection: close\r\n\r\n`);
      socket.destroy();
    });

    proxyReq.on('error', () => {
      if (!socket.destroyed) {
        socket.write('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n');
        socket.destroy();
      }
    });
    proxyReq.end();
  });

  return { server, config: cfg };
}

export function startShareServer() {
  const { server, config } = createShareServer();
  server.listen(config.port, config.host, () => {
    console.log(`[share-server] listening on http://${config.host}:${config.port}`);
    console.log(`[share-server] static root: ${config.distDir}`);
    console.log(`[share-server] read-only proxy -> ${config.upstream.origin} (token ${config.token ? 'configured' : 'MISSING'})`);
    console.log(`[share-server] expose via Tailscale Funnel: tailscale funnel --bg ${config.port}`);
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  startShareServer();
}
