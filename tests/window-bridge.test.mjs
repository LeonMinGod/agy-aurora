// AGY Aurora — main-window bridge tests.
//
// The bridge talks CDP to a host renderer. We must NEVER touch the live editor
// from a test, so everything here runs against a self-contained mock: a loopback
// HTTP server that serves `/json/list` and upgrades to a minimal RFC 6455
// WebSocket speaking just enough CDP to record what the bridge asked for.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  buildBootstrapExpression,
  decodeServerFrame,
  hashSource,
  isMainWindowTarget,
  normalizePortFiles,
  pickMainWindowTarget,
  readDevToolsActivePort,
  startWindowBridge,
} from '../lib/window-bridge.mjs';
import { parseDevToolsActivePort } from '../lib/paths.mjs';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/** Unmasked server->client text frame (the mock only ever sends text). */
function encodeServerFrame(text) {
  const payload = Buffer.from(text, 'utf8');
  const length = payload.length;
  let header;
  if (length < 126) {
    header = Buffer.from([0x81, length]);
  } else if (length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(length), 2);
  }
  return Buffer.concat([header, payload]);
}

/**
 * A loopback CDP double: `/json/list` plus a WebSocket that answers the handful of
 * methods the bridge uses and records every expression it was handed.
 */
async function startMockCdp({ targets = [], evaluate } = {}) {
  const calls = [];
  const expressions = [];
  const sockets = new Set();
  const waiters = [];
  let servedTargets = targets;
  let baseUrl = '';

  const notify = () => {
    for (const waiter of waiters.splice(0)) waiter();
  };

  const answer = (expression, method) => {
    if (typeof evaluate === 'function') {
      const custom = evaluate(expression, method);
      if (custom !== undefined) return custom;
    }
    if (method === 'Page.addScriptToEvaluateOnNewDocument') return { identifier: 'mock-script-1' };
    if (method === 'Page.removeScriptToEvaluateOnNewDocument') return {};
    if (method === 'Page.enable') return {};
    if (expression.includes('__agyAuroraLibHash')) return 'ok';
    if (expression.includes('dispatchEvent')) return 'ok';
    if (expression.includes('__agyAuroraClient ?')) return 'alive';
    if (expression.includes('__agyAuroraDispose')) return 'ok';
    return 'ok';
  };

  const server = createServer((req, res) => {
    if (req.url?.startsWith('/json/list')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(servedTargets));
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end('{}');
  });

  server.on('upgrade', (req, socket) => {
    const accept = createHash('sha1')
      .update(`${req.headers['sec-websocket-key']}${WS_GUID}`)
      .digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => sockets.delete(socket));

    let pending = Buffer.alloc(0);
    socket.on('data', chunk => {
      pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
      for (;;) {
        const frame = decodeServerFrame(pending);
        if (!frame) break;
        pending = pending.subarray(frame.consumed);
        if (frame.opcode === 0x8) {
          socket.destroy();
          return;
        }
        if (frame.opcode === 0x9) {
          // pong is not needed by the mock client
          continue;
        }
        if (frame.opcode !== 0x1) continue;
        let message;
        try {
          message = JSON.parse(frame.payload.toString('utf8'));
        } catch {
          continue;
        }
        calls.push(message);
        if (message?.method === 'Runtime.evaluate') expressions.push(String(message.params?.expression || ''));
        if (message?.id === undefined) continue;
        const value = answer(String(message.params?.expression || ''), message.method);
        const reply = message.method === 'Runtime.evaluate'
          ? { id: message.id, result: { result: { type: typeof value, value } } }
          : { id: message.id, result: value };
        socket.write(encodeServerFrame(JSON.stringify(reply)));
        notify();
      }
    });
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  baseUrl = `ws://127.0.0.1:${port}`;

  return {
    port,
    calls,
    expressions,
    /** Swap the served `/json/list` payload (e.g. publish the real socket URL). */
    setTargets(next) {
      servedTargets = (Array.isArray(next) ? next : []).map(target =>
        target && typeof target.webSocketDebuggerUrl === 'string' && target.webSocketDebuggerUrl.includes('placeholder')
          ? { ...target, webSocketDebuggerUrl: `${baseUrl}/devtools/page/${target.id || 'target-1'}` }
          : target);
    },
    get methods() { return calls.map(c => c.method); },
    async waitFor(predicate, { timeoutMs = 5000, label = 'condition' } = {}) {
      const started = Date.now();
      for (;;) {
        if (predicate()) return true;
        if (Date.now() - started > timeoutMs) throw new Error(`Timed out waiting for ${label}`);
        await new Promise(resolve => {
          waiters.push(resolve);
          setTimeout(resolve, 25);
        });
      }
    },
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise(resolve => server.close(resolve));
    }
  };
}

function makeTarget(overrides = {}) {
  return {
    id: 'target-1',
    type: 'page',
    title: 'AGY Lab',
    url: 'https://127.0.0.1:50999/c/abc123',
    webSocketDebuggerUrl: 'ws://127.0.0.1:1/devtools/page/target-1',
    ...overrides
  };
}

const SILENT = { log: () => {} };

let workspace;

before(async () => {
  workspace = await mkdtemp(join(tmpdir(), 'agy-aurora-bridge-'));
});

after(async () => {
  await rm(workspace, { recursive: true, force: true });
});

// --- pure helpers ---------------------------------------------------------

describe('DevToolsActivePort parsing', () => {
  test('reads the port and the browser path from a real file', async () => {
    const file = join(workspace, 'DevToolsActivePort-ok');
    await writeFile(file, '54321\n/devtools/browser/8a1b2c3d-0000-1111-2222-333344445555\n', 'utf8');
    assert.deepEqual(readDevToolsActivePort(file), {
      port: 54321,
      browserPath: '/devtools/browser/8a1b2c3d-0000-1111-2222-333344445555'
    });
  });

  test('a missing or malformed file is simply "not there yet"', async () => {
    assert.equal(readDevToolsActivePort(join(workspace, 'nope', 'DevToolsActivePort')), null);
    assert.equal(readDevToolsActivePort(''), null);
    assert.equal(readDevToolsActivePort(null), null);

    const junk = join(workspace, 'DevToolsActivePort-junk');
    await writeFile(junk, 'not-a-port\nwhatever\n', 'utf8');
    assert.equal(readDevToolsActivePort(junk), null);
  });

  test('parseDevToolsActivePort tolerates CRLF and a missing browser line', () => {
    assert.deepEqual(parseDevToolsActivePort('1234\r\n'), { port: 1234, browserPath: '' });
    assert.deepEqual(parseDevToolsActivePort('1234'), { port: 1234, browserPath: '' });
    assert.equal(parseDevToolsActivePort('0\n'), null);
    assert.equal(parseDevToolsActivePort('99999\n'), null);
    assert.equal(parseDevToolsActivePort(''), null);
  });
});

describe('port file candidates', () => {
  test('accepts strings, objects and bare ports', () => {
    const list = normalizePortFiles([
      'C:/x/DevToolsActivePort',
      { layout: 'antigravity', path: '/x/DevToolsActivePort' },
      { port: 9222 },
      { path: '' , port: 0 },
      null,
      42
    ], {});
    assert.deepEqual(list, [
      { layout: 'custom', path: 'C:/x/DevToolsActivePort', port: 0 },
      { layout: 'antigravity', path: '/x/DevToolsActivePort', port: 0 },
      { layout: 'custom', path: '', port: 9222 }
    ]);
  });

  test('falls back to the standard per-platform candidates', () => {
    const win = normalizePortFiles(undefined, { APPDATA: 'C:\\Users\\someone\\AppData\\Roaming' });
    assert.ok(win.length >= 1);
    assert.ok(win.every(entry => entry.path.endsWith('DevToolsActivePort')));
  });
});

describe('main-window target selection', () => {
  test('only a real page target qualifies', () => {
    assert.equal(isMainWindowTarget(makeTarget()), true);
    assert.equal(isMainWindowTarget(makeTarget({ type: 'iframe' })), false);
    assert.equal(isMainWindowTarget(makeTarget({ url: 'devtools://devtools/bundled/inspector.html' })), false);
    assert.equal(isMainWindowTarget(makeTarget({ url: 'chrome-extension://abc/popup.html' })), false);
    assert.equal(isMainWindowTarget(makeTarget({ url: 'about:blank' })), false);
    assert.equal(isMainWindowTarget(makeTarget({ url: 'plugin://swarm--swarm_board-1/' })), false);
    assert.equal(isMainWindowTarget(makeTarget({ webSocketDebuggerUrl: '' })), false);
    assert.equal(isMainWindowTarget(makeTarget({ url: '' })), false);
    assert.equal(isMainWindowTarget(null), false);
  });

  test("the Aurora Studio's own page is never adopted", () => {
    const studio = makeTarget({ url: 'http://127.0.0.1:41234/?token=abc' });
    assert.equal(isMainWindowTarget(studio, { studioOrigin: 'http://127.0.0.1:41234' }), false);
    // A different loopback port is a different page and stays eligible.
    assert.equal(isMainWindowTarget(studio, { studioOrigin: 'http://127.0.0.1:41235' }), true);
  });

  test('a remote website open in the built-in browser is never adopted', () => {
    assert.equal(isMainWindowTarget(makeTarget({ title: 'Some Forum', url: 'https://forum.example.com/t/1' })), false);
    assert.equal(isMainWindowTarget(makeTarget({ url: 'http://example.com/' })), false);
    assert.equal(isMainWindowTarget(makeTarget({ url: 'http://localhost:3000/' })), true);
    assert.equal(isMainWindowTarget(makeTarget({ url: 'vscode-file://vscode-app/c:/x/workbench.html' })), true);
    const targets = [
      makeTarget({ id: 'site', title: 'Some Forum - Topic', url: 'https://forum.example.com/t/1' }),
      makeTarget({ id: 'shell', title: 'My chat - Agy Lab', url: 'https://127.0.0.1:63729/c/abc' })
    ];
    assert.equal(pickMainWindowTarget(targets).id, 'shell', 'a titled remote page listed first never wins');
  });

  test('prefers a titled shell over an untitled page', () => {
    const targets = [
      makeTarget({ id: 'blank', title: '', url: 'https://127.0.0.1:1/c/x' }),
      makeTarget({ id: 'shell', title: 'Antigravity', url: 'https://127.0.0.1:1/c/y' })
    ];
    assert.equal(pickMainWindowTarget(targets).id, 'shell');
    assert.equal(pickMainWindowTarget([]), null);
    assert.equal(pickMainWindowTarget([makeTarget({ type: 'iframe' })]), null);
  });
});

describe('bootstrap expression', () => {
  test('embeds the bundle hash and the scoped config', () => {
    const bundle = { source: 'globalThis.__test = 1;', hash: 'abc123', config: { token: 'tok', apiBase: 'http://127.0.0.1:1/api/wallpaper' } };
    const expression = buildBootstrapExpression(bundle);
    assert.match(expression, /__agyAuroraLibHash/);
    assert.match(expression, /abc123/);
    assert.match(expression, /"token":"tok"/);
    assert.match(expression, /__agyAuroraClient/);
    // A hash is derived when the caller does not supply one.
    assert.match(buildBootstrapExpression({ source: 'x' }), new RegExp(hashSource('x')));
  });

  test('a new bundle disposes the previous instance before it boots; a heartbeat never does', () => {
    const saved = ['__agyAuroraLibHash', '__agyAuroraClient', '__agyAuroraDispose'].map(k => [k, globalThis[k]]);
    try {
      const disposed = [];
      const bundleFor = name => ({
        hash: `hash-${name}`,
        config: {},
        source: `globalThis.__agyAuroraClient = { boot() {} }; globalThis.__agyAuroraDispose = () => globalThis.__agyDisposedLog.push(${JSON.stringify(name)});`
      });
      globalThis.__agyDisposedLog = disposed;
      for (const k of ['__agyAuroraLibHash', '__agyAuroraClient', '__agyAuroraDispose']) delete globalThis[k];
      const run = bundle => (0, eval)(buildBootstrapExpression(bundle));
      assert.equal(run(bundleFor('v1')), 'ok');
      assert.deepEqual(disposed, [], 'nothing to dispose on first boot');
      assert.equal(run(bundleFor('v1')), 'ok');
      assert.deepEqual(disposed, [], 'a same-hash heartbeat keeps the live instance');
      assert.equal(run(bundleFor('v2')), 'ok');
      assert.deepEqual(disposed, ['v1'], 'the old instance is torn down exactly once before v2 runs');
    } finally {
      delete globalThis.__agyDisposedLog;
      for (const [k, v] of saved) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; }
    }
  });

  test('never lets config JSON break out of the wrapper', () => {
    const expression = buildBootstrapExpression({
      source: 'void 0;',
      config: { label: '</script><img src=x onerror=alert(1)>' }
    });
    assert.equal(expression.includes('</script>'), false);
    assert.match(expression, /\\u003c/);
  });
});

// --- live attach against the mock ----------------------------------------

describe('startWindowBridge against a mock CDP endpoint', () => {
  test('attaches, injects, pushes change events, and stops cleanly', async () => {
    const mock = await startMockCdp({ targets: [] });
    const target = makeTarget({ webSocketDebuggerUrl: `ws://127.0.0.1:${mock.port}/devtools/page/target-1` });
    mock.setTargets([target]);
    const portFile = join(workspace, 'DevToolsActivePort-mock');
    await writeFile(portFile, `${mock.port}\n/devtools/browser/mock\n`, 'utf8');

    const statuses = [];
    const bundle = { source: 'globalThis.__agyMockEngine = 1;', hash: 'hash-a', config: { token: 'studio-token' } };
    const bridge = startWindowBridge({
      ...SILENT,
      portFiles: [portFile],
      getBootBundle: () => bundle,
      env: {},
      retryMs: 200,
      onStatus: status => statuses.push(status)
    });

    try {
      await mock.waitFor(() => bridge.getStatus().state === 'attached', { label: 'attach' });
      assert.equal(mock.calls.some(c => c.method === 'Page.enable'), true);
      assert.equal(mock.calls.some(c => c.method === 'Page.addScriptToEvaluateOnNewDocument'), true);
      const bootExpr = mock.expressions.find(e => e.includes('hash-a'));
      assert.ok(bootExpr, 'the bundle was evaluated in the renderer');
      assert.match(bootExpr, /studio-token/);
      assert.equal(bridge.getStatus().targetUrl, target.url);
      assert.equal(bridge.getStatus().injections >= 1, true);

      // notifyChanged() dispatches the custom event in the renderer.
      const before = mock.expressions.length;
      assert.equal(await bridge.notifyChanged(), true);
      await mock.waitFor(() => mock.expressions.length > before, { label: 'change event' });
      assert.match(mock.expressions.at(-1), /agy-aurora-changed/);

      // stop() disposes in the renderer and reports a terminal state.
      bridge.stop();
      assert.equal(bridge.getStatus().state, 'stopped');
      await mock.waitFor(
        () => mock.expressions.some(e => e.includes('__agyAuroraDispose')),
        { label: 'dispose' }
      );
      const settled = statuses.at(-1);
      assert.equal(settled.state, 'stopped');
    } finally {
      bridge.stop();
      await mock.close();
    }
  });

  test('remoteControl / openStudio report the renderer verdict (no false "bridge not attached")', async () => {
    let verdict = true;
    const mock = await startMockCdp({
      targets: [],
      evaluate: expression => (/remoteControl|openStudio/.test(expression) ? verdict : undefined)
    });
    mock.setTargets([makeTarget({ webSocketDebuggerUrl: `ws://127.0.0.1:${mock.port}/devtools/page/target-1` })]);
    const portFile = join(workspace, 'DevToolsActivePort-remote');
    await writeFile(portFile, `${mock.port}\n/devtools/browser/mock\n`, 'utf8');
    const bridge = startWindowBridge({
      ...SILENT,
      portFiles: [portFile],
      getBootBundle: () => ({ source: 'globalThis.__agyMockEngine = 1;', hash: 'hash-r', config: {} }),
      env: {},
      retryMs: 200
    });
    try {
      await mock.waitFor(() => bridge.getStatus().state === 'attached', { label: 'attach' });
      assert.equal(await bridge.remoteControl('togglePlay', 5), true, 'an applied Space is reported as applied');
      assert.equal(await bridge.openStudio(), true);
      verdict = false;
      assert.equal(await bridge.remoteControl('togglePlay', 5), false);
      assert.equal(await bridge.openStudio(), false);
    } finally {
      bridge.stop();
      await mock.close();
    }
  });

  test('a rotated browser port re-attaches through the retry backoff', async () => {
    const live = await startMockCdp({ targets: [] });
    live.setTargets([makeTarget({ webSocketDebuggerUrl: `ws://127.0.0.1:${live.port}/devtools/page/target-9` })]);

    // Point the file at a dead port first, then at the reachable endpoint.
    const portFile = join(workspace, 'DevToolsActivePort-retry');
    await writeFile(portFile, '1\n/devtools/browser/dead\n', 'utf8');

    const bridge = startWindowBridge({
      ...SILENT,
      portFiles: [portFile],
      getBootBundle: () => ({ source: 'void 0;', hash: 'h', config: {} }),
      env: {},
      retryMs: 60
    });

    try {
      await live.waitFor(() => bridge.getStatus().state === 'waiting', { label: 'first probe' });
      await writeFile(portFile, `${live.port}\n/devtools/browser/mock\n`, 'utf8');
      await live.waitFor(() => bridge.getStatus().state === 'attached', { label: 're-attach' });
      assert.equal(bridge.getStatus().attachedOnce, true);
    } finally {
      bridge.stop();
      await live.close();
      await rm(portFile, { force: true });
    }
  });

  test('no DevToolsActivePort: quiet fallback, Studio untouched', async () => {
    const logs = [];
    const bridge = startWindowBridge({
      portFiles: [join(workspace, 'does-not-exist', 'DevToolsActivePort')],
      getBootBundle: () => ({ source: 'void 0;', hash: 'h', config: {} }),
      env: {},
      retryMs: 60,
      log: line => logs.push(line)
    });
    try {
      await new Promise(resolve => setTimeout(resolve, 150));
      const status = bridge.getStatus();
      assert.equal(status.state, 'waiting');
      assert.equal(status.attachedOnce, false);
      assert.equal(await bridge.notifyChanged(), false, 'nothing to notify yet');
      assert.equal(logs.length, 1, 'the missing-port notice is logged exactly once');
      assert.match(logs[0], /DevToolsActivePort/);
      assert.equal(bridge.getStatus().state, 'waiting', 'it keeps retrying quietly');
    } finally {
      bridge.stop();
    }
  });

  test('AGY_AURORA_WINDOW_BRIDGE=0 disables everything, even with a live endpoint', async () => {
    const mock = await startMockCdp({ targets: [makeTarget()] });
    const portFile = join(workspace, 'DevToolsActivePort-disabled');
    await writeFile(portFile, `${mock.port}\n/devtools/browser/mock\n`, 'utf8');
    const bridge = startWindowBridge({
      ...SILENT,
      portFiles: [portFile],
      getBootBundle: () => ({ source: 'void 0;', hash: 'h', config: {} }),
      env: { AGY_AURORA_WINDOW_BRIDGE: '0' }
    });
    try {
      await new Promise(resolve => setTimeout(resolve, 120));
      assert.equal(bridge.getStatus().state, 'disabled');
      assert.equal(bridge.getStatus().enabled, false);
      assert.equal(mock.calls.length, 0, 'no debugger traffic at all');
      assert.equal(await bridge.notifyChanged(), false);
    } finally {
      bridge.stop();
      await mock.close();
    }
  });

  test('a disabled wallpaper service parks the bridge in standby', async () => {
    const mock = await startMockCdp({ targets: [makeTarget()] });
    const portFile = join(workspace, 'DevToolsActivePort-standby');
    await writeFile(portFile, `${mock.port}\n/devtools/browser/mock\n`, 'utf8');
    const bridge = startWindowBridge({
      ...SILENT,
      portFiles: [portFile],
      getBootBundle: () => ({ source: 'void 0;', hash: 'h', config: {} }),
      isEnabled: () => false,
      env: {},
      retryMs: 400
    });
    try {
      await new Promise(resolve => setTimeout(resolve, 150));
      assert.equal(bridge.getStatus().state, 'standby');
      assert.equal(mock.calls.length, 0);
    } finally {
      bridge.stop();
      await mock.close();
    }
  });

  test('stop() is idempotent and leaves no timer behind', async () => {
    const bridge = startWindowBridge({
      ...SILENT,
      portFiles: [join(workspace, 'absent', 'DevToolsActivePort')],
      getBootBundle: () => ({ source: 'void 0;', hash: 'h', config: {} }),
      env: {},
      retryMs: 30
    });
    bridge.stop();
    bridge.stop();
    assert.equal(bridge.getStatus().state, 'stopped');
    // If a retry timer survived, this await would still be interrupted by it.
    await new Promise(resolve => setTimeout(resolve, 80));
    assert.equal(bridge.getStatus().state, 'stopped');
  });
});
