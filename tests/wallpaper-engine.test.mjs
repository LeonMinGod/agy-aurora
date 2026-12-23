// AGY Aurora — engine tests.
// The engine is a classic browser script that attaches to `globalThis`, so these
// tests build a minimal DOM stub, load the real file, and drive it.
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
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
    get value() { return [...set].join(' '); },
  };
}

function makeStyle() {
  const props = new Map();
  return {
    setProperty: (k, v) => props.set(k, String(v)),
    getPropertyValue: k => props.get(k) || '',
    removeProperty: k => props.delete(k),
    _props: props,
  };
}

function createDom() {
  const listeners = new Map();
  let uid = 0;

  const fire = (target, type, event = {}) => {
    const key = `${target.__uid}:${type}`;
    const set = listeners.get(key);
    if (!set || !set.length) return false;
    const ev = {
      type,
      target,
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() {},
      ...event,
    };
    for (const entry of [...set]) entry.callback.call(target, ev);
    return true;
  };

  function makeElement(tag) {
    const el = {
      __uid: ++uid,
      tagName: String(tag).toUpperCase(),
      children: [],
      parentNode: null,
      style: makeStyle(),
      dataset: {},
      attributes: new Map(),
      classList: makeClassList(),
      id: '',
      textContent: '',
      alt: '',
      type: '',
      value: '',
      isContentEditable: false,
      hidden: false,
      complete: true,
      naturalWidth: 1920,
      naturalHeight: 1080,
      videoWidth: 1920,
      videoHeight: 1080,
      duration: 30,
      currentTime: 0,
      readyState: 4,
      paused: true,
      ended: false,
      muted: true,
      volume: 1,
      playbackRate: 1,
      loop: false,
      playsInline: false,
      preload: '',
      crossOrigin: null,

      appendChild(child) { child.parentNode = this; this.children.push(child); return child; },
      prepend(child) { child.parentNode = this; this.children.unshift(child); return child; },
      insertBefore(child, ref) {
        child.parentNode = this;
        const at = this.children.indexOf(ref);
        if (at < 0) this.children.push(child); else this.children.splice(at, 0, child);
        return child;
      },
      replaceChildren(...nodes) {
        this.children.forEach(c => { c.parentNode = null; });
        this.children = [];
        nodes.forEach(n => this.appendChild(n));
      },
      removeChild(child) {
        const at = this.children.indexOf(child);
        if (at >= 0) this.children.splice(at, 1);
        child.parentNode = null;
        return child;
      },
      remove() { this.parentNode?.removeChild?.(this); },
      setAttribute(name, value) { this.attributes.set(name, String(value)); },
      getAttribute(name) {
        if (name === 'class') return this.classList.value;
        if (name === 'id') return this.id;
        return this.attributes.has(name) ? this.attributes.get(name) : null;
      },
      hasAttribute(name) { return this.attributes.has(name); },
      removeAttribute(name) {
        this.attributes.delete(name);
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
      querySelector() { return null; },
      querySelectorAll() { return []; },
      closest() { return null; },
      focus() {}, blur() {},
      click() { fire(this, 'click', {}); },
      getBoundingClientRect() { return { x: 0, y: 0, width: 320, height: 180, top: 0, left: 0, right: 320, bottom: 180 }; },
      animate() { return { cancel() {}, finished: Promise.resolve() }; },
      play() { this.paused = false; fire(this, 'play', {}); return Promise.resolve(); },
      pause() { this.paused = true; fire(this, 'pause', {}); },
      load() {},
      decode() { return Promise.resolve(); },
      getContext: () => null,
      toDataURL: () => '',
    };

    Object.defineProperty(el, 'className', {
      get() { return el.classList.value; },
      set(value) {
        el.classList = makeClassList();
        String(value || '').split(/\s+/).filter(Boolean).forEach(n => el.classList.add(n));
      },
      configurable: true,
    });

    let srcValue = '';
    Object.defineProperty(el, 'src', {
      get() { return srcValue; },
      set(value) {
        srcValue = String(value || '');
        if (!srcValue || srcValue === 'about:blank') return;
        queueMicrotask(() => {
          fire(el, el.tagName === 'VIDEO' ? 'loadeddata' : 'load', {});
          fire(el, el.tagName === 'VIDEO' ? 'canplay' : 'load', {});
        });
      },
      configurable: true,
    });

    return el;
  }

  const head = makeElement('head');
  const body = makeElement('body');
  const documentElement = makeElement('html');
  documentElement.clientWidth = 1600;
  documentElement.clientHeight = 900;

  // Shared listener registry so `doc`/`win` dispatch exactly like elements.
  function addListenerOn(owner, type, callback) {
    const key = `${owner.__uid}:${type}`;
    if (!listeners.has(key)) listeners.set(key, []);
    listeners.get(key).push({ callback });
  }

  function removeListenerOn(owner, type, callback) {
    const key = `${owner.__uid}:${type}`;
    const set = listeners.get(key);
    if (!set) return;
    const at = set.findIndex(e => e.callback === callback);
    if (at >= 0) set.splice(at, 1);
  }

  const doc = {
    __uid: ++uid,
    head,
    body,
    documentElement,
    hidden: false,
    hasFocus: () => true,
    createElement: tag => makeElement(tag),
    createTextNode: text => ({ nodeType: 3, textContent: text }),
    addEventListener(type, callback) { addListenerOn(doc, type, callback); },
    removeEventListener(type, callback) { removeListenerOn(doc, type, callback); },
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
      return walk(body) || walk(head);
    },
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };

  const win = {
    __uid: ++uid,
    innerWidth: 1600,
    innerHeight: 900,
    devicePixelRatio: 1,
    URL: globalThis.URL,
    document: doc,
    addEventListener(type, callback) { addListenerOn(win, type, callback); },
    removeEventListener(type, callback) { removeListenerOn(win, type, callback); },
    dispatchEvent(event) { return fire(win, event.type, event); },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    requestAnimationFrame: fn => setTimeout(() => fn(1), 0),
    cancelAnimationFrame: id => clearTimeout(id),
    setTimeout, clearTimeout, setInterval, clearInterval,
    ResizeObserver: class {
      constructor(cb) { this.cb = cb; }
      observe() {}
      disconnect() {}
    },
  };

  const dispatchTo = (scope, type, event) => fire(scope === 'win' ? win : doc, type, event);
  // Trusted-event path in a real browser: ONE event object visits window then document
  // listeners, with a microtask checkpoint after every listener callback.
  const dispatchNative = async (type, event = {}) => {
    const ev = { type, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, ...event };
    for (const target of [win, doc]) {
      for (const entry of [...(listeners.get(`${target.__uid}:${type}`) || [])]) {
        entry.callback.call(target, ev);
        await Promise.resolve();
      }
    }
    return ev;
  };
  const listenerCount = () => {
    let total = 0;
    for (const set of listeners.values()) total += set.length;
    return total;
  };

  return { doc, win, body, head, documentElement, dispatchTo, dispatchNative, listenerCount };
}

async function loadEngine() {
  const source = await readFile(ENGINE_PATH, 'utf8');
  const dom = createDom();
  // Run the classic script inline so real globals (AbortController, URL, …) stay
  // available, while `document`/`window` are bound to the DOM stub.
  const factory = new Function(
    'document',
    'window',
    `${source}\nreturn globalThis.__agyWallpaperEngine;`
  );
  const api = factory(dom.doc, dom.win);
  assert.ok(api, 'engine attaches __agyWallpaperEngine to the global scope');
  return { api, dom };
}

// --- fixtures -------------------------------------------------------------

const portraitItem = {
  id: 'wp_aaaaaaaaaaaaaaaa',
  label: 'Portrait clip',
  mediaType: 'video',
  mimeType: 'video/mp4',
  ext: 'mp4',
  orientation: 'portrait',
  width: 1080,
  height: 1920,
  hasPoster: true,
  mediaUrl: 'http://127.0.0.1:4321/api/wallpaper/media/wp_aaaaaaaaaaaaaaaa?wt=t',
  posterUrl: 'http://127.0.0.1:4321/api/wallpaper/poster/wp_aaaaaaaaaaaaaaaa?wt=p',
};

const landscapeItem = {
  id: 'wp_bbbbbbbbbbbbbbbb',
  label: 'Landscape clip',
  mediaType: 'video',
  mimeType: 'video/mp4',
  ext: 'mp4',
  orientation: 'landscape',
  width: 1920,
  height: 1080,
  hasPoster: true,
  mediaUrl: 'http://127.0.0.1:4321/api/wallpaper/media/wp_bbbbbbbbbbbbbbbb?wt=t',
  posterUrl: 'http://127.0.0.1:4321/api/wallpaper/poster/wp_bbbbbbbbbbbbbbbb?wt=p',
};

let engine;

before(async () => {
  engine = await loadEngine();
});

// --- pure helpers ---------------------------------------------------------

describe('engine layout helpers', () => {
  test('resolveEffectiveLayout supports all 7 layout modes', () => {
    const { resolveEffectiveLayout } = engine.api;

    for (const mode of ['cover', 'contain', 'blur-wings', 'tile-x', 'diptych-sync', 'triptych-sync']) {
      assert.equal(resolveEffectiveLayout({ layoutMode: mode }, 1600, 900, landscapeItem), mode, mode);
    }
    // Plus 'auto' as the 7th selectable mode in the Studio UI.
    assert.ok(['cover', 'diptych-sync', 'triptych-sync'].includes(
      resolveEffectiveLayout({ layoutMode: 'auto' }, 1600, 900, portraitItem)
    ));
    // Retired triptych-multi gracefully falls back to smart auto.
    assert.equal(resolveEffectiveLayout({ layoutMode: 'triptych-multi' }, 1600, 900, portraitItem), 'triptych-sync');
  });

  test('auto layout smartly picks cover, dual sync, or 3-panel sync from aspect ratio', () => {
    const { resolveEffectiveLayout } = engine.api;
    const portrait3x4 = { ...portraitItem, mediaType: 'image', width: 4249, height: 5709 };
    const portrait4x5 = { ...portraitItem, mediaType: 'image', width: 1080, height: 1350 };

    // Tall 9:16 portrait on wide 16:9 / 16:10 -> 3-panel sync.
    assert.equal(resolveEffectiveLayout({ layoutMode: 'auto' }, 1600, 900, portraitItem), 'triptych-sync');
    assert.equal(resolveEffectiveLayout({ layoutMode: 'auto' }, 1440, 900, portraitItem), 'triptych-sync');
    // 3:4 & 4:5 portrait photos on standard 16:9 / 16:10 -> dual sync (not over-cropped into 3 strips).
    assert.equal(resolveEffectiveLayout({ layoutMode: 'auto' }, 1920, 1080, portrait3x4), 'diptych-sync');
    assert.equal(resolveEffectiveLayout({ layoutMode: 'auto' }, 1440, 900, portrait3x4), 'diptych-sync');
    assert.equal(resolveEffectiveLayout({ layoutMode: 'auto' }, 1920, 1080, portrait4x5), 'diptych-sync');
    // 3:4 portrait on ultrawide 21:9 -> 3-panel sync.
    assert.equal(resolveEffectiveLayout({ layoutMode: 'auto' }, 2560, 1080, portrait3x4), 'triptych-sync');
    // Tall 9:16 on medium wide window (<1100px or 4:3) -> dual sync.
    assert.equal(resolveEffectiveLayout({ layoutMode: 'auto' }, 900, 700, portraitItem), 'diptych-sync');
    assert.equal(resolveEffectiveLayout({ layoutMode: 'auto' }, 1280, 960, portraitItem), 'diptych-sync');
    // Square, narrow, portrait viewport, or landscape media -> safe full-bleed cover.
    assert.equal(resolveEffectiveLayout({ layoutMode: 'auto' }, 900, 900, portraitItem), 'cover');
    assert.equal(resolveEffectiveLayout({ layoutMode: 'auto' }, 600, 900, portraitItem), 'cover');
    assert.equal(resolveEffectiveLayout({ layoutMode: 'auto' }, 1600, 900, landscapeItem), 'cover');
    assert.equal(resolveEffectiveLayout({ layoutMode: 'auto' }, 1600, 2000, portraitItem), 'cover');
  });

  test('multi-panel sync modes degrade to cover on narrow viewports', () => {
    const { resolveEffectiveLayout } = engine.api;
    assert.equal(resolveEffectiveLayout({ layoutMode: 'diptych-sync' }, 600, 900, portraitItem), 'cover');
    assert.equal(resolveEffectiveLayout({ layoutMode: 'triptych-sync' }, 700, 900, portraitItem), 'cover');
  });

  test('computeTriptychPlan uses one single-decoder compositor for both dual and 3-panel sync', () => {
    const { computeTriptychPlan } = engine.api;
    const active = { ...portraitItem, width: 2160, height: 3840 };

    const plan3 = computeTriptychPlan({ layoutMode: 'triptych-sync', triptychEconomy: 'auto' }, active, 'triptych-sync');
    assert.equal(plan3.panelCount, 3);
    assert.equal(plan3.panels.length, 3);
    assert.equal(plan3.compositor, true, '3-panel sync composites a single video across 3 panels');
    assert.ok(plan3.canvasBudget, 'a canvas budget is computed for the compositor');
    assert.equal(plan3.canvasBudget.tier, 'auto-4k', '4K sources drop to the 4K budget tier');

    const plan2 = computeTriptychPlan({ layoutMode: 'diptych-sync', triptychEconomy: 'auto' }, active, 'diptych-sync');
    assert.equal(plan2.panelCount, 2);
    assert.equal(plan2.panels.length, 2);
    assert.equal(plan2.compositor, true, 'dual sync composites a single video across 2 panels');
    assert.equal(plan2.canvasBudget.tier, 'auto-4k');
  });

  test('economy mode keeps a single live video decoder in dual and 3-panel sync', () => {
    const { computeTriptychPlan, shouldUseEconomyMode } = engine.api;
    const state = {
      layoutMode: 'triptych-sync',
      triptychEconomy: 'economy',
      activeId: portraitItem.id,
      items: [portraitItem],
    };
    assert.equal(shouldUseEconomyMode(state, [], 'triptych-sync'), true);
    const plan3 = computeTriptychPlan(state, portraitItem, 'triptych-sync');
    assert.equal(plan3.compositor, false);
    assert.equal(plan3.panels[0].posterOnly, true);
    assert.equal(plan3.panels[1].posterOnly, false, 'the centre panel keeps its decoder in 3-panel mode');
    assert.equal(plan3.panels[2].posterOnly, true);

    const plan2 = computeTriptychPlan({ ...state, layoutMode: 'diptych-sync' }, portraitItem, 'diptych-sync');
    assert.equal(plan2.compositor, false);
    assert.equal(plan2.panels.length, 2);
    assert.equal(plan2.panels[0].posterOnly, false, 'the left panel keeps its decoder in dual economy mode');
    assert.equal(plan2.panels[1].posterOnly, true, 'the right panel uses a static poster');
  });

  test('resolveCanvasBudget keeps smooth 60fps pacing while scaling 4K canvas pixels down', () => {
    const { resolveCanvasBudget } = engine.api;
    const auto4k = resolveCanvasBudget({ triptychEconomy: 'auto' }, 3840, 2160);
    assert.equal(auto4k.tier, 'auto-4k');
    assert.equal(auto4k.fps, 60, 'auto-4k keeps smooth 60fps rVFC pacing instead of 24fps judder');
    assert.ok(auto4k.maxPixels <= 1920 * 1080);

    const smooth = resolveCanvasBudget({ triptychEconomy: 'smooth' }, 3840, 2160);
    assert.equal(smooth.tier, 'smooth-4k');
    assert.equal(smooth.fps, 60);
    assert.ok(smooth.maxPixels > auto4k.maxPixels);
  });
});

// --- web embed resolver ---------------------------------------------------

describe('resolveWebEmbedUrl', () => {
  test('resolves Bilibili BV and av URLs to the player embed', () => {
    const { resolveWebEmbedUrl } = engine.api;

    const bv = resolveWebEmbedUrl('https://www.bilibili.com/video/BV1xx411c7mD', { smartEmbed: true });
    assert.equal(bv.kind, 'iframe');
    assert.equal(bv.provider, 'bilibili');
    assert.match(bv.url, /player\.bilibili\.com\/player\.html\?bvid=BV1xx411c7mD/);

    const av = resolveWebEmbedUrl('https://www.bilibili.com/video/av12345', { smartEmbed: true });
    assert.match(av.url, /aid=12345/);
  });

  test('resolves YouTube watch, shorts and youtu.be forms', () => {
    const { resolveWebEmbedUrl } = engine.api;

    for (const url of [
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://youtu.be/dQw4w9WgXcQ',
      'https://www.youtube.com/shorts/dQw4w9WgXcQ',
      'https://www.youtube.com/live/dQw4w9WgXcQ',
    ]) {
      const out = resolveWebEmbedUrl(url, { smartEmbed: true });
      assert.equal(out.provider, 'youtube', url);
      assert.match(out.url, /youtube\.com\/embed\/dQw4w9WgXcQ/, url);
    }
  });

  test('resolves Twitch channels to the Twitch player', () => {
    const { resolveWebEmbedUrl } = engine.api;
    const out = resolveWebEmbedUrl('https://www.twitch.tv/somestreamer', { smartEmbed: true });
    assert.equal(out.provider, 'twitch');
    assert.match(out.url, /player\.twitch\.tv\/\?channel=somestreamer/);
  });

  test('smartEmbed=false keeps the original URL instead of rewriting it', () => {
    const { resolveWebEmbedUrl } = engine.api;
    const out = resolveWebEmbedUrl('https://www.bilibili.com/video/BV1xx411c7mD', { smartEmbed: false });
    assert.equal(out.provider, 'web');
    assert.equal(out.url, 'https://www.bilibili.com/video/BV1xx411c7mD');
  });

  test('direct media URLs resolve to video/image kinds', () => {
    const { resolveWebEmbedUrl } = engine.api;
    assert.equal(resolveWebEmbedUrl('https://example.com/clip.mp4', { smartEmbed: false }).kind, 'video');
    assert.equal(resolveWebEmbedUrl('https://example.com/pic.gif', { smartEmbed: false }).kind, 'image');
  });

  test('rejects non-http(s), credentialed and malformed URLs', () => {
    const { resolveWebEmbedUrl } = engine.api;
    for (const bad of [
      'file:///etc/passwd',
      'javascript:alert(1)',
      'http://user:pass@example.com/',
      'not a url',
      '',
      null,
    ]) {
      assert.equal(resolveWebEmbedUrl(bad, { smartEmbed: true }), null, String(bad));
    }
  });
});

// --- hotkeys --------------------------------------------------------------

describe('engine hotkeys', () => {
  test('DEFAULT_HOTKEYS covers the 12 customizable actions', () => {
    const { DEFAULT_HOTKEYS } = engine.api;
    assert.equal(Object.keys(DEFAULT_HOTKEYS).length, 12);
    assert.equal(DEFAULT_HOTKEYS.toggleHud, 'Ctrl+Alt+P');
    assert.equal(DEFAULT_HOTKEYS.togglePanel, 'Alt+A');
    assert.equal(DEFAULT_HOTKEYS.seekForward, 'Ctrl+Alt+ArrowRight');
    assert.equal(DEFAULT_HOTKEYS.seekBackward, 'Ctrl+Alt+ArrowLeft');
  });

  test('formatEventToHotkey converts a KeyboardEvent shape', () => {
    const { formatEventToHotkey } = engine.api;
    assert.equal(formatEventToHotkey({ code: 'KeyP', key: 'p', ctrlKey: true, altKey: true }), 'Ctrl+Alt+P');
    assert.equal(formatEventToHotkey({ code: 'Digit0', key: '0', altKey: true }), 'Alt+0');
    assert.equal(formatEventToHotkey({ code: 'ArrowRight', key: 'ArrowRight', ctrlKey: true, altKey: true }), 'Ctrl+Alt+ArrowRight');
    assert.equal(formatEventToHotkey({ code: 'KeyP', key: 'p', metaKey: true }), '', 'meta chords are excluded');
  });

  test('normalizeHotkey agrees with the store implementation', () => {
    const { normalizeHotkey } = engine.api;
    assert.equal(normalizeHotkey('control+alt+p'), 'Ctrl+Alt+P');
    assert.equal(normalizeHotkey('alt+9'), 'Alt+9');
    assert.equal(normalizeHotkey(''), '');
    assert.equal(normalizeHotkey('P'), '');
  });
});

// --- engine instance behaviour -------------------------------------------

function freshEngine(extra = {}) {
  const d = createDom();
  const statuses = [];
  const instance = engine.api.createWallpaperEngine({
    document: d.doc,
    window: d.win,
    onStatusChange: s => statuses.push(s),
    ...extra,
  });
  return { d, instance, statuses };
}

describe('createWallpaperEngine', () => {
  test('exposes the documented control surface and disposes cleanly', () => {
    const { instance } = freshEngine();
    for (const method of ['applyState', 'setPaused', 'getLiveVideos', 'setWebInteractive', 'isWebInteractive', 'reloadWeb', 'setHotkeyRecording', 'setHotkeys', 'showCinemaHud', 'hideCinemaHud', 'getDiagnostics', 'dispose']) {
      assert.equal(typeof instance[method], 'function', method);
    }
    assert.equal(instance.getDiagnostics().status, 'disabled');
    instance.dispose();
    assert.equal(instance.getDiagnostics().status, 'disposed');
  });

  test('a disabled state renders nothing', async () => {
    const { d, instance, statuses } = freshEngine();
    await instance.applyState({ enabled: false, items: [landscapeItem], activeId: landscapeItem.id });

    assert.equal(d.body.children.length, 0, 'no scene is mounted');
    assert.ok(statuses.some(s => s.status === 'disabled' || s.layout === undefined));
    instance.dispose();
  });

  test('mounts a scene for an enabled image wallpaper', async () => {
    const imageItem = {
      ...landscapeItem,
      mediaType: 'image',
      mimeType: 'image/png',
      posterUrl: 'http://127.0.0.1:4321/api/wallpaper/media/wp_bbbbbbbbbbbbbbbb?wt=i',
    };
    const { d, instance } = freshEngine();

    await instance.applyState({
      enabled: true,
      items: [imageItem],
      activeId: imageItem.id,
      muted: true,
      layoutMode: 'cover',
    });

    const root = d.body.children.find(c => c.id === 'agy-wallpaper-engine-root');
    assert.ok(root, 'the engine mounts its root node');
    assert.equal(instance.ownsNode(root), true, 'the engine claims its own root');
    assert.equal(instance.ownsNode(d.body), false, 'but never the host shell');
    assert.equal(instance.ownsNode(null), false);
    assert.equal(d.documentElement.dataset.agyWallpaperEngine, 'active');
    assert.ok(d.head.children.some(c => c.id === 'agy-wallpaper-engine-style'), 'engine CSS is injected');

    instance.dispose();
    assert.equal(d.documentElement.dataset.agyWallpaperEngine, undefined, 'dispose clears the document flag');
    assert.equal(d.body.children.filter(c => c.id === 'agy-wallpaper-engine-root').length, 0);
  });

  test('diptych-sync renders 2 image panels and composites a single video across 2 equal halves', async () => {
    const portraitPhoto = {
      ...portraitItem,
      id: 'wp_cccccccccccccccc',
      mediaType: 'image',
      mimeType: 'image/jpeg',
      width: 4249,
      height: 5709,
    };
    const { d, instance } = freshEngine();
    await instance.applyState({
      enabled: true,
      items: [portraitPhoto],
      activeId: portraitPhoto.id,
      layoutMode: 'auto',
    });

    const root = d.body.children.find(c => c.id === 'agy-wallpaper-engine-root');
    const scene = root.children[0];
    assert.equal(scene.className, 'wp-scene wp-triptych');
    assert.equal(scene.children.length, 2, '3:4 portrait image auto-mounts 2 side-by-side panels on 16:9');
    assert.equal(scene.children[0].children[0].tagName, 'IMG');
    assert.equal(scene.children[1].children[0].tagName, 'IMG');
    instance.dispose();

    // Video dual-sync uses 1 decoder + 1 canvas slicing onto 2 exact halves.
    const d2 = createDom();
    const drawCalls = [];
    const origCreate = d2.doc.createElement.bind(d2.doc);
    d2.doc.createElement = tag => {
      const node = origCreate(tag);
      if (String(tag).toLowerCase() === 'canvas') {
        node.getContext = () => ({
          drawImage(...args) { drawCalls.push(args); },
        });
      }
      return node;
    };
    const inst2 = engine.api.createWallpaperEngine({
      document: d2.doc,
      window: d2.win,
      resolveMediaUrl: item => item.mediaUrl,
      resolvePosterUrl: item => item.posterUrl,
    });
    await inst2.applyState({
      enabled: true,
      items: [portraitItem],
      activeId: portraitItem.id,
      muted: true,
      layoutMode: 'diptych-sync',
    });
    const root2 = d2.body.children.find(c => c.id === 'agy-wallpaper-engine-root');
    const scene2 = root2.children[0];
    const videos = scene2.children.filter(c => c.tagName === 'VIDEO');
    const panels = scene2.children.filter(c => c.className === 'wp-panel');
    assert.equal(videos.length, 1, 'exactly one single-decoder <video>');
    assert.equal(panels.length, 1, 'canvas compositor mounts inside one host panel');
    assert.equal(panels[0].children[0].tagName, 'CANVAS');
    assert.ok(drawCalls.length >= 2, 'compositor painted both halves');
    const lastTwo = drawCalls.slice(-2);
    const canvasW = panels[0].children[0].width;
    assert.equal(lastTwo[0][5], 0, 'left half starts at x=0');
    assert.equal(lastTwo[0][7] + lastTwo[1][7], canvasW, 'left + right widths cover the full canvas seamlessly');
    assert.equal(lastTwo[1][5], lastTwo[0][7], 'right half starts exactly where left half ends');
    inst2.dispose();
  });

  test('canvas compositor uses opaque 2D context, clips tile-x overdraw, and auto-detects unprobed portrait videos', async () => {
    // 1. Opaque context + clipped tile-x (no offscreen overdraw).
    const d1 = createDom();
    const ctxOpts = [];
    const tileDraws = [];
    const origCreate1 = d1.doc.createElement.bind(d1.doc);
    d1.doc.createElement = tag => {
      const node = origCreate1(tag);
      if (String(tag).toLowerCase() === 'canvas') {
        node.getContext = (_kind, opts) => {
          ctxOpts.push(opts);
          return { drawImage(...args) { tileDraws.push(args); } };
        };
      }
      return node;
    };
    const inst1 = engine.api.createWallpaperEngine({
      document: d1.doc,
      window: d1.win,
      resolveMediaUrl: item => item.mediaUrl,
      resolvePosterUrl: item => item.posterUrl,
    });
    await inst1.applyState({
      enabled: true,
      items: [landscapeItem],
      activeId: landscapeItem.id,
      muted: true,
      layoutMode: 'tile-x',
    });
    assert.equal(ctxOpts[0]?.alpha, false, 'backdrop canvas requests an opaque 2D context');
    const canvas1 = d1.body.children.find(c => c.id === 'agy-wallpaper-engine-root').children[0].children.find(c => c.className === 'wp-panel').children[0];
    assert.ok(tileDraws.length >= 1, 'tile-x painted');
    for (const call of tileDraws) {
      assert.ok(call[5] >= 0, 'clipped dx never negative');
      assert.ok(call[5] + call[7] <= canvas1.width, 'clipped right edge never exceeds canvas width');
    }
    inst1.dispose();

    // 2. Linked video with missing w/h metadata (w=0, h=0, orientation='square') auto-upgrades to diptych-sync once real videoWidth/Height load.
    const unprobedPortrait = {
      ...portraitItem,
      id: 'wp_dddddddddddddddd',
      width: 0,
      height: 0,
      orientation: 'square',
    };
    const d2 = createDom();
    const origCreate2 = d2.doc.createElement.bind(d2.doc);
    d2.doc.createElement = tag => {
      const node = origCreate2(tag);
      if (String(tag).toLowerCase() === 'video') {
        node.videoWidth = 1080;
        node.videoHeight = 1440; // real 3:4 portrait -> should auto-pick diptych-sync on 1600x900
      } else if (String(tag).toLowerCase() === 'canvas') {
        node.getContext = () => ({ drawImage() {} });
      }
      return node;
    };
    const statuses = [];
    const inst2 = engine.api.createWallpaperEngine({
      document: d2.doc,
      window: d2.win,
      resolveMediaUrl: item => item.mediaUrl,
      resolvePosterUrl: item => item.posterUrl,
      onStatusChange: info => statuses.push(info),
    });
    await inst2.applyState({
      enabled: true,
      items: [unprobedPortrait],
      activeId: unprobedPortrait.id,
      muted: true,
      layoutMode: 'auto',
    });
    await new Promise(resolve => setTimeout(resolve, 25));
    const readyLayouts = statuses.filter(s => s.status === 'ready').map(s => s.layout);
    assert.equal(readyLayouts.at(-1), 'diptych-sync', 'runtime video dimensions auto-upgrade unprobed 3:4 portrait to diptych-sync');
    inst2.dispose();
  });

  test('dispose is idempotent and leaves zero listeners behind', () => {
    const { d, instance } = freshEngine();
    assert.ok(d.listenerCount() > 0, 'global key listeners are attached on construction');

    instance.dispose();
    instance.dispose();
    assert.equal(d.listenerCount(), 0, 'every listener was removed');
  });
});

// --- cinema HUD & web mode ------------------------------------------------

describe('cinema HUD and in-place fullscreen', () => {
  function engineWithVideo() {
    const d = createDom();
    const controls = [];
    const instance = engine.api.createWallpaperEngine({
      document: d.doc,
      window: d.win,
      resolveMediaUrl: item => item.mediaUrl,
      resolvePosterUrl: item => item.posterUrl,
      onHotkeyAction: () => {},
      onControlChange: patch => controls.push(patch),
    });
    return { d, instance, controls };
  }

  test('Ctrl+Alt opens the cinema HUD when a video is live', async () => {
    const { d, instance } = engineWithVideo();

    await instance.applyState({ enabled: true, items: [landscapeItem], activeId: landscapeItem.id, layoutMode: 'cover', muted: true });
    assert.ok(instance.getLiveVideos().length >= 1, 'the video is live');

    d.dispatchTo('doc', 'keydown', {
      code: 'KeyP', key: 'p', ctrlKey: true, altKey: true, target: d.body,
    });

    const hud = d.body.children.find(c => c.id === 'agy-wallpaper-cinema-hud');
    assert.ok(hud, 'the HUD element is mounted');
    assert.equal(hud.getAttribute('data-open'), 'true', 'the HUD opens on the chord');

    instance.dispose();
  });

  test('Ctrl+Alt opens the HUD on a still image wallpaper with a read-only bar and wallpaper controls', async () => {
    const d = createDom();
    const actions = [];
    const controls = [];
    const instance = engine.api.createWallpaperEngine({
      document: d.doc,
      window: d.win,
      resolveMediaUrl: item => item.mediaUrl,
      resolvePosterUrl: item => item.posterUrl,
      onHotkeyAction: action => actions.push(action),
      onControlChange: patch => controls.push(patch),
    });
    const find = (node, pred) => {
      if (!node) return null;
      if (pred(node)) return node;
      for (const child of node.children || []) { const hit = find(child, pred); if (hit) return hit; }
      return null;
    };
    const stillItem = { ...landscapeItem, id: 'wp_cccccccccccccccc', label: 'Still frame', mediaType: 'image', mimeType: 'image/png' };
    await instance.applyState({ enabled: true, items: [stillItem], activeId: stillItem.id, layoutMode: 'cover', muted: true });
    assert.equal(instance.getLiveVideos().length, 0, 'a still image has no video');

    d.dispatchTo('doc', 'keydown', { code: 'AltLeft', key: 'Alt', ctrlKey: true, altKey: true, target: d.body });
    const hud = d.body.children.find(c => c.id === 'agy-wallpaper-cinema-hud');
    assert.ok(hud, 'the HUD is mounted for a still wallpaper');
    assert.equal(hud.getAttribute('data-open'), 'true', 'Ctrl+Alt opens it');
    assert.equal(hud.getAttribute('data-mode'), 'image');
    assert.equal(find(hud, n => /agy-wp-hud-title/.test(String(n.className || '')))?.textContent, 'Still frame');

    find(hud, n => n.getAttribute?.('data-action') === 'next-wallpaper').dispatchEvent({ type: 'click' });
    assert.deepEqual(actions.slice(-1), ['nextWallpaper'], 'next works from the image HUD');

    // No media to drive: bare arrows / Space must stay with the editor and never touch the saved volume.
    let prevented = 0;
    for (const key of ['ArrowDown', 'ArrowRight', ' ']) {
      d.dispatchTo('doc', 'keydown', { code: key === ' ' ? 'Space' : key, key, target: d.body, preventDefault() { prevented++; } });
    }
    assert.equal(prevented, 0, 'bare keys are not swallowed on a still wallpaper');
    assert.equal(controls.some(p => 'volume' in p || 'muted' in p), false, 'volume is untouched');

    // Same player layout as video: a read-only bar (no auto-rotate here) and a working pause.
    const seek = find(hud, n => /agy-wp-hud-seek/.test(String(n.className || '')));
    assert.equal(seek.disabled, true, 'the bar cannot be dragged on a still wallpaper');
    assert.equal(find(hud, n => /agy-wp-hud-time-dur/.test(String(n.className || ''))).textContent, '--:--');
    assert.equal(find(hud, n => /agy-wp-hud-progress/.test(String(n.className || ''))).getAttribute('title'), '自动轮播未开启');
    const play = find(hud, n => n.getAttribute?.('data-action') === 'toggle-play');
    play.dispatchEvent({ type: 'click' });
    assert.deepEqual(controls.at(-1), { paused: true }, 'play / pause drives the global pause');
    assert.equal(hud.getAttribute('data-paused'), 'true');
    play.dispatchEvent({ type: 'click' });
    assert.deepEqual(controls.at(-1), { paused: false });
    instance.dispose();
  });

  test('the still-wallpaper bar counts down to the next auto-rotate', async () => {
    const d = createDom();
    const instance = engine.api.createWallpaperEngine({
      document: d.doc,
      window: d.win,
      resolveMediaUrl: item => item.mediaUrl,
      resolvePosterUrl: item => item.posterUrl,
    });
    const find = (node, pred) => {
      if (!node) return null;
      if (pred(node)) return node;
      for (const child of node.children || []) { const hit = find(child, pred); if (hit) return hit; }
      return null;
    };
    const stillItem = { ...landscapeItem, id: 'wp_cccccccccccccccc', label: 'Still frame', mediaType: 'image', mimeType: 'image/png' };
    await instance.applyState({
      enabled: true, items: [stillItem], activeId: stillItem.id, layoutMode: 'cover',
      autoRotateEnabled: true, autoRotateIntervalSec: 300, nextRotateAt: Date.now() + 60000
    });
    assert.equal(instance.showCinemaHud(true), true);
    const hud = d.body.children.find(c => c.id === 'agy-wallpaper-cinema-hud');
    assert.equal(hud.getAttribute('data-mode'), 'image');
    const byClass = re => find(hud, n => re.test(String(n.className || '')));
    assert.equal(byClass(/agy-wp-hud-time-cur/).textContent, '04:00', '240 s of the 300 s interval have passed');
    assert.equal(byClass(/agy-wp-hud-time-dur/).textContent, '05:00');
    assert.equal(byClass(/agy-wp-hud-seek\b/).value, '800');
    assert.equal(byClass(/agy-wp-hud-progress/).getAttribute('title'), '距离下一张');

    find(hud, n => n.getAttribute?.('data-action') === 'toggle-play').dispatchEvent({ type: 'click' });
    assert.equal(byClass(/agy-wp-hud-time-dur/).textContent, '--:--', 'a paused rotation shows no countdown');
    assert.equal(byClass(/agy-wp-hud-progress/).getAttribute('title'), '轮播已暂停');
    instance.dispose();
  });

  test('HUD shuffle button and layout menu write autoRotateOrder / layoutMode; no ±30 buttons', async () => {
    const { d, instance, controls } = engineWithVideo();
    try {
      await instance.applyState({ enabled: true, items: [landscapeItem], activeId: landscapeItem.id, layoutMode: 'auto', autoRotateOrder: 'sequential' });
      assert.equal(instance.showCinemaHud(true), true);
      const hud = d.body.children.find(c => c.id === 'agy-wallpaper-cinema-hud');
      const find = (node, pred) => {
        if (!node) return null;
        if (pred(node)) return node;
        for (const child of node.children || []) { const hit = find(child, pred); if (hit) return hit; }
        return null;
      };
      const byAction = a => find(hud, n => n.getAttribute?.('data-action') === a);
      assert.equal(byAction('seek-back-30'), null);
      assert.equal(byAction('seek-fwd-30'), null);
      assert.ok(byAction('seek-back-10') && byAction('seek-fwd-10'), '10 s steps stay');

      const shuffle = byAction('toggle-shuffle');
      assert.equal(shuffle.getAttribute('aria-pressed'), 'false');
      shuffle.dispatchEvent({ type: 'click' });
      assert.deepEqual(controls.at(-1), { autoRotateOrder: 'random' });
      assert.equal(shuffle.getAttribute('aria-pressed'), 'true');
      shuffle.dispatchEvent({ type: 'click' });
      assert.deepEqual(controls.at(-1), { autoRotateOrder: 'sequential' });

      // Layout menu: the same 7 options as the panel's Layout select.
      const wrap = find(hud, n => /agy-wp-hud-layout\b/.test(String(n.className || '')) && !/-btn|-menu/.test(String(n.className || '')));
      const menuBtn = byAction('layout-menu');
      const blocksDrag = () => Boolean(find(hud, n => n.getAttribute?.('role') === 'menu'));
      assert.equal(blocksDrag(), false);
      const item = mode => find(hud, n => n.getAttribute?.('data-layout') === mode);
      assert.equal(menuBtn.getAttribute('title'), '布局：自动适配');
      const modes = ['auto', 'diptych-sync', 'triptych-sync', 'cover', 'contain', 'blur-wings', 'tile-x'];
      assert.deepEqual(modes.filter(m => item(m)), modes, 'every panel layout is in the menu');
      assert.equal(item('auto').getAttribute('aria-checked'), 'true');
      assert.equal(wrap.getAttribute('data-open'), 'false');
      menuBtn.dispatchEvent({ type: 'click' });
      assert.equal(wrap.getAttribute('data-open'), 'true', 'the button opens the menu');
      assert.equal(blocksDrag(), true);
      item('blur-wings').dispatchEvent({ type: 'click' });
      assert.equal(blocksDrag(), false);
      assert.deepEqual(controls.at(-1), { layoutMode: 'blur-wings' });
      assert.equal(wrap.getAttribute('data-open'), 'false', 'picking closes the menu');
      assert.equal(item('blur-wings').getAttribute('aria-checked'), 'true');
      assert.equal(item('auto').getAttribute('aria-checked'), 'false');
      assert.equal(menuBtn.getAttribute('title'), '布局：柔光侧翼');
      const writes = controls.length;
      item('blur-wings').dispatchEvent({ type: 'click' });
      assert.equal(controls.length, writes, 're-picking the current layout writes nothing');
    } finally {
      instance.dispose();
    }
  });

  test('with the HUD open, bare Space / arrows act as a media remote on the live video', async () => {
    const { d, instance } = engineWithVideo();
    try {
      await instance.applyState({ enabled: true, items: [landscapeItem], activeId: landscapeItem.id, layoutMode: 'cover', muted: false });
      assert.equal(instance.showCinemaHud(true), true);
      const video = instance.getLiveVideos()[0].video;
      video.duration = 600;
      video.currentTime = 40;
      video.paused = false;

      // Space pauses / resumes without the Ctrl+Alt chord.
      d.dispatchTo('doc', 'keydown', { code: 'Space', key: ' ', target: d.body });
      assert.equal(video.paused, true, 'Space pauses the live video');
      d.dispatchTo('doc', 'keydown', { code: 'Space', key: ' ', target: d.body });
      assert.equal(video.paused, false, 'Space resumes the live video');

      // Arrow right / left seek by 5 s, Shift by 30 s.
      video.currentTime = 40;
      d.dispatchTo('doc', 'keydown', { code: 'ArrowRight', key: 'ArrowRight', target: d.body });
      assert.equal(video.currentTime, 45, '→ seeks 5 s forward');
      d.dispatchTo('doc', 'keydown', { code: 'ArrowLeft', key: 'ArrowLeft', target: d.body });
      assert.equal(video.currentTime, 40, '← seeks 5 s back');
      d.dispatchTo('doc', 'keydown', { code: 'ArrowRight', key: 'ArrowRight', shiftKey: true, target: d.body });
      assert.equal(video.currentTime, 70, 'Shift+→ jumps 30 s forward');

      // Arrow up / down trim the volume.
      video.volume = 0.5;
      d.dispatchTo('doc', 'keydown', { code: 'ArrowUp', key: 'ArrowUp', target: d.body });
      assert.ok(video.volume > 0.5, '↑ raises the volume');
      d.dispatchTo('doc', 'keydown', { code: 'ArrowDown', key: 'ArrowDown', target: d.body });
      assert.ok(video.volume <= 0.6, '↓ lowers the volume');
    } finally {
      instance.dispose();
    }
  });

  test('a real keypress reaching both window and document capture is handled once (Alt+V peek, Space)', async () => {
    const { d, instance } = engineWithVideo();
    // The engine listens on window AND document; handling one keypress twice turned every toggle into a no-op.
    const nativeKey = event => d.dispatchNative('keydown', event);
    try {
      await instance.applyState({ enabled: true, items: [landscapeItem], activeId: landscapeItem.id, layoutMode: 'cover', muted: false });
      const video = instance.getLiveVideos()[0].video;
      video.duration = 600;
      video.currentTime = 40;
      video.paused = false;

      await nativeKey({ code: 'KeyV', key: 'v', altKey: true, target: d.body });
      assert.equal(d.documentElement.dataset.agyWpPeek, 'on', 'Alt+V turns peek on and leaves it on');

      await nativeKey({ code: 'Space', key: ' ', target: d.body });
      assert.equal(video.paused, true, 'Space pauses while peeking');
      await nativeKey({ code: 'Space', key: ' ', target: d.body });
      assert.equal(video.paused, false, 'Space resumes while peeking');

      await nativeKey({ code: 'ArrowRight', key: 'ArrowRight', target: d.body });
      assert.equal(video.currentTime, 45, '→ seeks exactly 5 s, not 10');
    } finally {
      instance.dispose();
    }
  });

  test('HUD refreshes never rebuild the play / mute icons unless they actually change', async () => {
    // Rewriting innerHTML detaches the <svg> under the pointer between mousedown and
    // mouseup, and Chromium then drops the click: the play button needed several tries.
    const { d, instance } = engineWithVideo();
    try {
      await instance.applyState({ enabled: true, items: [landscapeItem], activeId: landscapeItem.id, layoutMode: 'cover', muted: false });
      const video = instance.getLiveVideos()[0].video;
      video.duration = 600;
      video.currentTime = 40;
      video.paused = false;
      video.muted = false;
      assert.equal(instance.showCinemaHud(true), true);
      const hud = d.body.children.find(c => c.id === 'agy-wallpaper-cinema-hud');
      const find = (node, pred) => {
        if (pred(node)) return node;
        for (const child of node.children || []) { const hit = find(child, pred); if (hit) return hit; }
        return null;
      };
      const writes = {};
      for (const action of ['toggle-play', 'toggle-mute']) {
        const btn = find(hud, n => n.getAttribute?.('data-action') === action);
        let html = btn.innerHTML;
        writes[action] = 0;
        Object.defineProperty(btn, 'innerHTML', { get: () => html, set: v => { writes[action] += 1; html = v; } });
      }

      // Plain refreshes (seeking re-syncs the HUD every time) must leave the icons alone.
      for (let i = 0; i < 5; i++) d.dispatchTo('doc', 'keydown', { code: 'ArrowRight', key: 'ArrowRight', target: d.body });
      assert.equal(writes['toggle-play'], 0, 'the play icon is not rebuilt on refresh');
      assert.equal(writes['toggle-mute'], 0, 'the mute icon is not rebuilt on refresh');

      // A real state change swaps the icon exactly once.
      d.dispatchTo('doc', 'keydown', { code: 'Space', key: ' ', target: d.body });
      assert.equal(video.paused, true);
      assert.equal(writes['toggle-play'], 1, 'pausing swaps the icon once');
      assert.equal(find(hud, n => n.getAttribute?.('data-action') === 'toggle-play').dataset.icon, 'play');
    } finally {
      instance.dispose();
    }
  });

  test('bare media keys stay inert while the HUD is hidden (normal typing is never hijacked)', async () => {
    const { d, instance } = engineWithVideo();
    try {
      await instance.applyState({ enabled: true, items: [landscapeItem], activeId: landscapeItem.id, layoutMode: 'cover' });
      const video = instance.getLiveVideos()[0].video;
      video.duration = 600;
      video.currentTime = 40;
      video.paused = false;
      d.dispatchTo('doc', 'keydown', { code: 'Space', key: ' ', target: d.body });
      assert.equal(video.paused, false, 'Space does nothing without the HUD');
      d.dispatchTo('doc', 'keydown', { code: 'ArrowRight', key: 'ArrowRight', target: d.body });
      assert.equal(video.currentTime, 40, 'arrow keys do not seek without the HUD');
    } finally {
      instance.dispose();
    }
  });

  test('while the HUD is up, Space still controls playback even when a chat box has focus', async () => {
    const { d, instance } = engineWithVideo();
    try {
      await instance.applyState({ enabled: true, items: [landscapeItem], activeId: landscapeItem.id, layoutMode: 'cover', muted: false });
      assert.equal(instance.showCinemaHud(true), true);
      const video = instance.getLiveVideos()[0].video;
      video.duration = 600;
      video.currentTime = 40;
      video.paused = false;

      const chat = d.doc.createElement('textarea');
      d.body.appendChild(chat);
      d.doc.activeElement = chat;

      d.dispatchTo('doc', 'keydown', { code: 'Space', key: ' ', target: chat });
      assert.equal(video.paused, true, 'Space transports the video instead of typing a space');
      d.dispatchTo('doc', 'keydown', { code: 'Space', key: ' ', target: chat });
      assert.equal(video.paused, false, 'Space resumes again');

      // Typing letters must still never be hijacked.
      assert.equal(video.currentTime, 40);
      d.dispatchTo('doc', 'keydown', { code: 'KeyX', key: 'x', target: chat });
      assert.equal(video.currentTime, 40, 'normal typing is untouched');
    } finally {
      instance.dispose();
    }
  });

  test('Space resumes a video that was already paused when Peek was entered (no HUD, no pin)', async () => {
    const { d, instance } = engineWithVideo();
    try {
      await instance.applyState({ enabled: true, items: [landscapeItem], activeId: landscapeItem.id, layoutMode: 'cover', muted: false });
      const video = instance.getLiveVideos()[0].video;
      video.duration = 600;
      video.currentTime = 40;
      // Land in the exact state the user hit: already paused, then Peek.
      instance.setPaused(true);
      video.paused = true;
      d.dispatchTo('doc', 'keydown', { code: 'KeyV', key: 'v', altKey: true, target: d.body });
      assert.equal(d.documentElement.dataset.agyWpPeek, 'on', 'peek is on');

      d.dispatchTo('doc', 'keydown', { code: 'Space', key: ' ', target: d.body });
      assert.equal(video.paused, false, 'Space starts playback instead of doing nothing');

      d.dispatchTo('doc', 'keydown', { code: 'Space', key: ' ', target: d.body });
      assert.equal(video.paused, true, 'Space pauses again');
    } finally {
      instance.dispose();
    }
  });

  test('bare media keys keep working in Peek mode after the HUD auto-hides, without pinning', async () => {    const { d, instance } = engineWithVideo();
    try {
      await instance.applyState({ enabled: true, items: [landscapeItem], activeId: landscapeItem.id, layoutMode: 'cover', muted: false });
      const video = instance.getLiveVideos()[0].video;
      video.duration = 600;
      video.currentTime = 40;
      video.paused = false;

      // Peek on (Alt+V) without pinning the HUD.
      d.dispatchTo('doc', 'keydown', { code: 'KeyV', key: 'v', altKey: true, target: d.body });
      assert.equal(d.documentElement.dataset.agyWpPeek, 'on', 'peek is armed');

      const hud = d.body.children.find(c => c.id === 'agy-wallpaper-cinema-hud');
      // Let the floating HUD auto-hide itself: Peek must survive (and stay remote-controllable).
      if (hud) {
        hud.dispatchEvent({ type: 'mouseleave' });
        await new Promise(resolve => setTimeout(resolve, 980));
      }
      const pausedBefore = video.paused;
      d.dispatchTo('doc', 'keydown', { code: 'Space', key: ' ', target: d.body });
      assert.equal(video.paused, !pausedBefore, 'Space still toggles play/pause while peeking');
      d.dispatchTo('doc', 'keydown', { code: 'ArrowRight', key: 'ArrowRight', target: d.body });
      assert.equal(video.currentTime, 45, '→ still seeks while peeking');
    } finally {
      instance.dispose();
    }
  });

  test('the bare remote keeps working after dragging the HUD seek slider (repeat use, no pinning)', async () => {
    const { d, instance } = engineWithVideo();
    try {
      await instance.applyState({ enabled: true, items: [landscapeItem], activeId: landscapeItem.id, layoutMode: 'cover', muted: false });
      assert.equal(instance.showCinemaHud(true), true);
      const hud = d.body.children.find(c => c.id === 'agy-wallpaper-cinema-hud');
      const find = (node, pred) => {
        if (pred(node)) return node;
        for (const child of node.children || []) { const hit = find(child, pred); if (hit) return hit; }
        return null;
      };
      const video = instance.getLiveVideos()[0].video;
      video.duration = 600;
      video.currentTime = 40;
      video.paused = false;

      // Simulate a user dragging the HUD scrubber: focus ends up on the range input.
      const seek = find(hud, n => n.classList?.contains('agy-wp-hud-seek'));
      assert.ok(seek, 'the HUD scrubber exists');
      let blurred = 0;
      seek.blur = () => { blurred += 1; d.doc.activeElement = null; };
      d.doc.activeElement = seek;

      // First burst
      d.dispatchTo('doc', 'keydown', { code: 'ArrowRight', key: 'ArrowRight', target: seek });
      assert.equal(video.currentTime, 45, '→ seeks even while the scrubber holds focus');
      assert.ok(blurred >= 1, 'focus is released so the next key still lands');

      // Second / third bursts (this is what used to break: only the first attempt worked)
      d.doc.activeElement = seek;
      d.dispatchTo('doc', 'keydown', { code: 'ArrowRight', key: 'ArrowRight', target: seek });
      assert.equal(video.currentTime, 50, '→ keeps working on repeat use');
      d.doc.activeElement = seek;
      const pausedBefore = video.paused;
      d.dispatchTo('doc', 'keydown', { code: 'Space', key: ' ', target: seek });
      assert.equal(video.paused, !pausedBefore, 'Space keeps working on repeat use');
    } finally {
      instance.dispose();
    }
  });

  test('the HUD has prev/next and can be dragged by its header to a remembered spot', async () => {    const d = createDom();
    const actions = [];
    const store = new Map();
    d.win.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
    const make = () => engine.api.createWallpaperEngine({
      document: d.doc, window: d.win,
      resolveMediaUrl: item => item.mediaUrl, resolvePosterUrl: item => item.posterUrl,
      onHotkeyAction: action => actions.push(action),
    });
    const find = (node, pred) => {
      if (pred(node)) return node;
      for (const child of node.children || []) { const hit = find(child, pred); if (hit) return hit; }
      return null;
    };
    let instance = make();
    await instance.applyState({ enabled: true, items: [landscapeItem], activeId: landscapeItem.id, layoutMode: 'cover' });
    assert.equal(instance.showCinemaHud(true), true);
    let hud = d.body.children.find(c => c.id === 'agy-wallpaper-cinema-hud');

    find(hud, n => n.getAttribute?.('data-action') === 'prev-wallpaper').dispatchEvent({ type: 'click' });
    find(hud, n => n.getAttribute?.('data-action') === 'next-wallpaper').dispatchEvent({ type: 'click' });
    assert.deepEqual(actions, ['prevWallpaper', 'nextWallpaper'], 'they go through the host like the hotkeys do');

    const header = find(hud, n => n.classList?.contains('agy-wp-hud-header'));
    header.dispatchEvent({ type: 'pointerdown', button: 0, clientX: 10, clientY: 10, target: header });
    d.dispatchTo('win', 'pointermove', { clientX: 410, clientY: 210 });
    d.dispatchTo('win', 'pointerup', {});
    assert.equal(hud.getAttribute('data-dragged'), 'true');
    assert.equal(hud.style.getPropertyValue('--agy-wp-hud-x'), '400px');
    assert.equal(hud.style.getPropertyValue('--agy-wp-hud-y'), '200px');
    assert.deepEqual(JSON.parse(store.get('agy-aurora-hud-pos')), { x: 400, y: 200 });
    instance.dispose();

    instance = make();
    await instance.applyState({ enabled: true, items: [landscapeItem], activeId: landscapeItem.id, layoutMode: 'cover' });
    instance.showCinemaHud(true);
    hud = d.body.children.find(c => c.id === 'agy-wallpaper-cinema-hud');
    assert.equal(hud.style.getPropertyValue('--agy-wp-hud-x'), '400px', 'the spot survives a remount');
    instance.dispose();
  });

  test('the HUD carries custom high-contrast track rails', async () => {
    const { d, instance } = engineWithVideo();
    await instance.applyState({ enabled: true, items: [landscapeItem], activeId: landscapeItem.id, layoutMode: 'cover' });
    assert.equal(instance.showCinemaHud(true), true);

    const hudStyle = d.head.children.find(c => c.id === 'agy-wallpaper-cinema-hud-style');
    assert.ok(hudStyle, 'HUD stylesheet is injected');
    assert.match(hudStyle.textContent, /\.wp-hud-rail\b/, 'the custom track rail is styled');
    assert.match(hudStyle.textContent, /\.wp-hud-rail-fill/, 'the rail fill gradient is styled');
    assert.match(hudStyle.textContent, /input\[type="range"\]/, 'the native range is reset onto the custom rail');

    instance.hideCinemaHud();
    instance.dispose();
  });

  test('web mode mounts a sandboxed iframe for a Bilibili URL', async () => {
    const { d, instance } = engineWithVideo();

    await instance.applyState({
      enabled: true,
      backdropMode: 'web',
      webUrl: 'https://www.bilibili.com/video/BV1xx411c7mD',
      webUseSmartEmbed: true,
      items: [],
      activeId: '',
    });

    const iframe = d.doc.getElementById('agy-wp-web-frame');
    assert.ok(iframe, 'an iframe is mounted');
    assert.equal(iframe.tagName, 'IFRAME');
    assert.match(iframe.src, /player\.bilibili\.com/);
    assert.match(iframe.getAttribute('sandbox'), /allow-scripts/);
    assert.equal(iframe.getAttribute('referrerpolicy'), 'strict-origin');

    instance.dispose();
  });

  test('inside Electron the built-in browser is a <webview> the host can mute and video-focus', async () => {
    const { d, instance } = engineWithVideo();
    const realCreate = d.doc.createElement;
    const calls = [];
    d.doc.createElement = tag => {
      const el = realCreate(tag);
      if (String(tag).toLowerCase() === 'webview') {
        el.loadURL = () => {};
        el.setAudioMuted = value => calls.push(['muted', value]);
        el.executeJavaScript = code => { calls.push(['js', code]); return Promise.resolve(true); };
      }
      return el;
    };
    const state = { enabled: true, backdropMode: 'web', webUrl: 'https://video.example.com/watch/1', webMuted: true, items: [], activeId: '' };
    await instance.applyState(state);

    const guest = d.doc.getElementById('agy-wp-web-frame');
    assert.equal(guest.tagName, 'WEBVIEW', 'a guest page, not a frame-blockable iframe');
    assert.equal(guest.getAttribute('partition'), 'persist:agy-aurora');
    assert.equal(guest.getAttribute('sandbox'), null);
    assert.equal(guest.getAttribute('nodeintegration'), null);
    assert.equal(guest.getAttribute('allowpopups'), null);
    assert.equal(guest.src, 'https://video.example.com/watch/1');
    assert.equal(instance.canWebVideoFocus(), true);
    assert.equal(instance.usesWebview(), true);

    assert.equal(await instance.setWebVideoFocus(true), false, 'nothing runs before the guest is ready');
    assert.deepEqual(calls, []);
    guest.dispatchEvent({ type: 'dom-ready' });
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.ok(calls.some(c => c[0] === 'muted' && c[1] === true), 'webMuted reaches the guest');
    assert.ok(calls.some(c => /__agyAuroraVideoFocus\.set\(true\)/.test(c[1])), 'a pending video focus is applied on dom-ready');
    assert.ok(calls.some(c => /installKeyRemote/.test(c[1])), 'the guest-side bare-key remote is installed on dom-ready');

    await instance.applyState({ ...state, webMuted: false });
    assert.deepEqual(calls.at(-1), ['muted', false], 'unmuting follows without reloading the page');
    assert.equal(await instance.setWebVideoFocus(false), true);
    assert.match(calls.at(-1)[1], /__agyAuroraVideoFocus\.set\(false\)/);
    instance.dispose();
  });

  test('getWebPageInfo follows in-page navigation and carries the page title (for bookmarks)', async () => {
    const { d, instance } = engineWithVideo();
    const realCreate = d.doc.createElement;
    d.doc.createElement = tag => {
      const el = realCreate(tag);
      if (String(tag).toLowerCase() === 'webview') {
        el.loadURL = () => {};
        el.setAudioMuted = () => {};
        el.executeJavaScript = () => Promise.resolve(true);
        el.getTitle = () => '足坛电子厂！卡灵顿大撤退';
      }
      return el;
    };
    assert.equal(instance.getWebPageInfo(), null, 'no web page, no info');
    await instance.applyState({ enabled: true, backdropMode: 'web', webUrl: 'https://www.bilibili.com/', webUseSmartEmbed: false, items: [], activeId: '' });
    const guest = d.doc.getElementById('agy-wp-web-frame');
    guest.dispatchEvent({ type: 'dom-ready' });
    guest.dispatchEvent({ type: 'did-navigate-in-page', url: 'https://www.bilibili.com/video/BV1s6C6zJEmw' });
    assert.deepEqual(instance.getWebPageInfo(), { url: 'https://www.bilibili.com/video/BV1s6C6zJEmw', title: '足坛电子厂！卡灵顿大撤退' });
    instance.dispose();
  });

  test('Ctrl+Alt HUD controls a <webview> guest video (progress, play/pause, seek, rate, reload in-place) and offers panel shortcut', async () => {
    const d = createDom();
    const actions = [];
    const execs = [];
    let reloadedInPlace = 0;
    const realCreate = d.doc.createElement;
    const mockSnap = {
      hasVideo: true,
      paused: false,
      ended: false,
      currentTime: 65,
      duration: 600,
      muted: false,
      volume: 0.8,
      playbackRate: 1,
      readyState: 4,
      title: 'Demo Movie'
    };
    d.doc.createElement = tag => {
      const el = realCreate(tag);
      if (String(tag).toLowerCase() === 'webview') {
        el.loadURL = () => {};
        el.reload = () => { reloadedInPlace += 1; };
        el.setAudioMuted = () => {};
        el.executeJavaScript = code => {
          execs.push(code);
          // Anchor on the tail: the injected bridge/remote source also mentions
          // `.togglePlay()` / `.seekBy(`, only the trailing command is the real call.
          if (/window\.__agyAuroraWebMedia\.togglePlay\(\)\s*$/.test(code)) {
            mockSnap.paused = !mockSnap.paused;
            return Promise.resolve({ ...mockSnap });
          }
          if (/window\.__agyAuroraWebMedia\.seekBy\(([-0-9.]+)\)\s*$/.test(code)) {
            mockSnap.currentTime += Number(RegExp.$1);
            return Promise.resolve({ ...mockSnap });
          }
          if (/window\.__agyAuroraWebMedia\.setRate\(([0-9.]+)\)\s*$/.test(code)) {
            mockSnap.playbackRate = Number(RegExp.$1);
            return Promise.resolve({ ...mockSnap });
          }
          return Promise.resolve({ ...mockSnap });
        };
      }
      return el;
    };
    const instance = engine.api.createWallpaperEngine({
      document: d.doc,
      window: d.win,
      onHotkeyAction: action => actions.push(action)
    });
    const find = (node, pred) => {
      if (pred(node)) return node;
      for (const child of node.children || []) { const hit = find(child, pred); if (hit) return hit; }
      return null;
    };

    await instance.applyState({ enabled: true, backdropMode: 'web', webUrl: 'https://video.example.com/watch/2', webMuted: false, items: [], activeId: '' });
    const guest = d.doc.getElementById('agy-wp-web-frame');
    guest.dispatchEvent({ type: 'dom-ready' });
    await new Promise(resolve => setTimeout(resolve, 10));

    assert.equal(instance.showCinemaHud(true), true);
    await new Promise(resolve => setTimeout(resolve, 20));
    const hud = d.body.children.find(c => c.id === 'agy-wallpaper-cinema-hud');
    assert.equal(hud.getAttribute('data-mode'), 'web-video', 'HUD upgrades to full web-video mode when the guest has a video');
    assert.equal(d.documentElement.getAttribute('data-agy-wp-web-guest'), 'on', 'webview drops contain:strict on root');

    find(hud, n => n.getAttribute?.('data-action') === 'toggle-play').dispatchEvent({ type: 'click' });
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(mockSnap.paused, true, 'HUD play/pause toggles the webview video');

    find(hud, n => n.getAttribute?.('data-action') === 'seek-fwd-10').dispatchEvent({ type: 'click' });
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(mockSnap.currentTime, 75, 'HUD +10s seeks the webview video');

    find(hud, n => n.getAttribute?.('data-action') === 'cycle-rate').dispatchEvent({ type: 'click' });
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(mockSnap.playbackRate, 1.25, 'HUD rate cycles playback speed');

    assert.equal(instance.reloadWeb(), true);
    assert.equal(reloadedInPlace, 1, 'reloadWeb reloads the current guest page in place instead of remounting');

    find(hud, n => n.getAttribute?.('data-action') === 'open-panel').dispatchEvent({ type: 'click' });
    assert.ok(actions.includes('openPanel'), 'HUD ✦ 面板 button opens the Aurora panel');

    d.dispatchTo('doc', 'keydown', { code: 'KeyA', key: 'a', altKey: true, target: d.body });
    assert.ok(actions.includes('togglePanel'), 'Alt+A dispatches togglePanel hotkey');

    instance.dispose();
  });

  test('ad-proof guest video picker locks onto a paused main movie over auto-playing sidebar/floating live ads', async () => {
    const d = createDom();
    let capturedScript = '';
    const realCreate = d.doc.createElement;
    d.doc.createElement = tag => {
      const el = realCreate(tag);
      if (String(tag).toLowerCase() === 'webview') {
        el.loadURL = () => {};
        el.setAudioMuted = () => {};
        el.executeJavaScript = code => { capturedScript = code; return Promise.resolve(true); };
      }
      return el;
    };
    const instance = engine.api.createWallpaperEngine({ document: d.doc, window: d.win });
    await instance.applyState({ enabled: true, backdropMode: 'web', webUrl: 'https://video.example.com/watch/3', items: [], activeId: '' });
    d.doc.getElementById('agy-wp-web-frame').dispatchEvent({ type: 'dom-ready' });
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.ok(capturedScript.includes('__agyAuroraWebMedia'), 'background-play media bridge arms on dom-ready');

    // Run the real guest bridge script against a realistic page with 1 paused movie + 2 playing live ads.
    const makeMockVideo = ({ id, width, height, left, duration, paused, readyState = 4, parentTag = 'DIV', parentClass = '' }) => {
      const parent = { tagName: parentTag, className: parentClass, id: '', parentElement: null, getAttribute: () => null };
      const v = {
        id,
        tagName: 'VIDEO',
        isConnected: true,
        clientWidth: width,
        clientHeight: height,
        videoWidth: width,
        videoHeight: height,
        duration,
        currentTime: 13,
        paused,
        ended: false,
        muted: false,
        volume: 1,
        playbackRate: 1,
        readyState,
        currentSrc: `https://cdn.example.com/${id}.m3u8`,
        parentElement: parent,
        getAttribute: () => null,
        getBoundingClientRect: () => ({ left, top: 80, width, height }),
        closest: sel => (parentClass.includes('plyr') && sel.includes('.plyr') ? parent : null),
        pause() { this.paused = true; },
        play() { this.paused = false; return Promise.resolve(); }
      };
      return v;
    };
    const sidebarAd = makeMockVideo({ id: 'sidebar-live', width: 280, height: 220, left: 960, duration: Infinity, paused: false, parentTag: 'ASIDE', parentClass: 'sidebar' });
    const cornerAd = makeMockVideo({ id: 'corner-live', width: 140, height: 120, left: 1120, duration: Infinity, paused: false, parentClass: 'floating-popup' });
    const mainMovie = makeMockVideo({ id: 'main-movie', width: 820, height: 460, left: 40, duration: 1757, paused: true, parentClass: 'plyr' });

    const guestWin = {
      innerWidth: 1280,
      innerHeight: 720,
      addEventListener() {},
      removeEventListener() {}
    };
    const guestDoc = {
      title: 'Main Movie',
      hidden: false,
      activeElement: null,
      body: {},
      documentElement: {},
      querySelectorAll: sel => (sel === 'video' ? [sidebarAd, cornerAd, mainMovie] : []),
      addEventListener() {},
      removeEventListener() {}
    };
    new Function('window', 'document', 'getComputedStyle', 'setTimeout', capturedScript)(
      guestWin,
      guestDoc,
      el => ({ position: el.className?.includes('floating') ? 'fixed' : 'static' }),
      fn => { fn(); return 0; }
    );

    const picked = guestWin.__agyAuroraWebMedia.pick();
    assert.equal(picked.id, 'main-movie', 'paused main movie beats playing sidebar and corner live ads');

    guestWin.__agyAuroraWebMedia.pauseOtherVideos(picked);
    assert.equal(sidebarAd.paused, true, 'sidebar live ad is paused');
    assert.equal(cornerAd.paused, true, 'floating corner ad is paused');

    await guestWin.__agyAuroraWebMedia.ensurePlaying();
    assert.equal(mainMovie.paused, false, 'ensurePlaying resumes the main movie');

    instance.dispose();
  });

  test('a plain browser keeps the iframe, where video focus is reported unavailable', async () => {
    const { instance } = engineWithVideo();
    await instance.applyState({ enabled: true, backdropMode: 'web', webUrl: 'https://example.com/page', items: [], activeId: '' });
    assert.equal(instance.canWebVideoFocus(), false);
    assert.equal(instance.usesWebview(), false);
    instance.dispose();
  });

  test('HUD and web exit bar follow the locale and are rebuilt by setLocale', async () => {
    const d = createDom();
    const instance = engine.api.createWallpaperEngine({
      document: d.doc,
      window: d.win,
      resolveMediaUrl: item => item.mediaUrl,
      resolvePosterUrl: item => item.posterUrl,
      onHotkeyAction: () => {},
      locale: 'en',
    });
    const find = (node, pred) => {
      if (!node) return null;
      if (pred(node)) return node;
      for (const child of node.children || []) { const hit = find(child, pred); if (hit) return hit; }
      return null;
    };
    const huds = () => d.body.children.filter(c => c.id === 'agy-wallpaper-cinema-hud');
    const hudTitle = action => find(huds()[0], n => n.getAttribute?.('data-action') === action)?.getAttribute('title');

    await instance.applyState({ enabled: true, items: [landscapeItem], activeId: landscapeItem.id, layoutMode: 'cover' });
    assert.equal(instance.showCinemaHud(true), true);
    assert.equal(hudTitle('open-panel'), 'Open Aurora panel (Alt+A)');
    instance.setLocale('zh-CN');
    assert.equal(huds().length, 1, 'the old HUD is replaced, not duplicated');
    assert.equal(hudTitle('open-panel'), '打开极光面板 (Alt+A)');

    await instance.applyState({ enabled: true, backdropMode: 'web', webUrl: 'https://example.com/page', items: [], activeId: '' });
    assert.equal(instance.setWebInteractive(true), true);
    const exitText = () => find(d.doc.getElementById('agy-wallpaper-web-exit-bar'), n => n.getAttribute?.('data-action') === 'web-exit')?.textContent;
    assert.equal(exitText(), '返回写代码 (Esc)');
    instance.setLocale('en');
    assert.equal(exitText(), 'Back to coding (Esc)');
    assert.equal(instance.isWebInteractive(), true, 'switching language keeps interactive mode');
    instance.dispose();
  });

  test('in-place fullscreen activates and Esc exits it', async () => {
    const { d, instance } = engineWithVideo();

    await instance.applyState({
      enabled: true,
      backdropMode: 'web',
      webUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      webUseSmartEmbed: true,
      items: [],
      activeId: '',
    });

    assert.equal(instance.isWebInteractive(), false);
    assert.equal(instance.setWebInteractive(true), true, 'interactive fullscreen engages');
    assert.equal(d.documentElement.dataset.agyWpWebInteractive, 'on');
    const exitBar = d.doc.getElementById('agy-wallpaper-web-exit-bar');
    assert.ok(exitBar, 'an exit bar is mounted so the user can always leave');
    assert.ok(
      exitBar.children.some(c => c.getAttribute('data-action') === 'web-exit'),
      'the exit bar offers a explicit return control'
    );

    d.dispatchTo('doc', 'keydown', { code: 'Escape', key: 'Escape', target: d.body });
    assert.equal(instance.isWebInteractive(), false, 'Esc exits in-place fullscreen');
    assert.equal(d.documentElement.dataset.agyWpWebInteractive, undefined);

    instance.dispose();
  });

  test('an invalid web URL reports an error instead of mounting', async () => {
    const statuses = [];
    const d = createDom();
    const instance = engine.api.createWallpaperEngine({
      document: d.doc,
      window: d.win,
      onStatusChange: s => statuses.push(s),
    });

    await instance.applyState({ enabled: true, backdropMode: 'web', webUrl: 'javascript:alert(1)', items: [] });

    assert.ok(statuses.some(s => s.status === 'error'), 'an error status is emitted');
    assert.equal(d.doc.getElementById('agy-wp-web-frame'), null, 'nothing is mounted for an unsafe URL');
    instance.dispose();
  });

  test('HUD peek mode survives closing or auto-hiding the floating HUD, and exits on Esc or Alt+V', async () => {
    const { d, instance } = engineWithVideo();
    const find = (node, pred) => {
      if (pred(node)) return node;
      for (const child of node.children || []) { const hit = find(child, pred); if (hit) return hit; }
      return null;
    };
    try {
      await instance.applyState({ enabled: true, items: [landscapeItem], activeId: landscapeItem.id, layoutMode: 'cover' });

      assert.equal(instance.showCinemaHud(false), true);
      const hud = d.body.children.find(c => c.id === 'agy-wallpaper-cinema-hud');
      const peekBtn = find(hud, n => n.getAttribute?.('data-action') === 'peek');
      const closeBtn = find(hud, n => n.getAttribute?.('data-action') === 'close');
      assert.ok(peekBtn && closeBtn);

      // Turn on Peek via HUD eye button
      peekBtn.dispatchEvent({ type: 'click' });
      assert.equal(d.documentElement.dataset.agyWpPeek, 'on', 'peek engages');

      // Auto-hide after pointerleave must NOT cancel Peek
      hud.dispatchEvent({ type: 'mouseleave' });
      await new Promise(resolve => setTimeout(resolve, 980));
      assert.equal(hud.dataset.open, 'false', 'HUD auto-hides after pointerleave');
      assert.equal(d.documentElement.dataset.agyWpPeek, 'on', 'auto-hiding the HUD preserves peek mode');

      // Re-open HUD and click X close button: still preserves Peek
      assert.equal(instance.showCinemaHud(true), true);
      closeBtn.dispatchEvent({ type: 'click' });
      assert.equal(hud.dataset.open, 'false', 'clicking close hides the HUD');
      assert.equal(d.documentElement.dataset.agyWpPeek, 'on', 'closing the HUD preserves peek mode');

      // Esc exits Peek even while the HUD is already hidden
      d.dispatchTo('doc', 'keydown', { code: 'Escape', key: 'Escape', target: d.body });
      assert.equal(d.documentElement.dataset.agyWpPeek, undefined, 'Esc exits peek mode cleanly');

      // Alt+V toggles Peek on and off independently
      d.dispatchTo('doc', 'keydown', { code: 'KeyV', key: 'v', altKey: true, target: d.body });
      assert.equal(d.documentElement.dataset.agyWpPeek, 'on', 'Alt+V turns peek on');
      d.dispatchTo('doc', 'keydown', { code: 'KeyV', key: 'v', altKey: true, target: d.body });
      assert.equal(d.documentElement.dataset.agyWpPeek, undefined, 'Alt+V turns peek off');
    } finally {
      instance.dispose();
    }
  });

  test('webview hides guest scrollbars in fullscreen backdrop, switches to dark slim scrollbar when docked, and video-focus never overrides html/body overflow', async () => {
    const d = createDom();
    const execs = [];
    const realCreate = d.doc.createElement;
    d.doc.createElement = tag => {
      const el = realCreate(tag);
      if (String(tag).toLowerCase() === 'webview') {
        el.loadURL = () => {};
        el.setAudioMuted = () => {};
        el.executeJavaScript = code => { execs.push(code); return Promise.resolve(true); };
      }
      return el;
    };
    const instance = engine.api.createWallpaperEngine({ document: d.doc, window: d.win });
    try {
      await instance.applyState({ enabled: true, backdropMode: 'web', webUrl: 'https://video.example.com/watch/9', items: [], activeId: '' });
      d.doc.getElementById('agy-wp-web-frame').dispatchEvent({ type: 'dom-ready' });
      await new Promise(resolve => setTimeout(resolve, 10));
      assert.match(execs.at(-1), /armBackgroundPlay\("hidden"\)/, 'fullscreen web backdrop hides page scrollbars on dom-ready');

      // Docking into Built-in Browser switches to sleek dark scrollbar
      instance.setWebViewportRect({ left: 40, top: 80, width: 900, height: 520 });
      assert.match(execs.at(-1), /setScrollbarMode\("dark"\)/, 'docked browser uses dark slim scrollbar');

      // Undocking back to fullscreen wallpaper hides scrollbar again
      instance.setWebViewportRect(null);
      assert.match(execs.at(-1), /setScrollbarMode\("hidden"\)/, 'undocking hides scrollbar again');

      // Video focus script must never tag html/body with path (which previously reset overflow:visible and leaked a white scrollbar)
      await instance.setWebVideoFocus(true);
      const focusCode = execs.at(-1);
      assert.match(focusCode, /el !== document\.body && el !== document\.documentElement/, 'ancestor walk stops before body/html');
      assert.match(focusCode, /::-webkit-scrollbar\{display:none!important;width:0!important;height:0!important\}/, 'focus CSS hides webkit scrollbars');
      assert.match(focusCode, /width:100%!important;height:100%!important/, 'focus video uses exact 100% bounds instead of 100vw');
    } finally {
      instance.dispose();
    }
  });
});

// --- custom hotkeys -------------------------------------------------------

describe('custom hotkeys and unbinding', () => {
  async function engineForHotkeys() {
    const actions = [];
    const d = createDom();
    const instance = engine.api.createWallpaperEngine({
      document: d.doc,
      window: d.win,
      onHotkeyAction: a => actions.push(a),
    });
    await instance.applyState({ enabled: true, items: [landscapeItem], activeId: landscapeItem.id, layoutMode: 'cover' });
    return { d, instance, actions };
  }

  test('setHotkeys rebinds an action to a new chord', async () => {
    const { d, instance, actions } = await engineForHotkeys();

    instance.setHotkeys({ nextWallpaper: 'Ctrl+Alt+N' });

    d.dispatchTo('doc', 'keydown', { code: 'Digit2', key: '2', altKey: true, target: d.body });
    assert.equal(actions.includes('nextWallpaper'), false, 'the previous chord is unbound');

    d.dispatchTo('doc', 'keydown', { code: 'KeyN', key: 'n', ctrlKey: true, altKey: true, target: d.body });
    assert.equal(actions.includes('nextWallpaper'), true, 'the new chord fires the action');

    instance.dispose();
  });

  test('an empty hotkey unbinds the action entirely', async () => {
    const { d, instance, actions } = await engineForHotkeys();

    instance.setHotkeys({ nextWallpaper: '' });
    d.dispatchTo('doc', 'keydown', { code: 'Digit2', key: '2', altKey: true, target: d.body });
    assert.equal(actions.includes('nextWallpaper'), false, 'an unbound action never fires');

    instance.dispose();
  });

  test('hotkey recording suppresses dispatch while the recorder is open', async () => {
    const { d, instance, actions } = await engineForHotkeys();

    instance.setHotkeyRecording(true);
    d.dispatchTo('doc', 'keydown', { code: 'Digit2', key: '2', altKey: true, target: d.body });
    assert.equal(actions.includes('nextWallpaper'), false, 'recording swallows the chord');

    instance.setHotkeyRecording(false);
    d.dispatchTo('doc', 'keydown', { code: 'Digit2', key: '2', altKey: true, target: d.body });
    assert.equal(actions.includes('nextWallpaper'), true, 'dispatch resumes after recording');

    instance.dispose();
  });
});

// --- capturePosterFromMedia ----------------------------------------------

describe('capturePosterFromMedia', () => {
  test('returns an empty poster when the environment has no canvas support', async () => {
    const blank = await engine.api.capturePosterFromMedia({ name: 'x.mp4', type: 'video/mp4' }, 'video/mp4', {});
    assert.deepEqual(
      { width: blank.width, height: blank.height, posterDataUrl: blank.posterDataUrl },
      { width: 0, height: 0, posterDataUrl: '' }
    );
  });
});
