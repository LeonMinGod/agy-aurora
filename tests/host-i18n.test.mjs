import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';

import { createWallpaperStore } from '../lib/wallpaper-store.mjs';
import { startWallpaperMediaServer } from '../sidecars/aurora/main.mjs';

const HOST_I18N_SRC = readFileSync(new URL('../lib/host-i18n.js', import.meta.url), 'utf8');

function loadHostI18n(extra = {}) {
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
    ...extra,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(HOST_I18N_SRC, sandbox, { filename: 'host-i18n.js' });
  return sandbox.__agyAuroraHostI18n;
}

/** Minimal DOM implementation with TreeWalker + MutationObserver for i18n tests. */
function makeMiniDom() {
  class MiniText {
    constructor(value, parent) {
      this.nodeType = 3;
      this.nodeValue = value;
      this.parentElement = parent;
      this.parentNode = parent;
      this.isConnected = true;
    }
    get textContent() { return this.nodeValue; }
  }

  class MiniElement {
    constructor(tag, attrs = {}, parent = null) {
      this.nodeType = 1;
      this.tagName = tag.toUpperCase();
      this.attrs = new Map(Object.entries(attrs));
      this.id = attrs.id || '';
      this.className = attrs.class || '';
      this.parentElement = parent;
      this.parentNode = parent;
      this.childNodes = [];
      this.children = [];
      this.isConnected = true;
    }
    append(child) {
      child.parentElement = this;
      child.parentNode = this;
      this.childNodes.push(child);
      if (child.nodeType === 1) this.children.push(child);
      return child;
    }
    addText(str) {
      return this.append(new MiniText(str, this));
    }
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
    setAttribute(k, v) { this.attrs.set(k, String(v)); if (k === 'id') this.id = String(v); }
    hasAttribute(k) { return this.attrs.has(k); }
    removeAttribute(k) { this.attrs.delete(k); }
    matches(selector) {
      if (!selector) return false;
      return selector.split(',').map(s => s.trim()).filter(Boolean).some(part => {
        if (part.startsWith('#')) return this.id === part.slice(1);
        if (part.startsWith('.')) return this.className.split(/\s+/).includes(part.slice(1));
        if (part.startsWith('[')) {
          const m = part.match(/^\[([^\]=*^$]+)(?:([*^$]?)=["']?([^"'\]]*)["']?)?\]$/);
          if (!m) return false;
          const [, attr, op, val] = m;
          if (!this.attrs.has(attr)) return false;
          if (!op && val === undefined) return true;
          const cur = this.attrs.get(attr);
          if (op === '*') return cur.includes(val);
          if (op === '^') return cur.startsWith(val);
          if (op === '$') return cur.endsWith(val);
          return cur === val;
        }
        return this.tagName === part.toUpperCase();
      });
    }
    closest(selector) {
      let cur = this;
      while (cur && cur.nodeType === 1) {
        if (cur.matches(selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelectorAll() { return []; }
    get childElementCount() { return this.children.length; }
  }

  const body = new MiniElement('body');
  const NodeFilter = { SHOW_TEXT: 4, SHOW_ELEMENT: 1, FILTER_ACCEPT: 1, FILTER_REJECT: 2 };
  const doc = {
    nodeType: 9,
    body,
    createTreeWalker(root, _mask, filter) {
      const nodes = [];
      function walk(node) {
        for (const child of node.childNodes || []) {
          const decision = filter?.acceptNode ? filter.acceptNode(child) : NodeFilter.FILTER_ACCEPT;
          if (decision === NodeFilter.FILTER_REJECT) continue;
          if (decision === NodeFilter.FILTER_ACCEPT) nodes.push(child);
          if (child.nodeType === 1) walk(child);
        }
      }
      walk(root);
      let idx = 0;
      return { nextNode: () => (idx < nodes.length ? nodes[idx++] : null) };
    }
  };

  let observerConnected = false;
  class MiniObserver {
    observe() { observerConnected = true; }
    disconnect() { observerConnected = false; }
  }

  const storage = new Map();
  const win = {
    document: doc,
    NodeFilter,
    MutationObserver: MiniObserver,
    localStorage: {
      getItem: k => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
    },
  };

  return { win, doc, body, MiniElement, isObserving: () => observerConnected };
}

describe('host UI localization engine (lib/host-i18n.js)', () => {
  test('translates core Antigravity UI strings to zh-CN and zh-TW', () => {
    const i18n = loadHostI18n();
    assert.equal(i18n.t('New Conversation', 'zh-CN'), '新建会话');
    assert.equal(i18n.t('Automations', 'zh-CN'), '自动化');
    assert.equal(i18n.t('Customizations', 'zh-CN'), '自定义');
    assert.equal(i18n.t('Settings', 'zh-CN'), '设置');
    assert.equal(i18n.t('Settings', 'zh-TW'), '設定');
    assert.equal(i18n.t('Customizations', 'zh-TW'), '自訂');
    assert.equal(i18n.t('New Conversation', 'en'), 'New Conversation');
  });

  test('localizes host DOM, protects Aurora UI and user/code blocks, and restores cleanly on en/dispose', () => {
    const { win, doc, body, MiniElement, isObserving } = makeMiniDom();
    const nav = body.append(new MiniElement('nav'));
    const newConvBtn = nav.append(new MiniElement('button'));
    const newConvText = newConvBtn.addText('New Conversation');
    const autoLink = nav.append(new MiniElement('a', { href: '/automations' }));
    const autoText = autoLink.addText('Automations');
    const searchInput = nav.append(new MiniElement('input', { placeholder: 'Search conversations...' }));

    // Protected areas: Aurora's own overlay + user message + code block
    const auroraOverlay = body.append(new MiniElement('div', { id: 'agy-aurora-panel-overlay' }));
    const auroraLabel = auroraOverlay.addText('Settings');
    const userMsg = body.append(new MiniElement('div', { 'data-testid': 'user-input-step' }));
    const userText = userMsg.addText('New Conversation');
    const codeBlock = body.append(new MiniElement('code'));
    const codeText = codeBlock.addText('Automations');

    const i18n = loadHostI18n({ window: win, document: doc });
    const loc = i18n.createLocalizer({ window: win, document: doc, language: 'zh-CN' });

    assert.equal(isObserving(), true);
    assert.equal(newConvText.nodeValue, '新建会话');
    assert.equal(autoText.nodeValue, '自动化');
    assert.equal(searchInput.getAttribute('placeholder'), '搜索会话…');
    assert.equal(auroraLabel.nodeValue, 'Settings', 'Aurora overlay UI is never rewritten');
    assert.equal(userText.nodeValue, 'New Conversation', 'User message is never rewritten');
    assert.equal(codeText.nodeValue, 'Automations', 'Code block is never rewritten');

    // Live switch to zh-TW
    loc.apply('zh-TW', true);
    assert.equal(newConvText.nodeValue, '新增會話');
    assert.equal(autoText.nodeValue, '自動化');

    // Live switch to en restores originals and disconnects observer
    loc.apply('en', true);
    assert.equal(newConvText.nodeValue, 'New Conversation');
    assert.equal(autoText.nodeValue, 'Automations');
    assert.equal(searchInput.getAttribute('placeholder'), 'Search conversations...');
    assert.equal(isObserving(), false);

    // Switch back and dispose
    loc.apply('zh-CN', true);
    assert.equal(newConvText.nodeValue, '新建会话');
    loc.dispose();
    assert.equal(newConvText.nodeValue, 'New Conversation');
    assert.equal(isObserving(), false);
  });

  test('store persists hostLanguage with opt-in en default and sidecar bundles host-i18n.js', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'agy-aurora-i18n-'));
    try {
      const store = createWallpaperStore(dir);
      const initial = await store.getState();
      assert.equal(initial.hostLanguage, 'en');

      const cn = await store.updateConfig({ hostLanguage: 'zh-CN' });
      assert.equal(cn.hostLanguage, 'zh-CN');

      const tw = await store.updateConfig({ hostLanguage: 'zh-TW' });
      assert.equal(tw.hostLanguage, 'zh-TW');

      const off = await store.updateConfig({ hostLanguage: 'en' });
      assert.equal(off.hostLanguage, 'en');

      // Invalid values are ignored
      const kept = await store.updateConfig({ hostLanguage: 'klingon' });
      assert.equal(kept.hostLanguage, 'en');

      const srv = await startWallpaperMediaServer({
        port: 0,
        token: 'test-token',
        dataDir: dir,
        windowBridge: false,
        log: () => {},
      });
      try {
        const bundle = srv.getBootBundle();
        assert.ok(bundle?.source?.includes('__agyAuroraHostI18n'), 'boot bundle includes host-i18n.js');
      } finally {
        await srv.close();
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
