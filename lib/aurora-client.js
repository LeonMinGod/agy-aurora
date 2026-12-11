// AGY Aurora — main-window backdrop client (classic browser script).
//
// Injected into the *host* window (AGY Lab / Antigravity) right after
// `wallpaper-engine.js` by `lib/window-bridge.mjs`. It is what turns the Studio's
// little preview into a backdrop for the whole application:
//
//   * mounts `globalThis.__agyWallpaperEngine.createWallpaperEngine(...)` on
//     `document.body`, so live GIF/video backdrops, 3-panel sync, web backdrop,
//     in-place fullscreen, the Ctrl+Alt cinema HUD and all custom hotkeys work
//     across the entire window;
//   * talks to AGY Aurora's own loopback Studio server for state, using the
//     scoped Studio token handed over in the bootstrap config (never the master
//     token, and never embedded in a `<video src>`);
//   * adds an `AGY 极光炫影` entry to the host's top-left sidebar navigation that
//     opens a dark-glass overlay holding the Studio UI mounted as *native DOM*
//     (`globalThis.__agyWallpaperStudio.mount`), with no `<iframe>` anywhere: the
//     renderer has no same-origin relationship with the loopback Studio server,
//     so framing it would be blocked (`X-Frame-Options` / frame-src) and paint a
//     blank white rectangle. The mounted panel drives this window's own live
//     `WallpaperEngine` directly, so no second engine is ever created and the
//   * pushes volume / mute / pause / playback-rate changes and the four global
//     hotkey actions back into the server, and re-reads state whenever the Studio
//     or the auto-rotator reports a change (`agy-aurora-changed`).
//
// Everything lives under the `agyAurora` / `agy-aurora` namespace so it can never
// collide with another plugin's DOM or globals, and `dispose()` removes every
// node, listener and timer it created.
(() => {
  'use strict';

  const CLIENT_VERSION = '1.1.1';
  const CHANGE_EVENT = 'agy-aurora-changed';
  const NAV_BTN_ID = 'agy-aurora-nav-btn';
  const OVERLAY_ID = 'agy-aurora-panel-overlay';
  const STYLE_ID = 'agy-aurora-client-style';
  const DEFAULT_POLL_MS = 20000;
  const CONTROL_DEBOUNCE_MS = 120;
  const REQUEST_TIMEOUT_MS = 8000;

  const AURORA_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">'
    + '<path d="M3 16.5c3.4 0 4.6-9 8-9s4.6 9 8 9"/>'
    + '<path d="M3 20.5c3.4 0 4.6-4.2 8-4.2s4.6 4.2 8 4.2"/>'
    + '<circle cx="16.6" cy="5.4" r="1.6"/>'
    + '</svg>';

  const CLIENT_CSS = `
#${NAV_BTN_ID} {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 30px;
  padding: 5px 8px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 13px;
  line-height: 1.2;
  text-align: left;
  cursor: pointer;
  opacity: 0.82;
  transition: background-color 120ms ease, opacity 120ms ease;
}
#${NAV_BTN_ID}:hover { background: color-mix(in srgb, CanvasText 8%, transparent); opacity: 1; }
#${NAV_BTN_ID}[data-agy-aurora-active="on"] {
  background: color-mix(in srgb, CanvasText 12%, transparent);
  opacity: 1;
}
#${NAV_BTN_ID} .agy-aurora-nav-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  flex: 0 0 auto;
  border-radius: 6px;
  background: linear-gradient(140deg, #8ab4ff 0%, #c58bff 48%, #ffb5a7 100%);
  color: #10131a;
  box-shadow: 0 0 12px rgba(160, 140, 255, 0.45);
}
#${NAV_BTN_ID} .agy-aurora-nav-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
#${OVERLAY_ID} {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  left: var(--agy-aurora-overlay-left, 260px);
  /* Below the engine's own cinema HUD (2147483640) and web exit bar so those
     always stay reachable, but above the app shell. */
  z-index: 2147482000;
  display: flex;
  flex-direction: column;
  padding: 0;
  gap: 0;
  /* Dark glass, never white: the live backdrop must shine through the panel and
     the panel must never flash a blank rectangle while it mounts. */
  background: rgba(14, 12, 16, 0.34);
  backdrop-filter: blur(14px) saturate(130%);
  -webkit-backdrop-filter: blur(14px) saturate(130%);
  color: #f6f1ee;
  border-left: 1px solid rgba(255, 255, 255, 0.12);
  contain: layout paint;
  animation: agy-aurora-overlay-in 140ms ease-out;
}
@keyframes agy-aurora-overlay-in {
  from { opacity: 0; transform: translateY(4px); }
  to { opacity: 1; transform: none; }
}
#${OVERLAY_ID}[hidden] { display: none !important; }
/* The engine's in-place web takeover owns the whole window: get out of the way. */
html[data-agy-wp-web-interactive="on"] #${OVERLAY_ID} { display: none !important; }
#${OVERLAY_ID} .agy-aurora-overlay-body {
  flex: 1 1 auto;
  width: 100%;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  overscroll-behavior: contain;
  border-radius: 14px;
  background: rgba(14, 12, 16, 0.34) !important;
  backdrop-filter: blur(14px) !important;
  -webkit-backdrop-filter: blur(14px) !important;
  color: #f6f1ee;
  box-shadow: 0 18px 60px rgba(0, 0, 0, 0.38);
}
#${OVERLAY_ID} .agy-aurora-overlay-body:empty::after {
  content: 'AGY 极光炫影';
  display: grid;
  place-items: center;
  min-height: 160px;
  font-size: 13px;
  opacity: 0.6;
}
`;

  /** Normalize the `<base>/api/wallpaper` API root into `{ apiBase, apiOrigin }`. */
  function resolveApiRoot(apiBase, win) {
    const raw = typeof apiBase === 'string' && apiBase.trim() ? apiBase.trim().replace(/\/+$/, '') : '/api/wallpaper';
    if (/^https?:\/\//i.test(raw)) {
      try {
        return { apiBase: raw, apiOrigin: new URL(raw).origin };
      } catch {
        // fall through to the relative branch
      }
    }
    const here = win?.location?.origin && win.location.origin !== 'null' ? win.location.origin : '';
    return { apiBase: raw, apiOrigin: /^https?:\/\//i.test(here) ? here : '' };
  }

  /** Media URLs from `/state` are root-relative: rebase them onto the Studio origin. */
  function absolutize(url, apiOrigin) {
    if (typeof url !== 'string' || !url) return '';
    if (/^(?:https?:|blob:|data:)/i.test(url)) return url;
    if (url.charCodeAt(0) === 47) return apiOrigin ? `${apiOrigin}${url}` : url;
    return url;
  }

  function withRebasedUrls(state, apiOrigin) {
    if (!state || typeof state !== 'object' || !apiOrigin) return state;
    const fix = item => (item && typeof item === 'object'
      ? { ...item, mediaUrl: absolutize(item.mediaUrl, apiOrigin), posterUrl: absolutize(item.posterUrl, apiOrigin) }
      : item);
    const out = { ...state };
    if (Array.isArray(state.items)) out.items = state.items.map(fix);
    if (state.item) out.item = fix(state.item);
    return out;
  }

  function createAuroraClient(config = {}) {
    // `window` / `document` resolve to the injected scope when the bridge evaluates
    // this bundle (and to the real globals in a normal page).
    const hostWindow = typeof window !== 'undefined' ? window : globalThis.window;
    const hostDocument = typeof document !== 'undefined' ? document : globalThis.document;
    const win = config.window || hostWindow;
    const doc = config.document || win?.document || hostDocument;
    if (!win || !doc) throw new Error('No window/document available');
    const apiRoot = resolveApiRoot(config.apiBase, win);
    const label = typeof config.label === 'string' && config.label.trim() ? config.label.trim() : 'AGY 极光炫影';
    const pollMs = Number.isFinite(config.pollMs) && config.pollMs >= 0 ? config.pollMs : DEFAULT_POLL_MS;
    const wantSidebar = config.sidebar !== false;
    const wantOverlay = config.overlay !== false;

    const timers = new Set();
    const intervals = new Set();
    const cleanups = [];
    let token = typeof config.token === 'string' ? config.token : '';
    let studioUrl = typeof config.studioUrl === 'string' ? config.studioUrl : '';
    let booted = false;
    let disposed = false;
    let state = null;
    let engine = null;
    let navBtn = null;
    let overlay = null;
    let overlayBody = null;
    let studioHandle = null;
    let overlayOpen = false;
    let mountObserver = null;
    let controlTimer = null;
    let pendingControl = null;
    let lastError = '';

    const setTimeoutImpl = win.setTimeout ? win.setTimeout.bind(win) : setTimeout;
    const clearTimeoutImpl = win.clearTimeout ? win.clearTimeout.bind(win) : clearTimeout;
    const setIntervalImpl = win.setInterval ? win.setInterval.bind(win) : setInterval;
    const clearIntervalImpl = win.clearInterval ? win.clearInterval.bind(win) : clearInterval;

    function later(fn, ms) {
      const id = setTimeoutImpl(() => {
        timers.delete(id);
        if (!disposed) fn();
      }, ms);
      timers.add(id);
      return id;
    }

    function every(fn, ms) {
      if (!(ms > 0)) return 0;
      const id = setIntervalImpl(() => {
        if (!disposed) fn();
      }, ms);
      intervals.add(id);
      return id;
    }

    function on(target, type, handler, options) {
      if (!target?.addEventListener) return;
      target.addEventListener(type, handler, options);
      cleanups.push(() => {
        try { target.removeEventListener?.(type, handler, options); } catch {}
      });
    }

    function fetchImpl() {
      const impl = typeof win.fetch === 'function' ? win.fetch.bind(win) : globalThis.fetch;
      if (typeof impl !== 'function') throw new Error('fetch is unavailable');
      return impl;
    }

    /** Token-authenticated JSON call against the Studio API. */
    async function api(pathname, { method = 'GET', body = null } = {}) {
      const url = `${apiRoot.apiOrigin}${apiRoot.apiBase}${pathname}`;
      const controller = typeof win.AbortController === 'function' ? new win.AbortController() : null;
      let timer = 0;
      if (controller) {
        timer = setTimeoutImpl(() => controller.abort(), REQUEST_TIMEOUT_MS);
        timers.add(timer);
      }
      try {
        const headers = { 'x-agy-sidecar-token': token, accept: 'application/json' };
        if (body !== null) headers['content-type'] = 'application/json';
        const res = await fetchImpl()(url, {
          method,
          headers,
          body: body === null ? undefined : JSON.stringify(body),
          signal: controller?.signal,
          cache: 'no-store',
          credentials: 'omit',
          mode: 'cors'
        });
        if (res.status === 401) {
          lastError = 'unauthorized';
          emitStatus();
          return null;
        }
        if (!res.ok) {
          lastError = `HTTP ${res.status}`;
          emitStatus();
          return null;
        }
        lastError = '';
        return await res.json();
      } catch (error) {
        lastError = String(error?.message || error);
        emitStatus();
        return null;
      } finally {
        if (timer) {
          clearTimeoutImpl(timer);
          timers.delete(timer);
        }
      }
    }

    function emitStatus() {
      if (typeof config.onStatusChange !== 'function') return;
      try {
        config.onStatusChange(getStatus());
      } catch {}
    }

    function getStatus() {
      return {
        version: CLIENT_VERSION,
        booted,
        disposed,
        hasToken: Boolean(token),
        itemCount: Array.isArray(state?.items) ? state.items.length : 0,
        engineMounted: Boolean(engine),
        navButtonMounted: Boolean(navBtn && navBtn.isConnected !== false),
        overlayOpen,
        studioMounted: Boolean(studioHandle),
        studioUrlKnown: Boolean(studioUrl),
        lastError
      };
    }

    // --- state -------------------------------------------------------------

    function applyState(next) {
      if (!next || typeof next !== 'object') return;
      state = withRebasedUrls(next, apiRoot.apiOrigin);
      if (engine) engine.applyState(state);
      emitStatus();
    }

    async function refresh() {
      const next = await api('/state');
      if (next?.ok !== false) applyState(next);
      return next;
    }

    async function mutate(pathname, body, method = 'POST') {
      const next = await api(pathname, { method, body });
      if (next && (next.items || next.activeId !== undefined || next.ok === true)) applyState(next);
      return next;
    }

    /** Coalesce rapid control changes (volume drags, mute taps) into one write. */
    function queueControlPatch(patch) {
      if (!patch || typeof patch !== 'object') return;
      pendingControl = { ...(pendingControl || {}) };
      for (const key of ['volume', 'muted', 'paused', 'playbackRate']) {
        if (patch[key] === undefined) continue;
        if (key === 'playbackRate') {
          const rate = Number(patch[key]);
          if (Number.isFinite(rate)) pendingControl.playbackRate = Math.min(2, Math.max(0.25, rate));
          continue;
        }
        if (key === 'volume') {
          const vol = Number(patch[key]);
          if (Number.isFinite(vol)) pendingControl.volume = Math.min(1, Math.max(0, vol));
          continue;
        }
        pendingControl[key] = patch[key] === true;
      }
      if (!Object.keys(pendingControl).length) return;
      if (controlTimer) {
        clearTimeoutImpl(controlTimer);
        timers.delete(controlTimer);
      }
      controlTimer = later(() => {
        controlTimer = null;
        const outbound = pendingControl;
        pendingControl = null;
        if (!outbound || disposed) return;
        void mutate('/config', { patch: outbound });
      }, CONTROL_DEBOUNCE_MS);
    }

    async function handleHotkeyAction(action) {
      if (disposed || !action) return;
      if (action === 'nextWallpaper') return void await mutate('/step', { direction: 'next' });
      if (action === 'prevWallpaper') return void await mutate('/step', { direction: 'prev' });
      if (action === 'toggleStop') {
        const enabled = state?.enabled === true;
        return void await mutate('/config', { patch: { enabled: !enabled } });
      }
      if (action === 'toggleMode') {
        const mode = state?.backdropMode === 'web' ? 'wallpaper' : 'web';
        return void await mutate('/web', { action: 'setMode', mode });
      }
      // toggleHud / togglePeek / toggleWebInteract / seeking stay local to the engine.
    }

    // --- engine ------------------------------------------------------------

    function mountEngine() {
      if (engine || disposed) return false;
      const factory = globalThis.__agyWallpaperEngine;
      if (!factory || typeof factory.createWallpaperEngine !== 'function') return false;
      engine = factory.createWallpaperEngine({
        document: doc,
        window: win,
        resolveMediaUrl: item => absolutize(item?.mediaUrl, apiRoot.apiOrigin),
        resolvePosterUrl: item => absolutize(item?.posterUrl, apiRoot.apiOrigin),
        onStatusChange: () => emitStatus(),
        onControlChange: patch => queueControlPatch(patch),
        onHotkeyAction: action => { void handleHotkeyAction(action); }
      });
      if (state) void engine.applyState(state);
      return true;
    }

    // --- sidebar navigation entry -----------------------------------------

    function ensureStyle() {
      if (!doc?.head || doc.getElementById?.(STYLE_ID)) return;
      const style = doc.createElement('style');
      style.id = STYLE_ID;
      style.textContent = CLIENT_CSS;
      doc.head.appendChild(style);
    }

    function resolveNavContainer() {
      const direct = doc.querySelector?.('[data-testid="sidebar-navigation-items"]');
      if (direct) return direct;
      const anchor = doc.querySelector?.('a[href="/customizations"]')
        || doc.querySelector?.('a[href$="/customizations"]')
        || doc.querySelector?.('[data-testid="agy-management-trigger"]');
      if (!anchor) return null;
      return anchor.closest?.('[data-testid="sidebar-navigation-items"]') || anchor.parentElement || null;
    }

    /** The plugins row, so the Aurora entry sits directly beneath it. */
    function resolvePluginsRow(container) {
      if (!container?.querySelectorAll) return null;
      const links = container.querySelectorAll('a[href]') || [];
      for (const link of links) {
        const href = String(link.getAttribute?.('href') || '');
        const text = String(link.textContent || '');
        if (/\/plugins?\/?(?:$|[?#])/.test(href) || /插件|^plugins?$/i.test(text.trim())) {
          return link.closest?.('a[href]') || link;
        }
      }
      return null;
    }

    function mountNavButton() {
      if (!wantSidebar || disposed || !doc?.createElement) return false;
      ensureStyle();
      const container = resolveNavContainer();
      if (!container) return false;
      const existing = doc.getElementById?.(NAV_BTN_ID);
      if (existing) {
        navBtn = existing;
        return true;
      }

      const btn = doc.createElement('a');
      btn.id = NAV_BTN_ID;
      btn.setAttribute('data-testid', NAV_BTN_ID);
      btn.setAttribute('role', 'button');
      btn.setAttribute('tabindex', '0');
      btn.setAttribute('title', '打开 AGY 极光炫影 (Aurora)');
      btn.setAttribute('aria-label', label);
      btn.className = 'agy-aurora-nav-item';

      const icon = doc.createElement('span');
      icon.className = 'agy-aurora-nav-icon';
      icon.innerHTML = AURORA_ICON;
      const text = doc.createElement('span');
      text.className = 'agy-aurora-nav-label';
      text.textContent = label;
      btn.appendChild(icon);
      btn.appendChild(text);

      btn.addEventListener('click', event => {
        event?.preventDefault?.();
        event?.stopPropagation?.();
        toggleOverlay();
      });
      btn.addEventListener('keydown', event => {
        if (event?.key !== 'Enter' && event?.key !== ' ') return;
        event.preventDefault?.();
        toggleOverlay();
      });

      const pluginsRow = resolvePluginsRow(container);
      if (pluginsRow?.parentNode && typeof pluginsRow.parentNode.insertBefore === 'function') {
        const anchor = pluginsRow.nextSibling || null;
        pluginsRow.parentNode.insertBefore(btn, anchor);
      } else {
        container.appendChild(btn);
      }
      navBtn = btn;
      emitStatus();
      return true;
    }

    function unmountNavButton() {
      if (navBtn) {
        try { navBtn.remove?.(); } catch {}
        navBtn = null;
      }
    }

    // --- Studio overlay ----------------------------------------------------

    function overlayLeftOffset(container) {
      const host = container?.closest?.('aside, [role="complementary"], nav') || container;
      const rect = host?.getBoundingClientRect?.();
      const width = Number(rect?.width);
      if (Number.isFinite(width) && width > 64) return `${Math.round(width)}px`;
      return '260px';
    }

    /**
     * The Studio API root the *native* panel must use. When `apiBase` is a plain
     * same-origin path the panel is served from a different document
     * (`vscode-file://`), so a relative path would resolve to the app bundle and
     * every request would 404. Build the loopback absolute base instead.
     */
    function resolvePanelApiBase() {
      if (/^https?:\/\//i.test(apiRoot.apiBase)) return apiRoot.apiBase;
      if (!apiRoot.apiOrigin) return '';
      return `${apiRoot.apiOrigin}${apiRoot.apiBase}`;
    }

    /** Studio implementation exposed by `wallpaper-ui.js`, loaded in this window. */
    function resolveStudioFactory() {
      const candidates = [win?.__agyWallpaperStudio, globalThis.__agyWallpaperStudio];
      for (const candidate of candidates) {
        if (candidate && typeof candidate.mount === 'function') return candidate;
      }
      return null;
    }

    /**
     * `#agy-aurora-panel-overlay` holds a *native* dark-glass scroll body, never an
     * iframe: an Electron renderer has no same-origin relationship with the
     * loopback Studio server, so framing it is blocked outright (that produced a
     * blank white rectangle). Mounting the real DOM also opens in ~0ms and lets the
     * panel's buttons drive the main window's live `WallpaperEngine` directly.
     */
    function mountOverlay() {
      if (!wantOverlay || disposed || !doc?.body) return false;
      ensureStyle();
      if (overlay) return true;
      const wrap = doc.createElement('div');
      wrap.id = OVERLAY_ID;
      wrap.setAttribute('data-testid', OVERLAY_ID);
      wrap.setAttribute('role', 'dialog');
      wrap.setAttribute('aria-modal', 'false');
      wrap.setAttribute('aria-label', `${label} 控制面板`);
      wrap.setAttribute('hidden', '');
      const body = doc.createElement('div');
      body.className = 'agy-aurora-overlay-body';
      body.setAttribute('data-testid', `${OVERLAY_ID}-body`);
      wrap.appendChild(body);
      doc.body.appendChild(wrap);
      overlay = wrap;
      overlayBody = body;
      return true;
    }

    function unmountOverlay() {
      disposeStudio();
      if (overlay) {
        try { overlay.remove?.(); } catch {}
        overlay = null;
      }
      overlayBody = null;
      overlayOpen = false;
      navBtn?.setAttribute?.('data-agy-aurora-active', 'off');
      emitStatus();
    }

    /** Mount the Studio into the panel body on first open (and only once). */
    function ensureStudio() {
      if (studioHandle) return studioHandle;
      if (!overlayBody || disposed) return null;
      const factory = resolveStudioFactory();
      if (!factory) {
        lastError = 'studio-ui-missing';
        emitStatus();
        return null;
      }
      const apiBase = resolvePanelApiBase();
      try {
        studioHandle = factory.mount(overlayBody, {
          apiBase,
          token,
          locale: typeof config.locale === 'string' ? config.locale : undefined,
          embed: true,
          // The host window already owns the live backdrop engine: never create a
          // second one, and route every Studio control straight into the real one.
          noBackdropEngine: true,
          externalEngine: engine,
          onStateSync: state => { if (!disposed) applyState(state); },
          onClose: () => closeOverlay(),
          studioMutePreview: false
        });
      } catch (error) {
        lastError = String(error?.message || error);
        emitStatus();
        return null;
      }
      lastError = '';
      return studioHandle;
    }

    function disposeStudio() {
      if (!studioHandle) return;
      try { studioHandle.dispose?.(); } catch {}
      studioHandle = null;
    }

    function openOverlay() {
      if (!mountOverlay()) return false;
      const left = overlayLeftOffset(resolveNavContainer());
      overlay.style?.setProperty?.('--agy-aurora-overlay-left', left);
      const studio = ensureStudio();
      // Re-opening always re-reads state, so the panel can never show stale data
      // while the backdrop moved on (auto-rotate, hotkeys, another window).
      if (studio) void studio.refresh?.();
      overlay.removeAttribute?.('hidden');
      overlay.hidden = false;
      overlayOpen = true;
      navBtn?.setAttribute?.('data-agy-aurora-active', 'on');
      emitStatus();
      return true;
    }

    function closeOverlay() {
      if (!overlayOpen || !overlay) return false;
      overlay.setAttribute('hidden', '');
      overlay.hidden = true;
      overlayOpen = false;
      navBtn?.setAttribute?.('data-agy-aurora-active', 'off');
      emitStatus();
      return true;
    }

    function toggleOverlay() {
      return overlayOpen ? closeOverlay() : openOverlay();
    }

    // --- global listeners --------------------------------------------------

    function installGlobalListeners() {
      on(doc, 'keydown', event => {
        if (event?.key !== 'Escape' || !overlayOpen) return;
        // Let the engine's own web/game overlays consume Escape first.
        if (doc.documentElement?.getAttribute?.('data-agy-wp-web-interactive') === 'on') return;
        event.preventDefault?.();
        closeOverlay();
      }, true);

      // Any *other* sidebar entry closes the overlay, exactly like a native tab.
      on(doc, 'click', event => {
        if (!overlayOpen) return;
        const target = event?.target;
        if (target?.closest?.(`#${NAV_BTN_ID}`) || target?.closest?.(`#${OVERLAY_ID}`)) return;
        const container = resolveNavContainer();
        if (!container || !target?.closest) return;
        if (container.contains?.(target)) closeOverlay();
      }, true);

      on(win, CHANGE_EVENT, () => { void refresh(); });
      on(win, 'agy-aurora-push', event => {
        const detail = event?.detail;
        if (detail && typeof detail === 'object') applyState(detail);
      });
    }

    /** Watch for the sidebar mounting late (and for it being re-rendered away). */
    function startSidebarWatcher() {
      if (!wantSidebar) return;
      const host = doc?.documentElement;
      const canObserve = typeof win?.MutationObserver === 'function' && Boolean(host);

      // A slow self-check covers the case where the shell swaps the whole sidebar
      // out without a mutation we observe, and it retires itself once mounted.
      const selfCheck = every(() => {
        if (disposed) return;
        if (doc.getElementById?.(NAV_BTN_ID)) {
          clearIntervalImpl(selfCheck);
          intervals.delete(selfCheck);
          return;
        }
        mountNavButton();
      }, 800);

      if (!canObserve) {
        mountNavButton();
        return;
      }
      let scheduled = false;
      mountObserver = new win.MutationObserver(() => {
        if (disposed || scheduled) return;
        scheduled = true;
        later(() => {
          scheduled = false;
          if (disposed) return;
          if (!doc.getElementById?.(NAV_BTN_ID)) mountNavButton();
        }, 250);
      });
      try {
        mountObserver.observe(host, { childList: true, subtree: true });
      } catch {}
      cleanups.push(() => {
        try { mountObserver?.disconnect?.(); } catch {}
        mountObserver = null;
      });
    }

    // --- lifecycle ---------------------------------------------------------

    async function start() {
      if (disposed) return getStatus();
      booted = true;
      mountOverlay();
      if (!mountNavButton()) startSidebarWatcher();
      installGlobalListeners();
      mountEngine();
      await refresh();
      if (engine && state) engine.applyState(state);
      if (pollMs > 0) every(() => { void refresh(); }, pollMs);
      emitStatus();
      return getStatus();
    }

    function dispose() {
      if (disposed) return;
      disposed = true;
      for (const id of timers) clearTimeoutImpl(id);
      for (const id of intervals) clearIntervalImpl(id);
      timers.clear();
      intervals.clear();
      controlTimer = null;
      pendingControl = null;
      for (const fn of cleanups.splice(0)) {
        try { fn(); } catch {}
      }
      disposeStudio();
      try { engine?.dispose?.(); } catch {}
      engine = null;
      unmountOverlay();
      unmountNavButton();
      try { doc.getElementById?.(STYLE_ID)?.remove?.(); } catch {}
      overlayOpen = false;
      booted = false;
      emitStatus();
    }

    return {
      version: CLIENT_VERSION,
      start,
      refresh,
      dispose,
      getStatus,
      /** Adopt a refreshed scoped token / Studio URL without rebuilding the DOM. */
      update(next = {}) {
        let tokenChanged = false;
        if (typeof next.token === 'string' && next.token && next.token !== token) {
          token = next.token;
          tokenChanged = true;
        }
        if (typeof next.studioUrl === 'string' && next.studioUrl) studioUrl = next.studioUrl;
        // A scoped token has a short TTL: rebuild the mounted panel so it keeps
        // authenticating, then re-read state with the new credential.
        if (tokenChanged && studioHandle) {
          disposeStudio();
          if (overlayOpen) ensureStudio();
        }
        if (overlayOpen && !studioHandle) openOverlay();
        emitStatus();
        // A rotated token is only useful once we re-read with it.
        if (booted && !disposed) void refresh();
      },
      openStudio: openOverlay,
      closeStudio: closeOverlay,
      toggleStudio: toggleOverlay,
      isStudioOpen: () => overlayOpen,
      /** Feed a volume/mute/pause/rate change into the debounced server write. */
      pushControl: patch => queueControlPatch(patch),
      getState: () => state,
      setState: applyState
    };
  }

  // --- module surface ------------------------------------------------------

  let current = null;

  /**
   * Entry point used by `window-bridge.mjs`. Safe to call repeatedly: booting an
   * already-running instance only refreshes the scoped token and Studio URL.
   */
  function boot(config = {}) {
    const safe = config && typeof config === 'object' ? config : {};
    if (current) {
      current.update({ token: safe.token, studioUrl: safe.studioUrl });
      return current.getStatus();
    }
    current = createAuroraClient(safe);
    void current.start();
    return current.getStatus();
  }

  function dispose() {
    if (!current) return;
    try { current.dispose(); } catch {}
    current = null;
  }

  globalThis.__agyAuroraClient = {
    version: CLIENT_VERSION,
    boot,
    dispose,
    getStatus: () => (current ? current.getStatus() : { version: CLIENT_VERSION, booted: false, disposed: true }),
    getState: () => (current ? current.getState() : null),
    refresh: () => (current ? current.refresh() : Promise.resolve(null)),
    openStudio: () => (current ? current.openStudio() : false),
    closeStudio: () => (current ? current.closeStudio() : false),
    toggleStudio: () => (current ? current.toggleStudio() : false),
    pushControl: patch => (current ? current.pushControl(patch) : false),
    createAuroraClient,
    CHANGE_EVENT,
    NAV_BTN_ID,
    OVERLAY_ID
  };

  // The bridge also calls this before re-injecting a new bundle.
  globalThis.__agyAuroraDispose = dispose;
})();
