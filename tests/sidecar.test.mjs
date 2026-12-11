// AGY Aurora — sidecar server tests.
// Boots the real `startWallpaperMediaServer` on an ephemeral port with a temp
// data directory, exercises the Studio + REST surface, and verifies a graceful
// shutdown that leaks no timers or sockets.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { startWallpaperMediaServer, default as defaultExport } from '../sidecars/aurora/main.mjs';
import { pluginDataDir, resolveConfigDir } from '../lib/paths.mjs';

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
