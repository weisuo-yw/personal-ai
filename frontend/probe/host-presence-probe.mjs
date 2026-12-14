import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_CANDIDATES = [
  path.join(__dirname, 'probe-config.json'),
  path.join(__dirname, 'config.local.json'),
  path.join(__dirname, 'probe-config.example.json'),
  path.join(__dirname, 'config.example.json'),
];
const PY_HELPER = path.join(__dirname, 'capture_screen.py');

const FORBIDDEN_KEYS = new Set(['screenThumbnail', 'screenshot', 'thumbnail', 'image', 'base64', 'windowTitle']);

export function loadConfig(candidates = CONFIG_CANDIDATES) {
  for (const file of candidates) {
    if (fs.existsSync(file)) {
      const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
      return { cfg, configFile: path.basename(file) };
    }
  }
  throw new Error('No probe config file found');
}

export function getEndpoint(cfg) {
  if (cfg.endpoint) return String(cfg.endpoint);
  const base = String(cfg.serverUrl || 'http://localhost:3456').replace(/\/+$/, '');
  return `${base}/ipc/host/presence`;
}

function findPythonExe() {
  const candidates = [
    'C:/Program Files/Blender Foundation/Blender 5.3/5.3/python/bin/python.exe',
    'C:/Program Files/Blender Foundation/Blender 5.2/5.2/python/bin/python.exe',
    'C:/Program Files/Blender Foundation/Blender 4.3/4.3/python/bin/python.exe',
    'python',
  ];
  for (const c of candidates) {
    if (c === 'python' || fs.existsSync(c)) return c;
  }
  return null;
}

function getProcessNameByPid(pid) {
  if (!pid) return null;
  try {
    const out = execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], {
      encoding: 'utf8',
      windowsHide: true,
    });
    const line = out.trim().split(/\r?\n/)[0] || '';
    const match = /^"([^"]+)"/.exec(line);
    return match ? match[1].replace(/\.exe$/i, '') : null;
  } catch {
    return null;
  }
}

export function resolveAppLabel(procName, appLabels) {
  if (!procName || !appLabels) return null;
  if (appLabels[procName]) return String(appLabels[procName]);
  const lower = procName.toLowerCase();
  for (const [k, v] of Object.entries(appLabels)) {
    if (k.toLowerCase() === lower) return String(v);
  }
  return null;
}

/**
 * Builds the privacy-hardened host presence payload:
 * - Strictly excludes any screenshot, thumbnail, base64 image, or raw windowTitle.
 * - Keeps safe metadata fields for Terrarium backend & study monitor display.
 */
export function buildSafePresencePayload({
  procName = '',
  appLabels = null,
  idleSeconds = 0,
  forceStatus = '',
  hostname = os.hostname(),
  now = Date.now(),
} = {}) {
  const status = forceStatus === 'offline' ? 'offline' : 'online';
  const activeApp = status === 'offline' ? '' : procName || 'Desktop';
  const activeAppLabel = status === 'offline' ? null : resolveAppLabel(procName, appLabels);
  const safeIdle = Number.isFinite(Number(idleSeconds)) ? Math.max(0, Math.round(Number(idleSeconds))) : 0;
  const ts = Number.isFinite(Number(now)) ? Math.round(Number(now)) : Date.now();
  return {
    status,
    activeApp,
    activeAppLabel,
    idleSeconds: safeIdle,
    hostname: String(hostname || ''),
    ts,
    timestamp: new Date(ts).toISOString(),
  };
}

export function assertPrivacySafePayload(payload) {
  for (const key of Object.keys(payload || {})) {
    if (FORBIDDEN_KEYS.has(key)) {
      throw new Error(`Privacy violation: forbidden key "${key}" present in host presence payload`);
    }
    const val = payload[key];
    if (typeof val === 'string' && /^data:image\//i.test(val)) {
      throw new Error(`Privacy violation: image data URI found in "${key}"`);
    }
  }
}

export async function samplePresence(cfg, forceStatus = '') {
  const pythonExe = findPythonExe();
  let meta = { pid: 0, idleSeconds: 0 };

  if (pythonExe && forceStatus !== 'offline') {
    try {
      const out = execFileSync(pythonExe, [PY_HELPER], {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 5000,
      });
      meta = JSON.parse(out.trim());
    } catch {
      // Headless / locked session fallback
    }
  }

  const procName = getProcessNameByPid(meta.pid);
  const payload = buildSafePresencePayload({
    procName,
    appLabels: cfg.appLabels,
    idleSeconds: meta.idleSeconds || 0,
    forceStatus,
  });
  assertPrivacySafePayload(payload);
  return payload;
}

async function postPresence(cfg, payload) {
  assertPrivacySafePayload(payload);
  const endpoint = getEndpoint(cfg);
  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Terrarium-Token': cfg.token || '',
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(6000),
  });
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status} ${resp.statusText}`);
  }
  return resp.json().catch(() => payload);
}

async function runOnce(cfg, configFile, { dryRun, testOnce }) {
  const payload = await samplePresence(cfg);
  const endpoint = getEndpoint(cfg);
  if (dryRun) {
    console.log(`=== DRY RUN PRESENCE PAYLOAD (${configFile}) ===`);
    console.log(`endpoint: ${endpoint}`);
    console.log(JSON.stringify(payload, null, 2));
    console.log('privacy check: PASS (no screenshot/thumbnail/windowTitle)');
    return;
  }

  try {
    const res = await postPresence(cfg, payload);
    if (testOnce) {
      const appShow = res.activeAppLabel || res.activeApp || 'none';
      console.log(`[probe] 连通成功! status=${res.status || 'online'} activeApp=${appShow} idle=${res.idleSeconds ?? payload.idleSeconds}s`);
    }
  } catch (err) {
    if (testOnce) {
      console.error(`[probe] 连通失败 (${endpoint}): ${err instanceof Error ? err.message : String(err)}`);
      process.exitCode = 1;
    }
  }
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const once = args.has('--once');
  const testOnce = args.has('--test-once');
  const dryRun = args.has('--dry-run');

  const { cfg, configFile } = loadConfig();
  await runOnce(cfg, configFile, { dryRun, testOnce });
  if (once || testOnce || dryRun) return;

  const intervalMs = Math.max(10_000, (cfg.intervalSec || cfg.intervalSeconds || 60) * 1000);
  const timer = setInterval(() => {
    void runOnce(cfg, configFile, { dryRun: false, testOnce: false });
  }, intervalMs);

  const shutdown = async () => {
    clearInterval(timer);
    try {
      const offlinePayload = await samplePresence(cfg, 'offline');
      await postPresence(cfg, offlinePayload);
    } catch {
      // ignore shutdown error
    }
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  void main();
}
