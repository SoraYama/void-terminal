> **Date / Revised**: 2026-11-26

# PWA 安装能力与 iPhone Duo 多形态自适应设计

## 1. 背景与问题

虚空终端（`void-terminal`）原有的响应式布局基于桌面端与传统直板手机设计（`1600px / 1150px / 850px / 650px` 四档固定宽度断点），尚未具备完整 PWA（Progressive Web App）可安装与离线回退能力，也未针对横向内折双屏手机（以 iPhone Duo 为研究基线：外屏 5.49" + 内屏 7.76" 4:3 折叠屏）的独特视口比例与物理折痕建立形态感知体系。

在未改造前的实测审计中，6 个核心工作区（首页 Home、对话 Chat、尘世文卷 Library、万象集录 Museum、群星图鉴 Characters、提瓦特舆图 Map）暴露出五类典型结构缺陷：

1. **外屏小视口裁切**：外屏 Safari 竖屏（`382×580`）与内屏 50/50 Split View（`385×571`）下，首页大边距导致提问框与建议按钮被裁切或与页脚重叠；外屏横屏（`594×368`）下顶栏、筛选条与翻页栏叠加挤压列表区至不足 `50px`。
2. **内屏竖屏窄列压缩**：内屏竖屏（`669×867` / `669×951`）略大于 `650px` 断点，侧栏收起后主区宽约 `593px`，但群星图鉴属性页仍维持左右两栏，导致立绘区被挤压至约 `134px` 宽。
3. **内屏横屏单栏浪费**：内屏横屏（`951×585` / `951×669`）落入 `<= 1100px` 断点，万象集录详情被强行折叠为弹窗，对话来源抽屉仍为阻塞式遮罩，未能发挥 4:3 宽屏双栏“左问右查 / 左目右详”优势。
4. **半折折痕遮挡与中断**：书本半折（`book-folded`）与书案半折（`tabletop-folded`）缺少中缝避让，按钮、弹窗与侧栏历史条目跨过折痕区；若靠重挂载组件切换布局，则会打断角色配音播放、对话滚动位置与草稿状态。
5. **触控与系统集成缺口**：缺少四边安全区协调、16px 输入防自动缩放、虚拟键盘避让、触控设备免悬停操作入口以及标准 Web App Manifest / Service Worker / 离线回退体验。

---

## 2. iPhone Duo 物理基线、Safari 27.1–27.2 与视口形态矩阵

### 2.1 硬件规格与等效视口矩阵

| 屏幕形态 | 物理参数参考 | 逻辑视口（Standalone / 全屏） | 逻辑视口（Safari SVH / LVH） | 对应目标形态 |
| --- | --- | --- | --- | --- |
| 外屏竖屏 | 5.49" 外屏（84pt 侧边控制栏） | `466×678`（含安全区） | `382×580` SVH / `382×618` LVH | `compact-portrait` |
| 内屏 50/50 分屏 | 内屏单侧 Split View | `~385×655` | `385×571` SVH / `385×609` LVH | `compact-portrait` |
| 外屏横屏 / 帐篷 | 5.49" 横置 / 帐篷 | `678×466` | `594×368` SVH / `594×406` LVH | `compact-landscape` |
| 传统直板大屏横屏（负样本） | 6.7"–6.9" 非折叠直板 | `932×430` | `932×400` / `844×390` | `compact-landscape`（严禁误判内屏） |
| 内屏竖屏（180° 展平） | 7.76" 4:3 内屏 | `669×951` | `669×867` SVH / `669×902` LVH | `inner-portrait` |
| 内屏横屏（180° 展平） | 7.76" 4:3（`2853×2007` @3x → `2670×1878` 面板） | `951×669`（中缝 `x≈475.5pt`） | `951×585` SVH / `951×620` LVH | `inner-landscape` |
| 书本半折（竖向中缝） | 左右双页（75°–150°） | `951×669`（中缝 `x=475.5`） | `951×585`（中缝 `x=475.5`） | `book-folded` |
| 书案半折（横向中缝） | 上看下控（75°–150°） | `669×951`（中缝 `y=475.5`） | `669×867`（中缝 `y=433.5`） | `tabletop-folded` |
| 桌面端基线 | 传统宽屏键鼠 | `1440×900` / `1920×900` | `1440×900` | `desktop`（保持既有布局不变） |

### 2.2 Safari 27.1 / 27.2 平台限制与关键防坑

1. **W3C `Device Posture API` 与 `Viewport Segments API` 默认关闭**：零售版 iPhone Duo 的 Safari 27.1 / 27.2 将 `navigator.devicePosture` 与 `window.viewport.segments` 置于 Developer Feature Flags 下默认关闭，且 180° 展平上报为 `continuous` / 单段。因此采用三层引擎（原生 API 优先、零空洞几何启发式兜底、手动形态切换器直达），确保零售设备开箱即用。
2. **禁止依赖 `screen.width` 与冻结 `User-Agent`**：折叠/展开过渡中 `screen.width` 可能冻结在外屏 `466`，且 `User-Agent`（UA）可能冻结在 `iPhone OS 18_7` 或 `MacIntel` 触控标识；分类器完全基于 `innerWidth`、`innerHeight`、长宽比与 `(pointer: coarse)` 实时判定，绝不读取 `screen.width` 或 `User-Agent`。
3. **直板横屏防误判守卫**：启发式分类器通过短边/高度与比例门槛（`height <= 500` 或 `aspectRatio > 1.85`）严格隔离传统直板大屏横屏（如 `932×400`、`844×390`）与内屏横屏（`951×585`，高 `585 > 500` 且长宽比 `1.63 <= 1.85`），确保直板手机横置绝不会被误判为 `inner-landscape`。同时兼容无缝柔性 OLED 折痕（`hingeGap = 0px`）与物理铰链间隙（默认 `16px`），统一给出 `>= 28px` 的视觉与交互避让带（`--duo-crease-half: max(14px, calc(var(--duo-hinge-gap, 16px) / 2 + 6px))`）。
4. **虚拟键盘与 `theme-color` 协调**：Safari 27 暂不支持 W3C `VirtualKeyboard` API，改由 `window.visualViewport` 实时计算 `--vk-inset`（并对缩放 `scale > 1.05` 防误触发）；`Terminal` 随 `data-theme` 实时同步 `<meta name="theme-color">`（`#f7f4ed` / `#202e3e`），与 Safari 27.1 外屏 84pt 侧边控制栏及独立窗口状态栏配色协调。

---

## 3. 端到端技术架构（M1–M4）

### 3.1 M1 — PWA 基础能力、图标资产与离线回退

- **Web App Manifest**：`apps/web/src/app/manifest.ts` 通过 Next.js 16 `MetadataRoute.Manifest` 输出 `/manifest.webmanifest`，配置 `id: '/'`、`start_url: '/?source=pwa'`、`scope: '/'`、`display: 'standalone'`、`display_override: ['window-controls-overlay', 'standalone', 'minimal-ui']`、`orientation: 'any'`、`background_color: '#f7f4ed'`、`theme_color: '#243d52'`、4 张独立用途图标（`192`/`512` 常规 `any` 与 `maskable` 分开声明，杜绝 `"any maskable"`），以及 4 个核心功能区 `shortcuts`（`/`、`/characters`、`/museum`、`/map`）。
- **根布局元数据与动态 `theme-color`**：`apps/web/src/app/layout.tsx` 声明 `export const viewport`（`viewportFit: 'cover'`、`maximumScale: 5`、明暗双 `themeColor: '#f7f4ed' / '#202e3e'`）与 `metadata.appleWebApp`（`capable: true`、`title: '虚空终端'`、`statusBarStyle: 'black-translucent'`、`formatDetection: { telephone: false }`）；客户端切换明暗主题时由 `syncThemeColorMeta()`（`apps/web/src/components/pwa-ui.tsx`）在 `terminal.tsx` 中实时同步 `<meta name="theme-color">`。
- **零依赖 Service Worker 与严格安全缓存策略**：`apps/web/public/sw.js`（与 `apps/web/src/lib/pwa-routing.ts` 保持 1:1 分类对齐）采用版本化缓存（`vt-shell-v1`、`vt-static-v1`、`vt-assets-v1`，统一前缀 `vt-`）：
  - **静态路由快速绕过**：在 `install` 阶段通过受保护的 `InstallEvent.addRoutes()` 将 `POST`、`/api/*`、`/support/*` 直连网络；
  - **严格 `fetch` 绕过（不调用 `event.respondWith`）**：非 GET 请求、跨域请求、全部 `/api/*`（保障托管账户会话、SSE `/api/chat`、配额计数、`/api/support/bsc-qr` 与 16 MB 角色 WAV 语音直通）、`/support/*`、`/sw.js`、`/manifest.webmanifest`，以及 Next.js 16 App Router 的 **RSC / Flight** 载荷（`_rsc` 参数、`rsc` / `next-action` / `next-router-prefetch` / `next-router-segment-prefetch` / `next-router-state-tree` 请求头、`Accept: text/x-component`）；
  - **最小化预缓存保护限流**：仅预缓存 `/offline`、`/icons/icon-192.png`、`/assets/brand-wordmark-v4.png` 及最多 12 个 `/offline` 所需 chunk，**严禁批量预缓存 `public/assets/fonts/archive/` 下的 101 个 `.woff2` 字体文件**，避免触碰 `deploy/nginx.conf` 的 `rate=30r/m burst=20` 限流；
  - **分层缓存策略**：`/_next/static/*` 采用 Cache-First，`/assets/*` 与 `/icons/*` 采用有界懒加载 SWR（上限 80 条），`mode === 'navigate'` 页面导航采用 Network-First（不缓存动态 SSR HTML）并在断网时回退至 `/offline` 或内联 `503` 页面；支持 `SKIP_WAITING` 与 `GET_VERSION` 消息协议（由 `use-pwa.ts` 仅清理 `vt-*` 缓存而不影响 IndexedDB 历史记录）。
- **独立离线页与图标生成**：`apps/web/src/app/offline/{page.tsx, offline-view.tsx, offline.css}` 以 `force-static` 零外链静态渲染双语离线页，重连按钮主动探测 `GET /api/status`（`cache: 'no-store'`）；`scripts/generate-icons.mjs` 复用 Next.js 自带 `sharp` 读取 `apps/web/src/app/icon.svg`，生成 `apps/web/src/app/favicon.ico`（16/32/48px）、`apps/web/src/app/apple-icon.png`（180×180 不透明底）及 `apps/web/public/icons/icon-{192,512}{,-maskable}.png`（`maskable` 严格收敛在 80% 安全圆内、不透明 `#243d52` 背景）。
- **服务端响应头**：`apps/web/next.config.ts` 在保留原有 `/:path*` 安全头与 `output: "standalone"` 的基础上，为 `/sw.js` 施加 `Content-Type: application/javascript; charset=utf-8`、`Cache-Control: no-cache, no-store, must-revalidate`、`Content-Security-Policy: default-src 'self'; script-src 'self'`、`Service-Worker-Allowed: /`，并为 `/manifest.webmanifest` 施加 `application/manifest+json` 头（`deploy/nginx.conf` 保持不变）。

### 3.2 M2 — 三层渐进式形态检测引擎与 PWA Hooks

- **三层检测与降级引擎**（`apps/web/src/lib/device-posture.ts`）：优先级为 **Tier 3（手动覆盖）> Tier 1（W3C 原生）> Tier 2（零空洞几何启发式）**：
  1. **Tier 1（W3C 原生硬件能力）**：优先读取 `navigator.devicePosture.type` 与 `window.viewport.segments`（双段矩形坐标）及对应媒体查询，支持真实垂直/水平分割及 `hingeGap = 0px` 无缝屏。
  2. **Tier 2（视口与指针启发式）**：在浏览器未暴露原生折叠段 API 时，结合 `innerWidth`、`innerHeight`、长宽比与 `(pointer: coarse)` 区分 `compact-portrait`、`compact-landscape`、`inner-portrait`、`inner-landscape` 与 `desktop`。
  3. **Tier 3（用户显式覆盖与预览参数）**：支持 `?duoPosture=compact|inner-portrait|book|tabletop` 只读会话预览参数（不污染 `localStorage`），以及设置/侧栏手动切换（`auto | compact | inner-portrait | book | tabletop`）持久化至 `localStorage`（`apps/web/src/lib/preferences.ts`），同时记录 `data-duo-source="native|heuristic|manual"`。
- **DOM 属性与 CSS 自定义变量契约**：`apps/web/src/lib/use-device-posture.ts` 实时向 `:root` 维护 4 个 DOM 属性（`data-duo-posture`、`data-duo-source`、`data-standalone`、`data-keyboard`）与 7 个 CSS 自定义变量（`--app-height`、`--vk-inset`、`--duo-hinge-x`、`--duo-hinge-y`、`--duo-hinge-gap`、`--seg-a-size`、`--seg-b-size`）。
- **PWA 生命周期 Hook**：`apps/web/src/lib/use-pwa.ts` 封装 SW 注册（`scope: '/'`, `updateViaCache: 'none'`）、受保护的一次性 `controllerchange` 刷新（首次安装绝不重刷）、版本更新检测、`beforeinstallprompt` / `appinstalled` 捕获、iOS Safari 引导检测、7 天静音策略、在线/离线状态以及仅清理 `vt-*` 的缓存管理；双语文案（130 键编译期对称）统一维护于 `apps/web/src/lib/i18n.ts`。

### 3.3 M3 — PWA 交互表面与跨形态连续性

- **统一 PWA 界面组件**（`apps/web/src/components/pwa-ui.tsx`、`apps/web/src/app/pwa-ui.css`）：
  - `PwaInstallCard`（首页内嵌卡片 + 其他页面浮动安装卡片）与 `PwaIosGuideDialog`（iOS 26/27 & iPhone Duo Safari 两步添加至主屏幕引导，独立窗口下自动隐藏）；
  - `AppStatusToasts`（统一承载离线、重连、SW 更新、存储警告，SSE 流式生成中延迟更新、存在未发送草稿或内存 BYOK 密钥时给出明确提醒，并在书本/书案模式下避开折痕）；
  - `PostureSwitcher`（设置弹窗形态面板）与展开侧栏/移动抽屉快捷形态选择器；
  - 非破坏式自动收起侧栏浮层（`data-posture-overlay="true"`），展开时不挤压主工作区且不覆盖桌面端持久收起偏好。
- **零卸载状态连续性**：
  - **对话停靠来源抽屉**（`apps/web/src/components/terminal.tsx`、`source-drawer.tsx`）：在 `inner-landscape` 与 `book-folded` 中自动切换为非阻塞右栏停靠（`data-source-docked="true"`，“左问右查”）；`useConversationScroll` 通过宽度变化阈值（`>= 2px`）保持折叠旋转时的阅读锚点不漂移。
  - **万象集录三态与 LRU 状态缓存**（`apps/web/src/components/museum/museum-workspace.tsx`、`item-detail.tsx`）：`resolveMuseumDetailMode` 根据形态在 `dialog`、`dual-pane`、`tabletop-inline` 间切换，64 项 LRU `ItemDetailUiState` 完整保留所选标签、等级、精炼与滚动位置。
  - **群星图鉴零卸载原声连续性**（`apps/web/src/components/characters/character-detail.tsx`）：固定组件树挂载并输出 `data-character-region` / `data-character-tab` 语义属性，跨形态切换时 `<CharacterVoices>` 绝不卸载，原声 `<audio>` 连续播放不中断。
  - **原文划词与地图触控/手写笔优化**（`apps/web/src/components/library-record.tsx`、`maps/map-workspace.tsx`、`resource-map-card.tsx`）：捕获阶段 `selectionchange` 守卫支持触控/手写笔划词提问；地图支持 `clampResizedMapScale` 视口缩放防偏移、`archive-session.ts` 地图暖缓存、Apple Pencil `pointerType === 'pen'` 指针捕获与紧凑/竖屏默认折叠筛选摘要条。

### 3.4 M4 — 五大差异化多形态布局、折痕数学与工程细节

所有多形态 CSS 集中于 `apps/web/src/app/duo-postures.css`（并在 `apps/web/src/app/globals.css` 第 1 行 `@import`，遵循 Next.js 16 Turbopack Lightning CSS 规范），配合 `globals.css`、`museum.css`、`characters.css`、`map-workspace.css` 的四边安全区与触控防缩放加固：

1. **`compact-portrait`（外屏竖屏 `382×580` / 分屏 `385×571` / `466×678`）**：
   - `<= 650px` 顶栏收紧至 `52px + env(safe-area-inset-top)`，扩大内容可见占比；
   - 首页重算弹性顶部留白并令 `.home-footer` 回归文档流，确保标题、输入框与建议按钮在 `382×580`、`385×571` 及 `390×664` 托管点数提示下均无裁切与重叠。
2. **`compact-landscape`（外屏横屏/帐篷 `594×368` / `678×466` / 传统直板横屏 `932×400`）**：
   - `<= 650px` 使用 `44px` 超薄顶栏，`>= 651px` 收起为 `56px` 图标轨（仅限 `[data-collapsed="true"]`，不影响展开浮层）；
   - 首页转为 `44% / 56%` 双栏、地图转为 `200px / 1fr` 双栏、角色详情转为 `40%` 吸顶立绘 + `60%` 属性面板、万象集录与群星目录启用整体单层滚动避免在 `368px` 极矮屏中挤压卡片区。
3. **`inner-portrait`（内屏竖屏 `669×867` / `669×951`）**：
   - 修复群星图鉴立绘 `134px` 挤压问题，重排为全宽展示立绘（实测宽 `553px`）+ 双列属性网格；
   - 尘世文卷转为水平筛选胶囊 + 双列卡片；万象集录使用四列网格与 `580px` 居中详情弹窗；地图采用默认折叠筛选条 + `56dvh` 高视口画布；非停靠来源抽屉转为 `55dvh` 底部抽屉。
4. **`inner-landscape` 与 `book-folded`（内屏横屏与书本半折 `951×585` / `951×669`）**：
   - 全站采用**统一左锚定竖向折痕公式**：
     - `左列宽 = calc(var(--duo-hinge-x, 50vw) - var(--duo-rail-w, 76px) - var(--pane-pl) - var(--duo-crease-half, 14px))`
     - `column-gap: var(--duo-crease-gutter, 28px)`，`右列宽 = minmax(0, 1fr)`
     - 左列右边界代数精确对齐 `hinge_x - 14px`（`461.5px < 463px`），右列左边界对齐 `hinge_x + 14px`（`489.5px > 488px`），对任意 `safe-area-inset-right` 与 `hingeGap = 0px` 均保持零像素误差。
   - **书本双页展开**：首页左题右问、对话“左问右查”停靠来源抽屉、尘世文卷左正文右伴读与关联出处双页典籍、万象集录左清单右详情、群星图鉴全 5 标签页 + 页眉头像条 + 页脚操作全量跨缝分栏、地图左筛选右画布；书本形态叠加 `1px` 细金线装饰并支持 `forced-colors: active` 切换为 `CanvasText`。
   - **F19 单屏对话框吸附**：`>= 740px` 时设置、账户、支持、语料状态、iOS 引导等居中弹窗与非停靠来源抽屉全部吸附至右侧单屏（`left = hinge_x + 20px = 495.5px > 488px`），不跨折痕且无横向溢出。
5. **`tabletop-folded`（书案半折 `669×951` / `669×867` / 手动 `382×580`）**：
   - 严格划分上屏展示区（`<= hinge_y - 14px`）、空置 `28px` 横向折痕带（含 `1px` 细金线）与下屏操控台（`>= hinge_y + 14px`）：
     - 侧栏收起态同步按横向折痕拆分为“上导航 / 下历史与工具”，避免历史条目跨缝；
     - 首页上展示下输入、对话上阅读下作曲台、尘世文卷上正文/列表下检索与切换、万象集录上详情下网格（含 `<= 650px` 紧缩可滚动目录修复）、地图上画布下筛选台；
      - **群星图鉴 10 行主网格**：仅在纯布局包装层使用 `display: contents` 将立绘/解读/语音字幕（`.character-voice-subtitle`）升至上屏 Row 2，将头像条、5 分区标签、4 语种配音切换、语音播放控制栏（`.character-voice-deck`）与台词列表置于下屏 Rows 4–10，全标签页零重挂载、原声不中断；
      - F19 弹窗吸附至下屏操控区（`top = hinge_y + 20px`），非停靠来源抽屉吸附至上屏展示区。
6. **四边安全区零双重叠加、虚拟键盘、触控防缩放与原生渐进增强**：
   - 通过 `--duo-inner-top-inset` / `--duo-inner-left-inset` 在 `<= 650px`（由 `.mobile-header` 吸收顶部安全区）与 `>= 651px`（由 `.sidebar` 吸收左侧安全区）间精确分工，杜绝双重叠加；
   - 虚拟键盘采用 `max(env(keyboard-inset-height, 0px), var(--vk-inset, 0px))` 仅作用于底部输入/滚动/弹窗内边距，不缩减 `.app`/`.main` 的 `100dvh`，避免双重扣除；
   - 非桌面形态与 `pointer: coarse / hover: none` 统一施加文本输入框 `font-size: 16px` 防止 iOS 聚焦放大，同时令侧栏历史删除按钮（`opacity: 0.78`）与消息操作栏免悬停可见；
   - 通过 `:root:not([data-duo-source="manual"])` 包装原生 `@media (device-posture: folded) and (horizontal/vertical-viewport-segments: 2)` 与 `env(viewport-segment-* ...)` 规则，既支持未来原生折叠浏览器又完整尊重手动切换；完整覆盖 `prefers-reduced-motion: reduce` 与 `forced-colors: active`。

---

## 4. 关键工程排错记录

1. **Chromium 虚拟键盘环境变量回退行为**：实测发现 Chromium 在 `overlaysContent` 未启用时会将 `env(keyboard-inset-height, var(--vk-inset, 0px))` 直接解析为 `0px` 而非回退至 `var(--vk-inset)`。改用 `max(env(keyboard-inset-height, 0px), var(--vk-inset, 0px))` 后在 `visualViewport` 仿真与原生 VirtualKeyboard API 下均能正确生效且不双重叠加。
2. **CSS Grid `display: contents` 继承命名网格线**：群星图鉴在 `tabletop-folded` 提升 `.character-section-content.attributes` 为 `display: contents` 后，其子项仍继承 `characters.css` 中的 `grid-area: identity / portrait / stats`，导致浏览器在单列主网格前隐式生成两列 `0px` 轨道。为 10 行主网格的全部子项显式声明 `grid-column: 1` 后彻底消除隐式轨道。
3. **书案模式收起侧栏跨缝**：在 `669×951` 与 `669×867` 的 `tabletop-folded` 实测中，收起态侧栏历史记录按钮落入 `[463.5, 487.5]` 横向折痕带。将收起态侧栏改为上导航 / 28px 空缝 / 下历史工具的 6 行网格后实现全屏 0 控件落入折痕。

---

## 5. 验证记录与诚实边界

### 5.1 自动化验证（本地完成）

- **类型检查与单元测试**：`npm run typecheck` 通过；`npm test` 全部 36 个测试文件、**800/800** 项单元测试通过（含 `pwa-foundation.test.ts` 127 项、`device-posture.test.ts` 55 项、`pwa-hooks.test.ts` 26 项、`pwa-continuity.test.ts` 27 项；另有既有 `maps.test.ts` 2 项条件跳过）。
- **生产构建**：`NEXT_TELEMETRY_DISABLED=1 npm run build`（Next.js 16.4.3 Turbopack + Lightning CSS）零告警零错误编译通过，正确生成 `/manifest.webmanifest`、`/offline`、`/apple-icon.png`、`/icon.svg`。
- **新增 PWA + iPhone Duo 独立 E2E 套件（`playwright.pwa-duo.config.ts`）**：覆盖 Tier 1（功能主路径 38 条）、Tier 2（边界与负例 36 条）、Tier 3（跨特性组合 9 条）与 Tier 4（真实端到端旅程 12 条），**95/95 全量通过（0 失败、0 跳过）**。
- **既有全量浏览器 E2E 回归（`playwright.config.ts`）**：14 份既有 Playwright E2E 规范覆盖 `desktop`（`1440×900`）、`mobile`（`iPhone 13 390×664`）、`hosted-desktop`、`hosted-mobile` 全部零回归通过，确认桌面基线（侧栏收起宽 `76px`、群星标题与属性顶对齐差 `< 2px`、正文行宽 `820px`）与传统移动基线（阅读视口占比 `> 0.88`、正文宽 `350px > 342px`、托管点数不足时发送按钮可见）均完全保留。
- **多形态实测几何探针（Headless Chromium）**：在生产构建 `next start` 下，跨 19 个视口/形态矩阵 × 6 个工作区共 258 项自动化几何检查全部通过（`258/258`），涵盖：全视口零横向溢出、首页外屏/分屏/横屏防裁切与页脚零重叠、内屏竖屏群星立绘宽 `553px`、书本 `951×585` / `951×669`（含 `hingeGap = 0px`）与书案 `669×951` / `669×867` / `382×580` 全部工作区及 F19 弹窗折痕零侵入、CDP 四边 `44px` 安全区注入零顶部双重叠加、虚拟键盘 `--vk-inset: 260px` 零双重扣除、触控输入 `16px` 防缩放及历史删除按钮免悬停可见。

### 5.2 验证边界声明

- **本地 Chromium 仿真 vs 真机 iPhone Duo 硬件**：上述所有几何、折痕、CDP 安全区、虚拟键盘、触控指针、Service Worker 与离线验证均在本地 Linux Headless Chromium 仿真环境下完成，**尚未在真机 iPhone Duo 物理硬件或真实 iOS Safari Web Clip 独立窗口中实测**。真机物理折角传感器上报时序、iOS 系统动态工具栏动画、真实软键盘弹起过渡与 Apple Pencil 硬件悬停仍需在获得目标真机后执行实地验收。
