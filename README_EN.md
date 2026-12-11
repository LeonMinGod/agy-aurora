# AGY Aurora

> **A cool live backdrop engine for Antigravity.** Turn GIFs, videos, and web pages
> into your workspace background. Zero dependencies · zero-copy · unlimited file size · MIT.

<p align="center">
  <img src="assets/logo.svg" width="128" height="128" alt="AGY Aurora" />
</p>

<p align="center">
  <b>English</b> · <a href="README.md">简体中文</a>
</p>

---

## What is this?

`agy-aurora` is a standalone Antigravity plugin (sidecar) that turns the Antigravity
window into a live backdrop playing **local GIFs / videos / images** or **any web page**.

Its defining trait is **zero-copy**: the 4K clip you already own, the multi-gigabyte
master file, the Steam Workshop wallpapers you downloaded — none of it gets copied or
transcoded. The plugin remembers the path and streams the original bytes straight to the
player over HTTP Range requests. **File size is irrelevant; disk cost is always zero.**

```
┌──────────────────────────────────────────────────────┐
│  Antigravity window                                  │
│  ┌──────────┬──────────┬──────────┐                 │
│  │  left    │  centre   │  right   │  ← synced       │
│  │ (poster) │ (decoding)│ (poster) │    3-panel      │
│  └──────────┴──────────┴──────────┘   1 decoder     │
│         your code / chat / terminal still work       │
└──────────────────────────────────────────────────────┘
```

---

## Features

### 🎬 Local media (zero-copy, no size limit)

- **GIF / WebP / AVIF / PNG / JPG** and **MP4 / WebM / MKV / MOV**.
- **Zero-copy**: only the first 4 KiB is read, purely to validate the real format.
  Everything else streams on demand. A 1-byte icon and a 40 GB master file cost the same.
- The 256 MiB per-file / 1 GiB library caps apply **only to upload-style imports**
  (the ones that get copied into the plugin folder). Local links have **no size cap at all**.
- Portrait / landscape / square is detected automatically and drives layout selection.
- If a source file moves or disappears, the item is flagged `missing` — the plugin does not break.
- Removing an item **never deletes your original media**; only the entry and the
  plugin-generated poster go away.

### 🖼️ 7 layouts

| Layout | Behaviour |
| --- | --- |
| `auto` | Picks the best layout below from window aspect + media orientation |
| `cover` | Scale to fill, crop the overflow |
| `contain` | Full image, letterboxed |
| `blur-wings` | Centred full image, both sides filled with a blurred copy |
| `tile-x` | Repeat the media horizontally |
| `triptych-sync` | **Single-decoder 4K60**: one `<video>` composited onto three vertical panels via Canvas; side panels fall back to posters |
| `triptych-multi` | Three independent slots playing different media, each assignable and rotatable |

> **Why does single-decoder matter?** The obvious approach opens three `<video>` elements,
> tripling decode load — 4K stutters immediately. `triptych-sync` decodes one stream and
> slices it onto three panels with Canvas, so 4K60 stays smooth.

### 🎮 Steam Wallpaper Engine sync (zero-copy)

- Discovery order: Windows registry `HKCU\Software\Valve\Steam\SteamPath` → PowerShell
  fallback → `libraryfolders.vdf` (multi-library, multi-drive) → conventional install paths.
- Scans `steamapps/workshop/content/431960` and `wallpaper_engine/projects/myprojects`.
- Parses Wallpaper Engine's `config.json` and **imports its playlists too**, restoring
  the currently active wallpaper.
- 3D scenes (`scene.pkg`) cannot play in a browser; they are **skipped explicitly and counted**
  rather than failing silently.
- Entirely zero-copy — files in the Steam directory are never touched.

### 📚 Playlists

- **Live queue**: add any item, reorder by drag, move left/right, toggle individually.
- **Save as new list**: store the current queue as a named favourite, reload it any time.
- **Update current list**: tweak the queue and write it back into a saved playlist in one click.
- Favourites (★ pinned to top), rename, delete.
- Deleting a wallpaper automatically prunes it from every saved playlist — no dangling IDs.

### ⏱️ Timed auto-rotate

- Interval from **10 seconds to 24 hours**, sequential or random.
- Scope: whole library / current playlist / pinned only.
- In mixed triptych mode the rotation moves in groups (sequential roll or a random triple),
  not one cell at random.
- Switching to web backdrop mode pauses the timer automatically and resumes on switch-back —
  the background will not change while you are watching something.
- Playback also pauses when the page is hidden, the window blurs, or the OS requests reduced
  motion (each independently configurable).

### 🌐 Web / browser backdrop

- Use **any web page** as the backdrop; toggle with `壁纸引擎 | 网页模式`.
- **Smart embed**: paste an ordinary Bilibili / YouTube / Twitch link and it is rewritten to
  the provider's official player:
  - Bilibili: `BV…` / `av…`, preserving the part selector (`?p=3`)
  - YouTube: `watch?v=`, `shorts/`, `live/`, `youtu.be`
  - Twitch: channel pages → `player.twitch.tv`
- Direct `.mp4` / `.webm` / `.gif` URLs use the native player instead of an iframe.
- **Bookmarks**: save, rename, favourite, delete.
- **History**: the last 30 visits, de-duplicated, newest first, clearable in one click.
- Smart embed can be turned off, in which case the URL you paste is exactly what loads.

### 🎥 `Ctrl+Alt` cinema HUD

Hold **`Ctrl+Alt`** to summon a floating control bar (works during video playback); release to hide.

- **Scrubbing** over a custom high-contrast track that stays readable on dark footage.
  `←/→` nudges, `Shift + ←/→` jumps 30 s.
- **Speed**: `0.5x → 0.75x → 1x → 1.25x → 1.5x → 2x`, cycling.
- **Volume / mute**: drag to set, `↑/↓` adjusts by 10%.
- **Source switching**: pick which of the three videos in mixed triptych the HUD controls.
- **📌 Pin**: `Ctrl+Alt+P` keeps the bar open after you release the chord.
- **👁 Peek**: `Alt+V` fades the UI to 12% for distraction-free viewing; `Esc` restores it.

### 🖥️ In-place fullscreen

`Alt+W` makes the backdrop web page interactive: it becomes a real clickable, scrollable,
loggable-in, fullscreen-able page, with a `返回写代码 (Esc)` bar on top.

- **`Esc` always exits** back to normal editing — you can never get trapped.
- The page scales up **in place**; no new window, no new tab.
- Iframes always carry `sandbox`; known players use `referrerpolicy="strict-origin"`,
  everything else gets `no-referrer`.

### ⌨️ 11 customizable hotkeys

Every action can be re-recorded in the Studio's hotkey recorder, or **left empty to unbind**.

| Action | Default | Purpose |
| --- | --- | --- |
| `togglePause` | `Alt+0` | Pause / resume the live backdrop |
| `toggleMute` | `Alt+1` | Mute / unmute |
| `nextWallpaper` | `Alt+2` | Next wallpaper |
| `prevWallpaper` | `Alt+3` | Previous wallpaper |
| `toggleStop` | `Alt+9` | Enable / disable the engine entirely |
| `toggleHud` | `Ctrl+Alt+P` | Open and pin the cinema HUD |
| `togglePeek` | `Alt+V` | Fade the UI to watch a clip |
| `toggleWebInteract` | `Alt+W` | In-place fullscreen / exit |
| `toggleMode` | `Alt+B` | Wallpaper ⇄ web mode |
| `seekForward` | `Ctrl+Alt+ArrowRight` | Forward 10 s (`Shift` 30 s) |
| `seekBackward` | `Ctrl+Alt+ArrowLeft` | Back 10 s (`Shift` 30 s) |

> Conflicting assignments are rejected (two actions cannot share a chord). An empty value unbinds.

### 🎛️ Studio UI

- Dual-mode switcher: `壁纸引擎 | 网页模式`.
- Search + format filter + **20 per page** pagination, so a large library stays responsive.
- Drag files straight in (multiple, mixed formats).
- One-click `+ Link local files (zero-copy)` via the native file picker.
- One-click `Sync Steam WE`.
- Playlist dock: live queue / `update current list` / `save as new list`.
- Volume and mute sliders, auto-rotate enable/interval/order controls.
- Strings for Chinese, English, Japanese, Korean, German, French, Spanish, Russian,
  Vietnamese, Portuguese, Turkish and Thai.

---

## Install

### Option 1 — one command into Antigravity

```bash
git clone https://github.com/LeonMinGod/agy-aurora.git
cd agy-aurora
npm run install:local
```

PowerShell wrapper on Windows:

```powershell
.\install.ps1            # use .\install.ps1 -Force to overwrite
```

macOS / Linux:

```sh
./install.sh
```

The installer copies only `plugin.json`, `assets/`, `lib/`, and `sidecars/` into

```
<Antigravity config dir>/plugins/agy-aurora/
```

**It never touches `agy-powertools` or any other plugin.** Restart Antigravity and
`AGY Aurora` appears in the side pane.

### Option 2 — drop it in by hand

```bash
git clone https://github.com/LeonMinGod/agy-aurora.git
# then copy the whole directory to <config>/plugins/agy-aurora/
```

Config directory locations:

| Platform | Path |
| --- | --- |
| Windows | `%APPDATA%\AGY Lab\gemini` |
| macOS | `~/Library/Application Support/Antigravity` |
| Linux | `$XDG_CONFIG_HOME/antigravity` (defaults to `~/.config/antigravity`) |

### Option 3 — run standalone (no plugin install)

Use it as a local web app:

```bash
npm start
```

It binds an ephemeral port, mints a one-time token, and prints the loopback URL:

```
[agy-aurora] AGY Aurora Studio is running (standalone loopback mode).
[agy-aurora] Open: http://127.0.0.1:52341/?token=xxxxxxxxxxxxxxxxxxxxxxxx
[agy-aurora] Data: %APPDATA%\AGY Lab\gemini\agy-lab\plugin_data\agy-aurora
[agy-aurora] Press Ctrl+C to stop.
```

Open that URL and you have the full Studio.

### Environment variables

| Variable | Effect |
| --- | --- |
| `SIDECAR_UI_PORT` / `PORT` | Port to bind (`0` = ephemeral) |
| `SIDECAR_UI_TOKEN` | Access token (injected by Antigravity) |
| `AGY_AURORA_DATA_DIR` | Override the data directory |
| `AGY_AURORA_PASSIVE_ROTATOR` | `1` = never arm a local auto-rotate timer (a primary bridge elsewhere ticks instead) |
| `AGY_AURORA_MUTE_STUDIO_PREVIEW` | `1` = mute the Studio's local preview so a shared media file never plays audio twice |
| `AGY_LAB_GEMINI_DIR` | Override the Antigravity config root |
| `FFMPEG_PATH` / `FFPROBE_PATH` | Point at a specific ffmpeg / ffprobe binary |

### Uninstall

```bash
npm run uninstall:local                 # removes the plugin dir only
npm run uninstall:local -- --purge-data # also clears the plugin's own data
```

**Your original media is never deleted.** Even `--purge-data` only clears
`plugin_data/agy-aurora/` (`state.json` plus copies made by upload-style imports).

---

## Security & privacy

This section states plainly what the plugin does.

### Network behaviour

- **Loopback only.** The server hardcodes `127.0.0.1`; it never listens on a LAN
  interface or the internet.
- **No telemetry, no analytics, no crash reporting.** The plugin sends nothing anywhere.
- **The only outbound requests are ones you cause**: iframes you load in web backdrop mode
  (Bilibili / YouTube / Twitch, or a URL you typed). Without web backdrop it is fully offline.
- Media streaming uses **scoped HMAC tickets**, not a bare token: a `media` ticket is valid
  for that one video, a `poster` ticket for that one image, `studio` for state reads only.
  Swap the ID and it is a 401.
- Every mutating request is checked for **Same-Origin** and `Sec-Fetch-Site`; cross-site
  writes are refused.
- Non-loopback `Host` headers, `Service-Worker` headers, and path traversal (`..`, `\`, `%2e`)
  are all rejected.

### Local paths it reads

| Purpose | Scope |
| --- | --- |
| Media files | **Read-only**, only files you explicitly pick or pass as a path. First 4 KiB for format validation, then streamed on demand |
| Data directory | Writes only to `plugin_data/agy-aurora/` (`state.json`, posters, uploaded copies) |
| Steam detection | Reads registry `HKCU\Software\Valve\Steam\SteamPath` and `libraryfolders.vdf`; lists the Workshop and `myprojects` directories |
| ffmpeg / ffprobe | Located on `PATH` only; entirely optional. If missing, probing and poster extraction are skipped silently |

**It does not read** browser data, other plugins' data, chat history, credentials,
SSH keys, or any directory you did not point it at.

### What it deliberately does not do

- ❌ **Never patches `app.asar`**, never writes into the Antigravity install directory.
- ❌ **Never disables CSP**, never injects `<script>` into your pages, never modifies the
  renderer.
- ❌ **Never modifies another plugin** — `agy-powertools` in particular is untouched.
- ❌ **Never copies your media** (in link mode), **never transcodes**, and **never deletes**
  your source files.
- ❌ No telemetry, no update pings, no background network activity.

### Dependencies

**Zero runtime dependencies.** Only Node.js ≥ 20 built-ins (`node:http`, `node:fs`,
`node:crypto`, `node:child_process`, …). `dependencies` in `package.json` is empty.
No `node_modules`, no supply chain.

---

## How it works

```
Antigravity
   │  spawn: node sidecars/aurora/main.mjs
   │  env: SIDECAR_UI_PORT=53124  SIDECAR_UI_TOKEN=…
   ▼
┌──────────────────────────────────────────────┐
│ 127.0.0.1:53124                              │
│                                              │
│  /                  → Studio HTML            │
│  /wallpaper         → same (compat entry)    │
│  /api/wallpaper/…   → REST + media streams   │
└──────────────────────────────────────────────┘
   │                    │
   │                    └── lib/wallpaper-store.mjs
   │                          zero-copy links, playlists, Steam scan, rotation
   └── lib/wallpaper-http.mjs
          RFC 7233 ranges, HMAC tickets, CORS/CORP
                │
                └── lib/wallpaper-engine.js  ← backdrop renderer (classic script)
                    lib/wallpaper-ui.js      ← Studio UI (classic script)
```

### Repository layout

```
agy-aurora/
├── package.json              # zero dependencies; start / test / install / uninstall
├── plugin.json               # Antigravity plugin manifest
├── sidecars/aurora/
│   ├── sidecar.json          # native sidecar manifest (AUX_PANE view)
│   └── main.mjs              # server: startWallpaperMediaServer()
├── lib/
│   ├── atomic-fs.mjs         # atomic writes (temp + rename, Windows retries)
│   ├── paths.mjs             # cross-platform data dir
│   ├── wallpaper-store.mjs   # state, links, playlists, Steam, rotation
│   ├── wallpaper-http.mjs    # routes, range streaming, tickets
│   ├── wallpaper-engine.js   # backdrop renderer
│   ├── wallpaper-ui.js       # Studio UI
│   └── locales/wallpaper.mjs # UI strings
├── scripts/install.mjs
├── scripts/uninstall.mjs
├── install.ps1 / install.sh
├── uninstall.ps1 / uninstall.sh
├── tests/                    # 114 tests
└── assets/logo.svg
```

### REST surface

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/` · `/wallpaper` | Studio page |
| `GET` | `/api/wallpaper/state` | Full state snapshot |
| `POST` | `/api/wallpaper/import` | Upload import (copied into the plugin dir) |
| `POST` | `/api/wallpaper/pick-local` | Native picker → zero-copy link |
| `POST` | `/api/wallpaper/link-local` | Zero-copy link by explicit path |
| `POST` | `/api/wallpaper/import-steam-we` | Sync Steam Wallpaper Engine |
| `POST` | `/api/wallpaper/web` | Web mode: navigate / bookmark / history / mode |
| `POST` | `/api/wallpaper/playlist` | Live queue and saved playlists |
| `POST` | `/api/wallpaper/config` | Config patch (strictly validated) |
| `POST` | `/api/wallpaper/select` | Select an item (optionally into a slot) |
| `POST` | `/api/wallpaper/step` | Prev / next / random |
| `POST` | `/api/wallpaper/swap-previous` | Swap with the previous item |
| `POST` | `/api/wallpaper/rotate-now` | Rotate immediately |
| `POST` | `/api/wallpaper/slots` | Triptych slots: set / swap / roll |
| `POST` | `/api/wallpaper/reorder` | Reorder the library |
| `PATCH` / `DELETE` | `/api/wallpaper/item/:id` | Rename / pin / remove |
| `POST` | `/api/wallpaper/history/clear` | Clear history |
| `GET`/`HEAD` | `/api/wallpaper/media/:id?wt=…` | Media stream, `Range` aware |
| `GET`/`HEAD` | `/api/wallpaper/poster/:id?wt=…` | Poster image |
| `GET`/`HEAD` | `/api/wallpaper/assets/:name?wt=…` | Engine and UI scripts |

`Range` follows RFC 7233: a single satisfiable range returns `206` + `Content-Range`;
an out-of-bounds range returns `416` + `Content-Range: bytes */size`; `HEAD` returns
headers only; no `Range` returns `200` with the full body.

---

## Development

```bash
npm test
```

```
ℹ tests 114
ℹ suites 24
ℹ pass 114
ℹ fail 0
```

| File | Coverage |
| --- | --- |
| `tests/wallpaper-store.test.mjs` | zero-copy links, unlimited size, idempotence, missing flags, playlists, auto-rotate, web bookmarks/history, hotkey normalisation, safe removal, persistence across restart |
| `tests/wallpaper-http.test.mjs` | Studio at both entries, `206`/`416`/`HEAD`/`OPTIONS`, range variants, scoped tickets and replay rejection, cross-origin guards, `web`/`playlist`/`pick-local`/`link-local`/`config` routes |
| `tests/wallpaper-engine.test.mjs` | all 7 layouts, single-decoder triptych + canvas budget, economy mode, Bilibili/YouTube/Twitch resolution, `Ctrl+Alt` HUD, in-place fullscreen + `Esc`, custom and unbound hotkeys, leak-free `dispose()` |
| `tests/sidecar.test.mjs` | real server boot, Studio HTML, state/web/playlist, range streaming, env injection, standalone token, graceful shutdown and port reuse, cross-platform data dirs, repo cleanliness scan |

All tests use temp directories and clean up after themselves. `npm test` runs
`node --test` — no test framework dependency.

---

## FAQ

**An import says it is over the size limit — why?**
Only `import` (copying the file into the plugin folder) has the 256 MiB cap. Using
`+ Link local files (zero-copy)` has no size limit at all — prefer that.

**In synced triptych mode only the centre panel moves.**
That is the design. The outer panels use posters so only one stream is decoded, which is
what makes 4K60 viable. Use `mixed triptych` if you want three independent videos.

**Do I need ffmpeg?**
No. If present on `PATH` it is auto-discovered and adds resolution/duration plus a
first-frame poster; if absent those are simply skipped and playback is unaffected.

**Where do my Steam wallpapers go after syncing?**
Nowhere — they stay put. The plugin only records paths and reads the originals on demand.
Removing an item never deletes anything inside the Workshop folder.

**Why do some sites fail to load as a web backdrop?**
Many sites (most search engines and social platforms) refuse to be framed via
`X-Frame-Options` or CSP. Known players like Bilibili / YouTube / Twitch are automatically
rewritten to their official embed URLs.

**Does this slow Antigravity down?**
It is a single loopback Node HTTP server plus native `<video>`/`<img>` rendering.
Playback is throttled when the page is hidden, the window blurs, or reduced motion is on,
and `Alt+9` turns the engine off instantly.

---

## Credits

- The layout and zero-copy ideas come from everyday use of Wallpaper Engine, but this
  project is not affiliated with Valve or Wallpaper Engine and ships none of their code
  or assets.
- Thanks to Antigravity for a clean sidecar extension mechanism.

## License

[MIT](LICENSE) © 2026 LeonMinGod
