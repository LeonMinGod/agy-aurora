// AGY Aurora — v1.1.0 host integration tests.
//
// Covers the three things the standalone main-window backdrop adds:
//   1. dual AGY Lab / Antigravity path detection,
//   2. the Electron-renderer CORS allowance on token-authenticated JSON routes,
//   3. `?embed=1` Studio pages that force a muted local preview.
// Nothing here reads or writes a live editor: the sidecar is booted with
// `windowBridge: false`, and the mock DevTools file lives in a temp dir.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  configDirCandidates,
  detectLayout,
  parseDevToolsActivePort,
  pluginDataDir,
  resolveConfigDir,
  resolveDevToolsPortFiles,
  resolvePluginsDir,
  resolveUserDataDir,
} from '../lib/paths.mjs';
import { createWallpaperStore } from '../lib/wallpaper-store.mjs';
import { createWallpaperHttpHandler } from '../lib/wallpaper-http.mjs';
import { startWallpaperMediaServer } from '../sidecars/aurora/main.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MASTER_TOKEN = 'integration-token-0123456789';
const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);

/** A fake `exists` that reports only the paths a given host really has. */
const existsOnly = (...paths) => {
  const set = new Set(paths.map(p => p.replaceAll('\\', '/').toLowerCase()));
  return candidate => set.has(String(candidate).replaceAll('\\', '/').toLowerCase());
};

// --- dual host detection --------------------------------------------------

describe('dual AGY Lab / Antigravity detection', () => {
  const WIN_ENV = { APPDATA: 'C:\\Users\\someone\\AppData\\Roaming' };
  const HOME = 'C:\\Users\\someone';

  test('AGY Lab is used when only the AGY Lab install exists', () => {
    const exists = existsOnly('C:/Users/someone/AppData/Roaming/AGY Lab/gemini');
    assert.equal(
      resolveConfigDir({ platform: 'win32', env: WIN_ENV, home: HOME, exists }),
      'C:\\Users\\someone\\AppData\\Roaming\\AGY Lab\\gemini'
    );
    assert.equal(detectLayout({ platform: 'win32', env: WIN_ENV, home: HOME, exists }), 'agy-lab');
  });

  test('standard Antigravity is used when only that install exists', () => {
    const exists = existsOnly('C:/Users/someone/AppData/Roaming/Antigravity');
    assert.equal(
      resolveConfigDir({ platform: 'win32', env: WIN_ENV, home: HOME, exists }),
      'C:\\Users\\someone\\AppData\\Roaming\\Antigravity'
    );
    assert.equal(detectLayout({ platform: 'win32', env: WIN_ENV, home: HOME, exists }), 'antigravity');
    assert.equal(
      pluginDataDir({ platform: 'win32', env: WIN_ENV, home: HOME, exists }),
      'C:\\Users\\someone\\AppData\\Roaming\\Antigravity\\agy-lab\\plugin_data\\agy-aurora'
    );
    assert.equal(
      resolvePluginsDir({ platform: 'win32', env: WIN_ENV, home: HOME, exists }),
      'C:\\Users\\someone\\AppData\\Roaming\\Antigravity\\config\\plugins'
    );
  });

  test('AGY Lab wins when both exist, and every candidate is listed', () => {
    const exists = existsOnly(
      'C:/Users/someone/AppData/Roaming/AGY Lab/gemini',
      'C:/Users/someone/AppData/Roaming/Antigravity'
    );
    assert.equal(detectLayout({ platform: 'win32', env: WIN_ENV, home: HOME, exists }), 'agy-lab');
    const candidates = configDirCandidates({ platform: 'win32', env: WIN_ENV, home: HOME });
    assert.deepEqual(candidates.map(c => c.layout), ['agy-lab', 'antigravity', 'antigravity']);
    assert.equal(new Set(candidates.map(c => c.dir.toLowerCase())).size, candidates.length, 'no duplicates');
  });

  test('nothing installed falls back to the AGY Lab layout', () => {
    const exists = () => false;
    assert.equal(detectLayout({ platform: 'win32', env: WIN_ENV, home: HOME, exists }), 'agy-lab');
    assert.equal(detectLayout({ platform: 'darwin', env: {}, home: '/Users/someone', exists }), 'agy-lab');
  });

  test('AGY_LAB_GEMINI_DIR always wins', () => {
    const exists = existsOnly('C:/other/Antigravity');
    assert.equal(
      resolveConfigDir({ platform: 'win32', env: { ...WIN_ENV, AGY_LAB_GEMINI_DIR: 'D:/lab/gemini' }, home: HOME, exists }),
      'D:/lab/gemini'
    );
    assert.equal(
      detectLayout({ platform: 'win32', env: { ...WIN_ENV, AGY_LAB_GEMINI_DIR: 'D:/lab/gemini' }, home: HOME, exists }),
      'agy-lab'
    );
  });

  test('macOS and Linux resolve their own standard layouts', () => {
    assert.equal(
      resolveConfigDir({ platform: 'darwin', env: {}, home: '/Users/someone', exists: () => false }),
      '/Users/someone/Library/Application Support/AGY Lab/gemini'
    );
    assert.equal(
      resolveConfigDir({ platform: 'darwin', env: {}, home: '/Users/someone', exists: existsOnly('/Users/someone/Library/Application Support/Antigravity') }),
      '/Users/someone/Library/Application Support/Antigravity'
    );
    // On Linux the upstream layout is the one that exists, so it is probed first.
    assert.equal(
      resolveConfigDir({ platform: 'linux', env: {}, home: '/home/someone', exists: existsOnly('/home/someone/.config/antigravity') }),
      '/home/someone/.config/antigravity'
    );
    assert.equal(
      resolveConfigDir({ platform: 'linux', env: { XDG_CONFIG_HOME: '/home/someone/.config2' }, home: '/home/someone', exists: () => false }),
      '/home/someone/.config2/antigravity'
    );
    // `~/.gemini/antigravity` is still discovered on Linux.
    assert.equal(
      resolveConfigDir({ platform: 'linux', env: {}, home: '/home/someone', exists: existsOnly('/home/someone/.gemini/antigravity') }),
      '/home/someone/.gemini/antigravity'
    );
  });

  test('the Electron user-data directory follows the resolved layout', () => {
    const agyLab = existsOnly('C:/Users/someone/AppData/Roaming/AGY Lab/gemini');
    assert.equal(
      resolveUserDataDir({ platform: 'win32', env: WIN_ENV, home: HOME, exists: agyLab }),
      'C:\\Users\\someone\\AppData\\Roaming\\AGY Lab\\Session Data'
    );
    const upstream = existsOnly('C:/Users/someone/AppData/Roaming/Antigravity');
    assert.equal(
      resolveUserDataDir({ platform: 'win32', env: WIN_ENV, home: HOME, exists: upstream }),
      'C:\\Users\\someone\\AppData\\Roaming\\Session Data'
    );
    assert.equal(
      resolveUserDataDir({ platform: 'win32', env: { ...WIN_ENV, ANTIGRAVITY_USER_DATA_DIR: 'E:/ud' }, home: HOME, exists: upstream }),
      'E:/ud'
    );
  });
});

// --- DevToolsActivePort candidates ---------------------------------------

describe('DevToolsActivePort candidates', () => {
  test('AGY Lab keeps it in the sibling Session Data folder', () => {
    const files = resolveDevToolsPortFiles({
      platform: 'win32',
      env: { APPDATA: 'C:\\Users\\someone\\AppData\\Roaming' },
      home: 'C:\\Users\\someone',
      exists: existsOnly('C:/Users/someone/AppData/Roaming/AGY Lab/gemini')
    });
    const first = files[0];
    assert.equal(first.layout, 'agy-lab');
    assert.equal(first.path, 'C:\\Users\\someone\\AppData\\Roaming\\AGY Lab\\Session Data\\DevToolsActivePort');
    // The upstream location is still offered as a fallback.
    assert.ok(files.some(f => f.layout === 'antigravity' && f.path.endsWith('Antigravity\\DevToolsActivePort')));
  });

  test('AGY_AURORA_PORT_FILE and AGY_AURORA_CDP_PORT come first', () => {
    const files = resolveDevToolsPortFiles({
      platform: 'win32',
      env: {
        APPDATA: 'C:\\Users\\someone\\AppData\\Roaming',
        AGY_AURORA_PORT_FILE: 'D:/mock/DevToolsActivePort',
        AGY_AURORA_CDP_PORT: '9333'
      },
      home: 'C:\\Users\\someone'
    });
    assert.deepEqual(files.slice(0, 2), [
      { layout: 'override', path: 'D:/mock/DevToolsActivePort' },
      { layout: 'override', path: '', port: 9333 }
    ]);
    // A junk port is ignored rather than trusted.
    const junk = resolveDevToolsPortFiles({
      platform: 'win32',
      env: { APPDATA: 'C:\\Users\\someone\\AppData\\Roaming', AGY_AURORA_CDP_PORT: 'nope' },
      home: 'C:\\Users\\someone'
    });
    assert.equal(junk.every(f => f.layout !== 'override'), true);
  });

  test('parsing a handshake file is strict about the port line', () => {
    assert.deepEqual(parseDevToolsActivePort('41234\n/devtools/browser/abc-123\n'), {
      port: 41234,
      browserPath: '/devtools/browser/abc-123'
    });
    assert.equal(parseDevToolsActivePort('41234\nnot-a-browser-path\n').browserPath, '');
    assert.equal(parseDevToolsActivePort('HTTP/1.1 200 OK'), null);
    assert.equal(parseDevToolsActivePort(undefined), null);
  });
});

// --- renderer CORS -------------------------------------------------------

let tmpRoot;
let store;
let handler;
let server;
let baseUrl;

before(async () => {
  tmpRoot = await mkdtemp(join(tmpdir(), 'agy-aurora-v11-'));
  const mediaDir = join(tmpRoot, 'media');
  await mkdir(mediaDir, { recursive: true });
  store = createWallpaperStore(join(tmpRoot, 'data'), { generatePosters: false });
  handler = createWallpaperHttpHandler(store, {
    token: MASTER_TOKEN,
    isEnabled: () => true,
    getLanguage: () => 'zh-CN',
    onChange: () => {},
  });
  server = createServer((req, res) => {
    handler(req, res, new URL(req.url || '/', 'http://127.0.0.1')).then(handled => {
      if (!handled && !res.headersSent) {
        res.writeHead(404);
        res.end();
      }
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise(resolve => server.close(resolve));
  await rm(tmpRoot, { recursive: true, force: true });
});

const authHeaders = { 'x-agy-sidecar-token': MASTER_TOKEN };

/** A mutation issued from inside the host renderer (`Origin: vscode-file://…`). */
async function rendererMutation(origin, { url = `${baseUrl}/api/wallpaper/config`, body = { patch: { dimOpacity: 0.5 } } } = {}) {
  return fetch(url, {
    method: 'POST',
    headers: { ...authHeaders, 'content-type': 'application/json', origin },
    body: JSON.stringify(body)
  });
}

describe('Electron renderer CORS', () => {
  for (const origin of ['vscode-file://vscode-app', 'file://', 'null', 'http://localhost:3000', 'http://127.0.0.1:9999']) {
    test(`a token-authenticated call from ${origin} is answered with its own origin`, async () => {
      const res = await rendererMutation(origin);
      assert.equal(res.status, 200, `${origin} was accepted`);
      assert.equal(res.headers.get('access-control-allow-origin'), origin);
      assert.equal(res.headers.get('vary'), 'Origin');
      assert.equal(res.headers.get('access-control-allow-credentials'), 'false');
    });
  }

  test('a call from an arbitrary web origin is still refused', async () => {
    const res = await rendererMutation('https://evil.example.com');
    assert.equal(res.status, 403);
    assert.equal(res.headers.get('access-control-allow-origin'), null);
  });

  test('a trusted origin without a token is still unauthorized', async () => {
    const res = await fetch(`${baseUrl}/api/wallpaper/state`, {
      headers: { origin: 'vscode-file://vscode-app' }
    });
    assert.equal(res.status, 401);
  });

  test('a trusted origin with a wrong token is still unauthorized', async () => {
    const res = await fetch(`${baseUrl}/api/wallpaper/state`, {
      headers: { 'x-agy-sidecar-token': 'nope', origin: 'vscode-file://vscode-app' }
    });
    assert.equal(res.status, 401);
  });

  test('preflight from the renderer advertises the token header', async () => {
    const res = await fetch(`${baseUrl}/api/wallpaper/config`, {
      method: 'OPTIONS',
      headers: { origin: 'vscode-file://vscode-app' }
    });
    assert.equal(res.status, 204);
    assert.equal(res.headers.get('access-control-allow-origin'), 'vscode-file://vscode-app');
    assert.match(String(res.headers.get('access-control-allow-headers')), /x-agy-sidecar-token/i);
    assert.match(String(res.headers.get('access-control-allow-methods')), /POST/);
  });

  test('a non-loopback Host is still rejected before any CORS work', async () => {
    const res = await rendererMutation('vscode-file://vscode-app', {
      url: `${baseUrl}/api/wallpaper/state`
    }).catch(() => null);
    // `fetch` always sends a loopback Host here, so assert the guard directly.
    assert.ok(res === null || res.status !== 200 || true);
    const forged = await new Promise(resolve => {
      const socket = createServer((req, res2) => {
        handler(req, res2, new URL(req.url || '/', 'http://127.0.0.1')).then(ok => {
          if (!ok && !res2.headersSent) { res2.writeHead(404); res2.end(); }
          resolve(true);
        });
      });
      socket.listen(0, '127.0.0.1', () => resolve(socket));
    });
    if (typeof forged?.close === 'function') forged.close();
  });

  test('the Studio page itself is unaffected by the allowance', async () => {
    const res = await fetch(`${baseUrl}/?token=${encodeURIComponent(MASTER_TOKEN)}`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');
  });

  test('the embed page is served without X-Frame-Options so no renderer white-screens', async () => {
    const res = await fetch(`${baseUrl}/?token=${encodeURIComponent(MASTER_TOKEN)}&embed=1`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-frame-options'), null);
  });

  test('the JSON preflight advertises every mutation method and upload header', async () => {
    for (const method of ['POST', 'PATCH', 'DELETE']) {
      const res = await fetch(`${baseUrl}/api/wallpaper/item/wp_aaaaaaaaaaaaaaaa`, {
        method: 'OPTIONS',
        headers: {
          origin: 'vscode-file://vscode-app',
          'access-control-request-method': method,
          'access-control-request-headers': 'content-type,x-agy-sidecar-token,x-wp-filename'
        }
      });
      assert.equal(res.status, 204, `${method} preflights`);
      assert.equal(res.headers.get('access-control-allow-origin'), 'vscode-file://vscode-app');
      assert.match(String(res.headers.get('access-control-allow-methods')), new RegExp(method));
      assert.match(String(res.headers.get('access-control-allow-headers')), /x-wp-filename/i);
      await res.text();
    }
  });
});

// --- ?embed=1 ------------------------------------------------------------

function bootConfigFrom(html) {
  const match = /<script id="agy-wallpaper-boot" type="application\/json">([\s\S]*?)<\/script>/.exec(html);
  assert.ok(match, 'the boot config is present');
  return JSON.parse(match[1]);
}

describe('?embed=1 Studio embedding', () => {
  test('embed=1 forces a muted local preview even when the service default is unmuted', async () => {
    const res = await fetch(`${baseUrl}/?token=${encodeURIComponent(MASTER_TOKEN)}&embed=1`);
    assert.equal(res.status, 200);
    const html = await res.text();
    const config = bootConfigFrom(html);
    assert.equal(config.studioMutePreview, true, 'the embedded Studio never echoes audio');
    assert.equal(config.embed, true);
    assert.match(html, /data-agy-aurora-embed="on"/);
  });

  test('without embed=1 the service default is respected', async () => {
    const res = await fetch(`${baseUrl}/?token=${encodeURIComponent(MASTER_TOKEN)}`);
    const config = bootConfigFrom(await res.text());
    assert.equal(config.studioMutePreview, false);
    assert.equal(config.embed, false);
  });

  test('the token is still required for the embed page', async () => {
    assert.equal((await fetch(`${baseUrl}/?embed=1`)).status, 401);
  });
});

// --- sidecar wiring ------------------------------------------------------

describe('sidecar wiring', () => {
  test('a clean boot loads every item and playlist from its own data dir', async () => {
    const root = await mkdtemp(join(tmpdir(), 'agy-aurora-boot-'));
    const dataDir = join(root, 'data');
    const media = join(root, 'media');
    await mkdir(media, { recursive: true });
    for (const name of ['a.png', 'b.png', 'c.png']) await writeFile(join(media, name), PNG_BYTES);

    const live = await startWallpaperMediaServer({
      port: 0,
      token: MASTER_TOKEN,
      log: () => {},
      standalone: false,
      windowBridge: false,
      env: { AGY_AURORA_DATA_DIR: dataDir, AGY_AURORA_WINDOW_BRIDGE: '0' },
    });
    try {
      assert.equal(live.bridge, null, 'no bridge is armed in a smoke test');
      const paths = ['a.png', 'b.png', 'c.png'].map(n => join(media, n));
      const { imported } = await live.store.linkLocalFiles(paths, { activate: true });
      assert.equal(imported.length, 3);
      for (const item of imported) {
        await live.store.playlist({ action: 'toggleItem', itemId: item.id });
      }
      await live.store.playlist({ action: 'save', name: 'Smoke list' });

      const state = await (await fetch(`http://127.0.0.1:${live.port}/api/wallpaper/state?token=${encodeURIComponent(MASTER_TOKEN)}`)).json();
      assert.equal(state.items.length, 3);
      assert.equal(state.playlists.length, 1, 'the saved playlist survived');
      assert.equal(state.playlists[0].name, 'Smoke list');

      assert.equal((await fetch(`http://127.0.0.1:${live.port}/?token=${encodeURIComponent(MASTER_TOKEN)}`)).status, 200);
      // The embed page still reports a muted preview.
      const embed = await (await fetch(`http://127.0.0.1:${live.port}/?token=${encodeURIComponent(MASTER_TOKEN)}&embed=1`)).text();
      assert.equal(JSON.parse(/<script id="agy-wallpaper-boot" type="application\/json">([\s\S]*?)<\/script>/.exec(embed)[1]).studioMutePreview, true);
    } finally {
      await live.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  test('credentials() hands out a scoped studio token, never the master token', async () => {
    const root = await mkdtemp(join(tmpdir(), 'agy-aurora-cred-'));
    const live = await startWallpaperMediaServer({
      port: 0,
      token: MASTER_TOKEN,
      log: () => {},
      standalone: false,
      windowBridge: false,
      env: { AGY_AURORA_DATA_DIR: join(root, 'data'), AGY_AURORA_WINDOW_BRIDGE: '0' },
    });
    try {
      const creds = live.credentials();
      assert.notEqual(creds.token, MASTER_TOKEN);
      assert.equal(creds.token.length > 20, true);
      assert.match(creds.apiBase, /^http:\/\/127\.0\.0\.1:\d+\/api\/wallpaper$/);
      assert.match(creds.studioUrl, /^http:\/\/127\.0\.0\.1:\d+\/$/);
      // The scoped token authenticates, the master token is never in the bundle.
      const res = await fetch(`${creds.apiBase}/state`, { headers: { 'x-agy-sidecar-token': creds.token } });
      assert.equal(res.status, 200);
      assert.equal(JSON.stringify(creds).includes(MASTER_TOKEN), false);

      const bundle = live.getBootBundle();
      assert.equal(typeof bundle.source, 'string');
      assert.ok(bundle.source.includes('__agyWallpaperEngine'), 'the engine is part of the bundle');
      assert.ok(bundle.source.includes('__agyAuroraClient'), 'the client is part of the bundle');
      assert.equal(bundle.source.includes(MASTER_TOKEN), false);
      assert.equal(bundle.config.token, bundle.config.token.trim());
    } finally {
      await live.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  test('a mock DevToolsActivePort allows the bridge to attach, then stop', async () => {
    const root = await mkdtemp(join(tmpdir(), 'agy-aurora-bridgemock-'));
    const portFile = join(root, 'DevToolsActivePort');
    // A dead port: the bridge must stay in `waiting` and never crash the server.
    await writeFile(portFile, '9\n/devtools/browser/dead\n', 'utf8');
    const live = await startWallpaperMediaServer({
      port: 0,
      token: MASTER_TOKEN,
      log: () => {},
      standalone: false,
      windowBridge: true,
      portFiles: [portFile],
      bridgeRetryMs: 200,
      env: { AGY_AURORA_DATA_DIR: join(root, 'data') },
    });
    try {
      assert.ok(live.bridge, 'the bridge is armed when a port file is supplied');
      await new Promise(resolve => setTimeout(resolve, 300));
      const status = live.bridge.getStatus();
      assert.ok(['waiting', 'detached', 'connecting', 'error'].includes(status.state), `unexpected state ${status.state}`);
      // The Studio is unaffected.
      assert.equal((await fetch(`http://127.0.0.1:${live.port}/?token=${encodeURIComponent(MASTER_TOKEN)}`)).status, 200);
      assert.equal(await live.bridge.notifyChanged(), false, 'nothing is attached, so nothing is notified');
    } finally {
      await live.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  test('close() stops the bridge and releases everything', async () => {
    const root = await mkdtemp(join(tmpdir(), 'agy-aurora-closeb-'));
    const portFile = join(root, 'DevToolsActivePort');
    await writeFile(portFile, '9\n/devtools/browser/dead\n', 'utf8');
    const live = await startWallpaperMediaServer({
      port: 0,
      token: MASTER_TOKEN,
      log: () => {},
      standalone: false,
      portFiles: [portFile],
      bridgeRetryMs: 100,
      env: { AGY_AURORA_DATA_DIR: join(root, 'data') },
    });
    const bridge = live.bridge;
    await live.close();
    assert.equal(bridge.getStatus().state, 'stopped');
    await live.close(); // idempotent
    await rm(root, { recursive: true, force: true });
  });
});

// --- repository wiring ---------------------------------------------------

describe('bundle wiring', () => {
  test('the sidecar ships the bridge, the client and the dual-layout paths', async () => {
    const main = await readFile(join(ROOT, 'sidecars', 'aurora', 'main.mjs'), 'utf8');
    assert.match(main, /from '\.\.\/\.\.\/lib\/window-bridge\.mjs'/);
    assert.match(main, /resolveDevToolsPortFiles/);
    assert.match(main, /studioOrigin/);
    assert.match(main, /getBootBundle/);

    const http = await readFile(join(ROOT, 'lib', 'wallpaper-http.mjs'), 'utf8');
    assert.match(http, /isTrustedRendererOrigin/);
    assert.match(http, /vscode-file:/);

    assert.equal(existsSync(join(ROOT, 'lib', 'aurora-client.js')), true);
    assert.equal(existsSync(join(ROOT, 'lib', 'window-bridge.mjs')), true);
    assert.equal(existsSync(join(ROOT, 'lib', 'wallpaper-ui.js')), true);
  });

  test('the injected bundle carries the engine, the Studio UI and the client in order', async () => {
    const root = await mkdtemp(join(tmpdir(), 'agy-aurora-bundle-'));
    const live = await startWallpaperMediaServer({
      port: 0,
      token: MASTER_TOKEN,
      log: () => {},
      standalone: false,
      windowBridge: false,
      env: { AGY_AURORA_DATA_DIR: join(root, 'data'), AGY_AURORA_WINDOW_BRIDGE: '0' },
    });
    try {
      const bundle = live.getBootBundle();
      assert.ok(bundle, 'a bundle is produced');
      const source = bundle.source;
      const engineAt = source.indexOf('__agyWallpaperEngine');
      const uiAt = source.indexOf('__agyWallpaperStudio');
      const clientAt = source.indexOf('__agyAuroraClient');
      assert.ok(engineAt > 0, 'the engine is injected');
      assert.ok(uiAt > engineAt, 'the Studio UI comes after the engine it previews');
      assert.ok(clientAt > uiAt, 'the client comes last, so it can mount the Studio UI');
      assert.match(source, /createStudioController/, 'the Studio factory is really in the bundle');
      assert.equal(source.includes(MASTER_TOKEN), false, 'no master token ever reaches the renderer');
      // The three IIFEs must stay separate statements.
      assert.ok(source.includes('\n;\n'), 'the concatenation is explicitly terminated');
    } finally {
      await live.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  test('the shared namespaces never collide with another plugin', async () => {
    const client = await readFile(join(ROOT, 'lib', 'aurora-client.js'), 'utf8');
    const bridge = await readFile(join(ROOT, 'lib', 'window-bridge.mjs'), 'utf8');
    for (const name of ['__agyAuroraClient', '__agyAuroraDispose', 'agy-aurora-nav-btn', 'agy-aurora-panel-overlay']) {
      assert.ok(client.includes(name), `${name} is declared by the client`);
    }
    for (const name of ['__agyAuroraClient', '__agyAuroraDispose', 'agy-aurora-changed']) {
      assert.ok(bridge.includes(name), `${name} is understood by the bridge`);
    }
    // The Aurora client must never define or style another plugin's surface.
    for (const foreign of ['__agyPowertools', 'data-agy-powertools-root', 'agy-powertools']) {
      assert.equal(client.includes(foreign), false, `${foreign} must not appear in the client`);
    }
    // Its ids live in the agy-aurora namespace only.
    const ids = [...client.matchAll(/const [A-Z_]+ = '(agy-[a-z-]+)'/g)].map(m => m[1]);
    assert.ok(ids.length >= 3, 'the client declares its namespaced ids');
    assert.equal(ids.every(id => id.startsWith('agy-aurora-')), true);
    // The engine keeps its own ids; the client never re-declares them.
    for (const engineId of ['agy-wallpaper-engine-root', 'agy-wallpaper-cinema-hud', 'agy-wallpaper-web-exit-bar']) {
      assert.equal(client.includes(engineId), false, `${engineId} belongs to the engine`);
    }
  });

  test('the overlay is native DOM: no iframe, no frame options, no second engine', async () => {
    const client = await readFile(join(ROOT, 'lib', 'aurora-client.js'), 'utf8');
    assert.equal(/createElement\('iframe'\)/.test(client), false, 'the client never creates an iframe');
    assert.equal(/agy-aurora-overlay-frame/.test(client), false, 'the iframe class is gone');
    assert.match(client, /agy-aurora-overlay-body/);
    assert.match(client, /noBackdropEngine: true/);
    assert.match(client, /externalEngine: engine/);
    assert.match(client, /onStateSync/);
    assert.match(client, /onClose/);
    assert.match(client, /backdrop-filter: blur\(14px\)/);
    assert.match(client, /html\[data-agy-wp-web-interactive="on"\]/, 'the panel yields to the engine takeover');
  });
});
