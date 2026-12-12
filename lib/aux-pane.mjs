/**
 * Right-side Aux Pane (`SIDECAR_UI_ENTRYPOINT_AUX_PANE`) status & quick-remote UI
 * for AGY Aurora.
 *
 * Served at `/aux` without `X-Frame-Options` so AGY Lab / Antigravity's native
 * right-hand plugin pane renders it smoothly, styled with host theme CSS
 * variables delivered via `/preload.js`.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveConfigDir } from './paths.mjs';

/**
 * Locate AGY Lab / Antigravity's `sidecar_sdk/preload.js` so the Aux Pane
 * receives live `theme-change` CSS tokens and forwards global modifier chords.
 */
export function findPreloadJs(env = process.env) {
  const configDir = resolveConfigDir({ env, exists: existsSync });
  const candidates = [
    env?.ANTIGRAVITY_APP_DATA_DIR && join(env.ANTIGRAVITY_APP_DATA_DIR, 'lib', 'node_modules', 'sidecar_sdk', 'preload.js'),
    join(configDir, 'agy-lab', 'lib', 'node_modules', 'sidecar_sdk', 'preload.js'),
    join(configDir, 'lib', 'node_modules', 'sidecar_sdk', 'preload.js')
  ].filter(Boolean);
  for (const file of candidates) {
    if (existsSync(file)) {
      try { return readFileSync(file, 'utf8'); } catch {}
    }
  }
  return '/* sidecar preload unavailable */\n';
}

function escapeHtml(raw) {
  return String(raw ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[ch]);
}

export function renderAuxPaneHtml({ version = '', language = 'zh-CN' } = {}) {
  const isEn = /^en\b/i.test(String(language || ''));
  const verText = escapeHtml(version || '1.2.15');
  const langAttr = isEn ? 'en' : 'zh-CN';
  const titleText = isEn ? 'AGY Aurora' : 'AGY 极光炫影';

  return `<!doctype html>
<html lang="${langAttr}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="referrer" content="no-referrer" />
  <title>${titleText}</title>
  <script src="/preload.js"></script>
  <style>
    :root {
      color-scheme: dark light;
      --au-accent: #9de5d2;
      --au-accent-ink: #0a1412;
      --au-ok: #34d399;
      --au-warn: #fbbf24;
      --au-muted: rgba(235, 238, 245, 0.62);
      --au-border: var(--border, rgba(255, 255, 255, 0.13));
      --au-card: var(--card, rgba(20, 20, 28, 0.42));
      --au-surface: rgba(255, 255, 255, 0.06);
      --au-surface-hi: rgba(255, 255, 255, 0.12);
    }
    * { box-sizing: border-box; }
    [hidden] { display: none !important; }
    html, body {
      margin: 0;
      padding: 0;
      min-height: 100%;
      background: transparent !important;
      color: var(--foreground, #f2f4f8);
      font: 13px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    .wrap {
      display: grid;
      gap: 10px;
      padding: 12px;
      max-width: 680px;
    }
    .card {
      border: 1px solid var(--au-border);
      background: var(--au-card);
      backdrop-filter: blur(16px) saturate(135%);
      -webkit-backdrop-filter: blur(16px) saturate(135%);
      border-radius: 12px;
      padding: 13px 14px;
      display: grid;
      gap: 10px;
    }
    .badge-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 12px;
      color: var(--au-muted);
    }
    .brand {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      font-weight: 600;
      color: var(--foreground, #f4f6fa);
    }
    .dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: var(--au-ok);
      box-shadow: 0 0 8px rgba(52, 211, 153, 0.65);
      flex: none;
    }
    .dot[data-tone="warn"] {
      background: var(--au-warn);
      box-shadow: 0 0 8px rgba(251, 191, 36, 0.55);
    }
    .dot[data-tone="off"] {
      background: rgba(148, 163, 184, 0.65);
      box-shadow: none;
    }
    .title {
      margin: 0;
      font-size: 15px;
      font-weight: 700;
      letter-spacing: 0.01em;
    }
    .desc {
      margin: 0;
      font-size: 12.5px;
      color: var(--au-muted);
      line-height: 1.55;
    }
    .now-box {
      border: 1px solid rgba(255, 255, 255, 0.09);
      background: rgba(0, 0, 0, 0.18);
      border-radius: 9px;
      padding: 9px 11px;
      display: grid;
      gap: 3px;
    }
    .now-kicker {
      font-size: 11px;
      color: var(--au-accent);
      font-weight: 600;
      letter-spacing: 0.02em;
    }
    .now-title {
      font-size: 13px;
      font-weight: 600;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .now-meta {
      font-size: 11.5px;
      color: var(--au-muted);
    }
    .btn-row {
      display: flex;
      flex-wrap: wrap;
      gap: 7px;
      align-items: center;
    }
    button {
      appearance: none;
      border: 1px solid var(--au-border);
      background: var(--au-surface);
      color: inherit;
      font: inherit;
      font-size: 12px;
      font-weight: 500;
      padding: 6px 11px;
      border-radius: 8px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 5px;
      transition: background 120ms ease, border-color 120ms ease, transform 80ms ease;
    }
    button:hover:not(:disabled) {
      background: var(--au-surface-hi);
      border-color: rgba(255, 255, 255, 0.24);
    }
    button:active:not(:disabled) { transform: scale(0.98); }
    button:disabled { opacity: 0.45; cursor: not-allowed; }
    button.primary {
      background: var(--au-accent);
      color: var(--au-accent-ink);
      border-color: transparent;
      font-weight: 600;
    }
    button.primary:hover:not(:disabled) {
      filter: brightness(1.06);
      background: var(--au-accent);
    }
    button[aria-pressed="true"] {
      border-color: rgba(157, 229, 210, 0.55);
      background: rgba(157, 229, 210, 0.16);
      color: #d7fbf1;
    }
    .section-title {
      font-size: 11.5px;
      font-weight: 700;
      color: var(--au-accent);
      letter-spacing: 0.04em;
      text-transform: uppercase;
    }
    .sliders {
      display: grid;
      gap: 7px;
    }
    .kbd-hint {
      display: grid;
      gap: 6px;
      border: 1px dashed rgba(157, 229, 210, 0.28);
      background: rgba(157, 229, 210, 0.07);
      border-radius: 9px;
      padding: 8px 11px;
      font-size: 11.5px;
      color: var(--au-muted);
    }
    .kbd-hint .kbd-title {
      font-weight: 600;
      color: var(--au-accent);
      font-size: 11.5px;
    }
    .kbd-keys {
      display: flex;
      flex-wrap: wrap;
      gap: 6px 12px;
      align-items: center;
    }
    .kbd-keys span {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      white-space: nowrap;
    }
    .kbd-keys kbd {
      font-family: ui-monospace, Consolas, monospace;
      font-size: 11px;
      padding: 1px 5px;
      border-radius: 5px;
      background: rgba(255, 255, 255, 0.1);
      border: 1px solid rgba(255, 255, 255, 0.16);
    }
    .slider-row {
      display: grid;
      grid-template-columns: 74px minmax(0, 1fr) 40px;
      gap: 8px;
      align-items: center;
      background: rgba(255, 255, 255, 0.04);
      border: 1px solid rgba(255, 255, 255, 0.07);
      border-radius: 8px;
      padding: 6px 10px;
      font-size: 12px;
    }
    .slider-row input[type="range"] {
      width: 100%;
      accent-color: var(--au-accent);
      margin: 0;
      cursor: pointer;
    }
    .slider-row output {
      text-align: right;
      font-variant-numeric: tabular-nums;
      color: var(--au-muted);
      font-size: 11.5px;
    }
    .toggle-box {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      border: 1px solid rgba(255, 255, 255, 0.09);
      background: rgba(255, 255, 255, 0.03);
      border-radius: 9px;
      padding: 9px 11px;
      cursor: pointer;
    }
    .toggle-copy {
      display: grid;
      gap: 2px;
    }
    .toggle-copy strong { font-size: 12.5px; font-weight: 600; }
    .toggle-copy span { font-size: 11.5px; color: var(--au-muted); }
    .toggle-box input[type="checkbox"] {
      width: 16px;
      height: 16px;
      accent-color: var(--au-accent);
      cursor: pointer;
      flex: none;
    }
    .hotkeys {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(145px, 1fr));
      gap: 6px;
    }
    .hk {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      padding: 5px 8px;
      border-radius: 7px;
      background: rgba(255, 255, 255, 0.04);
      border: 1px solid rgba(255, 255, 255, 0.07);
      font-size: 11.5px;
    }
    .hk kbd {
      font-family: ui-monospace, Consolas, monospace;
      font-size: 11px;
      padding: 1px 5px;
      border-radius: 5px;
      background: rgba(255, 255, 255, 0.09);
      border: 1px solid rgba(255, 255, 255, 0.14);
      white-space: nowrap;
    }
    .foot {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
      font-size: 11.5px;
      color: var(--au-muted);
    }
    .foot a {
      color: var(--au-accent);
      text-decoration: none;
    }
    .foot a:hover { text-decoration: underline; }
    .msg {
      font-size: 11.5px;
      color: var(--au-accent);
      min-height: 1.2em;
    }
    .msg[data-err="1"] { color: #fca5a5; }
  </style>
</head>
<body>
  <main class="wrap">
    <section class="card">
      <div class="badge-row">
        <span class="brand"><span class="dot" id="au-dot"></span><span>AGY 极光炫影 ${verText}</span></span>
        <span id="au-bridge-tag">检查中…</span>
      </div>
      <h1 class="title" id="au-title">极光炫影运行正常</h1>
      <p class="desc" id="au-desc">整窗动态壁纸、内置浏览器横屏播放、Ctrl+Alt 悬浮影院播放器与左侧栏「AGY 极光炫影」面板均已启用。</p>

      <div class="now-box">
        <span class="now-kicker" id="au-mode-label">正在读取状态…</span>
        <div class="now-title" id="au-now-title">—</div>
        <div class="now-meta" id="au-now-meta"></div>
      </div>

      <div class="btn-row">
        <button type="button" class="primary" id="btn-open-studio">✦ 打开极光面板 (Alt+A)</button>
        <button type="button" id="btn-refresh">↻ 刷新状态</button>
      </div>
    </section>

    <section class="card">
      <div class="section-title">快捷遥控</div>
      <div class="btn-row">
        <button type="button" id="btn-enabled">● 已开启</button>
        <button type="button" id="btn-pause">⏸ 暂停</button>
        <button type="button" id="btn-mute">🔊 声音</button>
        <button type="button" id="btn-prev">⏮ 上一张</button>
        <button type="button" id="btn-next">⏭ 下一张</button>
        <button type="button" id="btn-mode">🌐 切到网页</button>
      </div>

      <div class="kbd-hint">
        <span class="kbd-title">键盘遥控（点击本面板任意空白处后生效）</span>
        <div class="kbd-keys">
          <span><kbd>空格</kbd> 暂停 / 播放</span>
          <span><kbd>←</kbd> 快退 5 秒</span>
          <span><kbd>→</kbd> 快进 5 秒</span>
          <span><kbd>Shift</kbd>+<kbd>←/→</kbd> 快退 / 快进 30 秒</span>
        </div>
      </div>

      <div class="sliders">
        <label class="slider-row">
          <span>背景遮光</span>
          <input type="range" id="rng-dim" min="0" max="85" step="1" value="35" />
          <output id="out-dim">35%</output>
        </label>
        <label class="slider-row">
          <span>背景模糊</span>
          <input type="range" id="rng-blur" min="0" max="24" step="1" value="0" />
          <output id="out-blur">0px</output>
        </label>
      </div>

      <label class="toggle-box">
        <span class="toggle-copy">
          <strong>磨砂玻璃外壳</strong>
          <span>让主窗口与侧边栏保持透明毛玻璃，背景动态画面自然透出。</span>
        </span>
        <input type="checkbox" id="chk-glass" checked />
      </label>

      <div class="msg" id="au-msg" role="status"></div>
    </section>

    <section class="card">
      <div class="section-title">快捷键速查</div>
      <div class="hotkeys" id="au-hotkeys"></div>
      <div class="foot">
        <span>按住 <kbd>Ctrl+Alt</kbd> 随时唤出影院进度条</span>
        <a href="https://github.com/LeonMinGod/agy-aurora" target="_blank" rel="noopener noreferrer">GitHub 开源仓库 ↗</a>
      </div>
    </section>
  </main>

  <script>
  (() => {
    'use strict';
    const params = new URLSearchParams(window.location.search);
    const token = (params.get('token') || '').trim();
    const $ = id => document.getElementById(id);

    const els = {
      dot: $('au-dot'),
      bridgeTag: $('au-bridge-tag'),
      title: $('au-title'),
      desc: $('au-desc'),
      modeLabel: $('au-mode-label'),
      nowTitle: $('au-now-title'),
      nowMeta: $('au-now-meta'),
      openStudio: $('btn-open-studio'),
      refresh: $('btn-refresh'),
      enabled: $('btn-enabled'),
      pause: $('btn-pause'),
      mute: $('btn-mute'),
      prev: $('btn-prev'),
      next: $('btn-next'),
      mode: $('btn-mode'),
      dim: $('rng-dim'),
      dimOut: $('out-dim'),
      blur: $('rng-blur'),
      blurOut: $('out-blur'),
      glass: $('chk-glass'),
      hotkeys: $('au-hotkeys'),
      msg: $('au-msg')
    };

    let state = null;
    let statusInfo = null;
    let sliderTimer = null;

    function showMsg(text, isErr = false) {
      els.msg.textContent = text || '';
      els.msg.dataset.err = isErr ? '1' : '0';
    }

    async function api(path, method = 'GET', body) {
      const headers = {};
      if (token) {
        headers['x-sidecar-token'] = token;
        headers['x-agy-sidecar-token'] = token;
      }
      if (body !== undefined) headers['content-type'] = 'application/json';
      const res = await fetch(path, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        cache: 'no-store'
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
      return data;
    }

    function renderHotkeys(hk = {}) {
      const rows = [
        ['极光面板', hk.togglePanel || 'Alt+A'],
        ['透视观影', hk.togglePeek || 'Alt+V'],
        ['网页交互', hk.toggleWebInteract || 'Alt+W'],
        ['壁纸/网页', hk.toggleMode || 'Alt+B'],
        ['影院固定', hk.toggleHud || 'Ctrl+Alt+P'],
        ['背景开关', hk.toggleStop || 'Alt+9']
      ];
      els.hotkeys.replaceChildren(...rows.map(([label, key]) => {
        const div = document.createElement('div');
        div.className = 'hk';
        const span = document.createElement('span');
        span.textContent = label;
        const kbd = document.createElement('kbd');
        kbd.textContent = key || '未绑定';
        div.append(span, kbd);
        return div;
      }));
    }

    function render() {
      const st = state || {};
      const info = statusInfo || {};
      const enabled = Boolean(st.enabled);
      const webMode = st.backdropMode === 'web';
      const items = Array.isArray(st.items) ? st.items : [];
      const playlists = Array.isArray(st.playlists) ? st.playlists : [];
      const active = items.find(i => i && i.id === st.activeId) || null;
      const bridgeState = info.bridge?.state || '';
      const attached = bridgeState === 'attached';

      els.bridgeTag.textContent = attached
        ? '主窗口桥接已连接'
        : (info.windowBridgeEnabled ? '桥接就绪' : '独立模式');

      if (!enabled) {
        els.dot.dataset.tone = 'off';
        els.title.textContent = '动态背景当前已关闭';
        els.desc.textContent = '点击下方「已关闭」或按快捷键即可立即恢复动态壁纸 / 网页背景。';
      } else if (!webMode && st.paused) {
        els.dot.dataset.tone = 'warn';
        els.title.textContent = '动态壁纸已暂停';
        els.desc.textContent = '当前壁纸处于暂停状态，点击继续播放或打开完整面板切换素材。';
      } else {
        els.dot.dataset.tone = 'ok';
        els.title.textContent = '极光炫影运行正常';
        els.desc.textContent = '整窗动态壁纸、内置浏览器横屏播放、Ctrl+Alt 悬浮影院播放器与左侧栏入口均已启用。';
      }

      els.modeLabel.textContent = webMode ? '🌐 网页横屏模式' : '🎬 本地壁纸引擎';
      if (webMode) {
        let host = st.webUrl || '尚未打开网址';
        try { host = new URL(st.webUrl).hostname.replace(/^www\\./, '') + ' · ' + st.webUrl; } catch {}
        els.nowTitle.textContent = host;
        els.nowMeta.textContent = (st.webMuted ? '网页已静音' : '网页有声播放') + ' · 共收藏 ' + (st.webBookmarks?.length || 0) + ' 个书签';
      } else {
        els.nowTitle.textContent = active ? (active.label || active.fileName || '当前壁纸') : '尚未选择壁纸';
        const rotateText = st.autoRotateEnabled ? ('轮播开启 · 每 ' + Math.round((st.autoRotateIntervalSec || 300) / 60) + ' 分钟') : '轮播关闭';
        els.nowMeta.textContent = items.length + ' 个素材 · ' + playlists.length + ' 个播放列表 · ' + rotateText;
      }

      els.enabled.textContent = enabled ? '● 已开启' : '○ 已关闭';
      els.enabled.setAttribute('aria-pressed', String(enabled));

      els.pause.hidden = webMode;
      els.prev.hidden = webMode;
      els.next.hidden = webMode;
      els.pause.textContent = st.paused ? '▶ 继续' : '⏸ 暂停';
      els.pause.setAttribute('aria-pressed', String(Boolean(st.paused)));

      const mutedNow = webMode ? Boolean(st.webMuted) : st.muted !== false;
      els.mute.textContent = mutedNow ? '🔇 已静音' : '🔊 有声';
      els.mute.setAttribute('aria-pressed', String(!mutedNow));

      els.mode.textContent = webMode ? '🎬 切回壁纸' : '🌐 切到网页';

      const dimPct = Math.round(Math.max(0, Math.min(0.85, Number(st.dimOpacity ?? 0.35))) * 100);
      const blurPx = Math.round(Math.max(0, Math.min(24, Number(st.blurPx ?? 0))));
      els.dim.value = String(dimPct);
      els.dimOut.textContent = dimPct + '%';
      els.blur.value = String(blurPx);
      els.blurOut.textContent = blurPx + 'px';
      els.glass.checked = st.glassShell !== false;

      const panelKey = st.hotkeys?.togglePanel || 'Alt+A';
      els.openStudio.textContent = '✦ 打开极光面板 (' + panelKey + ')';
      renderHotkeys(st.hotkeys || {});
    }

    async function loadAll() {
      try {
        const [st, info] = await Promise.all([
          api('/api/wallpaper/state'),
          api('/api/aurora/status').catch(() => null)
        ]);
        state = st;
        statusInfo = info;
        render();
        showMsg('');
      } catch (err) {
        showMsg('读取状态失败：' + (err?.message || err), true);
      }
    }

    async function patchConfig(patch) {
      try {
        state = await api('/api/wallpaper/config', 'POST', { patch });
        render();
        showMsg('');
      } catch (err) {
        showMsg('操作失败：' + (err?.message || err), true);
      }
    }

    function schedulePatch(patch) {
      if (sliderTimer) clearTimeout(sliderTimer);
      sliderTimer = setTimeout(() => {
        sliderTimer = null;
        void patchConfig(patch);
      }, 90);
    }

    /**
     * Keys that keep a native meaning inside the pane. Buttons are deliberately NOT
     * listed: after clicking any control the button keeps focus, and blocking Space
     * there is exactly why the remote seemed dead. Native button activation is
     * suppressed explicitly instead.
     */
    function isNativeKeyTarget(el) {
      if (!el) return false;
      const tag = String(el.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
      return el.isContentEditable === true;
    }

    function isButtonTarget(el) {
      return String(el?.tagName || '').toUpperCase() === 'BUTTON';
    }

    async function remote(action, seconds) {
      const amount = Number(seconds) > 0 ? Number(seconds) : 5;
      const label = action === 'togglePlay'
        ? '已切换暂停 / 播放'
        : (action === 'seekForward' ? '快进 ' + amount + ' 秒' : '快退 ' + amount + ' 秒');
      try {
        const res = await api('/api/aurora/remote', 'POST', { action, seconds });
        if (res?.applied === false) {
          showMsg('主窗口桥接未连接：请重启 AGY Lab 后再试', true);
          return;
        }
        showMsg(label);
        setTimeout(() => { void loadAll(); }, 260);
      } catch (err) {
        showMsg('遥控失败：' + (err?.message || err), true);
      }
    }

    window.addEventListener('keydown', event => {
      if (!event || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      // Let sliders/inputs/buttons keep their native Space and arrow behaviour.
      if (isNativeKeyTarget(event.target)) return;
      const code = event.code || '';
      const key = event.key || '';
      if (code === 'Space' || key === ' ' || key === 'Spacebar') {
        event.preventDefault();
        // A focused button would otherwise be re-activated by this very space.
        if (isButtonTarget(event.target)) event.target.blur?.();
        void remote('togglePlay');
        return;
      }
      if (code === 'ArrowRight' || key === 'ArrowRight') {
        event.preventDefault();
        void remote('seekForward', event.shiftKey ? 30 : 5);
        return;
      }
      if (code === 'ArrowLeft' || key === 'ArrowLeft') {
        event.preventDefault();
        void remote('seekBackward', event.shiftKey ? 30 : 5);
      }
    }, true);

    els.openStudio.addEventListener('click', async () => {
      try {
        const res = await api('/api/aurora/open-studio', 'POST', {});
        showMsg(res?.opened ? '已在主窗口打开极光面板' : '请点击左侧栏「AGY 极光炫影」或按 Alt+A 打开面板');
      } catch (err) {
        showMsg('打开面板失败：' + (err?.message || err), true);
      }
    });
    els.refresh.addEventListener('click', () => void loadAll());
    els.enabled.addEventListener('click', () => void patchConfig({ enabled: !state?.enabled }));
    els.pause.addEventListener('click', () => void patchConfig({ paused: !state?.paused }));
    els.mute.addEventListener('click', () => {
      if (state?.backdropMode === 'web') void patchConfig({ webMuted: !state?.webMuted });
      else void patchConfig({ muted: state?.muted === false });
    });
    els.prev.addEventListener('click', async () => {
      try { state = await api('/api/wallpaper/step', 'POST', { direction: 'prev' }); render(); }
      catch (err) { showMsg('切换失败：' + (err?.message || err), true); }
    });
    els.next.addEventListener('click', async () => {
      try { state = await api('/api/wallpaper/step', 'POST', { direction: 'next' }); render(); }
      catch (err) { showMsg('切换失败：' + (err?.message || err), true); }
    });
    els.mode.addEventListener('click', async () => {
      const nextMode = state?.backdropMode === 'web' ? 'wallpaper' : 'web';
      try { state = await api('/api/wallpaper/web', 'POST', { action: 'setMode', mode: nextMode }); render(); }
      catch (err) { showMsg('切换模式失败：' + (err?.message || err), true); }
    });
    els.dim.addEventListener('input', () => {
      const v = Number(els.dim.value) || 0;
      els.dimOut.textContent = v + '%';
      schedulePatch({ dimOpacity: v / 100 });
    });
    els.blur.addEventListener('input', () => {
      const v = Number(els.blur.value) || 0;
      els.blurOut.textContent = v + 'px';
      schedulePatch({ blurPx: v });
    });
    els.glass.addEventListener('change', () => void patchConfig({ glassShell: els.glass.checked }));

    window.addEventListener('focus', () => void loadAll());
    document.addEventListener('visibilitychange', () => { if (!document.hidden) void loadAll(); });

    void loadAll();
  })();
  </script>
</body>
</html>`;
}
