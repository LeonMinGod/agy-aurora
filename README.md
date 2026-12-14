# AGY Aurora · 极光炫影

> 为 Antigravity 打造的动态背景插件：GIF、视频、网页都能铺满整个窗口当背景。
> 零依赖 · 零复制 · 不限文件大小 · MIT 开源

<p align="center">
  <img src="assets/logo.svg" width="128" height="128" alt="AGY Aurora" />
</p>

<p align="center">
  <a href="README_EN.md">English</a> · <b>简体中文</b>
</p>

---

## 简介

`agy-aurora` 是一个独立的 Antigravity / AGY Lab 插件（sidecar），把本地 GIF / 视频 / 图片或任意网页放到整个窗口后面播放，写代码、对话、终端照常使用。

本地文件**不复制、不转码**：插件只记路径，播放时用 HTTP Range 直接从原文件流式读取。4K 母带、几十 GB 的素材、Steam 创意工坊壁纸都能直接用，不额外占磁盘。

## 📸 预览

### 整窗动态背景 + `Ctrl+Alt` 悬浮播放器

![整窗动态背景与极光悬浮播放器](docs/previews/cinema-hud.jpg)

### 边写代码边看视频

![边写代码边看视频](docs/previews/workspace-backdrop.jpg)

### `👁 透视观影` + 可拖拽悬浮播放器

![透视观影模式与可拖拽悬浮播放器](docs/previews/peek-mode-draggable-hud.jpg)

---

## 功能

### 🎬 本地媒体

- 图片：GIF / WebP / AVIF / PNG / JPG；视频：MP4 / WebM / MKV / MOV。
- **关联本地文件（零复制）**：没有体积上限，只读文件头 4 KiB 校验格式，其余按需流式读取。
- **上传导入**（包括直接拖进 Studio 的文件）：会复制进插件目录，单文件上限 256 MiB、总量 1 GiB。
- 源文件被移走会标记为「缺失」；在插件里删除条目**永远不会删你的原文件**。

### 🖼️ 7 种布局

| 布局 | 说明 |
| --- | --- |
| `auto` 自动适配 | 横屏素材铺满；竖屏素材在宽窗口里自动分双屏（窗口 ≥ 760px）或三屏（≥ 1100px） |
| `diptych-sync` 双屏同播 | 同一素材左右两屏同步播放 |
| `triptych-sync` 三屏同播 | 同一素材三块竖屏同步播放 |
| `cover` 铺满 | 等比放大铺满，裁掉溢出部分 |
| `contain` 适应 | 完整显示，留黑边 |
| `blur-wings` 柔光侧翼 | 中间完整显示，两侧用模糊画面填充 |
| `tile-x` 横向平铺 | 横向重复平铺 |

双屏 / 三屏只解码一路 `<video>`，再用 Canvas 按 60fps 切分合成；合成画布默认限制在约 1080p 的像素量，「流畅」档放宽到约 2560。还想更省电，可以在「设置与热键 → 多屏性能」切到「单屏播放（省电）」，只有一屏播放，其余显示海报。窗口宽度不到 760px 时，多屏布局会退回铺满。

### 🎮 Steam Wallpaper Engine 同步

- 自动定位 Steam（注册表 → `libraryfolders.vdf` 多库 → 默认路径），扫描创意工坊与 `myprojects`。
- 连同 Wallpaper Engine 的播放列表一起导入；3D 场景（`scene.pkg`）浏览器播不了，会跳过并计数。
- 全程零复制，不动 Steam 目录里的任何文件。

### 📚 播放列表与自动轮换

- 壁纸卡片点 `+` 加入播放队列，用 ←/→ 调整顺序；可「💾 保存当前列表」「另存新列表」，保存的列表可重命名、加星标。
- 列表里点「▶ 轮播此列表」开始定时轮换：间隔 30 秒 ~ 1 小时，顺序或随机，列表至少要有 2 项。切到网页模式时轮换自动暂停。⏮ ⏭ 和「上一张 / 下一张」快捷键也跟随顺序 / 随机设置（随机时 ⏮ 沿播放历史一张张往回退，最多到最近 50 张；⏭ 先按原路走回来，走到最新一张后才重新随机抽）。
- 壁纸卡片可 ★ 收藏置顶，并能按收藏筛选。
- 「失焦时暂停」「隐藏时暂停」默认关闭，「遵循减少动态」默认开启，都能在设置里改。

### 🌐 内置浏览器 / 网页背景

- 在 AGY Lab 窗口里，网页用真 `<webview>` 打开（独立 cookie 分区 `persist:agy-aurora`），**不受 X-Frame-Options / CSP 限制**，普通视频网站都能直接看。
- 会拦截网站自带的「失焦 / 切后台就暂停」脚本，切回写代码视频也不会停。
- 「🎞 只看视频」自动找出主视频（避开侧栏和浮窗广告）铺满画面，只在 `<webview>` 下可用。
- 「⛶ 设为全屏壁纸」把正在看的页面无缝变成整窗背景，不刷新、不中断播放；直接点左侧对话也会自动切过去。
- 「⛶ 全屏交互」或 `Alt+W` 让背景网页可以点击、滚动、登录，顶部「返回写代码 (Esc)」一键退回。
- 「智能转嵌」（默认开，可关）会把 Bilibili / YouTube / Twitch 视频链接换成官方播放器页；`.mp4` / `.webm` / `.mov` 和图片直链走原生播放。
- 书签可加星标；历史保留最近 30 条，可单条删除或清空。
- 在普通浏览器标签页里打开 Studio（比如 `npm start`）时没有 `<webview>`，会退回带 `sandbox` 的 iframe。

### 🎥 `Ctrl+Alt` 影院播放器

按住 `Ctrl+Alt` 呼出悬浮播放器，松开隐藏；可拖拽，位置会记住。

- 进度、倍速（0.5x – 2x）、`«` `»` 快退快进 10 秒、音量 / 静音。
- 🔀 随机就是播放列表的「顺序 / 随机」，⏮ ⏭ 和自动轮播都跟着它；布局下拉菜单和面板里的「布局」选项完全一样（自动适配 / 双屏同播 / 三屏同播 / 全屏铺满 / 完整适应 / 柔光侧翼 / 横向平铺）。网页模式下这两项隐藏。
- 图片 / GIF 壁纸用同一套布局：进度条只读，显示距离下次自动轮播的时间（没开轮播时为空）；播放键是全局暂停，GIF 定格、轮播暂停。
- 播放器显示时直接按 `空格` 暂停、`←/→` 快退快进 5 秒（`Shift` 30 秒）、`↑/↓` 音量 ±10%。
- `Ctrl+Alt+P` 固定播放器；`Alt+V` 透视观影，界面淡化到 12%，`Esc` 恢复。

### ⌨️ 快捷键

都能在「设置与热键」里重新录制（必须带 Ctrl / Shift / Alt），留空即解绑，冲突会标红并拒绝保存。

| 动作 | 默认 |
| --- | --- |
| 暂停 / 继续 | `Alt+0` |
| 静音 | `Alt+1` |
| 下一张 / 上一张 | `Alt+2` / `Alt+3` |
| 总开关 | `Alt+9` |
| 固定播放器 | `Ctrl+Alt+P` |
| 透视观影 | `Alt+V` |
| 网页原地全屏 | `Alt+W` |
| 壁纸 ⇄ 网页模式 | `Alt+B` |
| 展开 / 收起面板 | `Alt+A` |
| 快进 / 快退 10 秒（`Shift` 30 秒） | `Ctrl+Alt+→` / `Ctrl+Alt+←` |

### 🪟 侧边栏面板

- 装好后左侧边栏「插件」下方会出现 `AGY 极光炫影` 入口，点开是一块全高毛玻璃面板，分「壁纸库 / 内置浏览器 / 设置与热键」三栏；点面板外任意位置（比如左侧对话）、`✕ 返回` 或按 `Esc` 收起。
- 面板以原生 DOM 挂进宿主窗口（不用 iframe），和整窗背景共用同一个引擎，改动立即生效，不会出现第二路声音。
- 设置页右半边镂空露出真实背景，调遮光、模糊、对齐时所见即所得。
- 右侧插件栏的 Aux Pane 显示运行状态，并提供快捷遥控（开关、暂停、静音、上一张 / 下一张、切网页模式、遮光和模糊）。
- 界面（含悬浮播放器）支持中文 / 英文，默认跟随 `AGY_AURORA_LANGUAGE`（默认 `zh-CN`），也可以在「设置与热键」页临时切换（不保存）。

---

## 安装

需要 Node.js ≥ 20。

```bash
git clone https://github.com/LeonMinGod/agy-aurora.git
cd agy-aurora
npm run install:local        # 已装过的话加 -- --force
```

Windows 也可以用 `.\install.ps1`（重装加 `-Force`），macOS / Linux 用 `./install.sh`（重装加 `--force`）。装完重启 Antigravity，侧边栏就能看到 `AGY 极光炫影`。

安装器会自动识别宿主（`AGY_LAB_GEMINI_DIR` 可强制指定），只把插件文件复制到 `<配置目录>/config/plugins/agy-aurora/`（macOS / Linux 为 `<配置目录>/plugins/agy-aurora/`），不会动其他插件。想手动安装，把整个仓库复制过去即可。

| 平台 | AGY Lab | Antigravity |
| --- | --- | --- |
| Windows | `%APPDATA%\AGY Lab\gemini` | `%APPDATA%\Antigravity` |
| macOS | `~/Library/Application Support/AGY Lab/gemini` | `~/Library/Application Support/Antigravity` |
| Linux | `$XDG_CONFIG_HOME/agy-lab/gemini` | `$XDG_CONFIG_HOME/antigravity`（默认 `~/.config/antigravity`） |

### 独立运行

不装插件也能当本地网页用：`npm start`，然后打开终端里打印的 `http://127.0.0.1:<端口>/?token=…`。独立模式默认只有 Studio，不连宿主调试端口，也没有整窗背景；网页模式在这里走 iframe，部分站点会拒绝被嵌入。

### 卸载

```bash
npm run uninstall:local                  # 删除插件目录
npm run uninstall:local -- --purge-data  # 连插件自己的数据一起删
```

`--purge-data` 只删 `plugin_data/agy-aurora/`（状态、缩略图、上传副本），**不会碰你的原始媒体**。

<details>
<summary>环境变量</summary>

| 变量 | 作用 |
| --- | --- |
| `SIDECAR_UI_PORT` / `PORT` | 监听端口（`0` = 随机） |
| `SIDECAR_UI_TOKEN` | 访问 token（Antigravity 自动注入） |
| `AGY_AURORA_DATA_DIR` | 覆盖数据目录 |
| `AGY_AURORA_WINDOW_BRIDGE` | `1` 启用整窗背景，`0` 彻底关闭；插件安装后默认 `1`，独立运行默认不启用 |
| `AGY_AURORA_PORT_FILE` | 指定 `DevToolsActivePort` 路径（调试 / 测试用） |
| `AGY_AURORA_CDP_PORT` | 直接指定调试端口 |
| `AGY_AURORA_PASSIVE_ROTATOR` | `1` = 不启动本地轮换定时器（由主进程统一 tick） |
| `AGY_AURORA_MUTE_STUDIO_PREVIEW` | `1` = 静音 Studio 侧预览，避免二次回声 |
| `AGY_AURORA_LANGUAGE` | 界面语言（默认 `zh-CN`，非 `zh` 开头即英文） |
| `AGY_LAB_GEMINI_DIR` | 覆盖宿主配置根目录 |
| `AGY_AURORA_PLUGINS_DIR` | 覆盖插件安装目录 |
| `FFMPEG_PATH` / `FFPROBE_PATH` | 指定 ffmpeg / ffprobe |

重装（`--force`）会保留 `sidecar.json` 里你自定义的 `env`，但会剔除 `AGY_AURORA_DATA_DIR` / `AGY_AURORA_PASSIVE_ROTATOR` / `AGY_AURORA_MUTE_STUDIO_PREVIEW` 这几个旧开关；不想剔除就加 `--keep-env`。

</details>

---

## 安全与隐私

- **只监听 `127.0.0.1`**，不对局域网 / 外网开放；没有遥测、统计、崩溃上报，也不检查更新。
- 唯一的外网请求来自你在网页模式里自己打开的网站。
- 媒体流使用按条目签发的 HMAC 作用域票据，换个 ID 就 401；注入宿主窗口的脚本只拿短时效票据，拿不到主 token。
- 写操作校验同源与 `Sec-Fetch-Site`，拒绝非回环 `Host` 头和路径穿越。宿主窗口这类来源（`file://`、`vscode-file://`、`null`、本机回环 `http(s)`）允许跨域，但仍需有效 token；其他网页来源一律 403。
- 只读你明确指定的媒体文件、Steam 目录清单和宿主的 `DevToolsActivePort`；只写 `plugin_data/agy-aurora/`。浏览器数据、聊天记录、凭据等一概不读。
- 不改 `app.asar`、不往 Antigravity 安装目录写文件、不改 Electron 启动参数、不重启宿主、不碰其他插件。
- **零运行时依赖**：只用 Node 内置模块，`dependencies` 为空。CDP 客户端在 Node 22+ 用内置 `WebSocket`，Node 20 用自带的最小 RFC 6455 实现。

### 整窗背景是怎么做的

整窗背景需要往宿主渲染进程注入脚本。插件读取宿主**自己**写下的 `DevToolsActivePort`，连上那个本来就开着的调试端口（CDP）完成注入，不会自己开调试器。

- 找不到端口文件或连不上：打一行日志后退避重试，Studio 照常可用。
- 注入内容都在 `agyAurora` 命名空间下，`globalThis.__agyAuroraDispose()` 可全部撤掉。
- 不接受这种方式就设 `AGY_AURORA_WINDOW_BRIDGE=0`，一次连接都不会建。

---

## 工作原理

```
Antigravity / AGY Lab
   │  spawn: node sidecars/aurora/main.mjs   (SIDECAR_UI_PORT / SIDECAR_UI_TOKEN)
   ▼
127.0.0.1:<port>
   ├── /  · /wallpaper     Studio 页面
   ├── /aux                右侧 Aux Pane 遥控
   └── /api/wallpaper/…    REST + 媒体流（lib/wallpaper-http.mjs）
                             └── lib/wallpaper-store.mjs  零复制链接、播放列表、Steam、轮换
   │
   └── lib/window-bridge.mjs（可选）DevToolsActivePort → CDP
          注入 wallpaper-engine.js + wallpaper-ui.js + aurora-client.js
          ▼
       宿主主窗口：整窗背景 + 侧边栏入口 + 原生 DOM 面板
```

<details>
<summary>目录结构</summary>

```
agy-aurora/
├── plugin.json               # 插件清单
├── sidecars/aurora/
│   ├── sidecar.json          # sidecar 清单（Aux Pane 视图）
│   └── main.mjs              # 服务入口
├── lib/
│   ├── paths.mjs             # 宿主识别、DevToolsActivePort 候选
│   ├── atomic-fs.mjs         # 原子写入
│   ├── window-bridge.mjs     # 零依赖 CDP 客户端
│   ├── aurora-client.js      # 注入宿主：整窗背景 + 侧边栏入口 + 面板
│   ├── aux-pane.mjs          # 右侧 Aux Pane
│   ├── wallpaper-store.mjs   # 状态、链接、播放列表、Steam、轮换
│   ├── wallpaper-http.mjs    # 路由、Range 流、票据
│   ├── wallpaper-engine.js   # 背景渲染引擎
│   └── wallpaper-ui.js       # Studio 界面
├── scripts/                  # install / uninstall
├── tests/
├── docs/previews/
└── assets/logo.svg
```

</details>

<details>
<summary>REST 接口</summary>

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/` · `/wallpaper` | Studio 页面 |
| `GET` | `/api/wallpaper/state` | 完整状态快照 |
| `POST` | `/api/wallpaper/import` | 上传导入（复制到插件目录） |
| `POST` | `/api/wallpaper/pick-local` | 系统文件选择器 + 零复制链接 |
| `POST` | `/api/wallpaper/link-local` | 按路径零复制链接 |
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
| `GET` / `HEAD` | `/api/wallpaper/media/:id?wt=…` | 媒体流，支持 `Range` |
| `GET` / `HEAD` | `/api/wallpaper/poster/:id?wt=…` | 海报图 |
| `GET` / `HEAD` | `/api/wallpaper/assets/:name?wt=…` | 引擎与界面脚本 |

`Range` 遵循 RFC 7233：单段返回 `206`，越界返回 `416` + `Content-Range: bytes */size`，不带 `Range` 返回 `200` 全量。

</details>

---

## 开发

```bash
npm test
```

用 `node --test`，无框架依赖；测试全部跑在临时目录里，CDP 相关只连本地 mock，不碰真实宿主。

---

## 常见问题

**Q：导入视频提示超过上限？**
拖进 Studio 的文件和「上传导入」一样会复制进插件目录，单文件上限 256 MiB。大文件请用 `+ 关联本地`（零复制），没有上限。

**Q：需要装 ffmpeg 吗？**
不需要。`PATH` 上有（或用 `FFMPEG_PATH` / `FFPROBE_PATH` 指定）就自动用来补全分辨率 / 时长、抽帧做缩略图，没有就跳过，播放不受影响。

**Q：有些网页在内置浏览器里打不开？**
在 AGY Lab 窗口里，网页走 `<webview>`，不受 X-Frame-Options / CSP 嵌入限制。只有在普通浏览器标签页里单独打开 Studio 时才会退回 iframe，这时部分站点会拒绝被嵌入，可以点「↗ 外部打开」。另外 B 站 / YouTube / Twitch 链接默认会被换成官方播放器页，想看原网页就关掉「智能转嵌」。

**Q：会拖慢 Antigravity 吗？**
后台只有一个回环 Node HTTP 服务。多屏布局只解码一路视频；还嫌重可以切「单屏播放（省电）」、在设置里打开「失焦时暂停」/「隐藏时暂停」，或者 `Alt+9` 一键关掉。

---

## 致谢

- 布局与「零复制」思路来自日常使用 Wallpaper Engine 的习惯，但本项目与 Valve、Wallpaper Engine 官方无任何关联，也不包含其任何代码或资源。
- 感谢 Antigravity 提供干净的 sidecar 扩展机制。

## 许可

[MIT](LICENSE) © 2026 LeonMinGod
