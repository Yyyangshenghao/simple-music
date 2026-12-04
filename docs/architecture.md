# 架构总览

> 本文是全项目的顶层设计文档：进程模型、模块划分、数据流、启动时序与贯穿全项目的设计决策。
> 各模块内部细节见 [modules/](modules/) 下的分册；播放系统见 [playback-system.md](playback-system.md)。上游接口逆向笔记见 [netease-music-api.md](netease-music-api.md)、[qq-music-api.md](qq-music-api.md)。
>
> 本文描述当前开发分支的已实现架构；2.0 多平台融合的完整决策、阶段状态与待验收项见 [Simple Music 2.0 多平台融合架构设计](specs/2026-08-12-simple-music-2.0-multi-provider-design.md)。

Simple Music（包名 `simplemusic`）是一个 Electron 桌面音乐播放器：React 渲染层 + 主进程内嵌的 Node HTTP API server，支持网易云音乐、QQ 音乐、Apple Music 与本地文件。项目起点是对 [Mineradio](https://github.com/XxHuberrr/Mineradio)（GPL-3.0）的移植式重写——整体架构已完全重写为 electron-vite + TypeScript，但部分算法/上游接口逻辑（dj-analyzer、win32 桌面注入、部分 server 路由）是"忠实移植"，行为对齐优先于重构（源码中标注了"移植自参考项目"的位置改动前需先确认上游语义）。

## 1. 进程模型

```
┌────────────────────────── Electron 主进程 ──────────────────────────┐
│  electron/main.ts                                                   │
│  ├─ server-host.ts ──► 内嵌 HTTP API server（server/，127.0.0.1 随机端口）│
│  │                    Apple Music 官网会话（授权、曲库、受保护播放）       │
│  ├─ modules/playback-host.ts ──► 独立隐藏播放渲染进程                 │
│  ├─ modules/window-manager.ts ──► 主窗口（无边框，16:9）               │
│  ├─ modules/overlay-manager.ts ──► 桌面歌词/壁纸/迷你播放条窗（三个独立渲染进程）│
│  ├─ modules/hotkey-manager.ts（globalShortcut）                       │
│  ├─ modules/login-manager.ts（独立登录窗口，session 分区抓 cookie）      │
│  ├─ modules/update-installer.ts（NSIS 静默安装 / mac 暂存核对后原地替换）│
│  ├─ modules/tray-manager.ts（系统托盘与主窗口恢复）                       │
│  └─ ipc/*（contextBridge 通道，类型契约在 src/types/ipc.ts）            │
└──────────────────────────────────────────────────────────────────────┘
        │ IPC（控制类）                    │ HTTP /api/*（数据类）
        ▼                                 ▼
┌─ 主窗口渲染进程 ─────────────┐   ┌─ API server（跑在主进程内）────────┐
│ src/（React 18 + zustand）   │   │ server/routes/* → server/lib/*     │
│ preload: window.desktop      │   │ ├─ netease（NeteaseCloudMusicApi）  │
└──────────────────────────────┘   │ ├─ qq-music（Web 接口逆向封装）      │
                                   │ ├─ apple-music（官网会话桥接）       │
┌─ 桌面歌词渲染进程 ───────────┐   │ ├─ podcast / beatmap（DJ 锁拍）      │
│ overlays/desktop-lyrics      │   │ ├─ weather（Open-Meteo 天气电台）    │
│ preload: window.desktopOverlay│  │ ├─ update（GitHub Release + 镜像）   │
└──────────────────────────────┘   │ └─ audio/cover 代理 + 音频磁盘缓存   │
┌─ 壁纸渲染进程 ───────────────┐   └────────────────────────────────────┘
│ overlays/wallpaper           │
└──────────────────────────────┘
┌─ 迷你播放条渲染进程 ──────────┐
│ overlays/mini-player         │
└──────────────────────────────┘
```

关键决策：

- **为什么内嵌 HTTP server 而不是全走 IPC**：音源请求逻辑（cookie 管理、上游封装、字段映射、音频流代理）是纯 Node 逻辑，做成独立 server 后可以 `npm run server:dev` 脱离 Electron 单独跑、单独测（vitest 直接 import route/lib），渲染层在浏览器里也能调试（`api.ts` 无端口时回退同源）。IPC 用于窗口/系统类操作，以及主界面与独立播放宿主之间的命令、回执和状态快照。
- **端口随机 + 参数注入**：server 监听 `127.0.0.1:0`（随机端口），端口与持久化在 `userData/api-token` 的访问 token 经 `BrowserWindow webPreferences.additionalArguments` 注入 preload，分别挂到 `window.desktop.serverPort` / `serverToken`。同一处理函数另监听两个随机端口（`--simplemusic-server-ports=` 注入 `serverPorts`），`api.ts` 按请求路径与参数的哈希把地址固定分到各端口：Chromium 对同一主机端口最多 6 个并发连接且主窗口与播放宿主共用，单端口时慢的上游请求会让本地查询排队数百毫秒。服务端生成的本地地址（本地音乐、封面）仍用主端口，判断本地地址统一用 `isLocalApiUrl()`。避免固定端口被占用，并阻止本机其它网页只靠扫描端口访问 API；server 仍只监听 loopback，不暴露到局域网。
- **两套 tsconfig 隔离**：`tsconfig.node.json`（electron/ + server/，Node 环境）与 `tsconfig.json`（src/ + overlays/，DOM 环境），`npm run typecheck` 两套全跑。`src/types/ipc.ts` 统一两侧的 IPC 类型契约；主进程还运行时复用 `src/lib/shortcuts.ts`、`desktop-lyrics-layout.ts` 与 `mini-player-state.ts` 等无 DOM 的纯逻辑模块，共享模块不能依赖浏览器或渲染层 store。

## 2. 四个顶层模块

| 模块 | 环境 | 职责 | 分册 |
|---|---|---|---|
| `electron/` | 主进程 | 窗口/悬浮窗/热键/登录/更新安装 + IPC + preload 桥 | [modules/electron-main.md](modules/electron-main.md) |
| `server/` | 主进程内嵌（可独立） | `/api/*` 全部数据端点、上游音源封装、音频代理与缓存、更新检查/下载、DJ 锁拍、天气电台 | [modules/server.md](modules/server.md) |
| `src/` | UI 与独立播放渲染进程 | React 界面投影 + 后台核心/队列/运行时；通过命令与快照连接 | [modules/renderer.md](modules/renderer.md) |
| `overlays/` | 三个独立渲染进程 | 桌面歌词、动态壁纸、迷你播放条入口（复用 `src/` 组件与 store） | [modules/overlays.md](modules/overlays.md) |

## 3. 启动时序

1. `electron/main.ts` 顶层：追加 Chromium 开关——`autoplay-policy=no-user-gesture-required`、GPU 光栅化/zero-copy、50MB Chromium 磁盘缓存，ANGLE 后端按平台选 `d3d11`（win32）/`metal`（darwin）。不再全局关闭后台节流；只在播放宿主与长期被遮挡的壁纸窗口设置 `backgroundThrottling: false`。
2. `requestSingleInstanceLock()`：拿不到锁直接退出；`second-instance` 事件聚焦已有窗口。
3. `app.whenReady`：先收紧默认 session 权限，只放行 fullscreen、净化后的剪贴板写入及播放宿主对 Apple 后台音频的定向捕获；随后 `boot()` 执行 `registerIpc()` → `bootServer()`（注入 `userDataDir` 与 API token，创建 Apple Music 会话，返回端口/token）→ `createPlaybackHost(port, token)` → `createMainWindow(port, token)` → `createTray()`。
4. 主窗口 `ready-to-show` 后显示；`screen` 的显示器变更事件驱动悬浮窗重定位与窗口状态推送。
5. 独立播放入口先完成存档迁移确认，再装配唯一运行时，负责核心、队列、历史、刷歌、下载、歌词、桌面控制、账号核实与听歌补报。主界面 `main.tsx` 先订阅再连接后台，水合活快照后挂载 `App.tsx`；界面重建不重启核心或覆盖队列。
6. `before-quit`：注销热键、关闭悬浮窗、销毁托盘，请求播放宿主保存断点并补报有效收听，最多等待 1.8 秒；随后释放后台并关闭 server，沿用整体 8 秒退出兜底。

**后台降耗约定**：隐藏/最小化主窗口时卸载可视层并接受 Chromium 后台节流；游戏模式在播放宿主就绪后销毁 UI 窗口及其进程，保留独立音频宿主。没有可见 UI 时停止向它传输快照和频谱；游戏纯播放暂停歌词请求/时钟、封面取色与壁纸，用户保留的桌面歌词继续按降耗规则运行。壁纸窗口单独禁用后台节流。详见 [独立播放宿主](playback-host.md)。

## 4. 数据流

### 4.1 内容数据（搜索/歌单/推荐…）

```
组件/页面
  → providerFor(source).<capability>      // 新功能按能力接口取平台实现
    或 ContentHub                         // 全源搜索等聚合场景隔离参与平台
    或 serviceFor(数据.source)             // 旧页面兼容层按实体来源取 service
  → providers/* / *-music-service.ts
  → src/lib/api.ts                       // 拼 http://127.0.0.1:<port>/api/*
  → server/routes/*                      // 路由链
  → server/lib/* / Apple 官网会话         // 上游封装与授权状态
  → 上游平台（网易云 / QQ / Apple Music）
  → 按来源映射为 src/types/domain.ts 的领域类型
```

规则（易踩坑，违反过会产生真实 bug）：

- **渲染层绝不直接调音乐平台**，一律经本地 server。
- **不存在全局互斥音源**：平台是否参与由 provider store 的登录、启用及播放可用状态决定；聚合读取由 `ContentHub` 隔离各平台失败，实体读取与写操作按实体的 `source` 选 provider 能力或兼容层 service，不得从 UI 当前筛选状态猜平台。Apple Music 需要有效订阅。
- **`Track.duration` 全项目约定毫秒**（网易 `dt` 原样、QQ `interval×1000`）。
- **`Track`/`Playlist` 的 `id` 是 `unknown`**（各来源 ID 形态不同），比较/拼 URL 前必须 `String()`。`ProviderId` 为 `netease` / `qq` / `apple`，`MusicSource` 另含 `local`。

### 4.2 音频播放链

```
player.loadTrack(网易云或 QQ 曲目)
  → PlaybackResolver：手动软优先 → 原源优先 → playbackOrder（仅网易云/QQ）
  → 跨源时 track-match 保守评分；同平台按音质与地址生成有限候选
  → AudioEngine.load(upstreamUrl, startAt, cacheKey)
  → canplay 提交实际来源；媒体 error 回到解析器继续同源/跨源降级
  → <audio src="http://127.0.0.1:<port>/api/audio?url=<上游CDN链>&cacheKey=source:id:quality">
  → server 代理：磁盘缓存命中直接本地文件服务（含 Range），未命中透传上游并把"从 0 起的整流"落盘
  → HTMLAudioElement → WebAudio 图：MediaElementSource → AnalyserNode → GainNode → destination
```

- Analyser 暴露频谱给全部可视化（能量辉光、粒子云、频谱环）；Gain 挂在 Analyser **之后**做 0.25s 淡入淡出包络，不污染频谱读数。
- 音频代理为什么存在：上游 CDN 有 Referer/UA 校验且跨域，`<audio>` 直连拿不到；代理统一补 header、加 CORS、顺带做磁盘缓存（2GB LRU）。
- 详见 [playback-system.md](playback-system.md)。

本地曲目按索引 ID 读取本地 API，不进入跨源匹配。Apple Music 的 `apple-music:` 候选由 `AppleMusicPlayback` 控制后台 MusicKit 会话，播放进度回写同一个 player store；音频不经 `/api/audio`，也不写入离线缓存。播放宿主在可见 UI 按需订阅时尝试捕获该窗口的只读音轨供频谱使用，捕获失败不影响播放。原生歌词不可用时，可从已启用的网易云或 QQ 音乐匹配同曲歌词。开发态使用系统 Chrome 承载受保护播放；正式包使用 EVS 签名的应用内窗口。详见 [Apple Music 接入记录](specs/2026-09-17-apple-music-integration.md)。

### 4.3 控制类通信（IPC）

窗口控制、桌面歌词/壁纸开关与状态推送、登录窗口、热键、文件对话框、更新安装走 IPC；payload 类型统一定义在 `src/types/ipc.ts`，渲染层只经 preload 桥（`window.desktop` / `window.desktopOverlay`）调用，从不裸用 `ipcRenderer`。通道全表见 [modules/electron-main.md](modules/electron-main.md)。

## 5. 渲染层状态架构

- **zustand 单文件单 store**，无全局 Provider；store 之间用 `getState()` 直接互调，环形依赖用注册回调解耦（player 播完 → playlist 走序，经 `registerTrackEndedHandler` 注入，避免 player→playlist 反向 import 成环）。
- **provider store 是平台参与状态的唯一事实来源**：`byId` 保存启用、登录与资料，`contentSource` 保存探索与我的库共用的全局浏览来源，`playbackOrder` 保存播放优先级；内容平台不会关闭其他平台，也不会改变播放顺序。
- **导航是自研的**（`stores/navigation.ts`）：`AppView` 联合类型 + history/future 双栈（上限 50 防内嵌全量 tracks 的 playlist 视图涨内存），没有引 react-router——视图形态少、需要携带对象参数（playlist 详情带已拉取的 tracks 避免重复请求）、转场方向（push/pop）要喂给 motion。
- **持久化分层**：通用设置走 `simplemusic-settings`；平台偏好走带 schema 的 `simplemusic-provider-settings`；播放态走带 schema 的 `simplemusic-playback`（节流落盘，恢复为暂停态断点续播）；未完成下载走 `simplemusic-download-queue`，保留曲目与各自目录，重启后等待手动继续。首次迁移会把 1.x 设置原文保存到 `simplemusic-settings-v1-backup`，新运行时代码不再读写旧二选一字段。
- **异步竞态守卫是全项目模式**：任何"响应回来时上下文可能已变"的异步加载，都用会话计数 ref（`loadSession`/`sessionRef`/`searchSeq`）判断响应是否过期后丢弃。player.loadTrack、ExplorePage、useLazyPlaylist、RoamPage 搜索、封面取色均如此；新加异步 setter 沿用该模式。

## 6. 视觉体系速览

- 设计方向见根目录 `DESIGN.md`（Spotify 深色内容优先体系）；token 全部在 `src/styles/tokens.css`（`--sm-*` 基础 / `--glass-*` 玻璃层级 / `--ambient-*` 封面取色氛围 / `--audio-energy` 音频能量）。氛围色与音频能量变量经 `@property` 注册，其余变量沿用普通 CSS 自定义属性。
- 动效统一引用 `src/lib/motion-presets.ts`（springSnappy/springGentle/tapScale/fadeRise/iconSwap），禁止散落魔法数值。
- 样式用 CSS Modules（`*.module.css` 与组件同目录）；主题切换靠 `<html data-theme>` + tokens 变量，`auto` 模式移除属性交给 `prefers-color-scheme`。
- 页面宽度统一使用 `--sm-content-max-width`、`--sm-reading-max-width` 与 `--sm-page-gutter`；网格/列表按内容宽度展开，阅读型内容居中限宽，设置页在宽屏双列、窄屏单列。
- **全屏 WebGL 同屏只跑一个**（单个窗口内）：氛围背景 LiquidEther 与歌词页 3D 场景互斥；`App` 在 3D 歌词或详情封面遮挡时传入 `AmbientBackground hidden`，卸载流体并释放场景资源。两种 WebGL 场景均按需加载。
- 深入解析（流体模拟管线、GLSL、性能档位）见 `docs/superpowers/specs/` 下各期设计文档。

## 7. 验证方式

无 lint 配置；验证以两条命令为准：

```bash
npm run typecheck   # tsconfig.node.json + tsconfig.json 两套全量
npm test            # vitest run（测试与源码同目录，*.test.ts）
```

测试与源码同目录，覆盖 server 路由/lib、Provider 契约、播放与推荐纯逻辑、stores、主进程模块和各 overlay 的可测试逻辑。具体清单以 `rg --files -g '*.test.ts' -g '*.test.tsx'` 为准；涉及播放、窗口或视觉行为的改动仍需 `npm run dev` 实测。
