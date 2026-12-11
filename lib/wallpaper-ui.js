(() => {
  'use strict';

  const ACCEPT = 'image/*,video/mp4,video/webm,video/quicktime,video/x-matroska,.gif,.webp,.avif,.png,.jpg,.jpeg,.mp4,.webm,.mov,.m4v,.mkv';
  const LAYOUTS = [
    ['auto', '自动', 'Auto'], ['cover', '铺满', 'Cover'], ['contain', '适应', 'Contain'],
    ['blur-wings', '柔光侧翼', 'Blur wings'], ['tile-x', '横向平铺', 'Tile across'],
    ['triptych-sync', '三屏同播', 'Synced triptych'], ['triptych-multi', '三屏混搭', 'Mixed triptych']
  ];
  const SLOT_LABELS = [['左', 'Left'], ['中', 'Center'], ['右', 'Right']];
  const HOTKEY_GROUPS = [
    ['播放控制', 'Playback', [
      ['togglePause', '暂停/继续壁纸', 'Pause / resume wallpaper'], ['toggleMute', '静音/取消静音', 'Mute / unmute'],
      ['nextWallpaper', '下一张壁纸', 'Next wallpaper'], ['prevWallpaper', '上一张壁纸', 'Previous wallpaper'],
      ['toggleStop', '开启/关闭壁纸引擎', 'Enable / disable engine'], ['seekForward', '快进 10 秒', 'Forward 10 seconds'],
      ['seekBackward', '快退 10 秒', 'Back 10 seconds']
    ]],
    ['窗口与模式', 'Window and mode', [
      ['toggleHud', '唤出/固定控制条', 'Show / pin controls'], ['togglePeek', '一键透视看片', 'Peek at backdrop'],
      ['toggleWebInteract', '网页原地全屏交互', 'Interact with web backdrop'], ['toggleMode', '切换壁纸/网页模式', 'Switch backdrop mode']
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
   *
   * Anything else — a remote origin, a scheme other than http/https, credentials
   * in the URL — is rejected loudly: a wallpaper API must never be reachable
   * off-machine.
   */
  function resolveApiRoot(apiBase) {
    const raw = typeof apiBase === 'string' ? apiBase.trim() : '';
    if (!raw) return { origin: '', base: '/api/wallpaper' };
    if (/^\/\//.test(raw)) throw new Error('Wallpaper API must not be protocol-relative');
    // Reject dot-segments before URL normalization can hide them.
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
      // Mounted inside the host window the Studio is cross-origin, so every
      // root-relative `/api/wallpaper/...` URL must be rebased or all thumbnails
      // would silently fail to load.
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
            // A missing decoder must not block importing the original file.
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
                // Poster upload is best-effort; the media file itself is already saved.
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
html:has(.wp-studio:not([data-agy-aurora-overlay=on])){min-height:100%;background:#121924}body:has(.wp-studio:not([data-agy-aurora-overlay=on])){margin:0}
.wp-studio{font:14px/1.5 system-ui,sans-serif;color:#f3f6fc;color-scheme:dark;max-width:1220px;margin:auto;padding:clamp(12px,3vw,42px);--edge:#ffffff32;--glass:rgba(20,28,38,.78);--accent:#a5e4d3}
.wp-studio[data-glass=off] .wp-pane{background:#141c26;backdrop-filter:none}
.wp-studio *{box-sizing:border-box}.wp-studio :focus-visible{outline:3px solid var(--accent);outline-offset:3px}.wp-studio [hidden]{display:none!important}
.wp-studio h1,.wp-studio h2,.wp-studio h3,.wp-studio p{margin:0}.wp-studio h1{font-size:clamp(25px,4vw,44px);line-height:1.15;letter-spacing:-.035em}.wp-studio h2{font-size:18px}.wp-studio h3{font-size:14px}
.wp-studio .wp-pane{border:1px solid var(--edge);border-radius:18px;background:var(--glass);padding:clamp(14px,2vw,25px);margin-block:12px;backdrop-filter:blur(12px)}
.wp-studio .wp-top,.wp-studio .wp-row,.wp-studio .wp-section-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.wp-studio .wp-top,.wp-studio .wp-section-head{justify-content:space-between;gap:12px}.wp-studio .wp-top{margin-bottom:18px}.wp-studio .wp-row+.wp-row{margin-top:10px}
.wp-studio .wp-kicker,.wp-studio .wp-badge{font:bold 11px/1.4 ui-monospace,monospace;letter-spacing:.1em;color:var(--accent)}.wp-studio .wp-sub{color:#c1cad6}.wp-studio .wp-note{font-size:12px;color:#d5dde8}.wp-studio .wp-status:not(:empty){display:flex;align-items:center;justify-content:space-between;gap:10px;background:#19212fef;border:1px solid var(--edge);border-left:3px solid var(--accent);padding:9px 12px;border-radius:8px;margin-bottom:8px}.wp-studio .wp-status[data-tone=error]{background:rgba(48,18,24,.92);border-color:rgba(248,113,113,.55);border-left-color:#f87171;color:#fee2e2}.wp-studio .wp-status-close{border:0;background:transparent;color:inherit;padding:0 5px;font-size:16px;line-height:1;cursor:pointer;opacity:.8}.wp-studio .wp-status-close:hover{opacity:1;background:#ffffff18}.wp-studio .wp-toast{position:fixed;top:18px;left:50%;transform:translateX(-50%);z-index:2147483647;max-width:min(560px,calc(100vw - 32px));pointer-events:auto;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 14px;border-radius:11px;border:1px solid rgba(248,113,113,.6);background:rgba(36,16,20,.94);color:#fee2e2;box-shadow:0 12px 32px rgba(0,0,0,.45);backdrop-filter:blur(12px);font-size:13px}.wp-studio .wp-toast[data-tone=ok]{border-color:rgba(52,211,153,.6);background:rgba(12,34,26,.94);color:#d1fae5}.wp-studio .wp-thumb-flags{position:absolute;left:6px;bottom:6px;display:inline-flex;gap:4px;pointer-events:none}.wp-studio .wp-link-badge{padding:2px 7px;border-radius:999px;font-size:10.5px;font-weight:700;background:rgba(16,185,129,.9);color:#fff}.wp-studio .wp-missing-badge{padding:2px 7px;border-radius:999px;font-size:10.5px;font-weight:700;background:rgba(220,38,38,.94);color:#fff}
.wp-studio button,.wp-studio select{font:inherit;color:inherit;background:#344050cf;border:1px solid var(--edge);border-radius:8px;padding:6px 10px;cursor:pointer}.wp-studio button:hover:not(:disabled){background:#435367}.wp-studio button:disabled{opacity:.5;cursor:not-allowed}.wp-studio .wp-pill{border-radius:999px}.wp-studio button[aria-pressed=true],.wp-studio button[aria-selected=true],.wp-studio button.wp-primary{color:#11251f;background:var(--accent);border-color:var(--accent)}
.wp-studio .wp-view{min-height:clamp(60px,15vh,180px);display:flex;align-items:flex-end}.wp-studio .wp-caption{padding:3px 9px;border-radius:12px;color:#fff;background:#16202ce8;font-size:12px}
.wp-studio .wp-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(194px,100%),1fr));gap:11px;margin-top:14px}.wp-studio .wp-card,.wp-studio .wp-slot{background:#1b2533e6;border:1px solid var(--edge);border-radius:11px;overflow:hidden;min-width:0}.wp-studio .wp-card[data-active=true],.wp-studio .wp-card[data-in-slot=true]{border-color:var(--accent)}
.wp-studio .wp-pick{width:100%;padding:0;text-align:left;background:transparent;border:none;border-radius:0}.wp-studio .wp-thumb-wrap{position:relative;display:block}.wp-studio .wp-thumb{height:115px;width:100%;object-fit:cover;background:#303c4d;display:block}.wp-studio .wp-slot-badge{position:absolute;bottom:6px;right:6px;padding:2px 7px;border-radius:999px;font-size:11px;font-weight:700;background:var(--accent);color:#11251f;box-shadow:0 1px 4px rgba(0,0,0,.35);pointer-events:none}.wp-studio .wp-card{position:relative}.wp-studio .wp-pl-check{position:absolute;top:6px;right:6px;z-index:3;width:24px;height:24px;padding:0;border-radius:6px;border:1.5px solid rgba(255,255,255,.68);background:rgba(15,18,24,.8);color:#fff;font-size:14px;font-weight:700;line-height:1;display:grid;place-items:center;box-shadow:0 1px 4px rgba(0,0,0,.35);transition:background 120ms ease,border-color 120ms ease,transform 100ms ease}.wp-studio .wp-pl-check:hover{background:color-mix(in srgb,var(--accent) 32%,rgba(15,18,24,.92));border-color:var(--accent);transform:scale(1.06)}.wp-studio .wp-pl-check[aria-pressed=true]{background:var(--accent);border-color:var(--accent);color:#11251f}.wp-studio .wp-filter-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-top:12px}.wp-studio .wp-search{flex:1 1 180px;min-width:150px;max-width:300px;background:#16202ce8;color:inherit;border:1px solid var(--edge);border-radius:8px;padding:6px 10px;font:inherit}.wp-studio .wp-pager{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-top:12px;font-size:12px;color:#c1cad6}.wp-studio .wp-pl-dock{margin-top:14px;padding:12px;border:1px solid var(--edge);border-radius:12px;background:#16202cd8;display:grid;gap:10px}.wp-studio .wp-pl-strip{display:flex;gap:8px;overflow-x:auto;padding-bottom:4px}.wp-studio .wp-pl-item{width:96px;flex:none;background:#1b2533e6;border:1px solid var(--edge);border-radius:8px;padding:5px;display:grid;gap:4px}.wp-studio .wp-pl-item[data-active=true]{border-color:var(--accent)}.wp-studio .wp-pl-item .wp-thumb{height:52px;border-radius:5px}.wp-studio .wp-pl-ops{display:flex;gap:3px}.wp-studio .wp-pl-ops button{flex:1;padding:2px 4px;font-size:11px}.wp-studio .wp-pl-input{background:#16202ce8;color:inherit;border:1px solid var(--edge);border-radius:8px;padding:5px 9px;font:inherit;min-width:150px}.wp-studio .wp-placeholder{display:grid;place-items:center;color:#d3dfed;font-size:11px;letter-spacing:.08em}.wp-studio .wp-copy{display:grid;padding:9px 10px;gap:4px}.wp-studio .wp-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.wp-studio .wp-tools{display:flex;gap:4px;padding:0 9px 10px;flex-wrap:wrap}.wp-studio .wp-tools button{font-size:12px;padding:4px 7px}
.wp-studio .wp-slots{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-block:12px 8px}.wp-studio .wp-slot{display:flex;flex-direction:column;cursor:pointer;transition:border-color 120ms ease,box-shadow 120ms ease,background-color 120ms ease}.wp-studio .wp-slot:hover{border-color:color-mix(in srgb,var(--accent) 60%,var(--edge))}.wp-studio .wp-slot[data-selected=true]{border-color:var(--accent);box-shadow:0 0 0 1px color-mix(in srgb,var(--accent) 45%,transparent);background:#20323ee8}.wp-studio .wp-slot .wp-thumb{height:72px}.wp-studio .wp-slot-head{display:flex;align-items:center;justify-content:space-between;gap:6px}.wp-studio .wp-slot-editing{padding:1px 7px;border-radius:999px;font-size:11px;font-weight:700;background:var(--accent);color:#11251f;white-space:nowrap}.wp-studio .wp-slot-select{width:calc(100% - 16px);margin:0 8px 9px;padding:4px 7px;font-size:12px;min-width:0}.wp-studio .wp-slot-tip{margin:0 0 10px}
.wp-studio .wp-history{display:grid;gap:8px;padding:0;list-style:none;margin:14px 0}.wp-studio .wp-history-btn{display:flex;align-items:center;gap:10px;text-align:left;width:100%;padding:6px 10px}.wp-studio .wp-history-btn .wp-thumb{width:54px;height:36px;border-radius:6px;flex:none}.wp-studio .wp-history-meta{display:grid;min-width:0;flex:1}
.wp-studio summary{font-weight:650;cursor:pointer}.wp-studio .wp-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(225px,100%),1fr));gap:12px;margin-top:14px}.wp-studio label,.wp-studio .wp-field{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.wp-studio input{accent-color:var(--accent)}.wp-studio input[type=range]{width:95px}.wp-studio .wp-field{justify-content:space-between;background:#ffffff0c;padding:7px 9px;border-radius:8px}
.wp-studio .wp-drop{border:1px dashed #a5e4d396;border-radius:12px;padding:12px;margin-top:12px}.wp-studio[data-drag=true] .wp-drop{background:#427263}.wp-studio .wp-empty{padding:16px 0 8px}.wp-studio button,.wp-studio input,.wp-studio select{max-width:100%}
.wp-studio .wp-modes{display:flex;gap:4px;width:fit-content;max-width:100%;padding:4px;margin-bottom:16px;border:1px solid var(--edge);background:#111923;border-radius:12px}.wp-studio .wp-modes button{border-color:transparent;font-weight:650}.wp-studio .wp-web{display:grid;gap:10px;margin:12px 0}.wp-studio .wp-url{min-width:120px;flex:1 1 280px;max-width:none}.wp-studio .wp-bookmark{display:inline-flex;max-width:100%;gap:2px}.wp-studio .wp-short{display:inline-block;max-width:min(260px,56vw);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.wp-studio .wp-hotkeys{display:grid;gap:6px;margin-top:10px}.wp-studio .wp-hotkeys h3{margin-top:6px;color:var(--accent)}.wp-studio .wp-binding{display:grid;grid-template-columns:minmax(0,1fr) minmax(100px,13em) auto;gap:6px;align-items:center;max-width:580px}.wp-studio .wp-binding input{width:100%;min-width:0;cursor:pointer}.wp-studio .wp-binding input[aria-invalid=true]{outline:2px solid #ff7777;border-color:#ff7777}.wp-studio .wp-hotkeys .wp-error{color:#ffaaaa;min-height:1.4em}.wp-studio .wp-hotkeys>button{justify-self:start}
@media(max-width:540px){.wp-studio{padding:8px}.wp-studio .wp-pane{padding:12px;border-radius:12px}.wp-studio .wp-top{align-items:flex-start}.wp-studio .wp-card .wp-thumb{height:100px}}
.wp-studio[data-agy-aurora-embed=true]{padding:4px}
.wp-studio[data-agy-aurora-embed=true] .wp-pane{border-radius:14px}
/* Mounted natively in the host window: translucent dark frosted glass so the
   live backdrop video/web page keeps shining through — never opaque white. */
.wp-studio[data-agy-aurora-overlay=on]{max-width:none;margin:0;padding:14px 16px 42px;background:rgba(14,12,16,.34);border-radius:0;color:#f6f1ee;--edge:rgba(255,255,255,.14);--glass:rgba(18,16,22,.52);--accent:#a5e4d3}
.wp-studio[data-agy-aurora-overlay=on][data-glass=off]{background:rgba(14,12,16,.78)}
.wp-studio[data-agy-aurora-overlay=on] .wp-pane{background:var(--glass);backdrop-filter:blur(14px) saturate(130%);-webkit-backdrop-filter:blur(14px) saturate(130%);box-shadow:0 12px 34px rgba(0,0,0,.30)}
.wp-studio[data-agy-aurora-overlay=on] .wp-card,.wp-studio[data-agy-aurora-overlay=on] .wp-slot,.wp-studio[data-agy-aurora-overlay=on] .wp-pl-item,.wp-studio[data-agy-aurora-overlay=on] .wp-pl-dock{background:rgba(24,21,28,.62)}
.wp-studio[data-agy-aurora-overlay=on] .wp-close{display:inline-flex;align-items:center;gap:6px;border-radius:999px;padding:6px 14px;font-weight:650;border-color:color-mix(in srgb,var(--accent) 55%,transparent);background:rgba(12,10,14,.55)}
.wp-studio[data-agy-aurora-overlay=on] .wp-close:hover{background:color-mix(in srgb,var(--accent) 26%,rgba(12,10,14,.7))}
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
    let tab = 'library';
    let targetSlot = 0;
    let searchQuery = '';
    let filterKind = 'all';
    let page = 1;
    let savingPlaylist = false;
    let playlistDraft = '';
    let webDraft = null;
    let recordingInput = null;
    let rotateTimer = null;
    let toastTimer = null;
    let volumeTimer = null;
    let pendingVolume = null;
    let disposed = false;
    const tr = (cn, en) => (zh ? cn : en);

    // --- overlay / external-engine mode ------------------------------------
    //
    // `noBackdropEngine: true` means the host window already owns the live
    // `WallpaperEngine` that paints the backdrop, so this Studio must never create
    // a second one. Every button that used to act on its own preview engine is
    // routed to `externalEngine` instead, and `onStateSync` keeps the host's
    // engine in step with whatever the Studio just changed.
    const overlayMode = options.noBackdropEngine === true;
    const externalEngine = options.externalEngine || null;
    const onStateSync = typeof options.onStateSync === 'function' ? options.onStateSync : null;
    const onClose = typeof options.onClose === 'function' ? options.onClose : null;

    /** The engine Studio controls act on: the host's live one, else the preview. */
    function controlEngine() {
      return (overlayMode ? externalEngine : null) || engine || externalEngine;
    }

    function notifyStateSync(state) {
      if (!onStateSync || disposed || !state) return;
      try { onStateSync(state); } catch { /* a host callback never breaks the Studio */ }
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

    function stepOrRandom(dir, state) {
      const curState = state || controller.state || {};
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

    function el(tag, cls, text) {
      const node = doc.createElement(tag);
      if (cls) node.className = cls;
      if (text !== undefined) node.textContent = text;
      return node;
    }

    const style = el('style', '', STYLE);
    style.id = 'agy-wallpaper-studio-style';
    const root = el('div', 'wp-studio');
    // Inside the host's overlay (`?embed=1`) the panel is already framed by the
    // app shell, so it tightens its own padding instead of nesting two gutters.
    if (options.embed === true) {
      root.dataset.agyAuroraEmbed = 'on';
      root.setAttribute('data-agy-aurora-embed', 'on');
    }
    // Mounted natively as a DOM overlay: translucent glass over the live backdrop,
    // a crisp close affordance, and no page-level background repaint.
    if (overlayMode) {
      root.dataset.agyAuroraOverlay = 'on';
      root.setAttribute('data-agy-aurora-overlay', 'on');
      root.setAttribute('role', 'region');
    }
    const screen = el('div');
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
      }, 6000);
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

    // In overlay mode the host window already owns the one live engine, so no
    // second `WallpaperEngine` is ever created (that duplicate is what painted a
    // white/opaque rectangle over the backdrop and double-played the media).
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

    // When the Studio runs as a secondary preview surface (alongside the primary
    // Antigravity backdrop), its local <video> must stay silent or the same media
    // file plays audio twice. Only the preview engine is muted; every control in
    // this panel still reads/writes the real `muted`/`volume` state, so clicking
    // Unmute or dragging Volume reaches the primary window with zero echo.
    const studioMutePreview = options.studioMutePreview === true;
    const previewState = state => (studioMutePreview && state ? { ...state, muted: true, webMuted: true } : state);

    const applyPreview = state => Promise.resolve(engine?.applyState(previewState(state))).catch(err => {
      if (!disposed) setBanner(engineStatus, err?.message || String(err), true);
    });

    const controller = createStudioController({
      ...options,
      fetch: fetcher,
      capturePoster,
      onChange(state) {
        if (!disposed) {
          draw(state);
          applyPreview(state);
          // In overlay mode the host's live engine *is* the preview: hand it the
          // new state so the backdrop updates in the same tick.
          notifyStateSync(state);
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
        setBanner(status, `${tr('已零复制关联', 'Linked zero-copy')}: ${count}`, false);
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
      setBanner(status, msg, false);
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
      // The host engine owns the global key handler: while a shortcut is being
      // recorded it must stop swallowing the combination the user is pressing.
      const target = controlEngine();
      target?.setHotkeyRecording?.(Boolean(input));
    }

    function makeHotkeys(state, open) {
      const pane = el('details', 'wp-pane wp-keys-pane');
      pane.open = open;
      const heading = el('summary', '', tr('热键设置 / Hotkeys', 'Hotkeys'));
      heading.dataset.key = 'hotkeys';
      const body = el('div', 'wp-hotkeys');
      body.append(el('p', 'wp-note', tr(
        '点击输入框后按下组合键即可录制（必须包含 Ctrl、Shift 或 Alt，如 Alt+0、Shift+Ctrl+B）。红色边框表示无效或冲突。',
        'Select a field and press a shortcut with Ctrl, Shift or Alt. A red border means the shortcut is invalid or already in use.'
      )));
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
              error.textContent = clash ? tr('该热键已被其他操作使用。', 'That shortcut is already in use.') : tr('请使用含 Ctrl、Shift 或 Alt 的有效组合键。', 'Use a valid shortcut with Ctrl, Shift or Alt.');
              return;
            }
            input.blur();
            input.value = combo;
            void act(() => controller.config({ hotkeys: { [action]: combo } }));
          });
          row.append(el('span', '', label), input, btn(`clear-key-${action}`, '×', () => controller.config({ hotkeys: { [action]: '' } }), { title: tr(`清除热键：${label}`, `Clear shortcut: ${label}`) }));
          body.append(row);
        }
      }
      body.append(error, btn('reset-hotkeys', tr('恢复默认热键', 'Restore default hotkeys'), () => controller.config({ resetHotkeys: true })));
      pane.append(heading, body);
      return pane;
    }

    function makeWebPanel(state, check) {
      const panel = el('section', 'wp-web');
      const bar = el('div', 'wp-row');
      const url = el('input', 'wp-search wp-url');
      url.type = 'text'; // Preserve selection when redraw restores this field.
      url.inputMode = 'url';
      url.autocomplete = 'off';
      url.spellcheck = false;
      url.dataset.key = 'web-url';
      url.setAttribute('aria-label', tr('网页网址', 'Web address'));
      url.placeholder = tr('输入 B站 / YouTube / 视频或动态网页网址...', 'Enter a Bilibili, YouTube, media or web URL...');
      url.value = webDraft ?? state.webUrl ?? '';
      url.addEventListener('input', () => { webDraft = url.value; });
      const address = raw => {
        let result;
        try { result = new URL(String(raw || '').trim()); } catch { /* Handled below */ }
        if (!result || !['http:', 'https:'].includes(result.protocol) || result.username || result.password) {
          throw new Error(tr('请输入不含登录凭据的 HTTP 或 HTTPS 网址。', 'Enter an HTTP or HTTPS URL without embedded credentials.'));
        }
        return result.href;
      };
      async function navigate(raw) {
        const target = address(raw);
        const previous = webDraft;
        webDraft = null;
        try { await controller.web({ action: 'navigate', url: target, activate: true }); }
        catch (err) { if (webDraft === null) webDraft = previous; throw err; }
      }
      url.addEventListener('keydown', e => {
        if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); void act(() => navigate(url.value)); }
      });
      const notPlaying = !state.enabled || !state.webUrl;

      /**
       * In-place fullscreen web control. As a native overlay, the panel must get
       * out of the way *before* the engine takes over the window, otherwise the
       * glass panel would sit on top of the very page the user wants to click.
       */
      const interactInPlace = () => {
        const target = controlEngine();
        if (overlayMode && onClose) onClose();
        target?.setWebInteractive?.(true);
      };

      bar.append(url, btn('web-navigate', tr('播放网页', 'Play webpage'), () => navigate(url.value), { cls: 'wp-primary' }),
        btn('web-interact', tr('⛶ 原地全屏操控', '⛶ Interact in place'), interactInPlace, { disabled: notPlaying }),
        btn('web-reload', tr('↻ 刷新', '↻ Reload'), () => controlEngine()?.reloadWeb?.(), { disabled: notPlaying }),
        btn('web-bookmark', tr('⭐ 收藏网址', '⭐ Bookmark URL'), () => controller.web({ action: 'saveBookmark', url: address(url.value) })));
      const options = el('div', 'wp-row');
      options.append(check('webUseSmartEmbed', tr('智能转嵌播放器（自动适配 B站 / YouTube）', 'Smart player embeds (Bilibili / YouTube)'), '', true),
        check('webMuted', tr('网页播放器静音', 'Mute web player')));
      const starters = el('div', 'wp-row');
      starters.append(el('span', 'wp-note', tr('快速开始', 'Try a backdrop')));
      for (const [key, name, link] of [
        ['shader', tr('动态着色器', 'Shadertoy demo'), 'https://www.shadertoy.com/embed/Ms2SD1?gui=false&t=10&paused=false&muted=true'],
        ['flower', tr('花朵短片', 'Flower video'), 'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4']
      ]) starters.append(btn(`web-demo-${key}`, name, () => navigate(link), { cls: 'wp-pill' }));
      panel.append(bar, options, starters, el('h3', '', tr('收藏网页书签', 'Bookmarked pages')));
      const bookmarks = el('div', 'wp-row');
      const saved = [...(state.webBookmarks || [])].sort((a, b) => Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)));
      if (!saved.length) bookmarks.append(el('span', 'wp-note', tr('暂无书签', 'No bookmarks yet')));
      for (const bm of saved) {
        const chip = el('div', 'wp-bookmark');
        const action = (kind, extra = {}) => controller.web({ action: kind, bookmarkId: bm.id, ...extra });
        chip.append(btn(`web-book-${bm.id}`, bm.title || bm.url, () => navigate(bm.url), { cls: 'wp-short', title: bm.url }),
          btn(`web-star-${bm.id}`, bm.favorite ? '★' : '☆', () => action('toggleBookmarkFavorite', { favorite: !bm.favorite }), { pressed: bm.favorite, title: tr('标星书签', 'Favorite bookmark') }),
          btn(`web-del-${bm.id}`, '×', () => action('deleteBookmark'), { title: tr('删除书签', 'Delete bookmark') }));
        bookmarks.append(chip);
      }
      const history = state.webHistory || [];
      const recent = el('div', 'wp-row');
      recent.append(el('h3', '', tr('最近访问网址', 'Recent pages')), btn('web-clear-history', tr('清空历史', 'Clear history'), () => controller.web({ action: 'clearHistory' }), { disabled: !history.length }));
      const visits = el('div', 'wp-row');
      if (!history.length) visits.append(el('span', 'wp-note', tr('暂无访问记录', 'No recent pages')));
      history.forEach((visit, i) => visits.append(btn(`web-history-${i}`, visit.title || visit.url, () => navigate(visit.url), { cls: 'wp-pill wp-short', title: visit.url })));
      panel.append(bookmarks, recent, visits);
      return panel;
    }

    function draw(state) {
      root.lang = zh ? 'zh-CN' : 'en';
      const activeEl = root.contains(doc.activeElement) ? doc.activeElement : null;
      const focused = activeEl ? activeEl.dataset.key : null;
      const caretStart = activeEl && typeof activeEl.selectionStart === 'number' ? activeEl.selectionStart : null;
      const caretEnd = activeEl && typeof activeEl.selectionEnd === 'number' ? activeEl.selectionEnd : null;
      const open = screen.querySelector('.wp-appearance-pane')?.open || false;
      const keysOpen = screen.querySelector('.wp-keys-pane')?.open || false;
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
      const canSwapPrev = Boolean(state.previousId && state.previousId !== state.activeId && byId.has(state.previousId));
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

      const frame = doc.createDocumentFragment();
      const row = () => el('div', 'wp-row');
      const pane = () => el('section', 'wp-pane');

      const controls = pane();
      const header = el('header', 'wp-top');
      const title = el('div');
      title.append(el('div', 'wp-kicker', 'AGY  /  POWERTOOLS'), el('h1', '', tr('壁纸工作室', 'Wallpaper Studio')));
      header.append(title, btn('language', zh ? 'English' : '简体中文', () => { zh = !zh; draw(controller.state || state); }));
      if (onClose) {
        // Only mounted as an overlay: a native panel needs a way back out.
        header.append(btn('close', tr('✕ 返回', '✕ Close'), () => onClose(), {
          cls: 'wp-close',
          title: tr('关闭面板', 'Close panel')
        }));
      }

      const transport = row();
      const layout = row();
      transport.append(
        btn('enabled', state.enabled ? tr('引擎已开启', 'Engine on') : tr('启用引擎', 'Enable engine'),
          () => controller.config({ enabled: !state.enabled }), { pressed: Boolean(state.enabled) }),
        btn('pause', state.paused ? tr('播放', 'Play') : tr('暂停', 'Pause'),
          () => controller.config({ paused: !state.paused }), { pressed: Boolean(state.paused) }),
        btn('mute', isMuted ? tr('🔇 已静音', '🔇 Muted') : `🔊 ${volPct}%`, toggleMuteAction, {
          pressed: !isMuted,
          title: isMuted ? tr('取消静音', 'Unmute') : tr('静音', 'Mute')
        }),
        btn('swap', tr('切回上一张', 'Swap previous'), () => controller.swapPrevious(), { disabled: !canSwapPrev })
      );
      for (const [dir, cn, en] of [['prev', '上一张', 'Previous'], ['next', '下一张', 'Next'], ['random', '随机', 'Shuffle']]) {
        transport.append(btn(dir, tr(cn, en), () => stepOrRandom(dir, controller.state || state), { disabled: !items.length }));
      }
      transport.append(btn('cinema-hud', tr('🎬 进度条 (Ctrl+Alt)', '🎬 Controls (Ctrl+Alt)'), () => {
        // In overlay mode this drives the host window's real engine, so the HUD
        // appears over the whole app instead of inside a little floating box.
        controlEngine()?.showCinemaHud?.(true);
      }, { disabled: !state.enabled }));

      layout.setAttribute('role', 'group');
      layout.setAttribute('aria-label', tr('布局', 'Layout'));
      LAYOUTS.forEach(([value, cn, en]) => {
        layout.append(btn(`layout-${value}`, tr(cn, en), () => controller.config({ layoutMode: value }), {
          cls: 'wp-pill',
          pressed: mode === value
        }));
      });

      function check(key, label, prefix = '', fallback = false) {
        const field = el('label', 'wp-field');
        const input = el('input');
        input.type = 'checkbox';
        input.dataset.key = prefix + key;
        input.checked = Boolean(state[key] ?? fallback);
        input.onchange = () => act(() => controller.config({ [key]: input.checked }));
        field.append(input, el('span', '', label));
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

      const dim = p => range('dimOpacity', tr('遮光', 'Dim'), 0, 85, 1, 100, '%', p, 0.35);
      const blur = p => range('blurPx', tr('模糊', 'Blur'), 0, 24, 1, 1, 'px', p, 0);
      const quick = row();
      quick.append(check('glassShell', tr('磨砂外壳', 'Glass shell'), 'quick-'), dim('quick-'), blur('quick-'));
      const switcher = el('div', 'wp-modes');
      switcher.setAttribute('role', 'group');
      switcher.setAttribute('aria-label', tr('背景模式', 'Backdrop mode'));
      for (const [id, label] of [['wallpaper', tr('🎬 壁纸引擎', '🎬 Wallpaper engine')], ['web', tr('🌐 网页播放模式', '🌐 Web backdrop')]]) {
        switcher.append(btn(`mode-${id}`, label, () => controller.web({ action: 'setMode', mode: id }), { pressed: (webMode ? 'web' : 'wallpaper') === id }));
      }
      controls.append(header, switcher);
      if (webMode) {
        controls.append(btn('enabled', state.enabled ? tr('引擎已开启', 'Engine on') : tr('启用引擎', 'Enable engine'), () => controller.config({ enabled: !state.enabled }), { pressed: state.enabled }), makeWebPanel(state, check));
      } else {
        controls.append(transport, layout);
      }
      controls.append(quick);
      const view = el('div', 'wp-view');
      view.append(el('span', 'wp-caption',
        `${tr('实时预览', 'Live preview')} · ${state.enabled ? (webMode ? state.webUrl : active?.label) || tr('未选择', 'No selection') : tr('引擎已关闭', 'Engine off')}`));
      frame.append(controls, makeHotkeys(state, keysOpen), view);
      if (webMode) { commitFrame(); return; }

      if (mode === 'triptych-multi') {
        const strip = pane();
        const panels = el('div', 'wp-slots');
        const actions = row();
        strip.append(el('h2', '', tr('三屏混搭', 'Triptych slots')));
        SLOT_LABELS.forEach(([cn, en], i) => {
          const slot = el('div', 'wp-slot');
          const isTarget = targetSlot === i;
          slot.dataset.slot = String(i);
          slot.dataset.selected = String(isTarget);
          slot.dataset.key = `slot-card-${i}`;
          slot.setAttribute('role', 'button');
          slot.tabIndex = 0;
          slot.setAttribute('aria-pressed', String(isTarget));
          const focusSlot = () => {
            targetSlot = i;
            draw(controller.state || state);
          };
          slot.addEventListener('click', focusSlot);
          slot.addEventListener('keydown', e => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              focusSlot();
            }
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
            if (sel.value) act(() => controller.select(sel.value, i));
          };
          slot.append(thumb(item || active), content, sel);
          panels.append(slot);
        });
        const tip = el('p', 'wp-note wp-slot-tip', tr(
          '点选上方「左/中/右屏」后直接点下方壁纸即可替换，或用下拉框 / 卡片「设左/设中/设右」一键指定',
          'Click Left/Center/Right above then click any wallpaper below, or use the dropdown / L/C/R buttons'
        ));
        tip.dataset.key = 'triptych-tip';
        actions.append(
          btn('slot-random', tr('随机三屏', 'Random 3'), () => stepOrRandom('random', controller.state || state), {
            cls: 'wp-primary',
            disabled: items.length < 2
          })
        );
        for (const [a, b] of [[0, 1], [1, 2], [0, 2]]) {
          actions.append(btn(`slot-swap-${a}-${b}`, `${tr(...SLOT_LABELS[a])} ↔ ${tr(...SLOT_LABELS[b])}`,
            () => controller.slots({ action: 'swap', from: a, to: b })));
        }
        actions.append(
          btn('slot-rotate', tr('轮换', 'Rotate'), () => controller.slots({ action: 'rotate', direction: 'right' })),
          btn('slot-fill', tr('当前壁纸填满三屏', 'Fill all from active'),
            () => controller.slots({ action: 'fillFromActive' }), { disabled: !active })
        );
        strip.append(panels, tip, actions);
        frame.append(strip);
      }

      const lib = pane();
      const sectionHead = el('div', 'wp-section-head');
      const tabs = row();
      tabs.setAttribute('role', 'tablist');
      for (const [key, cn, en] of [['library', '媒体库', 'Library'], ['history', '选择历史', 'Selection history']]) {
        tabs.append(btn(`tab-${key}`, tr(cn, en), () => { tab = key; draw(controller.state || state); }, {
          role: 'tab',
          selected: tab === key
        }));
      }
      const importGroup = row();
      importGroup.append(
        btn('pick-local', tr('+ 关联本地文件（零复制）', '+ Link local files (zero-copy)'), () => act(pickLocalList, { keepStatus: true }), { cls: 'wp-primary' }),
        btn('sync-steam-we', tr('同步 Steam WE', 'Sync Steam WE'), () => act(syncSteamWE, { keepStatus: true })),
        btn('import', tr('+ 复制导入', '+ Copy import'), () => picker.click())
      );
      sectionHead.append(tabs, importGroup);
      lib.append(sectionHead);

      if (tab === 'history') {
        const list = el('ol', 'wp-history');
        (state.history || []).forEach(id => {
          const item = byId.get(id);
          if (!item) return;
          const li = el('li');
          const restore = btn(`restore-${id}`, '', () => controller.select(id), {
            cls: 'wp-history-btn',
            title: `${tr('恢复', 'Restore')} ${item.label}`
          });
          const meta = el('span', 'wp-history-meta');
          const detailText = formatDetails(item);
          meta.append(
            el('strong', 'wp-name', item.label),
            el('span', 'wp-note', [
              item.mediaType === 'image' ? 'IMG' : (item.mediaType || 'IMG').toUpperCase(),
              detailText,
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
            : el('p', 'wp-empty', tr('选择壁纸后会在此显示。', 'Select a wallpaper to start your history.')),
          btn('clear-history', tr('清空历史', 'Clear history'), () => controller.clearHistory(), {
            disabled: !list.childElementCount
          })
        );
      } else {
        lib.append(el('p', 'wp-drop wp-note',
          tr('可拖入多个图片、GIF 或视频，或点击「同步 Steam WE」零复制同步全部壁纸与播放列表。', 'Drop images, GIFs or videos here, or click "Sync Steam WE" to link all wallpapers & playlists zero-copy.')));

        const filterBar = el('div', 'wp-filter-bar');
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
        const filters = row();
        for (const [k, cn, en] of [
          ['all', '全部', 'All'],
          ['video', '视频', 'Video'],
          ['image', '图/GIF', 'Image/GIF'],
          ['pinned', '收藏 ★', 'Pinned ★'],
          ['playlist', `播放列表中 (${activePlaylistIds.length})`, `In playlist (${activePlaylistIds.length})`]
        ]) {
          filters.append(btn(`filter-${k}`, tr(cn, en), () => {
            filterKind = k;
            page = 1;
            draw(controller.state || state);
          }, { pressed: filterKind === k }));
        }
        filterBar.append(search, filters);
        lib.append(filterBar);

        const q = searchQuery.trim().toLowerCase();
        const filtered = items.filter(it => {
          if (filterKind === 'video' && it.mediaType !== 'video') return false;
          if (filterKind === 'image' && it.mediaType !== 'image' && it.mediaType !== 'gif') return false;
          if (filterKind === 'pinned' && !it.pinned) return false;
          if (filterKind === 'playlist' && !activePlaylistSet.has(it.id)) return false;
          if (q && !`${it.label || ''} ${it.fileName || ''}`.toLowerCase().includes(q)) return false;
          return true;
        });
        const PAGE_SIZE = 20;
        const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
        if (page > totalPages) page = totalPages;
        if (page < 1) page = 1;
        const pageItems = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

        const grid = el('div', 'wp-grid');
        pageItems.forEach(item => {
          const libIdx = items.findIndex(x => x.id === item.id);
          const card = el('article', 'wp-card');
          const assignedSlots = mode === 'triptych-multi' ? [0, 1, 2].filter(n => slots[n] === item.id) : [];
          const inPl = activePlaylistSet.has(item.id);
          card.dataset.id = item.id;
          card.dataset.active = String(item.id === state.activeId);
          card.dataset.inSlot = String(assignedSlots.length > 0);
          card.dataset.inPlaylist = String(inPl);
          const plCheck = btn(`pl-check-${item.id}`, inPl ? '✓' : '+', () => controller.playlist({ action: 'toggleItem', itemId: item.id }), {
            cls: 'wp-pl-check',
            pressed: inPl,
            title: inPl ? tr('移出当前播放列表', 'Remove from current playlist') : tr('加入当前播放列表', 'Add to current playlist')
          });
          plCheck.addEventListener('click', e => e.stopPropagation());
          const pick = btn(`pick-${item.id}`, '', () => (mode === 'triptych-multi' ? controller.select(item.id, targetSlot) : controller.select(item.id)), {
            cls: 'wp-pick',
            title: mode === 'triptych-multi'
              ? `${tr(`设到${SLOT_LABELS[targetSlot][0]}屏`, `Assign to ${SLOT_LABELS[targetSlot][1]}`)}: ${item.label}`
              : `${tr('应用', 'Apply')} ${item.label}`
          });
          const thumbWrap = el('span', 'wp-thumb-wrap');
          thumbWrap.append(thumb(item));
          if (item.kind === 'link' || item.missing) {
            const flags = el('span', 'wp-thumb-flags');
            if (item.kind === 'link') flags.append(el('span', 'wp-link-badge', tr('直链', 'LINK')));
            if (item.missing) flags.append(el('span', 'wp-missing-badge', tr('文件缺失', 'MISSING')));
            thumbWrap.append(flags);
          }
          if (assignedSlots.length > 0) {
            const slotBadge = el('span', 'wp-slot-badge', assignedSlots.map(n => tr(SLOT_LABELS[n][0], SLOT_LABELS[n][1][0])).join('/'));
            slotBadge.dataset.key = `card-slots-${item.id}`;
            thumbWrap.append(slotBadge);
          }
          const copy = el('span', 'wp-copy');
          const badges = [item.mediaType === 'image' ? 'IMG' : (item.mediaType || 'IMG').toUpperCase()];
          if (item.pinned) badges.push('★');
          if (item.id === state.activeId) badges.push(tr('当前', 'ACTIVE'));
          copy.append(
            el('span', 'wp-badge', badges.join(' · ')),
            el('strong', 'wp-name', item.label),
            el('span', 'wp-note', formatDetails(item))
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
            tool('card-pl', inPl ? tr('✓ 在列表', '✓ In list') : tr('+ 列表', '+ List'), () => controller.playlist({ action: 'toggleItem', itemId: item.id }), {
              title: inPl ? tr('移出当前播放列表', 'Remove from current playlist') : tr('加入当前播放列表', 'Add to current playlist'),
              pressed: inPl
            }),
            tool('pin', item.pinned ? tr('★ 已收藏', '★ Pinned') : tr('☆ 收藏', '☆ Pin'), () => controller.updateItem(item.id, { pinned: !item.pinned }), {
              title: item.pinned ? tr('取消置顶/收藏', 'Unpin') : tr('置顶/收藏', 'Pin'),
              pressed: Boolean(item.pinned)
            }),
            tool('rename', tr('重命名', 'Rename'), () => {
              const label = win?.prompt?.(tr('壁纸名称', 'Wallpaper name'), item.label)?.trim();
              if (label) return controller.updateItem(item.id, { label });
            }),
            tool('delete', tr('删除', 'Delete'), () => {
              const promptMsg = item.kind === 'link'
                ? tr('只从列表移除（绝不动原文件）？', 'Remove from list only (original file stays untouched)?')
                : tr('只删除托管副本？', 'Remove managed copy only?');
              if (win?.confirm?.(`${promptMsg}\n${item.label}`)) {
                return controller.remove(item.id);
              }
            })
          );
          if (mode === 'triptych-multi') {
            SLOT_LABELS.forEach(([cn, en], n) => {
              tools.append(tool(`assign-${n}`, tr(`设${cn}`, `Set ${en}`), () => {
                targetSlot = n;
                return controller.select(item.id, n);
              }, {
                pressed: slots[n] === item.id
              }));
            });
          }
          card.append(plCheck, pick, tools);
          grid.append(card);
        });
        lib.append(pageItems.length
          ? grid
          : el('p', 'wp-empty', (searchQuery || filterKind !== 'all')
            ? tr('没有匹配的壁纸。', 'No matching wallpapers.')
            : tr('媒体库为空。点击「关联本地文件」或「同步 Steam WE」开始。', 'Your library is empty. Link local files or sync Steam WE to start.')));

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
          pager.append(el('span', '', `${tr('第', 'Page')} ${page} / ${totalPages} (${filtered.length})`), pagerBtns);
          lib.append(pager);
        }

        const dock = el('div', 'wp-pl-dock');
        dock.dataset.key = 'playlist-dock';
        const dockHead = el('div', 'wp-section-head');
        const dockTitle = el('h3', '', `${tr('播放列表', 'Playlist')} (${activePlaylistIds.length})` + (activeSaved ? ` / ${activeSaved.favorite ? '★ ' : ''}${activeSaved.name}` : ''));
        const dockTools = row();
        if (sortedPlaylists.length > 0) {
          const loadSel = el('select');
          loadSel.dataset.key = 'playlist-load';
          const ph = el('option', '', tr('加载播放列表', 'Load playlist'));
          ph.value = '';
          loadSel.append(ph);
          sortedPlaylists.forEach(pl => {
            const op = el('option', '', `${pl.favorite ? '★ ' : ''}${pl.name} (${Array.isArray(pl.itemIds) ? pl.itemIds.length : 0})`);
            op.value = pl.id;
            loadSel.append(op);
          });
          loadSel.value = activeSaved ? activeSaved.id : '';
          loadSel.onchange = () => {
            if (loadSel.value) act(() => controller.playlist({ action: 'load', playlistId: loadSel.value, activate: true }));
          };
          dockTools.append(loadSel);
        }
        dockTools.append(
          btn('playlist-add-active', tr('+ 加入当前壁纸', '+ Add active'), () => controller.playlist({ action: 'addItem', itemId: state.activeId }), {
            disabled: !state.activeId || activePlaylistSet.has(state.activeId)
          })
        );
        if (activeSaved) {
          dockTools.append(
            btn('playlist-fav', activeSaved.favorite ? '★' : '☆', () => controller.playlist({ action: 'toggleFavorite', playlistId: activeSaved.id }), {
              pressed: Boolean(activeSaved.favorite),
              title: tr('收藏播放列表', 'Favorite playlist')
            }),
            btn('playlist-rename', tr('重命名', 'Rename'), () => {
              const name = win?.prompt?.(tr('播放列表名称', 'Playlist name'), activeSaved.name)?.trim();
              if (name) return controller.playlist({ action: 'renameSaved', playlistId: activeSaved.id, name });
            }),
            btn('playlist-delete', tr('删列表', 'Delete list'), () => controller.playlist({ action: 'deleteSaved', playlistId: activeSaved.id }))
          );
          if (playlistDirty) {
            dockTools.append(
              btn('playlist-update', tr(`更新到「${activeSaved.name}」`, `Update "${activeSaved.name}"`), async () => {
                const name = activeSaved.name;
                const count = activePlaylistIds.length;
                savingPlaylist = false;
                playlistDraft = '';
                await controller.playlist({ action: 'save', playlistId: activeSaved.id, name });
                if (!disposed) {
                  const msg = tr(`已更新播放列表「${name}」(${count} 项)`, `Updated playlist "${name}" (${count} items)`);
                  setBanner(status, msg, false);
                  showToast(msg, true);
                }
              }, { cls: 'wp-primary', disabled: !activePlaylistIds.length })
            );
          }
        }
        dockTools.append(
          btn('playlist-save-toggle', activeSaved ? tr('另存新列表', 'Save as new') : tr('保存列表', 'Save list'), () => {
            savingPlaylist = !savingPlaylist;
            playlistDraft = '';
            draw(controller.state || state);
          }, { disabled: !activePlaylistIds.length }),
          btn('playlist-clear', tr('清空', 'Clear'), () => controller.playlist({ action: 'clear' }), { disabled: !activePlaylistIds.length })
        );
        dockHead.append(dockTitle, dockTools);
        dock.append(dockHead);

        if (savingPlaylist) {
          const saveRow = row();
          const nameInput = el('input', 'wp-pl-input');
          nameInput.type = 'text';
          nameInput.value = playlistDraft;
          nameInput.placeholder = tr('输入播放列表名称...', 'Playlist name...');
          nameInput.dataset.key = 'playlist-save-input';
          nameInput.oninput = () => { playlistDraft = nameInput.value; };
          const commitSave = async () => {
            const name = nameInput.value.trim();
            if (!name) return;
            savingPlaylist = false;
            playlistDraft = '';
            await controller.playlist({ action: 'save', name });
            if (!disposed) {
              const msg = tr(`已保存播放列表「${name}」`, `Saved playlist "${name}"`);
              setBanner(status, msg, false);
              showToast(msg, true);
            }
          };
          nameInput.onkeydown = e => {
            if (e.key === 'Enter') { e.preventDefault(); act(commitSave); }
            else if (e.key === 'Escape') { savingPlaylist = false; draw(controller.state || state); }
          };
          saveRow.append(
            nameInput,
            btn('playlist-save-confirm', tr('保存', 'Save'), commitSave, { cls: 'wp-primary' }),
            btn('playlist-save-cancel', tr('取消', 'Cancel'), () => { savingPlaylist = false; draw(controller.state || state); })
          );
          dock.append(saveRow);
        }

        if (sortedPlaylists.length > 0) {
          const chips = row();
          sortedPlaylists.forEach(pl => {
            chips.append(btn(`playlist-chip-${pl.id}`, `${pl.favorite ? '★ ' : ''}${pl.name} (${Array.isArray(pl.itemIds) ? pl.itemIds.length : 0})`,
              () => controller.playlist({ action: 'load', playlistId: pl.id, activate: true }), {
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
            const playBtn = btn(`pl-play-${id}`, '', () => (mode === 'triptych-multi' ? controller.select(id, targetSlot) : controller.select(id)), {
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
          dock.append(el('p', 'wp-note', tr('点击壁纸卡片右上角 + 或卡片「+ 列表」即可加入播放列表，或加载已保存列表。', 'Click + on any wallpaper card or "+ List" to queue it here, or load a saved playlist.')));
        }
        lib.append(dock);
      }
      frame.append(lib);

      const drawer = el('details', 'wp-pane wp-appearance-pane');
      const summary = el('summary', '', tr('视觉与性能', 'Appearance & performance'));
      drawer.open = open;
      summary.dataset.key = 'settings';
      const fields = el('div', 'wp-fields');
      const volumeField = (() => {
        const field = el('div', 'wp-field');
        const muteIconBtn = btn('drawer-mute', isMuted || volPct === 0 ? '🔇' : '🔊', toggleMuteAction, {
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
      fields.append(
        volumeField,
        dim(''),
        blur(''),
        range('playbackRate', tr('播放速度', 'Playback speed'), 0.25, 2, 0.25, 1, '×', '', 1),
        select('fitPosition', tr('构图', 'Fit position'), [['center', '居中', 'Center'], ['top', '顶部', 'Top'], ['bottom', '底部', 'Bottom']]),
        select('triptychEconomy', tr('三屏性能', 'Triptych performance'), [
          ['auto', '自动（三屏同步）', 'Auto (All 3 live)'],
          ['smooth', '流畅（高帧同步）', 'Smooth (High FPS)'],
          ['economy', '仅中屏播放（省电）', 'Center Only (Power Saver)']
        ]),
        check('autoRotateEnabled', tr('自动切图', 'Auto-rotate')),
        select('autoRotateIntervalSec', tr('切换间隔', 'Rotate interval'), intervalOptions, { parse: Number, value: curRotateSec }),
        select('autoRotateOrder', tr('切换顺序', 'Rotate order'), [
          ['sequential', '顺序切换', 'Sequential'],
          ['random', '随机切换', 'Random order']
        ]),
        select('autoRotateScope', tr('轮播范围', 'Rotate scope'), [
          ['auto', '自动（优先播放列表）', 'Auto (Playlist first)'],
          ['playlist', '仅当前播放列表', 'Active playlist only'],
          ['library', '全部壁纸库', 'Entire library'],
          ['pinned', '仅收藏', 'Pinned only']
        ]),
        check('autoRotatePinnedOnly', tr('仅轮播收藏', 'Pinned only')),
        check('glassShell', tr('磨砂外壳', 'Glass shell')),
        check('pauseOnBlur', tr('失焦时暂停', 'Pause when unfocused')),
        check('pauseOnHidden', tr('隐藏时暂停', 'Pause when hidden')),
        check('respectReducedMotion', tr('遵循减少动态效果设置', 'Respect reduced motion'))
      );
      drawer.append(summary, fields);
      frame.append(drawer);
      commitFrame();

      function commitFrame() {
        if (recordingInput) recordInput(null);
        screen.replaceChildren(frame);
        scheduleRotateRefresh(state);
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

    const refresh = () => {
      if (!disposed && !doc.hidden) return act(() => controller.refresh());
    };
    win?.addEventListener?.('focus', refresh);
    const instance = {
      controller,
      engine,
      /** True when this Studio drives the host's engine instead of owning one. */
      overlayMode,
      externalEngine,
      ready: act(() => controller.refresh()),
      refresh,
      dispose() {
        if (disposed) return;
        disposed = true;
        clearRotateTimer();
        clearToastTimer();
        clearVolumeTimer();
        win?.removeEventListener?.('focus', refresh);
        win?.removeEventListener?.('pagehide', leave);
        if (recordingInput) recordInput(null);
        controller.dispose();
        // Never dispose an engine this Studio did not create.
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
