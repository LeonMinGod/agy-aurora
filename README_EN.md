# AGY Aurora

> A live backdrop plugin for Antigravity: play GIFs, videos, or web pages behind the whole window.
> Zero dependencies · zero-copy · no file size limit · MIT

<p align="center">
  <img src="assets/logo.svg" width="128" height="128" alt="AGY Aurora" />
</p>

<p align="center">
  <b>English</b> · <a href="README.md">简体中文</a>
</p>

---

## Overview

`agy-aurora` is a standalone Antigravity / AGY Lab plugin (sidecar) that plays local GIFs / videos / images or any web page behind the entire window, while your code, chat, and terminal keep working as usual.

Local files are **never copied or transcoded**: the plugin stores the path and streams the original file over HTTP Range on demand. 4K masters, multi-GB clips, and Steam Workshop wallpapers all work as-is, with no extra disk usage.

## 📸 Screenshots

### Full-window backdrop + `Ctrl+Alt` floating player

![Full-window live backdrop and Aurora Cinema HUD](docs/previews/cinema-hud.jpg)

### Code while watching

![Code and chat over live video](docs/previews/workspace-backdrop.jpg)

### `👁 Peek` mode + draggable floating player

![Peek mode with draggable Cinema HUD](docs/previews/peek-mode-draggable-hud.jpg)

---

## Features

### 🎬 Local media

- Images: GIF / WebP / AVIF / PNG / JPG; video: MP4 / WebM / MKV / MOV.
- **Link local files (zero-copy)**: no size limit; only the first 4 KiB is read to verify the format, the rest is streamed on demand.
- **Upload import**: copies into the plugin folder, capped at 256 MiB per file and 1 GiB total.
- Moved source files are flagged as "missing"; deleting an entry in the plugin **never deletes your original file**.

### 🖼️ 7 layouts

| Layout | Description |
| --- | --- |
| `auto` | Picks single / 2-panel / 3-panel from the window and media aspect ratios |
| `diptych-sync` | Same media, two panels side by side in sync |
| `triptych-sync` | Same media, three portrait panels in sync |
| `cover` | Scale to fill, crop overflow |
| `contain` | Show everything, letterbox |
| `blur-wings` | Full media in the center, blurred copy filling the sides |
| `tile-x` | Repeat horizontally |

Multi-panel layouts decode a single `<video>` and split it with Canvas, so 4K60 stays smooth. To save more power, switch **Settings → Multi-Panel Performance** to **Single Live (Power Saver)**.

### 🎮 Steam Wallpaper Engine sync

- Locates Steam automatically (registry → `libraryfolders.vdf` multi-library → default paths) and scans the Workshop and `myprojects`.
- Imports Wallpaper Engine playlists too; 3D scenes (`scene.pkg`) can't play in a browser and are skipped and counted.
- Fully zero-copy; nothing in the Steam folders is touched.

### 📚 Playlists & auto-rotate

- Drag-to-reorder play queue; save as named playlists, write back in one click, star to pin.
- Rotate every 10 s – 24 h, in order or shuffled, across the whole library / current playlist / pinned items.
- Rotation pauses in web mode; playback pauses when the page is hidden, the window loses focus, or the OS asks for reduced motion (each can be turned off).

### 🌐 Built-in browser / web backdrop

- Any web page can be a backdrop. Electron hosts get a real `<webview>` (isolated cookie partition); otherwise a `sandbox`ed iframe is used.
- Plain Bilibili / YouTube / Twitch links are rewritten to their official players (can be disabled); direct `.mp4` / `.webm` / `.gif` links use the native player.
- `🎞 Video only` crops to the main video; `⛶ Set as Wallpaper` fills the whole window in one click.
- Bookmarks + last 30 history entries.
- `Alt+W` makes the page interactive in place (click, scroll, sign in); `Esc` always takes you back to coding.

### 🎥 `Ctrl+Alt` cinema player

Hold `Ctrl+Alt` to show the floating player, release to hide it. It's draggable and remembers its position.

- Seek, speed (0.5x – 2x), volume / mute.
- While it's visible: `Space` play/pause, `←/→` seek 5 s (`Shift` for 30 s), `↑/↓` volume ±10%.
- `Ctrl+Alt+P` pins the player; `Alt+V` toggles Peek, fading the UI to 12%; `Esc` restores.

### ⌨️ Hotkeys

All can be re-recorded under **Settings**; leave one empty to unbind. Conflicting bindings are rejected.

| Action | Default |
| --- | --- |
| Pause / resume | `Alt+0` |
| Mute | `Alt+1` |
| Next / previous | `Alt+2` / `Alt+3` |
| Master on/off | `Alt+9` |
| Pin player | `Ctrl+Alt+P` |
| Peek | `Alt+V` |
| Interactive web page | `Alt+W` |
| Wallpaper ⇄ web mode | `Alt+B` |
| Open / close panel | `Alt+A` |
| Seek ±10 s (`Shift` for 30 s) | `Ctrl+Alt+→` / `Ctrl+Alt+←` |

### 🪟 Sidebar panel

- After install, an `AGY 极光炫影` entry appears under **Plugins** in the left sidebar. It opens a full-height frosted panel with three tabs: **Library / Browser / Settings**. Click another sidebar item, `✕`, or press `Esc` to close it.
- The panel is mounted as native DOM in the host window (no iframe) and shares one engine with the full-window backdrop, so changes apply instantly and you never get a second audio stream.
- The right half of Settings is see-through to the real backdrop, so dim, blur, and alignment changes are live.
- UI available in 13 languages: Simplified / Traditional Chinese, English, Japanese, Korean, German, French, Spanish, Russian, Vietnamese, Portuguese, Turkish, Thai.

---

## Install

Requires Node.js ≥ 20.

```bash
git clone https://github.com/LeonMinGod/agy-aurora.git
cd agy-aurora
npm run install:local        # add -- --force if already installed
```

On Windows you can also run `.\install.ps1` (add `-Force` to reinstall); on macOS / Linux, `./install.sh`. Restart Antigravity and `AGY 极光炫影` shows up in the sidebar.

The installer detects the host automatically (`AGY_LAB_GEMINI_DIR` forces one) and only copies plugin files into `<config dir>/config/plugins/agy-aurora/` (`<config dir>/plugins/agy-aurora/` on macOS / Linux). No other plugin is touched. To install by hand, copy the whole repo there.

| Platform | AGY Lab | Antigravity |
| --- | --- | --- |
| Windows | `%APPDATA%\AGY Lab\gemini` | `%APPDATA%\Antigravity` |
| macOS | `~/Library/Application Support/AGY Lab/gemini` | `~/Library/Application Support/Antigravity` |
| Linux | `$XDG_CONFIG_HOME/agy-lab/gemini` | `$XDG_CONFIG_HOME/antigravity` (default `~/.config/antigravity`) |

### Standalone

No plugin install needed: run `npm start` and open the `http://127.0.0.1:<port>/?token=…` URL it prints. Standalone mode is Studio only. It never connects to a host debug port, so there's no full-window backdrop.

### Uninstall

```bash
npm run uninstall:local                  # remove the plugin folder
npm run uninstall:local -- --purge-data  # also remove the plugin's own data
```

`--purge-data` only removes `plugin_data/agy-aurora/` (state, thumbnails, uploaded copies). **Your original media is never touched.**

<details>
<summary>Environment variables</summary>

| Variable | Purpose |
| --- | --- |
| `SIDECAR_UI_PORT` / `PORT` | Listen port (`0` = random) |
| `SIDECAR_UI_TOKEN` | Access token (injected by Antigravity) |
| `AGY_AURORA_DATA_DIR` | Override the data folder |
| `AGY_AURORA_WINDOW_BRIDGE` | `1` enables the full-window backdrop, `0` disables it completely; defaults to `1` when installed as a plugin, off when standalone |
| `AGY_AURORA_PORT_FILE` | Explicit `DevToolsActivePort` path (debug / tests) |
| `AGY_AURORA_CDP_PORT` | Explicit debug port |
| `AGY_AURORA_PASSIVE_ROTATOR` | `1` = don't arm the local rotate timer (the main process ticks it) |
| `AGY_AURORA_MUTE_STUDIO_PREVIEW` | `1` = mute the Studio-side preview to avoid double audio |
| `AGY_LAB_GEMINI_DIR` | Override the host config root |
| `AGY_AURORA_PLUGINS_DIR` | Override the plugins folder |
| `FFMPEG_PATH` / `FFPROBE_PATH` | Explicit ffmpeg / ffprobe |

Reinstalling with `--force` keeps your custom `env` in `sidecar.json` but strips the legacy `AGY_AURORA_DATA_DIR` / `AGY_AURORA_PASSIVE_ROTATOR` / `AGY_AURORA_MUTE_STUDIO_PREVIEW` switches; pass `--keep-env` to keep them as-is.

</details>

---

## Security & privacy

- **Listens on `127.0.0.1` only**, never on LAN / internet. No telemetry, analytics, crash reports, or update checks.
- The only outbound requests are the sites you open yourself in web mode.
- Media streams use per-item scoped HMAC tickets, so a different ID gets a 401. Scripts injected into the host window only get a short-lived ticket, never the master token.
- Writes require same-origin and `Sec-Fetch-Site`; non-loopback `Host` headers and path traversal are rejected. The host's `file://` / `vscode-file://` renderer is allowed through CORS but still needs a valid token.
- Reads only the media you explicitly pick, Steam folder listings, and the host's `DevToolsActivePort`; writes only to `plugin_data/agy-aurora/`. Browser data, chat history, and credentials are never read.
- Never modifies `app.asar`, writes to the Antigravity install folder, changes Electron launch flags, restarts the host, or touches other plugins.
- **Zero runtime dependencies**: Node built-ins only, and `dependencies` is empty. The CDP client uses the built-in `WebSocket` on Node 22+ and a minimal bundled RFC 6455 implementation on Node 20.

### How the full-window backdrop works

The full-window backdrop needs scripts injected into the host renderer. The plugin reads the `DevToolsActivePort` file the host wrote **itself**, and injects through that already-open debug port (CDP). It never starts a debugger of its own.

- No port file or no connection: it logs one line and backs off. Studio keeps working.
- Everything injected lives under the `agyAurora` namespace, and `globalThis.__agyAuroraDispose()` removes all of it.
- If you'd rather not allow this, set `AGY_AURORA_WINDOW_BRIDGE=0` and no connection is ever made.

---

## How it works

```
Antigravity / AGY Lab
   │  spawn: node sidecars/aurora/main.mjs   (SIDECAR_UI_PORT / SIDECAR_UI_TOKEN)
   ▼
127.0.0.1:<port>
   ├── /  · /wallpaper     Studio page
   ├── /aux                right-side Aux Pane remote
   └── /api/wallpaper/…    REST + media streams (lib/wallpaper-http.mjs)
                             └── lib/wallpaper-store.mjs  zero-copy links, playlists, Steam, rotation
   │
   └── lib/window-bridge.mjs (optional) DevToolsActivePort → CDP
          injects wallpaper-engine.js + wallpaper-ui.js + aurora-client.js
          ▼
       host main window: full-window backdrop + sidebar entry + native DOM panel
```

<details>
<summary>Repository layout</summary>

```
agy-aurora/
├── plugin.json               # plugin manifest
├── sidecars/aurora/
│   ├── sidecar.json          # sidecar manifest (Aux Pane view)
│   └── main.mjs              # server entry
├── lib/
│   ├── paths.mjs             # host detection, DevToolsActivePort candidates
│   ├── atomic-fs.mjs         # atomic writes
│   ├── window-bridge.mjs     # zero-dependency CDP client
│   ├── aurora-client.js      # injected: full-window backdrop + sidebar entry + panel
│   ├── aux-pane.mjs          # right-side Aux Pane
│   ├── wallpaper-store.mjs   # state, links, playlists, Steam, rotation
│   ├── wallpaper-http.mjs    # routes, Range streaming, tickets
│   ├── wallpaper-engine.js   # backdrop renderer
│   ├── wallpaper-ui.js       # Studio UI
│   └── locales/              # translations
├── scripts/                  # install / uninstall
├── tests/
├── docs/previews/
└── assets/logo.svg
```

</details>

<details>
<summary>REST API</summary>

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/` · `/wallpaper` | Studio page |
| `GET` | `/api/wallpaper/state` | Full state snapshot |
| `POST` | `/api/wallpaper/import` | Upload import (copied into the plugin folder) |
| `POST` | `/api/wallpaper/pick-local` | Native file picker + zero-copy link |
| `POST` | `/api/wallpaper/link-local` | Zero-copy link by path |
| `POST` | `/api/wallpaper/import-steam-we` | Sync Steam Wallpaper Engine |
| `POST` | `/api/wallpaper/web` | Web mode: navigate / bookmarks / history / mode switch |
| `POST` | `/api/wallpaper/playlist` | Play queue and saved playlists |
| `POST` | `/api/wallpaper/config` | Update config (strictly validated) |
| `POST` | `/api/wallpaper/select` | Select an item (optionally a 3-panel slot) |
| `POST` | `/api/wallpaper/step` | Previous / next / random |
| `POST` | `/api/wallpaper/swap-previous` | Swap with previous |
| `POST` | `/api/wallpaper/rotate-now` | Rotate now |
| `POST` | `/api/wallpaper/slots` | 3-panel slots: set / swap / rotate |
| `POST` | `/api/wallpaper/reorder` | Reorder the library |
| `PATCH` / `DELETE` | `/api/wallpaper/item/:id` | Rename / pin / delete |
| `POST` | `/api/wallpaper/history/clear` | Clear history |
| `GET` / `HEAD` | `/api/wallpaper/media/:id?wt=…` | Media stream with `Range` support |
| `GET` / `HEAD` | `/api/wallpaper/poster/:id?wt=…` | Poster image |
| `GET` / `HEAD` | `/api/wallpaper/assets/:name?wt=…` | Engine and UI scripts |

`Range` follows RFC 7233: a single range returns `206`, out of bounds returns `416` + `Content-Range: bytes */size`, and no `Range` returns `200` with the full body.

</details>

---

## Development

```bash
npm test
```

Runs on `node --test` with no test framework. All tests use temp folders, and CDP tests only talk to a local mock, never a real host.

---

## FAQ

**Q: Import fails with a size limit error?**
Only upload import has the 256 MiB cap. Use `+ Link local` (zero-copy) instead and there's no limit.

**Q: Do I need ffmpeg?**
No. If it's on `PATH` it's used to fill in resolution / duration and grab a first-frame thumbnail; otherwise it's skipped and playback is unaffected.

**Q: Some web pages won't load?**
Many sites forbid embedding via `X-Frame-Options` / CSP. That's the site's choice. Bilibili / YouTube / Twitch are rewritten to their official embeds automatically.

**Q: Will it slow Antigravity down?**
It's a single loopback Node HTTP server, and rendering uses native `<video>` / `<img>`. It throttles down when the page is hidden, unfocused, or reduced motion is on, and `Alt+9` turns it off entirely.

---

## Credits

- The layouts and the zero-copy idea come from everyday Wallpaper Engine use, but this project has no affiliation with Valve or Wallpaper Engine and contains none of their code or assets.
- Thanks to Antigravity for a clean sidecar extension mechanism.

## License

[MIT](LICENSE) © 2026 LeonMinGod
