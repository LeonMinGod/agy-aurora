(() => {
  'use strict';

  const ACCEPT = 'image/*,video/mp4,video/webm,video/quicktime,video/x-matroska,.gif,.webp,.avif,.png,.jpg,.jpeg,.mp4,.webm,.mov,.m4v,.mkv';
  const LAYOUTS = [
    ['auto', '自动适配', 'Auto'],
    ['cover', '全屏铺满', 'Cover'],
    ['contain', '完整适应', 'Contain'],
    ['blur-wings', '柔光侧翼', 'Blur wings'],
    ['tile-x', '横向平铺', 'Tile across'],
    ['triptych-sync', '三屏同播', 'Synced triptych'],
    ['triptych-multi', '三屏混搭', 'Mixed triptych']
  ];
  const SLOT_LABELS = [['左', 'Left'], ['中', 'Center'], ['右', 'Right']];
  const HOTKEY_GROUPS = [
    ['播放控制', 'Playback', [
      ['togglePause', '暂停/继续壁纸', 'Pause / resume wallpaper'],
      ['toggleMute', '静音/取消静音', 'Mute / unmute'],
      ['nextWallpaper', '下一张壁纸', 'Next wallpaper'],
      ['prevWallpaper', '上一张壁纸', 'Previous wallpaper'],
      ['toggleStop', '开启/关闭壁纸引擎', 'Enable / disable engine'],
      ['seekForward', '快进 10 秒', 'Forward 10 seconds'],
      ['seekBackward', '快退 10 秒', 'Back 10 seconds']
    ]],
    ['窗口与模式', 'Window and mode', [
      ['togglePanel', '打开/关闭极光面板', 'Open / close Aurora panel'],
      ['toggleHud', '唤出/固定控制条', 'Show / pin controls'],
      ['togglePeek', '一键透视看片', 'Peek at backdrop'],
      ['toggleWebInteract', '网页原地全屏交互', 'Interact with web backdrop'],
      ['toggleMode', '切换壁纸/网页模式', 'Switch backdrop mode']
    ]]
  ];

  /**
   * Normalize the API root the Studio talks to.
   *
   * Two shapes are legal:
   *   * same-origin path (`/api/wallpaper`) — the standalone browser tab;
   *   * an explicit **loopback** absolute URL
   *     (`http://127.0.0.1:<port>/api/wallpaper`), used when the Studio UI is
   *     mounted natively inside the host window (`vscode-file://`), where a
   *     relative path would resolve against the app bundle instead.
   */
  function resolveApiRoot(apiBase) {
    const raw = typeof apiBase === 'string' ? apiBase.trim() : '';
    if (!raw) return { origin: '', base: '/api/wallpaper' };
    if (/^\/\//.test(raw)) throw new Error('Wallpaper API must not be protocol-relative');
    if (/(?:^|\/)\.\.?(?:\/|$)/.test(raw) || raw.includes('\\')) {
      throw new Error('Wallpaper API must not contain dot segments');
    }
    if (raw.startsWith('/')) {
      const path = raw.replace(/\/+$/, '');
      if (!/^\/(?!\/)[\w\-./]*$/.test(path)) {
        throw new Error('Wallpaper API must be a same-origin path');
      }
      return { origin: '', base: path || '/api/wallpaper' };
    }
    let parsed;
    try {
      parsed = new URL(raw);
    } catch {
      throw new Error('Wallpaper API must be a same-origin path or a loopback URL');
    }
    const host = parsed.hostname.toLowerCase();
    const loopback = parsed.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(host);
    if (!loopback || parsed.username || parsed.password) {
      throw new Error('Wallpaper API must be a same-origin path or a loopback URL');
    }
    const path = parsed.pathname.replace(/\/+$/, '') || '/api/wallpaper';
    if (!/^\/(?!\/)[\w\-./]*$/.test(path) || /(?:^|\/)\.\.?(?:\/|$)/.test(path)) {
      throw new Error('Wallpaper API must be a same-origin path or a loopback URL');
    }
    return { origin: parsed.origin, base: path };
  }

  /** Media/poster URLs from `/state` are root-relative: rebase them when remote. */
  function rebaseUrl(url, origin) {
    if (!origin || typeof url !== 'string' || !url) return url;
    if (/^(?:https?:|blob:|data:)/i.test(url)) return url;
    return url.charCodeAt(0) === 47 ? `${origin}${url}` : url;
  }

  function rebaseStateUrls(state, origin) {
    if (!origin || !state || typeof state !== 'object') return state;
    const fix = item => (item && typeof item === 'object'
      ? {
          ...item,
          mediaUrl: rebaseUrl(item.mediaUrl, origin),
          posterUrl: rebaseUrl(item.posterUrl, origin)
        }
      : item);
    const out = { ...state };
    if (Array.isArray(state.items)) out.items = state.items.map(fix);
    if (state.item) out.item = fix(state.item);
    return out;
  }

  // Serialize user gestures (especially relative swaps) and always publish persisted state.
  // Only the authenticated state endpoint guarantees scoped media URLs on every item.
  function createStudioController({
    apiBase = '/api/wallpaper',
    token = '',
    fetch: fetcher = globalThis.fetch,
    capturePoster = globalThis.__agyWallpaperEngine?.capturePosterFromMedia,
    onChange,
    onImportProgress
  } = {}) {
    const root = resolveApiRoot(apiBase);
    if (typeof fetcher !== 'function') throw new Error('Fetch implementation is required');
    const abort = new AbortController();
    let state = null;
    let tail = Promise.resolve();

    const queue = work => {
      const result = tail.then(() => {
        abort.signal.throwIfAborted();
        return work();
      });
      tail = result.catch(() => {});
      return result;
    };

    async function request(path, method = 'GET', body, extraHeaders = {}) {
      const binary = extraHeaders['content-type'] === 'application/octet-stream';
      const headers = {
        ...(token ? { 'x-agy-sidecar-token': token } : {}),
        ...(body !== undefined && !binary ? { 'content-type': 'application/json' } : {}),
        ...extraHeaders
      };
      const response = await fetcher(`${root.origin}${root.base}/${path}`, {
        method,
        mode: root.origin ? 'cors' : 'same-origin',
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
        signal: abort.signal,
        headers,
        ...(body === undefined ? {} : { body: binary ? body : JSON.stringify(body) })
      });
      let data;
      try { data = await response.json(); }
      catch { throw new Error(`Wallpaper API: HTTP ${response.status}`); }
      if (!response.ok || data?.ok === false) {
        throw new Error(data?.message || data?.error || `HTTP ${response.status}`);
      }
      return data;
    }

    async function publish(data) {
      if (!Array.isArray(data?.items) || !data.items.every(item => item && typeof item.mediaUrl === 'string' && item.mediaUrl.length > 0)) {
        data = await request('state');
      }
      if (!Array.isArray(data?.items)) throw new Error('Invalid wallpaper library');
      abort.signal.throwIfAborted();
      state = rebaseStateUrls(data, root.origin);
      onChange?.(state);
      return state;
    }

    const mutate = (path, payload, method = 'POST') => queue(async () => publish(await request(path, method, payload)));

    return {
      get state() { return state; },
      refresh: () => queue(async () => publish(await request('state'))),
      config: patch => mutate('config', { patch }),
      select: (id, slot) => mutate('select', slot === undefined ? { id } : { id, slot }),
      swapPrevious: () => mutate('swap-previous', {}),
      step: direction => mutate('step', { direction }),
      slots: payload => mutate('slots', payload),
      playlist: payload => mutate('playlist', payload),
      web: payload => mutate('web', payload),
      reorder: payload => mutate('reorder', payload),
      move: (id, delta) => queue(async () => {
        const items = state?.items || [];
        const i = items.findIndex(item => item.id === id);
        const neighbor = i < 0 ? null : items[i + delta];
        return neighbor ? publish(await request('reorder', 'POST', { idA: id, idB: neighbor.id })) : state;
      }),
      updateItem: (id, patch) => mutate(`item/${encodeURIComponent(id)}`, patch, 'PATCH'),
      remove: id => mutate(`item/${encodeURIComponent(id)}`, undefined, 'DELETE'),
      clearHistory: () => mutate('history/clear', {}),
      pickLocal: (opts = {}) => queue(async () => {
        const res = await request('pick-local', 'POST', opts);
        const next = Array.isArray(res?.state?.items) ? res.state : res;
        if (Array.isArray(next?.items)) await publish(next);
        else if (!res?.canceled) await publish(await request('state'));
        return res;
      }),
      linkLocal: (paths, opts = {}) => queue(async () => {
        const res = await request('link-local', 'POST', { paths, ...opts });
        const next = Array.isArray(res?.state?.items) ? res.state : res;
        if (Array.isArray(next?.items)) await publish(next);
        return res;
      }),
      importSteamWE: (opts = { includePlaylists: true }) => queue(async () => {
        const res = await request('import-steam-we', 'POST', opts);
        const next = Array.isArray(res?.state?.items) ? res.state : res;
        if (Array.isArray(next?.items)) await publish(next);
        else await publish(await request('state'));
        return res;
      }),
      importFiles: (files, opts = {}) => queue(async () => {
        const list = Array.from(files || []);
        const failures = [];
        let count = 0;
        const maxBytes = state?.stats?.maxSingleBytes ?? 256 * 1024 * 1024;
        for (const [i, file] of list.entries()) {
          abort.signal.throwIfAborted();
          onImportProgress?.({ file, index: i, total: list.length });
          const fileName = String(file?.name || `wallpaper-${i + 1}`);
          try {
            if (!file || !file.size || file.size > maxBytes) throw new Error('File size limit');
            const type = /^video\//.test(file.type || '') || /\.(mp4|m4v|mov|webm|mkv)$/i.test(fileName)
              ? 'video'
              : (file.type === 'image/gif' || /\.gif$/i.test(fileName) ? 'gif' : 'image');
            let meta;
            try { meta = await capturePoster?.(file, type); } catch { /* best effort */ }
            const activate = opts.activate !== undefined ? Boolean(opts.activate) : count === 0;
            const headers = {
              'content-type': 'application/octet-stream',
              'x-wp-filename': encodeURIComponent(fileName),
              'x-wp-label': encodeURIComponent(fileName),
              'x-wp-mime': file.type || 'application/octet-stream',
              'x-wp-width': String(meta?.width || 0),
              'x-wp-height': String(meta?.height || 0),
              'x-wp-duration': String(meta?.durationSec ?? meta?.duration ?? 0),
              'x-wp-activate': String(activate)
            };
            if (opts.slot !== undefined && opts.slot !== null && opts.slot !== '') {
              headers['x-wp-slot'] = String(opts.slot);
            }
            const result = await request('import', 'POST', file, headers);
            count++;
            const id = result.id || result.item?.id;
            if (id && /^data:image\/jpeg;base64,/i.test(meta?.posterDataUrl || '')) {
              try {
                await request(`poster/${encodeURIComponent(id)}`, 'POST', {
                  posterBase64: meta.posterDataUrl.split(',')[1]
                });
              } catch {
                abort.signal.throwIfAborted();
              }
            }
          } catch (error) {
            abort.signal.throwIfAborted();
            failures.push({ fileName, message: error?.message || 'Import failed' });
          }
        }
        if (list.length) await publish(await request('state'));
        return { count, failures };
      }),
      dispose: () => abort.abort()
    };
  }

  const STYLE = `
html:has(.wp-studio:not([data-agy-aurora-overlay=on])){min-height:100%;background:#0f1118}
body:has(.wp-studio:not([data-agy-aurora-overlay=on])){margin:0}
.wp-studio{font:13px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;color:#f4f2f7;color-scheme:dark;max-width:1320px;margin:0 auto;padding:16px 20px 32px;display:flex;flex-direction:column;gap:12px;min-height:100vh;--edge:rgba(255,255,255,.10);--edge-hi:rgba(255,255,255,.20);--glass:rgba(19,18,26,.68);--surface:rgba(28,26,38,.74);--surface-hi:rgba(40,37,54,.84);--muted:rgba(232,228,242,.66);--accent:#9de5d2;--accent-2:#b69cff;--accent-ink:#0f1e1b}
.wp-studio[data-glass=off] .wp-pane,.wp-studio[data-glass=off] .wp-topbar{background:#16151f;backdrop-filter:none}
.wp-studio *{box-sizing:border-box}
.wp-studio :focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.wp-studio [hidden]{display:none!important}
.wp-studio h1,.wp-studio h2,.wp-studio h3,.wp-studio p{margin:0}
.wp-studio h2{font-size:14px;font-weight:650;letter-spacing:-.01em}
.wp-studio h3{font-size:12.5px;font-weight:600;color:var(--muted)}
.wp-studio button,.wp-studio select,.wp-studio input[type=text]{font:inherit;color:inherit;max-width:100%}
.wp-studio button,.wp-studio select{background:rgba(255,255,255,.07);border:1px solid var(--edge);border-radius:8px;padding:5px 10px;cursor:pointer;transition:background-color 120ms ease,border-color 120ms ease,color 120ms ease,transform 80ms ease;white-space:nowrap}
.wp-studio select{padding-right:24px;background-color:rgba(20,18,28,.85)}
.wp-studio select option{background:#171622;color:#f4f2f7}
.wp-studio button:hover:not(:disabled),.wp-studio select:hover:not(:disabled){background:rgba(255,255,255,.13);border-color:var(--edge-hi)}
.wp-studio button:disabled{opacity:.42;cursor:not-allowed}
.wp-studio button.wp-ghost{background:transparent;border-color:transparent;padding:5px 8px}
.wp-studio button.wp-ghost:hover:not(:disabled){background:rgba(255,255,255,.09);border-color:transparent}
.wp-studio button.wp-icon{padding:5px 8px;min-width:30px;display:inline-flex;align-items:center;justify-content:center}
.wp-studio .wp-pill{border-radius:999px}
.wp-studio button[aria-pressed=true],.wp-studio button[aria-selected=true],.wp-studio button.wp-primary{color:var(--accent-ink);background:var(--accent);border-color:var(--accent);font-weight:600}
.wp-studio button.wp-primary:hover:not(:disabled){background:#b3f0e0;border-color:#b3f0e0}
.wp-studio button.wp-aurora-cta{color:#11131d;background:linear-gradient(125deg,#9de5d2 0%,#b8a4ff 55%,#ffb8ac 100%);border-color:transparent;font-weight:650;box-shadow:0 4px 16px rgba(157,229,210,.22)}
.wp-studio button.wp-aurora-cta:hover:not(:disabled){filter:brightness(1.06);transform:translateY(-1px)}
.wp-studio .wp-topbar{position:sticky;top:0;z-index:20;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:8px 14px;border:1px solid var(--edge);border-radius:14px;background:rgba(16,15,22,.78);backdrop-filter:blur(18px) saturate(140%);-webkit-backdrop-filter:blur(18px) saturate(140%);box-shadow:0 8px 28px rgba(0,0,0,.28)}
.wp-studio .wp-brand{display:inline-flex;align-items:center;gap:8px;font-size:14px;font-weight:700;letter-spacing:-.01em;color:#fff}
.wp-studio .wp-brand-dot{width:10px;height:10px;border-radius:999px;background:linear-gradient(135deg,#8ab4ff,#c58bff,#ffb5a7);box-shadow:0 0 10px rgba(182,156,255,.75)}
.wp-studio .wp-nav-tabs{display:inline-flex;align-items:center;gap:3px;padding:3px;border-radius:10px;background:rgba(255,255,255,.05);border:1px solid var(--edge)}
.wp-studio .wp-nav-tabs button{border:0;border-radius:7px;padding:5px 13px;background:transparent;color:var(--muted);font-weight:550;font-size:12.5px}
.wp-studio .wp-nav-tabs button:hover{color:#fff;background:rgba(255,255,255,.07)}
.wp-studio .wp-nav-tabs button[aria-selected=true]{color:var(--accent-ink);background:var(--accent);font-weight:650}
.wp-studio .wp-top-right,.wp-studio .wp-row,.wp-studio .wp-section-head{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.wp-studio .wp-section-head{justify-content:space-between;gap:10px}
.wp-studio .wp-pane{border:1px solid var(--edge);border-radius:14px;background:var(--glass);padding:12px 14px;backdrop-filter:blur(14px) saturate(130%);-webkit-backdrop-filter:blur(14px) saturate(130%)}
.wp-studio .wp-screen{display:flex;flex-direction:column;gap:12px;flex:1 1 auto;min-height:0}
.wp-studio .wp-seg{display:inline-flex;align-items:center;gap:2px;padding:2px;border-radius:9px;background:rgba(255,255,255,.04);border:1px solid var(--edge)}
.wp-studio .wp-seg button{border-color:transparent;background:transparent;padding:4px 8px;border-radius:7px;font-size:12.5px}
.wp-studio .wp-seg button:hover:not(:disabled){background:rgba(255,255,255,.10)}
.wp-studio .wp-seg button[aria-selected=true],.wp-studio .wp-seg button[aria-pressed=true]{background:var(--accent);color:var(--accent-ink)}
.wp-studio .wp-layout-field{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;color:var(--muted)}
.wp-studio .wp-layout-field select{color:#f4f2f7;font-weight:550;min-width:112px}
.wp-studio .wp-web-banner{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 12px;border-radius:10px;border:1px solid rgba(182,156,255,.35);background:rgba(182,156,255,.12);font-size:12.5px;color:#ece7ff}
.wp-studio .wp-note{font-size:12px;color:var(--muted)}
.wp-studio .wp-status:not(:empty){display:flex;align-items:center;justify-content:space-between;gap:10px;background:rgba(20,22,34,.90);border:1px solid var(--edge);border-left:3px solid var(--accent);padding:8px 12px;border-radius:9px;font-size:12.5px}
.wp-studio .wp-status[data-tone=error]{background:rgba(48,18,24,.92);border-color:rgba(248,113,113,.5);border-left-color:#f87171;color:#fee2e2}
.wp-studio .wp-status-close{border:0;background:transparent;color:inherit;padding:0 5px;font-size:15px;line-height:1;cursor:pointer;opacity:.75}
.wp-studio .wp-status-close:hover{opacity:1;background:rgba(255,255,255,.12)}
.wp-studio .wp-toast{position:fixed;top:16px;left:50%;transform:translateX(-50%);z-index:2147483647;max-width:min(540px,calc(100vw - 32px));pointer-events:auto;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:9px 14px;border-radius:11px;border:1px solid rgba(248,113,113,.55);background:rgba(36,16,20,.95);color:#fee2e2;box-shadow:0 12px 32px rgba(0,0,0,.48);backdrop-filter:blur(12px);font-size:12.5px}
.wp-studio .wp-toast[data-tone=ok]{border-color:rgba(52,211,153,.55);background:rgba(12,34,26,.95);color:#d1fae5}
.wp-studio .wp-filter-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding-bottom:10px;border-bottom:1px solid var(--edge)}
.wp-studio .wp-filter-bar>.wp-row:first-child{flex:1 1 320px;flex-wrap:nowrap}
.wp-studio .wp-search{flex:1 1 180px;min-width:140px;max-width:280px;background:rgba(12,11,18,.58);color:#f4f2f7;border:1px solid var(--edge);border-radius:8px;padding:5px 10px;font-size:12.5px}
.wp-studio .wp-search:focus{border-color:var(--accent);outline:none}
.wp-studio .wp-grid{display:grid;grid-template-columns:repeat(var(--wp-grid-cols,auto-fill),minmax(min(184px,100%),1fr));gap:10px;margin-top:12px}
.wp-studio .wp-card,.wp-studio .wp-slot{position:relative;background:var(--surface);border:1px solid var(--edge);border-radius:11px;overflow:hidden;min-width:0;transition:border-color 120ms ease,transform 120ms ease,box-shadow 120ms ease}
.wp-studio .wp-card:hover{border-color:var(--edge-hi);transform:translateY(-1px);box-shadow:0 8px 22px rgba(0,0,0,.28)}
.wp-studio .wp-card[data-active=true],.wp-studio .wp-card[data-in-slot=true]{border-color:var(--accent);box-shadow:0 0 0 1px color-mix(in srgb,var(--accent) 45%,transparent)}
.wp-studio .wp-pick{width:100%;padding:0;text-align:left;background:transparent;border:none;border-radius:0;display:block}
.wp-studio .wp-pick:hover{background:transparent}
.wp-studio .wp-thumb-wrap{position:relative;display:block;overflow:hidden;background:#1a1924}
.wp-studio .wp-thumb{height:110px;width:100%;object-fit:cover;display:block;background:#201f2c}
.wp-studio .wp-placeholder{display:grid;place-items:center;color:var(--muted);font-size:11px;letter-spacing:.08em}
.wp-studio .wp-thumb-tag{position:absolute;top:6px;left:6px;padding:1px 6px;border-radius:5px;font:700 10px/1.4 ui-monospace,monospace;background:rgba(12,12,18,.78);color:var(--accent);border:1px solid rgba(255,255,255,.12);pointer-events:none}
.wp-studio .wp-thumb-flags{position:absolute;left:6px;bottom:6px;display:inline-flex;gap:4px;pointer-events:none}
.wp-studio .wp-link-badge{padding:1px 6px;border-radius:999px;font-size:10px;font-weight:700;background:rgba(16,185,129,.88);color:#fff}
.wp-studio .wp-missing-badge{padding:1px 6px;border-radius:999px;font-size:10px;font-weight:700;background:rgba(220,38,38,.94);color:#fff}
.wp-studio .wp-slot-badge{position:absolute;bottom:6px;right:6px;padding:1px 7px;border-radius:999px;font-size:10.5px;font-weight:700;background:var(--accent);color:var(--accent-ink);pointer-events:none}
.wp-studio .wp-pl-check{position:absolute;top:6px;right:6px;z-index:3;width:24px;height:24px;padding:0;border-radius:7px;border:1.5px solid rgba(255,255,255,.62);background:rgba(14,13,20,.78);color:#fff;font-size:14px;font-weight:700;line-height:1;display:grid;place-items:center;box-shadow:0 2px 6px rgba(0,0,0,.35)}
.wp-studio .wp-pl-check:hover{border-color:var(--accent);background:rgba(25,40,36,.92);transform:scale(1.06)}
.wp-studio .wp-pl-check[aria-pressed=true]{background:var(--accent);border-color:var(--accent);color:var(--accent-ink)}
.wp-studio .wp-copy{display:grid;padding:7px 9px 4px;gap:2px}
.wp-studio .wp-name{font-size:12.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#f6f4fa}
.wp-studio .wp-meta{font-size:11px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wp-studio .wp-tools{display:flex;align-items:center;justify-content:space-between;gap:2px;padding:0 6px 6px;flex-wrap:nowrap;opacity:.5;transition:opacity 120ms ease}
.wp-studio .wp-card:hover .wp-tools,.wp-studio .wp-card:focus-within .wp-tools{opacity:1}
.wp-studio .wp-tools button{flex:1 1 0;min-width:0;font-size:12px;line-height:1.2;padding:3px 0;border-radius:6px;background:rgba(255,255,255,.05);border-color:transparent;color:var(--muted)}
.wp-studio .wp-tools button:hover:not(:disabled){color:#fff;background:rgba(255,255,255,.14)}
.wp-studio .wp-tools button[aria-pressed=true]{color:var(--accent-ink);background:var(--accent)}
.wp-studio .wp-pager{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-top:12px;padding-top:10px;border-top:1px solid var(--edge);font-size:12px;color:var(--muted)}
.wp-studio .wp-pl-dock{margin-top:12px;padding:10px 12px;border:1px solid var(--edge);border-radius:12px;background:rgba(14,13,20,.62);display:grid;gap:8px}
.wp-studio .wp-pl-strip{display:grid;grid-template-columns:repeat(auto-fill,minmax(108px,1fr));gap:8px;max-height:360px;overflow-y:auto;padding-right:2px}
.wp-studio .wp-pl-play{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:6px 0;border-top:1px solid var(--edge);border-bottom:1px solid var(--edge)}
.wp-studio .wp-pl-play .wp-field{padding:3px 8px}
.wp-studio .wp-pl-item{min-width:0;background:var(--surface);border:1px solid var(--edge);border-radius:8px;padding:4px;display:grid;gap:4px}
.wp-studio .wp-pl-item[data-active=true]{border-color:var(--accent)}
.wp-studio .wp-pl-item .wp-thumb{height:58px;border-radius:5px}
.wp-studio .wp-pl-item .wp-name{font-size:11px}
.wp-studio .wp-pl-ops{display:flex;gap:2px}
.wp-studio .wp-pl-ops button{flex:1;padding:1px 3px;font-size:10.5px}
.wp-studio .wp-pl-input{background:rgba(12,11,18,.78);color:#f4f2f7;border:1px solid var(--edge-hi);border-radius:8px;padding:5px 9px;min-width:170px}
.wp-studio .wp-slots{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-bottom:8px}
.wp-studio .wp-slot{display:flex;flex-direction:column;cursor:pointer}
.wp-studio .wp-slot[data-selected=true]{border-color:var(--accent);box-shadow:0 0 0 1px color-mix(in srgb,var(--accent) 45%,transparent);background:rgba(30,44,44,.75)}
.wp-studio .wp-slot .wp-thumb{height:64px}
.wp-studio .wp-slot-head{display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:12px}
.wp-studio .wp-slot-editing{padding:1px 6px;border-radius:999px;font-size:10px;font-weight:700;background:var(--accent);color:var(--accent-ink)}
.wp-studio .wp-slot-select{width:calc(100% - 14px);margin:0 7px 7px;padding:3px 6px;font-size:11.5px;min-width:0}
.wp-studio .wp-history{display:grid;gap:6px;padding:0;list-style:none;margin:10px 0}
.wp-studio .wp-history-btn{display:flex;align-items:center;gap:10px;text-align:left;width:100%;padding:6px 10px;background:var(--surface)}
.wp-studio .wp-history-btn .wp-thumb{width:54px;height:36px;border-radius:6px;flex:none}
.wp-studio .wp-history-meta{display:grid;min-width:0;flex:1}
.wp-studio .wp-empty{padding:24px 12px;text-align:center;color:var(--muted);font-size:13px}
.wp-studio[data-drag=true] .wp-lib-pane{border-color:var(--accent);box-shadow:inset 0 0 0 2px color-mix(in srgb,var(--accent) 45%,transparent)}
/* Built-in Browser Tab */
.wp-studio .wp-browser-pane{display:flex;flex-direction:column;gap:8px;flex:1 1 auto;min-height:0;padding:10px 12px}
.wp-studio .wp-browser-bar{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.wp-studio .wp-url{flex:1 1 260px;min-width:160px;max-width:none;border-radius:9px;padding:6px 12px;background:rgba(10,10,16,.72);border:1px solid var(--edge-hi);color:#fff;font-size:13px}
.wp-studio .wp-url:focus{border-color:var(--accent);outline:none}
.wp-studio .wp-browser-strip{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:2px 0;font-size:12px}
.wp-studio .wp-bookmark{display:inline-flex;align-items:center;gap:2px;max-width:100%}
.wp-studio .wp-bookmark button{padding:3px 7px;font-size:11.5px}
.wp-studio .wp-short{display:inline-block;max-width:min(190px,42vw);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wp-studio .wp-ext-link{color:var(--accent);text-decoration:none;font-size:12px;padding:3px 7px;border-radius:7px;border:1px solid var(--edge)}
.wp-studio .wp-ext-link:hover{background:rgba(255,255,255,.08)}
.wp-studio .wp-browser-stage{position:relative;flex:1 1 auto;min-height:460px;border-radius:12px;border:1px solid var(--edge);background:rgba(10,10,16,.55);display:grid;place-items:center;overflow:hidden}
.wp-studio .wp-browser-stage[data-live=true]{border-color:rgba(157,229,210,.28);background:rgba(8,8,14,.25)}
.wp-studio .wp-browser-empty{max-width:520px;padding:24px;text-align:center;display:grid;gap:12px;justify-items:center}
.wp-studio .wp-browser-empty-icon{font-size:34px;line-height:1}
.wp-studio .wp-browser-empty h2{font-size:16px;color:#fff}
.wp-studio .wp-browser-empty p{font-size:12.5px;color:var(--muted);line-height:1.6}
/* Settings & Hotkeys Tab */
.wp-studio .wp-settings-grid{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:12px;align-items:start}
@media(max-width:860px){.wp-studio .wp-settings-grid{grid-template-columns:1fr}}
.wp-studio .wp-settings-col{display:grid;gap:12px;min-width:0}
.wp-studio .wp-settings-card{display:grid;gap:12px}
.wp-studio .wp-settings-preview-stage{position:relative;aspect-ratio:16/9;width:100%;border-radius:11px;overflow:hidden;border:1px solid var(--edge-hi);background:#12131a;--wp-prev-dim:.35;--wp-prev-blur:0px;--wp-prev-pos:center}
.wp-studio .wp-preview-layer{position:absolute;inset:0;display:flex;filter:blur(var(--wp-prev-blur,0px));transform:scale(1.04);transition:filter 80ms ease}
.wp-studio .wp-preview-panel{position:relative;flex:1 1 0;min-width:0;overflow:hidden;background:linear-gradient(135deg,#252836,#151722)}
.wp-studio .wp-preview-img{display:block;width:100%;height:100%;object-fit:cover;object-position:var(--wp-prev-pos,center)}
.wp-studio .wp-preview-stage-contain .wp-preview-img{object-fit:contain}
.wp-studio .wp-preview-scrim{position:absolute;inset:0;background:rgba(0,0,0,var(--wp-prev-dim,.35));pointer-events:none;transition:background-color 60ms linear}
.wp-studio .wp-preview-mock{position:absolute;inset:10px;display:grid;grid-template-columns:76px minmax(0,1fr);gap:8px;pointer-events:none}
.wp-studio .wp-preview-mock-side,.wp-studio .wp-preview-mock-chat{border-radius:8px;border:1px solid rgba(255,255,255,.14);padding:8px;display:grid;align-content:start;gap:5px;transition:background-color 140ms ease,backdrop-filter 140ms ease}
.wp-studio .wp-settings-preview-stage[data-glass=on] .wp-preview-mock-side,.wp-studio .wp-settings-preview-stage[data-glass=on] .wp-preview-mock-chat{background:rgba(18,16,24,.46);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px)}
.wp-studio .wp-settings-preview-stage[data-glass=off] .wp-preview-mock-side,.wp-studio .wp-settings-preview-stage[data-glass=off] .wp-preview-mock-chat{background:rgba(20,20,26,.92);backdrop-filter:none}
.wp-studio .wp-preview-bar{height:6px;border-radius:999px;background:rgba(255,255,255,.28)}
.wp-studio .wp-preview-bar.sm{width:62%;background:rgba(255,255,255,.16)}
.wp-studio .wp-preview-bar.accent{width:46%;background:var(--accent);opacity:.85}
.wp-studio .wp-preview-meta{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:11.5px;color:var(--muted)}
.wp-studio[data-peek-preview=on]{background:transparent!important}
.wp-studio[data-peek-preview=on] .wp-pane,.wp-studio[data-peek-preview=on] .wp-topbar{opacity:.10;transition:opacity 140ms ease}
.wp-studio[data-peek-preview=on] .wp-preview-card{opacity:.95}
.wp-studio .wp-settings-group{display:grid;gap:7px}
.wp-studio .wp-settings-group-title{font-size:11.5px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--accent);padding-bottom:4px;border-bottom:1px solid var(--edge)}
.wp-studio .wp-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(210px,100%),1fr));gap:7px}
.wp-studio label,.wp-studio .wp-field{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.wp-studio .wp-field{justify-content:space-between;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.06);padding:6px 10px;border-radius:9px;font-size:12.5px}
.wp-studio input[type=checkbox],.wp-studio input[type=range]{accent-color:var(--accent)}
.wp-studio input[type=range]{width:92px}
.wp-studio .wp-field output{font-variant-numeric:tabular-nums;font-size:12px;color:var(--muted);min-width:34px;text-align:right}
.wp-studio .wp-hotkeys{display:grid;gap:6px}
.wp-studio .wp-hotkeys h3{margin-top:6px;color:var(--accent);font-size:12px}
.wp-studio .wp-binding{display:grid;grid-template-columns:minmax(0,1fr) minmax(112px,13em) auto;gap:6px;align-items:center}
.wp-studio .wp-binding input{width:100%;min-width:0;cursor:pointer;text-align:center;font-family:ui-monospace,Consolas,monospace;font-size:12px;padding:5px 8px}
.wp-studio .wp-binding input[aria-invalid=true]{outline:2px solid #f87171;border-color:#f87171}
.wp-studio .wp-hotkeys .wp-error{color:#fca5a5;min-height:1.3em;font-size:12px}
/* Overlay & Embed Overrides */
.wp-studio[data-agy-aurora-embed=true]{padding:8px 12px 24px}
.wp-studio[data-agy-aurora-overlay=on]{max-width:none;margin:0;padding:10px 14px 20px;min-height:100%;background:rgba(14,12,16,.34);border-radius:0;color:#f6f1ee;--edge:rgba(255,255,255,.11);--edge-hi:rgba(255,255,255,.22);--glass:rgba(17,15,23,.56);--surface:rgba(24,22,32,.66);--accent:#9de5d2}
.wp-studio[data-agy-aurora-overlay=on][data-view=web]{height:100%;overflow:hidden}
.wp-studio[data-agy-aurora-overlay=on][data-glass=off]{background:rgba(14,12,16,.84)}
.wp-studio[data-agy-aurora-overlay=on] .wp-pane{background:var(--glass);backdrop-filter:blur(14px) saturate(130%);-webkit-backdrop-filter:blur(14px) saturate(130%);box-shadow:0 10px 28px rgba(0,0,0,.26)}
.wp-studio[data-agy-aurora-overlay=on] .wp-close{display:inline-flex;align-items:center;gap:5px;border-radius:999px;padding:5px 12px;font-weight:600;border-color:rgba(255,255,255,.16);background:rgba(14,12,18,.58)}
.wp-studio[data-agy-aurora-overlay=on] .wp-close:hover{background:rgba(255,255,255,.14);border-color:rgba(255,255,255,.32)}
.wp-studio .wp-close{display:none}
`;

  const mounts = new WeakMap();

  function mount(container, options = {}) {
    if (!container?.ownerDocument) throw new TypeError('A Studio container is required');
    mounts.get(container)?.dispose();

    const doc = container.ownerDocument;
    const win = doc.defaultView || globalThis;
    const engineApi = options.engineApi || win?.__agyWallpaperEngine || globalThis.__agyWallpaperEngine;
    const fetcher = options.fetch || (typeof win?.fetch === 'function' ? win.fetch.bind(win) : globalThis.fetch);
    const capturePoster = options.capturePoster !== undefined
      ? options.capturePoster
      : engineApi?.capturePosterFromMedia;

    let zh = /^zh/i.test(options.locale || win?.navigator?.language || 'zh-CN');
    let activeNav = null; // 'wallpaper' | 'web' | 'settings'
    let libTab = 'library'; // 'library' | 'history'
    let targetSlot = 0;
    let searchQuery = '';
    let filterKind = 'all';
    let page = 1;
    let savingPlaylist = false;
    let renamingPlaylist = false;
    let playlistDraft = '';
    let webDraft = null;
    let recordingInput = null;
    let rotateTimer = null;
    let toastTimer = null;
    let volumeTimer = null;
    let pendingVolume = null;
    let panelVisible = true;
    let gridCols = 0;
    let rootResizeObserver = null;
    let stageResizeObserver = null;
    let observedStage = null;
    let dockRaf = null;
    let pointerDown = false;
    let deferredDrawState = null;
    let focusRefreshTimer = null;
    let deferredFlushTimer = null;
    let disposed = false;
    const tr = (cn, en) => (zh ? cn : en);

    const overlayMode = options.noBackdropEngine === true;
    const externalEngine = options.externalEngine || null;
    const onStateSync = typeof options.onStateSync === 'function' ? options.onStateSync : null;
    const onClose = typeof options.onClose === 'function' ? options.onClose : null;

    function controlEngine() {
      return (overlayMode ? externalEngine : null) || engine || externalEngine;
    }

    function notifyStateSync(state) {
      if (!onStateSync || disposed || !state) return;
      try { onStateSync(state); } catch {}
    }

    const GRID_ROWS_PER_PAGE = 3;
    function measureGridCols() {
      let avail = 0;
      const libPane = screen?.querySelector?.('.wp-lib-pane');
      const rect = (libPane && typeof libPane.getBoundingClientRect === 'function' ? libPane.getBoundingClientRect() : null)
        || (typeof root?.getBoundingClientRect === 'function' ? root.getBoundingClientRect() : null)
        || (typeof container?.getBoundingClientRect === 'function' ? container.getBoundingClientRect() : null);
      if (rect && Number.isFinite(rect.width) && rect.width > 120) {
        // Subtract pane horizontal padding (28px) plus root padding if measured from root/container.
        const pad = libPane && rect.width > 0 ? 30 : 58;
        avail = Math.max(0, rect.width - pad);
      } else if (Number.isFinite(win?.innerWidth) && win.innerWidth > 320) {
        const approxPanel = overlayMode ? Math.max(320, win.innerWidth - 270) : Math.min(1320, win.innerWidth);
        avail = Math.max(0, approxPanel - 68);
      }
      if (avail <= 0) return 6;
      return Math.max(2, Math.floor((avail + 10) / 194));
    }

    function syncGridCols({ redraw = false } = {}) {
      const next = measureGridCols();
      if (next !== gridCols) {
        gridCols = next;
        if (redraw && !disposed && controller.state && resolveActiveNav(controller.state) === 'wallpaper') {
          draw(controller.state);
        }
      }
      return gridCols;
    }

    function clearRotateTimer() {
      if (rotateTimer !== null) {
        const clearFn = typeof win?.clearTimeout === 'function' ? win.clearTimeout.bind(win) : clearTimeout;
        clearFn(rotateTimer);
        rotateTimer = null;
      }
    }

    function clearToastTimer() {
      if (toastTimer !== null) {
        const clearFn = typeof win?.clearTimeout === 'function' ? win.clearTimeout.bind(win) : clearTimeout;
        clearFn(toastTimer);
        toastTimer = null;
      }
    }

    function clearVolumeTimer() {
      if (volumeTimer !== null) {
        const clearFn = typeof win?.clearTimeout === 'function' ? win.clearTimeout.bind(win) : clearTimeout;
        clearFn(volumeTimer);
        volumeTimer = null;
      }
    }

    function clearFocusRefreshTimer() {
      if (focusRefreshTimer !== null) {
        const clearFn = typeof win?.clearTimeout === 'function' ? win.clearTimeout.bind(win) : clearTimeout;
        clearFn(focusRefreshTimer);
        focusRefreshTimer = null;
      }
      if (deferredFlushTimer !== null) {
        const clearFn = typeof win?.clearTimeout === 'function' ? win.clearTimeout.bind(win) : clearTimeout;
        clearFn(deferredFlushTimer);
        deferredFlushTimer = null;
      }
    }

    function detachStageObserver() {
      if (stageResizeObserver) {
        try { stageResizeObserver.disconnect(); } catch {}
        stageResizeObserver = null;
      }
      observedStage = null;
      if (dockRaf !== null && typeof win?.cancelAnimationFrame === 'function') {
        try { win.cancelAnimationFrame(dockRaf); } catch {}
        dockRaf = null;
      }
    }

    function isBrowserStageActive(state) {
      const st = state || controller.state;
      return Boolean(
        !disposed
        && panelVisible
        && resolveActiveNav(st) === 'web'
        && st?.enabled
        && st?.backdropMode === 'web'
        && typeof st?.webUrl === 'string'
        && st.webUrl.trim().length > 0
      );
    }

    function syncBrowserDock(state) {
      const target = controlEngine();
      if (!target || typeof target.setWebViewportRect !== 'function') return;
      if (!isBrowserStageActive(state)) {
        target.setWebViewportRect(null);
        return;
      }
      const stage = screen.querySelector?.('.wp-browser-stage');
      if (!stage || typeof stage.getBoundingClientRect !== 'function') {
        target.setWebViewportRect(null);
        return;
      }
      const r = stage.getBoundingClientRect();
      if (!r || !Number.isFinite(r.width) || !Number.isFinite(r.height) || r.width < 80 || r.height < 80) {
        target.setWebViewportRect(null);
        return;
      }
      // Clip cleanly against the visible container viewport so the docked iframe
      // never bleeds over the sticky top bar or outside the overlay bounds.
      let left = r.left;
      let top = r.top;
      let right = r.left + r.width;
      let bottom = r.top + r.height;
      if (typeof container.getBoundingClientRect === 'function') {
        const hostRect = container.getBoundingClientRect();
        if (hostRect && hostRect.width > 0 && hostRect.height > 0) {
          left = Math.max(left, hostRect.left);
          top = Math.max(top, hostRect.top);
          right = Math.min(right, hostRect.left + hostRect.width);
          bottom = Math.min(bottom, hostRect.top + hostRect.height);
        }
      }
      const width = right - left;
      const height = bottom - top;
      if (width < 80 || height < 80) {
        target.setWebViewportRect(null);
        return;
      }
      target.setWebViewportRect({ left, top, width, height });
    }

    function scheduleBrowserDock(state) {
      if (disposed) return;
      syncBrowserDock(state);
      if (typeof win?.requestAnimationFrame === 'function') {
        if (dockRaf !== null && typeof win?.cancelAnimationFrame === 'function') {
          try { win.cancelAnimationFrame(dockRaf); } catch {}
        }
        dockRaf = win.requestAnimationFrame(() => {
          dockRaf = null;
          if (!disposed) syncBrowserDock(controller.state || state);
        });
      }
    }

    function observeBrowserStage(state) {
      detachStageObserver();
      if (!isBrowserStageActive(state)) {
        controlEngine()?.setWebViewportRect?.(null);
        return;
      }
      const stage = screen.querySelector?.('.wp-browser-stage');
      if (stage && typeof win?.ResizeObserver === 'function') {
        observedStage = stage;
        stageResizeObserver = new win.ResizeObserver(() => {
          if (!disposed) syncBrowserDock(controller.state || state);
        });
        try { stageResizeObserver.observe(stage); } catch {}
      }
      scheduleBrowserDock(state);
    }

    function scheduleRotateRefresh(state) {
      clearRotateTimer();
      if (disposed || !state?.enabled || state?.backdropMode === 'web' || !state?.autoRotateEnabled || state?.paused) return;
      const nextAt = Number(state.nextRotateAt);
      if (!Number.isFinite(nextAt) || nextAt <= 0) return;
      const nowMs = typeof win?.Date?.now === 'function' ? win.Date.now() : Date.now();
      const delay = Math.max(1000, nextAt - nowMs + 250);
      const setFn = typeof win?.setTimeout === 'function' ? win.setTimeout.bind(win) : setTimeout;
      rotateTimer = setFn(() => {
        rotateTimer = null;
        if (!disposed) void act(() => controller.refresh());
      }, delay);
    }

    function pickRandomThree(items, currentSlots) {
      const ids = (items || []).map(it => it.id).filter(Boolean);
      if (!ids.length) return null;
      if (ids.length === 1) return [ids[0], ids[0], ids[0]];
      const cur = Array.isArray(currentSlots) ? currentSlots : ['', '', ''];
      const same = arr => arr[0] === cur[0] && arr[1] === cur[1] && arr[2] === cur[2];
      if (ids.length === 2) {
        const [a, b] = ids;
        const combos = [[a, b, a], [b, a, b], [a, b, b], [b, a, a], [a, a, b], [b, b, a]].filter(c => !same(c));
        return combos[Math.floor(Math.random() * combos.length)] || [a, b, a];
      }
      let chosen = null;
      for (let attempt = 0; attempt < 8; attempt++) {
        const pool = [...ids];
        for (let i = 0; i < 3; i++) {
          const j = i + Math.floor(Math.random() * (pool.length - i));
          [pool[i], pool[j]] = [pool[j], pool[i]];
        }
        const cand = pool.slice(0, 3);
        chosen = cand;
        if (!same(cand)) return cand;
      }
      return [chosen[1], chosen[2], chosen[0]];
    }

    async function ensureWallpaperMode(state) {
      const cur = state || controller.state;
      if (cur?.backdropMode === 'web') {
        await controller.web({ action: 'setMode', mode: 'wallpaper' });
      }
    }

    async function selectWallpaper(id, slot) {
      await ensureWallpaperMode(controller.state);
      return controller.select(id, slot);
    }

    /** A pick from the library plays just that one: rotation belongs to the playlist. */
    async function playSingle(id, slot) {
      await selectWallpaper(id, slot);
      if (controller.state?.autoRotateEnabled) await controller.config({ autoRotateEnabled: false });
    }

    async function stepPlaylist(dir) {
      const st = controller.state || {};
      const ids = (st.activePlaylistIds || []).filter(id => (st.items || []).some(it => it.id === id));
      if (!ids.length) return;
      const at = ids.indexOf(st.activeId);
      const next = at < 0 ? ids[0] : ids[(at + (dir === 'prev' ? ids.length - 1 : 1)) % ids.length];
      return selectWallpaper(next);
    }

    async function stepOrRandom(dir, state) {
      const curState = state || controller.state || {};
      await ensureWallpaperMode(curState);
      const mode = curState.layoutMode || 'auto';
      const items = curState.items || [];
      const slots = curState.triptychSlots || ['', '', ''];
      if (mode !== 'triptych-multi') return controller.step(dir);
      if (dir === 'random') {
        const next3 = pickRandomThree(items, slots);
        return next3 ? controller.slots({ action: 'set', slots: next3 }) : undefined;
      }
      if (!items.length) return;
      const curId = slots[targetSlot] || curState.activeId || '';
      const curIdx = items.findIndex(it => it.id === curId);
      const nextIdx = curIdx < 0
        ? (dir === 'prev' ? items.length - 1 : 0)
        : (dir === 'prev' ? (curIdx - 1 + items.length) % items.length : (curIdx + 1) % items.length);
      const nextItem = items[nextIdx];
      if (nextItem) return controller.select(nextItem.id, targetSlot);
    }

    function resolveActiveNav(state) {
      if (activeNav) return activeNav;
      return state?.backdropMode === 'web' ? 'web' : 'wallpaper';
    }

    function el(tag, cls, text) {
      const node = doc.createElement(tag);
      if (cls) node.className = cls;
      if (text !== undefined) node.textContent = text;
      return node;
    }

    const style = el('style', '', STYLE);
    style.id = 'agy-wallpaper-studio-style';
    const root = el('div', 'wp-studio');
    if (options.embed === true) {
      root.dataset.agyAuroraEmbed = 'on';
      root.setAttribute('data-agy-aurora-embed', 'on');
    }
    if (overlayMode) {
      root.dataset.agyAuroraOverlay = 'on';
      root.setAttribute('data-agy-aurora-overlay', 'on');
      root.setAttribute('role', 'region');
    }
    const screen = el('div', 'wp-screen');
    const status = el('div', 'wp-status');
    const engineStatus = el('div', 'wp-status');
    const toast = el('div', 'wp-toast');
    toast.hidden = true;
    status.setAttribute('role', 'status');
    engineStatus.setAttribute('role', 'status');
    toast.setAttribute('role', 'alert');
    root.append(toast, status, engineStatus, screen);
    doc.head.append(style);
    container.append(root);

    function hideToast() {
      clearToastTimer();
      toast.hidden = true;
      toast.replaceChildren();
    }

    function showToast(message, isOk = false) {
      if (disposed || !message) {
        hideToast();
        return;
      }
      clearToastTimer();
      if (isOk) {
        toast.dataset.tone = 'ok';
        toast.setAttribute('role', 'status');
      } else {
        delete toast.dataset.tone;
        toast.setAttribute('role', 'alert');
      }
      const closeBtn = el('button', 'wp-status-close', '×');
      closeBtn.type = 'button';
      closeBtn.setAttribute('aria-label', tr('关闭提示', 'Dismiss'));
      closeBtn.addEventListener('click', hideToast);
      toast.replaceChildren(el('span', '', message), closeBtn);
      toast.hidden = false;
      const setFn = typeof win?.setTimeout === 'function' ? win.setTimeout.bind(win) : setTimeout;
      toastTimer = setFn(() => {
        toastTimer = null;
        hideToast();
      }, 4500);
    }

    function setBanner(node, message, isError = false) {
      node.replaceChildren();
      if (!message) {
        delete node.dataset.tone;
        node.setAttribute('role', 'status');
        return;
      }
      if (isError) {
        node.dataset.tone = 'error';
        node.setAttribute('role', 'alert');
      } else {
        delete node.dataset.tone;
        node.setAttribute('role', 'status');
      }
      const closeBtn = el('button', 'wp-status-close', '×');
      closeBtn.type = 'button';
      closeBtn.setAttribute('aria-label', tr('关闭提示', 'Dismiss'));
      closeBtn.addEventListener('click', () => setBanner(node, '', false));
      node.append(el('span', '', message), closeBtn);
      if (isError) showToast(message);
    }

    const engine = overlayMode ? null : engineApi?.createWallpaperEngine({
      document: doc,
      window: win,
      resolveMediaUrl: item => item.mediaUrl,
      resolvePosterUrl: item => item.posterUrl || '',
      onStatusChange(info) {
        if (disposed) return;
        if (info?.status === 'error') {
          setBanner(engineStatus, `${tr('预览不可用', 'Preview unavailable')}: ${info.message}`, true);
        } else {
          setBanner(engineStatus, '', false);
        }
      },
      onHotkeyAction(action) {
        const st = controller.state;
        if (disposed || !st) return;
        if (action === 'nextWallpaper' || action === 'prevWallpaper') return act(() => stepOrRandom(action === 'nextWallpaper' ? 'next' : 'prev', st));
        if (action === 'toggleStop') return act(() => controller.config({ enabled: !st.enabled }));
        if (action === 'toggleMode') return act(() => controller.web({ action: 'setMode', mode: st.backdropMode === 'web' ? 'wallpaper' : 'web' }));
      },
      onControlChange(patch) {
        if (disposed || !patch || typeof patch !== 'object') return;
        const immediate = {};
        let hasImmediate = false;
        for (const [k, v] of Object.entries(patch)) {
          if (k === 'volume') {
            const vol = Number(v);
            if (Number.isFinite(vol)) {
              pendingVolume = Math.max(0, Math.min(1, vol));
              clearVolumeTimer();
              const setFn = typeof win?.setTimeout === 'function' ? win.setTimeout.bind(win) : setTimeout;
              volumeTimer = setFn(() => {
                volumeTimer = null;
                if (disposed || pendingVolume === null) return;
                const val = pendingVolume;
                pendingVolume = null;
                void act(() => controller.config({ volume: val }));
              }, 250);
            }
          } else if (k === 'muted' || k === 'webMuted' || k === 'paused' || k === 'playbackRate') {
            immediate[k] = v;
            hasImmediate = true;
          }
        }
        if (hasImmediate) void act(() => controller.config(immediate));
      }
    });

    const studioMutePreview = options.studioMutePreview === true;
    const previewState = state => (studioMutePreview && state ? { ...state, muted: true, webMuted: true } : state);

    function updateSettingsPreviewDom(next) {
      if (!next || disposed) return;
      const stage = screen.querySelector?.('.wp-settings-preview-stage');
      if (!stage) return;
      const dimVal = Math.max(0, Math.min(0.85, Number.isFinite(Number(next.dimOpacity)) ? Number(next.dimOpacity) : 0.35));
      const blurVal = Math.max(0, Math.min(24, Number.isFinite(Number(next.blurPx)) ? Number(next.blurPx) : 0));
      const posVal = ['top', 'bottom'].includes(next.fitPosition) ? next.fitPosition : 'center';
      const glassOn = next.glassShell !== false;
      stage.style?.setProperty?.('--wp-prev-dim', String(dimVal));
      stage.style?.setProperty?.('--wp-prev-blur', `${blurVal}px`);
      stage.style?.setProperty?.('--wp-prev-pos', posVal);
      stage.dataset.glass = glassOn ? 'on' : 'off';
      stage.setAttribute?.('data-glass', glassOn ? 'on' : 'off');
      const readout = screen.querySelector?.('[data-key="settings-preview-readout"]');
      if (readout) {
        const posLabel = posVal === 'top' ? tr('顶部', 'Top') : posVal === 'bottom' ? tr('底部', 'Bottom') : tr('居中', 'Center');
        readout.textContent = `${tr('遮光', 'Dim')} ${Math.round(dimVal * 100)}% · ${tr('模糊', 'Blur')} ${Math.round(blurVal)}px · ${posLabel} · ${tr('磨砂', 'Glass')}: ${glassOn ? tr('开', 'On') : tr('关', 'Off')}`;
      }
    }

    const applyPreview = (state, { liveHost = true } = {}) => {
      updateSettingsPreviewDom(state);
      const target = liveHost ? controlEngine() : engine;
      return Promise.resolve(target?.applyState?.(previewState(state))).catch(err => {
        if (!disposed) setBanner(engineStatus, err?.message || String(err), true);
      });
    };

    const controller = createStudioController({
      ...options,
      fetch: fetcher,
      capturePoster,
      onChange(state) {
        if (!disposed) {
          draw(state);
          applyPreview(state, { liveHost: false });
          notifyStateSync(state);
          observeBrowserStage(state);
        }
      },
      onImportProgress({ file, index, total }) {
        if (!disposed) setBanner(status, `${tr('正在导入', 'Importing')} ${index + 1}/${total} · ${file.name}`, false);
      }
    });

    async function act(work, { keepStatus = false } = {}) {
      if (!keepStatus && !disposed) setBanner(status, '', false);
      try {
        await work();
      } catch (error) {
        if (!disposed) {
          setBanner(status, `${tr('操作失败', 'Action failed')}: ${error?.message || String(error)}`, true);
          if (controller.state) draw(controller.state);
        }
      }
    }

    function btn(key, label, fn, { pressed, selected, role, disabled = false, cls = '', title } = {}) {
      const button = el('button', cls, label);
      button.type = 'button';
      button.dataset.key = key;
      button.disabled = disabled;
      if (role) button.setAttribute('role', role);
      if (pressed !== undefined) button.setAttribute('aria-pressed', String(Boolean(pressed)));
      if (selected !== undefined) button.setAttribute('aria-selected', String(Boolean(selected)));
      if (title) {
        button.title = title;
        button.setAttribute('aria-label', title);
      }
      button.addEventListener('click', () => act(fn));
      return button;
    }

    function thumb(item) {
      const src = item?.posterUrl || (item?.mediaType !== 'video' ? item?.mediaUrl : '');
      if (src) {
        const img = el('img', 'wp-thumb');
        img.alt = '';
        img.loading = 'lazy';
        img.referrerPolicy = 'no-referrer';
        img.addEventListener('error', () => img.replaceWith(fallback()), { once: true });
        img.src = src;
        return img;
      }
      return fallback();
      function fallback() {
        return el('span', 'wp-thumb wp-placeholder', item ? (item.mediaType || 'IMG').toUpperCase() : '—');
      }
    }

    function formatDetails(item) {
      const details = [];
      if (item.orientation) {
        details.push(({
          portrait: tr('竖屏', 'Portrait'),
          landscape: tr('横屏', 'Landscape'),
          square: tr('方形', 'Square')
        })[item.orientation]);
      }
      if (Math.max(item.width || 0, item.height || 0) >= 3840) details.push('4K');
      if (item.width && item.height) details.push(`${item.width}×${item.height}`);
      if (item.durationSec > 0) details.push(`${Number(item.durationSec).toFixed(1)}s`);
      return details.filter(Boolean).join(' · ');
    }

    async function importList(files) {
      if (!files.length) return;
      const { count, failures } = await controller.importFiles(files);
      if (disposed) return;
      const msg = `${tr('已导入', 'Imported')}: ${count}` + (failures.length
        ? ` · ${tr('有问题的文件', 'File issues')}: ${failures.map(f => `${f.fileName}: ${f.message}`).join('; ')}`
        : '');
      setBanner(status, msg, failures.length > 0);
    }

    async function pickLocalList() {
      const res = await controller.pickLocal({ activate: true });
      if (disposed || res?.canceled) return;
      const errs = res?.errors || [];
      const count = (res?.imported || []).length;
      if (errs.length) {
        setBanner(status, `${tr('已关联', 'Linked')}: ${count} / ${tr('失败', 'Issues')}: ${errs.map(e => `${e.fileName || e.path || ''}: ${e.message}`).join('; ')}`, true);
      } else if (count > 0) {
        showToast(`${tr('已零复制关联', 'Linked zero-copy')}: ${count}`, true);
      }
    }

    async function syncSteamWE() {
      const res = await controller.importSteamWE({ includePlaylists: true });
      if (disposed || !res) return;
      const added = Number(res.addedCount) || 0;
      const pls = Number(res.playlistsImported) || 0;
      const skippedScene = Number(res.skippedSceneCount) || 0;
      const msg = tr(
        `已同步 Steam 壁纸引擎：新增 ${added} 项，导入 ${pls} 个播放列表${skippedScene ? `（跳过 ${skippedScene} 个 3D 场景）` : ''}`,
        `Synced Steam Wallpaper Engine: added ${added}, imported ${pls} playlists${skippedScene ? ` (skipped ${skippedScene} 3D scenes)` : ''}`
      );
      showToast(msg, true);
    }

    const picker = el('input');
    picker.type = 'file';
    picker.multiple = true;
    picker.accept = ACCEPT;
    picker.hidden = true;
    picker.addEventListener('change', () => {
      const files = Array.from(picker.files || []);
      picker.value = '';
      act(() => importList(files), { keepStatus: true });
    });
    root.append(picker);

    function fileDrag(e) {
      return Array.from(e.dataTransfer?.types || []).includes('Files') || Boolean(e.dataTransfer?.files?.length);
    }
    root.addEventListener('dragover', e => {
      if (fileDrag(e)) {
        e.preventDefault();
        root.dataset.drag = 'true';
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      }
    });
    root.addEventListener('dragleave', e => {
      if (!root.contains(e.relatedTarget)) delete root.dataset.drag;
    });
    root.addEventListener('drop', e => {
      if (fileDrag(e)) {
        e.preventDefault();
        delete root.dataset.drag;
        act(() => importList(Array.from(e.dataTransfer?.files || [])), { keepStatus: true });
      }
    });

    function recordInput(input) {
      recordingInput = input;
      controlEngine()?.setHotkeyRecording?.(Boolean(input));
    }

    function parseWebAddress(raw) {
      const trimmed = String(raw || '').trim();
      if (!trimmed) throw new Error(tr('请输入网址。', 'Please enter a URL.'));
      const normalized = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
      let result;
      try { result = new URL(normalized); } catch { /* handled below */ }
      if (!result || !['http:', 'https:'].includes(result.protocol) || result.username || result.password) {
        throw new Error(tr('请输入不含登录凭据的 HTTP 或 HTTPS 网址。', 'Enter an HTTP or HTTPS URL without embedded credentials.'));
      }
      return result.href;
    }

    function buildHotkeysCard(state) {
      const card = el('section', 'wp-pane wp-settings-card');
      card.append(
        el('h2', '', tr('自定义热键', 'Keyboard Shortcuts')),
        el('p', 'wp-note', tr(
          '点击输入框按下组合键即可录制（需包含 Ctrl / Shift / Alt，如 Alt+0、Shift+Ctrl+B）；红框表示无效或冲突。',
          'Focus a field and press a shortcut with Ctrl, Shift or Alt. Red border means invalid or duplicate.'
        ))
      );
      const body = el('div', 'wp-hotkeys');
      const error = el('div', 'wp-note wp-error');
      error.setAttribute('role', 'status');
      const bindings = { ...engineApi?.DEFAULT_HOTKEYS, ...state.hotkeys };
      for (const [cn, en, actions] of HOTKEY_GROUPS) {
        body.append(el('h3', '', tr(cn, en)));
        for (const [action, actionCn, actionEn] of actions) {
          const label = tr(actionCn, actionEn);
          const row = el('div', 'wp-binding');
          const input = el('input', 'wp-search');
          input.readOnly = true;
          input.type = 'text';
          input.dataset.key = `hotkey-${action}`;
          input.setAttribute('aria-label', label);
          input.value = bindings[action] || '';
          input.placeholder = tr('未绑定', 'Unbound');
          input.addEventListener('focus', () => recordInput(input));
          input.addEventListener('blur', () => {
            if (recordingInput === input) recordInput(null);
            input.setAttribute('aria-invalid', 'false');
            input.value = bindings[action] || '';
            error.textContent = '';
          });
          input.addEventListener('keydown', e => {
            if (e.key === 'Tab' && !e.altKey && !e.ctrlKey && !e.metaKey) return;
            e.preventDefault();
            e.stopPropagation();
            if (e.key === 'Escape') { input.blur(); return; }
            if (e.repeat || ['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
            const combo = engineApi?.formatEventToHotkey?.(e);
            const valid = Boolean(combo && (e.ctrlKey || e.shiftKey || e.altKey));
            const norm = v => (engineApi?.normalizeHotkey ? engineApi.normalizeHotkey(v) : String(v || '').trim());
            const clash = valid && Object.entries(bindings).some(([id, value]) => id !== action && norm(value) === combo);
            input.setAttribute('aria-invalid', String(!valid || clash));
            if (!valid || clash) {
              input.value = combo || e.key;
              error.textContent = clash
                ? tr('该热键已被其他操作使用。', 'That shortcut is already in use.')
                : tr('请使用含 Ctrl、Shift 或 Alt 的有效组合键。', 'Use a valid shortcut with Ctrl, Shift or Alt.');
              return;
            }
            input.blur();
            input.value = combo;
            void act(() => controller.config({ hotkeys: { [action]: combo } }));
          });
          row.append(
            el('span', '', label),
            input,
            btn(`clear-key-${action}`, '×', () => controller.config({ hotkeys: { [action]: '' } }), {
              cls: 'wp-icon',
              title: tr(`清除热键：${label}`, `Clear shortcut: ${label}`)
            })
          );
          body.append(row);
        }
      }
      body.append(
        error,
        btn('reset-hotkeys', tr('恢复默认热键', 'Restore defaults'), () => controller.config({ resetHotkeys: true }))
      );
      card.append(body);
      return card;
    }

    function buildBrowserTab(state, check) {
      const panel = el('section', 'wp-pane wp-browser-pane');
      const bar = el('div', 'wp-browser-bar');
      const url = el('input', 'wp-url');
      url.type = 'text';
      url.inputMode = 'url';
      url.autocomplete = 'off';
      url.spellcheck = false;
      url.dataset.key = 'web-url';
      url.setAttribute('aria-label', tr('网页网址', 'Web address'));
      url.placeholder = tr('输入任意网址、B站 / YouTube 或直链视频，回车打开...', 'Enter any URL, Bilibili, YouTube or direct media link...');
      url.value = webDraft ?? state.webUrl ?? '';
      url.addEventListener('input', () => { webDraft = url.value; });

      async function navigate(raw) {
        const target = parseWebAddress(raw);
        const previous = webDraft;
        webDraft = null;
        try {
          if (!state.enabled) await controller.config({ enabled: true });
          await controller.web({ action: 'navigate', url: target, activate: true });
        } catch (err) {
          if (webDraft === null) webDraft = previous;
          throw err;
        }
      }

      async function promoteToFullscreenWallpaper() {
        const target = controlEngine();
        const currentUrl = (state.webUrl || '').trim();
        const typedUrl = webDraft !== null ? webDraft.trim() : '';
        const needNavigate = Boolean(
          (typedUrl && typedUrl !== currentUrl)
          || (!currentUrl && url.value.trim())
          || state.backdropMode !== 'web'
          || !state.enabled
        );
        if (needNavigate) {
          const dest = typedUrl || url.value.trim() || currentUrl;
          if (dest) await navigate(dest);
        }
        // In Electron <webview>, isolate the ad-proof main video (only when a video
        // is actually on the page) and keep/start playback so one click turns a
        // movie page straight into a clean, playing fullscreen wallpaper.
        if (target?.canWebVideoFocus?.()) {
          const focused = await target.setWebVideoFocus(true, { autoPlay: true, onlyIfFound: true });
          if (!focused) await target.ensureWebVideoPlaying?.({ onlyIfRecentlyPlaying: true });
        }
        target?.setWebViewportRect?.(null);
        if (overlayMode && onClose) onClose();
      }

      const interactInPlace = () => {
        const target = controlEngine();
        target?.setWebViewportRect?.(null);
        if (overlayMode && onClose) onClose();
        target?.setWebInteractive?.(true);
        void target?.ensureWebVideoPlaying?.({ onlyIfRecentlyPlaying: true });
      };

      url.addEventListener('keydown', e => {
        if (e.key === 'Enter' && !e.isComposing) {
          e.preventDefault();
          void act(() => navigate(url.value));
        }
      });

      const webLive = Boolean(state.enabled && state.backdropMode === 'web' && state.webUrl);

      bar.append(
        btn('web-reload', '↻', () => controlEngine()?.reloadWeb?.(), {
          cls: 'wp-icon',
          disabled: !webLive,
          title: tr('刷新当前网页', 'Reload page')
        }),
        url,
        btn('web-navigate', tr('前往', 'Go'), () => navigate(url.value), { cls: 'wp-primary' }),
        btn('web-bookmark', '⭐', () => controller.web({ action: 'saveBookmark', url: parseWebAddress(url.value || state.webUrl) }), {
          cls: 'wp-icon',
          title: tr('收藏当前网址', 'Bookmark URL')
        }),
        btn('web-to-wallpaper', tr('⛶ 设为全屏壁纸', '⛶ Set as Wallpaper'), promoteToFullscreenWallpaper, {
          cls: 'wp-aurora-cta',
          disabled: !url.value.trim() && !state.webUrl,
          title: tr('隐藏面板并将当前内置浏览器无缝变为全屏动态壁纸（不刷新、不中断播放）', 'Turn the live browser page into a fullscreen wallpaper without reloading')
        }),
        btn('web-interact', tr('⛶ 全屏交互', '⛶ Fullscreen'), interactInPlace, {
          disabled: !webLive,
          title: tr('原地全屏操作网页（Esc 返回写代码）', 'Interact fullscreen (Esc to return)')
        }),
        (() => {
          const focusOn = Boolean(controlEngine()?.isWebVideoFocus?.());
          return btn('web-video-focus', tr('🎞 只看视频', '🎞 Video only'), async () => {
            const target = controlEngine();
            if (!target?.canWebVideoFocus?.()) {
              throw new Error(tr('只看视频需要在 AGY Lab 窗口里使用（网页需要以内置浏览器方式打开）', 'Video only needs the AGY Lab window (built-in browser page)'));
            }
            let found;
            try {
              found = !focusOn
                ? await target.setWebVideoFocus(true, { autoPlay: true })
                : await target.setWebVideoFocus(false);
            } finally {
              draw(controller.state || state);
            }
            if (!focusOn && found === false) {
              showToast(tr('这页还没找到正在显示的视频，打开视频播放页后会自动铺满。', 'No visible video on this page yet; it fills in once a player shows up.'), true);
            }
          }, {
            pressed: focusOn,
            disabled: !webLive,
            title: tr('把网页里的视频铺满，隐藏页面其他内容（预览、全屏和壁纸都生效）', 'Fill the frame with the page video and hide everything else')
          });
        })()
      );

      const strip = el('div', 'wp-browser-strip');
      const chips = el('div', 'wp-row');
      const saved = [...(state.webBookmarks || [])].sort((a, b) => Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)));
      for (const bm of saved) {
        const chip = el('span', 'wp-bookmark');
        const bmAct = (kind, extra = {}) => controller.web({ action: kind, bookmarkId: bm.id, ...extra });
        chip.append(
          btn(`web-book-${bm.id}`, `${bm.favorite ? '★ ' : ''}${bm.title || bm.url}`, () => navigate(bm.url), { cls: 'wp-short', title: bm.url }),
          btn(`web-star-${bm.id}`, bm.favorite ? '★' : '☆', () => bmAct('toggleBookmarkFavorite', { favorite: !bm.favorite }), { pressed: bm.favorite, title: tr('标星书签', 'Favorite') }),
          btn(`web-del-${bm.id}`, '×', () => bmAct('deleteBookmark'), { title: tr('删除书签', 'Remove') })
        );
        chips.append(chip);
      }
      const history = (state.webHistory || []).slice(0, 6);
      history.forEach((visit, i) => {
        if (saved.some(bm => bm.url === visit.url)) return;
        chips.append(btn(`web-history-${i}`, visit.title || visit.url, () => navigate(visit.url), {
          cls: 'wp-pill wp-short',
          title: visit.url
        }));
      });
      if (history.length > 0) {
        chips.append(btn('web-clear-history', tr('清历史', 'Clear'), () => controller.web({ action: 'clearHistory' }), { cls: 'wp-ghost' }));
      }
      if (!saved.length && !history.length) {
        for (const [key, name, link] of [
          ['shader', tr('✨ 动态着色器', '✨ Shadertoy'), 'https://www.shadertoy.com/embed/Ms2SD1?gui=false&t=10&paused=false&muted=true'],
          ['flower', tr('🎬 示例短片', '🎬 Sample clip'), 'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4']
        ]) {
          chips.append(btn(`web-demo-${key}`, name, () => navigate(link), { cls: 'wp-pill' }));
        }
      }

      const opts = el('div', 'wp-row');
      opts.append(
        check('webUseSmartEmbed', tr('智能转嵌', 'Smart embed'), '', true),
        check('webMuted', tr('静音', 'Mute'))
      );
      if (state.webUrl && /^https?:\/\//i.test(state.webUrl)) {
        const ext = el('a', 'wp-ext-link', tr('↗ 外部打开', '↗ Open external'));
        ext.href = state.webUrl;
        ext.target = '_blank';
        ext.rel = 'noopener noreferrer';
        opts.append(ext);
      }
      strip.append(chips, opts);

      const stage = el('div', 'wp-browser-stage');
      stage.dataset.key = 'web-browser-stage';
      stage.dataset.live = String(webLive);
      if (!webLive) {
        const emptyBox = el('div', 'wp-browser-empty');
        emptyBox.append(
          el('div', 'wp-browser-empty-icon', '🌐'),
          el('h2', '', tr('内置浏览器 · 一键全屏变壁纸', 'Built-in Browser · Instant Fullscreen Wallpaper')),
          el('p', '', tr(
            '在上方输入网址打开页面，直接在这里浏览和点播视频；点击「设为全屏壁纸」或切换到左侧对话，当前页面会无缝成为全屏背景且不中断播放。',
            'Enter a URL above to browse and start playback right here. Click "Set as Wallpaper" or switch to any chat to turn the live page into your fullscreen background without reloading.'
          ))
        );
        const quickRow = el('div', 'wp-row');
        if (state.webUrl) {
          quickRow.append(btn('web-resume-last', tr('继续打开上次网址', 'Resume last page'), () => navigate(state.webUrl), { cls: 'wp-primary' }));
        }
        quickRow.append(
          btn('web-empty-shader', tr('✨ 体验动态着色器', '✨ Try Shadertoy'), () => navigate('https://www.shadertoy.com/embed/Ms2SD1?gui=false&t=10&paused=false&muted=true')),
          btn('web-empty-flower', tr('🎬 体验示例短片', '🎬 Try Sample Video'), () => navigate('https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4'))
        );
        emptyBox.append(quickRow);
        stage.append(emptyBox);
      } else {
        const hint = el('div', 'wp-note', tr('内置浏览器加载中… 若目标站点设置了 X-Frame-Options 禁止嵌入，可点击右上「↗ 外部打开」或使用直链/B站/YouTube。', 'Loading live browser viewport… If a site blocks framing via X-Frame-Options, try direct media / Bilibili / YouTube or Open external.'));
        hint.style.padding = '16px';
        stage.append(hint);
      }

      panel.append(bar, strip, stage);
      return panel;
    }

    function draw(state) {
      if (pointerDown) {
        // Never tear down and replace buttons while a pointer press is in flight
        // (e.g. moving focus from <webview> to a toolbar button): defer until release.
        deferredDrawState = state;
        return;
      }
      deferredDrawState = null;
      root.lang = zh ? 'zh-CN' : 'en';
      const activeEl = root.contains(doc.activeElement) ? doc.activeElement : null;
      const focused = activeEl ? activeEl.dataset.key : null;
      const caretStart = activeEl && typeof activeEl.selectionStart === 'number' ? activeEl.selectionStart : null;
      const caretEnd = activeEl && typeof activeEl.selectionEnd === 'number' ? activeEl.selectionEnd : null;

      const currentNav = resolveActiveNav(state);
      const webMode = state.backdropMode === 'web';
      const items = state.items || [];
      const byId = new Map(items.map(item => [item.id, item]));
      const active = byId.get(state.activeId);
      const slots = state.triptychSlots || ['', '', ''];
      const mode = state.layoutMode || 'auto';
      const activePlaylistIds = Array.isArray(state.activePlaylistIds) ? state.activePlaylistIds : [];
      const activePlaylistSet = new Set(activePlaylistIds);
      const playlists = Array.isArray(state.playlists) ? state.playlists : [];
      const sortedPlaylists = [...playlists].sort((a, b) => (Number(Boolean(b?.favorite)) - Number(Boolean(a?.favorite))) || String(a?.name || '').localeCompare(String(b?.name || '')));
      const activeSaved = playlists.find(p => p && p.id === state.activePlaylistId) || null;
      const savedIds = Array.isArray(activeSaved?.itemIds) ? activeSaved.itemIds : [];
      const playlistDirty = Boolean(
        activeSaved &&
        (activePlaylistIds.length !== savedIds.length ||
          activePlaylistIds.some((id, idx) => id !== savedIds[idx]))
      );
      const volRaw = Number(state.volume);
      const volumeVal = Math.max(0, Math.min(1, Number.isFinite(volRaw) ? volRaw : 0.7));
      const volPct = Math.round(volumeVal * 100);
      const isMuted = state.muted !== false;
      const displayVolPct = isMuted ? 0 : volPct;
      const toggleMuteAction = () => {
        const nextMuted = !isMuted;
        const patch = { muted: nextMuted, ...(isMuted && volumeVal === 0 ? { volume: 0.7 } : {}) };
        applyPreview({ ...(controller.state || state), ...patch });
        return controller.config(patch);
      };

      root.dataset.glass = state.glassShell !== false ? 'on' : 'off';
      root.dataset.layout = mode;
      root.dataset.view = currentNav;
      if (currentNav !== 'settings') {
        delete root.dataset.peekPreview;
        root.removeAttribute?.('data-peek-preview');
      }

      function check(key, label, prefix = '', fallback = false) {
        const field = el('label', 'wp-field');
        const input = el('input');
        input.type = 'checkbox';
        input.dataset.key = prefix + key;
        input.checked = Boolean(state[key] ?? fallback);
        input.onchange = () => act(() => controller.config({ [key]: input.checked }));
        field.append(el('span', '', label), input);
        return field;
      }

      function range(key, label, min, max, step, scale = 1, suffix = '', prefix = '', fallback = 0) {
        const field = el('label', 'wp-field');
        const input = el('input');
        const value = el('output');
        const raw = Number.isFinite(Number(state[key])) ? Number(state[key]) : fallback;
        input.type = 'range';
        Object.assign(input, { min, max, step, value: +(raw * scale).toFixed(2) });
        input.dataset.key = prefix + key;
        input.setAttribute('aria-label', label);
        value.textContent = input.value + suffix;
        input.oninput = () => {
          value.textContent = input.value + suffix;
          applyPreview({ ...(controller.state || state), [key]: Number(input.value) / scale });
        };
        input.onchange = () => act(async () => {
          try {
            await controller.config({ [key]: Number(input.value) / scale });
          } catch (error) {
            if (controller.state) {
              draw(controller.state);
              applyPreview(controller.state);
            }
            throw error;
          }
        });
        field.append(el('span', '', label), input, value);
        return field;
      }

      function select(key, label, values, { parse, value } = {}) {
        const field = el('label', 'wp-field');
        const input = el('select');
        input.dataset.key = key;
        for (const [id, cn, en] of values) {
          const op = el('option', '', tr(cn, en));
          op.value = String(id);
          input.append(op);
        }
        const targetVal = value !== undefined ? String(value) : String(state[key] ?? '');
        input.value = values.some(([id]) => String(id) === targetVal) ? targetVal : String(values[0][0]);
        input.onchange = () => act(() => controller.config({ [key]: parse ? parse(input.value) : input.value }));
        field.append(el('span', '', label), input);
        return field;
      }

      const frame = doc.createDocumentFragment();
      const row = () => el('div', 'wp-row');
      const pane = (extra = '') => el('section', extra ? `wp-pane ${extra}` : 'wp-pane');

      // --- 1. Sleek Single-Row Top Bar ---
      const topbar = el('header', 'wp-topbar');
      const brand = el('div', 'wp-brand');
      brand.append(el('span', 'wp-brand-dot'), el('span', '', tr('AGY 极光炫影', 'AGY Aurora')));

      const navTabs = el('div', 'wp-nav-tabs');
      navTabs.setAttribute('role', 'tablist');
      navTabs.setAttribute('aria-label', tr('主导航', 'Navigation'));
      for (const [id, cn, en] of [
        ['wallpaper', '壁纸库', 'Library'],
        ['web', '内置浏览器', 'Browser'],
        ['settings', '设置与热键', 'Settings']
      ]) {
        navTabs.append(btn(`nav-${id}`, tr(cn, en), () => {
          activeNav = id;
          if (id !== 'web') controlEngine()?.setWebViewportRect?.(null);
          draw(controller.state || state);
          observeBrowserStage(controller.state || state);
        }, { role: 'tab', selected: currentNav === id }));
      }

      const topRight = el('div', 'wp-top-right');
      const webPaused = Boolean(webMode && controlEngine()?.getWebMediaState?.()?.paused);
      const topPaused = webMode ? webPaused : Boolean(state.paused);
      const topMuted = webMode ? Boolean(state.webMuted) : isMuted;
      topRight.append(
        btn('enabled', state.enabled ? tr('● 已开启', '● On') : tr('○ 已关闭', '○ Off'),
          () => controller.config({ enabled: !state.enabled }), {
            pressed: Boolean(state.enabled),
            cls: 'wp-pill',
            title: state.enabled ? tr('关闭动态背景', 'Disable backdrop') : tr('开启动态背景', 'Enable backdrop')
          }),
        btn('pause', topPaused ? '▶' : '⏸',
          () => {
            if (webMode && typeof controlEngine()?.togglePlayPause === 'function') {
              controlEngine().togglePlayPause();
              return;
            }
            return controller.config({ paused: !state.paused });
          }, {
            pressed: topPaused,
            cls: 'wp-icon',
            title: topPaused ? tr('继续播放', 'Resume') : tr('暂停播放', 'Pause')
          }),
        btn('mute', topMuted ? '🔇' : (webMode ? '🔊' : `🔊 ${volPct}%`),
          () => (webMode ? controller.config({ webMuted: !state.webMuted }) : toggleMuteAction()), {
            pressed: !topMuted,
            title: topMuted ? tr('取消静音', 'Unmute') : tr('静音', 'Mute')
          }),
        btn('cinema-hud', '🎬', () => controlEngine()?.showCinemaHud?.(true), {
          cls: 'wp-icon',
          disabled: !state.enabled,
          title: tr('唤出进度条 (Ctrl+Alt)', 'Show cinema HUD (Ctrl+Alt)')
        })
      );
      if (onClose) {
        topRight.append(btn('close', tr('✕ 返回', '✕ Close'), () => onClose(), {
          cls: 'wp-close',
          title: tr('关闭面板', 'Close panel')
        }));
      }
      topbar.append(brand, navTabs, topRight);
      frame.append(topbar);

      // --- 2. View Body ---
      if (currentNav === 'web') {
        frame.append(buildBrowserTab(state, check));
        commitFrame();
        return;
      }

      if (currentNav === 'settings') {
        const settingsGrid = el('div', 'wp-settings-grid');

        // Left card: Visual, Audio & Auto-Rotate
        const leftCard = pane('wp-settings-card');
        const headRow = el('div', 'wp-section-head');
        headRow.append(
          el('h2', '', tr('画面、播放与轮播', 'Appearance & Playback')),
          btn('language', zh ? 'English' : '简体中文', () => { zh = !zh; draw(controller.state || state); })
        );
        leftCard.append(headRow);

        const visualGroup = el('div', 'wp-settings-group');
        visualGroup.append(el('div', 'wp-settings-group-title', tr('视觉与布局', 'Visual')));
        const visualFields = el('div', 'wp-fields');
        visualFields.append(
          range('dimOpacity', tr('背景遮光', 'Dim'), 0, 85, 1, 100, '%', '', 0.35),
          range('blurPx', tr('背景模糊', 'Blur'), 0, 24, 1, 1, 'px', '', 0),
          select('fitPosition', tr('画面对齐', 'Fit position'), [['center', '居中', 'Center'], ['top', '顶部', 'Top'], ['bottom', '底部', 'Bottom']]),
          select('triptychEconomy', tr('三屏性能', 'Triptych mode'), [
            ['auto', '自动（三屏同步）', 'Auto (All 3 live)'],
            ['smooth', '流畅（高帧同步）', 'Smooth (High FPS)'],
            ['economy', '仅中屏（省电）', 'Center only (Saver)']
          ]),
          check('glassShell', tr('磨砂玻璃外壳', 'Glass shell'), '', true)
        );
        visualGroup.append(visualFields);

        const audioGroup = el('div', 'wp-settings-group');
        audioGroup.append(el('div', 'wp-settings-group-title', tr('音频与播放', 'Audio & Playback')));
        const audioFields = el('div', 'wp-fields');
        const volumeField = (() => {
          const field = el('div', 'wp-field');
          const muteIconBtn = btn('drawer-mute', isMuted || volPct === 0 ? '🔇' : '🔊', toggleMuteAction, {
            cls: 'wp-icon',
            pressed: !isMuted,
            title: isMuted ? tr('取消静音', 'Unmute') : tr('静音', 'Mute')
          });
          const input = el('input');
          const out = el('output', '', isMuted ? tr('静音', 'Muted') : `${displayVolPct}%`);
          input.type = 'range';
          Object.assign(input, { min: 0, max: 100, step: 1, value: displayVolPct });
          input.dataset.key = 'volume';
          input.setAttribute('aria-label', tr('视频音量', 'Volume'));
          input.oninput = () => {
            const v = Math.max(0, Math.min(100, Math.round(Number(input.value) || 0)));
            const nextMuted = v === 0;
            out.textContent = nextMuted ? tr('静音', 'Muted') : `${v}%`;
            muteIconBtn.textContent = nextMuted ? '🔇' : '🔊';
            applyPreview({ ...(controller.state || state), volume: v / 100, muted: nextMuted });
          };
          input.onchange = () => {
            const v = Math.max(0, Math.min(100, Math.round(Number(input.value) || 0)));
            const patch = v > 0 ? { volume: v / 100, muted: false } : { volume: 0, muted: true };
            act(async () => {
              try {
                await controller.config(patch);
              } catch (error) {
                if (controller.state) {
                  draw(controller.state);
                  applyPreview(controller.state);
                }
                throw error;
              }
            });
          };
          field.append(el('span', '', tr('视频音量', 'Volume')), muteIconBtn, input, out);
          return field;
        })();
        audioFields.append(
          volumeField,
          range('playbackRate', tr('播放速度', 'Speed'), 0.25, 2, 0.25, 1, '×', '', 1),
          check('pauseOnBlur', tr('失焦时暂停', 'Pause unfocused')),
          check('pauseOnHidden', tr('隐藏时暂停', 'Pause hidden')),
          check('respectReducedMotion', tr('遵循减少动态', 'Reduced motion'))
        );
        audioGroup.append(audioFields);

        leftCard.append(visualGroup, audioGroup);

        // Live effect preview card directly below Visual/Audio settings so sliders give immediate visual feedback
        const previewCard = pane('wp-settings-card wp-preview-card');
        const previewHead = el('div', 'wp-section-head');
        const previewTitleWrap = row();
        previewTitleWrap.append(
          el('h2', '', tr('实时效果预览', 'Live Preview')),
          el('span', 'wp-note', webMode
            ? `🌐 ${state.webUrl || tr('网页背景', 'Web backdrop')}`
            : (active?.label || tr('未选择壁纸', 'No active wallpaper')))
        );
        const peekHoldBtn = el('button', 'wp-pill', tr('👁 按住透视原背景', '👁 Hold to peek'));
        peekHoldBtn.type = 'button';
        peekHoldBtn.dataset.key = 'settings-peek-hold';
        const setSettingsPeek = on => {
          if (on) {
            root.dataset.peekPreview = 'on';
            root.setAttribute?.('data-peek-preview', 'on');
          } else {
            delete root.dataset.peekPreview;
            root.removeAttribute?.('data-peek-preview');
          }
          peekHoldBtn.setAttribute('aria-pressed', String(Boolean(on)));
        };
        peekHoldBtn.addEventListener('pointerdown', e => { e?.stopPropagation?.(); setSettingsPeek(true); });
        peekHoldBtn.addEventListener('pointerup', () => setSettingsPeek(false));
        peekHoldBtn.addEventListener('pointerleave', () => setSettingsPeek(false));
        peekHoldBtn.addEventListener('pointercancel', () => setSettingsPeek(false));
        peekHoldBtn.addEventListener('blur', () => setSettingsPeek(false));
        peekHoldBtn.addEventListener('click', e => {
          // Also allow keyboard/click toggling for accessibility.
          if (e?.detail === 0) setSettingsPeek(root.dataset.peekPreview !== 'on');
        });
        previewHead.append(previewTitleWrap, peekHoldBtn);

        const dimVal = Math.max(0, Math.min(0.85, Number.isFinite(Number(state.dimOpacity)) ? Number(state.dimOpacity) : 0.35));
        const blurVal = Math.max(0, Math.min(24, Number.isFinite(Number(state.blurPx)) ? Number(state.blurPx) : 0));
        const posVal = ['top', 'bottom'].includes(state.fitPosition) ? state.fitPosition : 'center';
        const glassOn = state.glassShell !== false;
        const previewStage = el('div', `wp-settings-preview-stage${mode === 'contain' ? ' wp-preview-stage-contain' : ''}`);
        previewStage.dataset.key = 'settings-preview';
        previewStage.dataset.glass = glassOn ? 'on' : 'off';
        previewStage.setAttribute('data-glass', glassOn ? 'on' : 'off');
        previewStage.style.setProperty('--wp-prev-dim', String(dimVal));
        previewStage.style.setProperty('--wp-prev-blur', `${blurVal}px`);
        previewStage.style.setProperty('--wp-prev-pos', posVal);

        const previewLayer = el('div', 'wp-preview-layer');
        const previewItems = (() => {
          if (webMode) return [];
          if (mode === 'triptych-multi') {
            return [0, 1, 2].map(i => byId.get(slots[i]) || active).filter(Boolean);
          }
          if (mode === 'triptych-sync' || (mode === 'auto' && active?.orientation === 'portrait')) {
            return active ? [active, active, active] : [];
          }
          return active ? [active] : [];
        })();
        if (previewItems.length) {
          for (const it of previewItems) {
            const p = el('div', 'wp-preview-panel');
            const src = it.posterUrl || (it.mediaType !== 'video' ? it.mediaUrl : '');
            if (src) {
              const img = el('img', 'wp-preview-img');
              img.alt = '';
              img.referrerPolicy = 'no-referrer';
              img.src = src;
              p.append(img);
            }
            previewLayer.append(p);
          }
        } else {
          const p = el('div', 'wp-preview-panel');
          previewLayer.append(p);
        }

        const scrim = el('div', 'wp-preview-scrim');
        const mock = el('div', 'wp-preview-mock');
        const mockSide = el('div', 'wp-preview-mock-side');
        mockSide.append(el('span', 'wp-preview-bar accent'), el('span', 'wp-preview-bar'), el('span', 'wp-preview-bar sm'), el('span', 'wp-preview-bar sm'));
        const mockChat = el('div', 'wp-preview-mock-chat');
        mockChat.append(el('span', 'wp-preview-bar accent'), el('span', 'wp-preview-bar'), el('span', 'wp-preview-bar sm'));
        mock.append(mockSide, mockChat);
        previewStage.append(previewLayer, scrim, mock);

        const previewMeta = el('div', 'wp-preview-meta');
        const posLabel = posVal === 'top' ? tr('顶部', 'Top') : posVal === 'bottom' ? tr('底部', 'Bottom') : tr('居中', 'Center');
        const readout = el('span', '', `${tr('遮光', 'Dim')} ${Math.round(dimVal * 100)}% · ${tr('模糊', 'Blur')} ${Math.round(blurVal)}px · ${posLabel} · ${tr('磨砂', 'Glass')}: ${glassOn ? tr('开', 'On') : tr('关', 'Off')}`);
        readout.dataset.key = 'settings-preview-readout';
        previewMeta.append(readout, el('span', '', tr('拖动上方滑块实时生效', 'Updates live as you drag')));

        previewCard.append(previewHead, previewStage, previewMeta);

        const leftCol = el('div', 'wp-settings-col');
        leftCol.append(leftCard, previewCard);
        settingsGrid.append(leftCol, buildHotkeysCard(state));
        frame.append(settingsGrid);
        commitFrame();
        return;
      }

      // --- Tab 1: Wallpaper Library ---
      if (webMode) {
        const webBanner = el('div', 'wp-web-banner');
        webBanner.append(
          el('span', '', tr(`🌐 当前背景正在运行内置浏览器（${state.webUrl || '网页'}）· 点击任意壁纸即可切回壁纸引擎`, `🌐 Web backdrop is active (${state.webUrl || 'web'}) · Click any wallpaper to switch back`)),
          btn('switch-back-wallpaper', tr('切回壁纸背景', 'Switch to wallpaper'), () => controller.web({ action: 'setMode', mode: 'wallpaper' }), { cls: 'wp-primary' })
        );
        frame.append(webBanner);
      }

      const layoutField = el('label', 'wp-layout-field');
      const layoutSel = el('select');
      layoutSel.dataset.key = 'layout-mode';
      layoutSel.setAttribute('aria-label', tr('壁纸布局方式', 'Wallpaper layout mode'));
      for (const [value, cn, en] of LAYOUTS) {
        const op = el('option', '', tr(cn, en));
        op.value = value;
        layoutSel.append(op);
      }
      layoutSel.value = LAYOUTS.some(([v]) => v === mode) ? mode : 'auto';
      layoutSel.onchange = () => act(() => controller.config({ layoutMode: layoutSel.value }));
      layoutField.append(el('span', '', tr('布局', 'Layout')), layoutSel);

      const importGroup = row();
      importGroup.append(
        btn('pick-local', tr('+ 关联本地', '+ Link local'), () => act(pickLocalList, { keepStatus: true }), {
          cls: 'wp-primary',
          title: tr('零复制关联本地视频/图片（不占额外硬盘空间）', 'Link local files zero-copy')
        }),
        btn('sync-steam-we', tr('同步 Steam WE', 'Sync Steam WE'), () => act(syncSteamWE, { keepStatus: true })),
        btn('import', tr('复制导入', 'Copy import'), () => picker.click())
      );

      // Conditional 3-panel mixer strip (ONLY when layoutMode === 'triptych-multi')
      if (mode === 'triptych-multi') {
        const strip = pane();
        const panels = el('div', 'wp-slots');
        SLOT_LABELS.forEach(([cn, en], i) => {
          const slot = el('div', 'wp-slot');
          const isTarget = targetSlot === i;
          slot.dataset.slot = String(i);
          slot.dataset.selected = String(isTarget);
          slot.dataset.key = `slot-card-${i}`;
          slot.setAttribute('role', 'button');
          slot.tabIndex = 0;
          slot.setAttribute('aria-pressed', String(isTarget));
          const focusSlot = () => { targetSlot = i; draw(controller.state || state); };
          slot.addEventListener('click', focusSlot);
          slot.addEventListener('keydown', e => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); focusSlot(); }
          });
          const item = byId.get(slots[i]);
          const content = el('div', 'wp-copy');
          const head = el('div', 'wp-slot-head');
          head.append(el('strong', '', tr(`${cn}屏`, en)));
          if (isTarget) {
            const editing = el('span', 'wp-slot-editing', tr('编辑中', 'Editing'));
            editing.dataset.key = `slot-editing-${i}`;
            head.append(editing);
          }
          content.append(head, el('span', 'wp-name', item?.label || tr('跟随当前壁纸', 'Follow active')));
          const sel = el('select', 'wp-slot-select');
          sel.dataset.key = `slot-select-${i}`;
          sel.setAttribute('aria-label', tr(`${cn}屏壁纸`, `${en} wallpaper`));
          sel.disabled = !items.length;
          const stopBubble = e => e.stopPropagation();
          sel.addEventListener('click', stopBubble);
          sel.addEventListener('keydown', stopBubble);
          sel.addEventListener('pointerdown', stopBubble);
          if (!item) {
            const emptyOp = el('option', '', tr('跟随当前壁纸', 'Follow active'));
            emptyOp.value = '';
            emptyOp.disabled = true;
            sel.append(emptyOp);
          }
          items.forEach(it => {
            const op = el('option', '', it.label || it.fileName);
            op.value = it.id;
            sel.append(op);
          });
          sel.value = item ? item.id : '';
          sel.onchange = () => {
            targetSlot = i;
            if (sel.value) act(() => playSingle(sel.value, i));
          };
          slot.append(thumb(item || active), content, sel);
          panels.append(slot);
        });
        const actions = row();
        actions.append(
          btn('slot-random', tr('随机三屏', 'Random 3'), () => stepOrRandom('random', controller.state || state), { cls: 'wp-primary', disabled: items.length < 2 })
        );
        for (const [a, b] of [[0, 1], [1, 2], [0, 2]]) {
          actions.append(btn(`slot-swap-${a}-${b}`, `${tr(...SLOT_LABELS[a])}↔${tr(...SLOT_LABELS[b])}`, () => controller.slots({ action: 'swap', from: a, to: b })));
        }
        actions.append(
          btn('slot-rotate', tr('轮换', 'Rotate'), () => controller.slots({ action: 'rotate', direction: 'right' })),
          btn('slot-fill', tr('填满三屏', 'Fill all'), () => controller.slots({ action: 'fillFromActive' }), { disabled: !active })
        );
        strip.append(panels, actions);
        frame.append(strip);
      }

      // Main Library Pane (Search + Filters + Grid + Playlist Dock)
      const lib = pane('wp-lib-pane');
      const filterBar = el('div', 'wp-filter-bar');
      const leftFilter = row();
      const subTabs = el('div', 'wp-seg');
      subTabs.setAttribute('role', 'tablist');
      for (const [key, cn, en] of [['library', `媒体库 (${items.length})`, `Library (${items.length})`], ['history', '历史', 'History']]) {
        subTabs.append(btn(`tab-${key}`, tr(cn, en), () => { libTab = key; draw(controller.state || state); }, {
          role: 'tab',
          selected: libTab === key
        }));
      }
      leftFilter.append(subTabs);

      if (libTab === 'library') {
        const search = el('input', 'wp-search');
        search.type = 'text';
        search.value = searchQuery;
        search.placeholder = tr('搜索壁纸标题或文件名...', 'Search title or filename...');
        search.dataset.key = 'search';
        search.oninput = () => {
          searchQuery = search.value;
          page = 1;
          draw(controller.state || state);
        };
        leftFilter.append(search);

        const filters = row();
        for (const [k, cn, en] of [
          ['all', '全部', 'All'],
          ['video', '视频', 'Video'],
          ['image', '图/GIF', 'Img/GIF'],
          ['pinned', '★ 收藏', '★ Pinned'],
          ['playlist', `列表中 (${activePlaylistIds.length})`, `In list (${activePlaylistIds.length})`]
        ]) {
          filters.append(btn(`filter-${k}`, tr(cn, en), () => {
            filterKind = k;
            page = 1;
            draw(controller.state || state);
          }, { pressed: filterKind === k, cls: 'wp-pill' }));
        }
        filterBar.append(leftFilter, filters, importGroup);
      } else {
        filterBar.append(
          leftFilter,
          btn('clear-history', tr('清空历史', 'Clear history'), () => controller.clearHistory(), {
            disabled: !(state.history || []).length
          }),
          importGroup
        );
      }
      lib.append(filterBar);

      if (libTab === 'history') {
        const list = el('ol', 'wp-history');
        (state.history || []).forEach(id => {
          const item = byId.get(id);
          if (!item) return;
          const li = el('li');
          const restore = btn(`restore-${id}`, '', () => playSingle(id), {
            cls: 'wp-history-btn',
            title: `${tr('恢复', 'Restore')} ${item.label}`
          });
          const meta = el('span', 'wp-history-meta');
          meta.append(
            el('strong', 'wp-name', item.label),
            el('span', 'wp-note', [
              item.mediaType === 'image' ? 'IMG' : (item.mediaType || 'IMG').toUpperCase(),
              formatDetails(item),
              item.id === state.activeId ? tr('当前', 'ACTIVE') : tr('点击恢复', 'Click to restore')
            ].filter(Boolean).join(' · '))
          );
          restore.append(thumb(item), meta);
          li.append(restore);
          list.append(li);
        });
        lib.append(
          list.childElementCount
            ? list
            : el('p', 'wp-empty', tr('切换壁纸后会在这里留下选择记录。', 'Your recently used wallpapers will appear here.'))
        );
      } else {
        const q = searchQuery.trim().toLowerCase();
        const filtered = items.filter(it => {
          if (filterKind === 'video' && it.mediaType !== 'video') return false;
          if (filterKind === 'image' && it.mediaType !== 'image' && it.mediaType !== 'gif') return false;
          if (filterKind === 'pinned' && !it.pinned) return false;
          if (filterKind === 'playlist' && !activePlaylistSet.has(it.id)) return false;
          if (q && !`${it.label || ''} ${it.fileName || ''}`.toLowerCase().includes(q)) return false;
          return true;
        });
        const cols = syncGridCols();
        const pageSize = cols * GRID_ROWS_PER_PAGE;
        const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
        if (page > totalPages) page = totalPages;
        if (page < 1) page = 1;
        const pageItems = filtered.slice((page - 1) * pageSize, page * pageSize);

        const grid = el('div', 'wp-grid');
        grid.style.setProperty('--wp-grid-cols', String(cols));
        pageItems.forEach(item => {
          const libIdx = items.findIndex(x => x.id === item.id);
          const card = el('article', 'wp-card');
          const assignedSlots = mode === 'triptych-multi' ? [0, 1, 2].filter(n => slots[n] === item.id) : [];
          const inPl = activePlaylistSet.has(item.id);
          card.dataset.id = item.id;
          card.dataset.active = String(item.id === state.activeId && !webMode);
          card.dataset.inSlot = String(assignedSlots.length > 0);
          card.dataset.inPlaylist = String(inPl);

          const plCheck = btn(`pl-check-${item.id}`, inPl ? '✓' : '+', () => controller.playlist({ action: 'toggleItem', itemId: item.id }), {
            cls: 'wp-pl-check',
            pressed: inPl,
            title: inPl ? tr('移出当前播放列表', 'Remove from playlist') : tr('加入当前播放列表（置顶）', 'Add to front of playlist')
          });
          plCheck.addEventListener('click', e => e.stopPropagation());

          const pick = btn(`pick-${item.id}`, '', () => (mode === 'triptych-multi' ? playSingle(item.id, targetSlot) : playSingle(item.id)), {
            cls: 'wp-pick',
            title: mode === 'triptych-multi'
              ? `${tr(`设到${SLOT_LABELS[targetSlot][0]}屏`, `Assign to ${SLOT_LABELS[targetSlot][1]}`)}: ${item.label}`
              : `${tr('应用', 'Apply')} ${item.label}`
          });
          const thumbWrap = el('span', 'wp-thumb-wrap');
          thumbWrap.append(thumb(item));
          const typeTag = [item.mediaType === 'image' ? 'IMG' : (item.mediaType || 'IMG').toUpperCase()];
          if (Math.max(item.width || 0, item.height || 0) >= 3840) typeTag.push('4K');
          if (item.id === state.activeId && !webMode) typeTag.push(tr('当前', 'ON'));
          thumbWrap.append(el('span', 'wp-thumb-tag', typeTag.join(' · ')));

          if (item.kind === 'link' || item.missing) {
            const flags = el('span', 'wp-thumb-flags');
            if (item.kind === 'link') flags.append(el('span', 'wp-link-badge', tr('直链', 'LINK')));
            if (item.missing) flags.append(el('span', 'wp-missing-badge', tr('缺失', 'MISSING')));
            thumbWrap.append(flags);
          }
          if (assignedSlots.length > 0) {
            const slotBadge = el('span', 'wp-slot-badge', assignedSlots.map(n => tr(SLOT_LABELS[n][0], SLOT_LABELS[n][1][0])).join('/'));
            slotBadge.dataset.key = `card-slots-${item.id}`;
            thumbWrap.append(slotBadge);
          }
          const copy = el('span', 'wp-copy');
          copy.append(
            el('strong', 'wp-name', item.label),
            el('span', 'wp-meta', formatDetails(item) || '—')
          );
          pick.append(thumbWrap, copy);

          const tools = el('div', 'wp-tools');
          const tool = (key, label, fn, opts) => btn(`${key}-${item.id}`, label, fn, {
            ...opts,
            title: `${opts?.title || label} · ${item.label}`
          });
          tools.append(
            tool('move-left', '←', () => controller.move(item.id, -1), { title: tr('向左移动', 'Move left'), disabled: libIdx <= 0 }),
            tool('move-right', '→', () => controller.move(item.id, 1), { title: tr('向右移动', 'Move right'), disabled: libIdx < 0 || libIdx >= items.length - 1 }),
            tool('pin', item.pinned ? '★' : '☆', () => controller.updateItem(item.id, { pinned: !item.pinned }), {
              title: item.pinned ? tr('取消收藏', 'Unpin') : tr('收藏置顶', 'Pin'),
              pressed: Boolean(item.pinned)
            }),
            tool('delete', '🗑', () => {
              const promptMsg = item.kind === 'link'
                ? tr('只从列表移除（绝不动原文件）？', 'Remove from list only (original file stays untouched)?')
                : tr('只删除托管副本？', 'Remove managed copy only?');
              if (win?.confirm?.(`${promptMsg}\n${item.label}`)) return controller.remove(item.id);
            }, { title: tr('删除', 'Delete') })
          );
          card.append(plCheck, pick, tools);
          if (mode === 'triptych-multi') {
            const slotTools = el('div', 'wp-tools');
            SLOT_LABELS.forEach(([cn, en], n) => {
              slotTools.append(tool(`assign-${n}`, tr(`${cn}屏`, en), () => {
                targetSlot = n;
                return playSingle(item.id, n);
              }, {
                pressed: slots[n] === item.id,
                title: tr(`设到${cn}屏`, `Set ${en}`)
              }));
            });
            card.append(slotTools);
          }
          grid.append(card);
        });

        lib.append(pageItems.length
          ? grid
          : el('p', 'wp-empty', (searchQuery || filterKind !== 'all')
            ? tr('没有匹配的壁纸。', 'No matching wallpapers.')
            : tr('媒体库为空。点击右上「+ 关联本地」、「同步 Steam WE」，或直接拖入视频/图片。', 'Your library is empty. Click "+ Link local", "Sync Steam WE", or drop files anywhere.')));

        if (totalPages > 1) {
          const pager = el('div', 'wp-pager');
          const pagerBtns = row();
          pagerBtns.append(btn('page-prev', '<', () => { page = Math.max(1, page - 1); draw(controller.state || state); }, { disabled: page <= 1 }));
          const pageSet = new Set([1, totalPages, page - 1, page, page + 1].filter(p => p >= 1 && p <= totalPages));
          const nums = [...pageSet].sort((a, b) => a - b);
          nums.forEach((p, idx) => {
            if (idx > 0 && p - nums[idx - 1] > 1) pagerBtns.append(el('span', '', '…'));
            pagerBtns.append(btn(`page-${p}`, String(p), () => { page = p; draw(controller.state || state); }, { pressed: p === page }));
          });
          pagerBtns.append(btn('page-next', '>', () => { page = Math.min(totalPages, page + 1); draw(controller.state || state); }, { disabled: page >= totalPages }));
          pager.append(el('span', '', `${tr('第', 'Page')} ${page} / ${totalPages} · ${tr('共', 'Total')} ${filtered.length}`), pagerBtns);
          lib.append(pager);
        }

        // --- Playlist Dock (always shows clear 💾 保存当前列表 + newest at front!) ---
        const dock = el('div', 'wp-pl-dock');
        dock.dataset.key = 'playlist-dock';
        const dockHead = el('div', 'wp-section-head');
        const dockLeft = row();
        dockLeft.append(el('h2', '', `${tr('播放列表', 'Playlist')} (${activePlaylistIds.length})`));
        if (activeSaved) {
          dockLeft.append(
            btn('playlist-fav', activeSaved.favorite ? '★' : '☆', () => controller.playlist({ action: 'toggleFavorite', playlistId: activeSaved.id }), {
              cls: 'wp-icon',
              pressed: Boolean(activeSaved.favorite),
              title: tr('收藏此播放列表', 'Favorite playlist')
            }),
            btn('playlist-rename', tr('重命名', 'Rename'), () => {
              renamingPlaylist = !renamingPlaylist;
              savingPlaylist = false;
              playlistDraft = renamingPlaylist ? activeSaved.name : '';
              draw(controller.state || state);
            }, { pressed: renamingPlaylist }),
            btn('playlist-delete', tr('删列表', 'Delete'), () => controller.playlist({ action: 'deleteSaved', playlistId: activeSaved.id }))
          );
        }

        const dockTools = row();

        // Always render an unmistakable "💾 保存当前列表" button!
        const saveCurrentLabel = activeSaved
          ? (playlistDirty ? tr('💾 保存当前列表 •', '💾 Save current •') : tr('💾 保存当前列表', '💾 Save current'))
          : tr('💾 保存当前列表', '💾 Save playlist');
        dockTools.append(
          btn('playlist-save-current', saveCurrentLabel, async () => {
            if (activeSaved) {
              const name = activeSaved.name;
              const count = activePlaylistIds.length;
              savingPlaylist = false;
              playlistDraft = '';
              await controller.playlist({ action: 'save', playlistId: activeSaved.id, name });
              if (!disposed) {
                showToast(tr(`已保存当前列表「${name}」(${count} 项)`, `Saved playlist "${name}" (${count} items)`), true);
              }
            } else {
              savingPlaylist = !savingPlaylist;
              renamingPlaylist = false;
              playlistDraft = '';
              draw(controller.state || state);
            }
          }, {
            cls: (playlistDirty || (!activeSaved && activePlaylistIds.length > 0)) ? 'wp-primary' : '',
            disabled: !activePlaylistIds.length,
            title: activeSaved
              ? tr(`保存当前改动到「${activeSaved.name}」`, `Save current items into "${activeSaved.name}"`)
              : tr('把当前队列保存为新的收藏播放列表', 'Save queue as a new playlist')
          })
        );

        if (activeSaved) {
          dockTools.append(
            btn('playlist-save-toggle', tr('另存新列表', 'Save as new'), () => {
              savingPlaylist = !savingPlaylist;
              renamingPlaylist = false;
              playlistDraft = '';
              draw(controller.state || state);
            }, { disabled: !activePlaylistIds.length })
          );
        }
        dockTools.append(
          btn('playlist-clear', tr('清空', 'Clear'), () => controller.playlist({ action: 'clear' }), { disabled: !activePlaylistIds.length })
        );
        dockHead.append(dockLeft, dockTools);
        dock.append(dockHead);

        const renaming = renamingPlaylist && activeSaved;
        if (savingPlaylist || renaming) {
          const saveRow = row();
          const nameInput = el('input', 'wp-pl-input');
          nameInput.type = 'text';
          nameInput.value = playlistDraft;
          nameInput.placeholder = renaming ? tr('播放列表新名称...', 'New name...') : tr('输入新播放列表名称...', 'New playlist name...');
          nameInput.dataset.key = 'playlist-save-input';
          nameInput.oninput = () => { playlistDraft = nameInput.value; };
          const closeRow = () => { savingPlaylist = false; renamingPlaylist = false; playlistDraft = ''; };
          const commitSave = async () => {
            const name = nameInput.value.trim();
            if (!name) return;
            closeRow();
            if (renaming) {
              await controller.playlist({ action: 'renameSaved', playlistId: activeSaved.id, name });
            } else {
              await controller.playlist({ action: 'save', name });
              if (!disposed) showToast(tr(`已保存新列表「${name}」`, `Saved playlist "${name}"`), true);
            }
          };
          nameInput.onkeydown = e => {
            if (e.key === 'Enter') { e.preventDefault(); act(commitSave); }
            else if (e.key === 'Escape') { closeRow(); draw(controller.state || state); }
          };
          saveRow.append(
            nameInput,
            btn('playlist-save-confirm', renaming ? tr('确认改名', 'Rename') : tr('确认保存', 'Save'), commitSave, { cls: 'wp-primary' }),
            btn('playlist-save-cancel', tr('取消', 'Cancel'), () => { closeRow(); draw(controller.state || state); })
          );
          dock.append(saveRow);
        }

        // Rotation lives here: it always plays through this playlist.
        const rotating = Boolean(state.autoRotateEnabled);
        const playable = activePlaylistIds.filter(id => byId.has(id));
        const curRotateSec = Number.isFinite(Number(state.autoRotateIntervalSec)) && Number(state.autoRotateIntervalSec) >= 10
          ? Math.round(Number(state.autoRotateIntervalSec))
          : 300;
        const intervalOptions = [
          ['30', '30 秒', '30 sec'],
          ['60', '1 分钟', '1 min'],
          ['180', '3 分钟', '3 min'],
          ['300', '5 分钟', '5 min'],
          ['600', '10 分钟', '10 min'],
          ['1800', '30 分钟', '30 min'],
          ['3600', '1 小时', '1 hour']
        ];
        if (!intervalOptions.some(([id]) => Number(id) === curRotateSec)) {
          intervalOptions.push([String(curRotateSec), `${curRotateSec} 秒`, `${curRotateSec}s`]);
        }
        const playRow = el('div', 'wp-pl-play');
        const orderSeg = el('div', 'wp-seg');
        for (const [order, cn, en] of [['sequential', '顺序', 'In order'], ['random', '随机', 'Shuffle']]) {
          orderSeg.append(btn(`rotate-order-${order}`, tr(cn, en), () => controller.config({ autoRotateOrder: order }), {
            pressed: (state.autoRotateOrder || 'sequential') === order
          }));
        }
        playRow.append(
          btn('playlist-rotate', rotating ? tr('⏹ 停止轮播', '⏹ Stop rotating') : tr('▶ 轮播此列表', '▶ Rotate this list'), async () => {
            if (rotating) return controller.config({ autoRotateEnabled: false });
            const st = controller.state || state;
            if (!playable.includes(st.activeId) || st.backdropMode === 'web') await selectWallpaper(playable[0]);
            return controller.config({ autoRotateEnabled: true, autoRotateScope: 'playlist' });
          }, {
            cls: rotating ? '' : 'wp-primary',
            pressed: rotating,
            disabled: !rotating && playable.length < 2,
            title: playable.length < 2 ? tr('列表里至少要有 2 项才能轮播', 'Add at least 2 items to rotate') : ''
          }),
          btn('playlist-prev', '⏮', () => stepPlaylist('prev'), { cls: 'wp-icon', disabled: !playable.length, title: tr('列表上一张', 'Previous in list') }),
          btn('playlist-next', '⏭', () => stepPlaylist('next'), { cls: 'wp-icon', disabled: !playable.length, title: tr('列表下一张', 'Next in list') }),
          orderSeg,
          select('autoRotateIntervalSec', tr('每隔', 'Every'), intervalOptions, { parse: Number, value: curRotateSec }),
          layoutField
        );
        dock.append(playRow);

        if (sortedPlaylists.length > 0) {
          const chips = row();
          sortedPlaylists.forEach(pl => {
            chips.append(btn(`playlist-chip-${pl.id}`, `${pl.favorite ? '★ ' : ''}${pl.name} (${Array.isArray(pl.itemIds) ? pl.itemIds.length : 0})`,
              () => controller.playlist({ action: 'load', playlistId: pl.id, activate: true }), {
                cls: 'wp-pill',
                pressed: state.activePlaylistId === pl.id
              }));
          });
          dock.append(chips);
        }

        if (activePlaylistIds.length > 0) {
          const strip = el('div', 'wp-pl-strip');
          activePlaylistIds.forEach((id, plIdx) => {
            const plItem = byId.get(id);
            if (!plItem) return;
            const cell = el('div', 'wp-pl-item');
            cell.dataset.active = String(mode === 'triptych-multi' ? slots.includes(id) : state.activeId === id);
            const playBtn = btn(`pl-play-${id}`, '', () => (mode === 'triptych-multi' ? selectWallpaper(id, targetSlot) : selectWallpaper(id)), {
              cls: 'wp-pick',
              title: plItem.label
            });
            playBtn.append(thumb(plItem));
            const ops = el('div', 'wp-pl-ops');
            ops.append(
              btn(`pl-left-${id}`, '←', () => controller.playlist({ action: 'moveItem', itemId: id, direction: 'left' }), { disabled: plIdx <= 0 }),
              btn(`pl-right-${id}`, '→', () => controller.playlist({ action: 'moveItem', itemId: id, direction: 'right' }), { disabled: plIdx >= activePlaylistIds.length - 1 }),
              btn(`pl-rm-${id}`, '×', () => controller.playlist({ action: 'removeItem', itemId: id }))
            );
            cell.append(playBtn, el('span', 'wp-name', plItem.label), ops);
            strip.append(cell);
          });
          dock.append(strip);
        } else {
          dock.append(el('p', 'wp-note', tr('点击壁纸卡片右上角 + 即可加入列表最前面，支持随时保存为收藏列表。', 'Click + on any wallpaper card to prepend it here, then save anytime.')));
        }
        lib.append(dock);
      }

      frame.append(lib);
      commitFrame();

      function commitFrame() {
        if (recordingInput) recordInput(null);
        screen.replaceChildren(frame);
        scheduleRotateRefresh(state);
        observeBrowserStage(state);
        if (focused) {
          const nextFocus = Array.from(screen.querySelectorAll('[data-key]')).find(n => n.dataset.key === focused);
          if (nextFocus) {
            nextFocus.focus({ preventScroll: true });
            if (caretStart !== null && typeof nextFocus.setSelectionRange === 'function') {
              try { nextFocus.setSelectionRange(caretStart, caretEnd ?? caretStart); } catch {}
            }
          }
        }
      }
    }

    const empty = {
      enabled: false,
      backdropMode: 'wallpaper',
      webUrl: '',
      webUseSmartEmbed: true,
      webMuted: false,
      webBookmarks: [],
      webHistory: [],
      hotkeys: { ...(engineApi?.DEFAULT_HOTKEYS || {}) },
      items: [],
      history: [],
      triptychSlots: ['', '', ''],
      activePlaylistIds: [],
      activePlaylistId: '',
      playlists: [],
      dimOpacity: 0.35,
      blurPx: 0,
      playbackRate: 1,
      muted: true,
      volume: 0.7,
      glassShell: true,
      triptychEconomy: 'auto',
      fitPosition: 'center',
      pauseOnBlur: false,
      pauseOnHidden: false,
      respectReducedMotion: true,
      autoRotateEnabled: false,
      autoRotateIntervalSec: 300,
      autoRotateOrder: 'sequential',
      autoRotatePinnedOnly: false,
      autoRotateScope: 'auto',
      nextRotateAt: 0
    };
    draw(empty);

    const onViewportMove = () => {
      if (!disposed) {
        syncBrowserDock(controller.state);
        syncGridCols({ redraw: true });
      }
    };
    win?.addEventListener?.('resize', onViewportMove);
    container.addEventListener?.('scroll', onViewportMove, { passive: true });
    if (typeof win?.ResizeObserver === 'function') {
      rootResizeObserver = new win.ResizeObserver(() => {
        if (!disposed && panelVisible) syncGridCols({ redraw: true });
      });
      try { rootResizeObserver.observe(root); } catch {}
    }

    const onPointerStart = () => { pointerDown = true; };
    const onPointerEnd = () => {
      if (!pointerDown) return;
      pointerDown = false;
      if (deferredDrawState && !disposed) {
        const next = deferredDrawState;
        deferredDrawState = null;
        const setFn = typeof win?.setTimeout === 'function' ? win.setTimeout.bind(win) : setTimeout;
        deferredFlushTimer = setFn(() => {
          deferredFlushTimer = null;
          if (!disposed && !pointerDown) draw(controller.state || next);
        }, 0);
      }
    };
    root.addEventListener('pointerdown', onPointerStart, true);
    root.addEventListener('mousedown', onPointerStart, true);
    win?.addEventListener?.('pointerup', onPointerEnd, true);
    win?.addEventListener?.('pointercancel', onPointerEnd, true);
    win?.addEventListener?.('mouseup', onPointerEnd, true);

    const refresh = () => {
      if (!disposed && !doc.hidden) return act(() => controller.refresh());
    };
    const onWindowFocus = () => {
      if (disposed || doc.hidden) return;
      // Moving from an embedded <webview> onto a toolbar button fires window.focus
      // on mousedown; debounce so we never rebuild DOM before the click completes.
      if (focusRefreshTimer !== null) {
        const clearFn = typeof win?.clearTimeout === 'function' ? win.clearTimeout.bind(win) : clearTimeout;
        clearFn(focusRefreshTimer);
      }
      const setFn = typeof win?.setTimeout === 'function' ? win.setTimeout.bind(win) : setTimeout;
      focusRefreshTimer = setFn(() => {
        focusRefreshTimer = null;
        if (!disposed && !doc.hidden && !pointerDown) void refresh();
      }, 260);
    };
    win?.addEventListener?.('focus', onWindowFocus);
    const instance = {
      controller,
      engine,
      overlayMode,
      externalEngine,
      ready: act(() => controller.refresh()),
      refresh,
      onVisibilityChange(visible) {
        panelVisible = Boolean(visible);
        if (!panelVisible) {
          detachStageObserver();
          controlEngine()?.setWebViewportRect?.(null);
        } else {
          syncGridCols({ redraw: true });
          observeBrowserStage(controller.state);
        }
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        clearRotateTimer();
        clearToastTimer();
        clearVolumeTimer();
        clearFocusRefreshTimer();
        detachStageObserver();
        if (rootResizeObserver) {
          try { rootResizeObserver.disconnect(); } catch {}
          rootResizeObserver = null;
        }
        controlEngine()?.setWebViewportRect?.(null);
        root.removeEventListener('pointerdown', onPointerStart, true);
        root.removeEventListener('mousedown', onPointerStart, true);
        win?.removeEventListener?.('pointerup', onPointerEnd, true);
        win?.removeEventListener?.('pointercancel', onPointerEnd, true);
        win?.removeEventListener?.('mouseup', onPointerEnd, true);
        win?.removeEventListener?.('focus', onWindowFocus);
        win?.removeEventListener?.('resize', onViewportMove);
        container.removeEventListener?.('scroll', onViewportMove);
        win?.removeEventListener?.('pagehide', leave);
        if (recordingInput) recordInput(null);
        controller.dispose();
        engine?.dispose();
        root.remove();
        style.remove();
        mounts.delete(container);
      }
    };
    function leave(event) {
      if (!event?.persisted) instance.dispose();
    }
    win?.addEventListener?.('pagehide', leave);
    mounts.set(container, instance);
    return instance;
  }

  globalThis.__agyWallpaperStudio = { mount, createStudioController };
})();
