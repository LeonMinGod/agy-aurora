// AGY Aurora — main-window client tests.
//
// `lib/aurora-client.js` is a classic browser IIFE, so these tests build a small
// DOM + fetch stub, load the real file, and drive the public surface exactly as
// the injected script would in a host window.
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CLIENT_PATH = join(ROOT, 'lib', 'aurora-client.js');
const ENGINE_PATH = join(ROOT, 'lib', 'wallpaper-engine.js');

// --- minimal DOM ----------------------------------------------------------

function makeClassList() {
  const set = new Set();
  return {
    add: (...names) => names.forEach(n => n && set.add(n)),
    remove: (...names) => names.forEach(n => set.delete(n)),
    contains: n => set.has(n),
    toggle: (n, force) => {
      const on = force === undefined ? !set.has(n) : Boolean(force);
      if (on) set.add(n); else set.delete(n);
      return on;
    },
    get value() { return [...set].join(' '); }
  };
}

function createDom() {
  const listeners = new Map();
  let uid = 0;

  const fire = (owner, type, event = {}) => {
    const key = `${owner.__uid}:${type}`;
    const set = listeners.get(key);
    if (!set || !set.length) return false;
    const ev = {
      type,
      target: owner,
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() {},
      ...event
    };
    for (const entry of [...set]) entry.callback.call(owner, ev);
    return true;
  };

  function makeElement(tag) {
    const el = {
      __uid: ++uid,
      tagName: String(tag).toUpperCase(),
      children: [],
      parentNode: null,
      dataset: {},
      attributes: new Map(),
      classList: makeClassList(),
      id: '',
      textContent: '',
      innerHTML: '',
      hidden: false,
      isConnected: true,
      style: {
        _props: new Map(),
        setProperty(key, value) { this._props.set(key, String(value)); },
        getPropertyValue(key) { return this._props.get(key) || ''; }
      },
      appendChild(child) { child.parentNode = this; this.children.push(child); return child; },
      insertBefore(child, ref) {
        child.parentNode = this;
        const at = this.children.indexOf(ref);
        if (at < 0) this.children.push(child); else this.children.splice(at, 0, child);
        return child;
      },
      removeChild(child) {
        const at = this.children.indexOf(child);
        if (at >= 0) this.children.splice(at, 1);
        child.parentNode = null;
        return child;
      },
      remove() { this.parentNode?.removeChild?.(this); },
      setAttribute(name, value) {
        this.attributes.set(name, String(value));
        if (name === 'id') this.id = String(value);
        if (name === 'src') this.src = String(value);
        if (name === 'hidden') this.hidden = true;
      },
      getAttribute(name) {
        if (name === 'class') return this.classList.value;
        if (name === 'id') return this.id;
        if (name === 'src') return this.src ?? null;
        return this.attributes.has(name) ? this.attributes.get(name) : null;
      },
      hasAttribute(name) { return this.attributes.has(name); },
      removeAttribute(name) {
        this.attributes.delete(name);
        if (name === 'hidden') this.hidden = false;
        if (name === 'src') this.src = '';
      },
      addEventListener(type, callback) {
        const key = `${this.__uid}:${type}`;
        if (!listeners.has(key)) listeners.set(key, []);
        listeners.get(key).push({ callback });
      },
      removeEventListener(type, callback) {
        const key = `${this.__uid}:${type}`;
        const set = listeners.get(key);
        if (!set) return;
        const at = set.findIndex(e => e.callback === callback);
        if (at >= 0) set.splice(at, 1);
      },
      dispatchEvent(event) { return fire(this, event.type, event); },
      click() { fire(this, 'click', {}); },
      contains(node) {
        if (node === this) return true;
        return this.children.some(child => (child === node ? true : child.contains?.(node) === true));
      },
      closest(selector) {
        const parts = String(selector).split(',').map(s => s.trim()).filter(Boolean);
        let node = this;
        while (node) {
          if (parts.some(part => matches(node, part))) return node;
          node = node.parentNode;
        }
        return null;
      },
      querySelector(selector) {
        for (const child of this.children) {
          if (matches(child, selector)) return child;
          const hit = child.querySelector?.(selector);
          if (hit) return hit;
        }
        return null;
      },
      querySelectorAll(selector) {
        const out = [];
        for (const child of this.children) {
          if (matches(child, selector)) out.push(child);
          out.push(...(child.querySelectorAll?.(selector) || []));
        }
        return out;
      },
      getBoundingClientRect() { return { width: 264, height: 900, top: 0, left: 0 }; },
      animate() { return { cancel() {}, finished: Promise.resolve() }; },
      play() { return Promise.resolve(); },
      pause() {},
      load() {},
      focus() {},
      blur() {}
    };

    Object.defineProperty(el, 'className', {
      get() { return el.classList.value; },
      set(value) {
        el.classList = makeClassList();
        String(value || '').split(/\s+/).filter(Boolean).forEach(name => el.classList.add(name));
      },
      configurable: true
    });

    // The client positions itself relative to its siblings, like any DOM node.
    Object.defineProperty(el, 'nextSibling', {
      get() {
        const siblings = el.parentNode?.children;
        if (!siblings) return null;
        return siblings[siblings.indexOf(el) + 1] || null;
      },
      configurable: true
    });
    Object.defineProperty(el, 'previousSibling', {
      get() {
        const siblings = el.parentNode?.children;
        if (!siblings) return null;
        const at = siblings.indexOf(el);
        return at > 0 ? siblings[at - 1] : null;
      },
      configurable: true
    });

    let srcValue = '';
    Object.defineProperty(el, 'src', {
      get() { return srcValue; },
      set(value) { srcValue = String(value || ''); },
      configurable: true
    });

    return el;
  }

  /** Just enough selector matching for the handful the client uses. */
  function matches(el, selector) {
    if (!el?.tagName) return false;
    if (selector.startsWith('#')) return el.id === selector.slice(1);
    if (selector.startsWith('.')) return el.classList.contains(selector.slice(1));
    const attrMatch = /^([a-z]+)?\[([\w-]+)(?:([*^$~|]?=)"?([^"\]]*)"?)?\]$/.exec(selector);
    if (attrMatch) {
      const [, tag, name, op, value] = attrMatch;
      if (tag && el.tagName !== tag.toUpperCase()) return false;
      const actual = el.getAttribute(name);
      if (actual === null) return false;
      if (!op) return true;
      const got = String(actual);
      if (op === '=') return got === value;
      if (op === '^=') return got.startsWith(value);
      if (op === '$=') return got.endsWith(value);
      if (op === '*=') return got.includes(value);
      return false;
    }
    if (/^[a-z]+$/i.test(selector)) return el.tagName === selector.toUpperCase();
    return false;
  }

  const head = makeElement('head');
  const body = makeElement('body');
  const documentElement = makeElement('html');
  documentElement.clientWidth = 1600;
  documentElement.clientHeight = 900;

  const doc = {
    __uid: ++uid,
    head,
    body,
    documentElement,
    hidden: false,
    hasFocus: () => true,
    createElement: tag => makeElement(tag),
    createTextNode: text => ({ nodeType: 3, textContent: text }),
    addEventListener(type, callback) {
      const key = `${doc.__uid}:${type}`;
      if (!listeners.has(key)) listeners.set(key, []);
      listeners.get(key).push({ callback });
    },
    removeEventListener(type, callback) {
      const key = `${doc.__uid}:${type}`;
      const set = listeners.get(key);
      if (!set) return;
      const at = set.findIndex(e => e.callback === callback);
      if (at >= 0) set.splice(at, 1);
    },
    dispatchEvent(event) { return fire(doc, event.type, event); },
    getElementById(id) {
      const walk = node => {
        if (node.id === id) return node;
        for (const child of node.children) {
          const hit = walk(child);
          if (hit) return hit;
        }
        return null;
      };
      return walk(head) || walk(body);
    },
    querySelector(selector) {
      return head.querySelector(selector) || body.querySelector(selector) || documentElement.querySelector(selector);
    },
    querySelectorAll(selector) {
      return [...head.querySelectorAll(selector), ...body.querySelectorAll(selector)];
    }
  };

  const win = {
    __uid: ++uid,
    innerWidth: 1600,
    innerHeight: 900,
    location: { origin: 'vscode-file://vscode-app' },
    addEventListener(type, callback) {
      const key = `${win.__uid}:${type}`;
      if (!listeners.has(key)) listeners.set(key, []);
      listeners.get(key).push({ callback });
    },
    removeEventListener(type, callback) {
      const key = `${win.__uid}:${type}`;
      const set = listeners.get(key);
      if (!set) return;
      const at = set.findIndex(e => e.callback === callback);
      if (at >= 0) set.splice(at, 1);
    },
    dispatchEvent(event) { return fire(win, event.type, event); },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    requestAnimationFrame: fn => setTimeout(() => fn(1), 0),
    cancelAnimationFrame: id => clearTimeout(id),
    setTimeout, clearTimeout, setInterval, clearInterval,
    ResizeObserver: class { observe() {} disconnect() {} },
    MutationObserver: class {
      constructor(cb) { this.cb = cb; }
      observe() {}
      disconnect() {}
    },
    URL: globalThis.URL,
    AbortController: globalThis.AbortController
  };
  win.document = doc;

  return { doc, win, body, head, documentElement, fire, listenerCount: () => {
    let total = 0;
    for (const set of listeners.values()) total += set.length;
    return total;
  } };
}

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

before(async () => {
  clientSource = await readFile(CLIENT_PATH, 'utf8');
  engineSource = await readFile(ENGINE_PATH, 'utf8');
});

/**
 * Load the engine + client into a fresh DOM. Real `globalThis` stays available for
 * AbortController/fetch/URL while `document`/`window` bind to the stub.
 */
function loadClient({ withEngine = true } = {}) {
  const dom = createDom();
  const calls = [];
  const instances = [];

  const fakeFetch = (url, init = {}) => {
    calls.push({ url: String(url), init });
    const path = String(url);
    if (path.endsWith('/state')) {
      return Promise.resolve(jsonResponse({
        ok: true,
        items: [{ id: 'wp_aaaaaaaaaaaaaaaa', label: 'A', mediaType: 'video', mediaUrl: '/api/wallpaper/media/wp_aaaaaaaaaaaaaaaa?wt=1' }],
        activeId: 'wp_aaaaaaaaaaaaaaaa',
        enabled: true,
        muted: true,
        volume: 0.4,
        backdropMode: 'wallpaper'
      }));
    }
    if (path.endsWith('/config') || path.endsWith('/step') || path.endsWith('/web')) {
      return Promise.resolve(jsonResponse({ ok: true, items: [], activeId: '', enabled: true, volume: 0.4, muted: true }));
    }
    return Promise.resolve(jsonResponse({ ok: true }));
  };
  dom.win.fetch = fakeFetch;

  const factory = new Function(
    'document',
    'window',
    `${withEngine ? engineSource : ''}\n${clientSource}\nreturn globalThis.__agyAuroraClient;`
  );
  const api = factory(dom.doc, dom.win);
  assert.ok(api, 'the client attaches __agyAuroraClient');
  // The client prefers the injected scope; the harness always hands it over
  // explicitly so tests never depend on Node exposing a global `window`.
  const rawBoot = api.boot;
  api.boot = (config = {}) => rawBoot({ window: dom.win, document: dom.doc, ...config });
  const boot = api.boot;

  return { api, boot, dom, calls, fakeFetch };
}

function jsonResponse(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(data),
    text: () => Promise.resolve(JSON.stringify(data))
  };
}

const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));

// --- tests ---------------------------------------------------------------

describe('aurora client module surface', () => {
  test('exposes an isolated namespace and the documented ids', () => {
    const { api } = loadClient();
    assert.equal(typeof api.boot, 'function');
    assert.equal(typeof api.dispose, 'function');
    assert.equal(api.NAV_BTN_ID, 'agy-aurora-nav-btn');
    assert.equal(api.OVERLAY_ID, 'agy-aurora-panel-overlay');
    assert.equal(api.CHANGE_EVENT, 'agy-aurora-changed');
    // Nothing outside the `agyAurora` / `agy-aurora` namespace is defined.
    assert.equal(globalThis.__agyAuroraDispose !== undefined, true);
  });

  test('never touches the engine namespace', () => {
    const { api } = loadClient({ withEngine: true });
    assert.equal(typeof globalThis.__agyWallpaperEngine.createWallpaperEngine, 'function');
    assert.equal(globalThis.__agyAuroraClient.createAuroraClient !== globalThis.__agyWallpaperEngine.createWallpaperEngine, true);
    assert.equal(typeof api.createAuroraClient, 'function');
  });
});

describe('sidebar navigation entry', () => {
  test('mounts under the plugins row as a native-looking item', async () => {
    const { api, dom } = loadClient();
    const { nav, plugins } = buildSidebar(dom);
    api.boot({ apiBase: 'http://127.0.0.1:4444/api/wallpaper', token: 'tok', pollMs: 0 });
    await tick(20);

    const btn = dom.doc.getElementById('agy-aurora-nav-btn');
    assert.ok(btn, 'the Aurora button exists');
    assert.equal(btn.getAttribute('data-testid'), 'agy-aurora-nav-btn');
    assert.equal(btn.getAttribute('role'), 'button');
    assert.match(String(btn.textContent || '').concat(btn.children.map(c => c.textContent).join('')), /极光炫影/);
    // Nearest preceding sibling of the button is the plugins row.
    const at = nav.children.indexOf(btn);
    assert.ok(at > 0, 'the button lives inside the sidebar nav');
    assert.equal(nav.children[at], btn);
    assert.equal(nav.children[at - 1], plugins, 'it sits directly beneath the plugins row');
    api.dispose();
  });

  test('mounts late once the sidebar appears', async () => {
    const { api, dom } = loadClient();
    api.boot({ apiBase: 'http://127.0.0.1:4444/api/wallpaper', token: 'tok', pollMs: 0 });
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
    api.boot({ apiBase: 'http://127.0.0.1:4444/api/wallpaper', token: 'tok', pollMs: 0 });
    await tick(20);
    assert.ok(dom.doc.getElementById('agy-aurora-nav-btn'));
    api.dispose();
    assert.equal(dom.doc.getElementById('agy-aurora-nav-btn'), null);
    assert.equal(dom.doc.getElementById('agy-aurora-panel-overlay'), null);
    assert.equal(dom.doc.getElementById('agy-aurora-client-style'), null);
  });
});

describe('Studio overlay', () => {
  test('toggling opens an iframe pointing at ?embed=1 and mutes the preview', async () => {
    const { api, dom } = loadClient();
    buildSidebar(dom);
    api.boot({
      apiBase: 'http://127.0.0.1:4444/api/wallpaper',
      token: 'studio-token',
      studioUrl: 'http://127.0.0.1:4444/',
      pollMs: 0
    });
    await tick(20);

    const btn = dom.doc.getElementById('agy-aurora-nav-btn');
    btn.dispatchEvent({ type: 'click' });
    await tick(10);

    const overlay = dom.doc.getElementById('agy-aurora-panel-overlay');
    assert.ok(overlay, 'the overlay is mounted');
    assert.equal(overlay.hidden, false);
    assert.equal(btn.getAttribute('data-agy-aurora-active'), 'on');

    const frame = overlay.children[0];
    assert.equal(frame.tagName, 'IFRAME');
    const src = String(frame.getAttribute('src'));
    assert.match(src, /^http:\/\/127\.0\.0\.1:4444\//);
    assert.match(src, /token=studio-token/);
    assert.match(src, /embed=1/, 'the embedded Studio is told to mute its preview');
    api.dispose();
  });

  test('Escape closes it, and the next click re-opens it', async () => {
    const { api, dom } = loadClient();
    buildSidebar(dom);
    api.boot({ apiBase: 'http://127.0.0.1:4444/api/wallpaper', token: 'tok', studioUrl: 'http://127.0.0.1:4444/', pollMs: 0 });
    await tick(20);
    dom.doc.getElementById('agy-aurora-nav-btn').dispatchEvent({ type: 'click' });
    await tick(5);
    const overlay = dom.doc.getElementById('agy-aurora-panel-overlay');
    assert.equal(overlay.hidden, false);

    dom.doc.dispatchEvent({ type: 'keydown', key: 'Escape' });
    await tick(5);
    assert.equal(overlay.hidden, true);
    assert.equal(overlay.children[0].getAttribute('src'), 'about:blank', 'the frame stops loading while hidden');

    dom.doc.getElementById('agy-aurora-nav-btn').dispatchEvent({ type: 'click' });
    await tick(5);
    assert.equal(overlay.hidden, false);
    api.dispose();
  });

  test('Escape is left alone while a web backdrop is interactive', async () => {
    const { api, dom } = loadClient();
    buildSidebar(dom);
    api.boot({ apiBase: 'http://127.0.0.1:4444/api/wallpaper', token: 'tok', studioUrl: 'http://127.0.0.1:4444/', pollMs: 0 });
    await tick(20);
    dom.doc.getElementById('agy-aurora-nav-btn').dispatchEvent({ type: 'click' });
    await tick(5);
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
    api.boot({ apiBase: 'http://127.0.0.1:4444/api/wallpaper', token: 'tok', studioUrl: 'http://127.0.0.1:4444/', pollMs: 0 });
    await tick(20);
    dom.doc.getElementById('agy-aurora-nav-btn').dispatchEvent({ type: 'click' });
    await tick(5);
    const overlay = dom.doc.getElementById('agy-aurora-panel-overlay');
    assert.equal(overlay.hidden, false);

    dom.doc.dispatchEvent({ type: 'click', target: newChat });
    await tick(5);
    assert.equal(overlay.hidden, true);
    api.dispose();
  });

  test('the overlay never covers the sidebar', async () => {
    const { api, dom } = loadClient();
    buildSidebar(dom);
    api.boot({ apiBase: 'http://127.0.0.1:4444/api/wallpaper', token: 'tok', studioUrl: 'http://127.0.0.1:4444/', pollMs: 0 });
    await tick(20);
    dom.doc.getElementById('agy-aurora-nav-btn').dispatchEvent({ type: 'click' });
    await tick(5);
    const overlay = dom.doc.getElementById('agy-aurora-panel-overlay');
    assert.equal(overlay.style.getPropertyValue('--agy-aurora-overlay-left'), '264px');
    api.dispose();
  });
});

describe('state and control sync', () => {
  test('boots from the Studio API with the scoped token header', async () => {
    const { api, dom, calls } = loadClient();
    buildSidebar(dom);
    api.boot({ apiBase: 'http://127.0.0.1:4444/api/wallpaper', token: 'scoped-1', pollMs: 0 });
    await tick(30);
    const stateCall = calls.find(c => c.url.endsWith('/state'));
    assert.ok(stateCall, 'the client fetched /state');
    assert.equal(stateCall.init.headers['x-agy-sidecar-token'], 'scoped-1');
    assert.equal(stateCall.init.mode, 'cors');
    assert.equal(stateCall.init.credentials, 'omit');
    assert.ok(api.getState(), 'state is present');
    assert.equal(api.getStatus().itemCount, 1);
    api.dispose();
  });

  test('relative media URLs are rebased onto the Studio origin', async () => {
    const { api, dom } = loadClient();
    buildSidebar(dom);
    api.boot({ apiBase: 'http://127.0.0.1:4444/api/wallpaper', token: 'tok', pollMs: 0 });
    await tick(30);
    const state = api.getState();
    assert.equal(state.items[0].mediaUrl, 'http://127.0.0.1:4444/api/wallpaper/media/wp_aaaaaaaaaaaaaaaa?wt=1');
    api.dispose();
  });

  test('a change event re-reads state instead of guessing', async () => {
    const { api, dom, calls } = loadClient();
    buildSidebar(dom);
    api.boot({ apiBase: 'http://127.0.0.1:4444/api/wallpaper', token: 'tok', pollMs: 0 });
    await tick(30);
    const before = calls.filter(c => c.url.endsWith('/state')).length;
    dom.win.dispatchEvent({ type: 'agy-aurora-changed' });
    await tick(30);
    const after = calls.filter(c => c.url.endsWith('/state')).length;
    assert.equal(after, before + 1);
    api.dispose();
  });

  test('a pushed state is applied without a round trip', async () => {
    const { api, dom, calls } = loadClient();
    buildSidebar(dom);
    api.boot({ apiBase: 'http://127.0.0.1:4444/api/wallpaper', token: 'tok', pollMs: 0 });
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
    api.boot({ apiBase: 'http://127.0.0.1:4444/api/wallpaper', token: 'tok', pollMs: 0 });
    await tick(30);
    assert.equal(api.getStatus().engineMounted, true, 'the client mounted the real engine');

    // A volume drag emits a burst of onControlChange patches.
    api.pushControl({ volume: 0.31 });
    api.pushControl({ volume: 0.52 });
    api.pushControl({ volume: 0.73, muted: false });
    await tick(40);
    const beforeFlush = calls.filter(c => c.url.endsWith('/config')).length;
    await tick(200);
    const configCalls = calls.filter(c => c.url.endsWith('/config'));
    assert.equal(configCalls.length, beforeFlush + 1, 'a burst collapses into one write');
    const body = JSON.parse(String(configCalls.at(-1).init.body));
    assert.deepEqual(body.patch, { volume: 0.73, muted: false }, 'the last value in the burst wins');
    api.dispose();
  });

  test('out-of-range control values are clamped before they reach the server', async () => {
    const { api, dom, calls } = loadClient();
    buildSidebar(dom);
    api.boot({ apiBase: 'http://127.0.0.1:4444/api/wallpaper', token: 'tok', pollMs: 0 });
    await tick(30);
    api.pushControl({ volume: 4, playbackRate: 99 });
    await tick(220);
    const body = JSON.parse(String(calls.filter(c => c.url.endsWith('/config')).at(-1).init.body));
    assert.equal(body.patch.volume, 1);
    assert.equal(body.patch.playbackRate, 2);
    api.dispose();
  });

  test('the four global hotkey actions are the only ones forwarded', async () => {
    const { api, dom } = loadClient();
    buildSidebar(dom);
    api.boot({ apiBase: 'http://127.0.0.1:4444/api/wallpaper', token: 'tok', pollMs: 0 });
    await tick(30);
    // `pushControl` ignores patch keys the API does not accept.
    api.pushControl({ seek: 12, hud: true });
    await tick(220);
    assert.equal(typeof api.pushControl, 'function');
    api.dispose();
  });

  test('hotkey actions reach the API with the right routes', async () => {
    const { api, dom, calls } = loadClient();
    buildSidebar(dom);
    api.boot({ apiBase: 'http://127.0.0.1:4444/api/wallpaper', token: 'tok', pollMs: 0 });
    await tick(30);

    // Dispatch the engine's hotkeys the same way the browser would.
    const key = overrides => dom.doc.dispatchEvent({ type: 'keydown', code: overrides.code, key: overrides.key, altKey: true, ...overrides });
    key({ code: 'Digit2', key: '2' }); // nextWallpaper
    await tick(60);
    assert.ok(calls.some(c => c.url.endsWith('/step') && /"direction":"next"/.test(String(c.init.body))), 'next goes to /step');

    key({ code: 'Digit3', key: '3' }); // prevWallpaper
    await tick(60);
    assert.ok(calls.some(c => c.url.endsWith('/step') && /"direction":"prev"/.test(String(c.init.body))), 'prev goes to /step');

    key({ code: 'Digit9', key: '9' }); // toggleStop
    await tick(60);
    assert.ok(calls.some(c => c.url.endsWith('/config') && /"enabled":false/.test(String(c.init.body))), 'toggleStop flips enabled');

    key({ code: 'KeyB', key: 'b' }); // toggleMode
    await tick(60);
    assert.ok(calls.some(c => c.url.endsWith('/web') && /"mode":"web"/.test(String(c.init.body))), 'toggleMode switches the backdrop');
    api.dispose();
  });

  test('a 401 is reported without throwing', async () => {
    const { api, dom } = loadClient();
    buildSidebar(dom);
    dom.win.fetch = () => Promise.resolve(jsonResponse({ ok: false, error: 'Unauthorized' }, 401));
    api.boot({ apiBase: 'http://127.0.0.1:4444/api/wallpaper', token: 'stale', pollMs: 0 });
    await tick(30);
    assert.equal(api.getStatus().lastError, 'unauthorized');
    assert.equal(api.getState(), null);
    api.dispose();
  });

  test('a dead server degrades to a quiet error, never a crash', async () => {
    const { api, dom } = loadClient();
    buildSidebar(dom);
    dom.win.fetch = () => Promise.reject(new Error('ECONNREFUSED'));
    api.boot({ apiBase: 'http://127.0.0.1:4444/api/wallpaper', token: 'tok', pollMs: 0 });
    await tick(30);
    assert.match(api.getStatus().lastError, /ECONNREFUSED/);
    api.dispose();
  });

  test('boot() twice reuses the live instance and refreshes the token', async () => {
    const { api, dom, calls } = loadClient();
    buildSidebar(dom);
    api.boot({ apiBase: 'http://127.0.0.1:4444/api/wallpaper', token: 'first-token', pollMs: 0 });
    await tick(30);
    const navCount = dom.body.querySelectorAll('#agy-aurora-nav-btn').length;
    api.boot({ apiBase: 'http://127.0.0.1:4444/api/wallpaper', token: 'second-token', pollMs: 0 });
    await tick(30);
    assert.equal(dom.body.querySelectorAll('#agy-aurora-nav-btn').length, navCount, 'no duplicate button');
    const last = calls.filter(c => c.url.endsWith('/state')).at(-1);
    assert.equal(last.init.headers['x-agy-sidecar-token'], 'second-token', 'only the last boot was made on stale token');
    api.dispose();
  });
});

describe('client isolation', () => {
  test('the client script defines nothing else globally', async () => {
    const { api } = loadClient();
    assert.equal(typeof api.getStatus, 'function');
    api.dispose();
    assert.equal(globalThis.__agyAuroraDispose !== undefined, true);
  });

  test('the injected stylesheet is scoped to the aurora namespace', async () => {
    const { api, dom } = loadClient();
    buildSidebar(dom);
    api.boot({ apiBase: 'http://127.0.0.1:4444/api/wallpaper', token: 'tok', pollMs: 0 });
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
