# API Server(`server/`)

原生 `node:http` 实现的本地 API server,监听 `127.0.0.1` 随机端口(独立运行时默认 35530)。正常由主进程 `electron/server-host.ts` 内嵌启动并注入 `userDataDir`(cookie 等持久化位置);也可 `npm run server:dev` 独立跑,配合渲染层非 Electron 回退调试。

## 路由机制

`server/index.ts` 维护 `RouteHandler` 链(签名见 `server/types.ts`):handler 返回 `true` 表示已处理,`false` 继续匹配;`static.ts` 兜底放最后,只伺服 `userDataDir/public`(主窗口生产环境直接加载 `out/renderer` 的 file URL)。新增端点:在对应 `routes/*.ts` 加分支,或新建 route 文件后加入 `chain`。Apple 官网播放页与 `/apple-music-bridge/*` 在通用 API token 检查前单独分发，使用独立会话凭据与同源/Host 校验，不向播放页暴露桌面 API token。

## 安全边界(`lib/security.ts`)

只监听 `127.0.0.1` **不等于**只有本应用能访问 —— 用户浏览器里的任意网页也在本机,端口随机但从 JS 扫一遍临时端口段是秒级的事。三道防护都在这里,新增端点/代理时别绕过:

- **`isAllowedOrigin`(入口统一拦截)**:响应带 `Access-Control-Allow-Origin: *`,若不校验来源,恶意网页可 fetch `/api/local/scan` 扫全盘、经 `/api/local/tracks` 拿到音乐文件绝对路径再从 `/api/local/audio` 流走。现按 `Origin` 头拒绝非渲染层来源(放行:无 Origin、`null`(prod file://)、localhost/127.0.0.1(dev vite)),预检一并挡掉。打包应用不再放行 `http://localhost:*`(本机其他网页/其 XSS 曾可读本地路径),dev 仍放行。
- **`isAllowedToken`**:Origin 校验挡不住"无 Origin"的跨应用调用,真正收口靠高熵访问 token。主进程首次运行用 `randomBytes(32)` 生成并持久化到 `userData/api-token`,之后复用,避免本地曲目持久化封面 URL 在重启后失效；token 经 argv `--simplemusic-server-token=` 注入渲染层,`api.ts` 统一带进 query,server 也接受 `x-simplemusic-token` header。校验覆盖普通 API 与 `<audio src>`/`<img src>` 直连地址；Apple 播放页及 `/apple-music-bridge/*` 使用独立的 Host/Origin 和会话凭据校验；缺省(独立 server / dev / 测试未注入)时普通 API 放行,打包应用强制校验。
- **`isSafeUpstreamUrl`(所有对外代理必须调用)**:代理端点若原样 fetch 调用方给的 url 就是一个开放代理,可被用来读内网/回环服务(SSRF)。`/api/audio`、`/api/cover`、`/proxy/cover`、`/api/podcast/dj-beatmap` 均已限定 http(s) 且非本机/内网网段。
- 已知残留:主机名黑名单挡不住 DNS rebinding。彻底修需在连接建立后校验对端 IP,代价远高于收益(上游只会是音乐平台 CDN)。

## 路由与端点

- **`routes/apple-music.ts`** + `lib/apple-music.ts`：`/api/apple-music/{status,config,catalog,logout,lyrics}`，负责账号状态、受限目录路径、歌词与配置；`routes/apple-music-bridge.ts` 管理官网播放器页面、会话状态和播放命令。发布版使用主进程官网会话，开发版受保护播放使用系统 Chrome。`/apple-music-bridge/*` 只接受独立播放器会话凭据，不应改为复用桌面 API token。
- **`routes/audio-cache.ts`** + `lib/audio-cache.ts`：`/api/audio-cache/*` 的播放缓存：批量状态、保存、固定、文件读取、统计、清理与目录配置；仅用于经音频代理解析的在线直链，不缓存 Apple Music 受保护音频。状态对外只有 `missing`/`cached`/`downloaded`（合并下载记录，已下载优先）；固定保留（pinned）只是下载导出前防止被缓存上限清掉的内部状态，对外算 `cached`。`POST /api/audio-cache/clear` 的 `scope: 'cache'` 清自动缓存与未识别旧文件，不动下载中的固定条目；改缓存目录先等下载迁移完成，仍有固定条目时返回 409。
- **`routes/karaoke.ts`** + `lib/karaoke-store.ts`：AI K 歌。`KARAOKE_MODELS` 目录表列出可选的 UVR MDX-Net 模型（地址、sha256、前后处理参数，参数按 UVR model_data 表核对）；`GET /api/karaoke/models` 返回目录与安装状态、各模型伴奏占用；`GET/POST /api/karaoke/model?model=<id>` 查询或触发下载（经 `fetchSafeUpstream`，校验 sha256，存 `userData/karaoke/models/`），`POST /api/karaoke/model/uninstall` 中止下载并删除模型及其内部暂存伴奏（用户已保存的伴奏保留），`GET /api/karaoke/model/file` 供分离页读取；`GET/HEAD/POST /api/karaoke/stem?model=<id>&key=<source:id>` 读写伴奏 WAV（按模型分目录，文件名取 key 摘要，校验 RIFF/WAVE 头，单个上限 320MB，所有模型合计按最久未用淘汰到 2GB），`POST /api/karaoke/stems/clear` 清理伴奏。旧版根目录的 HQ3 模型与平铺伴奏首次访问时迁移。推理在 K 歌分离进程的页面里用 WebGPU 完成（`src/lib/karaoke/`）。
- **`lib/karaoke-library.ts`**：用户伴奏文件库。`GET /api/karaoke/library` 读目录和各模型版本，`POST /api/karaoke/library/directory` 设置之后入队任务的保存位置，`POST /api/karaoke/library/save` 将中间 WAV 原子发布到所选目录并记录原曲身份，`POST /api/karaoke/library/delete` 按索引删除指定版本。每个目录的 `.simplemusic-accompaniments.json` 仅保存相对文件名，配置记录历史目录；伴奏长期保留，不参与缓存淘汰，卸载模型不删除成品。`/api/local/audio?id=karaoke:<索引ID>` 按索引读取，歌词沿用原曲；不接受任意文件路径。`GET /api/karaoke/resources` 给出系统内存余量与启动预算。
- **`routes/song-downloads.ts`** + `lib/song-downloads.ts`：`/api/downloads/{config,export,library,file,delete}`，下载目录独立保存在 `song-downloads.json`，桌面应用首次配置默认使用系统音乐目录下的 `Simple Music` 文件夹，系统目录不可用或不可写时沿用缓存位置；已有下载配置（包括与缓存同目录的配置）保留，损坏或不可读的配置不自动改写；按索引校验歌曲归属后导出真实扩展名文件，同名不覆盖。导出不改缓存配置，播放器缓存清理不处理这些歌曲文件；`GET /api/audio-cache/progress` 提供保存中的字节进度，任务结束后移除记录。
  - 「已下载」= 下载目录里的歌曲文件 + `userData/song-downloads-index.json` 的记录（`lib/download-library.ts`），与播放缓存互不依赖：导出成功后登记并解除缓存固定，同一首已下载且文件仍在时复用原文件；`file` 只放行记录里登记的路径；文件被用户在系统中删掉的记录自动剔除；`delete` 经宿主注入的 `trashItem` 移到废纸篓（独立 server 无此能力返回 501）。
  - 旧版「离线音乐」（缓存目录里 pinned 的条目）由主进程启动时 `reconcileDownloads` 迁移：下载目录已有同名同大小文件直接认领，否则导出；登记后解除固定。单首失败保持固定、下次启动重试；没有下载记录的固定条目每次都按待迁移处理（中断的下载也在其中）。下载记录损坏时不覆盖、不迁移。
- **`routes/catalog-search.ts`**：网易云 `/api/search/{albums,playlists}` 和 QQ `/api/qq/search/{albums,playlists}`，仅映射各自上游目录结果；网易云搜索类型为 10/1000，QQ SearchCgiService 类型为 2/3。沿用公共 API 的 Origin/token 边界，失败不混入另一平台结果。
- **`routes/netease.ts`**(网易云,依赖 `NeteaseCloudMusicApi` 包,`lib/netease-client.ts` 封装 + cookie 管理):
  - 登录:`/api/login/qr/{key,create,check}`、`/api/login/cookie`、`/api/login/status`、`/api/logout`
  - 内容:`/api/discover/home`、`/api/netease/recommend/{playlists,songs}`、`/api/netease/radar`、`/api/netease/{banner,toplist,toplist/preview,record,recent/playlists,scrobble}`、`/api/netease/artist/{detail,songs,albums,similar}`、`/api/netease/album/songs`
  - `/api/search` 与 `/api/lyric` 支持 `guest=1`：独立歌词来源的游客查询，服务端显式不附带账号 Cookie（网易 SDK 的匿名 token 文件应用不生成，保持为空）。
  - 通用网易端点:`/api/search`、`/api/search/artists`、`/api/song/{url,qualities,detail,like,like/check,comments}`、`/api/lyric`、`/api/playlist/{tracks,create,add-song,remove-songs,order/update,desc/update}`、`/api/user/playlists`、`/api/artist/detail`
  - 代理:`/api/audio`(音频流代理,渲染层 AudioEngine 播放入口;可选 `cacheKey=source:id:quality` 参数触发磁盘缓存,见 `lib/audio-cache.ts`)、`/api/cover`(封面图代理)
  - 音频缓存由独立的 `routes/audio-cache.ts` 管理；`/api/audio` 仍负责完整音频经过时的自动落盘，拖进度条的中段 Range 只透传。
  - `/api/user/playlists` 只提供歌单列表，不提供批量写入目标标识。保留的兼容端点 `/api/playlist/add-song` 写前核对所有者与 Cookie 会话，只追加曲目；2.3.1 的批量操作不调用该接口，新的漫游生成也不自动写入。
  - 兼容的 `POST /api/playlist/order/update` 写前验证本人普通歌单、完整 ID 集合及 Cookie 会话，歌单被外部修改时拒绝旧顺序，排序失败不会报告保存成功。
- **`routes/netease-playlist-management.ts`** 与 **`routes/qq-playlist-management.ts`**：`/api/{netease|qq}/playlist-management/session` 获取当前账号会话，`POST .../inspect` 只读核实本人普通歌单，`POST .../manage` 直接创建私密歌单、改名或对明确选中曲目做增量加入/移除。取消应用歌单双向同步接口，不接收全量替换或推送排序。每次检查真实归属、Cookie/token 与取消状态；QQ 仅当前账号普通歌单（私密歌单 creator 可隐为 0，公开歌单 creator 必须等于当前账号；新建仍只建私密），并核实 MID/数字 ID/类型，改名保留原元数据。结果按回读返回 `complete`/`partial`/`unknown`，未知数量为 null。最多 32 个在途锁与 64 条创建检查点，未知创建不自动重放；统一 Origin/token 边界不变。当前范围见 [歌单职责收敛](../specs/2026-10-18-playlist-boundaries.md)。
- **`routes/qq-music.ts`**(`lib/qq-client.ts`,QQ Web 接口封装):`/api/qq/{search,search/artists,search/hotkeys,recommend/playlists,recommend/songs,radar,toplist,toplist/preview,song/url,song/qualities,song/comments,song/similar,song/related-playlists,lyric,playlist/tracks,playlist/page,user/playlists,liked/playlist,artist/detail,artist/similar,artist/songs,artist/albums,album/detail,album/songs,login/*,logout}`。应用内扫码 `POST /api/qq/login/qr[?type=wx]` + `GET /api/qq/login/qr/check?key&type&last`（`lib/qq-qr-login.ts`）：QQ 走 ptlogin2 → graph.qq.com 授权 → `QQConnectLogin.LoginServer`，微信走 open.weixin 长轮询 → `music.login.LoginServer`；成功只把网页同格式 Cookie 交回渲染层，由宿主再走 `/api/qq/login/cookie`，server 不在 check 时落盘。微信 musicid 超过 2^53，必须用 `str_musicid`
  - `search` 与 `lyric` 支持 `guest=1`，此时不附带账号 Cookie；游客的普通接口不返回翻译/音译，渲染层游客查询直接用 `words=1`。
  - `lyric` 默认只取普通歌词；后台升级使用 `words=1` 请求手机接口的加密 QRC，由固定版本 `qrc-decoder` 解码正文、翻译与音译。缺数字 ID 时按 MID 补详情；手机接口不携带用户 Cookie，失败仍返回普通歌词，不阻塞首次显示。
  - 歌单浏览按原始返回位置翻页，有 MID 但缺名称的歌曲以身份占位标题保留，版权/会员字段和合法重复位置不作过滤。摘要偏大时允许明确终页及无标记空终页展示实际可读列表；空页仍显式声明有下一页、分页间总数变化或达到上限仍有更多时报告错误。缺 MID 的隐藏条目无法还原；该浏览规则与同步写入前的严格快照校验独立。
- **`routes/kugou-lyrics.ts`**(`lib/kugou-lyrics.ts`):`GET /api/kugou/lyric?title&artist&duration` 在酷狗歌词库按“歌手 - 歌名 + 时长”搜索，时长 ±3 秒粗筛后最多下载 2 个候选并解密 KRC，返回 `{ candidates: [{ title, artist, duration, text }] }`；歌名取 KRC `[ti:]` 以保留版本标记。不需要登录或设备注册，签名与解密参考 LDDC。固定上游域名，2.5 秒超时，失败熔断 10 分钟；结果缓存在 userDataDir/kugou-lyrics（命中 7 天、未收录 6 小时），上游失败不写缓存。
- **`routes/chorus.ts`**（`lib/chorus.ts`）：歌曲高潮区间，供刷歌选段。`GET /api/chorus?source&id` 返回 `{ chorus: { start, end, via } | null }`（毫秒）：网易取 `song_chorus`，QQ 取单曲详情的试听区间 `try_begin/try_end`（从头开始的不采用），酷狗取 `audio_climax`，均不带账号；其他来源只读已存结果。`POST /api/chorus` 保存渲染层跨平台匹配（`match`）或音频分析（`audio`）的结果，不覆盖平台标注。缓存在 userDataDir/chorus-cache.json，最多 5000 首；没有标注记一周，上游失败返回 502 且不记录。
- **`routes/kugou-music.ts`**(`lib/kugou-client.ts` 游客接口 + `lib/kugou-account.ts` 账号接口):账号端点 `POST /api/kugou/login/qr`、`GET /api/kugou/login/qr/check?key`（酷狗 App 扫码，确认后会话写 userData 的 `kugou-account.json`，含 token/userid/设备 MID）、`GET /api/kugou/login/status`、`POST /api/kugou/logout`、`GET /api/kugou/user/playlists`；`playlist/tracks` 遇 `collection_*` id 走账号歌单。已登录时 `song/url`/`song/qualities` 先走 gateway `v5/url`（安卓签名，协议参考 MIT 的 KuGouMusicApi），无权益或失败回落游客链路；账号端点鉴权失败回 401。游客端点:`/api/kugou/{search,search/artists,search/albums,search/playlists,search/hotkeys,song/detail,song/url,song/qualities,album/detail,album/songs,artist/detail,artist/songs,artist/albums,playlist/tracks,recommend/playlists,toplist,toplist/preview}`。
  - 只请求固定域名（mobilecdn/songsearch/m/trackercdn.kugou.com）且过 `isSafeUpstreamUrl`；Track.id 为小写 128 档 hash，duration 毫秒；缺歌手 ID 的列表歌曲 `artists[].id` 为 null。
  - `song/url` 先查单曲详情取各档 hash，从请求档向下经 trackercdn 取完整文件；全都取不到（付费/会员曲）时取 `clip_hash` 的 60 秒试听并标 `trial`。`song/qualities` 并发探测，只列游客能取到完整文件的档。榜单 id 以 `rank:` 前缀并入 `playlist/tracks`。
  - 歌词沿用 `/api/kugou/lyric`，酷狗自己的歌带 `hash` 精确查找。token 续期（login_by_token）暂未接入，失效后需重新扫码。
- **`routes/bilibili.ts`**(`lib/bilibili-client.ts`)：哔哩哔哩游客接口。`GET /api/bilibili/song/detail?bvid` 经固定视频详情上游返回原题、UP 主、首 P 时长与分 P 数；复用游客风控与 CID 缓存（最多 200 条、10 分钟），不抓取用户输入的 URL。主动搜索使用 `mode=browse`，按 BV 号去重，保留视频原题和 UP 主。默认搜索模式用于跨源兜底。`GET /api/bilibili/search?keywords` 在音乐区（`tids=3`）搜视频，把标题拆成若干「歌名/歌手」读法供渲染层同曲评分，排除翻唱/演奏/现场分区与标题里的翻唱、伴奏、现场、改编、变速、AI 合成翻唱等标记；`GET /api/bilibili/song/{url,qualities}?bvid` 经 `x/web-interface/view` 取 cid，再用旧版 `x/player/playurl`（`fnval=16`，不签名）取 DASH 音频，游客只有 192K/132K/64K AAC，不请求 Hi-Res/杜比；主站 upos 节点排前，地址按 `deadline` 提前 10 分钟失效。请求带 `finger/spi` 取得的游客 `buvid3`，固定上游 `api.bilibili.com`；-412/-352 或只回 `v_voucher` 视为风控，熔断 10 分钟并返回 503。曲目带投稿标签 `bilibiliTags`（搜索结果自带，详情与合集另查 `x/tag/archive/tags`），供渲染层核对歌手。`GET /api/bilibili/lyric-clues?bvid` 返回标题引号摘句、简介与评论（置顶优先、按点赞）里像歌词的句子，渲染层识别失败时按歌词到网易云搜歌名；评论请求被风控只报错、不熔断。音频走 `/api/audio`，`audioProxyHeadersFor` 对 `bilivideo`/PCDN 主机补 B 站 Referer（不带会 403），`.m4s` 按 `audio/mp4` 返回。
- **`routes/qishui-music.ts`**(`lib/qishui-client.ts`,汽水音乐内容接口):`GET /api/qishui/{listening-modes,listening-modes/tracks,search,search/artists,search/albums,search/playlists,song/url,song/qualities,song/detail,lyric,playlist/tracks,album/detail,album/songs,artist/detail,artist/songs,artist/albums}`。只用网页端公开接口(单曲搜索先走 `qishui-music-api` 的游客客户端令牌——网页单曲搜索对游客回空响应体——失败或无结果才退回网页搜索；歌单/歌手/专辑搜索与歌单走 `api.qishui.com/luna` 的 web 参数,单曲详情/明文逐字 KRC/播放信息走 `beta-luna.douyin.com` 的 seo_track,专辑与歌手解析 `www.qishui.com/share` 页的 `_ROUTER_DATA`),内容请求走游客会话;上游域名固定白名单,上游返回的播放信息地址也须落在 `vod-luna.douyin.com`。档位 64k/128k/256k AAC 映射为 standard/higher/exhigh;会员曲网页只给 60 秒试听,`trial: true`;带 PlayAuth 的加密流直接丢弃,不解密。单曲详情与分享页进程内缓存 10 分钟。点播 CDN 拒绝外站 Referer,`audioProxyHeadersFor` 对 `*.douyinvod.com` 改用汽水 Referer。播放缓存与下载未接入。账号由 `lib/qishui-account.ts` 处理：扫码是抖音开放平台 OAuth（只能用抖音 App 扫），协议交给 `qishui-music-api`（MIT），设备 ID 由设备标识派生，本地 API 只返回二维码、票据和账号资料，登录凭据保存在主进程数据目录。听歌模式的 `listening-modes/tracks` 走同一依赖包的推荐流（`first=1` 从头开始，优先用 `listening-modes/prepare` 备好的批次，5 分钟内有效）；播放地址按曲目缓存 10 分钟。`GET /api/qishui/user/playlists` 读取我的歌单（含收藏），未登录或失效回 401；`playlist/tracks` 游客读取失败时用账号会话回退读取私有歌单。
- **`routes/podcast.ts`**:`/api/podcast/{hot,search,detail,programs,my,my/items,dj-beatmap}`;DJ 节目锁拍分析在 `lib/dj-analyzer.ts`(离线分析,自参考项目移植)
- **`routes/local-music.ts`** + `lib/local-library.ts`:`/api/local/{tracks,availability,scan,remove-folder,audio,cover,lyric}`;扫描用户选定文件夹、`music-metadata` 解析内嵌标签与封面,索引持久化在 userDataDir/local-library.json。`GET lyric` 返回 `{ lyric, lyricOrigin, metadata }`：优先同名 .lrc，其次毫秒同步的内嵌歌词（SYLT 等）或自带 LRC 时间标记的内嵌文本；`metadata` 只在标题、艺人与时长都来自文件标签时给出（含合法 ISRC），供在线匹配，不回传路径。`POST availability` 每批最多接收 100 个索引 ID，核实音频文件仍存在，只返回可用 ID，不修改索引或接受客户端文件路径。
- **`routes/custom-background.ts`** + `lib/custom-background.ts`:`/api/background/file?id=` 只按随机 id 读取主进程复制进 userDataDir/backgrounds 的自定义背景图片/视频(视频支持 Range);导入与删除只走主进程 IPC,不接受客户端文件路径。Wallpaper Engine 壁纸不走这里。
- **`routes/wallpaper-engine.ts`** + `lib/wallpaper-engine.ts`:读取 Steam 订阅的 Wallpaper Engine 壁纸。`GET /api/wallpaper-engine/library[?refresh=1]` 返回 `{ roots, customRoot, wallpapers }`;`POST /api/wallpaper-engine/config { path }` 保存手动目录(`null` 恢复自动检测,配置存 userDataDir/wallpaper-engine.json);`GET .../preview?id=` 与 `.../file?id=` 按数字 workshop id 提供预览图与视频入口。自动检测在 Windows 读注册表 SteamPath/InstallPath 与 `libraryfolders.vdf`。壁纸文件留在原目录不复制,入口按 `project.json` 的 `file`/`preview` 解析并限制在工程目录内;应用型只暴露预览图。
- **`routes/wallpaper-engine-web.ts`**:壁纸 iframe 的公开路由,在鉴权/CORS 之前处理,只认路径里的专用 `wallpaperWebToken`。`/we-wallpaper/<token>/<id>/<path>` 提供网页型整页(注入媒体静音脚本)与场景型工程文件(`project.json`、`scene.pkg`、`shaders/` 等);`/we-scene/<token>/host` 是场景遥控页,从同源 `/we-wallpaper` 取资源,用 `webwallgl` 的 UMD 构建(`/we-scene/<token>/engine.js`,从 node_modules 读取)渲染并通过 postMessage 接受暂停/帧率/指针/64 段音频频谱;URL 参数 `dpr`/`quality`/`scripts` 在挂载时决定画质与是否执行壁纸脚本。遥控页跑在 127.0.0.1 的独立源,壁纸自带 SceneScript 接触不到主界面的 preload;CSP 禁外链,只放开自身、`data:` 与 `blob:`。
- **`routes/beatmap.ts`** + `lib/beatmap.ts`:`/api/beatmap/cache{,/status}`,节拍图缓存
- **`routes/weather.ts`** + `lib/weather.ts`:`/api/weather/{ip-location,radio}`(Open-Meteo + IP 定位 + 天气电台)
- **`routes/update.ts`** + `lib/update.ts`:`/api/app/version`、`/api/update/{latest,download,download/status,patch,patch/status}`;更新源配置在 package.json 的 `simplemusic.update` 字段(GitHub Release + 国内镜像列表)
- **`routes/apple-music.ts` 的 `POST /api/apple-music/region`**：未登录时指定登录页地区（`{ storefront: 'us' | '' }`，空为按出口 IP），写入主进程会话的 `apple-music-storefront`；已登录返回 409（地区跟随账号，登录后会写回 `v1/me/storefront` 的账号地区），开发者令牌模式返回 400。状态接口带 `loginStorefront`。
- **`routes/network.ts`** + `lib/proxy-config.ts` + `lib/upstream-proxy.ts` + `lib/proxy-diagnostics.ts` + `lib/proxy-detect.ts`：网络与代理。
  - 接口：`GET/POST /api/network/proxy` 读写 `userDataDir/proxy.json`（0600）；`GET /api/network/proxy/system` 现取两个出口的系统代理（`address`/`apple`，去掉账号密码）；`POST /api/network/proxy/diagnose` 按**草稿设置**诊断；`POST /api/network/proxy/detect` 找本机代理候选。
  - 配置：默认出口「跟随系统 / 自定义 / 直连」，Apple Music 可单独出口。地址接受 `http`/`https`/`socks5`（`socks`、`socks5h` 归一为 `socks5`），省略协议按 `http` 补全并补默认端口；自定义却没填地址直接 400，避免 Node 与 Electron 各退回不同出口；SOCKS5 不允许账号密码（Chromium 不支持 SOCKS 认证）。
  - 生效：保存时同时切换 Node 侧全局 dispatcher 与 Electron 各会话（`ctx.applySessionProxy`，返回 Promise；窗口侧失败时设置已落盘、数据请求已切换，接口仍返回 200，并附 `warning`“登录窗口未能应用新代理，重启应用后生效”，设置页按已保存处理并在状态行提示）。跟随系统由主进程用独立探测分区 `resolveProxy` 按出口分别解析系统代理/PAC（默认出口问 `music.163.com`，Apple 出口问 `music.apple.com`，PAC 分流常让两者不同），经 `ctx.resolveSystemProxy` 与 `setSystemProxyAddresses` 同步给 Node 侧，并在定时、窗口获焦、唤醒时重读，用户在代理软件里开关系统代理后数据请求跟着切；独立 server 没有宿主，只认 `HTTPS_PROXY`/`HTTP_PROXY`/`ALL_PROXY`。
  - 分流：Node 侧代理 dispatcher 对本机与局域网地址（loopback、私网、`.local`）走原 dispatcher（开发态 Chrome 调试端口等不能被代理绕走）；Electron 规则绕过 `localhost/127.0.0.1/::1/<local>`，并去掉地址里的账号密码，HTTP 代理认证由主进程 `login` 事件补上。
  - 网易：NCM 内部用 axios，不读 undici 全局 dispatcher；它自带的 `proxy` 参数也不能用（HTTP 分支经 `tunnel.httpOverHttp` 不做 TLS，请求降级成明文 :80），因此由 `lib/netease-proxy.ts` 在 NCM 解析到的 axios 上挂拦截器，只对网易域名换成 `HttpsProxyAgent`（CONNECT + TLS）或 `SocksProxyAgent`（`socks5h`，域名交给代理解析）并设 `proxy: false`；换地址后旧 agent 延时 60 秒销毁，避免长连接挂着。新接入不走 `fetch` 的上游客户端同样要显式接代理。
  - 诊断：先 TCP 探测代理端口（连不上就不再逐站请求），再用一次性 dispatcher（测完即销毁、不进缓存）并发 HEAD 网易、QQ、Apple Music，并经 Cloudflare trace 取出口 IP 与国家；Apple 出口与默认不同时分两条线路。能访问但超过 3 秒记为“很慢”（`slow`），按直连/经代理给出不同建议（Apple 直连慢建议单独代理，经代理慢建议换节点）。Apple 检查读取 `music.apple.com` 首页 301 跳转里的地区（`appleRegion`，即 Apple 实际判定的位置），与账号地区（`apple-music-storefront`）不一致时提示 Apple Music 正经过代理，拿不到时退回通用出口地区。同时识别代理软件的 TUN/增强模式接管（本机有 `198.18.0.0/15` 虚拟网卡，或探测域名被解析成该网段的 fake-ip）：此时“直连”同样经过代理节点，线路标注接管，不再提示“系统未开代理”；Apple 地区不符时问题动作指向代理软件规则。结论以 `findings` 返回并分级：`problem`（代理连不上、整条线路不通、Apple 地区与账号不一致，带 `action`）在前，`notice`（系统未开代理、响应慢、默认出口不在中国大陆）在后。
  - 检测：系统代理、环境变量、本机常见代理端口（Clash/Mihomo 7890、Clash Verge 7897、v2rayN、Surge 等），对每个端口先发 HTTP CONNECT、再试 SOCKS5 握手判定协议，只连 127.0.0.1。

### 平台收听上报

网易云与 QQ 提供 `GET /api/{netease,qq}/playback/session`（`no-store`，返回当前 Cookie 的进程内 HMAC `accountToken`）和 `POST /api/{netease,qq}/scrobble`。POST 必须携带同一账号凭证、实际曲目 ID 与有效收听秒数；Cookie 变化返回 409，非法时长返回 400，未登录不调用上游。端点沿用统一 Origin/token 校验。

网易通过 `weblog` 的 eapi/clientlog 通道依次发送 `startplay` 和 `play`，逐次检查业务码并在两次间复核 Cookie。QQ 传 mid 与可选数字 `songId`，缺数字 ID 时查询同一 mid 的详情，发送到官网固定 `cgi_music_webreport.fcg`；响应 `{ ok:true, status:'submitted' }` 只表示收集请求完成，不能证明账号等级或累计时长已更新。

## lib 辅助

`http.ts`(sendJson/sendError 等)、`cookie.ts`(cookie 落盘)、`audio-cache.ts`(音频磁盘缓存:Range 解析/整流判定/LRU)、`security.ts`(来源校验 `isAllowedOrigin` + token 校验 `isAllowedToken` + 代理上游校验 `isSafeUpstreamUrl`)、`proxy-config.ts`(代理配置校验、落盘与 Electron/Node 两套规则派生)、`netease-proxy.ts`(NCM 的 axios 代理拦截器，见 `routes/network.ts` 条目)、`upstream-proxy.ts`(用 undici 的全局 dispatcher 让 server 内既有 `fetch` 调用统一走上游代理，HTTP(S) 用 `ProxyAgent`、SOCKS5 用 `Socks5ProxyAgent`，Apple 出口可单独指定；按地址缓存的 dispatcher 超限时只淘汰非当前出口的那个，关掉在用出口会让之后所有上游请求失败)、`proxy-diagnostics.ts`/`proxy-detect.ts`(代理诊断与本机代理检测)、`local-library.ts`(本地音乐索引与 `music-metadata` 标签/封面解析；音频/封面/歌词一律按索引 id 反查路径,不接受调用方直传路径)。Apple Music 的路径约束和播放会话逻辑位于 `apple-music.ts`、`apple-music-bridge.ts` 与主进程 `apple-music-web-session.ts`。这些关键逻辑均有同目录测试。

## 设备标识

`lib/device-identity.ts` 优先读系统机器码（macOS `IOPlatformUUID`、Windows `MachineGuid`、Linux `machine-id`），按用途做 HMAC 后才发给上游，原始值不出本机；读不到时退回固定硬件地址（跳过系统随机化的地址），再退回随机值，并存入 `device-identity.json`。网易云仅游客请求带派生设备字段，QQ `guid`、汽水账号设备 ID 同样派生；B 站 `buvid3` 由上游下发，存同一文件跨启动复用，触发风控后清除。汽水、酷狗的游客请求不带设备标识，内容也不依赖它。

## 约定

本地索引保存 `albumArtist`：字符串为有效标签，`null` 为已扫描但无标签，缺省表示旧索引；显式重扫为旧索引补齐字段，未变文件只更新此字段，解析失败保留原元数据并允许后续重试。

本地索引最多缓存 4 个目录快照，每次用异步文件指纹检查外部改动；同目录并发读取合并，按 ID 用 Map 查找。扫描和移除文件夹串行提交，索引先写临时文件再原子替换并失效缓存，公开返回值复制以免调用方污染缓存。

重扫只移除已确认不存在的旧曲目和封面，访问权限等错误保留原索引；移除目录按当前平台分隔符判断其曲目，兼容路径尾部分隔符。音频缓存命中只更新提供的资料，保留已保存的标题、艺人、专辑、封面和时长；目录切换和清理仅处理本应用命名的缓存及临时文件。上游流异常会中止缓存写入、释放写锁，并销毁已发送响应头的截断响应。

更新安装包采用单遍流式 SHA256/SHA512 校验，避免整包同步读入主进程内存；长度、SHA256、SHA512 校验顺序及原错误代码保持一致。`startUpdateDownloadJob()` 返回 Promise，路由须 await；并发启动共享起步任务，缓存校验失败仍移出旧文件再下载。

- Track/Playlist 的字段映射(`mapSongRecord`/`mapDiscoverPlaylist` 等)在 `lib/netease-client.ts`,是 `src/types/domain.ts` 领域类型的事实来源;改返回结构时两边同步。
- `Track.duration` 统一映射为毫秒(网易 `dt` 原样,QQ `interval×1000`)。
- qq-client / dj-analyzer / update / weather 均标注"忠实移植自参考项目",行为对齐优先,重构前先确认上游语义。
