# AGY Aurora · 极光炫影

> **AGY Aurora** —— 为 Antigravity 打造的炫酷动态背景引擎。让 GIF、视频、网页成为你的工作背景。
> 零依赖 · 零复制 · 无限大文件 · MIT 开源

<p align="center">
  <img src="assets/logo.svg" width="128" height="128" alt="AGY Aurora" />
</p>

<p align="center">
  <a href="README_EN.md">English</a> · <b>简体中文</b>
</p>

---

## 这是什么？

`agy-aurora` 是一个独立的 Antigravity 插件（Sidecar），把 Antigravity 的界面变成一块可以播放
**本地 GIF / 视频 / 图片** 或 **在线网页**的动态背景。

它最特别的地方在于**零复制**：你收藏的 4K 视频、几个 GB 的素材、Steam 创意工坊里的壁纸，
都不需要被复制或转码——插件只记住路径，然后用 HTTP Range 直接把原文件流给播放器。
**文件多大都不影响，磁盘占用永远是 0。**

```
┌──────────────────────────────────────────────────────┐
│  Antigravity 窗口                                     │
│  ┌──────────┬──────────┬──────────┐                  │
│  │  左屏     │  中屏     │  右屏     │  ← 三屏同播      │
│  │ (海报)    │ (解码中)  │ (海报)    │    单解码器 4K60 │
│  └──────────┴──────────┴──────────┘                  │
│         你的代码 / 对话 / 终端照常可用                 │
└──────────────────────────────────────────────────────┘
```

---

## 功能一览

### 🎬 本地媒体（零复制 · 不限大小）

- 支持 **GIF / WebP / AVIF / PNG / JPG**，以及 **MP4 / WebM / MKV / MOV**。
- **零复制**：只读取文件头 4 KiB 做真实格式校验，其余字节按需流式传输。
  1 字节的图标和 40 GB 的 4K 母带，插件开销完全相同。
- 单文件上限 256 MiB / 库总量 1 GiB，**仅针对"上传导入"**（会复制到插件目录的那种）；
  本地链接模式**没有体积上限**。
- 自动识别竖屏 / 横屏 / 方图，并据此选择最合适的布局。
- 源文件被移动或删除时，条目会标记为"缺失"，而不会让插件崩溃。
- 删除条目**永远不会删掉你的原始文件**——只移除该条目和插件自己生成的缩略图。

### 🖼️ 7 种布局

| 布局 | 说明 |
| --- | --- |
| `auto` 自动 | 根据窗口比例与素材方向自动挑选下方最合适的布局 |
| `cover` 铺满 | 等比放大铺满窗口，裁掉溢出部分 |
| `contain` 适应 | 完整显示，留黑边 |
| `blur-wings` 柔光侧翼 | 中间完整显示，两侧用同一素材的高斯模糊填充 |
| `tile-x` 横向平铺 | 素材横向重复平铺 |
| `triptych-sync` 三屏同播 | **单解码器 4K60**：一个 `<video>` 通过 Canvas 合成到三块竖屏，两侧自动用海报降载 |
| `triptych-multi` 三屏混搭 | 左 / 中 / 右三个独立槽位，各自播放不同素材，可分别指定与轮换 |

> **为什么三屏同播重要？** 传统做法是开三个 `<video>`，等于三倍解码负载，4K 素材会直接卡死。
> `triptych-sync` 只解码一路，再用 Canvas 把画面切分到三块面板，4K60 依旧顺滑。

### 🎮 Steam Wallpaper Engine 零复制同步

- 依次尝试：Windows 注册表 `HKCU\Software\Valve\Steam\SteamPath` → PowerShell 兜底 →
  `libraryfolders.vdf`（多库 / 多磁盘）→ 常见默认安装路径。
- 扫描 `steamapps/workshop/content/431960` 与 `wallpaper_engine/projects/myprojects`。
- 解析 Wallpaper Engine 的 `config.json`，**把它的播放列表一并导入**，并按当前配置还原激活项。
- 3D 场景（`scene.pkg`）无法在浏览器里播放，会被**明确跳过并计数**，不会静默失败。
- 全程**零复制**：只建立指针，不动 Steam 目录里的任何文件。

### 📚 播放列表

- **播放队列**：把任意条目加进当前队列，拖拽排序、左右移动、单独开关。
- **另存新列表**：把当前队列保存成命名收藏，随时 `加载`。
- **更新到当前列表**：调好队列后一键写回已保存的列表，不用重新建。
- 支持收藏（★ 置顶）、重命名、删除。
- 删掉某个壁纸时，它会自动从所有收藏列表里被清理，不留悬空引用。

### ⏱️ 定时自动轮换

- 间隔 **10 秒 ~ 24 小时**可调，顺序播放或随机播放。
- 轮换范围：整个库 / 仅当前播放列表 / 仅置顶项。
- 三屏混搭模式下会整组轮换（顺序滚动或随机三连），不是单格乱跳。
- 切到网页模式的瞬间自动停表，切回壁纸再恢复——不会在你专心看视频时把背景换掉。
- 页面隐藏 / 失焦 / 系统"减少动态效果"开启时，播放自动暂停（均可单独关闭）。

### 🌐 网页背景模式（Web / Browser Backdrop）

- 把**任意网页**当作动态背景，`壁纸引擎 | 网页模式` 一键切换。
- **智能嵌入**：粘贴 Bilibili / YouTube / Twitch 的普通链接，自动转换成对应的官方播放器：
  - Bilibili：`BV号` / `av号`，保留分 P（`?p=3`）
  - YouTube：`watch?v=` / `shorts/` / `live/` / `youtu.be`
  - Twitch：频道页 → `player.twitch.tv`
- 直接 `.mp4` / `.webm` / `.gif` 链接会走原生播放器，不是 iframe。
- **书签**：保存常用站点，可重命名、收藏、删除。
- **历史记录**：最近 30 条，自动去重、最新在前，可一键清空。
- `智能嵌入` 可关闭——关掉后就是你粘贴什么就加载什么，不做任何改写。

### 🎥 `Ctrl+Alt` 影院 HUD

按住 **`Ctrl+Alt`** 唤出悬浮控制条（视频播放时同样生效），松开自动隐藏：

- **进度拖动**：自定义高对比度轨道（不是浏览器原生那条细线），暗背景下也看得清。
  `←/→` 微调，`Shift + ←/→` 快进/快退 30 秒。
- **变速**：`0.5x → 0.75x → 1x → 1.25x → 1.5x → 2x` 循环。
- **音量 / 静音**：拖动即生效，按 `↑/↓` 每次 ±10%。
- **多路切换**：三屏混搭时可以在三路视频之间切换控制目标。
- **📌 固定**：`Ctrl+Alt+P` 把控制条钉住，松手也不消失。
- **👁 透视**：`Alt+V` 把界面淡化到 12%，专心看片，`Esc` 恢复。

### 🖥️ 网页原地全屏（In-Place Fullscreen）

`Alt+W` 让背景网页进入可交互状态：背景变成真正可以点击、滚动、登录、全屏的网页，
顶部出现一条「返回写代码 (Esc)」控制条。

- **`Esc` 立即退出**，恢复到正常编码界面——永远不会被困住。
- 网页在**同一位置原地放大**，不跳新窗口、不弹新标签页。
- iframe 一律带 `sandbox`，已知播放器用 `referrerpolicy="strict-origin"`，其他站点用 `no-referrer`。

### ⌨️ 11 个可自定义快捷键

全部可在 Studio 的「Hotkey Recorder」里逐个录制，也可以**留空彻底解绑**。

| 动作 | 默认 | 说明 |
| --- | --- | --- |
| `togglePause` 暂停/继续 | `Alt+0` | 暂停或恢复当前动态背景 |
| `toggleMute` 静音开关 | `Alt+1` | 静音 / 取消静音 |
| `nextWallpaper` 下一张 | `Alt+2` | 切换到下一张壁纸 |
| `prevWallpaper` 上一张 | `Alt+3` | 切换到上一张壁纸 |
| `toggleStop` 总开关 | `Alt+9` | 整体开启 / 关闭壁纸引擎 |
| `toggleHud` 控制条 | `Ctrl+Alt+P` | 唤出并固定影院控制条 |
| `togglePeek` 透视 | `Alt+V` | 界面淡化，专心观影 |
| `toggleWebInteract` 网页交互 | `Alt+W` | 网页原地全屏 / 退出 |
| `toggleMode` 模式切换 | `Alt+B` | 壁纸模式 ⇄ 网页模式 |
| `seekForward` 快进 | `Ctrl+Alt+ArrowRight` | 快进 10 秒（`Shift` 30 秒） |
| `seekBackward` 快退 | `Ctrl+Alt+ArrowLeft` | 快退 10 秒（`Shift` 30 秒） |

> 冲突的修改会被拒绝（比如把两个动作绑到同一个组合），空值表示解绑。

### 🎛️ Studio 界面

- 双模式切换：`壁纸引擎 | 网页模式`。
- 搜索 + 格式筛选 + **每页 20 条**分页，壁纸再多也不卡。
- 拖拽即可导入文件（多选、混合格式都行）。
- 一键 `+ 关联本地文件（零复制）`，走系统原生的原生文件选择器。
- 一键 `同步 Steam WE`。
- Playlist Dock：`播放队列` / `更新到当前列表` / `另存新列表`。
- 音量与静音滑杆、自动轮换开关、间隔与顺序设置。
- 中 / 英 / 日 / 韩 / 德 / 法 / 西 / 俄 / 越 / 葡 / 土 / 泰 多语言文案。

---

## 安装

### 方式一：一行命令安装到 Antigravity

```bash
git clone https://github.com/LeonMinGod/agy-aurora.git
cd agy-aurora
npm run install:local
```

Windows 也可以用 PowerShell 包装脚本：

```powershell
.\install.ps1            # 已安装时需 .\install.ps1 -Force
```

macOS / Linux：

```sh
./install.sh
```

安装器只会把 `plugin.json`、`assets/`、`lib/`、`sidecars/` 复制到

```
<Antigravity 配置目录>/plugins/agy-aurora/
```

**它不会碰 `agy-powertools`，也不会动任何其他插件。** 装完重启 Antigravity 即可在侧边栏看到
`AGY 极光炫影`。

### 方式二：Antigravity 插件目录手动放置

```bash
git clone https://github.com/LeonMinGod/agy-aurora.git
# 然后把整个目录复制为：
#   <config>/plugins/agy-aurora/
```

配置目录位置：

| 平台 | 路径 |
| --- | --- |
| Windows | `%APPDATA%\AGY Lab\gemini` |
| macOS | `~/Library/Application Support/Antigravity` |
| Linux | `$XDG_CONFIG_HOME/antigravity`（默认 `~/.config/antigravity`） |

### 方式三：独立运行（不装插件）

不需要 Antigravity，直接当本地网页用：

```bash
npm start
```

它会绑定一个随机端口，打印出带一次性 token 的地址，例如：

```
[agy-aurora] AGY Aurora Studio is running (standalone loopback mode).
[agy-aurora] Open: http://127.0.0.1:52341/?token=xxxxxxxxxxxxxxxxxxxxxxxx
[agy-aurora] Data: %APPDATA%\AGY Lab\gemini\agy-lab\plugin_data\agy-aurora
[agy-aurora] Press Ctrl+C to stop.
```

打开那个地址就是完整的 Studio。

### 环境变量

| 变量 | 作用 |
| --- | --- |
| `SIDECAR_UI_PORT` / `PORT` | 指定监听端口（`0` = 随机） |
| `SIDECAR_UI_TOKEN` | 指定访问 token（Antigravity 会自动注入） |
| `AGY_AURORA_DATA_DIR` | 覆盖数据目录 |
| `AGY_AURORA_PASSIVE_ROTATOR` | 设为 `1` 时不再武装本地自动轮换定时器（由主进程统一tick，避免重复轮换） |
| `AGY_AURORA_MUTE_STUDIO_PREVIEW` | 设为 `1` 时静音 Studio 侧本地预览，避免同一媒体文件出现二次音频回声 |
| `AGY_LAB_GEMINI_DIR` | 覆盖 Antigravity 配置根目录 |
| `FFMPEG_PATH` / `FFPROBE_PATH` | 指定 ffmpeg / ffprobe 可执行文件 |

### 卸载

```bash
npm run uninstall:local                # 只删插件目录
npm run uninstall:local -- --purge-data # 顺便清掉插件自己的数据
```

**你的原始媒体文件永远不会被删除。** `--purge-data` 清的也只是
`plugin_data/agy-aurora/`（`state.json` 和当初"上传导入"时才产生的副本）。

---

## 安全与隐私

这一节说清楚插件到底做了什么，不做含糊其辞。

### 网络行为

- **只听回环**。服务器硬编码 `127.0.0.1`，不监听局域网、不外网可达。
- **没有遥测、没有统计、没有崩溃上报。** 本插件不向任何服务器发送数据。
- **唯一的外部请求来自你自己**：网页背景下 iframe 加载的 Bilibili / YouTube / Twitch，
  或你直接输入的网址。不加网页背景就完全不联网。
- 媒体流使用**作用域 HMAC 票据**（不是裸 token）：`media` 票据只对那一个视频有效，
  `poster` 票据只对那一张图有效，`studio` 票据只能读状态。换一个 ID 立刻 401。
- 所有变更类请求校验 **Same-Origin** 与 `Sec-Fetch-Site`，拒绝跨站写入。
- 拒绝非回环 `Host` 头、拒绝 `Service-Worker` 头、拒绝路径穿越（`..`、`\`、`%2e`）。

### 读取了哪些本地路径

| 用途 | 读取范围 |
| --- | --- |
| 媒体文件 | **只读**你通过文件选择器或路径明确指定的文件；只读前 4 KiB 校验格式，之后按需流式传输 |
| 数据目录 | 只写 `plugin_data/agy-aurora/`（`state.json`、缩略图、上传副本） |
| Steam 探测 | 只读注册表 `HKCU\Software\Valve\Steam\SteamPath` 与 `libraryfolders.vdf`；只读创意工坊与 `myprojects` 目录清单 |
| ffmpeg / ffprobe | 只在 `PATH` 上查找，纯属可选；找不到就静默跳过探测与缩略图生成 |

**不会读取**：浏览器数据、其他插件的数据、聊天记录、凭据、SSH 密钥，或任何你没指定的目录。

### 不做的事

- ❌ **不修改 `app.asar`**，不向 Antigravity 安装目录写入任何文件。
- ❌ **不关闭 CSP**，不注入 `<script>` 到你的页面，不改 Antigravity 的渲染进程代码。
- ❌ **不修改其他插件**——尤其不碰 `agy-powertools`。
- ❌ **不复制你的媒体**（链接模式），**不转码**，**不删除**你的原始文件。
- ❌ 不发送遥测，不检查更新，不做后台联网。

### 依赖

**零运行时依赖。** 只用 Node.js ≥ 20 的内置模块（`node:http`、`node:fs`、`node:crypto`、
`node:child_process` 等）。`package.json` 里 `dependencies` 是空的。
没有 `node_modules`，没有供应链风险。

---

## 工作原理

```
Antigravity
   │  spawn: node sidecars/aurora/main.mjs
   │  env: SIDECAR_UI_PORT=53124  SIDECAR_UI_TOKEN=…
   ▼
┌──────────────────────────────────────────────┐
│ 127.0.0.1:53124                              │
│                                              │
│  /                  → Studio HTML            │
│  /wallpaper         → 同上（兼容入口）        │
│  /api/wallpaper/…   → REST + 媒体流           │
└──────────────────────────────────────────────┘
   │                    │
   │                    └── lib/wallpaper-store.mjs
   │                          零复制链接、播放列表、Steam 扫描、轮换
   └── lib/wallpaper-http.mjs
          RFC 7233 range、HMAC 票据、CORS/CORP
                │
                └── lib/wallpaper-engine.js  ← 背景渲染（经典脚本）
                    lib/wallpaper-ui.js      ← Studio 界面（经典脚本）
```

### 目录结构

```
agy-aurora/
├── package.json              # 零依赖，scripts: start / test / install / uninstall
├── plugin.json               # Antigravity 插件清单
├── sidecars/aurora/
│   ├── sidecar.json          # 原生 sidecar 清单（AUX_PANE 视图）
│   └── main.mjs              # 服务器：startWallpaperMediaServer()
├── lib/
│   ├── atomic-fs.mjs         # 原子写入（temp + rename，Windows 重试）
│   ├── paths.mjs             # 跨平台数据目录
│   ├── wallpaper-store.mjs   # 状态、链接、播放列表、Steam、轮换
│   ├── wallpaper-http.mjs    # 路由、Range 流、票据
│   ├── wallpaper-engine.js   # 背景渲染引擎
│   ├── wallpaper-ui.js       # Studio 界面
│   └── locales/wallpaper.mjs # 多语言文案
├── scripts/install.mjs
├── scripts/uninstall.mjs
├── install.ps1 / install.sh
├── uninstall.ps1 / uninstall.sh
├── tests/                    # 114 个测试
└── assets/logo.svg
```

### REST 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/` · `/wallpaper` | Studio 页面 |
| `GET` | `/api/wallpaper/state` | 完整状态快照 |
| `POST` | `/api/wallpaper/import` | 上传导入（复制到插件目录） |
| `POST` | `/api/wallpaper/pick-local` | 打开系统文件选择器并零复制链接 |
| `POST` | `/api/wallpaper/link-local` | 按显式路径零复制链接 |
| `POST` | `/api/wallpaper/import-steam-we` | 同步 Steam Wallpaper Engine |
| `POST` | `/api/wallpaper/web` | 网页模式：导航 / 书签 / 历史 / 切模式 |
| `POST` | `/api/wallpaper/playlist` | 播放队列与收藏列表 |
| `POST` | `/api/wallpaper/config` | 更新配置（严格校验） |
| `POST` | `/api/wallpaper/select` | 选中某一条（可带三屏槽位） |
| `POST` | `/api/wallpaper/step` | 上一张 / 下一张 / 随机 |
| `POST` | `/api/wallpaper/swap-previous` | 与上一张交换 |
| `POST` | `/api/wallpaper/rotate-now` | 立即轮换 |
| `POST` | `/api/wallpaper/slots` | 三屏槽位设置 / 交换 / 滚动 |
| `POST` | `/api/wallpaper/reorder` | 重排媒体库 |
| `PATCH` / `DELETE` | `/api/wallpaper/item/:id` | 改名 / 置顶 / 删除 |
| `POST` | `/api/wallpaper/history/clear` | 清空历史 |
| `GET`/`HEAD` | `/api/wallpaper/media/:id?wt=…` | 媒体流，支持 `Range` |
| `GET`/`HEAD` | `/api/wallpaper/poster/:id?wt=…` | 海报图 |
| `GET`/`HEAD` | `/api/wallpaper/assets/:name?wt=…` | 引擎与界面脚本 |

`Range` 行为遵循 RFC 7233：单段返回 `206` + `Content-Range`；越界返回
`416` + `Content-Range: bytes */size`；`HEAD` 只回头；不带 `Range` 返回 `200` 全量。

---

## 开发

```bash
npm test
```

```
ℹ tests 114
ℹ suites 24
ℹ pass 114
ℹ fail 0
```

测试覆盖：

| 文件 | 覆盖内容 |
| --- | --- |
| `tests/wallpaper-store.test.mjs` | 零复制链接、无限大小、去重、缺失标记、播放列表、自动轮换、网页书签/历史、快捷键归一化、删除不伤源文件、重启后状态留存 |
| `tests/wallpaper-http.test.mjs` | Studio 页与两个入口、`206`/`416`/`HEAD`/`OPTIONS`、区间变体、作用域票据与重放拒绝、跨域防护、`web`/`playlist`/`pick-local`/`link-local`/`config` 路由 |
| `tests/wallpaper-engine.test.mjs` | 7 种布局选择、三屏同播单解码器与画布预算、经济模式、B 站/YouTube/Twitch 解析、`Ctrl+Alt` HUD、原地全屏与 `Esc`、自定义与解绑快捷键、`dispose()` 零泄漏 |
| `tests/sidecar.test.mjs` | 真实启动服务器、Studio HTML、state/web/playlist、Range 流、环境变量注入、独立模式 token、优雅关停与端口复用、跨平台数据目录、仓库洁净度扫描 |

所有测试使用临时目录，跑完自动清理。`npm test` 用 `node --test`，无框架依赖。

---

## 常见问题

**Q：为什么导入一个视频失败，提示超过上限？**
只有 `import`（把文件复制进插件目录）有 256 MiB 上限。用 `+ 关联本地文件（零复制）`
就没有任何体积限制——推荐始终用这种方式。

**Q：三屏同播为什么只有中间在动？**
那是设计。两侧默认走海报（`posterOnly`），只解码中间一路，这样 4K60 才跑得动。
想要三路同时动，用 `三屏混搭`（`triptych-multi`），它会给每格独立解码。

**Q：需要装 ffmpeg 吗？**
不需要。装了就在 `PATH` 上自动发现，能补全分辨率/时长并抽取视频首帧做缩略图；
没装就跳过，壁纸照常播放。

**Q：同步 Steam 后 Windows 上的壁纸去哪了？**
原地没动。插件只记录了路径，播放时按需读取原始文件。
在 Studio 里删除条目也不会删除 Steam 创意工坊里的任何内容。

**Q：网页背景为什么有些站点加载不出来？**
很多站点（比如多数搜索引擎和社交平台）会通过 `X-Frame-Options` / CSP 拒绝被嵌入。
Bilibili / YouTube / Twitch 这类已知播放器已经自动换成官方 embed 地址。

**Q：会不会影响 Antigravity 性能？**
只在回环上跑一个 Node HTTP 服务，渲染走浏览器原生 `<video>`/`<img>`。
页面隐藏、窗口失焦、系统开启"减少动态效果"时都会自动降载，也可以随时 `Alt+9` 一键关掉。

---

## 致谢

- 布局与"零复制"的思路来自日常使用 Wallpaper Engine 的习惯，但本项目与 Valve、
  Wallpaper Engine 官方无任何关联，也不包含其任何代码或资源。
- 感谢 Antigravity 提供了干净的 sidecar 扩展机制。

## 许可

[MIT](LICENSE) © 2026 LeonMinGod
