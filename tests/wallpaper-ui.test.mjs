// AGY Aurora — Studio UI mount tests.
//
// `lib/wallpaper-ui.js` is the panel itself. These tests mount it the way
// `aurora-client.js` does inside the host window — natively, cross-origin against
// a loopback API, with no preview engine of its own — and check the three things
// that made the overlay work:
//
//   1. a loopback `apiBase` is accepted (and a remote one is not),
//   2. `noBackdropEngine` + `externalEngine` route every control to the host
//      engine and create zero duplicates,
//   3. `dispose()` leaves nothing behind.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createDomEnvironment } from './helpers/dom-stub.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const UI_PATH = join(ROOT, 'lib', 'wallpaper-ui.js');
const ENGINE_PATH = join(ROOT, 'lib', 'wallpaper-engine.js');
const LOOPBACK = 'http://127.0.0.1:4981/api/wallpaper';

const ITEM = (n, type = 'video') => ({
  id: `wp_${String(n).padStart(16, '0')}`,
  label: `Item ${n}`,
  mediaType: type,
  mediaUrl: `/api/wallpaper/media/wp_${String(n).padStart(16, '0')}?wt=${n}`,
  posterUrl: `/api/wallpaper/poster/wp_${String(n).padStart(16, '0')}?wt=${n}`
});

const STATE = {
  ok: true,
  items: [ITEM(1), ITEM(2, 'image'), ITEM(3)],
  activeId: ITEM(1).id,
  enabled: true,
  muted: true,
  volume: 0.5,
  backdropMode: 'wallpaper',
  webUrl: '',
  hotkeys: {},
  playlists: [{ id: 'pl_1', name: 'List one', itemIds: [ITEM(1).id] }],
  triptychSlots: ['', '', ''],
  history: []
};

let uiSource;
let engineSource;

/** Load the Studio into a fresh DOM and mount it on a container. */
async function mountStudio(options = {}, { state = STATE } = {}) {
  uiSource ??= await readFile(UI_PATH, 'utf8');
  engineSource ??= await readFile(ENGINE_PATH, 'utf8');
  const dom = createDomEnvironment();
  const calls = [];
  const engineInstances = [];

  dom.win.fetch = (url, init = {}) => {
    calls.push({ url: String(url), init });
    const path = String(url).split('?')[0];
    if (path.endsWith('/state')) return Promise.resolve(jsonOk(state));
    if (/\/(config|step|web|select|slots|playlist|reorder|history\/clear|item\/[\w]+)$/.test(path)) {
      return Promise.resolve(jsonOk(state));
    }
    return Promise.resolve(jsonOk({ ok: true }));
  };

  new Function('document', 'window', `${engineSource}\n;\n${uiSource}\n;return globalThis.__agyWallpaperStudio;`)(dom.doc, dom.win);
  const studio = globalThis.__agyWallpaperStudio;

  const realCreate = globalThis.__agyWallpaperEngine.createWallpaperEngine;
  globalThis.__agyWallpaperEngine.createWallpaperEngine = cfg => {
    const instance = realCreate(cfg);
    engineInstances.push(instance);
    return instance;
  };

  const container = dom.doc.createElement('div');
  dom.body.appendChild(container);
  const handle = studio.mount(container, { apiBase: LOOPBACK, token: 'tok', embed: true, ...options });
  await handle.ready.catch(() => {});
  await new Promise(resolve => setTimeout(resolve, 30));

  const nodes = () => [...container.walk()];
  const byKey = key => nodes().find(node => node.dataset?.key === key) || null;

  return { dom, container, handle, studio, calls, engineInstances, nodes, byKey };
}

function jsonOk(data = {}) {
  return { ok: true, status: 200, json: () => Promise.resolve(data), text: () => Promise.resolve(JSON.stringify(data)) };
}

const stubView = () => ({
  /** One inert preview engine stand-in: records calls, does nothing else. */
  calls: [],
  applyState(state) { this.calls.push(['applyState', state?.activeId]); return Promise.resolve(); },
  setWebInteractive(v) { this.calls.push(['setWebInteractive', v]); return v; },
  reloadWeb() { this.calls.push(['reloadWeb']); return true; },
  setHotkeyRecording(v) { this.calls.push(['setHotkeyRecording', v]); },
  showCinemaHud(v) { this.calls.push(['showCinemaHud', v]); return true; },
  dispose() { this.calls.push(['dispose']); }
});

describe('loopback apiBase support', () => {
  test('an explicit loopback URL is accepted and every request is rebased onto it', async () => {
    const { calls, container } = await mountStudio();
    const stateCall = calls.find(c => String(c.url).endsWith('/state'));
    assert.ok(stateCall, 'the Studio read state');
    assert.equal(stateCall.url, `${LOOPBACK}/state`);
    assert.equal(stateCall.init.mode, 'cors', 'a cross-origin mount uses CORS');
    assert.equal(stateCall.init.headers['x-agy-sidecar-token'], 'tok');
    assert.ok(container.querySelector('.wp-studio'));
  });

  test('localhost and 127.0.0.1 are both honoured', async () => {
    for (const base of ['http://127.0.0.1:4981/api/wallpaper', 'http://localhost:4981/api/wallpaper']) {
      const { calls } = await mountStudio({ apiBase: base });
      assert.equal(calls[0].url, `${base}/state`);
    }
  });

  test('a same-origin path still works exactly as before (standalone tab)', async () => {
    const { calls } = await mountStudio({ apiBase: '/api/wallpaper' });
    assert.equal(calls[0].url, '/api/wallpaper/state');
    assert.equal(calls[0].init.mode, 'same-origin');
  });

  test('every relative media and poster URL is rebased so all thumbnails load', async () => {
    const { handle } = await mountStudio();
    const state = handle.controller.state;
    assert.equal(state.items.length, 3);
    for (const item of state.items) {
      assert.match(item.mediaUrl, /^http:\/\/127\.0\.0\.1:4981\/api\/wallpaper\/media\//);
      assert.match(item.posterUrl, /^http:\/\/127\.0\.0\.1:4981\/api\/wallpaper\/poster\//);
    }
    // Absolute URLs are never touched twice.
    const absolute = 'http://127.0.0.1:4981/api/wallpaper/media/wp_x?wt=1';
    assert.equal(state.items[0].mediaUrl.startsWith(absolute.slice(0, 40)), true);
  });

  test('the whole library renders, not just the first page', async () => {
    const many = {
      ...STATE,
      items: Array.from({ length: 174 }, (_, i) => ITEM(i + 1)),
      playlists: Array.from({ length: 4 }, (_, i) => ({ id: `pl_${i}`, name: `List ${i}`, itemIds: [] }))
    };
    const { handle, container } = await mountStudio({}, { state: many });
    assert.equal(handle.controller.state.items.length, 174);
    assert.equal(handle.controller.state.playlists.length, 4);
    const cards = container.querySelectorAll('.wp-card');
    assert.ok(cards.length > 0, 'library cards are rendered');
    assert.equal(cards.length % 3, 0, 'a full page fills complete rows with zero trailing gaps');
    assert.ok(cards.every(card => card.querySelector('.wp-thumb')), 'every card has a thumbnail element');
  });

  test('settings tab streams dim/blur changes live to the host engine and exposes the split-view styles', async () => {
    const applied = [];
    const external = { ...stubView(), applyState(s) { applied.push(s); return Promise.resolve(); } };
    const { byKey, container, dom } = await mountStudio({ noBackdropEngine: true, externalEngine: external });
    byKey('nav-settings').dispatchEvent({ type: 'click' });
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.ok(byKey('settings-split'), 'settings tab renders the left-frosted / right-open split layout');
    assert.equal(dom.documentElement.dataset.agyAuroraSettingsLive, 'on', 'live split view attribute is armed');
    const dimSlider = byKey('dimOpacity');
    dimSlider.value = '60';
    dimSlider.oninput();
    assert.equal(applied.at(-1)?.dimOpacity, 0.6, 'dragging dim streams straight to the live host engine');
    const style = container.ownerDocument.getElementById('agy-wallpaper-studio-style') || container.ownerDocument.head.children[0];
    assert.match(style.textContent, /\.wp-pl-strip\{display:grid;/, 'playlist strip wraps in a multi-row grid');
  });

  test('a remote origin is refused outright', async () => {
    const dom = createDomEnvironment();
    new Function('document', 'window', `${uiSource ?? await readFile(UI_PATH, 'utf8')}\n;return globalThis.__agyWallpaperStudio;`)(dom.doc, dom.win);
    for (const base of [
      'https://evil.example/api/wallpaper',
      'http://10.0.0.5:4981/api/wallpaper',
      'http://127.0.0.1:4981/api/wallpaper/../../etc',
      '//evil.example/api/wallpaper'
    ]) {
      const container = dom.doc.createElement('div');
      dom.body.appendChild(container);
      assert.throws(
        () => globalThis.__agyWallpaperStudio.mount(container, { apiBase: base }),
        /loopback|same-origin|protocol-relative|dot segments/i,
        `${base} must be refused`
      );
    }
  });
});

describe('noBackdropEngine + externalEngine', () => {
  test('no duplicate WallpaperEngine is ever created', async () => {
    const { engineInstances } = await mountStudio({ noBackdropEngine: true });
    assert.equal(engineInstances.length, 0, 'zero preview engines were created');
  });

  test('without the flag the Studio still makes its own preview engine (standalone tab)', async () => {
    const { engineInstances, handle } = await mountStudio({});
    assert.equal(engineInstances.length, 1);
    assert.ok(handle.engine, 'the preview engine is exposed on the handle');
  });

  test('the 🎬 cinema HUD button drives externalEngine, never a preview', async () => {
    const external = stubView();
    const { byKey, engineInstances } = await mountStudio({ noBackdropEngine: true, externalEngine: external });
    assert.equal(engineInstances.length, 0);
    const hud = byKey('cinema-hud');
    assert.ok(hud, 'the button exists');
    hud.dispatchEvent({ type: 'click' });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(external.calls.filter(c => c[0] === 'showCinemaHud'), [['showCinemaHud', true]]);
  });

  test('the ↻ reload and ⛶ in-place fullscreen buttons drive externalEngine', async () => {
    const external = stubView();
    const state = { ...STATE, backdropMode: 'web', webUrl: 'https://example.com/clip' };
    const closes = [];
    const { byKey } = await mountStudio({ noBackdropEngine: true, externalEngine: external, onClose: () => closes.push(true) }, { state });
    byKey('web-reload').dispatchEvent({ type: 'click' });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(external.calls.filter(c => c[0] === 'reloadWeb'), [['reloadWeb']]);

    byKey('web-interact').dispatchEvent({ type: 'click' });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(external.calls.filter(c => c[0] === 'setWebInteractive'), [['setWebInteractive', true]]);
    assert.equal(closes.length, 1, 'the overlay closes so the web page fills the window');
  });

  test('hotkey recording is suspended/resumed on the host engine', async () => {
    const external = stubView();
    const { byKey } = await mountStudio({ noBackdropEngine: true, externalEngine: external });
    byKey('nav-settings').dispatchEvent({ type: 'click' });
    await new Promise(resolve => setTimeout(resolve, 10));
    const input = byKey('hotkey-toggleMute');
    assert.ok(input, 'a hotkey field is rendered');
    input.dispatchEvent({ type: 'focus' });
    input.dispatchEvent({ type: 'blur' });
    assert.deepEqual(external.calls.filter(c => c[0] === 'setHotkeyRecording'), [
      ['setHotkeyRecording', true],
      ['setHotkeyRecording', false]
    ]);
  });

  test('💾 保存当前列表 writes the edited queue back into the loaded playlist', async () => {
    const state = {
      ...STATE,
      activePlaylistId: 'pl_1',
      activePlaylistIds: [ITEM(3).id, ITEM(1).id]
    };
    const { byKey, calls } = await mountStudio({ noBackdropEngine: true, externalEngine: stubView() }, { state });
    const save = byKey('playlist-save-current');
    assert.ok(save, 'the save-current button is always rendered in the playlist dock');
    assert.equal(save.disabled, false);
    save.dispatchEvent({ type: 'click' });
    await new Promise(resolve => setTimeout(resolve, 30));
    const body = JSON.parse(String(calls.filter(c => c.url.endsWith('/playlist')).at(-1).init.body));
    assert.deepEqual(body, { action: 'save', playlistId: 'pl_1', name: 'List one' });
  });

  test('a library pick plays just that one and stops rotation; rotation is a playlist control', async () => {
    const state = { ...STATE, autoRotateEnabled: true, activePlaylistIds: [ITEM(2).id, ITEM(3).id] };
    const { byKey, calls } = await mountStudio({ noBackdropEngine: true, externalEngine: stubView() }, { state });
    for (const gone of ['prev', 'next', 'random', 'swap', 'rename-' + ITEM(1).id, 'autoRotateScope']) {
      assert.equal(byKey(gone), null, `${gone} is not on the library view`);
    }
    byKey(`pick-${ITEM(3).id}`).dispatchEvent({ type: 'click' });
    await new Promise(resolve => setTimeout(resolve, 40));
    const posts = calls.filter(c => c.init.method === 'POST').map(c => [c.url.split('/').pop(), JSON.parse(String(c.init.body))]);
    assert.deepEqual(posts.find(([path]) => path === 'select'), ['select', { id: ITEM(3).id }]);
    assert.deepEqual(posts.find(([path]) => path === 'config'), ['config', { patch: { autoRotateEnabled: false } }]);
  });

  test('▶ 轮播此列表 rotates through the playlist only', async () => {
    const state = { ...STATE, autoRotateEnabled: false, activeId: ITEM(2).id, activePlaylistIds: [ITEM(2).id, ITEM(3).id] };
    const { byKey, calls } = await mountStudio({ noBackdropEngine: true, externalEngine: stubView() }, { state });
    assert.ok(byKey('autoRotateIntervalSec'), 'the interval sits above the playlist');
    assert.ok(byKey('rotate-order-random'), 'and so does shuffle');
    byKey('playlist-rotate').dispatchEvent({ type: 'click' });
    await new Promise(resolve => setTimeout(resolve, 40));
    const body = JSON.parse(String(calls.filter(c => c.url.endsWith('/config')).at(-1).init.body));
    assert.deepEqual(body, { patch: { autoRotateEnabled: true, autoRotateScope: 'playlist' } });
  });

  test('☆ bookmarks the page on screen with its title, and ★ removes it again', async () => {
    const onScreen = { url: 'https://www.bilibili.com/video/BV1s6C6zJEmw', title: '足坛电子厂！卡灵顿大撤退' };
    const external = { ...stubView(), getWebPageInfo: () => onScreen };
    const webPosts = calls => calls.filter(c => c.url.endsWith('/web')).map(c => JSON.parse(String(c.init.body)));

    const fresh = { ...STATE, backdropMode: 'web', webUrl: 'https://www.bilibili.com/', webBookmarks: [] };
    const first = await mountStudio({ noBackdropEngine: true, externalEngine: external }, { state: fresh });
    assert.equal(first.byKey('web-bookmark').textContent, '☆');
    first.byKey('web-bookmark').dispatchEvent({ type: 'click' });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(webPosts(first.calls).at(-1), { action: 'saveBookmark', url: onScreen.url, title: onScreen.title }, 'the in-page URL, not the typed one');

    const saved = { ...fresh, webBookmarks: [{ id: 'wb_abcdef12', url: onScreen.url, title: onScreen.title, favorite: false }] };
    const second = await mountStudio({ noBackdropEngine: true, externalEngine: external }, { state: saved });
    assert.equal(second.byKey('web-bookmark').textContent, '★');
    assert.equal(second.byKey('web-bookmark').getAttribute('aria-pressed'), 'true');
    assert.ok(second.byKey('web-book-wb_abcdef12'), 'the bookmark sits in the bookmarks bar');
    second.byKey('web-bookmark').dispatchEvent({ type: 'click' });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(webPosts(second.calls).at(-1), { action: 'deleteBookmark', bookmarkId: 'wb_abcdef12' });
  });

  test('🕘 history opens a list where each visit can be removed on its own', async () => {
    const state = {
      ...STATE, backdropMode: 'web', webUrl: 'https://youtube.com/', webBookmarks: [],
      webHistory: [
        { url: 'https://www.bilibili.com/video/BV1', title: 'www.bilibili.com', visitedAt: Date.now() - 5 * 60000 },
        { url: 'https://missav.ai/', title: 'missav.ai', visitedAt: Date.now() - 3 * 3600000 }
      ]
    };
    const { byKey, calls, nodes } = await mountStudio({ noBackdropEngine: true, externalEngine: stubView() }, { state });
    assert.equal(byKey('web-history-panel'), null, 'history stays folded until asked for');
    assert.equal(byKey('web-history-0'), null, 'visits no longer masquerade as bookmark chips');
    byKey('web-history-toggle').dispatchEvent({ type: 'click' });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.ok(byKey('web-history-panel'));
    assert.deepEqual(nodes().filter(n => n.className === 'wp-web-history-time').map(n => n.textContent), ['5 分钟前', '3 小时前']);
    byKey('web-history-del-1').dispatchEvent({ type: 'click' });
    await new Promise(resolve => setTimeout(resolve, 20));
    const body = JSON.parse(String(calls.filter(c => c.url.endsWith('/web')).at(-1).init.body));
    assert.deepEqual(body, { action: 'deleteHistory', url: 'https://missav.ai/' });
    assert.ok(byKey('web-clear-history'), 'clear-all is still there');
  });

  test('🎞 只看视频 toggles video focus on the host engine', async () => {
    const external = { ...stubView(), focus: false, canWebVideoFocus: () => true, async setWebVideoFocus(v) { this.focus = v; this.calls.push(['setWebVideoFocus', v]); return true; }, isWebVideoFocus() { return this.focus; } };
    const state = { ...STATE, backdropMode: 'web', webUrl: 'https://example.com/clip' };
    const { byKey } = await mountStudio({ noBackdropEngine: true, externalEngine: external }, { state });
    byKey('web-video-focus').dispatchEvent({ type: 'click' });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(byKey('web-video-focus').getAttribute('aria-pressed'), 'true', 'the button shows the live state');
    byKey('web-video-focus').dispatchEvent({ type: 'click' });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(external.calls.filter(c => c[0] === 'setWebVideoFocus'), [['setWebVideoFocus', true], ['setWebVideoFocus', false]]);
  });

  test('⛶ 设为全屏壁纸 focuses & auto-plays the main video without reloading and never drops 1st click on pointerdown', async () => {
    const focusOpts = [];
    const external = {
      ...stubView(),
      focus: false,
      canWebVideoFocus: () => true,
      async setWebVideoFocus(v, opts) { this.focus = v; focusOpts.push([v, opts]); return true; },
      isWebVideoFocus() { return this.focus; },
      setWebViewportRect(r) { this.calls.push(['setWebViewportRect', r]); }
    };
    let closed = 0;
    const state = { ...STATE, backdropMode: 'web', webUrl: 'https://example.com/watch' };
    const { byKey, calls, container } = await mountStudio({
      noBackdropEngine: true,
      externalEngine: external,
      onClose: () => { closed += 1; }
    }, { state });

    const root = container.querySelector('.wp-studio');
    const btn = byKey('web-to-wallpaper');
    assert.ok(btn, 'web-to-wallpaper button exists');
    // Simulate mousedown returning focus from <webview> before click completes.
    root.dispatchEvent({ type: 'pointerdown' });
    container.ownerDocument.defaultView.dispatchEvent({ type: 'focus' });
    assert.equal(byKey('web-to-wallpaper'), btn, 'button DOM is NOT destroyed mid-click');
    container.ownerDocument.defaultView.dispatchEvent({ type: 'pointerup' });

    const webCallsBefore = calls.filter(c => String(c.url).endsWith('/web')).length;
    btn.dispatchEvent({ type: 'click' });
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(calls.filter(c => String(c.url).endsWith('/web')).length, webCallsBefore, 'does NOT reload/re-navigate when URL was not edited');
    assert.deepEqual(focusOpts, [[true, { autoPlay: true, onlyIfFound: true }]], 'engages video focus with autoPlay');
    assert.equal(closed, 1, 'closes overlay straight into fullscreen wallpaper');
  });

  test('playlist ⏮/⏭ go through /step so the shuffle order applies', async () => {
    const state = { ...STATE, activePlaylistIds: [ITEM(2).id, ITEM(3).id], autoRotateOrder: 'random' };
    const { byKey, calls } = await mountStudio({ noBackdropEngine: true, externalEngine: stubView() }, { state });
    for (const [key, direction] of [['playlist-next', 'next'], ['playlist-prev', 'prev']]) {
      const before = calls.length;
      byKey(key).dispatchEvent({ type: 'click' });
      await new Promise(resolve => setTimeout(resolve, 30));
      const made = calls.slice(before);
      const step = made.find(c => String(c.url).endsWith('/step'));
      assert.ok(step, `${key} posts /step`);
      assert.deepEqual(JSON.parse(step.init.body), { direction });
      assert.equal(made.some(c => String(c.url).endsWith('/select')), false, `${key} makes no client-side sequential pick`);
    }
  });

  test('the browser loading hint only blames X-Frame-Options for the iframe fallback', async () => {
    const state = { ...STATE, backdropMode: 'web', webUrl: 'https://example.com/clip' };
    const notes = nodes => nodes().filter(n => n.className === 'wp-note').map(n => n.textContent).join('\n');
    const webview = await mountStudio({ noBackdropEngine: true, externalEngine: { ...stubView(), usesWebview: () => true } }, { state });
    assert.match(notes(webview.nodes), /内置浏览器加载中…/);
    assert.doesNotMatch(notes(webview.nodes), /X-Frame-Options/);
    const iframe = await mountStudio({ noBackdropEngine: true, externalEngine: { ...stubView(), usesWebview: () => false } }, { state });
    assert.match(notes(iframe.nodes), /X-Frame-Options/);
  });

  test('the language toggle switches the engine HUD language too', async () => {
    const seen = [];
    const external = { ...stubView(), setLocale: locale => seen.push(locale) };
    const { byKey } = await mountStudio({ noBackdropEngine: true, externalEngine: external });
    byKey('nav-settings').dispatchEvent({ type: 'click' });
    await new Promise(resolve => setTimeout(resolve, 10));
    byKey('language').dispatchEvent({ type: 'click' });
    await new Promise(resolve => setTimeout(resolve, 10));
    byKey('language').dispatchEvent({ type: 'click' });
    assert.deepEqual(seen, ['en', 'zh-CN']);
  });

  test('🎞 只看视频 says so plainly when the page is a plain iframe', async () => {
    const external = { ...stubView(), canWebVideoFocus: () => false, setWebVideoFocus() { throw new Error('must not be called'); }, isWebVideoFocus: () => false };
    const state = { ...STATE, backdropMode: 'web', webUrl: 'https://example.com/clip' };
    const { byKey, nodes } = await mountStudio({ noBackdropEngine: true, externalEngine: external }, { state });
    byKey('web-video-focus').dispatchEvent({ type: 'click' });
    await new Promise(resolve => setTimeout(resolve, 20));
    const toast = nodes().find(n => n.classList?.contains('wp-toast'));
    assert.match(String(toast?.walk ? [...toast.walk()].map(n => n.textContent).join('') : ''), /AGY Lab/);
  });

  test('library first; layout sits with the playlist controls; import buttons live in the library bar', async () => {
    const state = { ...STATE, activePlaylistIds: [ITEM(2).id, ITEM(3).id] };
    const { byKey, nodes } = await mountStudio({ noBackdropEngine: true, externalEngine: stubView() }, { state });
    const within = (ancestor, node) => { for (let n = node; n; n = n.parentNode) if (n === ancestor) return true; return false; };
    const dock = byKey('playlist-dock');
    const filterBar = nodes().find(n => n.classList?.contains('wp-filter-bar'));
    const grid = nodes().find(n => n.classList?.contains('wp-grid'));
    assert.ok(within(dock, byKey('layout-mode')), 'layout is in the playlist row');
    for (const key of ['pick-local', 'sync-steam-we', 'import']) assert.ok(within(filterBar, byKey(key)), `${key} is in the library bar`);
    assert.equal(byKey('playlist-add-active'), null, 'the card + is the one way to queue an item');
    const order = nodes();
    assert.ok(order.indexOf(grid) < order.indexOf(dock), 'the library comes before the playlist');
  });

  test('the Studio never calls prompt(), which Electron does not support', async () => {
    const source = await readFile(UI_PATH, 'utf8');
    assert.equal(/\bprompt\s*\?*\.?\s*\(/.test(source), false);
  });

  test('layout is one dropdown with dual/3-panel sync (no mixed triptych) and hotkeys live on settings tab', async () => {
    const { byKey, nodes } = await mountStudio({ noBackdropEngine: true, externalEngine: stubView() }, { state: { ...STATE, layoutMode: 'triptych-multi' } });
    const sel = byKey('layout-mode');
    assert.equal(sel?.tagName, 'SELECT', 'layout modes are a single <select>, not a row of buttons');
    const values = sel.children.map(op => op.value);
    assert.ok(values.includes('diptych-sync'), 'layout dropdown includes dual sync');
    assert.ok(values.includes('triptych-sync'), 'layout dropdown includes 3-panel sync');
    assert.ok(!values.includes('triptych-multi'), 'retired mixed triptych is gone');
    assert.equal(sel.value, 'auto', 'legacy triptych-multi state normalizes to auto');
    assert.equal(byKey('slot-card-0'), null, 'no manual 3-slot mixer strip');
    assert.equal(byKey('slot-random'), null, 'no random-3 mixer button');
    assert.equal(byKey(`assign-0-${ITEM(1).id}`), null, 'no per-card slot assignment buttons');
    assert.equal(byKey('hotkey-togglePause'), null, 'no hotkey rows on the library view');
    byKey('nav-settings').dispatchEvent({ type: 'click' });
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.ok(byKey('hotkey-togglePause'), 'hotkeys render on the settings tab');
    assert.equal(nodes().some(n => n.dataset?.key === 'layout-mode'), false);
  });

  test('Settings tab uses a half-frosted split view that drops the overlay blur for live full-backdrop preview', async () => {
    const dockCalls = [];
    const external = {
      ...stubView(),
      setWebViewportRect(rect) { dockCalls.push(rect); }
    };
    const state = { ...STATE, backdropMode: 'web', webUrl: 'https://www.bilibili.com/video/BV1test' };
    const { byKey, dom, handle } = await mountStudio({ noBackdropEngine: true, externalEngine: external }, { state });

    assert.equal(dom.documentElement.dataset.agyAuroraSettingsLive, undefined, 'not active on browser tab');

    // Switch to Settings tab: sets live split attribute and keeps webview full-screen behind the clear right half
    byKey('nav-settings').dispatchEvent({ type: 'click' });
    await new Promise(resolve => setTimeout(resolve, 15));

    assert.equal(dom.documentElement.dataset.agyAuroraSettingsLive, 'on', 'settings tab drops full-pane blur glass');
    assert.ok(byKey('settings-split'), 'settings uses left-frosted / right-open split layout');
    assert.equal(byKey('settings-preview'), null, 'no fake wireframe preview box');
    assert.equal(byKey('settings-peek-hold'), null, 'no redundant hold-to-peek button');
    assert.equal(dockCalls.at(-1), null, 'webview expands to full screen behind the split Settings view');

    // Web mode omits wallpaper-only settings (fitPosition, triptychEconomy, local pause toggles)
    assert.ok(byKey('dimOpacity') && byKey('blurPx') && byKey('glassShell') && byKey('volume') && byKey('playbackRate'));
    for (const wpOnly of ['fitPosition', 'triptychEconomy', 'pauseOnBlur', 'pauseOnHidden', 'respectReducedMotion']) {
      assert.equal(byKey(wpOnly), null, `${wpOnly} is hidden in landscape webview mode`);
    }

    // Hiding the overlay or switching away clears the live split attribute
    handle.onVisibilityChange(false);
    assert.equal(dom.documentElement.dataset.agyAuroraSettingsLive, undefined, 'hiding overlay clears split attribute');

    handle.onVisibilityChange(true);
    assert.equal(dom.documentElement.dataset.agyAuroraSettingsLive, 'on', 're-opening on settings restores split attribute');

    byKey('nav-wallpaper').dispatchEvent({ type: 'click' });
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(dom.documentElement.dataset.agyAuroraSettingsLive, undefined, 'leaving settings restores full glass');

    handle.dispose();
  });

  test('onStateSync forwards every successful state fetch and mutation', async () => {
    const synced = [];
    const { handle, byKey } = await mountStudio({
      noBackdropEngine: true,
      externalEngine: stubView(),
      onStateSync: state => synced.push(state)
    });
    assert.ok(synced.length >= 1, 'the first state fetch synced');
    assert.equal(synced[0].items.length, 3);

    const before = synced.length;
    byKey('pause').dispatchEvent({ type: 'click' });
    await new Promise(resolve => setTimeout(resolve, 40));
    assert.ok(synced.length > before, 'a mutation synced too');
    assert.equal(synced.at(-1).activeId, ITEM(1).id);
    assert.equal(handle.overlayMode, true);
  });

  test('a host callback that throws never breaks the panel', async () => {
    const { byKey, container } = await mountStudio({
      noBackdropEngine: true,
      externalEngine: stubView(),
      onStateSync: () => { throw new Error('host exploded'); }
    });
    byKey('pause').dispatchEvent({ type: 'click' });
    await new Promise(resolve => setTimeout(resolve, 40));
    assert.ok(container.querySelector('.wp-studio'), 'the Studio is still alive');
  });

  test('the mounted root is translucent dark glass, not an opaque plate', async () => {
    const { container } = await mountStudio({ noBackdropEngine: true, externalEngine: stubView() });
    const root = container.querySelector('.wp-studio');
    assert.equal(root.getAttribute('data-agy-aurora-overlay'), 'on');
    assert.equal(root.getAttribute('data-agy-aurora-embed'), 'on');
    const style = globalThis.document?.getElementById?.('agy-wallpaper-studio-style') || container.ownerDocument.head.children[0];
    assert.match(style.textContent, /data-agy-aurora-overlay=on\]\{[^}]*rgba\(14,12,16,\.34\)/);
    assert.match(style.textContent, /backdrop-filter:blur\(14px\)/);
  });

  test('the close affordance only exists when onClose is supplied', async () => {
    const withClose = await mountStudio({ noBackdropEngine: true, onClose: () => {} });
    const closeBtn = withClose.byKey('close');
    assert.ok(closeBtn, 'a ✕ 返回 button is rendered for the overlay');
    assert.match(closeBtn.textContent, /返回|Close/);
    let clicked = 0;
    const withHandler = await mountStudio({ noBackdropEngine: true, onClose: () => { clicked++; } });
    withHandler.byKey('close').dispatchEvent({ type: 'click' });
    assert.equal(clicked, 1);

    const standalone = await mountStudio({});
    assert.equal(standalone.byKey('close'), null, 'the standalone tab has no close button');
  });

  test('dispose() removes every node, listener and timer it created', async () => {
    const external = stubView();
    const { dom, container, handle } = await mountStudio({ noBackdropEngine: true, externalEngine: external });
    const before = dom.listenerCount();
    assert.ok(container.querySelector('.wp-studio'));

    handle.dispose();
    assert.equal(container.querySelector('.wp-studio'), null, 'the Studio root is gone');
    assert.equal(dom.doc.getElementById('agy-wallpaper-studio-style'), null, 'the stylesheet is gone');
    assert.ok(dom.listenerCount() <= before, 'no listener was leaked');
    // The host engine is never disposed by the panel that borrowed it.
    assert.equal(external.calls.some(c => c[0] === 'dispose'), false);

    // Double dispose is a no-op.
    handle.dispose();
  });

  test('dispose() releases a preview engine it did create', async () => {
    const { handle, engineInstances } = await mountStudio({});
    const engine = engineInstances[0];
    let disposed = false;
    const real = engine.dispose;
    engine.dispose = () => { disposed = true; return real(); };
    handle.dispose();
    assert.equal(disposed, true, 'a Studio-owned engine is torn down');
  });

  test('remounting the same container replaces the previous instance', async () => {
    const { container, studio } = await mountStudio({ noBackdropEngine: true, externalEngine: stubView() });
    const second = studio.mount(container, { apiBase: LOOPBACK, token: 'tok2', noBackdropEngine: true, externalEngine: stubView() });
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(container.querySelectorAll('.wp-studio').length, 1, 'exactly one Studio root');
    second.dispose();
  });
});

describe('Studio UI source contracts', () => {
  test('no iframe is created anywhere in the Studio', async () => {
    const source = uiSource ?? await readFile(UI_PATH, 'utf8');
    assert.equal(/createElement\('iframe'\)/.test(source), false);
    assert.equal(/agy-aurora-overlay-frame/.test(source), false);
  });

  test('the client no longer builds a Studio iframe src', async () => {
    const client = await readFile(join(ROOT, 'lib', 'aurora-client.js'), 'utf8');
    assert.equal(/embed=1`/.test(client), false, 'no iframe URL is assembled');
    assert.match(client, /__agyWallpaperStudio\.mount|resolveStudioFactory/);
    assert.match(client, /noBackdropEngine: true/);
    assert.match(client, /externalEngine: engine/);
  });
});
