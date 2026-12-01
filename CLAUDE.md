# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Simple Music(包名 simplemusic,作者 yshAM)是一个 Electron 桌面音乐播放器:React 渲染层 + 主进程内嵌 Node HTTP API server，在线音源支持网易云、QQ、Apple Music、酷狗与汽水音乐（酷狗、汽水游客可用、可扫码登录），哔哩哔哩只作跨源兜底，另支持本地文件。UI 与代码注释以中文为主。当前文档从 [docs/README.md](docs/README.md) 进入。

## 常用命令

```bash
npm run dev            # electron-vite 开发模式(渲染层 5173,API server 随主进程启动)
npm run build          # electron-vite 构建到 out/
npm run typecheck      # 两套 tsconfig 全量类型检查(node 侧 + 渲染侧)
npm test               # vitest run(测试与源码同目录,*.test.ts)
npx vitest run src/lib/stack-pool.test.ts   # 跑单个测试文件
npm run server:dev     # 单独跑 API server(tsx server/index.ts,端口 35530)
npm run eval:lyrics    # 歌词匹配真实数据评测(走网络,不属于 npm test;--only 分类/id、--verbose)
npm run build:mac      # 打包 mac(build:win / build:linux 同理)
npm run release:check  # 发版元数据校验;发版用 gh workflow run release.yml(勿手动推 v* tag),见 docs/build-and-release.md「发版速查」
```

无 lint 配置;验证以 `typecheck` + `test` 为准。

## 架构总览

四个顶层模块,两套 tsconfig 隔离:

- **`electron/`** — 主进程(窗口/悬浮窗/热键/登录管理 + IPC + preload)。tsconfig.node.json。
- **`server/`** — 内嵌 HTTP API server(`/api/*`),被主进程 `server-host.ts` 内嵌启动(端口随机,经 preload 参数 `--simplemusic-server-port` 注入渲染层),也可独立运行。Apple Music 另有官网播放会话与独立桥接。tsconfig.node.json。
- **`src/`** — React 渲染层(zustand stores + hooks + lib + components/pages)。tsconfig.json,别名 `@renderer/*`。
- **`overlays/`** — 三个独立悬浮窗渲染入口(桌面歌词、动态壁纸、迷你播放条),复用 `src/` 组件,经 `electron/preload/overlay.ts` 通信。

数据流:渲染层 **不直接**调音乐平台 —— 组件按场景使用 `providerFor(source)` 的能力接口、`ContentHub` 聚合读取或兼容层 `serviceFor(entity.source)` → `src/lib/api.ts`(拼 `http://127.0.0.1:<port>/api/*`)→ `server/routes/*` → `server/lib/*` → 上游平台。平台参与状态以 provider store 的登录、启用和播放可用状态为准；网易、QQ 和本地音频走 `AudioEngine`，Apple Music 在独立 MusicKit 会话中播放，不经 `/api/audio`。

模块细节见 `docs/modules/`:
- [renderer.md](docs/modules/renderer.md) — stores/hooks/lib/组件分区与视觉体系
- [electron-main.md](docs/modules/electron-main.md) — 主进程模块、IPC 通道、preload 桥
- [server.md](docs/modules/server.md) — 路由链、端点清单、上游 client
- [overlays.md](docs/modules/overlays.md) — 桌面歌词/壁纸/迷你播放条悬浮窗

历史设计文档在 `docs/specs/` 与 `docs/superpowers/{specs,plans}/`(按日期命名,是理解各次改版意图的一手资料)。

## 关键约定(易踩坑)

- **`Track.duration` 全项目约定为毫秒**(网易 `dt` 原样、QQ `interval×1000`)。格式化统一用 `src/lib/format-duration.ts`(ms 入参);曾有把 ms 当秒显示的 bug(ca700db)。
- **异步竞态守卫**:切换音源/快速导航时,在途请求要丢弃。ExplorePage 用 `loadSession` 计数 ref 判断响应是否过期;新加异步 setter 沿用该模式。
- **动效统一引用 `src/lib/motion-presets.ts`**(springSnappy/springGentle/tapScale/fadeRise 等)与 `src/styles/tokens.css` 的 `--sm-*`/`--glass-*`/`--ambient-*`/`--glow-*` 变量,不要另写魔法数值。全屏 WebGL 场景同屏只跑一个。
- **页面、文案和控件遵循根目录 `DESIGN.md`**：减少重复说明，明确操作层级，保留风险与不可用原因；颜色、字体与玻璃表面沿用 `tokens.css`，用实际界面截图验收。
- **样式用 CSS Modules**(`*.module.css` 与组件同目录),主题切换靠 `data-theme` 属性 + tokens.css 变量。
- **按钮表面随「界面风格」**(简单/毛玻璃/流体玻璃,根节点 `data-surface-style`):新按钮加全局类 `sm-btn`(模块里 `composes: sm-btn from global`),主按钮加 `data-primary`;组件样式只写尺寸/圆角/文字色,不写 background/border/backdrop-filter/按压缩放。规则在 `src/styles/surface.css`。悬浮窗(overlays)不加载全局样式,里面的按钮不要用 `sm-btn`。
- **设置持久化分层**:通用设置在 `simplemusic-settings`,平台参与/播放顺序在 `simplemusic-provider-settings`,全局内容平台在 `simplemusic-content-provider`,播放队列与断点在 `simplemusic-playback`,动态歌词样式与其参数在 `simplemusic-lyric-styles`,应用背景(流体配色/图片/视频/壁纸/纯色)在 `simplemusic-background`;FxParams 存档格式需与 `public/default-user-fx-archive.json` 保持互通。
- **壁纸背景与视频背景是两条链路**:`kind: 'wallpaper'` 只存 workshop id/标题,文件由 server 直接从 Steam `workshop/content/431960` 读取(不复制);视频型走 `/api/wallpaper-engine/file`,网页型走 `/we-wallpaper/<专用token>/<id>/` iframe(不要把网页壁纸塞进 `<video>`,也不要复用 API token),场景型走 `/we-scene/<专用token>/host` 遥控页:资源仍由 `/we-wallpaper` 提供,页面里用 `webwallgl` 的 UMD 构建渲染并执行壁纸脚本。遥控页在 127.0.0.1 的独立源,主界面只经 postMessage 传暂停/帧率/指针/频谱;画质与脚本开关在挂载 URL 里,改这两项会换 key 重挂,帧率则热调。设置存在 `wallpaperScene`(帧率/画质/脚本/音乐响应/鼠标交互),只作用于场景型;不要把场景引擎直接挂进主渲染层。背景的失焦停帧由 `pauseOnBlur` 统一控制(流体、视频与场景壁纸共用;最小化/隐藏始终停,网页型壁纸自行运行不受控),子组件统一走 `useBackgroundInactive`。详情页封面用 `covered` 盖住背景层(隐藏并停帧但不卸载),只有歌词页 WebGL 的 `hidden` 才真正卸载;视频与壁纸重新挂载会重新解码、重建 WebGL,返回列表时闪白卡顿。应用型是独立 exe,只能显示 `preview`。手动目录存在 userData 的 `wallpaper-engine.json`。
- **`Track`/`Playlist` 的 `id` 类型是 `unknown`**(各来源 id 形态不同,QQ 还有 mid),比较/拼 URL 前先 `String()`。
- **跨音源实体按自身来源取能力**:新代码优先 `providerFor(数据.source)` 的对应 capability,仍走兼容层的调用使用 `serviceFor(数据.source)`;不要从当前内容平台或播放优先级猜来源。导航历史/缓存里的数据可能属于另一音源,错绑会把错误结果写进按 source 分键的缓存。
- 网易私人雷达是固定歌单 id `3136952023` + 登录 cookie(`/api/netease/radar`);每日推荐/雷达为网易专属,`MusicService` 中是可选方法,未实现的音源不渲染对应卡片。
- **已指向本地 API 的 URL 不要再套代理端点**:本地音乐的 `url`/`cover` 是 `http://127.0.0.1:<port>/api/local/*`,长得像 http 上游但其实是我们自己。往 `/api/audio`、`/proxy/cover` 里塞会被 server 的 SSRF 防护(`server/lib/security.ts`)按回环地址 400 掉 —— 本地音乐直接放不出声/没封面。判定用 `isLocalApiUrl()`,取封面统一走 `api.coverImage()`(见 `src/lib/api.ts`)。
- **新增音源分支时别漏 `local`**:`MusicSource` 是七值(`netease`/`qq`/`apple`/`kugou`/`bilibili`/`qishui`/`local`),而 `ProviderId` 不含 `local`；酷狗、汽水是可选登录平台(`isGuestLoginProvider`),会话固定可用,账号是否登录看运行态 `accountLinked`,登出/失效只退回游客。`bilibili` 只作跨源兜底(无账号,`isFallbackOnlyProvider`),列平台的界面用 `CONTENT_PROVIDER_IDS`。按 `track.source`/`track.provider` 分支的地方(歌词管线、音质、红心、预加载)必须显式处理 local；Apple Music 的 DRM 播放也不能落入普通直链兜底。
