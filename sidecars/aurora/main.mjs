#!/usr/bin/env node
/**
 * AGY Aurora — Wallpaper & Web Media Studio sidecar.
 *
 * Zero-dependency Node.js (>= 20) HTTP server that exposes the Studio UI and the
 * `/api/wallpaper/*` REST surface on loopback only.
 *
 * Two supported launch modes:
 *
 *   1. Antigravity native sidecar
 *      Antigravity spawns `node main.mjs` and injects `SIDECAR_UI_PORT` +
 *      `SIDECAR_UI_TOKEN`. The host's boot URL already carries the token.
 *
 *   2. Standalone (`npm start`)
 *      No env is provided, so the server binds an ephemeral port and mints a
 *      one-time token, then prints the loopback URL (token included) to stdout.
 *
 * Either way the server only ever listens on 127.0.0.1, and the Studio alone is a
 * complete product: the optional main-window bridge (see `lib/window-bridge.mjs`)
 * only ever attaches when the host already published a `DevToolsActivePort`.
 */
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { detectLayout, pluginDataDir, resolveDevToolsPortFiles } from '../../lib/paths.mjs';
import { createWallpaperAutoRotator, createWallpaperStore } from '../../lib/wallpaper-store.mjs';
import { createWallpaperHttpHandler } from '../../lib/wallpaper-http.mjs';
import { hashSource, startWindowBridge } from '../../lib/window-bridge.mjs';
import { findPreloadJs, renderAuxPaneHtml } from '../../lib/aux-pane.mjs';

const LOOPBACK = '127.0.0.1';
const DEFAULT_LANGUAGE = 'zh-CN';
const VERSION = (() => {
  try {
    return JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))?.version || '1.2.11';
  } catch {
    return '1.2.11';
  }
})();

function readFirstEnv(env, names) {
  for (const name of names) {
    const value = env?.[name];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function parsePort(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return 0;
  const port = Number(String(raw).trim());
  return Number.isInteger(port) && port >= 0 && port <= 65535 ? port : 0;
}

/** Read a small JSON body (the Aux Pane's keyboard remote posts one action). */
function readJsonBody(req, maxBytes = 8 * 1024) {
  return new Promise(resolve => {
    let raw = '';
    let done = false;
    const finish = value => {
      if (done) return;
      done = true;
      resolve(value);
    };
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > maxBytes) {
        finish(null);
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw.trim()) {
        finish({});
        return;
      }
      try {
        finish(JSON.parse(raw));
      } catch {
        finish(null);
      }
    });
    req.on('error', () => finish(null));
  });
}

/**
 * Parse a permissive boolean env flag: `1`, `true`, `yes`, `on` (case-insensitive).
 * Anything else — including an unset flag — reads as false.
 */
function envFlag(env, name) {
  const raw = env?.[name];
  if (typeof raw === 'boolean') return raw;
  if (typeof raw !== 'string') return false;
  return /^(?:1|true|yes|on)$/i.test(raw.trim());
}

/** Read the scripts injected into the host window (engine → Studio UI → client). */
function readInjectables() {
  const read = name => {
    try {
      return readFileSync(new URL(`../../lib/${name}`, import.meta.url), 'utf8');
    } catch {
      return '';
    }
  };
  const engine = read('wallpaper-engine.js');
  // The Studio UI is injected too: the host panel mounts it as native DOM, so it
  // must already be defined in the window before `aurora-client.js` boots.
  const studio = read('wallpaper-ui.js');
  // Optional Antigravity host UI localization engine (MIT, adapted from agy-powertools).
  const hostI18n = read('host-i18n.js');
  const client = read('aurora-client.js');
  const parts = [engine, studio, hostI18n, client].filter(Boolean);
  // The client is mandatory; without it there is nothing to boot.
  return {
    engine,
    studio,
    hostI18n,
    client,
    source: engine && studio && client ? `${parts.join('\n;\n')}\n;` : ''
  };
}

/**
 * Start the AGY Aurora Studio server.
 *
 * @param {object} [opts]
 * @param {number} [opts.port]        Port to bind (0 = ephemeral).
 * @param {string} [opts.token]       Master token required for the Studio & REST API.
 * @param {string} [opts.dataDir]     Directory for wallpapers + state.json.
 * @param {string} [opts.host]        Bind host; loopback only.
 * @param {string} [opts.language]    Default Studio language tag.
 * @param {object} [opts.env]         Environment (defaults to process.env).
 * @param {object} [opts.store]       Pre-built store (mainly for tests).
 * @param {object} [opts.rotator]     Pre-built auto-rotator (mainly for tests).
 * @param {boolean} [opts.standalone] Force standalone mode (mint a token, print a URL).
 * @param {boolean} [opts.passiveRotator] Do not arm a local auto-rotate timer; the
 *   primary Antigravity bridge ticks instead. Mirrors `AGY_AURORA_PASSIVE_ROTATOR`.
 * @param {boolean} [opts.studioMutePreview] Mute the Studio's local preview so a
 *   media file never plays its audio twice. Mirrors `AGY_AURORA_MUTE_STUDIO_PREVIEW`.
 * @param {boolean} [opts.windowBridge] Enable the optional main-window backdrop
 *   bridge. Mirrors `AGY_AURORA_WINDOW_BRIDGE` (`0` disables it). Tests pass
 *   `false` so they never probe a live editor.
 * @param {Array<string|object>} [opts.portFiles] `DevToolsActivePort` candidates.
 *   Defaults to the standard per-platform locations; tests pass a mock file.
 * @param {(line: string) => void} [opts.log] Sink for human-readable log lines.
 * @returns {Promise<{ port:number, host:string, url:string, token:string, dataDir:string,
 *                     layout:string, server:import('node:http').Server, store:object,
 *                     rotator:object, handler:Function, bridge:object|null,
 *                     credentials:() => object, close:() => Promise<void> }>}
 */
export async function startWallpaperMediaServer(opts = {}) {
  const env = opts.env || process.env;
  const log = typeof opts.log === 'function' ? opts.log : line => process.stdout.write(`${line}\n`);

  const envPort = readFirstEnv(env, ['SIDECAR_UI_PORT', 'ANTIGRAVITY_SIDECAR_WEB_PORT', 'PORT']);
  const envToken = readFirstEnv(env, ['SIDECAR_UI_TOKEN', 'ANTIGRAVITY_SIDECAR_UI_TOKEN']);

  const port = opts.port !== undefined ? parsePort(opts.port) : parsePort(envPort);
  const dataDir = opts.dataDir || env.AGY_AURORA_DATA_DIR || pluginDataDir({ env });
  const language = opts.language || env.AGY_AURORA_LANGUAGE || DEFAULT_LANGUAGE;
  const layout = detectLayout({ env });

  const passiveRotator = opts.passiveRotator !== undefined
    ? opts.passiveRotator === true
    : envFlag(env, 'AGY_AURORA_PASSIVE_ROTATOR');
  const studioMutePreview = opts.studioMutePreview !== undefined
    ? opts.studioMutePreview === true
    : envFlag(env, 'AGY_AURORA_MUTE_STUDIO_PREVIEW');
  // The main-window bridge is OPT-IN: it is only armed when the packaged
  // `sidecar.json` (or a user) sets `AGY_AURORA_WINDOW_BRIDGE=1`, or when a caller
  // passes `windowBridge: true` / explicit `portFiles`. A test that boots this
  // server therefore never probes a live editor unless it hands over a mock port
  // file itself. `AGY_AURORA_WINDOW_BRIDGE=0` always wins.
  const bridgeForcedOff = String(env.AGY_AURORA_WINDOW_BRIDGE ?? '').trim() === '0';
  const windowBridgeEnabled = !bridgeForcedOff && (opts.windowBridge !== undefined
    ? opts.windowBridge === true
    : (opts.portFiles !== undefined || envFlag(env, 'AGY_AURORA_WINDOW_BRIDGE')));

  // In standalone mode (no injected token) we mint one and hand it over via the
  // printed URL, so the Studio is never reachable without a credential.
  const token = typeof opts.token === 'string' && opts.token.trim()
    ? opts.token.trim()
    : (envToken || randomBytes(24).toString('base64url'));
  const standalone = opts.standalone ?? !envToken;

  const store = opts.store || createWallpaperStore(dataDir);

  /** Inert stand-in used when this process must not own an auto-rotate timer. */
  const passiveRotatorStub = { sync: () => 0, onActivity: () => 0, getNextRotateAt: () => 0, getLastUserActionAt: () => 0, dispose: () => {} };
  const rotator = opts.rotator || (passiveRotator
    ? passiveRotatorStub
    : createWallpaperAutoRotator(store, {
        onRotate: () => { void bridge?.notifyChanged(); },
      }));

  /** Filled in once the port is known; `bridge` is declared first for the rotator. */
  let bridge = null;

  const handler = createWallpaperHttpHandler(store, {
    token,
    isEnabled: () => true,
    getLanguage: () => language,
    getNextRotateAt: () => rotator.getNextRotateAt(),
    onChange: state => {
      rotator.sync(state);
      void bridge?.notifyChanged();
    },
    studioMutePreview,
  });

  // A second process (or the primary bridge) may own this data dir: follow its
  // `library.json` writes so the Studio never shows a stale library.
  const stopWallpaperWatch = typeof store.watchExternal === 'function'
    ? store.watchExternal(nextState => {
        rotator.sync?.(nextState);
        void bridge?.notifyChanged();
      })
    : () => {};

  /** Constant-time-ish master-token comparison kept out of the shared handler path. */
  function matchesMasterToken(provided) {
    if (typeof provided !== 'string' || !provided) return false;
    const a = Buffer.from(provided, 'utf8');
    const b = Buffer.from(token, 'utf8');
    return a.length === b.length && a.equals(b);
  }

  function readToken(req, url) {
    const header = req.headers?.['x-agy-sidecar-token'] || req.headers?.['x-sidecar-token'];
    const fromHeader = String(Array.isArray(header) ? header[0] : header || '').trim();
    if (fromHeader) return fromHeader;
    return (url.searchParams.get('token') || '').trim();
  }

  const preloadJs = findPreloadJs(env);

  function isLoopbackHostHeader(req) {
    const raw = String(req.headers?.host || '').trim().toLowerCase();
    return /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/.test(raw);
  }

  const server = createServer((req, res) => {
    let url;
    try {
      url = new URL(req.url || '/', `http://${LOOPBACK}:${port || 0}`);
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Bad request' }));
      return;
    }

    const handle = async () => {
      // The wallpaper handler owns `/`, `/wallpaper` and everything under
      // `/api/wallpaper`; it performs its own ticket/master-token checks.
      if (await handler(req, res, url)) return;

      if (!isLoopbackHostHeader(req)) {
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: 'Forbidden host' }));
        return;
      }

      // Native sidecar Aux Pane routes (no X-Frame-Options so AGY Lab / Antigravity
      // can frame them in the right-hand plugin pane; contains zero secrets).
      if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname === '/preload.js') {
        const body = Buffer.from(preloadJs, 'utf8');
        res.writeHead(200, {
          'Content-Type': 'application/javascript; charset=utf-8',
          'Content-Length': String(body.length),
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'no-referrer'
        });
        res.end(req.method === 'HEAD' ? undefined : body);
        return;
      }
      if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname === '/aux') {
        const html = renderAuxPaneHtml({ version: VERSION, language });
        const body = Buffer.from(html, 'utf8');
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Length': String(body.length),
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'no-referrer'
        });
        res.end(req.method === 'HEAD' ? undefined : body);
        return;
      }

      const provided = readToken(req, url);
      if (!matchesMasterToken(provided) && !handler.verifyStudioToken?.(provided)) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }));
        return;
      }

      if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname === '/api/aurora/status') {
        const payload = {
          ok: true,
          version: VERSION,
          layout,
          windowBridgeEnabled,
          bridge: bridge ? bridge.getStatus() : { enabled: false, state: 'disabled' }
        };
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(req.method === 'HEAD' ? undefined : JSON.stringify(payload));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/aurora/open-studio') {
        const opened = bridge ? await bridge.openStudio() : false;
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, opened }));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/aurora/remote') {
        // Aux Pane keyboard remote: the pane lives in its own iframe, so Space /
        // Arrow keys are forwarded into the main-window engine through the bridge.
        const raw = await readJsonBody(req).catch(() => null);
        const action = raw && typeof raw.action === 'string' ? raw.action : '';
        const seconds = Number(raw?.seconds);
        const applied = bridge ? await bridge.remoteControl(action, seconds) : false;
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, applied, action }));
        return;
      }

      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ ok: false, error: 'Not found' }));
    };

    handle().catch(() => {
      if (res.headersSent) {
        if (!res.writableEnded) res.end();
        return;
      }
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: false, error: 'Internal Aurora error' }));
    });
  });

  await new Promise((resolve, reject) => {
    const onError = error => {
      server.off('listening', onListening);
      reject(error);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, LOOPBACK);
  });

  const address = server.address();
  const boundPort = typeof address === 'object' && address ? address.port : port;
  const url = `http://${LOOPBACK}:${boundPort}/?token=${encodeURIComponent(token)}`;
  const apiBase = `${LOOPBACK}:${boundPort}`;

  /**
   * The credentials `aurora-client.js` needs to draw the backdrop in the host
   * window. A *scoped* Studio token is issued each time (short TTL, no master
   * token, never placed in a media URL), so a rotated token also rotates here.
   */
  function credentials() {
    const studioToken = handler.issueStudioToken?.() || '';
    return {
      apiBase: `http://${apiBase}/api/wallpaper`,
      token: studioToken,
      studioUrl: `http://${apiBase}/`,
      locale: language,
      label: 'AGY 极光炫影',
    };
  }

  /** Bootstrap bundle for the main-window bridge (engine + client + config). */
  const injectables = readInjectables();
  function getBootBundle() {
    if (!injectables.source) return null;
    return {
      source: injectables.source,
      hash: hashSource(injectables.source),
      config: credentials(),
    };
  }

  if (windowBridgeEnabled) {
    const portFiles = opts.portFiles !== undefined
      ? opts.portFiles
      : resolveDevToolsPortFiles({ env });
    bridge = startWindowBridge({
      portFiles,
      getBootBundle,
      isEnabled: () => true,
      studioOrigin: `http://${apiBase}`,
      env,
      log,
      retryMs: opts.bridgeRetryMs,
    });
  }

  // Warm the rotator so a persisted auto-rotate schedule resumes immediately.
  void rotator.sync();

  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    stopWallpaperWatch();
    bridge?.stop();
    bridge = null;
    await new Promise(resolve => {
      server.close(() => resolve());
      server.closeAllConnections?.();
    });
    rotator.dispose();
  }

  if (standalone) {
    log('[agy-aurora] AGY Aurora Studio is running (standalone loopback mode).');
    log(`[agy-aurora] Host layout: ${layout}.`);
    log(`[agy-aurora] Open: ${url}`);
    log(`[agy-aurora] Data: ${dataDir}`);
    log('[agy-aurora] Press Ctrl+C to stop.');
  } else {
    log(`[agy-aurora] Studio listening on ${LOOPBACK}:${boundPort} (${layout} layout).`);
  }

  return {
    port: boundPort,
    host: LOOPBACK,
    url,
    token,
    dataDir,
    layout,
    server,
    store,
    rotator,
    handler,
    bridge,
    credentials,
    getBootBundle,
    passiveRotator,
    studioMutePreview,
    close,
  };
}

const isDirectRun = (() => {
  if (!process.argv[1]) return false;
  const norm = p => {
    let resolved = p;
    try { resolved = realpathSync(p); } catch {}
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  };
  return norm(fileURLToPath(import.meta.url)) === norm(process.argv[1]);
})();

if (isDirectRun) {
  const instance = await startWallpaperMediaServer();

  let shuttingDown = false;
  const shutdown = signal => {
    if (shuttingDown) return;
    shuttingDown = true;
    process.stdout.write(`[agy-aurora] ${signal} received — shutting down.\n`);
    instance.close().then(
      () => process.exit(0),
      () => process.exit(1)
    );
    // Never hang a restart-policy supervisor on a stuck handle.
    setTimeout(() => process.exit(0), 4000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGHUP', () => shutdown('SIGHUP'));
}

export default startWallpaperMediaServer;
