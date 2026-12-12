import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';

import { createWallpaperStore } from '../lib/wallpaper-store.mjs';
import { createDomEnvironment } from './helpers/dom-stub.mjs';

const ENGINE_SRC = readFileSync(new URL('../lib/wallpaper-engine.js', import.meta.url), 'utf8');

function extractVideoFocusSource() {
  // Run engine module in a stubbed window to confirm syntax and inspect the embedded focus script
  // by executing a mock webview guest.
  const dom = createDomEnvironment();
  const sandbox = {
    console,
    Date,
    Map,
    Set,
    WeakSet,
    RegExp,
    Object,
    Array,
    String,
    Number,
    Boolean,
    Math,
    URL,
    URLSearchParams,
    Promise,
    AbortController,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    window: dom.win,
    document: dom.doc,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(ENGINE_SRC, sandbox, { filename: 'wallpaper-engine.js' });
  return { engineFactory: sandbox.__agyWallpaperEngine, dom };
}

/** Mini multi-document DOM with nested same-origin iframe support for VIDEO_FOCUS_SOURCE tests. */
function makeFrameDoc(ownerWin, { width = 1280, height = 720 } = {}) {
  class MiniEl {
    constructor(tag, { w = 0, h = 0, left = 0, top = 0, attrs = {} } = {}, docRef) {
      this.tagName = tag.toUpperCase();
      this.ownerDocument = docRef;
      this.parentElement = null;
      this.children = [];
      this.attrs = new Map(Object.entries(attrs));
      this.id = attrs.id || '';
      this.className = attrs.class || '';
      this.clientWidth = w;
      this.clientHeight = h;
      this._rect = { width: w, height: h, left, top, right: left + w, bottom: top + h };
      this.isConnected = true;
      this.textContent = '';
    }
    appendChild(child) {
      child.parentElement = this;
      this.children.push(child);
      return child;
    }
    remove() {
      if (this.parentElement) {
        this.parentElement.children = this.parentElement.children.filter(c => c !== this);
        this.parentElement = null;
      }
      this.isConnected = false;
    }
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
    setAttribute(k, v) { this.attrs.set(k, String(v)); if (k === 'id') this.id = String(v); }
    removeAttribute(k) { this.attrs.delete(k); }
    getBoundingClientRect() { return this._rect; }
    closest() { return null; }
  }

  const doc = {
    defaultView: ownerWin,
    title: 'Test Page',
    createElement(tag) { return new MiniEl(tag, {}, doc); },
    getElementById(id) {
      let hit = null;
      const walk = el => {
        if (!el || hit) return;
        if (el.id === id) { hit = el; return; }
        for (const c of el.children || []) walk(c);
      };
      walk(doc.documentElement);
      return hit;
    },
    querySelector(sel) { return doc.querySelectorAll(sel)[0] || null; },
    querySelectorAll(sel) {
      const out = [];
      const attrEq = sel.match(/^\[([^\]=]+)=([^\]]+)\]$/);
      const attrHas = sel.match(/^\[([^\]=]+)\]$/);
      const walk = el => {
        if (!el) return;
        let ok = false;
        if (attrEq) ok = el.getAttribute(attrEq[1]) === attrEq[2];
        else if (attrHas) ok = el.getAttribute(attrHas[1]) !== null;
        else ok = el.tagName === sel.toUpperCase();
        if (ok) out.push(el);
        for (const c of el.children || []) walk(c);
      };
      walk(doc.documentElement);
      return out;
    },
    addEventListener() {},
  };
  doc.documentElement = new MiniEl('html', { w: width, h: height }, doc);
  doc.head = doc.documentElement.appendChild(new MiniEl('head', {}, doc));
  doc.body = doc.documentElement.appendChild(new MiniEl('body', { w: width, h: height }, doc));
  return { doc, MiniEl };
}

describe('nested-iframe video focus & workspace backdrop region', () => {
  test('focusing a <video> inside a same-origin nested <iframe> marks BOTH outer iframe and inner video (no black screen)', async () => {
    const { engineFactory, dom } = extractVideoFocusSource();
    let capturedScript = '';

    // Build a real engine instance with a mock webview guest to capture the exact VIDEO_FOCUS_SOURCE expression.
    const origCreate = dom.doc.createElement.bind(dom.doc);
    let mockGuest = null;
    dom.doc.createElement = tag => {
      const el = origCreate(tag);
      if (String(tag).toLowerCase() === 'webview') {
        el.loadURL = () => {};
        el.getURL = () => 'https://example.com/watch';
        el.getTitle = () => 'Watch';
        el.executeJavaScript = expr => {
          if (String(expr).includes('__agyAuroraVideoFocus')) capturedScript = String(expr);
          return Promise.resolve(true);
        };
        mockGuest = el;
      }
      return el;
    };

    const eng = engineFactory.createWallpaperEngine({ window: dom.win, document: dom.doc });
    eng.applyState({ enabled: true, backdropMode: 'web', webUrl: 'https://example.com/watch', backdropRegion: 'workspace' });
    assert.ok(mockGuest, 'webview guest created');
    mockGuest.dispatchEvent({ type: 'dom-ready' });
    await eng.setWebVideoFocus(true, { autoPlay: true });
    assert.ok(capturedScript.includes('__agyAuroraVideoFocus'), 'captured focus script');

    // Now run the captured focus script against a nested-iframe DOM!
    const topWin = {
      innerWidth: 1280,
      innerHeight: 720,
      MutationObserver: class { observe() {} disconnect() {} },
      getComputedStyle: () => ({ position: 'static' }),
      setTimeout,
      clearTimeout,
      addEventListener() {},
      console, Date, Map, Set, WeakSet, RegExp, Object, Array, String, Number, Boolean, Math, Promise,
    };
    const { doc: topDoc, MiniEl: TopEl } = makeFrameDoc(topWin);
    topWin.document = topDoc;
    topWin.window = topWin;
    topWin.globalThis = topWin;

    const wrapper = topDoc.body.appendChild(new TopEl('div', { w: 960, h: 540 }, topDoc));
    const iframeEl = wrapper.appendChild(new TopEl('iframe', { w: 960, h: 540 }, topDoc));

    const childWin = { frameElement: iframeEl, innerWidth: 960, innerHeight: 540 };
    const { doc: childDoc, MiniEl: ChildEl } = makeFrameDoc(childWin, { width: 960, height: 540 });
    iframeEl.contentDocument = childDoc;
    iframeEl.contentWindow = childWin;

    const playerBox = childDoc.body.appendChild(new ChildEl('div', { w: 960, h: 540, attrs: { class: 'dplayer' } }, childDoc));
    const videoEl = playerBox.appendChild(new ChildEl('video', { w: 960, h: 540 }, childDoc));
    videoEl.duration = 2700;
    videoEl.readyState = 4;
    videoEl.videoWidth = 1920;
    videoEl.videoHeight = 1080;
    videoEl.currentSrc = 'https://cdn.example.com/ep01.m3u8';
    videoEl.paused = false;
    videoEl.play = () => Promise.resolve();

    const ok = vm.runInNewContext(capturedScript, topWin, { filename: 'video-focus.js' });
    assert.equal(ok, true, 'focus applied cleanly');

    // Crucial assertions: BOTH the outer <iframe> AND the inner <video> are marked media + styled!
    assert.equal(iframeEl.getAttribute('data-agy-aurora-focus'), 'media', 'outer <iframe> stays visible and fullscreen');
    assert.equal(wrapper.getAttribute('data-agy-aurora-focus'), 'path', 'outer wrapper marked as path');
    assert.ok(topDoc.getElementById('agy-aurora-video-focus-style'), 'top document has focus stylesheet');

    assert.equal(videoEl.getAttribute('data-agy-aurora-focus'), 'media', 'inner <video> marked as media');
    assert.equal(playerBox.getAttribute('data-agy-aurora-focus'), 'path', 'inner player container marked as path');
    assert.ok(childDoc.getElementById('agy-aurora-video-focus-style'), 'child iframe document has focus stylesheet');

    // Turning focus off removes attributes & styles from BOTH documents cleanly.
    const offRes = vm.runInNewContext('window.__agyAuroraVideoFocus.set(false)', topWin);
    assert.equal(offRes, false);
    assert.equal(iframeEl.getAttribute('data-agy-aurora-focus'), null);
    assert.equal(videoEl.getAttribute('data-agy-aurora-focus'), null);
    assert.equal(topDoc.getElementById('agy-aurora-video-focus-style'), null);
    assert.equal(childDoc.getElementById('agy-aurora-video-focus-style'), null);

    eng.dispose();
  });

  test('falls back to large cross-origin player <iframe> even when a tiny ad <video> exists on the page', async () => {
    const { engineFactory, dom } = extractVideoFocusSource();
    let capturedScript = '';
    const origCreate = dom.doc.createElement.bind(dom.doc);
    let mockGuest = null;
    dom.doc.createElement = tag => {
      const el = origCreate(tag);
      if (String(tag).toLowerCase() === 'webview') {
        el.loadURL = () => {};
        el.executeJavaScript = expr => {
          if (String(expr).includes('__agyAuroraVideoFocus')) capturedScript = String(expr);
          return Promise.resolve(true);
        };
        mockGuest = el;
      }
      return el;
    };
    const eng = engineFactory.createWallpaperEngine({ window: dom.win, document: dom.doc });
    eng.applyState({ enabled: true, backdropMode: 'web', webUrl: 'https://example.com/movie' });
    mockGuest.dispatchEvent({ type: 'dom-ready' });
    await eng.setWebVideoFocus(true, { autoPlay: true });

    const topWin = {
      innerWidth: 1280,
      innerHeight: 720,
      MutationObserver: class { observe() {} disconnect() {} },
      getComputedStyle: () => ({ position: 'static' }),
      setTimeout, clearTimeout, addEventListener() {},
      console, Date, Map, Set, WeakSet, RegExp, Object, Array, String, Number, Boolean, Math, Promise,
    };
    const { doc: topDoc, MiniEl: TopEl } = makeFrameDoc(topWin);
    topWin.document = topDoc;
    topWin.window = topWin;
    topWin.globalThis = topWin;

    // Tiny ad video in sidebar + large cross-origin player iframe (contentDocument throws / null)
    const adAside = topDoc.body.appendChild(new TopEl('aside', { w: 200, h: 120 }, topDoc));
    adAside.appendChild(new TopEl('video', { w: 180, h: 100 }, topDoc));
    const playerIframe = topDoc.body.appendChild(new TopEl('iframe', { w: 960, h: 540 }, topDoc));
    Object.defineProperty(playerIframe, 'contentDocument', { get() { throw new Error('cross-origin'); } });

    const ok = vm.runInNewContext(capturedScript, topWin);
    assert.equal(ok, true, 'fell back to large cross-origin player iframe');
    assert.equal(playerIframe.getAttribute('data-agy-aurora-focus'), 'media');
    eng.dispose();
  });

  test('repeating identical backdrop bounds never rewrites the variables (no style thrash)', async () => {
    const { engineFactory, dom } = extractVideoFocusSource();
    const eng = engineFactory.createWallpaperEngine({ window: dom.win, document: dom.doc });
    eng.applyState({ enabled: true, backdropMode: 'web', webUrl: 'https://example.com', backdropRegion: 'workspace' });

    const htmlEl = dom.doc.documentElement;
    const writes = [];
    const realSet = htmlEl.style.setProperty.bind(htmlEl.style);
    htmlEl.style.setProperty = (name, value) => {
      if (name === '--agy-wp-region-left' || name === '--agy-wp-region-top') writes.push([name, value]);
      return realSet(name, value);
    };

    eng.setBackdropBounds({ left: 260, top: 38 });
    assert.equal(writes.length, 2, 'the first push writes both variables');

    // The wallpaper re-renders on every state push; repeating the same numbers
    // must be a no-op or a video wallpaper visibly stutters from style invalidation.
    for (let i = 0; i < 20; i += 1) eng.setBackdropBounds({ left: 260, top: 38 });
    assert.equal(writes.length, 2, 'identical bounds are never rewritten');

    eng.setBackdropBounds({ left: 300, top: 38 });
    assert.equal(writes.length, 4, 'a real change still applies (left + top rewritten once)');

    // Idempotent clear: repeated null pushes must not keep removing properties.
    eng.setBackdropBounds(null);
    eng.setBackdropBounds(null);
    assert.equal(htmlEl.style.getPropertyValue('--agy-wp-region-left'), '');
    assert.equal(htmlEl.style.getPropertyValue('--agy-wp-region-top'), '');

    eng.dispose();
  });

  test('engine and store handle backdropRegion workspace/window bounds and cleanup', async () => {
    const { engineFactory, dom } = extractVideoFocusSource();
    const eng = engineFactory.createWallpaperEngine({ window: dom.win, document: dom.doc });
    eng.applyState({ enabled: true, backdropMode: 'web', webUrl: 'https://example.com', backdropRegion: 'workspace' });
    eng.setBackdropBounds({ left: 260, top: 38 });
    assert.equal(dom.doc.documentElement.dataset.agyWpRegion, 'workspace');
    assert.equal(dom.doc.documentElement.style.getPropertyValue('--agy-wp-region-left'), '260px');
    assert.equal(dom.doc.documentElement.style.getPropertyValue('--agy-wp-region-top'), '38px');

    eng.applyState({ enabled: true, backdropMode: 'web', webUrl: 'https://example.com', backdropRegion: 'window' });
    assert.equal(dom.doc.documentElement.dataset.agyWpRegion, undefined);

    eng.dispose();
    assert.equal(dom.doc.documentElement.style.getPropertyValue('--agy-wp-region-left'), '');

    const dir = await mkdtemp(join(tmpdir(), 'agy-aurora-region-'));
    try {
      const store = createWallpaperStore(dir);
      const s0 = await store.getState();
      assert.equal(s0.backdropRegion, 'window');
      const s1 = await store.updateConfig({ backdropRegion: 'workspace' });
      assert.equal(s1.backdropRegion, 'workspace');
      const s2 = await store.updateConfig({ backdropRegion: 'invalid' });
      assert.equal(s2.backdropRegion, 'workspace');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
