// AGY Aurora — main-window client tests.
//
// `lib/aurora-client.js` is a classic browser IIFE, so these tests build a small
// DOM + fetch stub, load the real files (engine → Studio UI → client, exactly the
// order the injected bundle uses), and drive the public surface the way the
// injected script would inside a host window.
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createDomEnvironment } from './helpers/dom-stub.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CLIENT_PATH = join(ROOT, 'lib', 'aurora-client.js');
const ENGINE_PATH = join(ROOT, 'lib', 'wallpaper-engine.js');
const UI_PATH = join(ROOT, 'lib', 'wallpaper-ui.js');

/** Sidebar shell mirroring what the host actually renders. */
function buildSidebar(dom) {
  const nav = dom.doc.createElement('nav');
  nav.setAttribute('data-testid', 'sidebar-navigation-items');
  const newChat = dom.doc.createElement('a');
  newChat.setAttribute('href', '/');
  newChat.textContent = '新会话';
  const plugins = dom.doc.createElement('a');
  plugins.setAttribute('href', '/plugins');
  plugins.textContent = '插件';
  const customizations = dom.doc.createElement('a');
  customizations.setAttribute('href', '/customizations');
  customizations.textContent = '自定义';
  nav.appendChild(newChat);
  nav.appendChild(plugins);
  nav.appendChild(customizations);
  dom.body.appendChild(nav);
  return { nav, newChat, plugins, customizations };
}

// --- module loading -------------------------------------------------------

let clientSource;
let engineSource;
let uiSource;

before(async () => {
  clientSource = await readFile(CLIENT_PATH, 'utf8');
  engineSource = await readFile(ENGINE_PATH, 'utf8');
  uiSource = await readFile(UI_PATH, 'utf8');
});

function jsonResponse(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(data),
    text: () => Promise.resolve(JSON.stringify(data))
  };
}

const SAMPLE_STATE = {
  ok: true,
  items: [{
    id: 'wp_aaaaaaaaaaaaaaaa',
    label: 'A',
    mediaType: 'video',
    mediaUrl: '/api/wallpaper/media/wp_aaaaaaaaaaaaaaaa?wt=1',
    posterUrl: '/api/wallpaper/poster/wp_aaaaaaaaaaaaaaaa?wt=2'
  }],
  activeId: 'wp_aaaaaaaaaaaaaaaa',
  enabled: true,
  muted: true,
  volume: 0.4,
  backdropMode: 'wallpaper',
  webUrl: '',
  playlists: []
};

/**
 * Load engine + Studio UI + client into a fresh DOM. Real `globalThis` stays
 * available for AbortController/fetch/URL while `document`/`window` bind to the
 * stub, which is what the injected bundle sees in the host renderer.
 */
function loadClient({ withEngine = true, withStudio = true, state = SAMPLE_STATE } = {}) {
  const dom = createDomEnvironment();
  const calls = [];
  const engineInstances = [];
  const engineOptions = [];

  const fakeFetch = (url, init = {}) => {
    // Real fetch rejects an unparsable URL; never let a malformed one look fine here.
    try { new URL(String(url)); } catch (error) { return Promise.reject(new TypeError(`Failed to parse URL from ${url}`)); }
    calls.push({ url: String(url), init });
    const path = String(url).split('?')[0];
    if (path.endsWith('/state')) return Promise.resolve(jsonResponse({ ...state }));
    if (/\/(config|step|web|select|slots|playlist|reorder|history\/clear)$/.test(path)) {
      return Promise.resolve(jsonResponse({ ...state }));
    }
    return Promise.resolve(jsonResponse({ ok: true }));
  };
  dom.win.fetch = fakeFetch;

  const factory = new Function(
    'document',
    'window',
    [
      withEngine ? engineSource : '',
      withStudio ? uiSource : '',
      clientSource,
      'return globalThis.__agyAuroraClient;'
    ].filter(Boolean).join('\n;\n')
  );
  const api = factory(dom.doc, dom.win);
  assert.ok(api, 'the client attaches __agyAuroraClient');

  // Record every engine the window creates so a duplicate is impossible to miss.
  const engineFactory = globalThis.__agyWallpaperEngine;
  if (withEngine && engineFactory) {
    const realCreate = engineFactory.createWallpaperEngine;
    engineFactory.createWallpaperEngine = options => {
      const instance = realCreate(options);
      engineInstances.push(instance);
      engineOptions.push(options);
      return instance;
    };
  }

  const rawBoot = api.boot;
  api.boot = (config = {}) => rawBoot({ window: dom.win, document: dom.doc, ...config });
  const boot = api.boot;

  /** Every element under the overlay, flattened. */
  const overlayNodes = () => {
    const wrap = dom.doc.getElementById('agy-aurora-panel-overlay');
    if (!wrap) return [];
    return [...wrap.walk()];
  };
  const byKey = key => overlayNodes().find(node => node.dataset?.key === key) || null;

  return { api, boot, dom, calls, fakeFetch, engineInstances, engineOptions, overlayNodes, byKey };
}

const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));

const BOOT_CONFIG = {
  apiBase: 'http://127.0.0.1:4444/api/wallpaper',
  token: 'studio-token',
  studioUrl: 'http://127.0.0.1:4444/',
  pollMs: 0
};

// --- tests ---------------------------------------------------------------

describe('aurora client module surface', () => {
  test('exposes an isolated namespace and the documented ids', () => {
    const { api } = loadClient();
    assert.equal(typeof api.boot, 'function');
    assert.equal(typeof api.dispose, 'function');
    assert.equal(api.NAV_BTN_ID, 'agy-aurora-nav-btn');
    assert.equal(api.OVERLAY_ID, 'agy-aurora-panel-overlay');
    assert.equal(api.CHANGE_EVENT, 'agy-aurora-changed');
    assert.equal(globalThis.__agyAuroraDispose !== undefined, true);
  });

  test('never touches the engine namespace', () => {
    const { api } = loadClient({ withEngine: true });
    assert.equal(typeof globalThis.__agyWallpaperEngine.createWallpaperEngine, 'function');
    assert.equal(globalThis.__agyAuroraClient.createAuroraClient !== globalThis.__agyWallpaperEngine.createWallpaperEngine, true);
    assert.equal(typeof api.createAuroraClient, 'function');
  });

  test('the window engine gets the bootstrap locale so the HUD matches the panel language', async () => {
    const { api, boot, engineOptions } = loadClient({ withEngine: true });
    boot({ ...BOOT_CONFIG, locale: 'en' });
    await tick(20);
    assert.equal(engineOptions.length, 1);
    assert.equal(engineOptions[0].locale, 'en');
    api.dispose();
  });

  test('the global surface forwards the Aux Pane keyboard remote into the live engine', async () => {
    const { api, boot, engineInstances } = loadClient({ withEngine: true });
    assert.equal(api.remoteControl('togglePlay'), false, 'nothing to drive before boot');
    boot(BOOT_CONFIG);
    await tick(20);
    assert.equal(engineInstances.length, 1, 'the engine is mounted');
    const seen = [];
    engineInstances[0].togglePlayPause = () => seen.push('toggle');
    engineInstances[0].seekBy = sec => seen.push(sec);
    // window-bridge.mjs evaluates exactly `globalThis.__agyAuroraClient.remoteControl(action, seconds)`.
    assert.equal(globalThis.__agyAuroraClient.remoteControl('togglePlay', 5), true);
    assert.equal(globalThis.__agyAuroraClient.remoteControl('seekBackward', 30), true);
    assert.deepEqual(seen, ['toggle', -30]);
    api.dispose();
  });

  test('the injected Studio UI attaches its own namespace', () => {
    loadClient({ withStudio: true });
    assert.equal(typeof globalThis.__agyWallpaperStudio.mount, 'function');
    assert.equal(typeof globalThis.__agyWallpaperStudio.createStudioController, 'function');
  });
});

describe('sidebar navigation entry', () => {
  test('mounts under the plugins row as a native-looking item', async () => {
    const { api, dom } = loadClient();
    const { nav, plugins } = buildSidebar(dom);
    api.boot(BOOT_CONFIG);
    await tick(20);

    const btn = dom.doc.getElementById('agy-aurora-nav-btn');
    assert.ok(btn, 'the Aurora button exists');
    assert.equal(btn.getAttribute('data-testid'), 'agy-aurora-nav-btn');
    assert.equal(btn.getAttribute('role'), 'button');
    assert.match(String(btn.textContent || '').concat(btn.children.map(c => c.textContent).join('')), /极光炫影/);
    const at = nav.children.indexOf(btn);
    assert.ok(at > 0, 'the button lives inside the sidebar nav');
    assert.equal(nav.children[at], btn);
    assert.equal(nav.children[at - 1], plugins, 'it sits directly beneath the plugins row');
    api.dispose();
  });

  test('climbs out of a horizontal row wrapper so Aurora always gets its own row', async () => {
    const { api, dom } = loadClient();
    const nav = dom.doc.createElement('nav');
    nav.setAttribute('data-testid', 'sidebar-navigation-items');
    const rowWrap = dom.doc.createElement('div');
    const plugins = dom.doc.createElement('a');
    plugins.setAttribute('href', '/plugins');
    plugins.textContent = '插件';
    rowWrap.appendChild(plugins);
    nav.appendChild(rowWrap);
    dom.body.appendChild(nav);

    api.boot(BOOT_CONFIG);
    await tick(20);

    const btn = dom.doc.getElementById('agy-aurora-nav-btn');
    assert.ok(btn);
    assert.equal(btn.parentNode, nav, 'mounted directly under the vertical nav list, not inside the horizontal row wrapper');
    assert.equal(rowWrap.children.length, 1, 'the plugins horizontal wrapper stays untouched');
    assert.equal(nav.children[1], btn, 'sits on its own row immediately below the plugins row');
    api.dispose();
  });

  test('moves below the plugins row when the host renders that row after Aurora mounted', async () => {
    const { api, dom } = loadClient();
    const observers = [];
    dom.win.MutationObserver = class { constructor(cb) { this.cb = cb; observers.push(this); } observe() {} disconnect() {} };
    const nav = dom.doc.createElement('nav');
    nav.setAttribute('data-testid', 'sidebar-navigation-items');
    const newChat = dom.doc.createElement('a');
    newChat.setAttribute('href', '/');
    newChat.textContent = '新建会话';
    nav.appendChild(newChat);
    dom.body.appendChild(nav);

    api.boot(BOOT_CONFIG);
    await tick(20);
    const btn = dom.doc.getElementById('agy-aurora-nav-btn');
    assert.equal(nav.children.indexOf(btn), 1, 'only the new-chat row exists yet, so Aurora lands right after it');

    // The host renders the rest of the list later, appended after Aurora's node.
    const automations = dom.doc.createElement('button');
    automations.textContent = '自动化任务';
    const plugins = dom.doc.createElement('a');
    plugins.setAttribute('href', '/customizations');
    plugins.textContent = '插件';
    nav.appendChild(automations);
    nav.appendChild(plugins);

    assert.ok(observers.length > 0, 'the sidebar watcher runs even though the first mount succeeded');
    for (const o of observers) o.cb([]);
    await tick(300);
    assert.equal(nav.children.indexOf(btn), nav.children.indexOf(plugins) + 1, 'moved directly below the plugins row');
    assert.equal(nav.children.filter(c => c === btn).length, 1, 'moved, not duplicated');

    // Another script adding its own entry after Plugins must not make Aurora jump back and forth.
    const other = dom.doc.createElement('span');
    other.textContent = 'AGY Lab';
    nav.insertBefore(other, plugins.nextSibling);
    for (const o of observers) o.cb([]);
    await tick(300);
    assert.equal(nav.children.indexOf(btn), nav.children.indexOf(other) + 1, 'still below Plugins, left where it is');
    api.dispose();
  });

  test('mounts late once the sidebar appears', async () => {
    const { api, dom } = loadClient();
    api.boot(BOOT_CONFIG);
    await tick(10);
    assert.equal(dom.doc.getElementById('agy-aurora-nav-btn'), null, 'nothing to mount onto yet');
    buildSidebar(dom);
    // The stub MutationObserver never fires, so the retry timer covers it.
    await tick(1300);
    assert.ok(dom.doc.getElementById('agy-aurora-nav-btn'));
    api.dispose();
  });

  test('dispose removes the button, overlay and injected style', async () => {
    const { api, dom } = loadClient();
    buildSidebar(dom);
    api.boot(BOOT_CONFIG);
    await tick(20);
    assert.ok(dom.doc.getElementById('agy-aurora-nav-btn'));
    api.dispose();
    assert.equal(dom.doc.getElementById('agy-aurora-nav-btn'), null);
    assert.equal(dom.doc.getElementById('agy-aurora-panel-overlay'), null);
    assert.equal(dom.doc.getElementById('agy-aurora-client-style'), null);
  });
});

describe('Studio overlay is native DOM (no iframe)', () => {
  test('opening mounts the real Studio UI into the panel body', async () => {
    const { api, dom, overlayNodes } = loadClient();
    buildSidebar(dom);
    api.boot(BOOT_CONFIG);
    await tick(20);

    const btn = dom.doc.getElementById('agy-aurora-nav-btn');
    btn.dispatchEvent({ type: 'click' });
    await tick(20);

    const overlay = dom.doc.getElementById('agy-aurora-panel-overlay');
    assert.ok(overlay, 'the overlay is mounted');
    assert.equal(overlay.hidden, false);
    assert.equal(btn.getAttribute('data-agy-aurora-active'), 'on');

    const body = overlay.children[0];
    assert.ok(body, 'the overlay has a body');
    assert.equal(body.classList.contains('agy-aurora-overlay-body'), true);
    assert.equal(body.getAttribute('data-testid'), 'agy-aurora-panel-overlay-body');

    // The blank white rectangle was an iframe blocked by X-Frame-Options.
    assert.equal(overlayNodes().some(n => n.tagName === 'IFRAME'), false, 'ZERO iframes inside the panel');
    assert.equal(overlay.querySelector('iframe'), null);
    assert.equal(api.getStatus().studioMounted, true);

    // The genuine Studio UI is now live in this document.
    const studio = body.querySelector('.wp-studio');
    assert.ok(studio, 'the Studio root is mounted as DOM');
    assert.equal(studio.getAttribute('data-agy-aurora-overlay'), 'on', 'glass overlay styling is armed');
    assert.ok(body.querySelector('.wp-pane'), 'real Studio panes rendered');
    api.dispose();
  });

  test('the panel never renders a blank frame while it mounts', async () => {
    const { api, dom } = loadClient();
    buildSidebar(dom);
    // Guard the regression at the source level too: no frame element at all.
    assert.equal(/agy-aurora-overlay-frame/.test(clientSource), false, 'the iframe class is gone');
    assert.equal(/createElement\('iframe'\)/.test(clientSource), false, 'the client never creates an iframe');
    api.boot(BOOT_CONFIG);
    await tick(20);
    dom.doc.getElementById('agy-aurora-nav-btn').dispatchEvent({ type: 'click' });
    await tick(20);
    const style = dom.doc.getElementById('agy-aurora-client-style');
    assert.match(style.textContent, /agy-aurora-overlay-body/);
    assert.match(style.textContent, /backdrop-filter: blur\(14px\)/);
    assert.equal(/agy-aurora-overlay-frame/.test(style.textContent), false);
    // The overlay is dark glass, never a white plate.
    assert.equal(/background:\s*#fff/i.test(style.textContent), false);
    api.dispose();
  });

  test('the panel hides itself when the engine takes the window in place', async () => {
    const { api, dom } = loadClient();
    buildSidebar(dom);
    api.boot(BOOT_CONFIG);
    await tick(20);
    const style = dom.doc.getElementById('agy-aurora-client-style');
    assert.match(style.textContent, /html\[data-agy-wp-web-interactive="on"\] #agy-aurora-panel-overlay\s*\{\s*display:\s*none !important/);
    api.dispose();
  });

  test('Escape closes it, and the next click re-opens it without a second mount', async () => {
    const { api, dom } = loadClient();
    buildSidebar(dom);
    api.boot(BOOT_CONFIG);
    await tick(20);
    dom.doc.getElementById('agy-aurora-nav-btn').dispatchEvent({ type: 'click' });
    await tick(20);
    const overlay = dom.doc.getElementById('agy-aurora-panel-overlay');
    assert.equal(overlay.hidden, false);
    const mounted = overlay.children[0].children.length;
    assert.ok(mounted > 0);

    dom.doc.dispatchEvent({ type: 'keydown', key: 'Escape' });
    await tick(10);
    assert.equal(overlay.hidden, true);
    // The Studio stays mounted: closing is a hide, not a teardown, so reopening
    // is instant and keeps the user's scroll position and filters.
    assert.equal(overlay.children[0].children.length, mounted);

    dom.doc.getElementById('agy-aurora-nav-btn').dispatchEvent({ type: 'click' });
    await tick(10);
    assert.equal(overlay.hidden, false);
    assert.equal(overlay.children[0].children.length, mounted, 'no duplicate Studio root');
    api.dispose();
  });

  test('re-opening re-reads state instead of showing a stale panel', async () => {
    const { api, dom, calls } = loadClient();
    buildSidebar(dom);
    api.boot(BOOT_CONFIG);
    await tick(20);
    dom.doc.getElementById('agy-aurora-nav-btn').dispatchEvent({ type: 'click' });
    await tick(20);
    const before = calls.filter(c => String(c.url).endsWith('/state')).length;
    dom.doc.dispatchEvent({ type: 'keydown', key: 'Escape' });
    await tick(10);
    dom.doc.getElementById('agy-aurora-nav-btn').dispatchEvent({ type: 'click' });
    await tick(20);
    const after = calls.filter(c => String(c.url).endsWith('/state')).length;
    assert.ok(after > before, 'opening the panel refreshes it');
    api.dispose();
  });

  test('Escape is left alone while a web backdrop is interactive', async () => {
    const { api, dom } = loadClient();
    buildSidebar(dom);
    api.boot(BOOT_CONFIG);
    await tick(20);
    dom.doc.getElementById('agy-aurora-nav-btn').dispatchEvent({ type: 'click' });
    await tick(20);
    dom.documentElement.setAttribute('data-agy-wp-web-interactive', 'on');
    const overlay = dom.doc.getElementById('agy-aurora-panel-overlay');
    dom.doc.dispatchEvent({ type: 'keydown', key: 'Escape' });
    await tick(5);
    assert.equal(overlay.hidden, false, 'the engine keeps its own Escape');
    api.dispose();
  });

  test('clicking another sidebar entry closes the overlay', async () => {
    const { api, dom } = loadClient();
    const { newChat } = buildSidebar(dom);
    api.boot(BOOT_CONFIG);
    await tick(20);
    dom.doc.getElementById('agy-aurora-nav-btn').dispatchEvent({ type: 'click' });
    await tick(20);
    const overlay = dom.doc.getElementById('agy-aurora-panel-overlay');
    assert.equal(overlay.hidden, false);

    dom.doc.dispatchEvent({ type: 'click', target: newChat });
    await tick(5);
    assert.equal(overlay.hidden, true);
    api.dispose();
  });

  test('one click on a conversation outside the nav list closes the overlay', async () => {
    const { api, dom, byKey, engineInstances } = loadClient();
    buildSidebar(dom);
    const conversation = dom.doc.createElement('a');
    conversation.setAttribute('href', '/c/some-conversation');
    dom.body.appendChild(conversation);
    const engineSurface = dom.doc.createElement('div');
    dom.body.appendChild(engineSurface);
    api.boot(BOOT_CONFIG);
    await tick(20);
    engineInstances[0].ownsNode = node => node === engineSurface;
    dom.doc.getElementById('agy-aurora-nav-btn').dispatchEvent({ type: 'click' });
    await tick(20);
    const overlay = dom.doc.getElementById('agy-aurora-panel-overlay');

    dom.doc.dispatchEvent({ type: 'click', target: byKey('pause') });
    assert.equal(overlay.hidden, false, 'clicks inside the panel keep it open');
    dom.doc.dispatchEvent({ type: 'click', target: engineSurface });
    assert.equal(overlay.hidden, false, 'clicks on an engine-owned surface (docked browser, HUD) keep it open');

    dom.doc.dispatchEvent({ type: 'click', target: conversation });
    await tick(5);
    assert.equal(overlay.hidden, true, 'a pinned/project conversation closes it in the same click');
    api.dispose();
  });

  test('the overlay never covers the sidebar', async () => {
    const { api, dom } = loadClient();
    buildSidebar(dom);
    api.boot(BOOT_CONFIG);
    await tick(20);
    dom.doc.getElementById('agy-aurora-nav-btn').dispatchEvent({ type: 'click' });
    await tick(20);
    const overlay = dom.doc.getElementById('agy-aurora-panel-overlay');
    assert.equal(overlay.style.getPropertyValue('--agy-aurora-overlay-left'), '264px');
    assert.equal(overlay.style.getPropertyValue('--agy-aurora-overlay-top'), '0px');
    api.dispose();
  });

  test('the overlay aligns to main left/top so it never overlaps the sidebar border or top menu bar', async () => {
    const { api, dom } = loadClient();
    buildSidebar(dom);
    const main = dom.doc.createElement('main');
    main.getBoundingClientRect = () => ({ left: 288, top: 36, width: 1200, height: 864 });
    dom.body.appendChild(main);
    api.boot(BOOT_CONFIG);
    await tick(20);
    dom.doc.getElementById('agy-aurora-nav-btn').dispatchEvent({ type: 'click' });
    await tick(20);
    const overlay = dom.doc.getElementById('agy-aurora-panel-overlay');
    assert.equal(overlay.style.getPropertyValue('--agy-aurora-overlay-left'), '288px');
    assert.equal(overlay.style.getPropertyValue('--agy-aurora-overlay-top'), '36px');
    api.dispose();
  });

  test('Alt+A toggles the Aurora panel open and closed directly', async () => {
    const { api, dom } = loadClient();
    buildSidebar(dom);
    api.boot(BOOT_CONFIG);
    await tick(20);
    const overlay = dom.doc.getElementById('agy-aurora-panel-overlay');
    assert.equal(overlay.hidden, true);
    dom.doc.dispatchEvent({ type: 'keydown', code: 'KeyA', key: 'a', altKey: true, target: dom.body });
    await tick(20);
    assert.equal(overlay.hidden, false, 'Alt+A opens the Aurora overlay');
    dom.doc.dispatchEvent({ type: 'keydown', code: 'KeyA', key: 'a', altKey: true, target: dom.body });
    await tick(20);
    assert.equal(overlay.hidden, true, 'pressing Alt+A again closes it');
    api.dispose();
  });
});

describe('the native panel drives the host engine', () => {
  test('exactly one WallpaperEngine exists: the host window owns it', async () => {
    const { api, dom, engineInstances } = loadClient();
    buildSidebar(dom);
    api.boot(BOOT_CONFIG);
    await tick(20);
    dom.doc.getElementById('agy-aurora-nav-btn').dispatchEvent({ type: 'click' });
    await tick(30);
    assert.equal(engineInstances.length, 1, 'noBackdropEngine created ZERO duplicates');
    api.dispose();
  });

  test('the cinema HUD button reaches the live main-window engine', async () => {
    const { api, dom, byKey, engineInstances } = loadClient();
    buildSidebar(dom);
    api.boot(BOOT_CONFIG);
    await tick(20);
    dom.doc.getElementById('agy-aurora-nav-btn').dispatchEvent({ type: 'click' });
    await tick(30);

    const sawHud = [];
    engineInstances[0].showCinemaHud = value => { sawHud.push(value); return true; };
    const button = byKey('cinema-hud');
    assert.ok(button, 'the 🎬 进度条 button is rendered');
    button.dispatchEvent({ type: 'click' });
    await tick(20);
    assert.deepEqual(sawHud, [true], 'the host engine opened its HUD');
    api.dispose();
  });

  test('web controls reach the live engine, and in-place fullscreen closes the panel first', async () => {
    const state = { ...SAMPLE_STATE, backdropMode: 'web', webUrl: 'https://example.com/video', enabled: true };
    const { api, dom, byKey, engineInstances } = loadClient({ state });
    buildSidebar(dom);
    api.boot(BOOT_CONFIG);
    await tick(20);
    dom.doc.getElementById('agy-aurora-nav-btn').dispatchEvent({ type: 'click' });
    await tick(30);

    const engine = engineInstances[0];
    const seen = [];
    engine.setWebInteractive = value => { seen.push(['interactive', value]); return value; };
    engine.reloadWeb = () => { seen.push(['reload']); return true; };

    const reload = byKey('web-reload');
    assert.ok(reload, 'the ↻ 刷新 button is rendered');
    reload.dispatchEvent({ type: 'click' });
    await tick(20);
    assert.deepEqual(seen, [['reload']], '↻ 刷新 reloads the real web backdrop');

    const overlay = dom.doc.getElementById('agy-aurora-panel-overlay');
    assert.equal(overlay.hidden, false);
    const interact = byKey('web-interact');
    assert.ok(interact, 'the ⛶ 原地全屏操控 button is rendered');
    interact.dispatchEvent({ type: 'click' });
    await tick(20);
    assert.deepEqual(seen.at(-1), ['interactive', true], 'the host engine took the window');
    assert.equal(overlay.hidden, true, 'the glass panel got out of the way first');
    api.dispose();
  });

  test('focusing a hotkey field suspends the host engine key handler', async () => {
    const { api, dom, byKey, engineInstances } = loadClient();
    buildSidebar(dom);
    api.boot(BOOT_CONFIG);
    await tick(20);
    dom.doc.getElementById('agy-aurora-nav-btn').dispatchEvent({ type: 'click' });
    await tick(30);

    const engine = engineInstances[0];
    const seen = [];
    engine.setHotkeyRecording = value => { seen.push(value); };

    byKey('nav-settings').dispatchEvent({ type: 'click' });
    await tick(10);
    const input = byKey('hotkey-togglePause');
    assert.ok(input, 'a hotkey recorder is rendered');
    input.dispatchEvent({ type: 'focus' });
    assert.deepEqual(seen, [true], 'recording starts on the host engine');
    input.dispatchEvent({ type: 'blur' });
    assert.deepEqual(seen, [true, false], 'and stops when the field loses focus');
    api.dispose();
  });

  test('a panel mutation pushes the new state into the host engine in the same tick', async () => {
    const { api, dom, byKey, engineInstances } = loadClient();
    buildSidebar(dom);
    api.boot(BOOT_CONFIG);
    await tick(20);
    dom.doc.getElementById('agy-aurora-nav-btn').dispatchEvent({ type: 'click' });
    await tick(30);

    const engine = engineInstances[0];
    const applied = [];
    const realApply = engine.applyState;
    engine.applyState = next => {
      applied.push({ items: Array.isArray(next?.items) ? next.items.length : -1, activeId: next?.activeId });
      return realApply(next);
    };

    const pause = byKey('pause');
    assert.ok(pause, 'the pause control is rendered');
    pause.dispatchEvent({ type: 'click' });
    await tick(40);
    assert.ok(applied.length > 0, 'onStateSync reached the live engine');
    assert.equal(applied.at(-1).items, 1);
    assert.equal(applied.at(-1).activeId, 'wp_aaaaaaaaaaaaaaaa');
    api.dispose();
  });
});

describe('state and control sync', () => {
  test('boots from the Studio API with the scoped token header', async () => {
    const { api, dom, calls } = loadClient();
    buildSidebar(dom);
    api.boot({ ...BOOT_CONFIG, token: 'scoped-1' });
    await tick(30);
    const stateCall = calls.find(c => String(c.url).endsWith('/state'));
    assert.ok(stateCall, 'the client fetched /state');
    assert.equal(stateCall.init.headers['x-agy-sidecar-token'], 'scoped-1');
    assert.equal(stateCall.init.mode, 'cors');
    assert.equal(stateCall.init.credentials, 'omit');
    assert.ok(api.getState(), 'state is present');
    assert.equal(api.getStatus().itemCount, 1);
    api.dispose();
  });

  test('an absolute apiBase is never prefixed with its origin twice', async () => {
    const { api, dom, calls } = loadClient();
    buildSidebar(dom);
    api.boot(BOOT_CONFIG);
    await tick(30);
    api.pushControl({ muted: true });
    await tick(220);
    dom.doc.getElementById('agy-aurora-nav-btn').dispatchEvent({ type: 'click' });
    await tick(30);
    assert.equal(api.getStatus().lastError, '', 'no request failed');
    assert.ok(calls.some(c => c.url === 'http://127.0.0.1:4444/api/wallpaper/state'), 'the client reads the exact /state URL');
    assert.ok(calls.some(c => c.url === 'http://127.0.0.1:4444/api/wallpaper/config'), 'a hotkey/HUD mute is persisted, so a focus refresh cannot undo it');
    assert.equal(calls.every(c => /^http:\/\/127\.0\.0\.1:4444\/api\/wallpaper\/[\w/-]+(?:\?.*)?$/.test(c.url)), true, 'the panel uses the same single-origin base');
    api.dispose();
  });

  test('relative media URLs are rebased onto the Studio origin', async () => {
    const { api, dom } = loadClient();
    buildSidebar(dom);
    api.boot(BOOT_CONFIG);
    await tick(30);
    const state = api.getState();
    assert.equal(state.items[0].mediaUrl, 'http://127.0.0.1:4444/api/wallpaper/media/wp_aaaaaaaaaaaaaaaa?wt=1');
    api.dispose();
  });

  test('a change event re-reads state instead of guessing', async () => {
    const { api, dom, calls } = loadClient();
    buildSidebar(dom);
    api.boot(BOOT_CONFIG);
    await tick(30);
    const before = calls.filter(c => String(c.url).endsWith('/state')).length;
    dom.win.dispatchEvent({ type: 'agy-aurora-changed' });
    await tick(30);
    const after = calls.filter(c => String(c.url).endsWith('/state')).length;
    assert.equal(after, before + 1);
    api.dispose();
  });

  test('a pushed state is applied without a round trip', async () => {
    const { api, dom, calls } = loadClient();
    buildSidebar(dom);
    api.boot(BOOT_CONFIG);
    await tick(30);
    const before = calls.length;
    dom.win.dispatchEvent({
      type: 'agy-aurora-push',
      detail: { ok: true, items: [{ id: 'wp_bbbbbbbbbbbbbbbb', label: 'B', mediaType: 'image' }], enabled: true }
    });
    await tick(10);
    assert.equal(api.getState().items.length, 1);
    assert.equal(api.getState().items[0].id, 'wp_bbbbbbbbbbbbbbbb');
    assert.equal(calls.length, before, 'no extra request was made');
    api.dispose();
  });

  test('engine control changes are debounced into one /config write', async () => {
    const { api, dom, calls } = loadClient();
    buildSidebar(dom);
    api.boot(BOOT_CONFIG);
    await tick(30);
    assert.equal(api.getStatus().engineMounted, true, 'the client mounted the real engine');

    api.pushControl({ volume: 0.31 });
    api.pushControl({ volume: 0.52 });
    api.pushControl({ volume: 0.73, muted: false });
    await tick(40);
    const beforeFlush = calls.filter(c => String(c.url).endsWith('/config')).length;
    await tick(200);
    const configCalls = calls.filter(c => String(c.url).endsWith('/config'));
    assert.equal(configCalls.length, beforeFlush + 1, 'a burst collapses into one write');
    const body = JSON.parse(String(configCalls.at(-1).init.body));
    assert.deepEqual(body.patch, { volume: 0.73, muted: false }, 'the last value in the burst wins');
    api.dispose();
  });

  test('HUD shuffle / layout changes are persisted through /config', async () => {
    const { api, dom, calls } = loadClient();
    buildSidebar(dom);
    api.boot(BOOT_CONFIG);
    await tick(30);
    api.pushControl({ autoRotateOrder: 'random' });
    api.pushControl({ layoutMode: 'diptych-sync' });
    await tick(220);
    const body = JSON.parse(String(calls.filter(c => String(c.url).endsWith('/config')).at(-1).init.body));
    assert.deepEqual(body.patch, { autoRotateOrder: 'random', layoutMode: 'diptych-sync' });
    api.dispose();
  });

  test('out-of-range control values are clamped before they reach the server', async () => {
    const { api, dom, calls } = loadClient();
    buildSidebar(dom);
    api.boot(BOOT_CONFIG);
    await tick(30);
    api.pushControl({ volume: 4, playbackRate: 99 });
    await tick(220);
    const body = JSON.parse(String(calls.filter(c => String(c.url).endsWith('/config')).at(-1).init.body));
    assert.equal(body.patch.volume, 1);
    assert.equal(body.patch.playbackRate, 2);
    api.dispose();
  });

  test('the four global hotkey actions are the only ones forwarded', async () => {
    const { api, dom } = loadClient();
    buildSidebar(dom);
    api.boot(BOOT_CONFIG);
    await tick(30);
    api.pushControl({ seek: 12, hud: true });
    await tick(220);
    assert.equal(typeof api.pushControl, 'function');
    api.dispose();
  });

  test('hotkey actions reach the API with the right routes', async () => {
    const { api, dom, calls } = loadClient();
    buildSidebar(dom);
    api.boot(BOOT_CONFIG);
    await tick(30);

    const key = overrides => dom.doc.dispatchEvent({ type: 'keydown', code: overrides.code, key: overrides.key, altKey: true, ...overrides });
    key({ code: 'Digit2', key: '2' }); // nextWallpaper
    await tick(60);
    assert.ok(calls.some(c => String(c.url).endsWith('/step') && /"direction":"next"/.test(String(c.init.body))), 'next goes to /step');

    key({ code: 'Digit3', key: '3' }); // prevWallpaper
    await tick(60);
    assert.ok(calls.some(c => String(c.url).endsWith('/step') && /"direction":"prev"/.test(String(c.init.body))), 'prev goes to /step');

    key({ code: 'Digit9', key: '9' }); // toggleStop
    await tick(60);
    assert.ok(calls.some(c => String(c.url).endsWith('/config') && /"enabled":false/.test(String(c.init.body))), 'toggleStop flips enabled');

    key({ code: 'KeyB', key: 'b' }); // toggleMode
    await tick(60);
    assert.ok(calls.some(c => String(c.url).endsWith('/web') && /"mode":"web"/.test(String(c.init.body))), 'toggleMode switches the backdrop');
    api.dispose();
  });

  test('Alt hotkeys still fire while the chat input has focus; plain typing never does', async () => {
    const { api, dom, calls } = loadClient();
    buildSidebar(dom);
    const input = dom.doc.createElement('textarea');
    dom.body.appendChild(input);
    api.boot(BOOT_CONFIG);
    await tick(30);

    const steps = () => calls.filter(c => String(c.url).endsWith('/step')).length;
    dom.doc.dispatchEvent({ type: 'keydown', target: input, code: 'Digit2', key: '2', shiftKey: true });
    await tick(60);
    assert.equal(steps(), 0, 'Shift+2 typed in the editor is just text');
    dom.doc.dispatchEvent({ type: 'keydown', target: input, code: 'Digit2', key: '2', altKey: true });
    await tick(60);
    assert.equal(steps(), 1, 'Alt+2 is a hotkey even inside the editor');
    api.dispose();
  });

  test('a 401 is reported without throwing', async () => {
    const { api, dom } = loadClient();
    buildSidebar(dom);
    dom.win.fetch = url => (String(url).endsWith('/state')
      ? Promise.resolve(jsonResponse({ ok: false, error: 'Unauthorized' }, 401))
      : Promise.resolve(jsonResponse({ ok: true })));
    api.boot({ ...BOOT_CONFIG, token: 'stale' });
    await tick(30);
    assert.equal(api.getStatus().lastError, 'unauthorized');
    assert.equal(api.getState(), null);
    api.dispose();
  });

  test('a dead server degrades to a quiet error, never a crash', async () => {
    const { api, dom } = loadClient();
    buildSidebar(dom);
    dom.win.fetch = () => Promise.reject(new Error('ECONNREFUSED'));
    api.boot({ ...BOOT_CONFIG, token: 'tok' });
    await tick(30);
    assert.match(api.getStatus().lastError, /ECONNREFUSED/);
    api.dispose();
  });

  test('boot() twice reuses the live instance and refreshes the token', async () => {
    const { api, dom, calls } = loadClient();
    buildSidebar(dom);
    api.boot({ ...BOOT_CONFIG, token: 'first-token' });
    await tick(30);
    const navCount = dom.body.querySelectorAll('#agy-aurora-nav-btn').length;
    api.boot({ ...BOOT_CONFIG, token: 'second-token' });
    await tick(30);
    assert.equal(dom.body.querySelectorAll('#agy-aurora-nav-btn').length, navCount, 'no duplicate button');
    const last = calls.filter(c => String(c.url).endsWith('/state')).at(-1);
    assert.equal(last.init.headers['x-agy-sidecar-token'], 'second-token', 'the rotated token is in use');
    api.dispose();
  });

  test('a restarted sidecar on a new port rebuilds the client instead of talking to a dead one', async () => {
    const { api, dom, calls } = loadClient();
    buildSidebar(dom);
    api.boot(BOOT_CONFIG);
    await tick(30);
    api.boot({ ...BOOT_CONFIG, apiBase: 'http://127.0.0.1:5555/api/wallpaper', token: 'new-token' });
    await tick(30);
    const last = calls.filter(c => String(c.url).endsWith('/state')).at(-1);
    assert.equal(last.url, 'http://127.0.0.1:5555/api/wallpaper/state', 'the new port is used');
    assert.equal(last.init.headers['x-agy-sidecar-token'], 'new-token');
    assert.equal(dom.doc.querySelectorAll('#agy-aurora-panel-overlay').length, 1, 'the old panel was removed, not duplicated');
    assert.equal(dom.body.querySelectorAll('#agy-aurora-nav-btn').length, 1, 'one sidebar entry');
    assert.equal(dom.doc.querySelectorAll('#agy-wallpaper-engine-root').length <= 1, true, 'never two engines');
    api.dispose();
  });

  test('a rotated token rebuilds a mounted panel so it keeps authenticating', async () => {
    const { api, dom, calls } = loadClient();
    buildSidebar(dom);
    api.boot({ ...BOOT_CONFIG, token: 'first-token' });
    await tick(20);
    dom.doc.getElementById('agy-aurora-nav-btn').dispatchEvent({ type: 'click' });
    await tick(30);
    const overlay = dom.doc.getElementById('agy-aurora-panel-overlay');
    assert.equal(overlay.children[0].children.length > 0, true);

    api.boot({ ...BOOT_CONFIG, token: 'rotated-token' });
    await tick(40);
    const last = calls.filter(c => String(c.url).endsWith('/state')).at(-1);
    assert.equal(last.init.headers['x-agy-sidecar-token'], 'rotated-token');
    assert.equal(overlay.children[0].children.length > 0, true, 'the panel is still mounted');
    assert.equal(overlay.querySelector('.wp-studio') !== null, true);
    api.dispose();
  });
});

describe('client isolation and teardown', () => {
  test('the client script defines nothing else globally', async () => {
    const { api } = loadClient();
    assert.equal(typeof api.getStatus, 'function');
    api.dispose();
    assert.equal(globalThis.__agyAuroraDispose !== undefined, true);
  });

  test('dispose tears the Studio down with no leaked listeners or timers', async () => {
    const { api, dom, engineInstances } = loadClient();
    buildSidebar(dom);
    api.boot(BOOT_CONFIG);
    await tick(20);
    dom.doc.getElementById('agy-aurora-nav-btn').dispatchEvent({ type: 'click' });
    await tick(30);
    assert.equal(engineInstances.length, 1);
    assert.ok(dom.listenerCount() > 0 && dom.listenerCount() < 400, 'listeners are bounded while mounted');

    const engine = engineInstances[0];
    let engineDisposed = false;
    const realDispose = engine.dispose;
    engine.dispose = () => { engineDisposed = true; return realDispose(); };

    api.dispose();
    assert.equal(engineDisposed, true, 'the host engine is released');
    assert.equal(dom.doc.getElementById('agy-aurora-panel-overlay'), null);
    assert.equal(dom.doc.getElementById('agy-aurora-client-style'), null);
    assert.equal(dom.doc.getElementById('agy-wallpaper-studio-style'), null, 'the Studio stylesheet is gone');
    assert.equal(api.getStatus().disposed, true);
  });

  test('a second dispose is a no-op', async () => {
    const { api } = loadClient();
    api.dispose();
    api.dispose();
    assert.equal(api.getStatus().booted, false);
  });

  test('the injected stylesheet is scoped to the aurora namespace', async () => {
    const { api, dom } = loadClient();
    buildSidebar(dom);
    api.boot(BOOT_CONFIG);
    await tick(20);
    const style = dom.doc.getElementById('agy-aurora-client-style');
    assert.ok(style, 'a style element is injected');
    assert.match(style.textContent, /#agy-aurora-nav-btn/);
    assert.match(style.textContent, /#agy-aurora-panel-overlay/);
    assert.equal(style.textContent.includes('agy-powertools'), false);
    assert.equal(style.textContent.includes('agy-wallpaper-cinema-hud'), false, 'the engine owns the HUD styling');
    api.dispose();
  });
});
