// AGY Aurora — HTTP handler tests.
// Covers the Studio page at `/` and `/wallpaper`, RFC 7233 range streaming
// (206/416/HEAD), scoped HMAC media tickets, and the web/playlist/pick routes.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createWallpaperStore } from '../lib/wallpaper-store.mjs';
import { createWallpaperHttpHandler } from '../lib/wallpaper-http.mjs';

const MASTER_TOKEN = 'test-master-token-0123456789';

const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);

let tmpRoot;
let mediaDir;
let store;
let handler;
let server;
let baseUrl;

before(async () => {
  tmpRoot = await mkdtemp(join(tmpdir(), 'agy-aurora-http-'));
  mediaDir = join(tmpRoot, 'media');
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
const jsonAuthHeaders = { ...authHeaders, 'content-type': 'application/json' };

async function linkSample(name = 'sample.png', bytes = PNG_BYTES) {
  const p = join(mediaDir, name);
  await writeFile(p, bytes);
  const { imported } = await store.linkLocalFiles([p], { activate: true });
  return imported[0];
}

// --- Studio page ----------------------------------------------------------

describe('studio page', () => {
  test('serves the Studio HTML at / with a boot payload and both assets', async () => {
    const res = await fetch(`${baseUrl}/?token=${encodeURIComponent(MASTER_TOKEN)}`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/html/);
    // A plain browser tab is still frame-protected the way it always was.
    assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');

    const html = await res.text();
    assert.match(html, /AGY Aurora Studio/);
    assert.match(html, /id="agy-wallpaper-boot"/);
    assert.match(html, /\/api\/wallpaper\/assets\/engine\.js\?wt=/);
    assert.match(html, /\/api\/wallpaper\/assets\/ui\.js\?wt=/);
  });

  test('?embed=1 drops X-Frame-Options so a renderer cannot be blocked', async () => {
    const res = await fetch(`${baseUrl}/?token=${encodeURIComponent(MASTER_TOKEN)}&embed=1`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-frame-options'), null, 'no frame-ancestors block for an embed');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('cross-origin-resource-policy'), 'same-origin');
  });

  test('serves the identical Studio at /wallpaper for compatibility', async () => {
    const res = await fetch(`${baseUrl}/wallpaper?token=${encodeURIComponent(MASTER_TOKEN)}`);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /AGY Aurora Studio/);
  });

  test('HEAD / returns headers with no body', async () => {
    const res = await fetch(`${baseUrl}/?token=${encodeURIComponent(MASTER_TOKEN)}`, { method: 'HEAD' });
    assert.equal(res.status, 200);
    assert.equal(await res.text(), '');
  });

  test('rejects an unauthenticated Studio request', async () => {
    const res = await fetch(`${baseUrl}/`);
    assert.equal(res.status, 401);
  });

  test('serves engine.js and ui.js only through a scoped asset ticket', async () => {
    const html = await (await fetch(`${baseUrl}/?token=${encodeURIComponent(MASTER_TOKEN)}`)).text();

    const engineSrc = /src="(\/api\/wallpaper\/assets\/engine\.js\?wt=[^"]+)"/.exec(html)?.[1];
    const uiSrc = /src="(\/api\/wallpaper\/assets\/ui\.js\?wt=[^"]+)"/.exec(html)?.[1];
    assert.ok(engineSrc && uiSrc, 'boot HTML carries asset tickets');

    const engine = await fetch(`${baseUrl}${engineSrc}`);
    assert.equal(engine.status, 200);
    assert.match(engine.headers.get('content-type'), /application\/javascript/);
    assert.match(await engine.text(), /__agyWallpaperEngine/);

    const ui = await fetch(`${baseUrl}${uiSrc}`);
    assert.equal(ui.status, 200);
    assert.match(await ui.text(), /__agyWallpaperStudio/);

    // A ticket for engine.js cannot be replayed for ui.js.
    const forged = engineSrc.replace('engine.js', 'ui.js');
    assert.equal((await fetch(`${baseUrl}${forged}`)).status, 401);

    // No ticket at all is refused.
    assert.equal((await fetch(`${baseUrl}/api/wallpaper/assets/engine.js`)).status, 401);
  });
});

// --- state ----------------------------------------------------------------

describe('state route', () => {
  test('returns the store snapshot for a valid master token', async () => {
    const res = await fetch(`${baseUrl}/api/wallpaper/state`, { headers: authHeaders });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.ok(Array.isArray(body.items));
    assert.ok(body.stats);
    assert.equal(typeof body.stats.maxSingleBytes, 'number');
  });

  test('accepts a scoped studio token as well as the master token', async () => {
    const studioToken = handler.issueStudioToken();
    const res = await fetch(`${baseUrl}/api/wallpaper/state`, { headers: { 'x-sidecar-token': studioToken } });
    assert.equal(res.status, 200);
  });

  test('401 without credentials and 405 for the wrong method', async () => {
    assert.equal((await fetch(`${baseUrl}/api/wallpaper/state`)).status, 401);

    const res = await fetch(`${baseUrl}/api/wallpaper/state`, { method: 'POST', headers: authHeaders });
    assert.equal(res.status, 405);
  });

  test('rejects a foreign Host header', async () => {
    // fetch() ignores host overrides, so use a raw request to spoof Host.
    const http = await import('node:http');
    const status = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port: new URL(baseUrl).port,
          path: '/api/wallpaper/state',
          method: 'GET',
          headers: { host: 'evil.example.com', ...authHeaders },
        },
        res => {
          res.resume();
          resolve(res.statusCode);
        }
      );
      req.on('error', reject);
      req.end();
    });
    assert.equal(status, 403);
  });

  test('rejects dot-segment traversal in the raw path', async () => {
    const res = await fetch(`${baseUrl}/api/wallpaper/..%2f..%2fetc/state`, { headers: authHeaders });
    assert.ok([400, 403, 404].includes(res.status), `unexpected status ${res.status}`);
  });
});

// --- RFC 7233 range streaming --------------------------------------------

describe('media range streaming', () => {
  test('206 Partial Content with an exact byte window', async () => {
    const item = await linkSample('range.bin.png');
    const url = handler.issueMediaUrl(baseUrl, item.id);

    const res = await fetch(url, { headers: { Range: 'bytes=0-7' } });
    assert.equal(res.status, 206);
    assert.equal(res.headers.get('content-range'), `bytes 0-7/${PNG_BYTES.length}`);
    assert.equal(res.headers.get('accept-ranges'), 'bytes');
    assert.equal(res.headers.get('content-length'), '8');

    const body = Buffer.from(await res.arrayBuffer());
    assert.deepEqual(body, PNG_BYTES.subarray(0, 8));
  });

  test('206 with an open-ended range runs to EOF', async () => {
    const item = await linkSample('open.png');
    const url = handler.issueMediaUrl(baseUrl, item.id);

    const res = await fetch(url, { headers: { Range: 'bytes=10-' } });
    assert.equal(res.status, 206);
    const body = Buffer.from(await res.arrayBuffer());
    assert.deepEqual(body, PNG_BYTES.subarray(10));
  });

  test('206 with a suffix range returns the tail', async () => {
    const item = await linkSample('suffix.png');
    const url = handler.issueMediaUrl(baseUrl, item.id);

    const res = await fetch(url, { headers: { Range: 'bytes=-8' } });
    assert.equal(res.status, 206);
    const body = Buffer.from(await res.arrayBuffer());
    assert.deepEqual(body, PNG_BYTES.subarray(PNG_BYTES.length - 8));
  });

  test('416 with Content-Range */size for an unsatisfiable range', async () => {
    const item = await linkSample('unsat.png');
    const url = handler.issueMediaUrl(baseUrl, item.id);

    const res = await fetch(url, { headers: { Range: `bytes=${PNG_BYTES.length + 100}-` } });
    assert.equal(res.status, 416);
    assert.equal(res.headers.get('content-range'), `bytes */${PNG_BYTES.length}`);
  });

  test('200 with the full body when no Range is sent', async () => {
    const item = await linkSample('full.png');
    const url = handler.issueMediaUrl(baseUrl, item.id);

    const res = await fetch(url);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-length'), String(PNG_BYTES.length));
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), PNG_BYTES);
  });

  test('HEAD reports length with no body', async () => {
    const item = await linkSample('head.png');
    const url = handler.issueMediaUrl(baseUrl, item.id);

    const res = await fetch(url, { method: 'HEAD' });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-length'), String(PNG_BYTES.length));
    assert.equal(await res.text(), '');
  });

  test('OPTIONS preflight returns 204 with CORS headers', async () => {
    const item = await linkSample('preflight.png');
    const url = handler.issueMediaUrl(baseUrl, item.id);

    const res = await fetch(url, { method: 'OPTIONS' });
    assert.equal(res.status, 204);
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    assert.match(res.headers.get('access-control-allow-methods'), /GET/);
  });

  test('media is served cross-origin with CORP cross-origin', async () => {
    const item = await linkSample('corp.png');
    const url = handler.issueMediaUrl(baseUrl, item.id);
    const res = await fetch(url);
    assert.equal(res.headers.get('cross-origin-resource-policy'), 'cross-origin');
  });

  test('a media URL without a valid ticket is 401', async () => {
    const item = await linkSample('ticket.png');
    const res = await fetch(`${baseUrl}/api/wallpaper/media/${item.id}`);
    assert.equal(res.status, 401);

    const bad = await fetch(`${baseUrl}/api/wallpaper/media/${item.id}?wt=forged.signature`);
    assert.equal(bad.status, 401);
  });

  test('a ticket for one item cannot be replayed against another', async () => {
    const a = await linkSample('a-ticket.png');
    const b = await linkSample('b-ticket.png');
    const urlForA = handler.issueMediaUrl(baseUrl, a.id);
    const ticket = new URL(urlForA).searchParams.get('wt');

    const res = await fetch(`${baseUrl}/api/wallpaper/media/${b.id}?wt=${encodeURIComponent(ticket)}`);
    assert.equal(res.status, 401);
  });
});

// --- web / playlist / pick routes ----------------------------------------

describe('control routes', () => {
  test('POST /api/wallpaper/web navigates and returns enriched state', async () => {
    const res = await fetch(`${baseUrl}/api/wallpaper/web`, {
      method: 'POST',
      headers: jsonAuthHeaders,
      body: JSON.stringify({ action: 'navigate', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.backdropMode, 'web');
    assert.equal(body.webUrl, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    assert.equal(body.webHistory.length >= 1, true);
  });

  test('POST /api/wallpaper/web rejects an invalid URL with 400', async () => {
    const res = await fetch(`${baseUrl}/api/wallpaper/web`, {
      method: 'POST',
      headers: jsonAuthHeaders,
      body: JSON.stringify({ action: 'navigate', url: 'javascript:alert(1)' }),
    });
    assert.equal(res.status, 400);
  });

  test('POST /api/wallpaper/playlist drives the queue', async () => {
    const a = await linkSample('pl-a.png');
    const b = await linkSample('pl-b.png');

    const res = await fetch(`${baseUrl}/api/wallpaper/playlist`, {
      method: 'POST',
      headers: jsonAuthHeaders,
      body: JSON.stringify({ action: 'reorder', orderedIds: [b.id, a.id] }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body.activePlaylistIds, [b.id, a.id]);
  });

  test('POST /api/wallpaper/playlist saves a named favourite playlist', async () => {
    const res = await fetch(`${baseUrl}/api/wallpaper/playlist`, {
      method: 'POST',
      headers: jsonAuthHeaders,
      body: JSON.stringify({ action: 'save', name: 'HTTP List' }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok(body.playlists.some(p => p.name === 'HTTP List'));
  });

  test('POST /api/wallpaper/pick-local links the files the picker returns', async () => {
    const picked = join(mediaDir, 'picked.png');
    await writeFile(picked, PNG_BYTES);

    // A custom handler with a stubbed native picker.
    const pickStore = createWallpaperStore(join(tmpRoot, 'data-pick'), { generatePosters: false });
    const pickHandler = createWallpaperHttpHandler(pickStore, {
      token: MASTER_TOKEN,
      isEnabled: () => true,
      pickLocalFiles: async () => ({ canceled: false, paths: [picked] }),
    });
    const pickServer = createServer((req, res) => {
      pickHandler(req, res, new URL(req.url || '/', 'http://127.0.0.1')).then(handled => {
        if (!handled && !res.headersSent) { res.writeHead(404); res.end(); }
      });
    });
    await new Promise(resolve => pickServer.listen(0, '127.0.0.1', resolve));
    const pickBase = `http://127.0.0.1:${pickServer.address().port}`;

    try {
      const res = await fetch(`${pickBase}/api/wallpaper/pick-local`, {
        method: 'POST',
        headers: { ...jsonAuthHeaders },
        body: JSON.stringify({}),
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.canceled, false);
      assert.equal(body.imported.length, 1);
      assert.equal(body.imported[0].kind, 'link');
      assert.ok(body.imported[0].mediaUrl, 'picked items get a scoped media URL');
    } finally {
      await new Promise(resolve => pickServer.close(resolve));
    }
  });

  test('POST /api/wallpaper/pick-local reports cancellation without erroring', async () => {
    const pickStore = createWallpaperStore(join(tmpRoot, 'data-pick2'), { generatePosters: false });
    const pickHandler = createWallpaperHttpHandler(pickStore, {
      token: MASTER_TOKEN,
      isEnabled: () => true,
      pickLocalFiles: async () => ({ canceled: true, paths: [] }),
    });
    const pickServer = createServer((req, res) => {
      pickHandler(req, res, new URL(req.url || '/', 'http://127.0.0.1')).then(h => {
        if (!h && !res.headersSent) { res.writeHead(404); res.end(); }
      });
    });
    await new Promise(resolve => pickServer.listen(0, '127.0.0.1', resolve));
    const pickBase = `http://127.0.0.1:${pickServer.address().port}`;

    try {
      const res = await fetch(`${pickBase}/api/wallpaper/pick-local`, {
        method: 'POST',
        headers: { ...jsonAuthHeaders },
        body: JSON.stringify({}),
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.canceled, true);
      assert.deepEqual(body.imported, []);
    } finally {
      await new Promise(resolve => pickServer.close(resolve));
    }
  });

  test('POST /api/wallpaper/link-local links explicit paths', async () => {
    const p = join(mediaDir, 'explicit.png');
    await writeFile(p, PNG_BYTES);

    const res = await fetch(`${baseUrl}/api/wallpaper/link-local`, {
      method: 'POST',
      headers: jsonAuthHeaders,
      body: JSON.stringify({ paths: [p], activate: false }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.imported.length, 1);
    assert.equal(body.imported[0].sourcePath, p);
  });

  test('POST /api/wallpaper/link-local without paths is 400', async () => {
    const res = await fetch(`${baseUrl}/api/wallpaper/link-local`, {
      method: 'POST',
      headers: jsonAuthHeaders,
      body: JSON.stringify({}),
    });
    assert.equal(res.status, 400);
  });

  test('POST /api/wallpaper/config applies a validated patch', async () => {
    const res = await fetch(`${baseUrl}/api/wallpaper/config`, {
      method: 'POST',
      headers: jsonAuthHeaders,
      body: JSON.stringify({ patch: { layoutMode: 'triptych-sync', volume: 0.42 } }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.layoutMode, 'triptych-sync');
    assert.equal(body.volume, 0.42);
  });

  test('POST /api/wallpaper/config rejects a non-object patch', async () => {
    const res = await fetch(`${baseUrl}/api/wallpaper/config`, {
      method: 'POST',
      headers: jsonAuthHeaders,
      body: JSON.stringify({ patch: ['nope'] }),
    });
    assert.equal(res.status, 400);
  });

  test('mutation routes refuse a cross-origin request', async () => {
    const res = await fetch(`${baseUrl}/api/wallpaper/config`, {
      method: 'POST',
      headers: { ...jsonAuthHeaders, origin: 'https://evil.example.com' },
      body: JSON.stringify({ patch: {} }),
    });
    assert.equal(res.status, 403);
  });

  test('POST /api/wallpaper/rotate-now reports whether it rotated', async () => {
    const res = await fetch(`${baseUrl}/api/wallpaper/rotate-now`, {
      method: 'POST',
      headers: jsonAuthHeaders,
      body: '{}',
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(typeof body.rotated, 'boolean');
  });

  test('an unknown /api/wallpaper path is 404', async () => {
    const res = await fetch(`${baseUrl}/api/wallpaper/nope`, { headers: authHeaders });
    assert.equal(res.status, 404);
  });

  test('non-wallpaper paths are not handled (returns false)', async () => {
    const fakeRes = { writeHead() {}, end() {} };
    const handled = await handler(
      { method: 'GET', url: '/unrelated', headers: { host: '127.0.0.1' }, socket: {} },
      fakeRes,
      new URL('http://127.0.0.1/unrelated')
    );
    assert.equal(handled, false, 'the handler declines paths it does not own');
  });
});

// --- renderer CORS preflight ---------------------------------------------
//
// The host window is a `vscode-file://` / `file://` / `null` document, so it is
// never same-origin with this loopback server. Every mutation it makes is
// preflighted; a preflight that does not advertise the method or the upload
// headers makes Chromium drop the real request — which is what left the panel
// blank and the library empty.

describe('renderer preflight', () => {
  const RENDERER_ORIGINS = ['vscode-file://vscode-app', 'file://', 'null', 'http://127.0.0.1:9999', 'http://localhost:3000'];

  const preflight = (path, origin, method = 'POST') => fetch(`${baseUrl}${path}`, {
    method: 'OPTIONS',
    headers: {
      origin,
      'access-control-request-method': method,
      'access-control-request-headers': 'content-type,x-agy-sidecar-token,x-wp-filename,x-wp-mime'
    }
  });

  for (const origin of RENDERER_ORIGINS) {
    test(`OPTIONS from ${origin} returns 204 with every method and header`, async () => {
      for (const [path, method] of [
        ['/api/wallpaper/import', 'POST'],
        ['/api/wallpaper/item/wp_aaaaaaaaaaaaaaaa', 'PATCH'],
        ['/api/wallpaper/item/wp_aaaaaaaaaaaaaaaa', 'DELETE'],
        ['/api/wallpaper/config', 'POST'],
        ['/api/wallpaper/state', 'GET']
      ]) {
        const res = await preflight(path, origin, method);
        assert.equal(res.status, 204, `${method} ${path} preflights from ${origin}`);
        assert.equal(res.headers.get('access-control-allow-origin'), origin);
        assert.equal(res.headers.get('vary'), 'Origin');
        assert.equal(res.headers.get('access-control-allow-credentials'), 'false');
        const methods = String(res.headers.get('access-control-allow-methods'));
        for (const verb of ['GET', 'HEAD', 'POST', 'PATCH', 'DELETE', 'OPTIONS']) {
          assert.match(methods, new RegExp(`\\b${verb}\\b`), `${verb} is advertised`);
        }
        const headers = String(res.headers.get('access-control-allow-headers')).toLowerCase();
        for (const name of ['content-type', 'x-agy-sidecar-token', 'x-sidecar-token', 'x-wp-filename', 'x-wp-mime', 'x-wp-label', 'x-wp-width', 'x-wp-height', 'x-wp-duration', 'x-wp-activate', 'x-wp-slot']) {
          assert.ok(headers.includes(name), `${name} is allowed`);
        }
        await res.text();
      }
    });
  }

  test('an exposed-header list covers range streaming', async () => {
    const res = await preflight('/api/wallpaper/state', 'vscode-file://vscode-app', 'GET');
    const exposed = String(res.headers.get('access-control-expose-headers')).toLowerCase();
    assert.ok(exposed.includes('content-type'));
    assert.ok(exposed.includes('content-range'));
    await res.text();
  });

  test('a preflight from a hostile origin is still 403, with no CORS grant', async () => {
    const res = await preflight('/api/wallpaper/import', 'https://evil.example', 'POST');
    assert.equal(res.status, 403);
    assert.equal(res.headers.get('access-control-allow-origin'), null);
    await res.text();
  });

  test('a preflight needs no token, but the real request still does', async () => {
    assert.equal((await preflight('/api/wallpaper/config', 'vscode-file://vscode-app')).status, 204);
    const real = await fetch(`${baseUrl}/api/wallpaper/config`, {
      method: 'POST',
      headers: { origin: 'vscode-file://vscode-app', 'content-type': 'application/json' },
      body: JSON.stringify({ patch: { dimOpacity: 0.4 } })
    });
    assert.equal(real.status, 401, 'the token is still mandatory');
  });

  test('a successful renderer request echoes the CORS grant and methods', async () => {
    const res = await fetch(`${baseUrl}/api/wallpaper/config`, {
      method: 'POST',
      headers: { ...jsonAuthHeaders, origin: 'vscode-file://vscode-app' },
      body: JSON.stringify({ patch: { dimOpacity: 0.4 } })
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('access-control-allow-origin'), 'vscode-file://vscode-app');
    assert.match(String(res.headers.get('access-control-allow-methods')), /PATCH/);
    assert.match(String(res.headers.get('access-control-allow-headers')), /x-wp-slot/i);
  });
});

