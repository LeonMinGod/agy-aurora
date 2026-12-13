// AGY Aurora — shared DOM stub for the browser scripts.
//
// `lib/wallpaper-engine.js`, `lib/wallpaper-ui.js` and `lib/aurora-client.js` are
// classic browser IIFEs. These tests need them to run under Node, so this module
// builds just enough of `document` / `window` for them: element children,
// attributes, a small selector matcher, event dispatch, timers, observers.
// It is deliberately tiny — no layout, no CSS — but it *is* a real tree, so a
// test can assert what was mounted and where it lives.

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

export function createDomEnvironment() {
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
      lang: '',
      textContent: '',
      innerHTML: '',
      hidden: false,
      checked: false,
      disabled: false,
      value: '',
      type: '',
      title: '',
      open: false,
      isConnected: true,
      style: {
        _props: new Map(),
        setProperty(key, value) { this._props.set(key, String(value)); },
        getPropertyValue(key) { return this._props.get(key) || ''; }
      },
      // Like the real DOM, inserting a node that already has a parent moves it.
      appendChild(child) { child.parentNode?.removeChild?.(child); child.parentNode = this; this.children.push(child); return child; },
      append(...nodes) { for (const node of nodes) if (node) this.appendChild(node); },
      prepend(...nodes) {
        const ref = this.children[0] || null;
        for (const node of nodes) {
          if (!node) continue;
          if (ref) this.insertBefore(node, ref); else this.appendChild(node);
        }
      },
      insertBefore(child, ref) {
        if (child === ref) return child;
        child.parentNode?.removeChild?.(child);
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
      replaceChildren(...nodes) {
        for (const child of this.children) child.parentNode = null;
        this.children = [];
        for (const node of nodes) if (node) this.appendChild(node);
      },
      replaceWith(node) {
        const parent = this.parentNode;
        if (!parent) return;
        const at = parent.children.indexOf(this);
        if (at < 0) return;
        if (node) { node.parentNode = parent; parent.children[at] = node; } else { parent.children.splice(at, 1); }
        this.parentNode = null;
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
      *walk() {
        for (const child of this.children) {
          yield child;
          yield* child.walk();
        }
      },
      get childElementCount() { return this.children.length; },
      getBoundingClientRect() { return { width: 264, height: 900, top: 0, left: 0 }; },
      animate() { return { cancel() {}, finished: Promise.resolve() }; },
      play() { return Promise.resolve(); },
      pause() {},
      load() {},
      focus() { doc.activeElement = this; },
      blur() { if (doc.activeElement === this) doc.activeElement = null; }
    };

    Object.defineProperty(el, 'className', {
      get() { return el.classList.value; },
      set(value) {
        el.classList = makeClassList();
        String(value || '').split(/\s+/).filter(Boolean).forEach(name => el.classList.add(name));
      },
      configurable: true
    });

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
    Object.defineProperty(el, 'firstChild', {
      get() { return el.children[0] || null; },
      configurable: true
    });
    Object.defineProperty(el, 'ownerDocument', {
      get() { return doc; },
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
    activeElement: null,
    hasFocus: () => true,
    createElement: tag => makeElement(tag),
    createDocumentFragment: () => makeElement('fragment'),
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
    // An Electron renderer: never same-origin with the loopback Studio server.
    location: { origin: 'vscode-file://vscode-app', href: 'vscode-file://vscode-app/index.html', protocol: 'vscode-file:', search: '' },
    navigator: { language: 'zh-CN', userAgent: 'agy-aurora-test' },
    history: { replaceState() {} },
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
    Date,
    URL: globalThis.URL,
    AbortController: globalThis.AbortController,
    ResizeObserver: class { observe() {} disconnect() {} },
    MutationObserver: class {
      constructor(cb) { this.cb = cb; }
      observe() {}
      disconnect() {}
    }
  };
  win.document = doc;
  // Scripts reach the window through `doc.defaultView`, exactly like a browser.
  doc.defaultView = win;

  return {
    doc,
    win,
    body,
    head,
    documentElement,
    fire,
    listenerCount: () => {
      let total = 0;
      for (const set of listeners.values()) total += set.length;
      return total;
    }
  };
}
