/**
 * AGY Aurora — optional main-window bridge.
 *
 * The Studio (a loopback HTTP server) is always fully usable on its own. This
 * module is the *opt-in* extra that makes the wallpaper cover the entire AGY Lab
 * / Antigravity window instead of only the Studio pane: if — and only if — the
 * host has left a standard `DevToolsActivePort` handshake file behind, we attach
 * to that host's own renderer over the Chrome DevTools Protocol and evaluate two
 * self-contained classic scripts in it.
 *
 * Hard rules this file obeys, by construction:
 *
 *   * It never launches, restarts or re-flags Electron. It never patches any
 *     application archive, never disables a security policy, and never touches
 *     `config.json`. It reads a file the host already wrote and speaks to a
 *     debugger the host already opened.
 *   * No `DevToolsActivePort` file → we log once, retry on a gentle backoff, and
 *     the Studio keeps working exactly as before.
 *   * `AGY_AURORA_WINDOW_BRIDGE=0` disables the whole thing before any socket is
 *     opened. Tests therefore never probe a live editor unless they hand over an
 *     explicit mock `portFiles`.
 *
 * Zero dependencies: Node's built-in `WebSocket` when present (Node >= 22),
 * otherwise a minimal RFC 6455 client so Node 20 still works.
 */
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import net from 'node:net';
import { resolveDevToolsPortFiles, parseDevToolsActivePort } from './paths.mjs';

const DEFAULT_PROBE_TIMEOUT_MS = 4000;
const DEFAULT_EVAL_TIMEOUT_MS = 10000;
const DEFAULT_RETRY_MS = 15000;
const DEFAULT_HEARTBEAT_MS = 20 * 60 * 1000;
const MAX_PORT_FILE_BYTES = 4096;
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/** Pages that are never the app shell: devtools, extensions, blank tabs, plugins. */
const IGNORED_URL_RE = /^(?:devtools:|chrome-extension:|chrome:|about:|edge:|plugin:|vscode-webview:|blob:|data:)/i;

function hashSource(text) {
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

/** Read a `DevToolsActivePort` file, returning `{ port, browserPath }` or null. */
export function readDevToolsActivePort(filePath) {
  if (typeof filePath !== 'string' || !filePath) return null;
  let raw;
  try {
    raw = readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
  if (raw.length > MAX_PORT_FILE_BYTES) return null;
  return parseDevToolsActivePort(raw);
}

/**
 * Normalize the caller's `portFiles` into `{ layout, path, port }[]`.
 * Accepts plain strings, `{ path }` objects and `{ port }` objects.
 */
function normalizePortFiles(portFiles, env) {
  const input = Array.isArray(portFiles)
    ? portFiles
    : (portFiles && typeof portFiles === 'object' ? [portFiles] : null);
  const list = input || resolveDevToolsPortFiles({ env });
  const out = [];
  for (const entry of list) {
    if (typeof entry === 'string' && entry) {
      out.push({ layout: 'custom', path: entry, port: 0 });
      continue;
    }
    if (!entry || typeof entry !== 'object') continue;
    const path = typeof entry.path === 'string' ? entry.path : '';
    const port = Number.isInteger(entry.port) && entry.port >= 1 && entry.port <= 65535 ? entry.port : 0;
    if (!path && !port) continue;
    out.push({ layout: typeof entry.layout === 'string' ? entry.layout : 'custom', path, port });
  }
  return out;
}

/**
 * Is this CDP target the app shell we should draw behind?
 *
 * The main renderer must be a real `page`; devtools, extension pages, blank tabs,
 * `plugin://` documents and our own Studio page are excluded. AGY Lab's shell is
 * itself served from loopback HTTPS, so loopback pages are *not* excluded wholesale
 * — only the exact Studio origin is. A remote website open in the host's built-in
 * browser is a `page` too, and is never the shell: injecting there would run the
 * engine (and its scoped token) inside a third-party origin.
 */
export function isMainWindowTarget(target, { studioOrigin = '' } = {}) {
  if (!target || typeof target !== 'object') return false;
  if (target.type !== 'page') return false;
  const url = typeof target.url === 'string' ? target.url.trim() : '';
  if (!url || IGNORED_URL_RE.test(url)) return false;
  if (typeof target.webSocketDebuggerUrl !== 'string' || !target.webSocketDebuggerUrl) return false;
  if (!isAppShellUrl(url)) return false;
  if (studioOrigin) {
    try {
      if (new URL(url).origin === new URL(studioOrigin).origin) return false;
    } catch {
      // A malformed URL on either side just means "not our Studio".
    }
  }
  return true;
}

/** The shell is app-local (`vscode-file:` / `file:` / `app:`) or served from loopback. */
function isAppShellUrl(url) {
  let parsed;
  try { parsed = new URL(url); } catch { return false; }
  if (['vscode-file:', 'file:', 'app:'].includes(parsed.protocol)) return true;
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  return ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname.toLowerCase());
}

/** Prefer the shell that visibly owns a title, then the first usable page. */
export function pickMainWindowTarget(targets, opts = {}) {
  const usable = (Array.isArray(targets) ? targets : []).filter(t => isMainWindowTarget(t, opts));
  if (!usable.length) return null;
  const titled = usable.filter(t => typeof t.title === 'string' && t.title.trim() && t.title !== 'about:blank');
  return titled[0] || usable[0];
}

// --- RFC 6455 client (only used when the platform has no global WebSocket) ----

function encodeClientFrame(opcode, payload) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload || '', 'utf8');
  const length = data.length;
  let header;
  if (length < 126) {
    header = Buffer.alloc(2);
    header[1] = 0x80 | length;
  } else if (length < 65536) {
    header = Buffer.alloc(4);
    header[1] = 0x80 | 126;
    header.writeUInt16BE(length, 2);
  } else {
    header = Buffer.alloc(10);
    header[1] = 0x80 | 127;
    header.writeBigUInt64BE(BigInt(length), 2);
  }
  header[0] = 0x80 | opcode; // FIN + opcode
  const mask = randomBytes(4);
  const masked = Buffer.allocUnsafe(length);
  for (let i = 0; i < length; i += 1) masked[i] = data[i] ^ mask[i & 3];
  return Buffer.concat([header, mask, masked]);
}

function decodeServerFrame(buffer) {
  if (buffer.length < 2) return null;
  const first = buffer[0];
  const second = buffer[1];
  const fin = (first & 0x80) !== 0;
  const opcode = first & 0x0f;
  const masked = (second & 0x80) !== 0;
  let length = second & 0x7f;
  let offset = 2;
  if (length === 126) {
    if (buffer.length < 4) return null;
    length = buffer.readUInt16BE(2);
    offset = 4;
  } else if (length === 127) {
    if (buffer.length < 10) return null;
    const big = buffer.readBigUInt64BE(2);
    if (big > BigInt(8 * 1024 * 1024)) return null;
    length = Number(big);
    offset = 10;
  }
  let maskKey = null;
  if (masked) {
    if (buffer.length < offset + 4) return null;
    maskKey = buffer.subarray(offset, offset + 4);
    offset += 4;
  }
  if (buffer.length < offset + length) return null;
  const payload = Buffer.from(buffer.subarray(offset, offset + length));
  if (maskKey) for (let i = 0; i < payload.length; i += 1) payload[i] ^= maskKey[i & 3];
  return { fin, opcode, payload, consumed: offset + length };
}

/** Minimal client transport over `net` — same surface as the built-in WebSocket. */
function openRawSocket(url, { openTimeoutMs }) {
  return new Promise((resolve, reject) => {
    let link;
    try {
      link = new URL(url);
    } catch {
      reject(new Error('Invalid CDP WebSocket URL'));
      return;
    }
    if (link.protocol !== 'ws:' && link.protocol !== 'wss:') {
      reject(new Error('Unsupported CDP WebSocket protocol'));
      return;
    }
    const key = randomBytes(16).toString('base64');
    const port = Number(link.port) || (link.protocol === 'wss:' ? 443 : 80);
    const socket = net.connect({ host: link.hostname, port });
    const messageHandlers = new Set();
    const closeHandlers = new Set();
    let settled = false;
    let upgraded = false;
    let pending = Buffer.alloc(0);
    let fragments = [];

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(new Error('CDP handshake timed out'));
    }, openTimeoutMs);
    timer.unref?.();

    function emitClose() {
      for (const handler of closeHandlers) {
        try { handler(); } catch {}
      }
    }

    function fail(error) {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        socket.destroy();
        reject(error);
        return;
      }
      emitClose();
    }

    socket.on('error', error => fail(error));
    socket.on('close', () => {
      const wasOpen = settled && upgraded;
      if (!wasOpen) {
        fail(new Error('CDP socket closed'));
        return;
      }
      emitClose();
    });

    socket.on('connect', () => {
      const path = `${link.pathname || '/'}${link.search || ''}`;
      socket.write(
        `GET ${path} HTTP/1.1\r\n` +
        `Host: ${link.host}\r\n` +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        `Sec-WebSocket-Key: ${key}\r\n` +
        'Sec-WebSocket-Version: 13\r\n' +
        '\r\n',
        'latin1'
      );
    });

    socket.on('data', chunk => {
      pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
      if (!upgraded) {
        const end = pending.indexOf('\r\n\r\n');
        if (end < 0) {
          if (pending.length > 16 * 1024) fail(new Error('CDP handshake response too large'));
          return;
        }
        const head = pending.subarray(0, end).toString('latin1');
        pending = pending.subarray(end + 4);
        if (!/^HTTP\/1\.1 101/i.test(head)) {
          fail(new Error('CDP endpoint refused the WebSocket upgrade'));
          return;
        }
        const accept = createHash('sha1').update(`${key}${WS_GUID}`).digest('base64');
        const acceptLine = /sec-websocket-accept:\s*(\S+)/i.exec(head);
        if (!acceptLine || acceptLine[1] !== accept) {
          fail(new Error('CDP WebSocket accept key mismatch'));
          return;
        }
        upgraded = true;
        settled = true;
        clearTimeout(timer);
        resolve({
          send(text) {
            if (socket.destroyed) throw new Error('CDP socket closed');
            socket.write(encodeClientFrame(0x1, text));
          },
          onMessage(handler) { messageHandlers.add(handler); },
          onClose(handler) { closeHandlers.add(handler); },
          close() {
            try { socket.write(encodeClientFrame(0x8, Buffer.alloc(0))); } catch {}
            socket.destroy();
          }
        });
      }
      for (;;) {
        const frame = decodeServerFrame(pending);
        if (!frame) break;
        pending = pending.subarray(frame.consumed);
        if (frame.opcode === 0x9) {
          try { socket.write(encodeClientFrame(0xA, frame.payload)); } catch {}
          continue;
        }
        if (frame.opcode === 0x8) {
          socket.destroy();
          emitClose();
          return;
        }
        if (frame.opcode === 0x0) {
          fragments.push(frame.payload);
          if (!frame.fin) continue;
          const joined = Buffer.concat(fragments);
          fragments = [];
          for (const handler of messageHandlers) {
            try { handler(joined.toString('utf8')); } catch {}
          }
          continue;
        }
        if (frame.opcode === 0x1 || frame.opcode === 0x2) {
          if (!frame.fin) {
            fragments = [frame.payload];
            continue;
          }
          fragments = [];
          for (const handler of messageHandlers) {
            try { handler(frame.payload.toString('utf8')); } catch {}
          }
        }
      }
    });
  });
}

/** Open a CDP transport, preferring the runtime's own WebSocket implementation. */
async function openTransport(url, { openTimeoutMs }) {
  if (typeof globalThis.WebSocket === 'function') {
    return new Promise((resolve, reject) => {
      let socket;
      try {
        socket = new globalThis.WebSocket(url);
      } catch (error) {
        reject(error);
        return;
      }
      const timer = setTimeout(() => {
        try { socket.close(); } catch {}
        reject(new Error('CDP handshake timed out'));
      }, openTimeoutMs);
      timer.unref?.();
      const messageHandlers = new Set();
      const closeHandlers = new Set();
      socket.addEventListener('message', event => {
        const text = typeof event.data === 'string' ? event.data : Buffer.from(event.data).toString('utf8');
        for (const handler of messageHandlers) {
          try { handler(text); } catch {}
        }
      });
      socket.addEventListener('close', () => {
        for (const handler of closeHandlers) {
          try { handler(); } catch {}
        }
      });
      socket.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error('CDP endpoint unavailable'));
      });
      socket.addEventListener('open', () => {
        clearTimeout(timer);
        resolve({
          send(text) {
            if (socket.readyState !== 1) throw new Error('CDP socket closed');
            socket.send(text);
          },
          onMessage(handler) { messageHandlers.add(handler); },
          onClose(handler) { closeHandlers.add(handler); },
          close() { try { socket.close(); } catch {} }
        });
      });
    });
  }
  return openRawSocket(url, { openTimeoutMs });
}

/** JSON-RPC-over-WebSocket client with per-request timeouts. */
async function connectCdp(url, { openTimeoutMs = DEFAULT_PROBE_TIMEOUT_MS, evalTimeoutMs = DEFAULT_EVAL_TIMEOUT_MS } = {}) {
  const transport = await openTransport(url, { openTimeoutMs });
  const pending = new Map();
  const events = new Set();
  const closeEvents = new Set();
  let sequence = 0;
  let closed = false;

  const settleAll = () => {
    if (closed) return;
    closed = true;
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('CDP connection closed'));
    }
    pending.clear();
    for (const handler of closeEvents) {
      try { handler(); } catch {}
    }
  };

  transport.onClose(settleAll);
  transport.onMessage(text => {
    let message;
    try {
      message = JSON.parse(text);
    } catch {
      return;
    }
    if (message && message.id !== undefined && pending.has(message.id)) {
      const entry = pending.get(message.id);
      pending.delete(message.id);
      clearTimeout(entry.timer);
      if (message.error) entry.reject(new Error(String(message.error.message || 'CDP error')));
      else entry.resolve(message.result);
      return;
    }
    for (const handler of events) {
      try { handler(message); } catch {}
    }
  });

  return {
    get closed() { return closed; },
    onEvent(handler) { events.add(handler); },
    onClose(handler) {
      if (closed) {
        try { handler(); } catch {}
        return;
      }
      closeEvents.add(handler);
    },
    send(method, params = {}, { timeoutMs = evalTimeoutMs } = {}) {
      if (closed) return Promise.reject(new Error('CDP connection closed'));
      return new Promise((resolve, reject) => {
        const id = ++sequence;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`${method} timed out`));
        }, timeoutMs);
        timer.unref?.();
        pending.set(id, { resolve, reject, timer });
        try {
          transport.send(JSON.stringify({ id, method, params }));
        } catch (error) {
          clearTimeout(timer);
          pending.delete(id);
          reject(error);
        }
      });
    },
    close() {
      settleAll();
      transport.close();
    }
  };
}

/** `fetch` a CDP HTTP endpoint with a hard timeout (loopback only). */
async function fetchJson(url, { timeoutMs = DEFAULT_PROBE_TIMEOUT_MS } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`CDP endpoint returned ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Compose the bootstrap expression evaluated inside the renderer.
 *
 * The (large) engine + client source is only re-sent when its hash changes; the
 * small `boot(config)` call always runs so a refreshed Studio token takes effect
 * without resending ~100 KB.
 */
export function buildBootstrapExpression({ source = '', hash = '', config = {} } = {}) {
  const libHash = hash || hashSource(source);
  const configJson = JSON.stringify(config ?? {})
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  // A new bundle must tear the previous instance down first: otherwise its engine,
  // panel, poll timer and listeners keep running old code next to the new one.
  return `(function(){try{
if(globalThis.__agyAuroraLibHash!==${JSON.stringify(libHash)}){if(typeof globalThis.__agyAuroraDispose==='function'){globalThis.__agyAuroraDispose();}
${source}
globalThis.__agyAuroraLibHash=${JSON.stringify(libHash)};}
if(globalThis.__agyAuroraClient&&typeof globalThis.__agyAuroraClient.boot==='function'){globalThis.__agyAuroraClient.boot(${configJson});return 'ok';}
return 'client-missing';}catch(error){return 'error:'+String(error&&error.message||error);}})()`;
}

/**
 * Start the optional main-window bridge.
 *
 * @param {object} [opts]
 * @param {Array<string|object>} [opts.portFiles] `DevToolsActivePort` candidates.
 * @param {() => ({ source: string, hash?: string, config?: object })} [opts.getBootBundle]
 *   Returns the bootstrap payload. Called on attach and on every heartbeat so a
 *   rotated Studio token reaches the renderer.
 * @param {() => boolean} [opts.isEnabled] Extra gate (e.g. the wallpaper service is
 *   switched off in the Studio).
 * @param {(status: object) => void} [opts.onStatus] Receives `{ state, detail, ... }`.
 * @param {string} [opts.studioOrigin] The Studio origin, excluded from target picking.
 * @param {object} [opts.env] Environment (defaults to `process.env`).
 * @param {(line: string) => void} [opts.log] Sink for human-readable log lines.
 * @returns {{ notifyChanged: Function, getStatus: Function, stop: Function }}
 */
export function startWindowBridge(opts = {}) {
  const env = opts.env || process.env;
  const log = typeof opts.log === 'function' ? opts.log : () => {};
  const getBootBundle = typeof opts.getBootBundle === 'function' ? opts.getBootBundle : () => null;
  const isEnabled = typeof opts.isEnabled === 'function' ? opts.isEnabled : () => true;
  const onStatus = typeof opts.onStatus === 'function' ? opts.onStatus : () => {};
  const studioOrigin = typeof opts.studioOrigin === 'string' ? opts.studioOrigin : '';
  const retryMs = Number.isInteger(opts.retryMs) && opts.retryMs > 0 ? opts.retryMs : DEFAULT_RETRY_MS;
  const heartbeatMs = Number.isInteger(opts.heartbeatMs) && opts.heartbeatMs > 0 ? opts.heartbeatMs : DEFAULT_HEARTBEAT_MS;
  const probeTimeoutMs = Number.isInteger(opts.probeTimeoutMs) && opts.probeTimeoutMs > 0 ? opts.probeTimeoutMs : DEFAULT_PROBE_TIMEOUT_MS;
  const evalTimeoutMs = Number.isInteger(opts.evalTimeoutMs) && opts.evalTimeoutMs > 0 ? opts.evalTimeoutMs : DEFAULT_EVAL_TIMEOUT_MS;
  const disabled = String(env.AGY_AURORA_WINDOW_BRIDGE ?? '').trim() === '0';
  const portFiles = disabled ? [] : normalizePortFiles(opts.portFiles, env);

  let stopRequested = false;
  let client = null;
  let scriptId = '';
  let retryTimer = null;
  let heartbeatTimer = null;
  let connecting = false;
  let pendingChanged = false;
  let announcedMissing = false;
  let status = {
    enabled: !disabled && portFiles.length > 0,
    state: disabled ? 'disabled' : 'idle',
    detail: disabled ? 'AGY_AURORA_WINDOW_BRIDGE=0' : '',
    portFile: '',
    targetUrl: '',
    attachedOnce: false,
    injections: 0,
    lastError: ''
  };

  function publish(patch = {}) {
    status = { ...status, ...patch };
    try {
      onStatus({ ...status });
    } catch {}
  }

  function clearTimers() {
    if (retryTimer) clearTimeout(retryTimer);
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    retryTimer = null;
    heartbeatTimer = null;
  }

  function scheduleRetry() {
    if (stopRequested || retryTimer || !portFiles.length) return;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void attach();
    }, retryMs);
    retryTimer.unref?.();
  }

  function detach(reason) {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatTimer = null;
    // Drop the reference first: closing fires `onClose`, which re-enters here.
    const dying = client;
    client = null;
    scriptId = '';
    if (dying) {
      try { dying.close(); } catch {}
    }
    if (!stopRequested) {
      publish({ state: 'detached', detail: reason || 'connection lost' });
      scheduleRetry();
    }
  }

  function resolveEndpoint() {
    for (const candidate of portFiles) {
      const parsed = candidate.path
        ? readDevToolsActivePort(candidate.path)
        : (candidate.port ? { port: candidate.port, browserPath: '' } : null);
      if (!parsed) continue;
      return { ...candidate, ...parsed };
    }
    return null;
  }

  async function evaluate(expression) {
    if (!client) throw new Error('CDP connection closed');
    const result = await client.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: false,
      userGesture: false
    }, { timeoutMs: evalTimeoutMs });
    if (result?.exceptionDetails) {
      throw new Error(String(result.exceptionDetails.text || 'Script threw'));
    }
    return result?.result?.value;
  }

  /** (Re)inject engine + client, refreshing the scoped Studio token. */
  async function inject() {
    if (!client) return 'no-client';
    const bundle = getBootBundle();
    if (!bundle || typeof bundle.source !== 'string' || !bundle.source) return 'no-bundle';
    const expression = buildBootstrapExpression(bundle);

    // Reloads must restore the backdrop themselves; keep exactly one such script.
    if (scriptId) {
      await client.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: scriptId }, { timeoutMs: probeTimeoutMs }).catch(() => {});
      scriptId = '';
    }
    const added = await client.send('Page.addScriptToEvaluateOnNewDocument', { source: expression }, { timeoutMs: probeTimeoutMs })
      .catch(() => null);
    if (added?.identifier) scriptId = added.identifier;

    const value = await evaluate(expression);
    if (value === 'ok') {
      publish({ injections: status.injections + 1, lastError: '', state: 'attached' });
      return 'ok';
    }
    publish({ lastError: String(value || 'injection failed'), state: 'attached', detail: String(value || '') });
    return String(value || 'unknown');
  }

  async function attach() {
    if (stopRequested || connecting || client || disabled || !portFiles.length) return;
    connecting = true;
    try {
      if (isEnabled() !== true) {
        publish({ state: 'standby', detail: 'wallpaper service disabled' });
        scheduleRetry();
        return;
      }
      const endpoint = resolveEndpoint();
      if (!endpoint) {
        publish({ state: 'waiting', detail: 'no DevToolsActivePort yet' });
        if (!announcedMissing) {
          announcedMissing = true;
          log('[agy-aurora] No DevToolsActivePort found — main-window backdrop is unavailable; the Studio works on its own.');
        }
        scheduleRetry();
        return;
      }

      publish({ state: 'connecting', portFile: endpoint.path || `port ${endpoint.port}`, detail: '' });
      let targets;
      try {
        targets = await fetchJson(`http://127.0.0.1:${endpoint.port}/json/list`, { timeoutMs: probeTimeoutMs });
      } catch (error) {
        publish({ state: 'waiting', detail: `debugger unreachable: ${error?.message || error}` });
        scheduleRetry();
        return;
      }

      const target = pickMainWindowTarget(targets, { studioOrigin });
      if (!target) {
        publish({ state: 'waiting', detail: 'no main window target' });
        scheduleRetry();
        return;
      }

      const connection = await connectCdp(target.webSocketDebuggerUrl, {
        openTimeoutMs: probeTimeoutMs,
        evalTimeoutMs
      });
      if (stopRequested) {
        connection.close();
        return;
      }
      client = connection;
      connection.onClose(() => detach('renderer closed the debugger'));

      await connection.send('Page.enable', {}, { timeoutMs: probeTimeoutMs }).catch(() => {});
      const injected = await inject();

      publish({
        state: injected === 'ok' ? 'attached' : 'attached',
        detail: injected === 'ok' ? '' : injected,
        targetUrl: String(target.url || ''),
        attachedOnce: true
      });
      if (injected === 'ok') {
        announcedMissing = false;
        log(`[agy-aurora] Main-window backdrop attached to ${target.url || 'the app window'}.`);
      }

      heartbeatTimer = setInterval(() => {
        void (async () => {
          if (!client || stopRequested) return;
          try {
            await evaluate('globalThis.__agyAuroraClient ? "alive" : "gone"');
            await inject();
          } catch (error) {
            detach(error?.message || 'heartbeat failed');
          }
        })();
      }, heartbeatMs);
      heartbeatTimer.unref?.();

      if (pendingChanged) {
        pendingChanged = false;
        void notifyChanged();
      }
    } catch (error) {
      publish({ state: 'error', detail: String(error?.message || error) });
      detach(String(error?.message || error));
    } finally {
      connecting = false;
    }
  }

  async function notifyChanged() {
    if (stopRequested) return false;
    if (!client) {
      pendingChanged = true;
      scheduleRetry();
      return false;
    }
    try {
      await evaluate("try{window.dispatchEvent(new CustomEvent('agy-aurora-changed'))}catch(e){};'ok'");
      return true;
    } catch (error) {
      detach(String(error?.message || error));
      return false;
    }
  }

  async function openStudio() {
    if (stopRequested || !client) return false;
    try {
      const res = await evaluate("try{Boolean(globalThis.__agyAuroraClient&&globalThis.__agyAuroraClient.openStudio())}catch(e){false}");
      return Boolean(res?.result?.value);
    } catch {
      return false;
    }
  }

  /** Forward a keyboard remote action (play/pause, seek) into the main window engine. */
  async function remoteControl(action, arg) {
    if (stopRequested || !client) return false;
    const safeAction = action === 'togglePlay' || action === 'seekForward' || action === 'seekBackward' ? action : '';
    if (!safeAction) return false;
    const seconds = Number.isFinite(Number(arg)) ? Number(arg) : 5;
    try {
      const res = await evaluate(
        `try{Boolean(globalThis.__agyAuroraClient&&globalThis.__agyAuroraClient.remoteControl(${JSON.stringify(safeAction)},${seconds}))}catch(e){false}`
      );
      return Boolean(res?.result?.value);
    } catch {
      return false;
    }
  }

  function stop() {
    if (stopRequested) return;
    stopRequested = true;
    clearTimers();
    if (client) {
      // Best-effort cleanup inside the renderer before dropping the socket.
      const connection = client;
      client = null;
      void connection.send('Runtime.evaluate', {
        expression: 'try{globalThis.__agyAuroraDispose&&globalThis.__agyAuroraDispose()}catch(e){}'
      }, { timeoutMs: 1000 }).catch(() => {}).then(() => connection.close());
    }
    publish({ state: 'stopped', detail: '' });
  }

  publish({ enabled: !disabled && portFiles.length > 0, state: disabled ? 'disabled' : 'idle' });
  if (!disabled && portFiles.length) {
    // First probe is deferred a tick so a caller can wire `onStatus` handlers.
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void attach();
    }, 0);
    retryTimer.unref?.();
  }

  return {
    notifyChanged,
    openStudio,
    remoteControl,
    getStatus: () => ({ ...status }),
    stop,
    /** Exposed for tests and diagnostics: probe once, right now. */
    attachNow: () => attach()
  };
}

export {
  hashSource,
  normalizePortFiles,
  encodeClientFrame,
  decodeServerFrame,
  DEFAULT_RETRY_MS,
  DEFAULT_HEARTBEAT_MS
};
