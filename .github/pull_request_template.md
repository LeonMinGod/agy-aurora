## 改动说明 / Summary

<!-- 请简述本次 PR 解决的问题、核心实现思路与影响范围。 -->
<!-- Briefly describe the problem, core implementation, and affected scope. -->

- 

## 实机验证清单 / Verification Checklist (Required)

> [!IMPORTANT]
> 请提交者在合并前**自行完成实机验证**。若缺少实机验证、存在性能退化或 UI/样式回归，维护者将直接 `Request Changes` 打回修改，由提交者修复并重新验证后再审阅。
>
> Please complete real-machine verification before requesting review. PRs with missing verification, performance regressions, or UI/transparency issues will be returned via `Request Changes` for the author to fix and re-verify before merge.

- [ ] **全量测试通过**：已运行 `npm test` 且全部通过，并为新增逻辑/修复补齐了回归单测。(`npm test` passes with regression tests added)
- [ ] **实机安装验证**：已在 AGY Lab / Antigravity 中通过 `node scripts/install.mjs --force` 实际安装并运行测试，**非仅依赖单测**。(Verified live in AGY Lab / Antigravity, not unit tests only)
- [ ] **流畅度与性能检查**：使用高码率/高帧率视频（如 4K 60fps）播放时，切换会话、点击页面、调整窗口大小或开合侧栏无卡顿、无掉帧、无高频全页重排 / 样式失效。(No stutter, frame drops, or forced reflow/style thrash during 4K60 video playback across clicks, resizes, and sidebar toggles)
- [ ] **透明与毛玻璃视觉检查**：在所有相关模式（本地壁纸、网页模式、设置页实时预览、透视模式）下，透明壳层、毛玻璃、侧栏、标题栏和右侧面板均渲染正常，无整页变黑/失去透明或遮挡壁纸问题。(Glass shell, transparency, titlebar, sidebar, and right panels render properly across all modes without opaque/black regression)
- [ ] **生命周期与资源清理**：停用壁纸、切换模式或热重载时，所有自定义 DOM、CSS 变量、`data-*` 属性、全局事件监听及 `ResizeObserver` / `MutationObserver` 均能干净释放。(All custom DOM, CSS variables, `data-*` attributes, listeners, and observers are cleanly disposed on disable, mode switch, or hot reload)
- [ ] **仓库清洁**：未改动无关文件，未包含个人路径、本地媒体文件名、密钥或临时调试代码。(No unrelated changes, personal paths, local media names, secrets, or debug leftovers)

## 测试环境与实机截图 / Environment & Evidence

<!-- 涉及 UI、样式、播放或布局改动时，请附上实机截图或短录屏。 -->
<!-- Please attach screenshots or a short recording for UI, styling, layout, or playback changes. -->

- OS / Host（例如 Windows 11 + AGY Lab）:
- 测试素材类型（静态图 / GIF / 4K60 视频 / 网页模式）:
- 实机截图 / 录屏:
