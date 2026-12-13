// Shared by the sidecar page and the existing native renderer bundle (classic scripts).
(() => {
  'use strict';

  const DEFAULT_HOTKEYS = Object.freeze({
    togglePause: 'Alt+0', toggleMute: 'Alt+1', nextWallpaper: 'Alt+2', prevWallpaper: 'Alt+3',
    toggleStop: 'Alt+9', toggleHud: 'Ctrl+Alt+P', togglePeek: 'Alt+V', toggleWebInteract: 'Alt+W',
    toggleMode: 'Alt+B', togglePanel: 'Alt+A', seekForward: 'Ctrl+Alt+ArrowRight', seekBackward: 'Ctrl+Alt+ArrowLeft'
  });
  const MODS = ['Ctrl', 'Shift', 'Alt'];
  const NAMED_KEYS = ['Space','ArrowLeft','ArrowRight','ArrowUp','ArrowDown','BracketLeft','BracketRight','Minus','Equal','Comma','Period','Slash','Backquote'];
  function normalizeHotkey(raw) {
    if (typeof raw !== 'string' || raw.length > 100) return '';
    const parts = raw.trim().split('+').map(s => s.trim().toLowerCase());
    const main = parts.pop();
    const key = /^(?:[a-z0-9]|f(?:[1-9]|1[0-2]))$/.test(main) ? main.toUpperCase() : NAMED_KEYS.find(n => n.toLowerCase() === main);
    const mods = parts.map(s => s === 'control' ? 'Ctrl' : MODS.find(m => m.toLowerCase() === s));
    if (!key || !mods.length || mods.some(m => !m) || new Set(mods).size !== mods.length) return '';
    return [...MODS.filter(m => mods.includes(m)), key].join('+');
  }
  function formatEventToHotkey(event) {
    if (!event || event.metaKey || event.isComposing || event.getModifierState?.('AltGraph')) return '';
    const code = event.code || '';
    const key = /^Key[A-Z]$/.test(code) ? code.slice(3) : /^Digit\d$/.test(code) ? code.slice(5) :
      NAMED_KEYS.includes(code) || /^F\d+$/.test(code) ? code : (event.key === ' ' ? 'Space' : event.key);
    return normalizeHotkey([event.ctrlKey && 'Ctrl', event.shiftKey && 'Shift', event.altKey && 'Alt', key].filter(Boolean).join('+'));
  }
  /** Cookie/storage partition of the built-in browser, kept apart from the host's own browser. */
  const WEB_PARTITION = 'persist:agy-aurora';

  /**
   * Runs inside the browsed page. `set(true)` fills the page with its playing /
   * largest `<video>` (else the largest embedded player frame) and hides the rest.
   */
  /**
   * Shared ad-proof main video picker + background-play guard + safe media controller
   * running inside the `<webview>` guest page.
   *
   * Key guarantees:
   *  1. Main movie players (large area, finite duration >= 30s, known player wrappers)
   *     ALWAYS outrank muted sidebar / floating-corner live ad `<video>`s — even when
   *     the main video is paused.
   *  2. Intercepts site `window.blur` / `document.visibilitychange` auto-pause scripts
   *     so clicking Aurora toolbar buttons or coding in AGY Lab never pauses playback.
   *  3. Serializes `play()` / `pause()` calls to avoid `AbortError` races on HLS/MSE.
   */
  const WEB_MEDIA_BRIDGE_SOURCE = `(() => {
  if (window.__agyAuroraWebMedia) return;
  let opSeq = 0;
  let lastPicked = null;
  let userExplicitPause = false;
  let lastBlurTs = 0;
  let wasPlayingBeforeBlur = false;
  let bgGuardArmed = false;
  const clamp = (n, lo, hi, fb) => (Number.isFinite(+n) ? Math.max(lo, Math.min(hi, +n)) : fb);
  const rectOf = el => {
    if (!el) return null;
    try {
      if (el.getBoundingClientRect) return el.getBoundingClientRect();
    } catch {}
    return null;
  };
  const dimsOf = el => {
    const r = rectOf(el);
    const w = r && r.width > 0 ? r.width : (el?.clientWidth || 0);
    const h = r && r.height > 0 ? r.height : (el?.clientHeight || 0);
    return { r, w, h, area: w * h };
  };
  const collectVideos = (rootDoc, depth = 0) => {
    if (!rootDoc || depth > 2) return [];
    let list = [];
    try { list = [...rootDoc.querySelectorAll('video')]; } catch {}
    try {
      for (const f of rootDoc.querySelectorAll('iframe')) {
        try {
          if (f.contentDocument) list.push(...collectVideos(f.contentDocument, depth + 1));
        } catch {}
      }
    } catch {}
    return list;
  };
  const isLikelyAdVideo = (v, dims) => {
    const vw = window.innerWidth || 1280;
    const { r, w, h } = dims;
    if (w < 260 || h < 140) return true;
    let isFixedSmall = false;
    let inAdOrAside = false;
    for (let el = v; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
      if (el.getAttribute && el.getAttribute('data-agy-aurora-focus') === 'media') {
        return false;
      }
      const tag = String(el.tagName || '').toUpperCase();
      const cls = String(el.className || '') + ' ' + String(el.id || '');
      if (tag === 'ASIDE' || /(?:^|[\\s_-])(ad|ads|advert|banner|sponsor|promo|popup|floating|widget|sidebar|live-?cam|cam)(?:$|[\\s_-])/i.test(cls)) {
        inAdOrAside = true;
      }
      try {
        const pos = getComputedStyle(el).position;
        if ((pos === 'fixed' || pos === 'sticky') && w < vw * 0.55) {
          isFixedSmall = true;
        }
      } catch {}
    }
    const inRightEdge = Boolean(r && r.left > vw * 0.58 && w < vw * 0.42);
    return isFixedSmall || inAdOrAside || inRightEdge;
  };
  const score = v => {
    const dims = dimsOf(v);
    const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
    const isLive = v.duration === Infinity;
    const hasSrc = Boolean(v.currentSrc || v.src || v.readyState > 0 || (v.videoWidth || 0) > 0);
    const ad = isLikelyAdVideo(v, dims);
    const inPlayer = Boolean(v.closest && v.closest('.plyr, .video-js, .dplayer, .artplayer-app, .xgplayer, .jwplayer, .html5-video-player, [class*="player"], [id*="player"]'));
    let s = 0;
    if (!ad) s += 1e12;
    if (dur >= 30) s += 5e11;
    else if (dur > 5) s += 1e11;
    else if (isLive && !ad && dims.w >= 460) s += 2e11;
    if (inPlayer && !ad) s += 3e11;
    if (dims.w >= 460 && dims.h >= 240 && !ad) s += 2e11;
    if (hasSrc) s += 5e10;
    if ((v.videoWidth || 0) * (v.videoHeight || 0) >= 640 * 360) s += 5e10;
    s += Math.min(dims.area, 1e8) * 100;
    if (v === lastPicked && !ad && dims.area > 0) s += 1e10;
    // Playing is only a light tie-breaker — NEVER lets a tiny live ad steal from a paused movie!
    if (!v.paused && !v.ended && v.readyState >= 2) s += 2e9;
    return s;
  };
  const pick = () => {
    const all = collectVideos(document).filter(v => v && v.isConnected);
    if (!all.length) { lastPicked = null; return null; }
    const candidates = all.filter(v => dimsOf(v).area > 0 || v.currentSrc || v.src || v.readyState > 0);
    if (!candidates.length) { lastPicked = null; return null; }
    candidates.sort((a, b) => score(b) - score(a));
    const best = candidates[0];
    // Never lock onto an isolated tiny ad thumbnail if there is no real player on the page.
    const bestDims = dimsOf(best);
    if (isLikelyAdVideo(best, bestDims) && !(Number.isFinite(best.duration) && best.duration >= 30)) {
      return null;
    }
    lastPicked = best;
    return best;
  };
  const snap = v => {
    if (!v) return { hasVideo: false, title: document.title || '' };
    const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
    const cur = Number.isFinite(v.currentTime) && v.currentTime >= 0 ? v.currentTime : 0;
    return {
      hasVideo: true,
      paused: Boolean(v.paused),
      ended: Boolean(v.ended),
      currentTime: cur,
      duration: dur,
      muted: Boolean(v.muted),
      volume: clamp(v.volume, 0, 1, 1),
      playbackRate: clamp(v.playbackRate, 0.25, 2, 1),
      readyState: Number(v.readyState) || 0,
      title: document.title || ''
    };
  };
  const safePlay = async v => {
    if (!v) return;
    const mySeq = ++opSeq;
    try {
      const res = v.play();
      if (res && typeof res.then === 'function') {
        try {
          await res;
        } catch (err) {
          if (mySeq !== opSeq) return;
          const name = String(err && err.name || '');
          if (name === 'NotAllowedError' && !v.muted) {
            v.muted = true;
            try { await v.play(); } catch {}
          }
        }
      }
    } catch {}
  };
  const setPaused = async wantPaused => {
    const v = pick();
    if (!v) return snap(null);
    userExplicitPause = Boolean(wantPaused);
    if (wantPaused) {
      ++opSeq;
      try { v.pause(); } catch {}
    } else {
      await safePlay(v);
    }
    return snap(v);
  };
  const ensurePlaying = async ({ onlyIfRecentlyPlaying = false } = {}) => {
    const v = pick();
    if (!v || v.ended) return snap(v);
    if (onlyIfRecentlyPlaying && !wasPlayingBeforeBlur && (Date.now() - lastBlurTs > 2000)) {
      return snap(v);
    }
    userExplicitPause = false;
    if (v.paused) await safePlay(v);
    return snap(v);
  };
  const pauseOtherVideos = keep => {
    for (const v of collectVideos(document)) {
      if (v && v !== keep && !v.paused) {
        try { v.pause(); } catch {}
      }
    }
  };
  const SCROLLBAR_STYLE_ID = 'agy-aurora-web-scrollbar-style';
  const setScrollbarMode = mode => {
    try {
      const m = mode === 'dark' ? 'dark' : 'hidden';
      let st = document.getElementById(SCROLLBAR_STYLE_ID);
      if (!st) {
        st = document.createElement('style');
        st.id = SCROLLBAR_STYLE_ID;
        (document.head || document.documentElement).appendChild(st);
      }
      st.textContent = m === 'hidden'
        ? 'html,body{scrollbar-width:none!important;overflow-x:hidden!important}html::-webkit-scrollbar,body::-webkit-scrollbar{display:none!important;width:0!important;height:0!important}'
        : 'html,body{scrollbar-color:rgba(255,255,255,.22) transparent!important}::-webkit-scrollbar{width:8px!important;height:8px!important}::-webkit-scrollbar-track{background:transparent!important}::-webkit-scrollbar-thumb{background:rgba(255,255,255,.22)!important;border-radius:999px!important}::-webkit-scrollbar-thumb:hover{background:rgba(255,255,255,.38)!important}';
      return m;
    } catch {
      return '';
    }
  };
  const armBackgroundPlay = scrollbarMode => {
    if (scrollbarMode) setScrollbarMode(scrollbarMode);
    if (bgGuardArmed) return true;
    bgGuardArmed = true;
    const isInputFocused = () => {
      const ae = document.activeElement;
      return Boolean(ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName));
    };
    window.addEventListener('blur', e => {
      const v = pick();
      wasPlayingBeforeBlur = Boolean(v && !v.paused && !v.ended);
      lastBlurTs = Date.now();
      if (wasPlayingBeforeBlur && !isInputFocused()) {
        try { e.stopImmediatePropagation(); } catch {}
        setTimeout(() => {
          if (!userExplicitPause && v && v.isConnected && v.paused && !v.ended) void safePlay(v);
        }, 120);
        setTimeout(() => {
          if (!userExplicitPause && v && v.isConnected && v.paused && !v.ended) void safePlay(v);
        }, 420);
      }
    }, true);
    document.addEventListener('visibilitychange', e => {
      if (!document.hidden) return;
      const v = pick();
      if (v && !v.paused && !v.ended) {
        wasPlayingBeforeBlur = true;
        lastBlurTs = Date.now();
        try { e.stopImmediatePropagation(); } catch {}
      }
    }, true);
    document.addEventListener('play', e => {
      const v = pick();
      if (e && e.target === v) {
        userExplicitPause = false;
        wasPlayingBeforeBlur = true;
      }
    }, true);
    document.addEventListener('pause', e => {
      const v = pick();
      if (!v || !e || e.target !== v || v.ended || userExplicitPause) return;
      if (wasPlayingBeforeBlur && (Date.now() - lastBlurTs < 1200)) {
        setTimeout(() => {
          if (!userExplicitPause && v.isConnected && v.paused && !v.ended) void safePlay(v);
        }, 60);
      }
    }, true);
    return true;
  };
  window.__agyAuroraWebMedia = {
    pick,
    pauseOtherVideos,
    armBackgroundPlay,
    setScrollbarMode,
    installKeyRemote() {
      if (window.__agyAuroraKeyRemote) return true;
      const isEditable = el => {
        if (!el) return false;
        const tag = String(el.tagName || '').toUpperCase();
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
        if (el.isContentEditable === true) return true;
        try {
          return Boolean(el.closest && el.closest('input,textarea,select,[contenteditable="true"],[contenteditable=""]'));
        } catch {
          return false;
        }
      };
      const handle = event => {
        if (!event || event.defaultPrevented) return;
        if (window.__agyAuroraKeyRemoteArmed !== true) return;
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        if (isEditable(event.target)) return;
        const code = event.code || '';
        const key = event.key || '';
      if (code === 'Space' || key === ' ' || key === 'Spacebar') {
          event.preventDefault();
          event.stopPropagation();
          const media = window.__agyAuroraWebMedia;
          const target = media.pick();
          if (target) {
            // Toggle straight off the element: togglePlay() re-picks and may hand
            // back a different (ad) video, and a paused snapshot made it a no-op.
            try {
              if (target.paused) void media.ensurePlaying();
              else target.pause();
            } catch (e) {}
          } else {
            void media.togglePlay();
          }
          return;
        }
        if (code === 'ArrowRight' || key === 'ArrowRight') {
          event.preventDefault();
          event.stopPropagation();
          window.__agyAuroraWebMedia.seekBy(event.shiftKey ? 30 : 5);
          return;
        }
        if (code === 'ArrowLeft' || key === 'ArrowLeft') {
          event.preventDefault();
          event.stopPropagation();
          window.__agyAuroraWebMedia.seekBy(event.shiftKey ? -30 : -5);
          return;
        }
        if (code === 'ArrowUp' || key === 'ArrowUp') {
          event.preventDefault();
          event.stopPropagation();
          const v = pick();
          if (v) { try { v.muted = false; v.volume = Math.min(1, (v.volume || 0) + 0.1); } catch (e) {} }
          return;
        }
        if (code === 'ArrowDown' || key === 'ArrowDown') {
          event.preventDefault();
          event.stopPropagation();
          const v = pick();
          if (v) { try { v.volume = Math.max(0, (v.volume || 0) - 0.1); } catch (e) {} }
        }
      };
      document.addEventListener('keydown', handle, true);
      window.__agyAuroraKeyRemoteArmed = false;
      window.__agyAuroraKeyRemote = {
        arm(on) {
          window.__agyAuroraKeyRemoteArmed = Boolean(on);
          return window.__agyAuroraKeyRemoteArmed;
        }
      };
      return true;
    },
    state() { return snap(pick()); },
    togglePlay() {
      const v = pick();
      if (!v) return Promise.resolve(snap(null));
      return setPaused(!v.paused);
    },
    setPaused(wantPaused) { return setPaused(Boolean(wantPaused)); },
    ensurePlaying(opts) { return ensurePlaying(opts); },
    seekBy(delta) {
      const v = pick();
      if (!v) return snap(null);
      const cur = Number.isFinite(v.currentTime) ? v.currentTime : 0;
      const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : Infinity;
      const next = Math.max(0, Math.min(dur, cur + Number(delta || 0)));
      try { v.currentTime = next; } catch {}
      return snap(v);
    },
    seekTo(target) {
      const v = pick();
      if (!v) return snap(null);
      const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
      const next = dur > 0 ? Math.max(0, Math.min(dur, Number(target || 0))) : Math.max(0, Number(target || 0));
      try { v.currentTime = next; } catch {}
      return snap(v);
    },
    setVolume(vol, muted) {
      const v = pick();
      if (!v) return snap(null);
      try {
        if (vol !== undefined && vol !== null) v.volume = clamp(vol, 0, 1, 0.7);
        if (typeof muted === 'boolean') v.muted = muted;
      } catch {}
      return snap(v);
    },
    toggleMute() {
      const v = pick();
      if (!v) return snap(null);
      try {
        const nextMuted = !v.muted;
        if (!nextMuted && v.volume < 0.05) v.volume = 0.7;
        v.muted = nextMuted;
      } catch {}
      return snap(v);
    },
    setRate(rate) {
      const v = pick();
      if (!v) return snap(null);
      try { v.playbackRate = clamp(rate, 0.25, 2, 1); } catch {}
      return snap(v);
    },
    installKeyRemote() {
      if (window.__agyAuroraKeyRemote) return true;
      const isEditable = el => {
        if (!el) return false;
        const tag = String(el.tagName || '').toUpperCase();
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
        if (el.isContentEditable === true) return true;
        try {
          return Boolean(el.closest && el.closest('input,textarea,select,[contenteditable="true"],[contenteditable=""]'));
        } catch {
          return false;
        }
      };
      const handle = event => {
        if (!event || event.defaultPrevented) return;
        if (!window.__agyAuroraKeyRemoteArmed) return;
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        if (isEditable(event.target)) return;
        const code = event.code || '';
        const key = event.key || '';
        if (code === 'Space' || key === ' ' || key === 'Spacebar') {
          event.preventDefault();
          event.stopPropagation();
          void window.__agyAuroraWebMedia?.togglePlay?.();
          return;
        }
        if (code === 'ArrowRight' || key === 'ArrowRight') {
          event.preventDefault();
          event.stopPropagation();
          window.__agyAuroraWebMedia?.seekBy?.(event.shiftKey ? 30 : 5);
          return;
        }
        if (code === 'ArrowLeft' || key === 'ArrowLeft') {
          event.preventDefault();
          event.stopPropagation();
          window.__agyAuroraWebMedia?.seekBy?.(event.shiftKey ? -30 : -5);
          return;
        }
        if (code === 'ArrowUp' || key === 'ArrowUp') {
          event.preventDefault();
          event.stopPropagation();
          const v = window.__agyAuroraWebMedia?.pick?.();
          if (v) {
            try { v.muted = false; v.volume = Math.min(1, (v.volume || 0) + 0.1); } catch {}
          }
          return;
        }
        if (code === 'ArrowDown' || key === 'ArrowDown') {
          event.preventDefault();
          event.stopPropagation();
          const v = window.__agyAuroraWebMedia?.pick?.();
          if (v) {
            try { v.volume = Math.max(0, (v.volume || 0) - 0.1); } catch {}
          }
        }
      };
      document.addEventListener('keydown', handle, true);
      window.__agyAuroraKeyRemoteArmed = false;
      window.__agyAuroraKeyRemote = {
        arm(on) {
          window.__agyAuroraKeyRemoteArmed = Boolean(on);
          return window.__agyAuroraKeyRemoteArmed;
        },
        isArmed() { return window.__agyAuroraKeyRemoteArmed === true; }
      };
      return true;
    }
  };
})()`;

  /**
   * Runs inside the browsed page. `set(true, { autoPlay })` fills the page with the
   * ad-proof primary `<video>` (else the largest embedded player frame), pauses sidebar
   * ad videos, hides the rest, and keeps/starts playback cleanly.
   */
  const VIDEO_FOCUS_SOURCE = `${WEB_MEDIA_BRIDGE_SOURCE};(() => {
  if (window.__agyAuroraVideoFocus) return;
  const STYLE_ID = 'agy-aurora-video-focus-style';
  const ATTR = 'data-agy-aurora-focus';
  let on = false;
  let rafPending = false;
  const area = el => (el ? el.clientWidth * el.clientHeight : 0);
  // Only a player-sized video may take over the page. Hover previews and mini players are
  // thumbnail-sized (<10% of the viewport): focusing one hides the page, the preview dies,
  // the observer re-picks it, and the page flickers black/normal forever.
  const MIN_VIDEO_SHARE = 0.15;
  const pick = () => {
    const media = window.__agyAuroraWebMedia;
    const mainVideo = media && typeof media.pick === 'function' ? media.pick() : null;
    if (mainVideo && area(mainVideo) >= innerWidth * innerHeight * MIN_VIDEO_SHARE) return mainVideo;
    const all = [...document.querySelectorAll('video')];
    if (all.length) return null;
    const minArea = innerWidth * innerHeight * 0.25;
    const frames = [...document.querySelectorAll('iframe')].filter(f => area(f) >= minArea);
    return frames.sort((a, b) => area(b) - area(a))[0] || null;
  };
  const apply = (autoPlay = false) => {
    const media = window.__agyAuroraWebMedia;
    media?.armBackgroundPlay?.();
    const current = document.querySelector('[' + ATTR + '=media]');
    const old = document.getElementById(STYLE_ID);
    if (!on) {
      for (const el of document.querySelectorAll('[' + ATTR + ']')) el.removeAttribute(ATTR);
      old?.remove();
      return false;
    }
    const target = (current && current.isConnected && area(current) > 0) ? current : pick();
    if (!target) {
      for (const el of document.querySelectorAll('[' + ATTR + ']')) el.removeAttribute(ATTR);
      old?.remove();
      return false;
    }
    if (target !== current) {
      for (const el of document.querySelectorAll('[' + ATTR + ']')) el.removeAttribute(ATTR);
      target.setAttribute(ATTR, 'media');
      for (let el = target.parentElement; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
        el.setAttribute(ATTR, 'path');
      }
    }
    const style = old || document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = 'html,body{overflow:hidden!important;width:100%!important;height:100%!important;max-width:100%!important;max-height:100%!important;margin:0!important;padding:0!important;background:#000!important;scrollbar-width:none!important}'
      + 'html::-webkit-scrollbar,body::-webkit-scrollbar,::-webkit-scrollbar{display:none!important;width:0!important;height:0!important}'
      + 'body *{visibility:hidden!important}'
      + '[' + ATTR + '=path]{transform:none!important;filter:none!important;contain:none!important;clip-path:none!important;will-change:auto!important;perspective:none!important;overflow:visible!important}'
      + '[' + ATTR + '=media]{visibility:visible!important;position:fixed!important;inset:0!important;width:100%!important;height:100%!important;max-width:none!important;max-height:none!important;margin:0!important;padding:0!important;border:0!important;transform:none!important;object-fit:contain!important;background:#000!important;z-index:2147483647!important}';
    if (!old) (document.head || document.documentElement).appendChild(style);
    if (target.tagName === 'VIDEO') {
      media?.pauseOtherVideos?.(target);
      if (autoPlay) void media?.ensurePlaying?.();
    }
    return true;
  };
  new MutationObserver(() => {
    if (!on || rafPending) return;
    const cur = document.querySelector('[' + ATTR + '=media]');
    if (cur && cur.isConnected && area(cur) > 0) return;
    rafPending = true;
    setTimeout(() => {
      rafPending = false;
      if (on) apply(false);
    }, 120);
  }).observe(document.documentElement, { childList: true, subtree: true });
  window.__agyAuroraVideoFocus = {
    set(value, opts) {
      on = Boolean(value);
      return apply(Boolean(on && opts && opts.autoPlay));
    }
  };
})()`;

  /**
   * Electron hosts with `<webview>` enabled get a real guest page for the
   * built-in browser: unlike an iframe it is not subject to X-Frame-Options /
   * CSP frame-ancestors, so ordinary video sites render.
   */
  function supportsWebview(doc) {
    try {
      return typeof doc?.createElement?.('webview')?.loadURL === 'function';
    } catch {
      return false;
    }
  }

  function resolveWebEmbedUrl(rawUrl, { smartEmbed = true, muted = false } = {}) {
    if (typeof rawUrl !== 'string' || !/^https?:\/\//i.test(rawUrl.trim())) return null;
    let link;
    try { link = new URL(rawUrl.trim()); } catch { return null; }
    if (!['http:', 'https:'].includes(link.protocol) || link.username || link.password) return null;
    const originalUrl = link.href, host = link.hostname.toLowerCase(), path = link.pathname;
    const frame = (url, provider) => ({ kind: 'iframe', url, originalUrl, provider });
    if (smartEmbed && /^(?:www\.|m\.)?bilibili\.com$/.test(host)) {
      const id = /^\/video\/(BV[0-9A-Za-z]+|av\d+)\/?$/.exec(path)?.[1];
      if (id) {
        const page = /^\d{1,6}$/.test(link.searchParams.get('p') || '') ? Math.max(1, Number(link.searchParams.get('p'))) : 1;
        return frame(`https://player.bilibili.com/player.html?${id.startsWith('BV') ? 'bvid=' + id : 'aid=' + id.slice(2)}&page=${page}&high_quality=1&danmaku=0&autoplay=1${muted ? '&muted=1' : ''}`, 'bilibili');
      }
    }
    if (smartEmbed && (/^(?:www\.|m\.)?youtube\.com$/.test(host) || host === 'youtu.be')) {
      const id = host === 'youtu.be' ? path.slice(1).replace(/\/$/, '') : path === '/watch' ? link.searchParams.get('v') : /^\/(?:shorts|live)\/([\w-]+)\/?$/.exec(path)?.[1];
      if (id && /^[\w-]{1,64}$/.test(id)) return frame(`https://www.youtube.com/embed/${id}?autoplay=1&rel=0&modestbranding=1${muted ? '&mute=1' : ''}`, 'youtube');
    }
    if (smartEmbed && /^(?:www\.|m\.)?twitch\.tv$/.test(host)) {
      const channel = /^\/(\w{1,25})\/?$/.exec(path)?.[1];
      if (channel) return frame(`https://player.twitch.tv/?channel=${channel}&parent=localhost${muted ? '&muted=true' : ''}`, 'twitch');
    }
    const kind = /\.(mp4|webm|mov)$/i.test(path) ? 'video' : /\.(gif|jpe?g|png|webp)$/i.test(path) ? 'image' : 'iframe';
    return { kind, url: originalUrl, originalUrl, provider: kind === 'iframe' ? 'web' : 'direct' };
  }

  const DEFAULT_WALLPAPER_STATE = Object.freeze({
    backdropMode: 'wallpaper', webUrl: '', webUseSmartEmbed: true, webMuted: false,
    webBookmarks: Object.freeze([]), webHistory: Object.freeze([]), hotkeys: DEFAULT_HOTKEYS,
    enabled: false,
    activeId: '',
    previousId: '',
    layoutMode: 'auto',
    triptychEconomy: 'auto',
    triptychSlots: Object.freeze(['', '', '']),
    dimOpacity: 0.35,
    blurPx: 0,
    glassShell: true,
    playbackRate: 1,
    filmstripSpeed: 40,
    volume: 0.7,
    muted: true,
    paused: false,
    pauseOnHidden: false,
    pauseOnBlur: false,
    respectReducedMotion: true,
    fitPosition: 'center',
    items: Object.freeze([]),
    history: Object.freeze([])
  });

  const VALID_LAYOUTS = ['cover', 'contain', 'blur-wings', 'tile-x', 'filmstrip', 'diptych-sync', 'triptych-sync'];
  const isMultiPanelLayout = layout => layout === 'diptych-sync' || layout === 'triptych-sync';
  const panelCountForLayout = layout => (layout === 'diptych-sync' ? 2 : 3);
  const PLAYBACK_RATES = Object.freeze([0.5, 0.75, 1, 1.25, 1.5, 2]);
  const isVideo = item => item?.mediaType === 'video';
  const isHighRes = (w, h) => (Number(w) || 0) >= 2160 || (Number(h) || 0) >= 2160;
  const clamp = (n, min, max, fallback) => (Number.isFinite(+n) ? Math.max(min, Math.min(max, +n)) : fallback);
  const resolveVolume = v => (v === '' || v === null || v === undefined ? 0.7 : clamp(v, 0, 1, 0.7));
  const isLocalHttpUrl = url => typeof url === 'string' && /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?(?:\/|$)/i.test(url);

  function formatTimecode(sec, forceHours = false) {
    if (!Number.isFinite(sec) || sec < 0) return forceHours ? '00:00:00' : '00:00';
    const total = Math.floor(sec);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const pad = n => String(n).padStart(2, '0');
    return (forceHours || h > 0) ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  }

  function formatPlaybackRate(rate) {
    const r = clamp(rate, 0.25, 2, 1);
    return Number.isInteger(r) ? `${r}.0x` : `${r}x`;
  }

  function resolveItemAspect(item) {
    const iw = Number(item?.width) || 0;
    const ih = Number(item?.height) || 0;
    if (iw > 0 && ih > 0) return iw / ih;
    return item?.orientation === 'portrait' ? (9 / 16) : 0;
  }

  function resolveEffectiveLayout(state, viewportWidth, viewportHeight, activeItem) {
    const rawMode = state?.layoutMode || 'auto';
    const mode = rawMode === 'triptych-multi' ? 'auto' : rawMode;
    const w = Math.max(0, Number(viewportWidth) || 0);
    const h = Math.max(1, Number(viewportHeight) || 1);
    const vr = w / h;
    if (mode === 'auto') {
      if (activeItem?.orientation !== 'portrait' || vr < 1.25) return 'cover';
      const ir = resolveItemAspect(activeItem);
      if (ir >= 0.95) return 'cover';
      const fitPanels = ir > 0 ? vr / ir : 0;
      if (w >= 1100 && fitPanels >= 2.65) return 'triptych-sync';
      if (w >= 760 && fitPanels >= 1.65) return 'diptych-sync';
      return 'cover';
    }
    if (w < 760 && isMultiPanelLayout(mode)) return 'cover';
    return VALID_LAYOUTS.includes(mode) ? mode : 'cover';
  }

  function shouldUseEconomyMode(state, _items, _mode) {
    return (state?.triptychEconomy || 'auto') === 'economy';
  }

  function resolveCanvasBudget(state, videoW = 0, videoH = 0) {
    const pref = state?.triptychEconomy || 'auto';
    let w = videoW;
    let h = videoH;
    if (videoW && typeof videoW === 'object') {
      w = videoW.videoWidth || videoW.width || 0;
      h = videoW.videoHeight || videoW.height || 0;
    }
    const highRes = isHighRes(w, h);
    if (pref === 'smooth') {
      return {
        tier: highRes ? 'smooth-4k' : 'smooth',
        fps: 60,
        maxDpr: highRes ? 1.25 : 1.5,
        maxWidth: 2560,
        maxHeight: 2560,
        maxPixels: 3686400
      };
    }
    if (highRes) {
      return {
        tier: 'auto-4k',
        fps: 60,
        maxDpr: 1.0,
        maxWidth: 1920,
        maxHeight: 1920,
        maxPixels: 2073600
      };
    }
    return {
      tier: 'auto',
      fps: 60,
      maxDpr: 1.0,
      maxWidth: 1920,
      maxHeight: 1920,
      maxPixels: 2073600
    };
  }

  function computeTriptychPlan(state, active, layout = state?.layoutMode) {
    const count = panelCountForLayout(layout);
    const item = active || null;
    const economy = shouldUseEconomyMode(state, item, layout);
    const liveIndex = count === 3 ? 1 : 0;
    const panels = Array.from({ length: count }, (_, i) => ({
      item,
      posterOnly: Boolean(economy && i !== liveIndex && isVideo(item))
    }));
    const compositor = isVideo(item) && !economy;
    return {
      panelCount: count,
      panels,
      economy,
      compositor,
      canvasBudget: compositor ? resolveCanvasBudget(state, item?.videoWidth || item?.width || 0, item?.videoHeight || item?.height || 0) : null
    };
  }

  const ENGINE_CSS = `
html[data-agy-wallpaper-engine="active"] body {
  position: relative !important;
  isolation: isolate !important;
  background: transparent !important;
}
html[data-agy-wallpaper-engine="active"] body::before {
  content: none !important;
  display: none !important;
  background: none !important;
}
html[data-agy-wallpaper-glass="on"] :is(
  #root, #app, main, .agy-shell, .agy-inset-shell, .agy-sheet, .agy-home,
  [class*="bg-background"]:not([role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], .bg-popover),
  [class*="bg-content"], [class*="shell-canvas"]
) {
  background-color: transparent !important;
}
html[data-agy-wallpaper-glass="on"]:not([data-agy-theme]),
html[data-agy-wallpaper-glass="on"]:not([data-agy-theme]) .agy-inset-shell {
  --background: transparent !important;
  --body-background: transparent !important;
  --content: transparent !important;
  --shell: transparent !important;
  --shell-canvas: transparent !important;
  --sheet-surface: transparent !important;
}
html[data-agy-wallpaper-glass="on"]:not([data-agy-theme]) :is(
  aside, [role="complementary"], [class*="sidebar"], [class*="composer"],
  [role="dialog"], [class*="popover"], .pt-page, .pt-card
) {
  background-color: color-mix(in srgb, Canvas 76%, transparent) !important;
  backdrop-filter: blur(12px);
}
#agy-wallpaper-engine-root {
  position: fixed;
  inset: 0;
  z-index: -1;
  pointer-events: none;
  overflow: hidden;
  contain: strict;
  background: #17191c;
}
html[data-agy-wp-web-guest="on"] #agy-wallpaper-engine-root {
  contain: none !important;
}
#agy-wallpaper-engine-root::after {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(
    rgb(0 0 0 / var(--agy-wp-dim, 0.35)),
    rgb(0 0 0 / var(--agy-wp-dim, 0.35))
  );
}
#agy-wallpaper-engine-root .wp-scene {
  position: absolute;
  inset: 0;
  display: flex;
  overflow: hidden;
  filter: var(--agy-wp-filter, none);
}
#agy-wallpaper-engine-root .wp-scene.wp-triptych {
  gap: 0;
  background: transparent;
}
#agy-wallpaper-engine-root :is(img, video, canvas) {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: var(--agy-wp-position, center);
}
#agy-wallpaper-engine-root .wp-panel {
  position: relative;
  min-width: 0;
  flex: 1 1 0;
  overflow: hidden;
  background: linear-gradient(140deg, #2e3442, #191d24);
}
#agy-wallpaper-engine-root .wp-soft {
  position: absolute;
  inset: 0;
  filter: blur(24px);
  transform: scale(1.12);
}
#agy-wallpaper-engine-root .wp-front {
  position: relative;
  object-fit: contain;
}
#agy-wallpaper-engine-root .wp-tiles {
  position: absolute;
  inset: 0;
  background-size: auto 100%;
  background-repeat: repeat-x;
  background-position: center var(--agy-wp-position, center);
}
#agy-wallpaper-engine-root .wp-scene.wp-filmstrip {
  display: block;
  overflow: hidden;
  background: #101216;
}
#agy-wallpaper-engine-root .wp-filmstrip-track {
  position: absolute;
  top: 0;
  left: 0;
  height: 100%;
  display: flex;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: stretch;
  gap: 0;
  will-change: transform;
}
#agy-wallpaper-engine-root .wp-filmstrip-card {
  flex: 0 0 auto;
  height: 100%;
  position: relative;
  overflow: hidden;
  background: #14171d;
}
#agy-wallpaper-engine-root .wp-filmstrip-card img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: var(--agy-wp-position, center);
}
#agy-wallpaper-engine-root .wp-decoder {
  position: absolute;
  top: 0;
  left: 0;
  width: 2px;
  height: 2px;
  opacity: 0.001;
  z-index: -1;
  pointer-events: none;
}
#agy-wallpaper-engine-root webview.wp-web-frame { display: flex; }
#agy-wallpaper-engine-root .wp-web-frame {
  display: block;
  width: 100%;
  height: 100%;
  border: 0;
  background: #0f1218;
}
html[data-agy-wp-web-interactive="on"] #agy-wallpaper-engine-root {
  z-index: 2147483640 !important;
  pointer-events: auto !important;
}
html[data-agy-wp-web-dock="on"]:not([data-agy-wp-web-interactive="on"]) #agy-wallpaper-engine-root {
  top: var(--agy-wp-dock-top, 0px) !important;
  left: var(--agy-wp-dock-left, 0px) !important;
  right: auto !important;
  bottom: auto !important;
  width: var(--agy-wp-dock-width, 100vw) !important;
  height: var(--agy-wp-dock-height, 100vh) !important;
  z-index: 2147482500 !important;
  pointer-events: auto !important;
  border-radius: 12px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow: 0 14px 40px rgba(0, 0, 0, 0.45);
}
html[data-agy-wp-web-interactive="on"] #agy-wallpaper-engine-root::after,
html[data-agy-wp-web-interactive="on"] #agy-wallpaper-engine-root .wp-scrim,
html[data-agy-wp-web-dock="on"] #agy-wallpaper-engine-root::after,
html[data-agy-wp-web-dock="on"] #agy-wallpaper-engine-root .wp-scrim {
  opacity: 0 !important;
  pointer-events: none !important;
}
html[data-agy-wp-web-interactive="on"] #agy-wallpaper-engine-root .wp-scene,
html[data-agy-wp-web-interactive="on"] #agy-wallpaper-engine-root .wp-stage,
html[data-agy-wp-web-dock="on"] #agy-wallpaper-engine-root .wp-scene,
html[data-agy-wp-web-dock="on"] #agy-wallpaper-engine-root .wp-stage {
  filter: none !important;
}
html[data-agy-wp-web-interactive="on"] #root,
html[data-agy-wp-web-interactive="on"] #app,
html[data-agy-wp-web-interactive="on"] .wp-studio {
  opacity: 0 !important;
  pointer-events: none !important;
  transition: opacity 0.18s ease;
}
#agy-wallpaper-web-exit-bar {
  position: fixed;
  top: 14px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 2147483647;
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 8px 5px 12px;
  border-radius: 999px;
  background: rgba(15, 16, 22, 0.82);
  backdrop-filter: blur(24px) saturate(160%);
  -webkit-backdrop-filter: blur(24px) saturate(160%);
  border: 1px solid rgba(255, 255, 255, 0.13);
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.52), inset 0 1px 0 rgba(255, 255, 255, 0.08);
  color: #f4f5f8;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
  font-size: 12px;
  line-height: 1.2;
  user-select: none;
}
#agy-wallpaper-web-exit-bar .agy-wp-exit-label {
  color: rgba(244, 245, 248, 0.86);
  font-weight: 550;
  white-space: nowrap;
}
#agy-wallpaper-web-exit-bar .agy-wp-exit-sep {
  width: 1px;
  height: 12px;
  background: rgba(255, 255, 255, 0.14);
  font-size: 0;
}
#agy-wallpaper-web-exit-bar .agy-wp-exit-btn {
  appearance: none;
  border: 0;
  background: transparent;
  color: rgba(244, 245, 248, 0.82);
  border-radius: 999px;
  padding: 4px 10px;
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 140ms ease, color 140ms ease;
}
#agy-wallpaper-web-exit-bar .agy-wp-exit-btn:hover {
  background: rgba(255, 255, 255, 0.12);
  color: #ffffff;
}
#agy-wallpaper-web-exit-bar .agy-wp-exit-btn[aria-pressed="true"] {
  background: rgba(157, 229, 210, 0.18);
  color: #9de5d2;
}
#agy-wallpaper-web-exit-bar .agy-wp-exit-btn-primary {
  background: #ffffff;
  color: #11131a;
  font-weight: 650;
}
#agy-wallpaper-web-exit-bar .agy-wp-exit-btn-primary:hover {
  background: #e8f8f3;
  color: #0d1117;
}
`;

  const HUD_ICONS = Object.freeze({
    play: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M8.2 5.4c0-.9.98-1.46 1.76-.99l9.7 5.82c.75.45.75 1.53 0 1.98l-9.7 5.82c-.78.47-1.76-.09-1.76-.99V5.4z"/></svg>',
    pause: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><rect x="6.5" y="5" width="4" height="14" rx="1.4"/><rect x="13.5" y="5" width="4" height="14" rx="1.4"/></svg>',
    prev: '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><rect x="5" y="6" width="2.2" height="12" rx="1"/><path d="M18.2 6.5a1 1 0 0 0-1.52-.85l-8.2 5.5a1 1 0 0 0 0 1.7l8.2 5.5a1 1 0 0 0 1.52-.85V6.5z"/></svg>',
    next: '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><rect x="16.8" y="6" width="2.2" height="12" rx="1"/><path d="M5.8 6.5a1 1 0 0 1 1.52-.85l8.2 5.5a1 1 0 0 1 0 1.7l-8.2 5.5a1 1 0 0 1-1.52-.85V6.5z"/></svg>',
    rew10: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 7 6 12l5 5"/><path d="M18 7l-5 5 5 5"/></svg>',
    fwd10: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m13 7 5 5-5 5"/><path d="m6 7 5 5-5 5"/></svg>',
    volOn: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.8 6a8.8 8.8 0 0 1 0 12"/></svg>',
    volOff: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4V5z"/><path d="m22 9-6 6"/><path d="m16 9 6 6"/></svg>',
    panel: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/></svg>',
    peek: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.8-6.5 10-6.5S22 12 22 12s-3.8 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="2.8"/></svg>',
    pin: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 4 5 5-3 3-1.5 4.5-3-3L6 20l6.5-6.5-3-3L14 9l1-5z"/></svg>',
    close: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>',
    fullscreen: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg>',
    focus: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M9.5 9.5 15 12l-5.5 2.5v-5z" fill="currentColor" stroke="none"/></svg>',
    reload: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>',
    wallpaper: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m21 15-4.5-4.5L7 20"/></svg>'
  });

  const CINEMA_HUD_CSS = `
html[data-agy-wp-peek="on"] #root,
html[data-agy-wp-peek="on"] #app {
  opacity: 0.12 !important;
  transition: opacity 0.2s ease;
}
#agy-wallpaper-cinema-hud {
  position: fixed;
  bottom: 24px;
  left: 50%;
  transform: translateX(-50%) translateY(14px);
  z-index: 2147483646;
  width: min(560px, calc(100vw - 32px));
  padding: 11px 16px 12px;
  border-radius: 18px;
  background: rgba(15, 16, 22, 0.78);
  backdrop-filter: blur(26px) saturate(165%);
  -webkit-backdrop-filter: blur(26px) saturate(165%);
  border: 1px solid rgba(255, 255, 255, 0.11);
  box-shadow: 0 22px 58px rgba(0, 0, 0, 0.58), 0 4px 16px rgba(0, 0, 0, 0.32), inset 0 1px 0 rgba(255, 255, 255, 0.10);
  color: #f4f5f8;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
  font-size: 12px;
  line-height: 1.3;
  box-sizing: border-box;
  user-select: none;
  opacity: 0;
  pointer-events: none;
  visibility: hidden;
  transition: opacity 160ms cubic-bezier(0.22, 1, 0.36, 1), transform 200ms cubic-bezier(0.22, 1, 0.36, 1), visibility 0s linear 200ms;
}
#agy-wallpaper-cinema-hud[data-open="true"] {
  opacity: 1;
  transform: translateX(-50%) translateY(0);
  pointer-events: auto;
  visibility: visible;
  transition: opacity 160ms cubic-bezier(0.22, 1, 0.36, 1), transform 200ms cubic-bezier(0.22, 1, 0.36, 1), visibility 0s linear 0s;
}
#agy-wallpaper-cinema-hud[data-dragged="true"] {
  left: var(--agy-wp-hud-x, 0px);
  top: var(--agy-wp-hud-y, 0px);
  bottom: auto;
  transform: translateY(8px);
}
#agy-wallpaper-cinema-hud[data-dragged="true"][data-open="true"] {
  transform: none;
}
#agy-wallpaper-cinema-hud,
#agy-wallpaper-cinema-hud * {
  box-sizing: border-box;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 6px;
  min-width: 0;
  cursor: grab;
}
#agy-wallpaper-cinema-hud[data-dragging="true"] .agy-wp-hud-header {
  cursor: grabbing;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-head-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1 1 auto;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  flex: 0 0 auto;
  background: linear-gradient(135deg, #9de5d2, #b8a4ff);
  box-shadow: 0 0 8px rgba(157, 229, 210, 0.7);
  transition: opacity 180ms ease;
}
#agy-wallpaper-cinema-hud[data-paused="true"] .agy-wp-hud-dot {
  opacity: 0.38;
  box-shadow: none;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-title {
  font-size: 12.5px;
  font-weight: 550;
  color: rgba(246, 247, 250, 0.92);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
  flex: 0 1 auto;
  letter-spacing: -0.01em;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-targets {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex: 0 0 auto;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-targets[data-empty="true"] {
  display: none;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-head-right {
  display: flex;
  align-items: center;
  gap: 2px;
  flex: 0 0 auto;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-btn {
  appearance: none;
  border: 0;
  background: transparent;
  color: rgba(240, 242, 248, 0.72);
  border-radius: 999px;
  padding: 5px;
  min-width: 28px;
  height: 28px;
  font-size: 11.5px;
  font-weight: 550;
  line-height: 1;
  cursor: pointer;
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  transition: background-color 130ms ease, color 130ms ease, transform 110ms ease, box-shadow 140ms ease;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-btn:hover {
  background: rgba(255, 255, 255, 0.11);
  color: #ffffff;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-btn:active {
  transform: scale(0.92);
}
#agy-wallpaper-cinema-hud .agy-wp-hud-btn[aria-pressed="true"],
#agy-wallpaper-cinema-hud .agy-wp-hud-btn[data-active="true"] {
  background: rgba(157, 229, 210, 0.16);
  color: #9de5d2;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-btn-hero {
  width: 38px;
  height: 38px;
  min-width: 38px;
  padding: 0;
  border-radius: 999px;
  background: #ffffff;
  color: #11131a;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.36), 0 0 0 1px rgba(255, 255, 255, 0.2);
}
#agy-wallpaper-cinema-hud .agy-wp-hud-btn-hero:hover {
  background: #effcf8;
  color: #0b0e14;
  transform: scale(1.06);
}
#agy-wallpaper-cinema-hud .agy-wp-hud-btn-hero:active {
  transform: scale(0.95);
}
#agy-wallpaper-cinema-hud .agy-wp-hud-btn-hero[aria-pressed="true"] {
  background: #ffffff;
  color: #11131a;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-btn-step {
  min-width: 28px;
  height: 28px;
  padding: 0 6px;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: rgba(240, 242, 248, 0.62);
}
#agy-wallpaper-cinema-hud .agy-wp-hud-btn-rate {
  height: 24px;
  min-width: 36px;
  padding: 0 7px;
  border-radius: 7px;
  background: rgba(255, 255, 255, 0.06);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: rgba(240, 242, 248, 0.82);
}
#agy-wallpaper-cinema-hud .agy-wp-hud-btn-rate:hover {
  background: rgba(255, 255, 255, 0.14);
}
#agy-wallpaper-cinema-hud .agy-wp-hud-pill-target {
  height: 20px;
  min-width: auto;
  padding: 0 7px;
  font-size: 10.5px;
  background: rgba(255, 255, 255, 0.06);
}
#agy-wallpaper-cinema-hud .agy-wp-hud-sep {
  width: 1px;
  height: 14px;
  background: rgba(255, 255, 255, 0.12);
  margin: 0 2px;
  flex: 0 0 auto;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-progress {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 8px;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-time {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-variant-numeric: tabular-nums;
  font-size: 11px;
  color: rgba(235, 238, 245, 0.62);
  min-width: 36px;
  white-space: nowrap;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-time-dur {
  text-align: right;
}
#agy-wallpaper-cinema-hud .wp-hud-range-wrap {
  position: relative;
  height: 18px;
  display: flex;
  align-items: center;
}
#agy-wallpaper-cinema-hud .wp-hud-range-wrap-seek {
  width: 100%;
  flex: 1 1 auto;
}
#agy-wallpaper-cinema-hud .wp-hud-range-wrap-vol {
  width: 68px;
  flex: 0 0 auto;
}
#agy-wallpaper-cinema-hud .wp-hud-rail {
  position: absolute;
  left: 0;
  right: 0;
  height: 4px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.18) !important;
  pointer-events: none;
  overflow: hidden;
  transition: height 130ms ease;
}
#agy-wallpaper-cinema-hud .wp-hud-range-wrap:hover .wp-hud-rail {
  height: 6px;
}
#agy-wallpaper-cinema-hud .wp-hud-rail-fill {
  height: 100%;
  width: 0%;
  border-radius: 999px;
  background: linear-gradient(90deg, #9de5d2, #c2a7ff, #ffb8a8) !important;
  box-shadow: 0 0 10px rgba(157, 229, 210, 0.42);
}
#agy-wallpaper-cinema-hud input[type="range"] {
  position: relative;
  z-index: 2;
  width: 100%;
  height: 18px;
  margin: 0;
  padding: 0;
  border: 0 !important;
  background: transparent !important;
  -webkit-appearance: none !important;
  appearance: none !important;
  cursor: pointer;
  outline: none;
}
#agy-wallpaper-cinema-hud input[type="range"]::-webkit-slider-runnable-track {
  height: 4px;
  background: transparent !important;
  border: 0 !important;
}
#agy-wallpaper-cinema-hud input[type="range"]::-moz-range-track {
  height: 4px;
  background: transparent !important;
  border: 0 !important;
}
#agy-wallpaper-cinema-hud input[type="range"]::-webkit-slider-thumb {
  -webkit-appearance: none !important;
  appearance: none !important;
  width: 12px;
  height: 12px;
  margin-top: -4px;
  border-radius: 999px;
  background: #ffffff !important;
  border: 0 !important;
  box-shadow: 0 1px 6px rgba(0, 0, 0, 0.55), 0 0 0 2px rgba(157, 229, 210, 0.35);
  transition: transform 120ms ease;
}
#agy-wallpaper-cinema-hud input[type="range"]:hover::-webkit-slider-thumb {
  transform: scale(1.22);
}
#agy-wallpaper-cinema-hud input[type="range"]::-moz-range-thumb {
  width: 12px;
  height: 12px;
  border-radius: 999px;
  background: #ffffff !important;
  border: 0 !important;
  box-shadow: 0 1px 6px rgba(0, 0, 0, 0.55), 0 0 0 2px rgba(157, 229, 210, 0.35);
}
#agy-wallpaper-cinema-hud .agy-wp-hud-controls {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 8px;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-left {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-center {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-right {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 5px;
  min-width: 0;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-vol-val {
  min-width: 28px;
  text-align: right;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: rgba(235, 238, 245, 0.65);
  white-space: nowrap;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-web-tools {
  display: none;
  align-items: center;
  gap: 2px;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-web-lbl {
  display: none;
}
#agy-wallpaper-cinema-hud[data-mode="web-video"] {
  width: min(620px, calc(100vw - 32px));
}
#agy-wallpaper-cinema-hud[data-mode="web-video"] .agy-wp-hud-web-tools {
  display: inline-flex;
}
#agy-wallpaper-cinema-hud[data-mode="web-video"] [data-wallpaper-only="true"] {
  display: none !important;
}
#agy-wallpaper-cinema-hud[data-mode="web"] {
  width: min(440px, calc(100vw - 32px));
}
#agy-wallpaper-cinema-hud[data-mode="web"] .agy-wp-hud-video-only {
  display: none !important;
}
#agy-wallpaper-cinema-hud[data-mode="web"] .agy-wp-hud-controls {
  display: flex;
  justify-content: center;
}
#agy-wallpaper-cinema-hud[data-mode="web"] .agy-wp-hud-left {
  justify-content: center;
  width: 100%;
}
#agy-wallpaper-cinema-hud[data-mode="web"] .agy-wp-hud-web-tools {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  justify-content: center;
}
#agy-wallpaper-cinema-hud[data-mode="web"] .agy-wp-hud-web-tools .agy-wp-hud-btn {
  padding: 5px 10px;
  background: rgba(255, 255, 255, 0.07);
}
#agy-wallpaper-cinema-hud[data-mode="web"] .agy-wp-hud-web-tools .agy-wp-hud-btn:hover {
  background: rgba(255, 255, 255, 0.14);
}
#agy-wallpaper-cinema-hud[data-mode="web"] .agy-wp-hud-web-lbl {
  display: inline;
}
`;

  const mediaSizes = el => [el.videoWidth || el.naturalWidth || 0, el.videoHeight || el.naturalHeight || 0];

  function clearSource(el) {
    if (!el) return;
    if (el.tagName === 'VIDEO') {
      try { el.pause?.(); } catch { /* ignore */ }
      el.removeAttribute?.('src');
      try { el.load?.(); } catch { /* ignore */ }
    } else {
      el.removeAttribute?.('src');
    }
  }

  function snapshot(doc, el) {
    const [w, h] = mediaSizes(el);
    if (!w || !h) return '';
    try {
      const canvas = doc.createElement('canvas');
      const scale = Math.min(1, 480 / w, 960 / h);
      canvas.width = Math.max(1, Math.round(w * scale));
      canvas.height = Math.max(1, Math.round(h * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) return '';
      ctx.drawImage(el, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL('image/jpeg', 0.8);
      return typeof data === 'string' && data.startsWith('data:image/jpeg;') ? data : '';
    } catch {
      return '';
    }
  }

  function makeAbortError() {
    return new Error('Wallpaper request cancelled');
  }

  function abortable(promise, signal) {
    return new Promise((resolve, reject) => {
      if (signal.aborted) {
        Promise.resolve(promise).catch(() => {});
        reject(signal.reason || makeAbortError());
        return;
      }
      const cancel = () => reject(signal.reason || makeAbortError());
      signal.addEventListener('abort', cancel, { once: true });
      Promise.resolve(promise).then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
    });
  }

  function waitForMedia(el, url, signal) {
    return new Promise((resolve, reject) => {
      if (signal.aborted) return reject(signal.reason || makeAbortError());
      const video = el.tagName === 'VIDEO';
      const events = video ? ['loadeddata', 'canplay'] : ['load'];
      const off = () => {
        events.forEach(t => el.removeEventListener(t, ready));
        el.removeEventListener('error', fail);
        signal.removeEventListener('abort', cancel);
      };
      const fail = () => {
        off();
        reject(new Error('Media could not be decoded. Check the codec or host media policy.'));
      };
      const cancel = () => {
        off();
        reject(signal.reason || makeAbortError());
      };
      const ready = () => {
        if (!mediaSizes(el).every(v => v > 0)) return fail();
        off();
        resolve(el);
      };
      if (video || typeof el.decode !== 'function') {
        events.forEach(t => el.addEventListener(t, ready));
      }
      el.addEventListener('error', fail);
      signal.addEventListener('abort', cancel, { once: true });
      if (video && isLocalHttpUrl(url)) el.crossOrigin = 'anonymous';
      el.src = url;
      if (!video && typeof el.decode === 'function') {
        Promise.resolve().then(() => el.decode()).then(ready, fail);
      } else if ((video ? el.readyState >= 2 : el.complete) && mediaSizes(el)[0] > 0) {
        ready();
      }
    });
  }

  async function capturePosterFromMedia(file, type = file?.type || '', env = {}) {
    const doc = env.document || globalThis.document;
    const urlApi = env.URL || globalThis.URL;
    if (!doc || !urlApi?.createObjectURL) {
      return { width: 0, height: 0, duration: 0, durationSec: 0, posterDataUrl: '' };
    }
    const video = /video/i.test(type) || /\.(mp4|webm|mov|m4v)$/i.test(file?.name || '');
    const el = doc.createElement(video ? 'video' : 'img');
    if (video) {
      el.muted = true;
      el.playsInline = true;
      el.preload = 'auto';
    }
    const url = urlApi.createObjectURL(file);
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(new Error('Poster capture timed out')), 8000);
    try {
      await waitForMedia(el, url, ctl.signal);
      const [width, height] = mediaSizes(el);
      const duration = Number.isFinite(el.duration) ? el.duration : 0;
      if (video && duration > 0.05) {
        let onSeeked;
        const seeked = new Promise(resolve => {
          onSeeked = resolve;
          el.addEventListener('seeked', onSeeked, { once: true });
        });
        try {
          el.currentTime = Math.min(0.2, duration / 2);
          await abortable(seeked, ctl.signal);
        } catch {
          // A stream without a seekable range may still expose its first frame.
        } finally {
          el.removeEventListener('seeked', onSeeked);
        }
      }
      return {
        width,
        height,
        duration,
        durationSec: duration,
        posterDataUrl: snapshot(doc, el)
      };
    } finally {
      clearTimeout(timer);
      ctl.abort();
      clearSource(el);
      urlApi.revokeObjectURL?.(url);
    }
  }

  function createWallpaperEngine({
    document: doc = globalThis.document,
    window: win = globalThis.window,
    resolveMediaUrl = item => item.mediaUrl,
    resolvePosterUrl = item => item.posterUrl,
    onStatusChange = () => {},
    onControlChange = null,
    onHotkeyAction = null,
    locale = ''
  } = {}) {
    const urlApi = win?.URL || globalThis.URL;
    let zh = /^zh/i.test(locale || win?.navigator?.language || 'zh-CN');
    const tr = (cn, en) => (zh ? cn : en);
    let state = DEFAULT_WALLPAPER_STATE;
    let current = null;
    let pending = null;
    let root = null;
    let style = null;
    let disposed = false;
    let manualPause = false;
    let focused = doc?.hasFocus?.() !== false;
    let diag = { status: 'disabled', paused: false, liveVideoCount: 0, economyMode: false, canvasBudget: null };
    let resizeObserver = null;
    let hudVolume = null;
    let autoplayUnlockArmed = false;
    const measuredDims = new Map();

    function enrichItem(item) {
      if (!item) return item;
      if ((Number(item.width) || 0) > 0 && (Number(item.height) || 0) > 0) return item;
      const m = measuredDims.get(item.id);
      return m ? { ...item, width: m.width, height: m.height, orientation: m.orientation } : item;
    }

    function recordMeasuredDims(item, el) {
      if (!item?.id || !el) return false;
      if ((Number(item.width) || 0) > 0 && (Number(item.height) || 0) > 0) return false;
      const [mw, mh] = mediaSizes(el);
      if (!mw || !mh) return false;
      const prev = measuredDims.get(item.id);
      if (prev && prev.width === mw && prev.height === mh) return false;
      measuredDims.set(item.id, {
        width: mw,
        height: mh,
        orientation: mw === mh ? 'square' : mw > mh ? 'landscape' : 'portrait'
      });
      return true;
    }

    // Web Backdrop & Interactive Fullscreen + Hotkey Engine state
    let webInteractive = false;
    let webDockRect = null;
    let webExitBar = null;
    let webReloadNonce = 0;
    let webVideoFocus = false;
    let webMediaSnap = null;
    let webMediaPollInFlight = false;
    let webMediaControlBusy = false;
    let webSeekTimer = null;
    let webSeekPending = null;
    let webCrashTimestamps = [];
    let webRecoverTimer = null;
    let isRecordingHotkey = false;
    let hotkeysOverride = null;
    let globalKeyListenersAttached = false;

    // Interactive Floating Cinema HUD state
    let hudEl = null;
    let hudStyleEl = null;
    let hudRefs = null;
    let hudOpen = false;
    let isPinned = false;
    let isPeek = false;
    let isHovering = false;
    let isScrubbing = false;
    let isSeekDragging = false;
    let isChordHeld = false;
    let hideTimer = null;
    let syncTimer = null;
    let activeTargetKey = '';
    let targetsSig = '';
    let attachedVideo = null;
    let hudListenersAttached = false;
    // onHudKeyDown listens on both window and document (capture). A trusted key event
    // hits both with the same object and a microtask checkpoint in between, so the
    // dedupe must be per event object — never reset by a microtask.
    const handledKeyDowns = new WeakSet();
    let lastKeyUpEvent = null;
    let lastPointerUpEvent = null;

    const HUD_VIDEO_EVENTS = ['timeupdate', 'play', 'pause', 'volumechange', 'ratechange', 'loadedmetadata', 'durationchange', 'seeked'];

    const reduced = win?.matchMedia?.('(prefers-reduced-motion: reduce)') || null;
    const width = () => win?.innerWidth || doc?.documentElement?.clientWidth || 1;
    const height = () => win?.innerHeight || doc?.documentElement?.clientHeight || 1;
    const isPaused = () => Boolean(
      manualPause ||
      state.paused ||
      (state.pauseOnBlur && !focused) ||
      (state.pauseOnHidden && doc?.hidden) ||
      (state.respectReducedMotion && reduced?.matches)
    );

    const isWebModeActive = () => Boolean(state.enabled && state.backdropMode === 'web' && current && !current.dead && current.isWeb);
    const canShowHud = () => Boolean(!disposed && state.enabled && (getLiveVideos().length > 0 || isWebModeActive()));

    function emitHotkeyAction(action) {
      if (typeof onHotkeyAction !== 'function' || !action) return;
      try {
        onHotkeyAction(action);
      } catch {
        // Ignore host hotkey callback errors.
      }
    }

    function getEffectiveHotkeys() {
      const merged = {
        ...DEFAULT_HOTKEYS,
        ...(state.hotkeys && typeof state.hotkeys === 'object' ? state.hotkeys : {}),
        ...(hotkeysOverride && typeof hotkeysOverride === 'object' ? hotkeysOverride : {})
      };
      const out = {};
      for (const action of Object.keys(DEFAULT_HOTKEYS)) {
        const raw = merged[action];
        out[action] = raw === '' || raw === null ? '' : normalizeHotkey(typeof raw === 'string' ? raw : '');
      }
      return out;
    }

    function isEditableTarget(target) {
      if (!target) return false;
      const tag = String(target.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
      if (target.isContentEditable) return true;
      const ce = target.getAttribute?.('contenteditable');
      if (ce === '' || ce === 'true' || ce === 'plaintext-only') return true;
      return Boolean(target.closest?.('input,textarea,select,[contenteditable="true"],[contenteditable=""]'));
    }

    function getWebDisplayTitle() {
      const raw = current?.webInfo?.originalUrl || state.webUrl || '';
      if (!raw) return tr('网页背景', 'Web backdrop');
      try {
        const u = new URL(raw);
        const host = u.hostname.replace(/^www\./, '');
        const bm = (state.webBookmarks || []).find(b => b && b.url === raw && b.title);
        return bm ? bm.title : host;
      } catch {
        return raw.slice(0, 40);
      }
    }

    function unmountWebExitBar() {
      webExitBar?.remove();
      webExitBar = null;
    }

    function mountWebExitBar() {
      if (webExitBar || !doc?.body) return;
      const bar = make('div');
      bar.id = 'agy-wallpaper-web-exit-bar';
      bar.setAttribute('role', 'region');
      bar.setAttribute('aria-label', tr('网页交互全屏控制条', 'Interactive web page controls'));
      const label = make('span', 'agy-wp-exit-label');
      label.textContent = tr('🌐 网页交互全屏中', '🌐 Interacting with web page');
      const sep1 = make('span', 'agy-wp-exit-sep');
      sep1.textContent = '|';
      const reloadBtn = make('button', 'agy-wp-exit-btn');
      reloadBtn.type = 'button';
      reloadBtn.setAttribute('type', 'button');
      reloadBtn.dataset.action = 'web-reload';
      reloadBtn.setAttribute('data-action', 'web-reload');
      reloadBtn.textContent = tr('↻ 刷新', '↻ Reload');
      reloadBtn.addEventListener('click', e => {
        e?.stopPropagation?.();
        reloadWeb();
      });
      const sep2 = make('span', 'agy-wp-exit-sep');
      sep2.textContent = '|';
      const exitBtn = make('button', 'agy-wp-exit-btn agy-wp-exit-btn-primary');
      exitBtn.type = 'button';
      exitBtn.setAttribute('type', 'button');
      exitBtn.dataset.action = 'web-exit';
      exitBtn.setAttribute('data-action', 'web-exit');
      exitBtn.textContent = tr('返回写代码 (Esc)', 'Back to coding (Esc)');
      exitBtn.addEventListener('click', e => {
        e?.stopPropagation?.();
        setWebInteractive(false);
      });
      bar.appendChild(label);
      bar.appendChild(sep1);
      if (canWebVideoFocus()) {
        const focusBtn = make('button', 'agy-wp-exit-btn');
        focusBtn.type = 'button';
        focusBtn.setAttribute('type', 'button');
        focusBtn.dataset.action = 'web-video-focus';
        focusBtn.setAttribute('data-action', 'web-video-focus');
        focusBtn.setAttribute('aria-pressed', webVideoFocus ? 'true' : 'false');
        focusBtn.textContent = webVideoFocus ? tr('🎞 退出只看视频', '🎞 Exit video only') : tr('🎞 只看视频', '🎞 Video only');
        focusBtn.addEventListener('click', e => {
          e?.stopPropagation?.();
          const next = !webVideoFocus;
          void setWebVideoFocus(next, { autoPlay: next }).then(applied => {
            if (next && applied === false) {
              webVideoFocus = false;
            }
            focusBtn.setAttribute('aria-pressed', webVideoFocus ? 'true' : 'false');
            focusBtn.textContent = webVideoFocus ? tr('🎞 退出只看视频', '🎞 Exit video only') : tr('🎞 只看视频', '🎞 Video only');
            if (hudEl && hudOpen) syncHudView();
          });
        });
        bar.appendChild(focusBtn);
        const sepFocus = make('span', 'agy-wp-exit-sep');
        sepFocus.textContent = '|';
        bar.appendChild(sepFocus);
      }
      bar.appendChild(reloadBtn);
      bar.appendChild(sep2);
      bar.appendChild(exitBtn);
      doc.body.appendChild(bar);
      webExitBar = bar;
    }

    function getWebScrollbarMode() {
      return (webInteractive || Boolean(webDockRect)) ? 'dark' : 'hidden';
    }

    function syncWebGuestScrollbar(scene = current) {
      if (!isGuestReady(scene)) return;
      const mode = getWebScrollbarMode();
      if (scene.scrollbarMode === mode) return;
      scene.scrollbarMode = mode;
      void execWebMedia(`setScrollbarMode(${JSON.stringify(mode)})`, scene);
    }

    function syncWebDock() {
      const rootEl = doc?.documentElement;
      if (!rootEl) return false;
      const active = Boolean(
        !disposed
        && webDockRect
        && !webInteractive
        && isWebModeActive()
        && Number.isFinite(webDockRect.width) && webDockRect.width >= 80
        && Number.isFinite(webDockRect.height) && webDockRect.height >= 80
      );
      if (active) {
        if (rootEl.dataset) rootEl.dataset.agyWpWebDock = 'on';
        rootEl.setAttribute?.('data-agy-wp-web-dock', 'on');
        rootEl.style?.setProperty?.('--agy-wp-dock-left', `${Math.round(webDockRect.left)}px`);
        rootEl.style?.setProperty?.('--agy-wp-dock-top', `${Math.round(webDockRect.top)}px`);
        rootEl.style?.setProperty?.('--agy-wp-dock-width', `${Math.round(webDockRect.width)}px`);
        rootEl.style?.setProperty?.('--agy-wp-dock-height', `${Math.round(webDockRect.height)}px`);
      } else {
        if (rootEl.dataset) delete rootEl.dataset.agyWpWebDock;
        rootEl.removeAttribute?.('data-agy-wp-web-dock');
        rootEl.style?.removeProperty?.('--agy-wp-dock-left');
        rootEl.style?.removeProperty?.('--agy-wp-dock-top');
        rootEl.style?.removeProperty?.('--agy-wp-dock-width');
        rootEl.style?.removeProperty?.('--agy-wp-dock-height');
      }
      if (isGuestReady(current)) syncWebGuestScrollbar(current);
      return active;
    }

    /** Video focus needs script access to the page: only a `<webview>` guest allows it. */
    function canWebVideoFocus() {
      return Boolean(current && !current.dead && current.isWeb && current.webGuest);
    }

    function isGuestReady(scene = current) {
      return Boolean(scene && !scene.dead && scene.isWeb && scene.webGuest && scene.webReady);
    }

    function safeGuestMute(scene, muted) {
      if (!isGuestReady(scene)) return false;
      try {
        scene.webGuest.setAudioMuted?.(Boolean(muted));
        return true;
      } catch {
        return false;
      }
    }

    function safeGuestExec(scene, code) {
      if (!isGuestReady(scene) || typeof scene.webGuest.executeJavaScript !== 'function') {
        return Promise.resolve(null);
      }
      try {
        return Promise.resolve(scene.webGuest.executeJavaScript(code)).catch(() => null);
      } catch {
        return Promise.resolve(null);
      }
    }

    function execWebMedia(expr, scene = current) {
      if (!isGuestReady(scene)) return Promise.resolve(null);
      return safeGuestExec(scene, `${WEB_MEDIA_BRIDGE_SOURCE};window.__agyAuroraWebMedia.${expr}`);
    }

    function applyWebMediaSnapshot(snap) {
      if (disposed || !isWebModeActive()) return;
      if (snap && typeof snap === 'object') {
        webMediaSnap = snap;
        if (hudEl && hudOpen) syncHudView();
      }
    }

    async function pollWebMediaState() {
      if (disposed || webMediaPollInFlight || !isWebModeActive() || !isGuestReady(current)) return null;
      webMediaPollInFlight = true;
      const sceneRef = current;
      try {
        const snap = await execWebMedia('state()', sceneRef);
        if (!disposed && current === sceneRef && snap && typeof snap === 'object') {
          webMediaSnap = snap;
          if (hudEl && hudOpen) syncHudView();
        }
        return snap;
      } finally {
        webMediaPollInFlight = false;
      }
    }

    function clearWebSeekTimer() {
      if (webSeekTimer !== null) {
        clearTimeout(webSeekTimer);
        webSeekTimer = null;
      }
      webSeekPending = null;
    }

    function clearWebRecoverTimer() {
      if (webRecoverTimer !== null) {
        clearTimeout(webRecoverTimer);
        webRecoverTimer = null;
      }
    }

    function scheduleWebSeek(targetSec, immediate = false) {
      if (!Number.isFinite(targetSec) || targetSec < 0) return;
      webSeekPending = targetSec;
      const flush = () => {
        webSeekTimer = null;
        const val = webSeekPending;
        webSeekPending = null;
        if (val === null || disposed || !isGuestReady(current)) return;
        void execWebMedia(`seekTo(${val.toFixed(3)})`).then(applyWebMediaSnapshot);
      };
      if (immediate) {
        if (webSeekTimer !== null) {
          clearTimeout(webSeekTimer);
          webSeekTimer = null;
        }
        flush();
        return;
      }
      if (webSeekTimer === null) {
        webSeekTimer = setTimeout(flush, 90);
      }
    }

    function syncWebGuestRootAttr() {
      const rootEl = doc?.documentElement;
      if (!rootEl) return;
      const on = Boolean(!disposed && current && !current.dead && current.webGuest);
      if (on) {
        if (rootEl.dataset) rootEl.dataset.agyWpWebGuest = 'on';
        rootEl.setAttribute?.('data-agy-wp-web-guest', 'on');
      } else {
        if (rootEl.dataset) delete rootEl.dataset.agyWpWebGuest;
        rootEl.removeAttribute?.('data-agy-wp-web-guest');
      }
    }

    /** Resolves once applied (false while the guest is still loading: dom-ready re-applies). */
    function applyVideoFocus(scene = current, { autoPlay = false } = {}) {
      const guest = scene && !scene.dead && scene.webReady ? scene.webGuest : null;
      if (!guest) return Promise.resolve(false);
      const callExpr = autoPlay
        ? `${VIDEO_FOCUS_SOURCE};window.__agyAuroraVideoFocus.set(${webVideoFocus}, { autoPlay: true })`
        : `${VIDEO_FOCUS_SOURCE};window.__agyAuroraVideoFocus.set(${webVideoFocus})`;
      try {
        return Promise.resolve(guest.executeJavaScript(callExpr)).catch(() => false);
      } catch {
        return Promise.resolve(false);
      }
    }

    async function setWebVideoFocus(on, { autoPlay = false, onlyIfFound = false } = {}) {
      const next = Boolean(on);
      const prev = webVideoFocus;
      webVideoFocus = next;
      const applied = await applyVideoFocus(current, { autoPlay: next && autoPlay });
      if (next && onlyIfFound && !applied) {
        webVideoFocus = prev;
      }
      return applied;
    }

    function ensureWebVideoPlaying(opts = {}) {
      if (!isWebModeActive() || !isGuestReady(current)) return Promise.resolve(null);
      const arg = opts && opts.onlyIfRecentlyPlaying ? '{ onlyIfRecentlyPlaying: true }' : '{}';
      return execWebMedia(`ensurePlaying(${arg})`).then(snap => {
        applyWebMediaSnapshot(snap);
        return snap;
      });
    }

    function setWebViewportRect(rect) {
      if (
        rect
        && typeof rect === 'object'
        && Number.isFinite(Number(rect.left))
        && Number.isFinite(Number(rect.top))
        && Number.isFinite(Number(rect.width))
        && Number.isFinite(Number(rect.height))
        && Number(rect.width) >= 80
        && Number(rect.height) >= 80
      ) {
        webDockRect = {
          left: Math.max(0, Number(rect.left)),
          top: Math.max(0, Number(rect.top)),
          width: Number(rect.width),
          height: Number(rect.height)
        };
      } else {
        webDockRect = null;
      }
      return syncWebDock();
    }

    function setWebInteractive(on) {
      const next = Boolean(on) && isWebModeActive();
      webInteractive = next;
      if (doc?.documentElement) {
        if (next) {
          if (doc.documentElement.dataset) doc.documentElement.dataset.agyWpWebInteractive = 'on';
          doc.documentElement.setAttribute?.('data-agy-wp-web-interactive', 'on');
        } else {
          if (doc.documentElement.dataset) delete doc.documentElement.dataset.agyWpWebInteractive;
          doc.documentElement.removeAttribute?.('data-agy-wp-web-interactive');
        }
      }
      if (next) {
        hideHud({ unpin: false, clearPeek: true });
        mountWebExitBar();
      } else {
        unmountWebExitBar();
      }
      syncWebDock();
      if (hudEl && hudOpen) syncHudView();
      return webInteractive;
    }

    function reloadWeb() {
      if (disposed || !isWebModeActive()) return false;
      clearWebSeekTimer();
      webMediaSnap = null;
      if (isGuestReady(current) && typeof current.webGuest.reload === 'function') {
        try {
          current.webGuest.reload();
          return true;
        } catch {
          // Fall through to full remount if the guest is detached or crashed.
        }
      }
      webReloadNonce += 1;
      void render();
      return true;
    }

    const buildDiagnostics = (status, extra = {}) => ({
      status,
      ...extra,
      paused: isPaused(),
      layout: extra.layout !== undefined ? extra.layout : current?.layout,
      economyMode: Boolean(extra.economyMode !== undefined ? extra.economyMode : current?.economyMode),
      canvasBudget: extra.canvasBudget !== undefined ? extra.canvasBudget : (current?.canvasBudget || null),
      liveVideoCount: current?.videos?.length || 0
    });

    const emit = (status, extra = {}) => {
      diag = buildDiagnostics(status, extra);
      onStatusChange({ ...diag });
    };

    function emitControlChange(patch) {
      if (typeof onControlChange !== 'function' || !patch) return;
      try {
        onControlChange({ ...patch });
      } catch {
        // Ignore host control callback errors so playback controls stay responsive.
      }
    }

    const make = (tag, className) => {
      const el = doc.createElement(tag);
      if (className) el.className = className;
      return el;
    };

    function getLiveVideos() {
      if (disposed || !current || current.dead || !current.videoEntries?.length) return [];
      return current.videoEntries.map(entry => ({ ...entry }));
    }

    function getActiveTarget() {
      const list = current && !current.dead && current.videoEntries?.length ? current.videoEntries : [];
      if (!list.length) return null;
      const hit = activeTargetKey ? list.find(e => e.key === activeTargetKey) : null;
      if (hit) return hit;
      activeTargetKey = list[0].key;
      return list[0];
    }

    function isAutoplayBlockedError(err) {
      if (!err) return false;
      const name = String(err.name || '');
      const msg = String(err.message || '');
      return name === 'NotAllowedError' || /notallowederror|user didn't interact|autoplay/i.test(msg);
    }

    function onAutoplayUserGesture() {
      disarmAutoplayUnlock();
      if (disposed || !current || current.dead || !current.autoplayMutedFallback) return;
      if (state.muted !== false) {
        current.autoplayMutedFallback = false;
        return;
      }
      current.autoplayMutedFallback = false;
      applySceneAudio({ ensurePlay: true });
      if (hudEl) syncHudView();
    }

    function armAutoplayUnlock() {
      if (autoplayUnlockArmed || disposed) return;
      autoplayUnlockArmed = true;
      doc?.addEventListener?.('pointerdown', onAutoplayUserGesture, true);
      doc?.addEventListener?.('keydown', onAutoplayUserGesture, true);
      win?.addEventListener?.('pointerdown', onAutoplayUserGesture, true);
      win?.addEventListener?.('keydown', onAutoplayUserGesture, true);
    }

    function disarmAutoplayUnlock() {
      if (!autoplayUnlockArmed) return;
      autoplayUnlockArmed = false;
      doc?.removeEventListener?.('pointerdown', onAutoplayUserGesture, true);
      doc?.removeEventListener?.('keydown', onAutoplayUserGesture, true);
      win?.removeEventListener?.('pointerdown', onAutoplayUserGesture, true);
      win?.removeEventListener?.('keydown', onAutoplayUserGesture, true);
    }

    async function playVideoWithFallback(scene, video, { abortSignal = null, reportError = false } = {}) {
      const invokePlay = () => {
        const res = video.play();
        return abortSignal ? abortable(Promise.resolve(res), abortSignal) : Promise.resolve(res);
      };
      try {
        await invokePlay();
        return true;
      } catch (err) {
        if (disposed || scene?.dead || abortSignal?.aborted) {
          if (abortSignal) throw err;
          return false;
        }
        if (!video.muted && isAutoplayBlockedError(err)) {
          if (scene) scene.autoplayMutedFallback = true;
          video.muted = true;
          armAutoplayUnlock();
          if (scene === current && hudEl) syncHudView();
          try {
            await invokePlay();
            return true;
          } catch (err2) {
            if (abortSignal) throw err2;
            if (reportError && !isPaused()) runtimeError(scene, err2);
            return false;
          }
        }
        if (abortSignal) throw err;
        if (reportError && !isPaused()) runtimeError(scene, err);
        return false;
      }
    }

    function applyVideoSettings(video, _entry = null, scene = current) {
      const nextRate = clamp(state.playbackRate, 0.25, 2, 1);
      if (video.playbackRate !== nextRate) video.playbackRate = nextRate;
      const nextVol = resolveVolume(state.volume);
      if (video.volume !== nextVol) video.volume = nextVol;
      const targetMuted = state.muted !== false || Boolean(scene?.autoplayMutedFallback);
      if (video.muted !== targetMuted) video.muted = targetMuted;
    }

    function applySceneAudio({ ensurePlay = false } = {}) {
      if (!current || current.dead) return;
      const stop = isPaused();
      const entries = current.videoEntries?.length
        ? current.videoEntries
        : current.videos.map(v => ({ video: v }));
      for (const entry of entries) {
        const video = entry.video;
        const wasMuted = Boolean(video.muted);
        applyVideoSettings(video, entry.key ? entry : null, current);
        if (ensurePlay && !stop && !video.muted && (video.paused || wasMuted)) {
          void playVideoWithFallback(current, video, { reportError: false });
        }
      }
    }

    function clearHideTimer() {
      if (hideTimer !== null) {
        clearTimeout(hideTimer);
        hideTimer = null;
      }
    }

    function stopSyncLoop() {
      if (syncTimer !== null) {
        clearTimeout(syncTimer);
        syncTimer = null;
      }
    }

    function startSyncLoop() {
      stopSyncLoop();
      if (!hudOpen || !hudEl || disposed) return;
      const step = () => {
        syncTimer = null;
        if (!hudOpen || !hudEl || disposed) return;
        if (isWebModeActive() && !getLiveVideos().length && isGuestReady(current)) {
          void pollWebMediaState();
        }
        syncHudView();
        syncTimer = setTimeout(step, 300);
      };
      syncTimer = setTimeout(step, 300);
    }

    function setPeekMode(on) {
      isPeek = Boolean(on);
      if (doc?.documentElement) {
        if (isPeek) {
          if (doc.documentElement.dataset) doc.documentElement.dataset.agyWpPeek = 'on';
          doc.documentElement.setAttribute?.('data-agy-wp-peek', 'on');
        } else {
          if (doc.documentElement.dataset) delete doc.documentElement.dataset.agyWpPeek;
          doc.documentElement.removeAttribute?.('data-agy-wp-peek');
        }
      }
      if (hudRefs?.peekBtn) {
        hudRefs.peekBtn.setAttribute('aria-pressed', isPeek ? 'true' : 'false');
        hudRefs.peekBtn.dataset.active = isPeek ? 'true' : 'false';
        hudRefs.peekBtn.setAttribute('title', isPeek ? tr('退出透视观影 (Alt+V / Esc)', 'Exit peek (Alt+V / Esc)') : tr('透视观影 (Alt+V)', 'Peek (Alt+V)'));
      }
      syncGuestKeyRemote();
    }

    function scheduleHide(delayMs) {
      clearHideTimer();
      if (!hudOpen || isPinned || isHovering || isScrubbing || isChordHeld) return;
      hideTimer = setTimeout(() => {
        hideTimer = null;
        if (!hudOpen || isPinned || isHovering || isScrubbing || isChordHeld) return;
        hideHud({ unpin: false, clearPeek: false });
      }, delayMs);
    }

    const onHudVideoEvent = () => {
      if (hudEl && hudOpen) syncHudView();
    };

    function detachHudVideo() {
      if (!attachedVideo) return;
      for (const ev of HUD_VIDEO_EVENTS) attachedVideo.removeEventListener(ev, onHudVideoEvent);
      attachedVideo = null;
    }

    function attachHudVideo(video) {
      if (attachedVideo === video) return;
      detachHudVideo();
      if (!video) return;
      attachedVideo = video;
      for (const ev of HUD_VIDEO_EVENTS) video.addEventListener(ev, onHudVideoEvent);
    }

    function syncTargetPills() {
      if (!hudRefs?.targets || targetsSig === '') return;
      targetsSig = '';
      hudRefs.targets.replaceChildren();
      hudRefs.targets.dataset.empty = 'true';
      hudRefs.targets.setAttribute('data-empty', 'true');
    }

    /**
     * syncHudView runs several times a second. Rewriting innerHTML every tick detaches
     * the <svg> under the pointer between mousedown and mouseup, and Chromium then
     * drops the click — so only touch the icon when it really changes.
     */
    function setHudIcon(btn, icon) {
      if (!btn || btn.dataset.icon === icon) return;
      btn.innerHTML = HUD_ICONS[icon];
      btn.dataset.icon = icon;
    }

    function syncHudView() {
      if (!hudEl || !hudRefs) return;
      const webMode = isWebModeActive() && !getLiveVideos().length;
      if (webMode) {
        detachHudVideo();
        const hasGuestVideo = Boolean(webMediaSnap && webMediaSnap.hasVideo);
        const modeVal = hasGuestVideo ? 'web-video' : 'web';
        hudEl.dataset.mode = modeVal;
        hudEl.setAttribute('data-mode', modeVal);

        const rawTitle = (webMediaSnap?.title && String(webMediaSnap.title).trim()) || getWebDisplayTitle();
        hudRefs.title.textContent = rawTitle;
        hudRefs.title.setAttribute('title', current?.currentGuestUrl || current?.webInfo?.originalUrl || state.webUrl || rawTitle);
        hudRefs.targets.replaceChildren();
        hudRefs.targets.dataset.empty = 'true';
        hudRefs.targets.setAttribute('data-empty', 'true');

        if (hasGuestVideo) {
          const dur = Number.isFinite(webMediaSnap.duration) && webMediaSnap.duration > 0 ? webMediaSnap.duration : 0;
          const cur = Number.isFinite(webMediaSnap.currentTime) && webMediaSnap.currentTime >= 0 ? webMediaSnap.currentTime : 0;
          const forceHours = dur >= 3600;
          if (!isSeekDragging) {
            const ratio = dur > 0 ? clamp(cur / dur, 0, 1, 0) : 0;
            const pctStr = `${(ratio * 100).toFixed(2)}%`;
            hudRefs.seek.value = String(Math.round(ratio * 1000));
            hudRefs.seek.style.setProperty('--agy-wp-hud-pct', pctStr);
            if (hudRefs.seekFill) hudRefs.seekFill.style.width = pctStr;
            hudRefs.timeCur.textContent = formatTimecode(cur, forceHours);
            hudRefs.timeDur.textContent = dur > 0 ? formatTimecode(dur, forceHours) : '--:--';
          }

          const pausedNow = Boolean(webMediaSnap.paused);
          hudEl.dataset.paused = pausedNow ? 'true' : 'false';
          hudEl.setAttribute('data-paused', pausedNow ? 'true' : 'false');
          setHudIcon(hudRefs.playBtn, pausedNow ? 'play' : 'pause');
          hudRefs.playBtn.setAttribute('aria-pressed', pausedNow ? 'false' : 'true');
          hudRefs.playBtn.setAttribute('aria-label', pausedNow ? tr('播放', 'Play') : tr('暂停', 'Pause'));
          hudRefs.playBtn.setAttribute('title', pausedNow ? tr('播放 (Alt+0)', 'Play (Alt+0)') : tr('暂停 (Alt+0)', 'Pause (Alt+0)'));

          const mutedNow = Boolean(state.webMuted || webMediaSnap.muted);
          const vol = Number.isFinite(webMediaSnap.volume) ? clamp(webMediaSnap.volume, 0, 1, 0.7) : resolveVolume(state.volume);
          const displayVolPct = mutedNow ? 0 : Math.round(vol * 100);
          setHudIcon(hudRefs.muteBtn, mutedNow || vol === 0 ? 'volOff' : 'volOn');
          hudRefs.muteBtn.setAttribute('aria-pressed', mutedNow ? 'true' : 'false');
          hudRefs.muteBtn.setAttribute('aria-label', mutedNow ? tr('取消静音', 'Unmute') : tr('静音', 'Mute'));
          hudRefs.muteBtn.setAttribute('title', mutedNow ? tr('取消静音 (Alt+1)', 'Unmute (Alt+1)') : tr('静音 (Alt+1)', 'Mute (Alt+1)'));
          hudRefs.volume.value = String(displayVolPct);
          hudRefs.volume.style.setProperty('--agy-wp-hud-vol-pct', `${displayVolPct}%`);
          if (hudRefs.volFill) hudRefs.volFill.style.width = `${displayVolPct}%`;
          if (hudRefs.volVal) hudRefs.volVal.textContent = `${displayVolPct}%`;

          const rate = clamp(webMediaSnap.playbackRate, 0.25, 2, 1);
          hudRefs.rateBtn.textContent = formatPlaybackRate(rate);
        } else {
          hudEl.dataset.paused = 'false';
          hudEl.setAttribute('data-paused', 'false');
          hudRefs.timeCur.textContent = '';
          hudRefs.timeDur.textContent = '';
        }

        if (hudRefs.webInteractBtn) {
          hudRefs.webInteractBtn.setAttribute('aria-pressed', webInteractive ? 'true' : 'false');
          hudRefs.webInteractBtn.dataset.active = webInteractive ? 'true' : 'false';
        }
        if (hudRefs.webFocusBtn) {
          hudRefs.webFocusBtn.hidden = !canWebVideoFocus();
          hudRefs.webFocusBtn.setAttribute('aria-pressed', webVideoFocus ? 'true' : 'false');
          hudRefs.webFocusBtn.dataset.active = webVideoFocus ? 'true' : 'false';
          hudRefs.webFocusBtn.setAttribute('title', webVideoFocus ? tr('退出只看视频', 'Exit video only') : tr('只看视频', 'Video only'));
          if (hudRefs.webFocusLbl) hudRefs.webFocusLbl.textContent = webVideoFocus ? tr('退出只看', 'Exit focus') : tr('只看视频', 'Video only');
        }
        hudRefs.peekBtn.setAttribute('aria-pressed', isPeek ? 'true' : 'false');
        hudRefs.peekBtn.dataset.active = isPeek ? 'true' : 'false';
        hudRefs.pinBtn.setAttribute('aria-pressed', isPinned ? 'true' : 'false');
        hudRefs.pinBtn.dataset.active = isPinned ? 'true' : 'false';
        return;
      }
      hudEl.dataset.mode = 'video';
      hudEl.setAttribute('data-mode', 'video');
      const entries = current && !current.dead && current.videoEntries?.length ? current.videoEntries : [];
      const activeEntry = getActiveTarget();
      if (!activeEntry?.video) return;
      attachHudVideo(activeEntry.video);
      syncTargetPills(entries, activeEntry);

      const v = activeEntry.video;
      const title = activeEntry.item?.label || activeEntry.item?.fileName || activeEntry.label || tr('视频壁纸', 'Video wallpaper');
      hudRefs.title.textContent = title;
      hudRefs.title.setAttribute('title', title);

      const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
      const cur = Number.isFinite(v.currentTime) && v.currentTime >= 0 ? v.currentTime : 0;
      const forceHours = dur >= 3600;
      if (!isSeekDragging) {
        const ratio = dur > 0 ? clamp(cur / dur, 0, 1, 0) : 0;
        const pctStr = `${(ratio * 100).toFixed(2)}%`;
        hudRefs.seek.value = String(Math.round(ratio * 1000));
        hudRefs.seek.style.setProperty('--agy-wp-hud-pct', pctStr);
        if (hudRefs.seekFill) hudRefs.seekFill.style.width = pctStr;
        hudRefs.timeCur.textContent = formatTimecode(cur, forceHours);
        hudRefs.timeDur.textContent = dur > 0 ? formatTimecode(dur, forceHours) : '--:--';
      }

      const pausedNow = Boolean(v.paused || isPaused());
      hudEl.dataset.paused = pausedNow ? 'true' : 'false';
      hudEl.setAttribute('data-paused', pausedNow ? 'true' : 'false');
      setHudIcon(hudRefs.playBtn, pausedNow ? 'play' : 'pause');
      hudRefs.playBtn.setAttribute('aria-pressed', pausedNow ? 'false' : 'true');
      hudRefs.playBtn.setAttribute('aria-label', pausedNow ? tr('播放', 'Play') : tr('暂停', 'Pause'));
      hudRefs.playBtn.setAttribute('title', pausedNow ? tr('播放 (Alt+0)', 'Play (Alt+0)') : tr('暂停 (Alt+0)', 'Pause (Alt+0)'));

      const mutedNow = Boolean(v.muted);
      const vol = Number.isFinite(v.volume) ? clamp(v.volume, 0, 1, 0.7) : resolveVolume(state.volume);
      const displayVolPct = mutedNow ? 0 : Math.round(vol * 100);
      setHudIcon(hudRefs.muteBtn, mutedNow || vol === 0 ? 'volOff' : 'volOn');
      hudRefs.muteBtn.setAttribute('aria-pressed', mutedNow ? 'true' : 'false');
      hudRefs.muteBtn.setAttribute('aria-label', mutedNow ? tr('取消静音', 'Unmute') : tr('静音', 'Mute'));
      hudRefs.muteBtn.setAttribute('title', mutedNow ? tr('取消静音 (Alt+1)', 'Unmute (Alt+1)') : tr('静音 (Alt+1)', 'Mute (Alt+1)'));
      hudRefs.volume.value = String(displayVolPct);
      hudRefs.volume.style.setProperty('--agy-wp-hud-vol-pct', `${displayVolPct}%`);
      if (hudRefs.volFill) hudRefs.volFill.style.width = `${displayVolPct}%`;
      if (hudRefs.volVal) hudRefs.volVal.textContent = `${displayVolPct}%`;

      const rate = clamp(v.playbackRate || state.playbackRate, 0.25, 2, 1);
      hudRefs.rateBtn.textContent = formatPlaybackRate(rate);

      hudRefs.peekBtn.setAttribute('aria-pressed', isPeek ? 'true' : 'false');
      hudRefs.peekBtn.dataset.active = isPeek ? 'true' : 'false';
      hudRefs.pinBtn.setAttribute('aria-pressed', isPinned ? 'true' : 'false');
      hudRefs.pinBtn.dataset.active = isPinned ? 'true' : 'false';
    }

    function openHud() {
      if (!hudEl || !canShowHud()) return false;
      clearHideTimer();
      hudOpen = true;
      hudEl.dataset.open = 'true';
      hudEl.setAttribute('data-open', 'true');
      hudEl.setAttribute('aria-hidden', 'false');
      if (isWebModeActive() && !getLiveVideos().length && isGuestReady(current)) {
        void pollWebMediaState();
      }
      syncHudView();
      startSyncLoop();
      syncGuestKeyRemote();
      return true;
    }

    function hideHud({ unpin = false, clearPeek = false } = {}) {
      clearHideTimer();
      stopSyncLoop();
      if (unpin) isPinned = false;
      if (clearPeek) setPeekMode(false);
      hudOpen = false;
      // Never leave focus parked on a hidden HUD slider: it would swallow the
      // bare Space / arrow remote the next time the player appears.
      releaseHudFocus();
      if (hudEl) {
        hudEl.dataset.open = 'false';
        hudEl.setAttribute('data-open', 'false');
        hudEl.setAttribute('aria-hidden', 'true');
      }
      if (hudRefs?.pinBtn) {
        hudRefs.pinBtn.setAttribute('aria-pressed', isPinned ? 'true' : 'false');
        hudRefs.pinBtn.dataset.active = isPinned ? 'true' : 'false';
      }
      syncGuestKeyRemote();
    }

    function seekBy(deltaSec) {
      const entry = getActiveTarget();
      if (entry?.video) {
        const v = entry.video;
        const cur = Number.isFinite(v.currentTime) ? v.currentTime : 0;
        const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : Infinity;
        const next = Math.max(0, Math.min(dur, cur + deltaSec));
        try { v.currentTime = next; } catch { /* ignore */ }
        syncHudView();
        return;
      }
      if (isWebModeActive() && isGuestReady(current)) {
        const d = Number(deltaSec) || 0;
        if (webMediaSnap?.hasVideo) {
          const dur = Number.isFinite(webMediaSnap.duration) && webMediaSnap.duration > 0 ? webMediaSnap.duration : Infinity;
          webMediaSnap = {
            ...webMediaSnap,
            currentTime: Math.max(0, Math.min(dur, (Number(webMediaSnap.currentTime) || 0) + d))
          };
          syncHudView();
        }
        void execWebMedia(`seekBy(${d})`).then(applyWebMediaSnapshot);
      }
    }

    function togglePlayPause() {
      const entry = getActiveTarget();
      if (entry?.video) {
        // Drive from the element's own state: a video paused through the OS/host
        // still reports paused=true while `isPaused()` may be false (or vice versa),
        // and trusting the derived flag there made Space look like a no-op.
        const currentlyPaused = Boolean(entry.video.paused);
        if (currentlyPaused) {
          manualPause = false;
          if (doc?.hasFocus?.() !== false) focused = true;
          state = { ...state, paused: false };
          updateScene(current);
          if (entry.video.paused) {
            try {
              const p = entry.video.play();
              if (p && typeof p.catch === 'function') p.catch(() => {});
            } catch { /* ignore */ }
          }
          emitControlChange({ paused: false });
        } else {
          manualPause = true;
          state = { ...state, paused: true };
          updateScene(current);
          emitControlChange({ paused: true });
        }
        syncHudView();
        return;
      }
      if (isWebModeActive() && isGuestReady(current)) {
        if (webMediaControlBusy) return;
        webMediaControlBusy = true;
        if (webMediaSnap?.hasVideo) {
          webMediaSnap = { ...webMediaSnap, paused: !webMediaSnap.paused };
          syncHudView();
        }
        void execWebMedia('togglePlay()')
          .then(applyWebMediaSnapshot)
          .finally(() => { webMediaControlBusy = false; });
      }
    }

    function toggleMute() {
      const entry = getActiveTarget();
      if (entry?.video) {
        disarmAutoplayUnlock();
        const wasAutoplayFallback = Boolean(current?.autoplayMutedFallback);
        if (current) current.autoplayMutedFallback = false;
        const nextMuted = wasAutoplayFallback ? false : !entry.video.muted;
        const currentVol = Number.isFinite(entry.video.volume) ? entry.video.volume : resolveVolume(state.volume);
        let nextVol = resolveVolume(state.volume);
        const patch = { muted: nextMuted };
        if (!nextMuted && (currentVol < 0.1 || nextVol < 0.1)) {
          nextVol = Math.max(0.1, currentVol >= 0.1 ? currentVol : 0.7);
          hudVolume = nextVol;
          patch.volume = nextVol;
        }
        state = { ...state, muted: nextMuted, volume: nextVol };
        applySceneAudio({ ensurePlay: !nextMuted });
        emitControlChange(patch);
        syncHudView();
        return;
      }
      if (isWebModeActive() && isGuestReady(current)) {
        const curMuted = Boolean(state.webMuted || webMediaSnap?.muted);
        const nextMuted = !curMuted;
        let nextVol = Number.isFinite(webMediaSnap?.volume) ? webMediaSnap.volume : resolveVolume(state.volume);
        if (!nextMuted && nextVol < 0.1) nextVol = 0.7;
        state = { ...state, webMuted: nextMuted };
        safeGuestMute(current, nextMuted);
        if (webMediaSnap?.hasVideo) {
          webMediaSnap = { ...webMediaSnap, muted: nextMuted, volume: nextVol };
        }
        void execWebMedia(`setVolume(${nextVol}, ${nextMuted})`).then(applyWebMediaSnapshot);
        emitControlChange({ webMuted: nextMuted });
        syncHudView();
      }
    }

    function setVolume(rawVal, { autoUnmute = true } = {}) {
      const vol = Math.round(clamp(rawVal, 0, 1, 0.7) * 100) / 100;
      if (isWebModeActive() && !getLiveVideos().length && isGuestReady(current)) {
        hudVolume = vol;
        const nextMuted = vol === 0 ? true : (autoUnmute ? false : Boolean(state.webMuted));
        state = { ...state, volume: vol, webMuted: nextMuted };
        safeGuestMute(current, nextMuted);
        if (webMediaSnap?.hasVideo) {
          webMediaSnap = { ...webMediaSnap, volume: vol, muted: nextMuted };
        }
        void execWebMedia(`setVolume(${vol}, ${nextMuted})`).then(applyWebMediaSnapshot);
        emitControlChange({ volume: vol, webMuted: nextMuted });
        syncHudView();
        return;
      }
      hudVolume = vol;
      disarmAutoplayUnlock();
      if (current) current.autoplayMutedFallback = false;
      const patch = { volume: vol };
      const wasMuted = state.muted !== false;
      if (autoUnmute && vol > 0 && wasMuted) {
        patch.muted = false;
      } else if (vol === 0 && !wasMuted) {
        patch.muted = true;
      }
      state = { ...state, ...patch };
      applySceneAudio({ ensurePlay: state.muted === false && vol > 0 });
      emitControlChange(patch);
      syncHudView();
    }

    function adjustVolume(delta) {
      const entry = getActiveTarget();
      const base = Number.isFinite(entry?.video?.volume)
        ? entry.video.volume
        : (Number.isFinite(webMediaSnap?.volume) ? webMediaSnap.volume : resolveVolume(state.volume));
      setVolume(base + delta, { autoUnmute: delta > 0 });
    }

    function setPlaybackRate(rawRate) {
      const nextRate = clamp(rawRate, 0.25, 2, 1);
      const entry = getActiveTarget();
      if (entry?.video) {
        state = { ...state, playbackRate: nextRate };
        updateScene(current);
        emitControlChange({ playbackRate: nextRate });
        syncHudView();
        return;
      }
      if (isWebModeActive() && isGuestReady(current)) {
        state = { ...state, playbackRate: nextRate };
        if (webMediaSnap?.hasVideo) {
          webMediaSnap = { ...webMediaSnap, playbackRate: nextRate };
          syncHudView();
        }
        void execWebMedia(`setRate(${nextRate})`).then(applyWebMediaSnapshot);
      }
    }

    function cyclePlaybackRate() {
      const entry = getActiveTarget();
      if (entry?.video) {
        const cur = clamp(entry.video.playbackRate || state.playbackRate, 0.25, 2, 1);
        const nextRate = PLAYBACK_RATES.find(r => r > cur + 0.01) ?? PLAYBACK_RATES[0];
        state = { ...state, playbackRate: nextRate };
        updateScene(current);
        emitControlChange({ playbackRate: nextRate });
        syncHudView();
        return;
      }
      if (isWebModeActive() && isGuestReady(current)) {
        const cur = clamp(webMediaSnap?.playbackRate || 1, 0.25, 2, 1);
        const nextRate = PLAYBACK_RATES.find(r => r > cur + 0.01) ?? PLAYBACK_RATES[0];
        if (webMediaSnap?.hasVideo) {
          webMediaSnap = { ...webMediaSnap, playbackRate: nextRate };
          syncHudView();
        }
        void execWebMedia(`setRate(${nextRate})`).then(applyWebMediaSnapshot);
      }
    }

    function togglePin() {
      isPinned = !isPinned;
      if (isPinned) {
        clearHideTimer();
        openHud();
      } else {
        syncHudView();
        if (hudOpen && !isHovering && !isScrubbing && !isChordHeld) scheduleHide(900);
      }
    }

    /** True when there is a video the HUD could scrub right now (local or web guest). */
    function hasControllableMedia() {
      if (disposed) return false;
      if (getLiveVideos().length) return true;
      // A web guest counts as controllable as soon as the page may hold a video:
      // the snapshot is polled, so requiring it here would make the very first
      // Space press after entering Peek do nothing at all.
      return Boolean(isWebModeActive() && isGuestReady(current));
    }

    /** Arm/disarm the guest page's own keyboard remote so Space/arrows work inside <webview>. */
    function syncGuestKeyRemote(scene = current) {
      if (!isGuestReady(scene)) return;
      const armed = Boolean(!disposed && (hudOpen || isPinned || isPeek));
      if (scene.keyRemoteArmed === armed) return;
      scene.keyRemoteArmed = armed;
      // The page-side remote controls the guest's own wasPlaying state, so install
      // it once on dom-ready and just flip `arm()` when the HUD/peek comes and goes.
      const code = `${WEB_MEDIA_BRIDGE_SOURCE};
        try {
          window.__agyAuroraWebMedia.installKeyRemote();
          window.__agyAuroraKeyRemote.arm(${armed});
        } catch (e) {}
        'ok'`;
      void safeGuestExec(scene, code);
    }

    /** True when `node` lives inside the floating cinema HUD. */
    function isHudOwnedTarget(node) {
      if (!node || !hudEl) return false;
      if (hudEl === node) return true;
      try {
        if (typeof hudEl.contains === 'function' && hudEl.contains(node)) return true;
      } catch { /* fall through to the parent walk */ }
      for (let el = node.parentNode; el; el = el.parentNode) {
        if (el === hudEl) return true;
      }
      return false;
    }

    /** Drop focus from a HUD control so later bare keys reach the page again. */
    function releaseHudFocus() {
      const active = doc?.activeElement;
      if (!active || !isHudOwnedTarget(active)) return;
      try { active.blur?.(); } catch { /* ignore */ }
    }

    const MEDIA_REMOTE_CODES = new Set(['Space', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);
    /**
     * While the cinema HUD is up (or pinned, or peeking) Space and the arrows are
     * transport controls, NOT text. Without this a focused chat box or editor would
     * swallow them, which is why the remote looked completely dead in that case.
     */
    function isMediaRemoteKey(event) {
      const code = event?.code || '';
      if (MEDIA_REMOTE_CODES.has(code)) return true;
      const key = event?.key || '';
      return key === ' ' || key === 'Spacebar' || key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown';
    }

    function onHudKeyDown(e) {
      if (!e || handledKeyDowns.has(e)) return;
      handledKeyDowns.add(e);
      if (disposed || isRecordingHotkey) return;

      const code = e.code || '';
      const key = e.key || '';

      if (code === 'Escape' || key === 'Escape') {
        if (webInteractive) {
          e.preventDefault?.();
          setWebInteractive(false);
          return;
        }
        if (hudOpen || isPinned || isPeek) {
          e.preventDefault?.();
          isChordHeld = false;
          hideHud({ unpin: true, clearPeek: true });
        }
        return;
      }

      const isCtrlAltChord = Boolean(e.ctrlKey && e.altKey && !e.metaKey);
      const editable = isEditableTarget(e.target);

      // While the floating cinema HUD is on screen, pinned, or peek mode is active,
      // Space / arrows act as a plain media remote — exactly like a video player —
      // without needing the Ctrl+Alt chord. Peek must keep working after the HUD
      // auto-hides, so the gate is "HUD open OR pinned OR peeking", never hudOpen alone.
      // The HUD's own seek/volume sliders are NOT text editors: after a drag they keep
      // focus, and without this bypass Chromium would eat every later arrow key, which
      // is exactly why the remote used to work only the first time.
      const bareRemote = !e.ctrlKey && !e.altKey && !e.metaKey
        && (hudOpen || isPinned || isPeek)
        && (!editable || isHudOwnedTarget(e.target) || isMediaRemoteKey(e));
      if (bareRemote) {        const bareCode = e.code || '';
        const bareKey = e.key || '';
        const fromHud = isHudOwnedTarget(e.target);
        if (bareCode === 'Space' || bareKey === ' ' || bareKey === 'Spacebar') {
          e.preventDefault?.();
          clearHideTimer();
          togglePlayPause();
          if (fromHud) releaseHudFocus();
          return;
        }
        if (bareCode === 'ArrowRight' || bareKey === 'ArrowRight') {
          e.preventDefault?.();
          clearHideTimer();
          seekBy(e.shiftKey ? 30 : 5);
          if (fromHud) releaseHudFocus();
          return;
        }
        if (bareCode === 'ArrowLeft' || bareKey === 'ArrowLeft') {
          e.preventDefault?.();
          clearHideTimer();
          seekBy(e.shiftKey ? -30 : -5);
          if (fromHud) releaseHudFocus();
          return;
        }
        if (bareCode === 'ArrowUp' || bareKey === 'ArrowUp') {
          e.preventDefault?.();
          clearHideTimer();
          adjustVolume(0.1);
          if (fromHud) releaseHudFocus();
          return;
        }
        if (bareCode === 'ArrowDown' || bareKey === 'ArrowDown') {
          e.preventDefault?.();
          clearHideTimer();
          adjustVolume(-0.1);
          if (fromHud) releaseHudFocus();
          return;
        }
      }

      // Inside an editor only Shift-only / bare keys type text; Ctrl or Alt combos are hotkeys.
      if (editable && !e.ctrlKey && !e.altKey) return;

      if (isCtrlAltChord && canShowHud()) {
        isChordHeld = true;
        clearHideTimer();
        mountHud();
        openHud();
      }

      const hotkeys = getEffectiveHotkeys();
      const combo = formatEventToHotkey(e);
      if (combo) {
        let matchedAction = '';
        for (const action of Object.keys(DEFAULT_HOTKEYS)) {
          if (hotkeys[action] && hotkeys[action] === combo) {
            matchedAction = action;
            break;
          }
        }
        if (matchedAction) {
          if (matchedAction === 'toggleStop') {
            e.preventDefault?.();
            emitHotkeyAction('toggleStop');
            return;
          }
          if (matchedAction === 'toggleMode') {
            e.preventDefault?.();
            emitHotkeyAction('toggleMode');
            return;
          }
          if (matchedAction === 'togglePanel') {
            e.preventDefault?.();
            if (hudOpen || isPeek) hideHud({ unpin: false, clearPeek: true });
            emitHotkeyAction('togglePanel');
            return;
          }
          if (!state.enabled) return;
          if (matchedAction === 'togglePause') {
            e.preventDefault?.();
            togglePlayPause();
            return;
          }
          if (matchedAction === 'toggleMute') {
            e.preventDefault?.();
            toggleMute();
            return;
          }
          if (matchedAction === 'toggleHud') {
            if (canShowHud()) {
              e.preventDefault?.();
              mountHud();
              togglePin();
            }
            return;
          }
          if (matchedAction === 'togglePeek') {
            e.preventDefault?.();
            setPeekMode(!isPeek);
            return;
          }
          if (matchedAction === 'toggleWebInteract') {
            if (isWebModeActive()) {
              e.preventDefault?.();
              setWebInteractive(!webInteractive);
            }
            return;
          }
          if (matchedAction === 'seekForward') {
            if (getLiveVideos().length || (isWebModeActive() && isGuestReady(current))) {
              e.preventDefault?.();
              seekBy(e.shiftKey ? 30 : 10);
            }
            return;
          }
          if (matchedAction === 'seekBackward') {
            if (getLiveVideos().length || (isWebModeActive() && isGuestReady(current))) {
              e.preventDefault?.();
              seekBy(e.shiftKey ? -30 : -10);
            }
            return;
          }
          if (matchedAction === 'nextWallpaper' || matchedAction === 'prevWallpaper') {
            e.preventDefault?.();
            emitHotkeyAction(matchedAction);
            return;
          }
        }
      }

      if (isCtrlAltChord && state.enabled && (getLiveVideos().length || (isWebModeActive() && isGuestReady(current)))) {
        const lowerKey = typeof key === 'string' ? key.toLowerCase() : '';
        if ((code === 'Space' || key === ' ' || key === 'Spacebar') && hotkeys.togglePause === DEFAULT_HOTKEYS.togglePause) {
          e.preventDefault?.();
          togglePlayPause();
        } else if ((code === 'ArrowRight' || key === 'ArrowRight') && e.shiftKey && hotkeys.seekForward === DEFAULT_HOTKEYS.seekForward) {
          e.preventDefault?.();
          seekBy(30);
        } else if ((code === 'ArrowLeft' || key === 'ArrowLeft') && e.shiftKey && hotkeys.seekBackward === DEFAULT_HOTKEYS.seekBackward) {
          e.preventDefault?.();
          seekBy(-30);
        } else if ((code === 'KeyM' || lowerKey === 'm') && hotkeys.toggleMute === DEFAULT_HOTKEYS.toggleMute) {
          e.preventDefault?.();
          toggleMute();
        } else if (code === 'ArrowUp' || key === 'ArrowUp') {
          e.preventDefault?.();
          adjustVolume(0.1);
        } else if (code === 'ArrowDown' || key === 'ArrowDown') {
          e.preventDefault?.();
          adjustVolume(-0.1);
        }
      }
    }

    function onHudKeyUp(e) {
      if (!e || e === lastKeyUpEvent) return;
      lastKeyUpEvent = e;
      Promise.resolve().then(() => { if (lastKeyUpEvent === e) lastKeyUpEvent = null; });
      if (!isChordHeld) return;
      const releasedModifier = e.key === 'Control' || e.key === 'Alt' || !e.ctrlKey || !e.altKey;
      if (releasedModifier) {
        isChordHeld = false;
        if (hudOpen && !isPinned && !isHovering && !isScrubbing) {
          scheduleHide(1800);
        }
      }
    }

    function attachGlobalKeyListeners() {
      if (globalKeyListenersAttached) return;
      globalKeyListenersAttached = true;
      win?.addEventListener?.('keydown', onHudKeyDown, true);
      doc?.addEventListener?.('keydown', onHudKeyDown, true);
      win?.addEventListener?.('keyup', onHudKeyUp, true);
      doc?.addEventListener?.('keyup', onHudKeyUp, true);
    }

    function detachGlobalKeyListeners() {
      if (!globalKeyListenersAttached) return;
      globalKeyListenersAttached = false;
      win?.removeEventListener?.('keydown', onHudKeyDown, true);
      doc?.removeEventListener?.('keydown', onHudKeyDown, true);
      win?.removeEventListener?.('keyup', onHudKeyUp, true);
      doc?.removeEventListener?.('keyup', onHudKeyUp, true);
    }

    function onHudGlobalPointerUp(e) {
      if (e && e === lastPointerUpEvent) return;
      lastPointerUpEvent = e || null;
      if (e) Promise.resolve().then(() => { if (lastPointerUpEvent === e) lastPointerUpEvent = null; });
      if (!isScrubbing && !isSeekDragging) return;
      const wasSeek = isSeekDragging;
      isScrubbing = false;
      isSeekDragging = false;
      if (wasSeek && hudEl) syncHudView();
      if (hudOpen && !isPinned && !isHovering && !isChordHeld) {
        scheduleHide(900);
      }
    }

    function onHudWindowBlur() {
      isChordHeld = false;
      isScrubbing = false;
      isSeekDragging = false;
      if (hudOpen && !isPinned && !isHovering) scheduleHide(1800);
    }

    function attachHudListeners() {
      if (hudListenersAttached) return;
      hudListenersAttached = true;
      win?.addEventListener?.('pointerup', onHudGlobalPointerUp);
      win?.addEventListener?.('pointercancel', onHudGlobalPointerUp);
      win?.addEventListener?.('mouseup', onHudGlobalPointerUp);
      doc?.addEventListener?.('pointerup', onHudGlobalPointerUp);
      doc?.addEventListener?.('mouseup', onHudGlobalPointerUp);
    }

    function detachHudListeners() {
      if (!hudListenersAttached) return;
      hudListenersAttached = false;
      win?.removeEventListener?.('pointerup', onHudGlobalPointerUp);
      win?.removeEventListener?.('pointercancel', onHudGlobalPointerUp);
      win?.removeEventListener?.('mouseup', onHudGlobalPointerUp);
      doc?.removeEventListener?.('pointerup', onHudGlobalPointerUp);
      doc?.removeEventListener?.('mouseup', onHudGlobalPointerUp);
    }

    const HUD_POS_KEY = 'agy-aurora-hud-pos';
    let endHudDrag = null;

    /** Place the HUD at a dragged spot, clamped inside the window; null restores the default dock. */
    function placeHud(pos) {
      if (!hudEl) return null;
      if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) {
        delete hudEl.dataset.dragged;
        hudEl.removeAttribute('data-dragged');
        return null;
      }
      const maxX = Math.max(0, (win?.innerWidth || 0) - (hudEl.offsetWidth || 0));
      const maxY = Math.max(0, (win?.innerHeight || 0) - (hudEl.offsetHeight || 0));
      const x = Math.round(Math.min(Math.max(0, pos.x), maxX));
      const y = Math.round(Math.min(Math.max(0, pos.y), maxY));
      hudEl.style.setProperty('--agy-wp-hud-x', `${x}px`);
      hudEl.style.setProperty('--agy-wp-hud-y', `${y}px`);
      hudEl.dataset.dragged = 'true';
      hudEl.setAttribute('data-dragged', 'true');
      return { x, y };
    }

    function readSavedHudPos() {
      try {
        const saved = JSON.parse(win?.localStorage?.getItem(HUD_POS_KEY) || 'null');
        return saved && Number.isFinite(saved.x) && Number.isFinite(saved.y) ? saved : null;
      } catch {
        return null;
      }
    }

    /** Drag the HUD by its header; the spot is remembered for next time. */
    function startHudDrag(e) {
      if (!hudEl || (e.button !== undefined && e.button !== 0) || e.target?.closest?.('button, input')) return;
      const rect = hudEl.getBoundingClientRect();
      const dx = e.clientX - rect.left;
      const dy = e.clientY - rect.top;
      let pos = null;
      isScrubbing = true;
      clearHideTimer();
      hudEl.setAttribute('data-dragging', 'true');
      const move = ev => { pos = placeHud({ x: ev.clientX - dx, y: ev.clientY - dy }) || pos; };
      const up = () => {
        endHudDrag?.();
        if (pos) {
          try { win?.localStorage?.setItem(HUD_POS_KEY, JSON.stringify(pos)); } catch { /* storage unavailable */ }
        }
        if (hudOpen && !isPinned && !isHovering && !isChordHeld) scheduleHide(900);
      };
      endHudDrag = () => {
        win?.removeEventListener?.('pointermove', move, true);
        win?.removeEventListener?.('pointerup', up, true);
        hudEl?.removeAttribute('data-dragging');
        isScrubbing = false;
        endHudDrag = null;
      };
      win?.addEventListener?.('pointermove', move, true);
      win?.addEventListener?.('pointerup', up, true);
      e.preventDefault?.();
    }

    function makeHudButton(label, action, extraClass = '') {
      const btn = make('button', extraClass ? `agy-wp-hud-btn ${extraClass}` : 'agy-wp-hud-btn');
      btn.type = 'button';
      btn.setAttribute('type', 'button');
      btn.dataset.action = action;
      btn.setAttribute('data-action', action);
      btn.textContent = label;
      return btn;
    }

    function mountHud() {
      if (hudEl || !doc?.body || !doc?.head) return;
      hudStyleEl = make('style');
      hudStyleEl.id = 'agy-wallpaper-cinema-hud-style';
      hudStyleEl.textContent = CINEMA_HUD_CSS;
      doc.head.appendChild(hudStyleEl);

      hudEl = make('div');
      hudEl.id = 'agy-wallpaper-cinema-hud';
      hudEl.dataset.open = 'false';
      hudEl.setAttribute('data-open', 'false');
      hudEl.setAttribute('role', 'region');
      hudEl.setAttribute('aria-label', tr('视频壁纸控制条', 'Video wallpaper controls'));
      hudEl.setAttribute('aria-hidden', 'true');

      // Row 1: Minimal draggable header (title + 4 crisp vector icon buttons)
      const header = make('div', 'agy-wp-hud-header');
      const headLeft = make('div', 'agy-wp-hud-head-left');
      const dot = make('span', 'agy-wp-hud-dot');
      const title = make('span', 'agy-wp-hud-title');
      const targets = make('div', 'agy-wp-hud-targets');
      targets.dataset.empty = 'true';
      targets.setAttribute('data-empty', 'true');
      headLeft.appendChild(dot);
      headLeft.appendChild(title);
      headLeft.appendChild(targets);

      const makeIconHudButton = (iconSvg, action, tooltip, extraClass = '') => {
        const b = makeHudButton('', action, extraClass);
        b.innerHTML = iconSvg;
        if (tooltip) {
          b.setAttribute('title', tooltip);
          b.setAttribute('aria-label', tooltip);
        }
        return b;
      };

      const makeWebHudButton = (iconSvg, labelText, action, tooltip) => {
        const b = makeHudButton('', action);
        const iconSpan = make('span');
        iconSpan.innerHTML = iconSvg;
        const lblSpan = make('span', 'agy-wp-hud-web-lbl');
        lblSpan.textContent = labelText;
        b.appendChild(iconSpan);
        b.appendChild(lblSpan);
        if (tooltip) {
          b.setAttribute('title', tooltip);
          b.setAttribute('aria-label', tooltip);
        }
        return { btn: b, lbl: lblSpan };
      };

      const headRight = make('div', 'agy-wp-hud-head-right');
      const panelBtn = makeIconHudButton(HUD_ICONS.panel, 'open-panel', tr('打开极光面板 (Alt+A)', 'Open Aurora panel (Alt+A)'));
      const peekBtn = makeIconHudButton(HUD_ICONS.peek, 'peek', tr('透视观影 (Alt+V)', 'Peek (Alt+V)'));
      peekBtn.setAttribute('aria-pressed', 'false');
      const pinBtn = makeIconHudButton(HUD_ICONS.pin, 'pin', tr('固定悬浮播放器 (Ctrl+Alt+P)', 'Pin player (Ctrl+Alt+P)'));
      pinBtn.setAttribute('aria-pressed', 'false');
      const closeBtn = makeIconHudButton(HUD_ICONS.close, 'close', tr('隐藏控制条', 'Hide controls'));
      headRight.appendChild(panelBtn);
      headRight.appendChild(peekBtn);
      headRight.appendChild(pinBtn);
      headRight.appendChild(closeBtn);
      header.appendChild(headLeft);
      header.appendChild(headRight);

      // Row 2: Media scrubber with flanking current / duration timecodes
      const progressRow = make('div', 'agy-wp-hud-progress agy-wp-hud-video-only');
      const timeCur = make('span', 'agy-wp-hud-time agy-wp-hud-time-cur');
      timeCur.textContent = '00:00';
      const seekWrap = make('div', 'wp-hud-range-wrap wp-hud-range-wrap-seek');
      const seekRail = make('div', 'wp-hud-rail');
      const seekFill = make('div', 'wp-hud-rail-fill');
      seekRail.appendChild(seekFill);
      const seek = make('input', 'agy-wp-hud-seek');
      seek.type = 'range';
      seek.min = '0';
      seek.max = '1000';
      seek.step = '1';
      seek.value = '0';
      seek.setAttribute('type', 'range');
      seek.setAttribute('min', '0');
      seek.setAttribute('max', '1000');
      seek.setAttribute('step', '1');
      seek.setAttribute('aria-label', tr('播放进度', 'Playback position'));
      seekWrap.appendChild(seekRail);
      seekWrap.appendChild(seek);
      const timeDur = make('span', 'agy-wp-hud-time agy-wp-hud-time-dur');
      timeDur.textContent = '--:--';
      progressRow.appendChild(timeCur);
      progressRow.appendChild(seekWrap);
      progressRow.appendChild(timeDur);

      // Row 3: Balanced 3-column media player controls (Left: speed + compact web icons | Center: hero play | Right: volume)
      const controls = make('div', 'agy-wp-hud-controls');

      const leftGroup = make('div', 'agy-wp-hud-left');
      const rateBtn = makeHudButton('1.0x', 'cycle-rate', 'agy-wp-hud-btn-rate agy-wp-hud-video-only');
      rateBtn.setAttribute('title', tr('切换播放倍速', 'Change playback speed'));
      const webTools = make('div', 'agy-wp-hud-web-tools');
      const leftSep = make('span', 'agy-wp-hud-sep agy-wp-hud-video-only');
      const webInteractObj = makeWebHudButton(HUD_ICONS.fullscreen, tr('全屏操控', 'Interact'), 'web-interact', tr('原地全屏操控网页 (Alt+W)', 'Interact with web page (Alt+W)'));
      const webInteractBtn = webInteractObj.btn;
      webInteractBtn.setAttribute('aria-pressed', 'false');
      const webFocusObj = makeWebHudButton(HUD_ICONS.focus, tr('只看视频', 'Video only'), 'web-video-focus', tr('只看视频', 'Video only'));
      const webFocusBtn = webFocusObj.btn;
      const webFocusLbl = webFocusObj.lbl;
      webFocusBtn.setAttribute('aria-pressed', webVideoFocus ? 'true' : 'false');
      webFocusBtn.hidden = !canWebVideoFocus();
      const webReloadBtn = makeWebHudButton(HUD_ICONS.reload, tr('刷新', 'Reload'), 'web-reload', tr('刷新当前网页', 'Reload page')).btn;
      const webSwitchBtn = makeWebHudButton(HUD_ICONS.wallpaper, tr('切回壁纸', 'Wallpaper'), 'toggle-mode', tr('切回本地壁纸 (Alt+B)', 'Back to local wallpaper (Alt+B)')).btn;
      webTools.appendChild(leftSep);
      webTools.appendChild(webInteractBtn);
      webTools.appendChild(webFocusBtn);
      webTools.appendChild(webReloadBtn);
      webTools.appendChild(webSwitchBtn);
      leftGroup.appendChild(rateBtn);
      leftGroup.appendChild(webTools);

      const centerGroup = make('div', 'agy-wp-hud-center agy-wp-hud-video-only');
      const prevWallBtn = makeIconHudButton(HUD_ICONS.prev, 'prev-wallpaper', tr('上一张 (Alt+3)', 'Previous (Alt+3)'));
      prevWallBtn.dataset.wallpaperOnly = 'true';
      prevWallBtn.setAttribute('data-wallpaper-only', 'true');
      const nextWallBtn = makeIconHudButton(HUD_ICONS.next, 'next-wallpaper', tr('下一张 (Alt+2)', 'Next (Alt+2)'));
      nextWallBtn.dataset.wallpaperOnly = 'true';
      nextWallBtn.setAttribute('data-wallpaper-only', 'true');
      const seekBack30Btn = makeHudButton('-30', 'seek-back-30', 'agy-wp-hud-btn-step');
      seekBack30Btn.setAttribute('title', tr('快退 30 秒 (Shift+Ctrl+Alt+←)', 'Back 30 s (Shift+Ctrl+Alt+←)'));
      const seekBack10Btn = makeIconHudButton(HUD_ICONS.rew10, 'seek-back-10', tr('快退 10 秒 (Ctrl+Alt+←)', 'Back 10 s (Ctrl+Alt+←)'));
      const playBtn = makeIconHudButton(HUD_ICONS.pause, 'toggle-play', tr('暂停 (Alt+0)', 'Pause (Alt+0)'), 'agy-wp-hud-btn-hero');
      const seekFwd10Btn = makeIconHudButton(HUD_ICONS.fwd10, 'seek-fwd-10', tr('快进 10 秒 (Ctrl+Alt+→)', 'Forward 10 s (Ctrl+Alt+→)'));
      const seekFwd30Btn = makeHudButton('+30', 'seek-fwd-30', 'agy-wp-hud-btn-step');
      seekFwd30Btn.setAttribute('title', tr('快进 30 秒 (Shift+Ctrl+Alt+→)', 'Forward 30 s (Shift+Ctrl+Alt+→)'));
      centerGroup.appendChild(prevWallBtn);
      centerGroup.appendChild(seekBack30Btn);
      centerGroup.appendChild(seekBack10Btn);
      centerGroup.appendChild(playBtn);
      centerGroup.appendChild(seekFwd10Btn);
      centerGroup.appendChild(seekFwd30Btn);
      centerGroup.appendChild(nextWallBtn);

      const rightGroup = make('div', 'agy-wp-hud-right agy-wp-hud-video-only');
      const muteBtn = makeIconHudButton(HUD_ICONS.volOff, 'toggle-mute', tr('取消静音 (Alt+1)', 'Unmute (Alt+1)'));
      muteBtn.setAttribute('aria-pressed', 'true');
      const volWrap = make('div', 'wp-hud-range-wrap wp-hud-range-wrap-vol');
      const volRail = make('div', 'wp-hud-rail');
      const volFill = make('div', 'wp-hud-rail-fill');
      const initVolPct = state.muted !== false ? 0 : Math.round(resolveVolume(state.volume) * 100);
      volFill.style.width = `${initVolPct}%`;
      volRail.appendChild(volFill);
      const volSlider = make('input', 'agy-wp-hud-volume');
      volSlider.type = 'range';
      volSlider.min = '0';
      volSlider.max = '100';
      volSlider.step = '1';
      volSlider.value = String(initVolPct);
      volSlider.setAttribute('type', 'range');
      volSlider.setAttribute('min', '0');
      volSlider.setAttribute('max', '100');
      volSlider.setAttribute('step', '1');
      volSlider.setAttribute('aria-label', tr('音量', 'Volume'));
      volWrap.appendChild(volRail);
      volWrap.appendChild(volSlider);
      const volVal = make('span', 'agy-wp-hud-vol-val');
      volVal.textContent = `${initVolPct}%`;
      rightGroup.appendChild(muteBtn);
      rightGroup.appendChild(volWrap);
      rightGroup.appendChild(volVal);

      controls.appendChild(leftGroup);
      controls.appendChild(centerGroup);
      controls.appendChild(rightGroup);

      hudEl.appendChild(header);
      hudEl.appendChild(progressRow);
      hudEl.appendChild(controls);

      // Hover & click isolation
      const onEnter = () => {
        isHovering = true;
        clearHideTimer();
      };
      const onLeave = () => {
        isHovering = false;
        if (hudOpen && !isPinned && !isScrubbing && !isChordHeld) {
          scheduleHide(900);
        }
      };
      hudEl.addEventListener('pointerenter', onEnter);
      hudEl.addEventListener('mouseenter', onEnter);
      hudEl.addEventListener('pointerleave', onLeave);
      hudEl.addEventListener('mouseleave', onLeave);
      hudEl.addEventListener('click', e => e?.stopPropagation?.());

      // Button actions
      panelBtn.addEventListener('click', e => {
        e?.stopPropagation?.();
        hideHud({ unpin: false, clearPeek: true });
        emitHotkeyAction('openPanel');
      });
      peekBtn.addEventListener('click', e => {
        e?.stopPropagation?.();
        setPeekMode(!isPeek);
      });
      pinBtn.addEventListener('click', e => {
        e?.stopPropagation?.();
        togglePin();
      });
      closeBtn.addEventListener('click', e => {
        e?.stopPropagation?.();
        hideHud({ unpin: true, clearPeek: false });
      });
      header.addEventListener('pointerdown', startHudDrag);
      prevWallBtn.addEventListener('click', e => {
        e?.stopPropagation?.();
        emitHotkeyAction('prevWallpaper');
      });
      nextWallBtn.addEventListener('click', e => {
        e?.stopPropagation?.();
        emitHotkeyAction('nextWallpaper');
      });
      seekBack30Btn.addEventListener('click', e => {
        e?.stopPropagation?.();
        seekBy(-30);
      });
      seekBack10Btn.addEventListener('click', e => {
        e?.stopPropagation?.();
        seekBy(-10);
      });
      playBtn.addEventListener('click', e => {
        e?.stopPropagation?.();
        togglePlayPause();
      });
      seekFwd10Btn.addEventListener('click', e => {
        e?.stopPropagation?.();
        seekBy(10);
      });
      seekFwd30Btn.addEventListener('click', e => {
        e?.stopPropagation?.();
        seekBy(30);
      });
      muteBtn.addEventListener('click', e => {
        e?.stopPropagation?.();
        toggleMute();
      });
      rateBtn.addEventListener('click', e => {
        e?.stopPropagation?.();
        cyclePlaybackRate();
      });
      webInteractBtn.addEventListener('click', e => {
        e?.stopPropagation?.();
        setWebInteractive(!webInteractive);
      });
      webFocusBtn.addEventListener('click', e => {
        e?.stopPropagation?.();
        const next = !webVideoFocus;
        void setWebVideoFocus(next, { autoPlay: next }).then(applied => {
          if (next && applied === false) webVideoFocus = false;
          if (hudEl && hudOpen) syncHudView();
        });
      });
      webReloadBtn.addEventListener('click', e => {
        e?.stopPropagation?.();
        reloadWeb();
      });
      webSwitchBtn.addEventListener('click', e => {
        e?.stopPropagation?.();
        emitHotkeyAction('toggleMode');
      });

      // Seek slider scrubbing (never fights timeupdate while dragging)
      const startSeekDrag = () => {
        isScrubbing = true;
        isSeekDragging = true;
        clearHideTimer();
      };
      const applySeekFromInput = (immediate = false) => {
        const entry = getActiveTarget();
        const v = entry?.video;
        const ratio = clamp(Number(seek.value) / 1000, 0, 1, 0);
        const pctStr = `${(ratio * 100).toFixed(2)}%`;
        seek.style.setProperty('--agy-wp-hud-pct', pctStr);
        seekFill.style.width = pctStr;
        if (v) {
          const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
          if (dur > 0) {
            const nextTime = ratio * dur;
            const forceHours = dur >= 3600;
            timeCur.textContent = formatTimecode(nextTime, forceHours);
            timeDur.textContent = formatTimecode(dur, forceHours);
            try { v.currentTime = nextTime; } catch { /* ignore */ }
          }
          return;
        }
        if (isWebModeActive() && isGuestReady(current) && webMediaSnap?.hasVideo && webMediaSnap.duration > 0) {
          const dur = webMediaSnap.duration;
          const nextTime = ratio * dur;
          const forceHours = dur >= 3600;
          timeCur.textContent = formatTimecode(nextTime, forceHours);
          timeDur.textContent = formatTimecode(dur, forceHours);
          webMediaSnap = { ...webMediaSnap, currentTime: nextTime };
          scheduleWebSeek(nextTime, immediate);
        }
      };
      seek.addEventListener('pointerdown', startSeekDrag);
      seek.addEventListener('mousedown', startSeekDrag);
      seek.addEventListener('input', () => applySeekFromInput(false));
      seek.addEventListener('change', () => applySeekFromInput(true));

      // Volume slider scrubbing
      const startVolDrag = () => {
        isScrubbing = true;
        clearHideTimer();
      };
      const applyVolFromInput = () => {
        const nextVol = clamp(Number(volSlider.value) / 100, 0, 1, 0.7);
        setVolume(nextVol, { autoUnmute: nextVol > 0 });
      };
      volSlider.addEventListener('pointerdown', startVolDrag);
      volSlider.addEventListener('mousedown', startVolDrag);
      volSlider.addEventListener('input', applyVolFromInput);
      volSlider.addEventListener('change', applyVolFromInput);

      hudRefs = {
        title,
        targets,
        timeCur,
        timeDur,
        peekBtn,
        pinBtn,
        closeBtn,
        seek,
        seekFill,
        playBtn,
        muteBtn,
        volume: volSlider,
        volFill,
        volVal,
        rateBtn,
        webInteractBtn,
        webFocusBtn,
        webFocusLbl
      };

      doc.body.appendChild(hudEl);
      placeHud(readSavedHudPos());
      attachHudListeners();
    }

    function unmountHud() {
      endHudDrag?.();
      clearHideTimer();
      stopSyncLoop();
      detachHudVideo();
      detachHudListeners();
      setPeekMode(false);
      hudOpen = false;
      isPinned = false;
      isHovering = false;
      isScrubbing = false;
      isSeekDragging = false;
      isChordHeld = false;
      targetsSig = '';
      activeTargetKey = '';
      hudEl?.remove();
      hudStyleEl?.remove();
      hudEl = null;
      hudStyleEl = null;
      hudRefs = null;
    }

    function syncHudLifecycle() {
      if (!canShowHud()) {
        unmountHud();
        return;
      }
      mountHud();
      const target = getActiveTarget();
      if (target) attachHudVideo(target.video);
      syncHudView();
    }

    function mount() {
      if (root) return;
      style = make('style');
      style.id = 'agy-wallpaper-engine-style';
      style.textContent = ENGINE_CSS;
      doc.head.appendChild(style);
      root = make('div');
      root.id = 'agy-wallpaper-engine-root';
      root.setAttribute('aria-hidden', 'true');
      doc.body.prepend(root);
      doc.documentElement.dataset.agyWallpaperEngine = 'active';
    }

    function tune() {
      if (!root) return;
      if (state.glassShell) doc.documentElement.dataset.agyWallpaperGlass = 'on';
      else delete doc.documentElement.dataset.agyWallpaperGlass;
      const blurVal = clamp(state.blurPx, 0, 24, 0);
      root.style.setProperty('--agy-wp-dim', String(clamp(state.dimOpacity, 0, 0.85, 0.35)));
      root.style.setProperty('--agy-wp-blur', `${blurVal}px`);
      root.style.setProperty('--agy-wp-filter', blurVal > 0 ? `blur(${blurVal}px)` : 'none');
      root.style.setProperty('--agy-wp-position', ['top', 'bottom'].includes(state.fitPosition) ? state.fitPosition : 'center');
    }

    function destroy(scene) {
      if (!scene || scene.dead) return;
      scene.dead = true;
      scene.ctl.abort();
      clearTimeout(scene.timer);
      for (const stop of scene.stops) stop();
      for (const el of scene.sources) clearSource(el);
      for (const url of scene.owned) urlApi?.revokeObjectURL?.(url);
      scene.node.remove();
    }

    function deactivate() {
      disarmAutoplayUnlock();
      clearWebSeekTimer();
      clearWebRecoverTimer();
      webMediaSnap = null;
      webMediaPollInFlight = false;
      webMediaControlBusy = false;
      webDockRect = null;
      syncWebDock();
      setWebInteractive(false);
      unmountHud();
      destroy(pending);
      destroy(current);
      pending = null;
      current = null;
      syncWebGuestRootAttr();
      root?.remove();
      style?.remove();
      root = null;
      style = null;
      if (doc?.documentElement?.dataset) {
        delete doc.documentElement.dataset.agyWallpaperEngine;
        delete doc.documentElement.dataset.agyWallpaperGlass;
        delete doc.documentElement.dataset.agyWpWebInteractive;
        delete doc.documentElement.dataset.agyWpWebGuest;
      }
      doc?.documentElement?.removeAttribute?.('data-agy-wp-web-interactive');
      doc?.documentElement?.removeAttribute?.('data-agy-wp-web-guest');
    }

    function newScene(key, layout, economyMode = false) {
      const ctl = new AbortController();
      const cls = isMultiPanelLayout(layout)
        ? 'wp-scene wp-triptych'
        : layout === 'filmstrip'
          ? 'wp-scene wp-filmstrip'
          : 'wp-scene';
      const scene = {
        key,
        layout,
        economyMode,
        canvasBudget: null,
        ctl,
        node: make('div', cls),
        sources: [],
        owned: [],
        stops: [],
        updates: [],
        videos: [],
        videoEntries: [],
        gifs: [],
        urls: new Map(),
        dead: false,
        posterFallback: false,
        autoplayMutedFallback: false
      };
      scene.timer = setTimeout(() => ctl.abort(new Error('Wallpaper preview timed out')), 15000);
      return scene;
    }

    // Returned Blobs belong to this scene and are revoked on teardown. Returned string URLs are borrowed.
    async function urlFor(scene, item, isPoster) {
      const key = `${isPoster ? 'poster' : 'media'}:${item.id}`;
      if (!scene.urls.has(key)) {
        scene.urls.set(
          key,
          Promise.resolve()
            .then(() => (isPoster ? resolvePosterUrl : resolveMediaUrl)(item, scene.ctl.signal))
            .then(value => {
              if (scene.ctl.signal.aborted) throw makeAbortError();
              if (typeof Blob !== 'undefined' && value instanceof Blob) {
                const objUrl = urlApi.createObjectURL(value);
                scene.owned.push(objUrl);
                return objUrl;
              }
              return typeof value === 'string' ? value : '';
            })
        );
      }
      return abortable(scene.urls.get(key), scene.ctl.signal);
    }

    async function load(scene, video, url) {
      if (!url || scene.ctl.signal.aborted) throw new Error('No readable wallpaper source');
      const el = make(video ? 'video' : 'img');
      scene.sources.push(el);
      if (video) {
        if (isLocalHttpUrl(url)) el.crossOrigin = 'anonymous';
        el.muted = state.muted !== false;
        el.volume = resolveVolume(state.volume);
        el.loop = true;
        el.playsInline = true;
        el.preload = 'auto';
      } else {
        el.alt = '';
      }
      await waitForMedia(el, url, scene.ctl.signal);
      return el;
    }

    async function resolvePoster(scene, item, source) {
      const gifNeedsCanvasFreeze = item?.mediaType === 'gif' && item.hasPoster === false;
      if (gifNeedsCanvasFreeze && source) {
        const frozen = snapshot(doc, source);
        if (frozen) return frozen;
      }
      let url = '';
      try {
        url = await urlFor(scene, item, true);
      } catch {
        // Fall back to first-frame snapshot when available.
      }
      if (url) {
        try {
          const loaded = await load(scene, false, url);
          if (gifNeedsCanvasFreeze || (item?.mediaType === 'gif' && /\.gif(?:$|[?#])/i.test(url))) {
            const frozen = snapshot(doc, loaded);
            if (frozen) return frozen;
          }
          return url;
        } catch {
          // Poster URL could not be decoded.
        }
      }
      return source ? snapshot(doc, source) : '';
    }

    function addImage(container, url, className) {
      const el = make('img', className);
      el.alt = '';
      el.src = url;
      container.appendChild(el);
      return el;
    }

    function runtimeError(scene, error) {
      if (!scene.dead && current === scene) {
        emit('error', { message: String(error?.message || error), fallbackPoster: true, layout: scene.layout });
      }
    }

    function updateScene(scene, first = false) {
      if (!scene || scene.dead) return;
      const stop = isPaused();
      const entries = scene.videoEntries?.length
        ? scene.videoEntries
        : scene.videos.map(v => ({ video: v }));
      for (const entry of entries) {
        const video = entry.video;
        const wasMuted = Boolean(video.muted);
        applyVideoSettings(video, entry.key ? entry : null, scene);
        if (stop) {
          video.pause();
        } else if (!first && (video.paused || (wasMuted && !video.muted))) {
          void playVideoWithFallback(scene, video, { reportError: true });
        }
      }
      scene.gifs.forEach(gif => gif(stop));
      scene.updates.forEach(fn => fn(stop));
      if (scene === current && hudEl) syncHudView();
    }

    function attachCanvasCompositor(scene, panel, video, tile, panelCount = 3) {
      // Keep the single decoder mounted cleanly so Chromium/Electron never stalls off-DOM video decoding.
      video.className = 'wp-decoder';
      scene.node.appendChild(video);

      const canvas = make('canvas');
      panel.appendChild(canvas);
      const ctx = canvas.getContext('2d', { alpha: false }) || canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas rendering is unavailable');

      let handle = null;
      let lastFrameTs = -Infinity;
      let stopped = true;
      let activeBudget = resolveCanvasBudget(state, ...mediaSizes(video));
      scene.canvasBudget = activeBudget;
      const useVfc = typeof video.requestVideoFrameCallback === 'function';
      const cancel = () => {
        if (handle !== null) {
          if (useVfc) video.cancelVideoFrameCallback(handle);
          else win.cancelAnimationFrame(handle);
          handle = null;
        }
      };

      function paint() {
        const [sw, sh] = mediaSizes(video);
        if (!sw || !sh) return false;
        if (typeof video.readyState === 'number' && video.readyState < 2) return false;
        activeBudget = resolveCanvasBudget(state, sw, sh);
        scene.canvasBudget = activeBudget;
        const vw = width();
        const vh = height();
        const scale = Math.min(
          win?.devicePixelRatio || 1,
          activeBudget.maxDpr,
          activeBudget.maxWidth / vw,
          activeBudget.maxHeight / vh,
          Math.sqrt(activeBudget.maxPixels / (vw * vh))
        );
        const w = Math.max(1, Math.round(vw * scale));
        const h = Math.max(1, Math.round(vh * scale));
        if (canvas.width !== w) canvas.width = w;
        if (canvas.height !== h) canvas.height = h;
        if (tile) {
          const tw = Math.max(1, Math.round(Math.max(w / 64, (h * sw) / sh)));
          const center = Math.floor((w - tw) / 2);
          for (let x = center - Math.ceil(center / tw) * tw; x < w; x += tw) {
            const dx = Math.max(0, x);
            const right = Math.min(w, x + tw);
            const dw = right - dx;
            if (dw <= 0) continue;
            const sx = ((dx - x) / tw) * sw;
            const sWidth = (dw / tw) * sw;
            ctx.drawImage(video, sx, 0, sWidth, sh, dx, 0, dw, h);
          }
        } else {
          const count = panelCount === 2 ? 2 : 3;
          for (let i = 0; i < count; i++) {
            const dx = Math.floor((w * i) / count);
            const nextX = i === count - 1 ? w : Math.floor((w * (i + 1)) / count);
            const dw = nextX - dx;
            if (dw <= 0) continue;
            const coverScale = Math.max(dw / sw, h / sh);
            const srcW = dw / coverScale;
            const srcH = h / coverScale;
            const srcX = (sw - srcW) / 2;
            const srcY = state.fitPosition === 'top' ? 0 : state.fitPosition === 'bottom' ? sh - srcH : (sh - srcH) / 2;
            ctx.drawImage(video, srcX, srcY, srcW, srcH, dx, 0, dw, h);
          }
        }
        return true;
      }

      const schedule = () => {
        handle = useVfc ? video.requestVideoFrameCallback(tick) : win.requestAnimationFrame(tick);
      };

      function tick(time) {
        handle = null;
        if (stopped || scene.dead) return;
        if (useVfc && activeBudget.fps >= 60) {
          if (paint()) lastFrameTs = time;
        } else {
          const minInterval = (1000 / activeBudget.fps) - 4;
          if (time - lastFrameTs >= minInterval) {
            if (paint()) lastFrameTs = time;
          }
        }
        schedule();
      }

      const onMediaFrame = () => {
        if (scene.dead) return;
        paint();
      };
      const frameEvents = ['loadeddata', 'canplay', 'playing', 'seeked'];
      frameEvents.forEach(ev => video.addEventListener(ev, onMediaFrame));

      paint();
      scene.stops.push(() => {
        cancel();
        frameEvents.forEach(ev => video.removeEventListener(ev, onMediaFrame));
      });
      scene.updates.push(stop => {
        stopped = stop;
        if (stop) cancel();
        paint();
        if (!stop && handle === null) schedule();
      });
    }

    /** Deterministic pool of displayable items for filmstrip (no random shuffle or activeId rotation here so scene key stays 100% stable across polls & ticks). */
    function resolveFilmstripPool(curState, activeItem) {
      const allItems = Array.isArray(curState?.items) ? curState.items : [];
      const usable = allItems
        .filter(item => item && !item.missing && (!isVideo(item) || Boolean(item.posterUrl)))
        .map(item => enrichItem(item));
      const byId = new Map(usable.map(item => [item.id, item]));

      let pool = [];
      const plIds = Array.isArray(curState?.activePlaylistIds) ? curState.activePlaylistIds : [];
      if (plIds.length) {
        const seen = new Set();
        for (const id of plIds) {
          if (seen.has(id)) continue;
          const hit = byId.get(id);
          if (hit) {
            seen.add(id);
            pool.push(hit);
          }
        }
      }
      if (!pool.length) {
        const pinnedOnly = curState?.autoRotateScope === 'pinned' || Boolean(curState?.autoRotatePinnedOnly);
        if (pinnedOnly) pool = usable.filter(item => Boolean(item.pinned));
        if (!pool.length) pool = usable.slice();
      }
      if (!pool.length && activeItem && (!isVideo(activeItem) || Boolean(activeItem.posterUrl))) {
        pool = [enrichItem(activeItem)];
      }
      return pool;
    }

    async function populateFilmstrip(scene, pool, startItem = null) {
      const track = make('div', 'wp-filmstrip-track');
      scene.node.appendChild(track);

      const MAX_MOUNTED_CARDS = 14;
      const items = pool.slice();
      if (state.autoRotateOrder === 'random' && items.length > 1) {
        for (let i = items.length - 1; i > 0; i -= 1) {
          const j = Math.floor(Math.random() * (i + 1));
          [items[i], items[j]] = [items[j], items[i]];
        }
      } else if (startItem) {
        const idx = items.findIndex(item => item.id === startItem.id);
        if (idx > 0) {
          const rotated = [...items.slice(idx), ...items.slice(0, idx)];
          items.splice(0, items.length, ...rotated);
        }
      }

      const natDims = new Map();
      let cursor = 0;
      let lastItemId = '';
      let offsetX = 0;
      let stopped = true;
      let rafId = null;
      let lastTs = 0;
      const cards = [];

      const containerSize = () => ({
        vw: Math.max(240, Number(root?.clientWidth) || width() || 1280),
        vh: Math.max(180, Number(root?.clientHeight) || height() || 720)
      });

      let lastH = containerSize().vh;

      const cardWidthFor = (item, vh, natW = 0, natH = 0) => {
        const cached = item?.id ? natDims.get(item.id) : null;
        const w = natW > 0 && natH > 0 ? natW : (cached?.w || Number(item?.width) || 0);
        const h = natW > 0 && natH > 0 ? natH : (cached?.h || Number(item?.height) || 0);
        const ratio = w > 0 && h > 0 ? clamp(w / h, 0.35, 2.5, 0.62) : 0.62;
        return Math.max(120, Math.round(vh * ratio));
      };

      const takeNextItem = () => {
        if (!items.length) return null;
        if (cursor >= items.length) {
          cursor = 0;
          if (items.length > 1 && state.autoRotateOrder === 'random') {
            for (let i = items.length - 1; i > 0; i -= 1) {
              const j = Math.floor(Math.random() * (i + 1));
              [items[i], items[j]] = [items[j], items[i]];
            }
            if (items[0]?.id === lastItemId && items.length > 1) {
              [items[0], items[1]] = [items[1], items[0]];
            }
          }
        }
        const picked = items[cursor++];
        lastItemId = picked?.id || '';
        return picked;
      };

      const appendCard = item => {
        const { vh } = containerSize();
        const cardW = cardWidthFor(item, vh);
        const cardEl = make('div', 'wp-filmstrip-card');
        cardEl.style.width = `${cardW}px`;
        cardEl.dataset.wallpaperId = item.id;
        const img = make('img');
        img.alt = '';
        img.decoding = 'async';
        cardEl.appendChild(img);
        track.appendChild(cardEl);

        const entry = { item, el: cardEl, img, width: cardW, natW: 0, natH: 0 };
        cards.push(entry);

        return urlFor(scene, item, isVideo(item))
          .then(url => {
            if (!url || scene.dead || !entry.el.parentNode) return;
            img.addEventListener?.('load', () => {
              if (scene.dead || !entry.el.parentNode) return;
              const nw = Number(img.naturalWidth) || 0;
              const nh = Number(img.naturalHeight) || 0;
              if (nw > 0 && nh > 0) {
                entry.natW = nw;
                entry.natH = nh;
                if (item?.id) natDims.set(item.id, { w: nw, h: nh });
                const nextW = cardWidthFor(item, containerSize().vh, nw, nh);
                const delta = nextW - entry.width;
                if (delta !== 0) {
                  let cardLeft = 0;
                  for (const c of cards) {
                    if (c === entry) break;
                    cardLeft += c.width;
                  }
                  entry.width = nextW;
                  entry.el.style.width = `${nextW}px`;
                  if (cardLeft < offsetX && offsetX > 0) {
                    offsetX = Math.max(0, offsetX + delta);
                  }
                }
              }
            }, { once: true });
            img.src = url;
          })
          .catch(() => {});
      };

      const fillRight = () => {
        const { vw } = containerSize();
        const targetSpan = vw + Math.max(vw * 1.1, 960);
        let totalW = cards.reduce((sum, c) => sum + c.width, 0);
        const promises = [];
        while (totalW - offsetX < targetSpan && cards.length < MAX_MOUNTED_CARDS) {
          const next = takeNextItem();
          if (!next) break;
          promises.push(appendCard(next));
          totalW += cards[cards.length - 1].width;
        }
        return promises;
      };

      const recycleLeft = () => {
        let recycled = false;
        while (cards.length > 1 && offsetX >= cards[0].width) {
          const old = cards.shift();
          offsetX -= old.width;
          try { old.el.remove?.(); } catch {}
          recycled = true;
        }
        if (recycled) fillRight();
      };

      const resyncHeights = vh => {
        if (Math.abs(vh - lastH) < 8) return;
        const scale = lastH > 0 ? vh / lastH : 1;
        lastH = vh;
        offsetX *= scale;
        for (const entry of cards) {
          const nextW = cardWidthFor(entry.item, vh, entry.natW, entry.natH);
          entry.width = nextW;
          entry.el.style.width = `${nextW}px`;
        }
        fillRight();
      };

      const applyTransform = () => {
        track.style.transform = `translate3d(${(-offsetX).toFixed(2)}px, 0, 0)`;
      };

      const stopLoop = () => {
        stopped = true;
        lastTs = 0;
        if (rafId !== null) {
          if (typeof win?.cancelAnimationFrame === 'function') win.cancelAnimationFrame(rafId);
          else clearTimeout(rafId);
          rafId = null;
        }
      };

      const currentSpeedPx = () => clamp(state.filmstripSpeed, 10, 240, 40) * clamp(state.playbackRate, 0.25, 2, 1);

      const tick = ts => {
        rafId = null;
        if (stopped || scene.dead) return;
        const now = Number.isFinite(ts) ? ts : Date.now();
        const dt = lastTs > 0 ? Math.min(0.1, Math.max(0, (now - lastTs) / 1000)) : 0;
        lastTs = now;
        const { vh } = containerSize();
        resyncHeights(vh);
        offsetX += currentSpeedPx() * dt;
        recycleLeft();
        fillRight();
        applyTransform();
        if (typeof win?.requestAnimationFrame === 'function') {
          rafId = win.requestAnimationFrame(tick);
        } else {
          rafId = setTimeout(() => tick(Date.now()), 16);
        }
      };

      const startLoop = () => {
        if (!stopped || scene.dead) return;
        stopped = false;
        lastTs = 0;
        if (typeof win?.requestAnimationFrame === 'function') {
          rafId = win.requestAnimationFrame(tick);
        } else {
          rafId = setTimeout(() => tick(Date.now()), 16);
        }
      };

      const initialPromises = fillRight();
      await Promise.all(initialPromises.slice(0, 4));
      if (scene.dead) throw makeAbortError();
      applyTransform();

      scene.filmstrip = {
        getOffset: () => offsetX,
        getCardCount: () => cards.length,
        getCardIds: () => cards.map(c => c.item.id),
        getSpeedPx: () => currentSpeedPx(),
        isRunning: () => !stopped && rafId !== null,
        advanceBy: px => {
          if (scene.dead) return;
          offsetX += Math.max(0, Number(px) || 0);
          recycleLeft();
          fillRight();
          applyTransform();
        }
      };
      scene.updates.push(stop => {
        if (stop) stopLoop();
        else startLoop();
      });
      scene.stops.push(() => {
        stopLoop();
        cards.length = 0;
      });
    }

    async function populate(scene, active, plan, posterFallback = false) {
      const layout = scene.layout;
      if (posterFallback) {
        const url = await resolvePoster(scene, active);
        if (!url) throw new Error('No readable poster');
        addImage(scene.node, url);
        return;
      }

      const multiPanel = isMultiPanelLayout(layout);
      const specs = multiPanel && !plan.compositor ? plan.panels : [{ item: active, posterOnly: false }];
      // Append panel containers in deterministic display order regardless of load timing.
      const panels = specs.map(() => {
        const panel = make('div', 'wp-panel');
        scene.node.appendChild(panel);
        return panel;
      });

      const posterPromises = new Map();
      async function getStatic(item, source) {
        if (!posterPromises.has(item.id)) posterPromises.set(item.id, resolvePoster(scene, item, source));
        return posterPromises.get(item.id);
      }

      const deferredWings = [];
      const loadedVideoEntries = [];
      await Promise.all(specs.map(async ({ item, posterOnly }, i) => {
        const panel = panels[i];
        if (!item) return;
        if (posterOnly) {
          deferredWings.push({ panel, item });
          return;
        }
        const url = await urlFor(scene, item, false);
        const video = isVideo(item);
        const el = await load(scene, video, url);
        if (scene.dead) throw makeAbortError();
        if (recordMeasuredDims(item, el) && item.id === active?.id) scene.measuredUpdated = true;
        if (video) {
          loadedVideoEntries.push({
            key: `main:${item.id}`,
            slotIndex: 0,
            label: item.label || item.fileName || tr('视频壁纸', 'Video wallpaper'),
            video: el,
            item
          });
          scene.videos.push(el);
          el.dataset.wallpaperId = item.id;
          applyVideoSettings(el, null, scene);
        }

        if (plan?.compositor || (video && layout === 'tile-x')) {
          attachCanvasCompositor(scene, panel, el, layout === 'tile-x', plan?.panelCount || 3);
          return;
        }

        const gif = item.mediaType === 'gif';
        let still = '';
        if (gif || layout === 'blur-wings') still = await getStatic(item, el);
        if (layout === 'blur-wings' && still) addImage(panel, still, 'wp-soft');

        if (layout === 'tile-x') {
          // CSS horizontal tiling preserves native GIF animation without flattening frames.
          const tile = make('div', 'wp-tiles');
          panel.appendChild(tile);
          const show = src => {
            tile.style.backgroundImage = src ? `url(${JSON.stringify(src)})` : 'none';
          };
          show(url);
          clearSource(el);
          if (gif) scene.gifs.push(stop => show(stop && still ? still : url));
        } else {
          if (layout === 'contain' || layout === 'blur-wings') {
            el.className = 'wp-front';
            el.style.objectFit = 'contain';
          }
          panel.appendChild(el);
          if (gif) {
            let showing = url;
            scene.gifs.push(stop => {
              const next = stop && still ? still : url;
              if (showing === next) return;
              showing = next;
              el.src = next;
            });
          }
        }
      }));

      loadedVideoEntries.sort((a, b) => a.slotIndex - b.slotIndex);
      scene.videoEntries = loadedVideoEntries;
      scene.videos = loadedVideoEntries.map(e => e.video);
      for (const entry of scene.videoEntries) {
        applyVideoSettings(entry.video, entry, scene);
      }

      for (const { panel, item } of deferredWings) {
        const live = scene.videos.find(v => v.dataset.wallpaperId === item.id);
        const url = await getStatic(item, live);
        if (url) addImage(panel, url); // Never allocate another decoder for an economy wing.
      }
    }

    async function commit(scene) {
      if (scene.ctl.signal.aborted || pending !== scene) throw makeAbortError();
      if (!isPaused()) {
        await Promise.all(scene.videos.map(v => playVideoWithFallback(scene, v, { abortSignal: scene.ctl.signal })));
      }
      if (scene.ctl.signal.aborted || pending !== scene || disposed) throw makeAbortError();
      mount();
      tune();
      const old = current;
      root.replaceChildren(scene.node);
      current = scene;
      pending = null;
      clearTimeout(scene.timer);
      destroy(old);
      syncWebGuestRootAttr();
      updateScene(scene, true);
      syncHudLifecycle();
      for (const v of scene.videos) {
        v.addEventListener('error', () => {
          runtimeError(scene, new Error('Video playback stopped. Try another codec or use its poster.'));
        });
      }
      if (scene.measuredUpdated && (state.layoutMode || 'auto') === 'auto') {
        const raw = (state.items || []).find(it => it.id === state.activeId);
        const refreshed = enrichItem(raw);
        if (refreshed && resolveEffectiveLayout(state, width(), height(), refreshed) !== scene.layout) {
          queueMicrotask(() => {
            if (!disposed && current === scene) void render();
          });
        }
      }
    }

    function renderWebScene() {
      if (!state.enabled || !doc?.body) {
        deactivate();
        emit('disabled', { layout: undefined, economyMode: false, canvasBudget: null });
        return Promise.resolve();
      }
      const rawUrl = typeof state.webUrl === 'string' ? state.webUrl.trim() : '';
      if (!rawUrl) {
        deactivate();
        emit('disabled', { layout: 'web', economyMode: false, canvasBudget: null });
        return Promise.resolve();
      }
      const resolved = resolveWebEmbedUrl(rawUrl, {
        smartEmbed: state.webUseSmartEmbed !== false,
        muted: Boolean(state.webMuted)
      });
      if (!resolved) {
        deactivate();
        emit('error', { message: 'Unsupported or invalid web backdrop URL', layout: 'web' });
        return Promise.resolve();
      }

      const key = JSON.stringify(['web', resolved.kind, resolved.url, webReloadNonce]);
      tune();
      if (pending?.key === key) return pending.ready;
      destroy(pending);
      pending = null;

      if (current?.key === key) {
        updateScene(current);
        syncWebDock();
        syncHudLifecycle();
        emit('ready', { layout: 'web', economyMode: false, canvasBudget: null });
        return Promise.resolve();
      }

      if (resolved.kind === 'iframe') {
        const scene = newScene(key, 'web', false);
        scene.isWeb = true;
        scene.webKind = 'iframe';
        scene.webInfo = resolved;
        const panel = make('div', 'wp-panel');
        const useWebview = supportsWebview(doc);
        const iframe = make(useWebview ? 'webview' : 'iframe', 'wp-web-frame');
        iframe.id = 'agy-wp-web-frame';
        iframe.setAttribute('id', 'agy-wp-web-frame');
        if (useWebview) {
          // No nodeintegration and no allowpopups: the guest stays an ordinary page.
          iframe.setAttribute('partition', WEB_PARTITION);
          scene.webGuest = iframe;
          scene.currentGuestUrl = resolved.url;
          const applyGuestAudio = () => {
            safeGuestMute(scene, Boolean(state.webMuted));
          };
          iframe.addEventListener('dom-ready', () => {
            if (scene.dead) return;
            scene.webReady = true;
            const sbMode = getWebScrollbarMode();
            scene.scrollbarMode = sbMode;
            applyGuestAudio();
            // Install the guest-side bare-key remote once; arm() is toggled later.
            scene.keyRemoteArmed = null;
            syncGuestKeyRemote(scene);
            if (webVideoFocus) {
              applyVideoFocus(scene).catch(error => globalThis.console?.warn?.('[agy-aurora] video focus failed:', error));
            } else {
              void execWebMedia(`armBackgroundPlay(${JSON.stringify(sbMode)})`, scene);
            }
            if (hudEl && hudOpen && current === scene) {
              void pollWebMediaState();
            }
          });
          const onGuestNavigate = ev => {
            if (scene.dead) return;
            const nextUrl = typeof ev?.url === 'string' && /^https?:\/\//i.test(ev.url) ? ev.url : '';
            if (nextUrl) scene.currentGuestUrl = nextUrl;
            if (current === scene) {
              webMediaSnap = null;
              if (hudEl && hudOpen) {
                syncHudView();
                if (scene.webReady) void pollWebMediaState();
              }
            }
          };
          iframe.addEventListener('did-navigate', onGuestNavigate);
          iframe.addEventListener('did-navigate-in-page', ev => {
            onGuestNavigate(ev);
            if (!scene.dead && scene.webReady && webVideoFocus) {
              void applyVideoFocus(scene);
            }
          });
          const onGuestCrash = ev => {
            if (scene.dead) return;
            scene.webReady = false;
            if (current === scene) {
              webMediaSnap = null;
              clearWebSeekTimer();
              if (hudEl && hudOpen) syncHudView();
            }
            const reason = String(ev?.details?.reason || ev?.reason || 'crashed');
            if (reason === 'clean-exit') return;
            const now = Date.now();
            webCrashTimestamps = webCrashTimestamps.filter(t => now - t < 30000);
            if (webCrashTimestamps.length < 2 && current === scene && !disposed) {
              webCrashTimestamps.push(now);
              clearWebRecoverTimer();
              webRecoverTimer = setTimeout(() => {
                webRecoverTimer = null;
                if (disposed || scene.dead || current !== scene) return;
                webReloadNonce += 1;
                void render();
              }, 700);
            } else {
              emit('error', { message: `Web page renderer exited (${reason})`, layout: 'web' });
            }
          };
          iframe.addEventListener('render-process-gone', onGuestCrash);
          iframe.addEventListener('crashed', onGuestCrash);
          scene.updates.push(applyGuestAudio);
        } else {
          iframe.setAttribute('allow', 'autoplay; fullscreen; picture-in-picture; encrypted-media; clipboard-write');
          iframe.setAttribute('allowfullscreen', '');
          iframe.allowFullscreen = true;
          const isKnownPlayer = ['bilibili', 'youtube', 'twitch'].includes(resolved.provider);
          const refPolicy = isKnownPlayer ? 'strict-origin' : 'no-referrer';
          iframe.setAttribute('referrerpolicy', refPolicy);
          iframe.referrerPolicy = refPolicy;
          // Preserve allow-same-origin so modern HLS/MSE video players, cookies and
          // site storage work, while still omitting allow-top-navigation so embedded
          // pages can never navigate the host shell.
          iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-presentation allow-popups allow-popups-to-escape-sandbox');
          scene.stops.push(() => {
            try { iframe.src = 'about:blank'; } catch { /* ignore */ }
          });
        }
        iframe.src = resolved.url;
        panel.appendChild(iframe);
        scene.node.appendChild(panel);
        scene.webFrame = iframe;

        mount();
        tune();
        const old = current;
        root.replaceChildren(scene.node);
        current = scene;
        webMediaSnap = null;
        clearTimeout(scene.timer);
        destroy(old);
        syncWebGuestRootAttr();
        syncWebDock();
        syncHudLifecycle();
        emit('ready', { layout: 'web', economyMode: false, canvasBudget: null });
        return Promise.resolve();
      }

      const scene = (pending = newScene(key, 'web', false));
      scene.isWeb = true;
      scene.webKind = resolved.kind;
      scene.webInfo = resolved;
      emit('loading', { layout: 'web', economyMode: false, canvasBudget: null });
      scene.ready = (async () => {
        try {
          const panel = make('div', 'wp-panel');
          scene.node.appendChild(panel);
          const video = resolved.kind === 'video';
          const el = await load(scene, video, resolved.url);
          if (scene.dead) throw makeAbortError();
          if (video) {
            scene.videoEntries = [{
              key: `web:${resolved.url}`,
              slotIndex: 0,
              label: getWebDisplayTitle(),
              video: el,
              item: { id: 'web', label: getWebDisplayTitle(), mediaType: 'video' }
            }];
            scene.videos = [el];
            applyVideoSettings(el, scene.videoEntries[0], scene);
          }
          panel.appendChild(el);
          await commit(scene);
          syncWebDock();
          emit('ready', { layout: 'web', economyMode: false, canvasBudget: null });
        } catch (err) {
          if (pending !== scene || disposed) return;
          destroy(scene);
          pending = null;
          if (!disposed) emit('error', { message: err?.message || 'Could not load web media', layout: 'web' });
        }
      })();
      return scene.ready;
    }

    function render() {
      if (disposed) return Promise.resolve();
      if (state.backdropMode === 'web') {
        return renderWebScene();
      }
      if (webDockRect) {
        webDockRect = null;
        syncWebDock();
      }
      if (webInteractive) setWebInteractive(false);
      if (current?.webGuest) {
        webMediaSnap = null;
        clearWebSeekTimer();
        clearWebRecoverTimer();
      }
      const items = state.items || [];
      const active = enrichItem(
        items.find(item => item.id === state.activeId)
        || (state.layoutMode === 'filmstrip' ? items.find(i => i && !i.missing) : null)
      );
      if (!state.enabled || !active || !doc?.body) {
        deactivate();
        emit('disabled', { layout: undefined, economyMode: false, canvasBudget: null });
        return Promise.resolve();
      }

      const layout = resolveEffectiveLayout(state, width(), height(), active);
      const plan = isMultiPanelLayout(layout) ? computeTriptychPlan(state, active, layout) : null;
      const filmstripPool = layout === 'filmstrip' ? resolveFilmstripPool(state, active) : null;
      const key = layout === 'filmstrip'
        ? JSON.stringify(['filmstrip', state.autoRotateOrder || 'sequential', ...(filmstripPool || []).map(i => i.id)])
        : JSON.stringify([
            layout,
            active.id,
            state.triptychEconomy,
            ...(plan?.panels || []).map(p => [p.item?.id || '', p.posterOnly])
          ]);

      tune();
      updateScene(current);

      if (pending?.key === key) return pending.ready;
      destroy(pending);
      pending = null;

      if (current?.key === key) {
        if (!current.posterFallback) {
          emit('ready', { layout, economyMode: current.economyMode, canvasBudget: current.canvasBudget });
        }
        return Promise.resolve();
      }

      const scene = (pending = newScene(key, layout, Boolean(plan?.economy)));
      scene.canvasBudget = plan?.canvasBudget || null;
      emit('loading', { layout, economyMode: Boolean(plan?.economy), canvasBudget: scene.canvasBudget });
      scene.ready = (async () => {
        try {
          if (layout === 'filmstrip' && filmstripPool?.length) {
            await populateFilmstrip(scene, filmstripPool, active);
          } else {
            await populate(scene, active, plan);
          }
          await commit(scene);
          emit('ready', { layout, economyMode: scene.economyMode, canvasBudget: scene.canvasBudget });
        } catch (err) {
          if (pending !== scene || disposed) return;
          destroy(scene);
          pending = null;
          const message = err?.message || 'Could not play this wallpaper';
          // Preserve prior working scene on failure; on cold start, attempt static poster fallback.
          if (!current && active) {
            const still = (pending = newScene(key, layout, Boolean(plan?.economy)));
            still.posterFallback = true;
            still.ready = scene.ready;
            try {
              await populate(still, active, null, true);
              await commit(still);
            } catch {
              if (pending !== still || disposed) return;
              destroy(still);
              pending = null;
            }
          }
          if (!disposed) emit('error', { message, fallbackPoster: true, layout });
        }
      })();
      return scene.ready;
    }

    const adjust = () => updateScene(current);
    const onFocus = () => { focused = true; adjust(); };
    const onBlur = () => { focused = false; onHudWindowBlur(); adjust(); };
    const onResize = () => { if (state.enabled) void render(); };

    doc?.addEventListener?.('visibilitychange', adjust);
    win?.addEventListener?.('focus', onFocus);
    win?.addEventListener?.('blur', onBlur);
    win?.addEventListener?.('resize', onResize);
    reduced?.addEventListener?.('change', adjust);
    attachGlobalKeyListeners();
    if (win?.ResizeObserver && doc?.documentElement) {
      resizeObserver = new win.ResizeObserver(onResize);
      resizeObserver.observe(doc.documentElement);
    }

    return {
      applyState(next) {
        const hasExplicitVolume = Boolean(next && Object.prototype.hasOwnProperty.call(next, 'volume') && next.volume !== undefined);
        const merged = { ...DEFAULT_WALLPAPER_STATE, ...next };
        if (hasExplicitVolume) {
          hudVolume = resolveVolume(next.volume);
          merged.volume = hudVolume;
        } else if (hudVolume !== null) {
          merged.volume = hudVolume;
        }
        state = merged;
        if (merged.muted !== false) {
          disarmAutoplayUnlock();
          if (current) current.autoplayMutedFallback = false;
        } else if (current && !current.dead && current.autoplayMutedFallback) {
          disarmAutoplayUnlock();
          current.autoplayMutedFallback = false;
        }
        return render();
      },
      setPaused(value) {
        manualPause = Boolean(value);
        adjust();
      },
      getLiveVideos() {
        return getLiveVideos();
      },
      setWebInteractive(value) {
        return setWebInteractive(value);
      },
      isWebInteractive() {
        return webInteractive;
      },
      setWebViewportRect(rect) {
        return setWebViewportRect(rect);
      },
      setWebVideoFocus(value, opts) {
        return setWebVideoFocus(value, opts);
      },
      ensureWebVideoPlaying(opts) {
        return ensureWebVideoPlaying(opts);
      },
      isWebVideoFocus() {
        return webVideoFocus;
      },
      canWebVideoFocus() {
        return canWebVideoFocus();
      },
      /** True when web pages open in an Electron `<webview>` rather than the sandboxed iframe fallback. */
      usesWebview() {
        return supportsWebview(doc);
      },
      /** Switch HUD / web exit bar language; mounted surfaces are rebuilt with the new labels. */
      setLocale(next) {
        const nextZh = /^zh/i.test(String(next || ''));
        if (disposed || nextZh === zh) return;
        zh = nextZh;
        if (hudEl) {
          unmountHud();
          syncHudLifecycle();
        }
        if (webExitBar) {
          unmountWebExitBar();
          mountWebExitBar();
        }
      },
      getWebViewportRect() {
        return webDockRect ? { ...webDockRect } : null;
      },
      /** True when `node` sits inside a surface this engine owns (backdrop, HUD, web exit bar). */
      ownsNode(node) {
        if (!node) return false;
        return [root, hudEl, webExitBar].some(owner => Boolean(owner && (owner === node || owner.contains?.(node))));
      },
      reloadWeb() {
        return reloadWeb();
      },
      togglePlayPause() {
        togglePlayPause();
      },
      setVolume(val, opts) {
        setVolume(val, opts);
      },
      setPlaybackRate(rate) {
        setPlaybackRate(rate);
      },
      seekBy(deltaSec) {
        seekBy(deltaSec);
      },
      toggleMute() {
        toggleMute();
      },
      getWebMediaState() {
        return webMediaSnap ? { ...webMediaSnap } : null;
      },
      /** The page the built-in browser is showing right now (after in-page navigation), for bookmarks. */
      getWebPageInfo() {
        if (!current || current.dead || !current.isWeb) return null;
        const url = current.currentGuestUrl || current.webInfo?.originalUrl || '';
        let title = '';
        try { title = String(current.webGuest?.getTitle?.() || '').trim(); } catch { /* guest not ready */ }
        return url ? { url, title } : null;
      },
      setHotkeyRecording(value) {
        isRecordingHotkey = Boolean(value);
      },
      setHotkeys(bindings) {
        hotkeysOverride = bindings && typeof bindings === 'object' ? { ...bindings } : null;
      },
      showCinemaHud(pin) {
        if (!canShowHud()) return false;
        syncHudLifecycle();
        if (!hudEl || !canShowHud()) return false;
        if (pin === true) isPinned = true;
        else if (pin === false) isPinned = false;
        return openHud();
      },
      hideCinemaHud() {
        hideHud({ unpin: true, clearPeek: true });
      },
      getDiagnostics() {
        return buildDiagnostics(diag.status, {
          ...diag,
          canvasBudget: current ? (current.canvasBudget || null) : (diag.canvasBudget || null)
        });
      },
      getFilmstripInfo() {
        const fs = current && !current.dead ? current.filmstrip : null;
        if (!fs) return null;
        return {
          offset: fs.getOffset(),
          cardCount: fs.getCardCount(),
          cardIds: fs.getCardIds(),
          speedPx: fs.getSpeedPx(),
          running: fs.isRunning(),
          advanceBy: fs.advanceBy
        };
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        isRecordingHotkey = false;
        hotkeysOverride = null;
        hudVolume = null;
        measuredDims.clear();
        detachGlobalKeyListeners();
        deactivate();
        resizeObserver?.disconnect();
        win?.removeEventListener?.('resize', onResize);
        doc?.removeEventListener?.('visibilitychange', adjust);
        win?.removeEventListener?.('focus', onFocus);
        win?.removeEventListener?.('blur', onBlur);
        reduced?.removeEventListener?.('change', adjust);
        diag = { status: 'disposed', paused: false, liveVideoCount: 0, economyMode: false, canvasBudget: null };
      }
    };
  }

  globalThis.__agyWallpaperEngine = {
    createWallpaperEngine,
    resolveEffectiveLayout,
    computeTriptychPlan,
    capturePosterFromMedia,
    shouldUseEconomyMode,
    resolveCanvasBudget,
    resolveWebEmbedUrl,
    DEFAULT_HOTKEYS,
    formatEventToHotkey,
    normalizeHotkey,
    DEFAULT_WALLPAPER_STATE
  };
})();
