// Shared by the sidecar page and the existing native renderer bundle (classic scripts).
(() => {
  'use strict';

  const DEFAULT_HOTKEYS = Object.freeze({
    togglePause: 'Alt+0', toggleMute: 'Alt+1', nextWallpaper: 'Alt+2', prevWallpaper: 'Alt+3',
    toggleStop: 'Alt+9', toggleHud: 'Ctrl+Alt+P', togglePeek: 'Alt+V', toggleWebInteract: 'Alt+W',
    toggleMode: 'Alt+B', seekForward: 'Ctrl+Alt+ArrowRight', seekBackward: 'Ctrl+Alt+ArrowLeft'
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

  const VALID_LAYOUTS = ['cover', 'contain', 'blur-wings', 'tile-x', 'triptych-sync', 'triptych-multi'];
  const SLOT_LABELS = Object.freeze(['左屏', '中屏', '右屏']);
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

  function resolveEffectiveLayout(state, viewportWidth, viewportHeight, activeItem) {
    const mode = state?.layoutMode || 'auto';
    const w = Math.max(0, Number(viewportWidth) || 0);
    const h = Math.max(1, Number(viewportHeight) || 1);
    if (mode === 'auto') {
      if (activeItem?.orientation !== 'portrait' || w / h < 1.25) return 'cover';
      if (w >= 1100) return 'triptych-sync';
      if (w >= 760) return 'blur-wings';
      return 'cover';
    }
    if (w < 760 && mode.startsWith('triptych-')) return 'cover';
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
        fps: highRes ? 30 : 60,
        maxDpr: 1.5,
        maxWidth: 2560,
        maxHeight: 2560,
        maxPixels: 3686400
      };
    }
    if (highRes) {
      return {
        tier: 'auto-4k',
        fps: 24,
        maxDpr: 1.0,
        maxWidth: 1920,
        maxHeight: 1920,
        maxPixels: 2073600
      };
    }
    return {
      tier: 'auto',
      fps: 30,
      maxDpr: 1.25,
      maxWidth: 2200,
      maxHeight: 2200,
      maxPixels: 2764800
    };
  }

  function computeTriptychPlan(state, active, layout = state?.layoutMode) {
    const multi = layout === 'triptych-multi';
    const byId = new Map((state?.items || []).map(item => [item.id, item]));
    const fallbackItem = multi ? (byId.get(state?.activeId) || null) : (active || null);
    const items = [0, 1, 2].map(i => (multi && byId.get(state?.triptychSlots?.[i])) || fallbackItem || null);
    const economy = shouldUseEconomyMode(state, multi ? items : active, layout);
    const panels = items.map((item, i) => ({ item, posterOnly: Boolean(economy && i !== 1 && isVideo(item)) }));
    const compositor = !multi && isVideo(active) && !economy;
    return {
      panels,
      economy,
      compositor,
      canvasBudget: compositor ? resolveCanvasBudget(state, active?.videoWidth || active?.width || 0, active?.videoHeight || active?.height || 0) : null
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
  filter: blur(var(--agy-wp-blur, 0px));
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
html[data-agy-wp-web-interactive="on"] #agy-wallpaper-engine-root::after,
html[data-agy-wp-web-interactive="on"] #agy-wallpaper-engine-root .wp-scrim {
  opacity: 0 !important;
  pointer-events: none !important;
}
html[data-agy-wp-web-interactive="on"] #agy-wallpaper-engine-root .wp-scene,
html[data-agy-wp-web-interactive="on"] #agy-wallpaper-engine-root .wp-stage {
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
  top: 12px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 2147483647;
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  border-radius: 999px;
  background: rgba(16, 18, 24, 0.9);
  backdrop-filter: blur(18px) saturate(140%);
  -webkit-backdrop-filter: blur(18px) saturate(140%);
  border: 1px solid rgba(255, 224, 186, 0.26);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.52), inset 0 1px 0 rgba(255, 255, 255, 0.1);
  color: #f4f5f8;
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  font-size: 12px;
  line-height: 1.2;
  user-select: none;
}
#agy-wallpaper-web-exit-bar .agy-wp-exit-label {
  color: #ffe3b5;
  font-weight: 600;
  white-space: nowrap;
}
#agy-wallpaper-web-exit-bar .agy-wp-exit-sep {
  color: rgba(255, 255, 255, 0.24);
}
#agy-wallpaper-web-exit-bar .agy-wp-exit-btn {
  appearance: none;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.08);
  color: #f6f7fa;
  border-radius: 999px;
  padding: 4px 10px;
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}
#agy-wallpaper-web-exit-bar .agy-wp-exit-btn:hover {
  background: rgba(255, 255, 255, 0.18);
  border-color: rgba(255, 224, 186, 0.45);
}
#agy-wallpaper-web-exit-bar .agy-wp-exit-btn-primary {
  background: linear-gradient(135deg, #f3be72, #e59352);
  border-color: rgba(255, 232, 198, 0.55);
  color: #171310;
  font-weight: 700;
}
`;

  const CINEMA_HUD_CSS = `
html[data-agy-wp-peek="on"] #root,
html[data-agy-wp-peek="on"] #app {
  opacity: 0.12 !important;
  transition: opacity 0.2s ease;
}
#agy-wallpaper-cinema-hud {
  position: fixed;
  bottom: 26px;
  left: 50%;
  transform: translateX(-50%) translateY(18px);
  z-index: 2147483646;
  width: min(680px, calc(100vw - 32px));
  padding: 12px 16px 10px;
  border-radius: 18px;
  background: linear-gradient(180deg, rgba(24, 24, 30, 0.88), rgba(14, 15, 20, 0.93));
  backdrop-filter: blur(22px) saturate(150%);
  -webkit-backdrop-filter: blur(22px) saturate(150%);
  border: 1px solid rgba(255, 224, 186, 0.18);
  box-shadow: 0 20px 52px rgba(0, 0, 0, 0.54), 0 4px 14px rgba(0, 0, 0, 0.32), inset 0 1px 0 rgba(255, 255, 255, 0.09);
  color: #f4f5f8;
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  font-size: 12px;
  line-height: 1.3;
  box-sizing: border-box;
  user-select: none;
  opacity: 0;
  pointer-events: none;
  visibility: hidden;
  transition: opacity 180ms cubic-bezier(0.22, 1, 0.36, 1), transform 220ms cubic-bezier(0.22, 1, 0.36, 1), visibility 0s linear 220ms;
}
#agy-wallpaper-cinema-hud[data-open="true"] {
  opacity: 1;
  transform: translateX(-50%) translateY(0);
  pointer-events: auto;
  visibility: visible;
  transition: opacity 180ms cubic-bezier(0.22, 1, 0.36, 1), transform 220ms cubic-bezier(0.22, 1, 0.36, 1), visibility 0s linear 0s;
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
  margin-bottom: 9px;
  min-width: 0;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-head-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1 1 auto;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  flex: 0 0 auto;
  background: #f5b963;
  box-shadow: 0 0 8px rgba(245, 185, 99, 0.72);
}
#agy-wallpaper-cinema-hud .agy-wp-hud-title {
  font-size: 13px;
  font-weight: 600;
  color: #f8f6f2;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
  flex: 0 1 auto;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-targets {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: 0 0 auto;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-targets[data-empty="true"] {
  display: none;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-head-right {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 0 0 auto;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-time {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-variant-numeric: tabular-nums;
  font-size: 11.5px;
  color: rgba(246, 240, 232, 0.84);
  padding: 0 4px;
  white-space: nowrap;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-btn {
  appearance: none;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(255, 255, 255, 0.06);
  color: #f1f2f6;
  border-radius: 999px;
  padding: 4px 9px;
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1.2;
  cursor: pointer;
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease, transform 120ms ease;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-btn:hover {
  background: rgba(255, 255, 255, 0.14);
  border-color: rgba(255, 224, 186, 0.34);
  color: #ffffff;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-btn:active {
  transform: scale(0.96);
}
#agy-wallpaper-cinema-hud .agy-wp-hud-btn[aria-pressed="true"],
#agy-wallpaper-cinema-hud .agy-wp-hud-btn[data-active="true"] {
  background: rgba(245, 185, 99, 0.22);
  border-color: rgba(245, 185, 99, 0.65);
  color: #ffe3b5;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-btn-primary {
  background: linear-gradient(135deg, #f3be72, #e59352);
  border-color: rgba(255, 232, 198, 0.55);
  color: #171310;
  font-weight: 700;
  padding: 5px 14px;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-btn-primary:hover {
  background: linear-gradient(135deg, #f8ca85, #ee9f60);
  border-color: rgba(255, 240, 214, 0.8);
  color: #120e0c;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-btn-icon {
  padding: 4px 8px;
  min-width: 28px;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-pill-target {
  padding: 2px 8px;
  font-size: 11px;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-progress {
  display: flex;
  align-items: center;
  margin-bottom: 10px;
}
#agy-wallpaper-cinema-hud .wp-hud-range-wrap {
  position: relative;
  height: 22px;
  display: flex;
  align-items: center;
}
#agy-wallpaper-cinema-hud .wp-hud-range-wrap-seek {
  width: 100%;
  flex: 1 1 auto;
}
#agy-wallpaper-cinema-hud .wp-hud-range-wrap-vol {
  width: 96px;
  flex: 0 0 auto;
}
#agy-wallpaper-cinema-hud .wp-hud-rail {
  position: absolute;
  left: 0;
  right: 0;
  height: 7px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.26) !important;
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.16);
  pointer-events: none;
  overflow: hidden;
}
#agy-wallpaper-cinema-hud .wp-hud-rail-fill {
  height: 100%;
  width: 0%;
  border-radius: 999px;
  background: linear-gradient(90deg, #f09c82, #ffd28a) !important;
  box-shadow: 0 0 10px rgba(240, 156, 130, 0.55);
}
#agy-wallpaper-cinema-hud input[type="range"] {
  position: relative;
  z-index: 2;
  width: 100%;
  height: 22px;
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
  height: 7px;
  background: transparent !important;
  border: 0 !important;
}
#agy-wallpaper-cinema-hud input[type="range"]::-moz-range-track {
  height: 7px;
  background: transparent !important;
  border: 0 !important;
}
#agy-wallpaper-cinema-hud input[type="range"]::-webkit-slider-thumb {
  -webkit-appearance: none !important;
  appearance: none !important;
  width: 16px;
  height: 16px;
  margin-top: -4.5px;
  border-radius: 999px;
  background: #fff8f0 !important;
  border: 2px solid #f09c82 !important;
  box-shadow: 0 2px 7px rgba(0, 0, 0, 0.52), 0 0 0 1px rgba(255, 255, 255, 0.28);
  transition: transform 120ms ease;
}
#agy-wallpaper-cinema-hud input[type="range"]:hover::-webkit-slider-thumb {
  transform: scale(1.14);
}
#agy-wallpaper-cinema-hud input[type="range"]::-moz-range-thumb {
  width: 16px;
  height: 16px;
  border-radius: 999px;
  background: #fff8f0 !important;
  border: 2px solid #f09c82 !important;
  box-shadow: 0 2px 7px rgba(0, 0, 0, 0.52), 0 0 0 1px rgba(255, 255, 255, 0.28);
}
#agy-wallpaper-cinema-hud .agy-wp-hud-controls {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-group {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-vol-val {
  min-width: 34px;
  text-align: right;
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  color: rgba(255, 245, 238, 0.92);
  white-space: nowrap;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-hint {
  margin-top: 7px;
  text-align: center;
  font-size: 11px;
  color: rgba(244, 240, 234, 0.56);
  letter-spacing: 0.01em;
}
#agy-wallpaper-cinema-hud .agy-wp-hud-web-bar {
  display: none;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
#agy-wallpaper-cinema-hud[data-mode="web"] {
  width: min(620px, calc(100vw - 32px));
}
#agy-wallpaper-cinema-hud[data-mode="web"] .agy-wp-hud-video-only {
  display: none !important;
}
#agy-wallpaper-cinema-hud[data-mode="web"] .agy-wp-hud-web-bar {
  display: flex;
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
    onHotkeyAction = null
  } = {}) {
    const urlApi = win?.URL || globalThis.URL;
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

    // Web Backdrop & Interactive Fullscreen + Hotkey Engine state
    let webInteractive = false;
    let webExitBar = null;
    let webReloadNonce = 0;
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
    let lastKeyDownEvent = null;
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
      if (!raw) return '网页背景';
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
      bar.setAttribute('aria-label', '网页交互全屏控制条');
      const label = make('span', 'agy-wp-exit-label');
      label.textContent = '🌐 网页交互全屏中';
      const sep1 = make('span', 'agy-wp-exit-sep');
      sep1.textContent = '|';
      const reloadBtn = make('button', 'agy-wp-exit-btn');
      reloadBtn.type = 'button';
      reloadBtn.setAttribute('type', 'button');
      reloadBtn.dataset.action = 'web-reload';
      reloadBtn.setAttribute('data-action', 'web-reload');
      reloadBtn.textContent = '↻ 刷新';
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
      exitBtn.textContent = '返回写代码 (Esc)';
      exitBtn.addEventListener('click', e => {
        e?.stopPropagation?.();
        setWebInteractive(false);
      });
      bar.appendChild(label);
      bar.appendChild(sep1);
      bar.appendChild(reloadBtn);
      bar.appendChild(sep2);
      bar.appendChild(exitBtn);
      doc.body.appendChild(bar);
      webExitBar = bar;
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
      if (hudEl && hudOpen) syncHudView();
      return webInteractive;
    }

    function reloadWeb() {
      if (disposed || !isWebModeActive()) return false;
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

    function resolveAudioTargetKey(scene) {
      const entries = scene?.videoEntries || [];
      if (entries.length <= 1 || scene?.layout !== 'triptych-multi') return '';
      if (activeTargetKey && entries.some(e => e.key === activeTargetKey)) return activeTargetKey;
      return entries[0]?.key || '';
    }

    function applyVideoSettings(video, entry = null, scene = current) {
      const nextRate = clamp(state.playbackRate, 0.25, 2, 1);
      if (video.playbackRate !== nextRate) video.playbackRate = nextRate;
      const nextVol = resolveVolume(state.volume);
      if (video.volume !== nextVol) video.volume = nextVol;
      const isMuted = state.muted !== false || Boolean(scene?.autoplayMutedFallback);
      let targetMuted = isMuted;
      if (!isMuted && entry && scene?.layout === 'triptych-multi' && (scene.videoEntries?.length || 0) > 1) {
        const audioKey = resolveAudioTargetKey(scene);
        targetMuted = entry.key !== audioKey;
      }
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
        syncHudView();
        syncTimer = setTimeout(step, 250);
      };
      syncTimer = setTimeout(step, 250);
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
      }
    }

    function scheduleHide(delayMs) {
      clearHideTimer();
      if (!hudOpen || isPinned || isHovering || isScrubbing || isChordHeld) return;
      hideTimer = setTimeout(() => {
        hideTimer = null;
        if (!hudOpen || isPinned || isHovering || isScrubbing || isChordHeld) return;
        hideHud({ unpin: false, clearPeek: true });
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

    function syncTargetPills(entries, activeEntry) {
      if (!hudRefs?.targets) return;
      const showTargets = current?.layout === 'triptych-multi' && entries.length > 1;
      const sig = showTargets ? entries.map(e => `${e.key}|${e.label}`).join('\n') : '';
      if (sig !== targetsSig) {
        targetsSig = sig;
        const buttons = [];
        if (showTargets) {
          for (const entry of entries) {
            const btn = make('button', 'agy-wp-hud-btn agy-wp-hud-pill-target');
            btn.type = 'button';
            btn.setAttribute('type', 'button');
            btn.dataset.slotKey = entry.key;
            btn.setAttribute('data-slot-key', entry.key);
            btn.textContent = entry.label;
            btn.addEventListener('click', e => {
              e?.stopPropagation?.();
              activeTargetKey = entry.key;
              attachHudVideo(entry.video);
              applySceneAudio();
              syncHudView();
            });
            buttons.push(btn);
          }
        }
        hudRefs.targets.replaceChildren(...buttons);
        hudRefs.targets.dataset.empty = showTargets ? 'false' : 'true';
        hudRefs.targets.setAttribute('data-empty', showTargets ? 'false' : 'true');
      }
      if (showTargets) {
        for (const btn of hudRefs.targets.children || []) {
          const active = btn.dataset?.slotKey === activeEntry?.key;
          btn.setAttribute('aria-pressed', active ? 'true' : 'false');
          btn.dataset.active = active ? 'true' : 'false';
        }
      }
    }

    function syncHudView() {
      if (!hudEl || !hudRefs) return;
      const webMode = isWebModeActive() && !getLiveVideos().length;
      hudEl.dataset.mode = webMode ? 'web' : 'video';
      hudEl.setAttribute('data-mode', webMode ? 'web' : 'video');
      if (webMode) {
        detachHudVideo();
        const webTitle = `🌐 ${getWebDisplayTitle()}`;
        hudRefs.title.textContent = webTitle;
        hudRefs.title.setAttribute('title', current?.webInfo?.originalUrl || state.webUrl || webTitle);
        hudRefs.targets.replaceChildren();
        hudRefs.targets.dataset.empty = 'true';
        hudRefs.targets.setAttribute('data-empty', 'true');
        hudRefs.time.textContent = '';
        if (hudRefs.webInteractBtn) {
          hudRefs.webInteractBtn.setAttribute('aria-pressed', webInteractive ? 'true' : 'false');
          hudRefs.webInteractBtn.dataset.active = webInteractive ? 'true' : 'false';
        }
        if (hudRefs.hint) hudRefs.hint.textContent = 'Ctrl+Alt 唤出 / 原地全屏操控网页 / Esc 返回写代码';
        hudRefs.peekBtn.setAttribute('aria-pressed', isPeek ? 'true' : 'false');
        hudRefs.peekBtn.dataset.active = isPeek ? 'true' : 'false';
        hudRefs.pinBtn.setAttribute('aria-pressed', isPinned ? 'true' : 'false');
        hudRefs.pinBtn.dataset.active = isPinned ? 'true' : 'false';
        return;
      }
      const entries = current && !current.dead && current.videoEntries?.length ? current.videoEntries : [];
      const activeEntry = getActiveTarget();
      if (!activeEntry?.video) return;
      attachHudVideo(activeEntry.video);
      syncTargetPills(entries, activeEntry);

      const v = activeEntry.video;
      const title = activeEntry.item?.label || activeEntry.item?.fileName || activeEntry.label || '视频壁纸';
      hudRefs.title.textContent = title;
      hudRefs.title.setAttribute('title', title);
      if (hudRefs.hint) hudRefs.hint.textContent = 'Ctrl+Alt 唤出 / ←→快进 / 空格暂停 / M静音';

      const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
      const cur = Number.isFinite(v.currentTime) && v.currentTime >= 0 ? v.currentTime : 0;
      const forceHours = dur >= 3600;
      if (!isSeekDragging) {
        const ratio = dur > 0 ? clamp(cur / dur, 0, 1, 0) : 0;
        const pctStr = `${(ratio * 100).toFixed(2)}%`;
        hudRefs.seek.value = String(Math.round(ratio * 1000));
        hudRefs.seek.style.setProperty('--agy-wp-hud-pct', pctStr);
        if (hudRefs.seekFill) hudRefs.seekFill.style.width = pctStr;
        hudRefs.time.textContent = dur > 0
          ? `${formatTimecode(cur, forceHours)} / ${formatTimecode(dur, forceHours)}`
          : `${formatTimecode(cur)} / --:--`;
      }

      const pausedNow = Boolean(v.paused || isPaused());
      hudRefs.playBtn.textContent = pausedNow ? '▶ 播放' : '⏸ 暂停';
      hudRefs.playBtn.setAttribute('aria-pressed', pausedNow ? 'false' : 'true');

      const mutedNow = Boolean(v.muted);
      const vol = Number.isFinite(v.volume) ? clamp(v.volume, 0, 1, 0.7) : resolveVolume(state.volume);
      const displayVolPct = mutedNow ? 0 : Math.round(vol * 100);
      hudRefs.muteBtn.textContent = mutedNow || vol === 0 ? '🔇' : '🔊';
      hudRefs.muteBtn.setAttribute('aria-pressed', mutedNow ? 'true' : 'false');
      hudRefs.muteBtn.setAttribute('aria-label', mutedNow ? '取消静音' : '静音');
      hudRefs.volume.value = String(displayVolPct);
      hudRefs.volume.style.setProperty('--agy-wp-hud-vol-pct', `${displayVolPct}%`);
      if (hudRefs.volFill) hudRefs.volFill.style.width = `${displayVolPct}%`;
      if (hudRefs.volVal) hudRefs.volVal.textContent = mutedNow || vol === 0 ? '静音' : `${displayVolPct}%`;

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
      syncHudView();
      startSyncLoop();
      return true;
    }

    function hideHud({ unpin = false, clearPeek = true } = {}) {
      clearHideTimer();
      stopSyncLoop();
      if (unpin) isPinned = false;
      if (clearPeek) setPeekMode(false);
      hudOpen = false;
      if (hudEl) {
        hudEl.dataset.open = 'false';
        hudEl.setAttribute('data-open', 'false');
        hudEl.setAttribute('aria-hidden', 'true');
      }
      if (hudRefs?.pinBtn) {
        hudRefs.pinBtn.setAttribute('aria-pressed', isPinned ? 'true' : 'false');
        hudRefs.pinBtn.dataset.active = isPinned ? 'true' : 'false';
      }
    }

    function seekBy(deltaSec) {
      const entry = getActiveTarget();
      if (!entry?.video) return;
      const v = entry.video;
      const cur = Number.isFinite(v.currentTime) ? v.currentTime : 0;
      const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : Infinity;
      const next = Math.max(0, Math.min(dur, cur + deltaSec));
      try { v.currentTime = next; } catch { /* ignore */ }
      syncHudView();
    }

    function togglePlayPause() {
      const entry = getActiveTarget();
      if (!entry?.video) return;
      const currentlyPaused = Boolean(entry.video.paused || isPaused());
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
        state = { ...state, paused: true };
        updateScene(current);
        emitControlChange({ paused: true });
      }
      syncHudView();
    }

    function toggleMute() {
      const entry = getActiveTarget();
      if (!entry?.video) return;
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
    }

    function setVolume(rawVal, { autoUnmute = true } = {}) {
      const vol = Math.round(clamp(rawVal, 0, 1, 0.7) * 100) / 100;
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
      const base = Number.isFinite(entry?.video?.volume) ? entry.video.volume : resolveVolume(state.volume);
      setVolume(base + delta, { autoUnmute: delta > 0 });
    }

    function cyclePlaybackRate() {
      const entry = getActiveTarget();
      if (!entry?.video) return;
      const cur = clamp(entry.video.playbackRate || state.playbackRate, 0.25, 2, 1);
      const nextRate = PLAYBACK_RATES.find(r => r > cur + 0.01) ?? PLAYBACK_RATES[0];
      state = { ...state, playbackRate: nextRate };
      updateScene(current);
      emitControlChange({ playbackRate: nextRate });
      syncHudView();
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

    function onHudKeyDown(e) {
      if (!e || e === lastKeyDownEvent) return;
      lastKeyDownEvent = e;
      Promise.resolve().then(() => { if (lastKeyDownEvent === e) lastKeyDownEvent = null; });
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
      if (editable && !isCtrlAltChord) return;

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
            if (getLiveVideos().length) {
              e.preventDefault?.();
              seekBy(e.shiftKey ? 30 : 10);
            }
            return;
          }
          if (matchedAction === 'seekBackward') {
            if (getLiveVideos().length) {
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

      if (isCtrlAltChord && state.enabled && getLiveVideos().length) {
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
      hudEl.setAttribute('aria-label', '视频壁纸控制条');
      hudEl.setAttribute('aria-hidden', 'true');

      // Row 1: Header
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

      const headRight = make('div', 'agy-wp-hud-head-right');
      const time = make('span', 'agy-wp-hud-time');
      time.textContent = '00:00 / --:--';
      const peekBtn = makeHudButton('👁 透视', 'peek');
      peekBtn.setAttribute('aria-pressed', 'false');
      peekBtn.setAttribute('title', '透视观影模式（淡化界面，按 Esc 恢复）');
      const pinBtn = makeHudButton('📌 固定', 'pin');
      pinBtn.setAttribute('aria-pressed', 'false');
      pinBtn.setAttribute('title', '固定控制条 (Ctrl+Alt+P)');
      const closeBtn = makeHudButton('✕', 'close', 'agy-wp-hud-btn-icon');
      closeBtn.setAttribute('aria-label', '关闭视频控制条');
      headRight.appendChild(time);
      headRight.appendChild(peekBtn);
      headRight.appendChild(pinBtn);
      headRight.appendChild(closeBtn);
      header.appendChild(headLeft);
      header.appendChild(headRight);

      // Row 2: Seek progress bar
      const progressRow = make('div', 'agy-wp-hud-progress agy-wp-hud-video-only');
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
      seek.setAttribute('aria-label', '播放进度');
      seekWrap.appendChild(seekRail);
      seekWrap.appendChild(seek);
      progressRow.appendChild(seekWrap);

      // Row 3: Controls
      const controls = make('div', 'agy-wp-hud-controls agy-wp-hud-video-only');
      const transportGroup = make('div', 'agy-wp-hud-group');
      const seekBack30Btn = makeHudButton('⏪ -30s', 'seek-back-30');
      const seekBack10Btn = makeHudButton('⏪ -10s', 'seek-back-10');
      const playBtn = makeHudButton('⏸ 暂停', 'toggle-play', 'agy-wp-hud-btn-primary');
      const seekFwd10Btn = makeHudButton('⏩ +10s', 'seek-fwd-10');
      const seekFwd30Btn = makeHudButton('⏩ +30s', 'seek-fwd-30');
      transportGroup.appendChild(seekBack30Btn);
      transportGroup.appendChild(seekBack10Btn);
      transportGroup.appendChild(playBtn);
      transportGroup.appendChild(seekFwd10Btn);
      transportGroup.appendChild(seekFwd30Btn);

      const audioGroup = make('div', 'agy-wp-hud-group');
      const muteBtn = makeHudButton('🔇', 'toggle-mute', 'agy-wp-hud-btn-icon');
      muteBtn.setAttribute('aria-pressed', 'true');
      muteBtn.setAttribute('aria-label', '取消静音');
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
      volSlider.setAttribute('aria-label', '音量');
      volWrap.appendChild(volRail);
      volWrap.appendChild(volSlider);
      const volVal = make('span', 'agy-wp-hud-vol-val');
      volVal.textContent = initVolPct === 0 ? '静音' : `${initVolPct}%`;
      const rateBtn = makeHudButton('1.0x', 'cycle-rate');
      rateBtn.setAttribute('title', '切换播放倍速');
      audioGroup.appendChild(muteBtn);
      audioGroup.appendChild(volWrap);
      audioGroup.appendChild(volVal);
      audioGroup.appendChild(rateBtn);

      controls.appendChild(transportGroup);
      controls.appendChild(audioGroup);

      // Web Mode Controls Row
      const webBar = make('div', 'agy-wp-hud-web-bar');
      const webLeft = make('div', 'agy-wp-hud-group');
      const webInteractBtn = makeHudButton('⛶ 原地全屏操控', 'web-interact', 'agy-wp-hud-btn-primary');
      webInteractBtn.setAttribute('aria-pressed', 'false');
      const webReloadBtn = makeHudButton('↻ 刷新', 'web-reload');
      const webSwitchBtn = makeHudButton('🎬 切回壁纸', 'toggle-mode');
      webLeft.appendChild(webInteractBtn);
      webLeft.appendChild(webReloadBtn);
      webLeft.appendChild(webSwitchBtn);
      webBar.appendChild(webLeft);

      const hint = make('div', 'agy-wp-hud-hint');
      hint.textContent = 'Ctrl+Alt 唤出 / ←→快进 / 空格暂停 / M静音';

      hudEl.appendChild(header);
      hudEl.appendChild(progressRow);
      hudEl.appendChild(controls);
      hudEl.appendChild(webBar);
      hudEl.appendChild(hint);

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
        hideHud({ unpin: true, clearPeek: true });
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
      const applySeekFromInput = () => {
        const entry = getActiveTarget();
        const v = entry?.video;
        const ratio = clamp(Number(seek.value) / 1000, 0, 1, 0);
        const pctStr = `${(ratio * 100).toFixed(2)}%`;
        seek.style.setProperty('--agy-wp-hud-pct', pctStr);
        seekFill.style.width = pctStr;
        if (!v) return;
        const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
        if (dur > 0) {
          const nextTime = ratio * dur;
          const forceHours = dur >= 3600;
          time.textContent = `${formatTimecode(nextTime, forceHours)} / ${formatTimecode(dur, forceHours)}`;
          try { v.currentTime = nextTime; } catch { /* ignore */ }
        }
      };
      seek.addEventListener('pointerdown', startSeekDrag);
      seek.addEventListener('mousedown', startSeekDrag);
      seek.addEventListener('input', applySeekFromInput);
      seek.addEventListener('change', applySeekFromInput);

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
        time,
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
        hint
      };

      doc.body.appendChild(hudEl);
      attachHudListeners();
    }

    function unmountHud() {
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
      root.style.setProperty('--agy-wp-dim', String(clamp(state.dimOpacity, 0, 0.85, 0.35)));
      root.style.setProperty('--agy-wp-blur', `${clamp(state.blurPx, 0, 24, 0)}px`);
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
      setWebInteractive(false);
      unmountHud();
      destroy(pending);
      destroy(current);
      pending = null;
      current = null;
      root?.remove();
      style?.remove();
      root = null;
      style = null;
      if (doc?.documentElement?.dataset) {
        delete doc.documentElement.dataset.agyWallpaperEngine;
        delete doc.documentElement.dataset.agyWallpaperGlass;
        delete doc.documentElement.dataset.agyWpWebInteractive;
      }
      doc?.documentElement?.removeAttribute?.('data-agy-wp-web-interactive');
    }

    function newScene(key, layout, economyMode = false) {
      const ctl = new AbortController();
      const cls = layout.startsWith('triptych-') ? 'wp-scene wp-triptych' : 'wp-scene';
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

    function attachCanvasCompositor(scene, panel, video, tile) {
      // Keep the single decoder mounted cleanly so Chromium/Electron never stalls off-DOM video decoding.
      video.className = 'wp-decoder';
      scene.node.appendChild(video);

      const canvas = make('canvas');
      panel.appendChild(canvas);
      const ctx = canvas.getContext('2d');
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
            ctx.drawImage(video, x, 0, tw, h);
          }
        } else {
          const edges = [0, Math.floor(w / 3), Math.floor((w * 2) / 3), w];
          for (let i = 0; i < 3; i++) {
            const dx = edges[i];
            const dw = edges[i + 1] - dx;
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
        const minInterval = (1000 / activeBudget.fps) - 0.5;
        if (time - lastFrameTs >= minInterval) {
          if (paint()) lastFrameTs = time;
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

    async function populate(scene, active, plan, posterFallback = false) {
      const layout = scene.layout;
      if (posterFallback) {
        const url = await resolvePoster(scene, active);
        if (!url) throw new Error('No readable poster');
        addImage(scene.node, url);
        return;
      }

      const triptych = layout.startsWith('triptych-');
      const specs = triptych && !plan.compositor ? plan.panels : [{ item: active, posterOnly: false }];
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
        if (video) {
          const isMulti = layout === 'triptych-multi';
          loadedVideoEntries.push({
            key: isMulti ? `slot-${i}:${item.id}` : `main:${item.id}`,
            slotIndex: isMulti ? i : 0,
            label: isMulti ? (SLOT_LABELS[i] || `屏 ${i + 1}`) : (item.label || item.fileName || '视频壁纸'),
            video: el,
            item
          });
          scene.videos.push(el);
          el.dataset.wallpaperId = item.id;
          applyVideoSettings(el, null, scene);
        }

        if (plan?.compositor || (video && layout === 'tile-x')) {
          attachCanvasCompositor(scene, panel, el, layout === 'tile-x');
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
      updateScene(scene, true);
      syncHudLifecycle();
      for (const v of scene.videos) {
        v.addEventListener('error', () => {
          runtimeError(scene, new Error('Video playback stopped. Try another codec or use its poster.'));
        });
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
        const iframe = make('iframe', 'wp-web-frame');
        iframe.id = 'agy-wp-web-frame';
        iframe.setAttribute('id', 'agy-wp-web-frame');
        iframe.setAttribute('allow', 'autoplay; fullscreen; picture-in-picture; encrypted-media');
        iframe.setAttribute('allowfullscreen', '');
        iframe.allowFullscreen = true;
        const isKnownPlayer = ['bilibili', 'youtube', 'twitch'].includes(resolved.provider);
        const refPolicy = isKnownPlayer ? 'strict-origin' : 'no-referrer';
        iframe.setAttribute('referrerpolicy', refPolicy);
        iframe.referrerPolicy = refPolicy;
        const sandboxVal = isKnownPlayer
          ? 'allow-scripts allow-same-origin allow-forms allow-presentation'
          : 'allow-scripts allow-forms allow-presentation';
        iframe.setAttribute('sandbox', sandboxVal);
        iframe.src = resolved.url;
        panel.appendChild(iframe);
        scene.node.appendChild(panel);
        scene.webFrame = iframe;
        scene.stops.push(() => {
          try { iframe.src = 'about:blank'; } catch { /* ignore */ }
        });

        mount();
        tune();
        const old = current;
        root.replaceChildren(scene.node);
        current = scene;
        clearTimeout(scene.timer);
        destroy(old);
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
      if (webInteractive) setWebInteractive(false);
      const items = state.items || [];
      const slots = state.triptychSlots || [];
      const find = id => items.find(item => item.id === id);
      const selected = find(state.activeId);
      const center = find(slots[1]);
      const active = selected || (state.layoutMode === 'triptych-multi' && (center || find(slots[0]) || find(slots[2])));
      if (!state.enabled || !active || !doc?.body) {
        deactivate();
        emit('disabled', { layout: undefined, economyMode: false, canvasBudget: null });
        return Promise.resolve();
      }

      const layout = resolveEffectiveLayout(state, width(), height(), active);
      const plan = layout.startsWith('triptych-') ? computeTriptychPlan(state, active, layout) : null;
      const key = JSON.stringify([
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
          await populate(scene, active, plan);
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
      reloadWeb() {
        return reloadWeb();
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
      dispose() {
        if (disposed) return;
        disposed = true;
        isRecordingHotkey = false;
        hotkeysOverride = null;
        hudVolume = null;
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
