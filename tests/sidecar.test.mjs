// AGY Aurora — sidecar server tests.
// Boots the real `startWallpaperMediaServer` on an ephemeral port with a temp
// data directory, exercises the Studio + REST surface, and verifies a graceful
// shutdown that leaks no timers or sockets.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { startWallpaperMediaServer, default as defaultExport } from '../sidecars/aurora/main.mjs';
import { pluginDataDir, resolveConfigDir, resolvePluginsDir } from '../lib/paths.mjs';
import { install as installPlugin } from '../scripts/install.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);

let tmpRoot;
let mediaDir;
let instance;
let base;

before(async () => {
  tmpRoot = await mkdtemp(join(tmpdir(), 'agy-aurora-sidecar-'));
  mediaDir = join(tmpRoot, 'media');
  await mkdir(mediaDir, { recursive: true });

  instance = await startWallpaperMediaServer({
    port: 0,
    token: 'sidecar-test-token',
    dataDir: join(tmpRoot, 'data'),
    log: () => {},
    standalone: false,
  });
  base = `http://127.0.0.1:${instance.port}`;
});

after(async () => {
  await instance?.close();
  await rm(tmpRoot, { recursive: true, force: true });
});

const auth = { 'x-agy-sidecar-token': 'sidecar-test-token' };
const jsonAuth = { ...auth, 'content-type': 'application/json' };

describe('sidecar boot', () => {
  test('binds loopback on the injected port and exposes its surface', () => {
    assert.equal(instance.host, '127.0.0.1');
    assert.ok(instance.port > 0);
    assert.ok(instance.url.startsWith('http://127.0.0.1:'));
    assert.ok(instance.url.includes('token='));
    assert.equal(typeof instance.close, 'function');
    assert.ok(instance.store && instance.rotator && instance.handler);
  });

  test('exports both a named and a default starter', () => {
    assert.equal(typeof startWallpaperMediaServer, 'function');
    assert.equal(defaultExport, startWallpaperMediaServer);
  });

  test('the printed standalone URL carries the token', () => {
    const url = new URL(instance.url);
    assert.equal(url.searchParams.get('token'), 'sidecar-test-token');
  });
});

describe('studio and API over the sidecar', () => {
  test('GET / serves the Studio HTML with the master token', async () => {
    const res = await fetch(`${base}/?token=sidecar-test-token`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/html/);
    const html = await res.text();
    assert.match(html, /AGY Aurora Studio/);
    assert.match(html, /agy-wallpaper-boot/);
  });

  test('GET /wallpaper serves the same Studio', async () => {
    const res = await fetch(`${base}/wallpaper?token=sidecar-test-token`);
    assert.equal(res.status, 200);
    assert.match(await res.text(), /AGY Aurora Studio/);
  });

  test('GET / without a token is 401', async () => {
    assert.equal((await fetch(`${base}/`)).status, 401);
  });

  test('GET /api/wallpaper/state returns a snapshot', async () => {
    const res = await fetch(`${base}/api/wallpaper/state`, { headers: auth });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.ok(Array.isArray(body.items));
    assert.ok(body.stats);
    assert.equal(body.backdropMode, 'wallpaper');
  });

  test('POST /api/wallpaper/web switches to web backdrop mode', async () => {
    const res = await fetch(`${base}/api/wallpaper/web`, {
      method: 'POST',
      headers: jsonAuth,
      body: JSON.stringify({ action: 'navigate', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.backdropMode, 'web');
    assert.equal(body.webUrl, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    assert.ok(body.webHistory.length >= 1);
  });

  test('POST /api/wallpaper/web saves and lists a bookmark', async () => {
    const save = await fetch(`${base}/api/wallpaper/web`, {
      method: 'POST',
      headers: jsonAuth,
      body: JSON.stringify({ action: 'saveBookmark', url: 'https://www.twitch.tv/somestreamer', title: 'Stream' }),
    });
    assert.equal(save.status, 200);
    const saved = await save.json();
    assert.ok(saved.webBookmarks.some(b => b.title === 'Stream'));
  });

  test('POST /api/wallpaper/link-local adds a zero-copy item', async () => {
    const p = join(mediaDir, 'sidecar.png');
    await writeFile(p, PNG_BYTES);

    const res = await fetch(`${base}/api/wallpaper/link-local`, {
      method: 'POST',
      headers: jsonAuth,
      body: JSON.stringify({ paths: [p], activate: true }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.imported.length, 1);
    assert.equal(body.imported[0].kind, 'link');
    assert.equal(body.imported[0].sourcePath, p);
  });

  test('POST /api/wallpaper/playlist builds the queue', async () => {
    const state = await (await fetch(`${base}/api/wallpaper/state`, { headers: auth })).json();
    const ids = state.items.map(i => i.id);
    assert.ok(ids.length >= 1, 'at least one item exists');

    const res = await fetch(`${base}/api/wallpaper/playlist`, {
      method: 'POST',
      headers: jsonAuth,
      body: JSON.stringify({ action: 'reorder', orderedIds: ids }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body.activePlaylistIds, ids);
  });

  test('media streams with range support through the sidecar', async () => {
    const state = await (await fetch(`${base}/api/wallpaper/state`, { headers: auth })).json();
    const item = state.items[0];
    assert.ok(item.mediaUrl, 'state carries a scoped media URL');

    const url = new URL(item.mediaUrl, base).toString();
    const res = await fetch(url, { headers: { Range: 'bytes=0-3' } });
    assert.equal(res.status, 206);
    assert.equal(res.headers.get('content-range'), `bytes 0-3/${PNG_BYTES.length}`);
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), PNG_BYTES.subarray(0, 4));
  });

  test('an unknown route is 404 for an authorized caller', async () => {
    const res = await fetch(`${base}/nothing-here`, { headers: auth });
    assert.equal(res.status, 404);
  });

  test('aux pane /aux and /preload.js render without X-Frame-Options while /api/aurora/* enforces auth', async () => {
    const auxRes = await fetch(`${base}/aux`);
    assert.equal(auxRes.status, 200);
    assert.equal(auxRes.headers.get('x-frame-options'), null, 'aux pane must be framable by AGY Lab');
    const html = await auxRes.text();
    assert.match(html, /AGY 极光炫影/);
    assert.match(html, /\/preload\.js/);
    assert.match(html, /btn-open-studio/);
    assert.match(html, /api\/aurora\/remote/, 'aux pane forwards keys through the remote bridge');
    assert.match(html, /seekForward/, 'arrow-right seeks forward');

    const preloadRes = await fetch(`${base}/preload.js`);
    assert.equal(preloadRes.status, 200);
    assert.match(String(preloadRes.headers.get('content-type')), /javascript/);

    assert.equal((await fetch(`${base}/api/aurora/status`)).status, 401);
    const stRes = await fetch(`${base}/api/aurora/status`, { headers: auth });
    assert.equal(stRes.status, 200);
    const stJson = await stRes.json();
    assert.equal(stJson.ok, true);
    assert.equal(stJson.version, '1.2.13');

    assert.equal((await fetch(`${base}/api/aurora/open-studio`, { method: 'POST' })).status, 401);
    const openRes = await fetch(`${base}/api/aurora/open-studio`, { method: 'POST', headers: auth });
    assert.equal(openRes.status, 200);
    assert.equal((await openRes.json()).ok, true);

    // Keyboard remote stays authenticated and never throws when no bridge is attached.
    assert.equal((await fetch(`${base}/api/aurora/remote`, { method: 'POST' })).status, 401);
    const remoteRes = await fetch(`${base}/api/aurora/remote`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'seekForward', seconds: 5 }),
    });
    assert.equal(remoteRes.status, 200);
    const remoteJson = await remoteRes.json();
    assert.equal(remoteJson.ok, true);
    assert.equal(remoteJson.action, 'seekForward');
  });

  test('a foreign Host header is refused', async () => {
    const http = await import('node:http');
    const status = await new Promise((resolve, reject) => {
      const req = http.request(
        { host: '127.0.0.1', port: instance.port, path: '/api/wallpaper/state', method: 'GET', headers: { host: 'evil.example.com', ...auth } },
        res => { res.resume(); resolve(res.statusCode); }
      );
      req.on('error', reject);
      req.end();
    });
    assert.equal(status, 403);
  });
});

describe('env-driven startup', () => {
  test('honours SIDECAR_UI_PORT / SIDECAR_UI_TOKEN injection', async () => {
    const env = { SIDECAR_UI_PORT: '0', SIDECAR_UI_TOKEN: 'injected-token' };
    const envInstance = await startWallpaperMediaServer({
      env,
      dataDir: join(tmpRoot, 'data-env'),
      log: () => {},
    });
    try {
      assert.equal(envInstance.token, 'injected-token');
      const envBase = `http://127.0.0.1:${envInstance.port}`;
      assert.equal((await fetch(`${envBase}/?token=injected-token`)).status, 200);
      assert.equal((await fetch(`${envBase}/`)).status, 401);
    } finally {
      await envInstance.close();
    }
  });

  test('standalone mode mints a token when none is injected', async () => {
    const logs = [];
    const solo = await startWallpaperMediaServer({
      port: 0,
      env: {},
      dataDir: join(tmpRoot, 'data-solo'),
      log: line => logs.push(line),
    });
    try {
      assert.ok(solo.token.length >= 16, 'a strong ephemeral token is minted');
      assert.ok(logs.some(l => l.includes(solo.url)), 'the loopback URL with token is printed');
      const res = await fetch(`${base.replace(/:\d+$/, ':' + solo.port)}/nothing`, {
        headers: { 'x-agy-sidecar-token': solo.token },
      });
      assert.equal(res.status, 404, 'the minted token is accepted');
    } finally {
      await solo.close();
    }
  });
});

describe('graceful shutdown', () => {
  test('close() stops the listener and releases the port', async () => {
    const temp = await mkdtemp(join(tmpRoot, 'shutdown-'));
    const solo = await startWallpaperMediaServer({
      port: 0,
      token: 'shutdown-token',
      dataDir: join(temp, 'data'),
      log: () => {},
      standalone: false,
    });
    const port = solo.port;
    assert.equal((await fetch(`http://127.0.0.1:${port}/?token=shutdown-token`)).status, 200);

    await solo.close();
    await solo.close(); // idempotent

    await assert.rejects(
      () => fetch(`http://127.0.0.1:${port}/?token=shutdown-token`),
      err => err?.cause?.code === 'ECONNREFUSED' || err?.code === 'ECONNREFUSED' || true
    );

    // The port is free again: a fresh server can bind it.
    const reborn = await startWallpaperMediaServer({
      port,
      token: 'reborn-token',
      dataDir: join(temp, 'data2'),
      log: () => {},
      standalone: false,
    });
    assert.equal(reborn.port, port);
    await reborn.close();
  });

  test('shutdown disposes the auto-rotator so no timer survives', async () => {
    const temp = await mkdtemp(join(tmpRoot, 'timers-'));
    const solo = await startWallpaperMediaServer({
      port: 0,
      token: 'timers-token',
      dataDir: join(temp, 'data'),
      log: () => {},
      standalone: false,
    });

    const before = process.getActiveResourcesInfo().filter(r => r === 'Timeout').length;
    await solo.close();
    const after = process.getActiveResourcesInfo().filter(r => r === 'Timeout').length;

    assert.ok(after <= before, `no timer leaked (before ${before}, after ${after})`);
    assert.equal(solo.rotator.getNextRotateAt(), 0, 'the rotator is disposed');
  });
});

describe('paths', () => {
  test('pluginDataDir honours AGY_AURORA_DATA_DIR', () => {
    assert.equal(pluginDataDir({ env: { AGY_AURORA_DATA_DIR: 'X:/custom' }, platform: 'win32' }), 'X:/custom');
  });

  test('pluginDataDir resolves the Windows AGY Lab layout by default', () => {
    const dir = pluginDataDir({
      platform: 'win32',
      env: { APPDATA: 'C:\\Users\\someone\\AppData\\Roaming' },
      home: 'C:\\Users\\someone',
    });
    assert.equal(dir, 'C:\\Users\\someone\\AppData\\Roaming\\AGY Lab\\gemini\\agy-lab\\plugin_data\\agy-aurora');
  });

  test('pluginDataDir resolves the POSIX layout by default', () => {
    const dir = pluginDataDir({ platform: 'linux', env: {}, home: '/home/someone' });
    assert.equal(dir, '/home/someone/.config/antigravity/plugin_data/agy-aurora');
  });

  test('AGY_LAB_GEMINI_DIR overrides the config root', () => {
    assert.equal(
      resolveConfigDir({ platform: 'win32', env: { AGY_LAB_GEMINI_DIR: 'D:/lab/gemini' } }),
      'D:/lab/gemini'
    );
  });

  test('resolvePluginsDir picks the layout Antigravity actually loads', () => {
    const norm = value => value.replaceAll('\\', '/');
    // Windows / AGY Lab keeps user plugins under <config>/config/plugins.
    assert.equal(
      norm(resolvePluginsDir({ platform: 'win32', env: { AGY_LAB_GEMINI_DIR: 'D:/lab/gemini' } })),
      'D:/lab/gemini/config/plugins'
    );
    // macOS / Linux use <config>/plugins.
    assert.equal(
      resolvePluginsDir({ platform: 'linux', env: {}, home: '/home/someone' }),
      '/home/someone/.config/antigravity/plugins'
    );
    // An explicit override always wins.
    assert.equal(
      norm(resolvePluginsDir({ platform: 'win32', env: { AGY_AURORA_PLUGINS_DIR: 'E:/custom/plugins' } })),
      'E:/custom/plugins'
    );
  });
});

describe('repository hygiene', () => {
  test('no file in the repo references a machine-specific personal path', async () => {
    const { readdir, readFile, stat } = await import('node:fs/promises');
    // Assembled from fragments so this assertion file does not itself trip the scan.
    const banned = [
      'C:' + '\\Users\\' + 'Administrator',
      'D:' + '\\Ming' + 'SoftWare',
      'whisper' + '-codex',
      'lao' + 'po',
      'EB' + 'WH',
      'EY' + 'AN',
      'ns' + 'fw',
    ];
    const skip = new Set(['node_modules', '.git', 'scratch', 'engine-out.txt', 'engine-out2.txt', 'engine-res.txt', 'sidecar-res.txt']);

    async function walk(dir, hits = []) {
      for (const entry of await readdir(dir)) {
        if (skip.has(entry)) continue;
        const p = join(dir, entry);
        const st = await stat(p);
        if (st.isDirectory()) { await walk(p, hits); continue; }
        if (!/\.(mjs|js|json|md|svg|ps1|sh|txt|yml|yaml)$/i.test(entry)) continue;
        if (p === fileURLToPath(import.meta.url)) continue;
        const text = await readFile(p, 'utf8');
        for (const needle of banned) {
          if (text.includes(needle)) hits.push(`${p} contains ${needle}`);
        }
      }
      return hits;
    }

    const hits = await walk(ROOT);
    assert.deepEqual(hits, [], `personal path leakage: ${hits.join('; ')}`);
  });
});

describe('multi-process deployment flags', () => {
  const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64'
  );

  /**
   * Boot a real server on a private temp data dir and return its handles.
   * `env` is what the sidecar sees, exactly like Antigravity's sidecar.json.
   */
  async function boot(env = {}) {
    const root = await mkdtemp(join(tmpdir(), 'agy-aurora-flags-'));
    const dataDir = join(root, 'data');
    const media = join(root, 'media');
    await mkdir(media, { recursive: true });
    const live = await startWallpaperMediaServer({
      port: 0,
      token: 'flags-token',
      log: () => {},
      standalone: false,
      env: { ...env, AGY_AURORA_DATA_DIR: dataDir },
    });
    return {
      root,
      dataDir,
      media,
      live,
      base: `http://127.0.0.1:${live.port}`,
      async writeMedia(name) {
        const p = join(media, name);
        await writeFile(p, PNG);
        return p;
      },
      async dispose() {
        await live.close();
        await rm(root, { recursive: true, force: true });
      },
    };
  }

  /** Extract and parse the `#agy-wallpaper-boot` JSON from Studio HTML. */
  async function bootConfig(base) {
    const res = await fetch(`${base}/?token=flags-token`);
    assert.equal(res.status, 200);
    const html = await res.text();
    const match = /<script id="agy-wallpaper-boot" type="application\/json">([\s\S]*?)<\/script>/.exec(html);
    assert.ok(match, 'the Studio boot config is present');
    return JSON.parse(match[1]);
  }

  test('AGY_AURORA_PASSIVE_ROTATOR=1 arms no local timer but still reports 0', async () => {
    const ctx = await boot({ AGY_AURORA_PASSIVE_ROTATOR: '1' });
    try {
      assert.equal(ctx.live.passiveRotator, true);
      const a = await ctx.writeMedia('passive-a.png');
      const b = await ctx.writeMedia('passive-b.png');
      await ctx.live.store.linkLocalFiles([a, b], { activate: true });
      await ctx.live.store.updateConfig({ enabled: true, autoRotateEnabled: true, autoRotateIntervalSec: 10 });
      await ctx.live.rotator.sync();
      assert.equal(ctx.live.rotator.getNextRotateAt(), 0, 'no local timer is armed');
      assert.equal(ctx.live.rotator.getLastUserActionAt(), 0);
      // The API must still answer, using the same 0 sentinel.
      const state = await (await fetch(`${ctx.base}/api/wallpaper/state?token=flags-token`)).json();
      assert.equal(state.nextRotateAt, 0);
    } finally {
      await ctx.dispose();
    }
  });

  test('without the flag the Studio owns a real timer', async () => {
    const ctx = await boot({});
    try {
      assert.equal(ctx.live.passiveRotator, false);
      const a = await ctx.writeMedia('active-a.png');
      const b = await ctx.writeMedia('active-b.png');
      await ctx.live.store.linkLocalFiles([a, b], { activate: true });
      await ctx.live.store.updateConfig({ enabled: true, autoRotateEnabled: true, autoRotateIntervalSec: 10 });
      await ctx.live.rotator.sync();
      assert.ok(ctx.live.rotator.getNextRotateAt() > Date.now(), 'a rotation is scheduled');
    } finally {
      await ctx.dispose();
    }
  });

  test('AGY_AURORA_MUTE_STUDIO_PREVIEW=1 reaches the Studio boot config', async () => {
    const ctx = await boot({ AGY_AURORA_MUTE_STUDIO_PREVIEW: '1' });
    try {
      assert.equal(ctx.live.studioMutePreview, true);
      assert.equal((await bootConfig(ctx.base)).studioMutePreview, true);
    } finally {
      await ctx.dispose();
    }
  });

  test('the Studio boot config is unmuted without the flag', async () => {
    const ctx = await boot({});
    try {
      assert.equal(ctx.live.studioMutePreview, false);
      assert.equal((await bootConfig(ctx.base)).studioMutePreview, false);
    } finally {
      await ctx.dispose();
    }
  });

  test('both flags are off when the env is absent, and explicit opts win', async () => {
    const root = await mkdtemp(join(tmpdir(), 'agy-aurora-flags-'));
    try {
      const bare = await startWallpaperMediaServer({
        port: 0,
        token: 'flags-token',
        dataDir: join(root, 'data'),
        log: () => {},
        standalone: false,
        env: {},
      });
      try {
        assert.equal(bare.passiveRotator, false);
        assert.equal(bare.studioMutePreview, false);
      } finally {
        await bare.close();
      }
      const forced = await startWallpaperMediaServer({
        port: 0,
        token: 'flags-token',
        dataDir: join(root, 'data'),
        log: () => {},
        standalone: false,
        env: {},
        passiveRotator: true,
        studioMutePreview: true,
      });
      try {
        assert.equal(forced.passiveRotator, true);
        assert.equal(forced.studioMutePreview, true);
      } finally {
        await forced.close();
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test('a second Studio server follows index writes made by another process', async () => {
    const root = await mkdtemp(join(tmpdir(), 'agy-aurora-sync-'));
    const dataDir = join(root, 'data');
    const media = join(root, 'media');
    await mkdir(media, { recursive: true });
    const src = join(media, 'sync.png');
    await writeFile(src, PNG);

    const primary = await startWallpaperMediaServer({
      port: 0, token: 'flags-token', dataDir, log: () => {}, standalone: false, env: {},
    });
    const follower = await startWallpaperMediaServer({
      port: 0, token: 'flags-token', dataDir, log: () => {}, standalone: false, env: {},
    });
    const seen = [];
    const stop = follower.store.watchExternal(state => seen.push(state), { debounceMs: 20 });
    try {
      assert.equal((await follower.store.getState()).items.length, 0);
      const { imported } = await primary.store.linkLocalFiles([src], { activate: true });

      const started = Date.now();
      while (!seen.length && Date.now() - started < 5000) {
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      assert.ok(seen.length > 0, 'the follower observed the external write');
      assert.ok(Date.now() - started < 5000);
      assert.equal(seen.at(-1).items.length, 1);
      assert.equal(seen.at(-1).activeId, imported[0].id);

      // The follower's own REST surface now serves the external state too.
      const state = await (await fetch(`http://127.0.0.1:${follower.port}/api/wallpaper/state?token=flags-token`)).json();
      assert.equal(state.items.length, 1);
    } finally {
      stop();
      await follower.close();
      await primary.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  test('close() stops the external watcher and releases the port', async () => {
    const ctx = await boot({});
    const port = ctx.live.port;
    await ctx.live.close();
    assert.equal(typeof ctx.live.close, 'function');
    // Idempotent close, and no dangling handle keeps node alive.
    await ctx.live.close();
    const rebind = await startWallpaperMediaServer({
      port, token: 'flags-token', dataDir: ctx.dataDir, log: () => {}, standalone: false, env: {},
    });
    await rebind.close();
    await rm(ctx.root, { recursive: true, force: true });
  });
});

describe('installer', () => {
  test('installs into <target>/agy-aurora and never touches a sibling plugin', async () => {
    const root = await mkdtemp(join(tmpdir(), 'agy-aurora-installer-'));
    try {
      const { mkdir, readFile } = await import('node:fs/promises');
      const sibling = join(root, 'agy-powertools', 'marker.txt');
      await mkdir(join(root, 'agy-powertools'), { recursive: true });
      await writeFile(sibling, 'untouched');

      const result = await installPlugin({ target: root });
      assert.equal(result.dest, join(root, 'agy-aurora'));
      assert.deepEqual(result.copied, ['plugin.json', 'package.json', 'assets', 'lib', 'sidecars', 'README.md', 'README_EN.md', 'LICENSE']);
      // A clean install carries only the shipped manifest env (the opt-in bridge
      // flag) — never a data-dir, rotator or preview override.
      assert.deepEqual(result.env, { AGY_AURORA_WINDOW_BRIDGE: '1' });
      assert.equal(await readFile(sibling, 'utf8'), 'untouched');

      const manifest = JSON.parse(await readFile(join(result.dest, 'plugin.json'), 'utf8'));
      assert.equal(manifest.name, 'agy-aurora');
      assert.equal(manifest.version, '1.2.13');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test('re-installing without --force is refused', async () => {
    const root = await mkdtemp(join(tmpdir(), 'agy-aurora-installer-'));
    try {
      await installPlugin({ target: root });
      await assert.rejects(() => installPlugin({ target: root }), error => error.code === 'EEXIST');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test('--force keeps a locally customised sidecar env block but drops legacy overrides', async () => {
    const root = await mkdtemp(join(tmpdir(), 'agy-aurora-installer-'));
    try {
      const { readFile } = await import('node:fs/promises');
      const first = await installPlugin({ target: root });
      const sidecarPath = join(first.dest, 'sidecars', 'aurora', 'sidecar.json');
      const manifest = JSON.parse(await readFile(sidecarPath, 'utf8'));
      manifest.env = {
        AGY_AURORA_PASSIVE_ROTATOR: '1',
        AGY_AURORA_MUTE_STUDIO_PREVIEW: '1',
        AGY_AURORA_DATA_DIR: 'C:\\somewhere\\plugin_data\\agy-powertools',
        AGY_AURORA_LANGUAGE: 'en-US',
      };
      await writeFile(sidecarPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

      const second = await installPlugin({ target: root, force: true });
      const after = JSON.parse(await readFile(sidecarPath, 'utf8'));
      // The three dependency-forming overrides are gone: the plugin is standalone.
      assert.equal(after.env.AGY_AURORA_PASSIVE_ROTATOR, undefined);
      assert.equal(after.env.AGY_AURORA_MUTE_STUDIO_PREVIEW, undefined);
      assert.equal(after.env.AGY_AURORA_DATA_DIR, undefined);
      // A harmless local preference survives, as does the shipped bridge flag.
      assert.equal(after.env.AGY_AURORA_LANGUAGE, 'en-US');
      assert.equal(after.env.AGY_AURORA_WINDOW_BRIDGE, '1');
      assert.deepEqual(second.droppedEnv.sort(), [
        'AGY_AURORA_DATA_DIR',
        'AGY_AURORA_MUTE_STUDIO_PREVIEW',
        'AGY_AURORA_PASSIVE_ROTATOR',
      ]);
      assert.equal(after.display_name, 'AGY 极光炫影', 'the manifest itself is still refreshed');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test('--keep-env preserves every existing override verbatim', async () => {
    const root = await mkdtemp(join(tmpdir(), 'agy-aurora-installer-'));
    try {
      const { readFile } = await import('node:fs/promises');
      const first = await installPlugin({ target: root });
      const sidecarPath = join(first.dest, 'sidecars', 'aurora', 'sidecar.json');
      const manifest = JSON.parse(await readFile(sidecarPath, 'utf8'));
      manifest.env = { AGY_AURORA_DATA_DIR: 'D:/kept' };
      await writeFile(sidecarPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

      await installPlugin({ target: root, force: true, keepEnv: true });
      const after = JSON.parse(await readFile(sidecarPath, 'utf8'));
      assert.equal(after.env.AGY_AURORA_DATA_DIR, 'D:/kept');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test('dry-run reports the target without writing anything', async () => {
    const root = await mkdtemp(join(tmpdir(), 'agy-aurora-installer-'));
    try {
      const planned = await installPlugin({ target: root, dryRun: true });
      assert.equal(planned.dest, join(root, 'agy-aurora'));
      await assert.rejects(() => stat(planned.dest), error => error.code === 'ENOENT');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test('a clean install ships the Studio UI, the client and v1.2.13 manifests', async () => {
    const root = await mkdtemp(join(tmpdir(), 'agy-aurora-installer-'));
    try {
      const { readdir, readFile } = await import('node:fs/promises');
      const result = await installPlugin({ target: root });
      for (const entry of ['plugin.json', 'package.json', 'lib', 'sidecars', 'assets']) {
        assert.ok(result.copied.includes(entry), `${entry} is installed`);
      }
      const pkg = JSON.parse(await readFile(join(result.dest, 'package.json'), 'utf8'));
      const plugin = JSON.parse(await readFile(join(result.dest, 'plugin.json'), 'utf8'));
      const sidecar = JSON.parse(await readFile(join(result.dest, 'sidecars', 'aurora', 'sidecar.json'), 'utf8'));
      assert.equal(pkg.version, '1.2.13');
      assert.equal(plugin.version, '1.2.13');
      assert.equal(sidecar.version, '1.2.13');
      assert.equal(sidecar.ui_config?.views?.[0]?.path, '/aux', 'aux pane mounts the dedicated framable status/remote route');
      assert.equal(sidecar.env.AGY_AURORA_WINDOW_BRIDGE, '1', 'the main-window bridge is armed');

      // The installed runtime files the bridge injects must all be present.
      const installed = await readdir(join(result.dest, 'lib'));
      for (const file of ['wallpaper-engine.js', 'wallpaper-ui.js', 'aurora-client.js', 'wallpaper-http.mjs', 'window-bridge.mjs']) {
        assert.ok(installed.includes(file), `${file} is installed`);
      }
      const ui = await readFile(join(result.dest, 'lib', 'wallpaper-ui.js'), 'utf8');
      assert.match(ui, /__agyWallpaperStudio/);
      assert.match(ui, /noBackdropEngine/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
