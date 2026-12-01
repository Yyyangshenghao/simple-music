# 网易云音乐 API 梳理

本文档梳理本项目实际在用的网易云音乐端点。全部基于 npm 包 [`NeteaseCloudMusicApi`](https://github.com/Binaryify/NeteaseCloudMusicApi)(`^4.32.0`,见 `package.json`)封装,本地路由通过 `server/lib/netease-client.ts` 的 `call(name, params)` 调用该包导出的接口函数,`name` 即该包的接口名(如 `personalized`、`song_url_v1`)。以下表格中"NCM 接口"列即该包的函数名,可在其仓库 `router/*.js` 找到对应实现与官方参数说明。

## 0. 基础信息

- 鉴权:Cookie 中 `MUSIC_U` 为登录票据,`server/lib/cookie.ts` 负责本地持久化(`userDataDir` 下)。
- 音质候选(`NETEASE_QUALITY_CANDIDATES`):`jymaster`(超清母带,需 SVIP)> `sky`(沉浸环绕声,需 SVIP)> `jyeffect`(鲸云音效)> `hires`(高清臻音)> `lossless`(无损)> `exhigh`(极高)> `higher`(较高)> `standard`(标准),取歌曲 URL 时按此优先级降级探测,命中 `freeTrialInfo` 视为试听片段而非完整播放地址。
- `Track.duration` 取网易 `dt` 字段原样(毫秒)。

---

## 1. 登录(`routes/netease.ts`)

| 路由 | 用途 | 关键参数 | NCM 接口 | 返回要点 | 状态 |
|---|---|---|---|---|---|
| `GET /api/login/qr/key` | 生成二维码登录 key | — | `login_qr_key` | `{ key }` | 已用 |
| `GET /api/login/qr/create` | 生成二维码图片 | `key` | `login_qr_create`(`qrimg:true`) | `{ img, url }` | 已用 |
| `GET /api/login/qr/check` | 轮询扫码状态 | `key` | `login_qr_check` | `code`:800 过期/801 待扫/802 已扫待确认/803 成功;成功时写入 cookie 并返回登录信息 | 已用 |
| `POST /api/login/cookie` | 手动粘贴 cookie 登录 | body `cookie` | — | 校验含 `MUSIC_U`,写入后查询登录态 | 已用 |
| `GET /api/login/status` | 查询登录态 | — | `login_status`(主) / `user_account`(兜底) | `{ loggedIn, userId, nickname, avatar, vipType, vipLevel, isVip, isSvip, vipLabel }` | 已用 |
| `POST /api/logout` | 登出 | — | `logout` | 清 cookie | 已用 |

账号核实按服务上下文和 Cookie 合并在途请求，成功资料缓存 30 秒；更换或清除 Cookie 立即失效，失败结果不缓存。播放、音质探测等请求复用该核实结果，避免每次操作重复查询账号。

主账号查询明确返回风控码时不再请求备用账号接口；主、备用账号查询风控均作为非鉴权请求失败抛出，不返回权威未登录、不清除 Cookie。普通网络故障保留备用查询。

## 2. 发现页 / 首页推荐(`routes/netease.ts`)

| 路由 | 用途 | 关键参数 | NCM 接口 | 返回要点 | 状态 |
|---|---|---|---|---|---|
| `GET /api/discover/home` | 发现页聚合(未登录返回 starter 模式空态) | — | `personalized`(推荐歌单)+ `dj_hot`(热门播客)+ `recommend_resource`(私人推荐歌单)+ `recommend_songs`(每日推荐)并发 | `{ loggedIn, user, dailySongs, playlists, podcasts }` | 已用 |
| `GET /api/netease/banner` | 歌曲精选首批 | — | `banner`(`type:0`) | 筛选歌曲目标后取至多 5 首，补齐缺失详情 | 已用 |
| `GET /api/netease/featured-songs` | 歌曲精选换一批及首批补位 | `exclude`（当前歌曲 ID，逗号分隔） | `personal_fm_mode`（`EXPLORE`） | 最多请求 5 次，返回至多 5 首新歌及部分失败状态 | 已用 |
| `GET /api/netease/listening-modes/tracks` | 心动模式和私人漫游起播及补货 | `mode`（`heartbeat` 或 `roam`），`exclude`（近期歌曲 ID） | 心动走红心歌单和 `playmode_intelligence_list`，漫游走 `personal_fm_mode`（`DEFAULT`） | 需登录，返回 `tracks`，红心歌单为空时给出 `noLikes` | 已用 |
| `GET /api/netease/recommend/playlists` | 探索页 Stack 池子 | `page`(0=个性化推荐,≥1=歌单广场热门分页) | `page===0`:`personalized`;`page>=1`:`top_playlist`(`order:'hot'`,`offset:(page-1)*30`) | `{ playlists }`,支持无限翻页(page≥1 走广场分页) | 已用 |
| `GET /api/netease/recommend/songs` | 每日推荐(dailySongs) | — | `recommend_songs` | 取 `data.dailySongs`,前 20 首 | 已用 |
| `GET /api/netease/radar` | 私人雷达 | — | `playlist_detail`(固定歌单 id `3136952023` + 登录 cookie) | 未登录直接返回空;社区通行做法,非官方专属雷达接口 | 已用 |
| `GET /api/netease/recent/playlists` | 账号级"最近播放"歌单 | — | `record_recent_playlist`(`limit:12`) | 需登录,未登录返回空数组 | 已用 |
| `GET /api/netease/toplist` | 官方榜单分组 | — | `toplist_detail` | 返回策展分组、更新频率与可用的 Top3 预览 | 已用 |
| `GET /api/netease/toplist/preview` | 单榜 Top3 补充预览 | `id` | `playlist_track_all`(`limit:3`) | 仅对榜单列表未内嵌预览的条目按需请求,带有界短缓存 | 已用 |

## 3. 搜索(`routes/netease.ts`)

| 路由 | 用途 | 关键参数 | NCM 接口 | 返回要点 | 状态 |
|---|---|---|---|---|---|
| `GET /api/search` | 综合搜索歌曲 | `keywords`、`limit` | `cloudsearch` | 结果缺封面时用 `song_detail` 批量兜底补齐 | 已用 |
| `GET /api/search/artists` | 搜索歌手 | `keywords`、`limit`(1~5) | `cloudsearch`(`type:100`) | `{ artists }` | 已用 |
| `GET /api/search/hotkeys` | 当前平台空搜索热词 | — | `search_hot_detail` | `{ provider:'netease', keywords:string[] }`；匿名读取 `data[].searchWord`，去空去重、保序前 10；失败返回 502，不使账号失效 | 已用 |

热词只在当前内容平台为已登录、已启用的网易云时展示；点击填入关键词后继续使用原跨平台搜索。2026-09-05 已匿名实测上游返回 `status:200/code:200` 与 20 条热词。

## 4. 歌手(`routes/netease.ts`)

| 路由 | 用途 | 关键参数 | NCM 接口 | 返回要点 | 状态 |
|---|---|---|---|---|---|
| `GET /api/netease/artist/detail` | 歌手基础信息 | `id` | `artist_detail` | `{ artist }` | 已用 |
| `GET /api/netease/artist/songs` | 歌手歌曲 | `id`、`limit` | `artist_songs` | `{ songs }` | 已用 |
| `GET /api/netease/artist/albums` | 歌手专辑 | `id`、`limit` | `artist_album` | `{ albums }` | 已用 |
| `GET /api/netease/artist/similar` | 相似歌手 | `id` | `simi_artist` | `{ artists }`,漫游歌手图谱扩展使用 | 已用 |
| `GET /api/artist/detail` | 歌手主页(通用,详情+热门曲目一体) | `id`、`limit`(10~80) | `artist_detail` + `artist_songs`(`order:'hot'`,失败兜底 `artist_top_song`) | `{ artist, songs }`,与 `/api/netease/artist/*` 功能有重叠(通用路由供跨音源统一入口使用) | 已用 |

## 5. 歌曲播放 / 详情 / 歌词(`routes/netease.ts`)

| 路由 | 用途 | 关键参数 | NCM 接口 | 返回要点 | 状态 |
|---|---|---|---|---|---|
| `GET /api/song/url` | 取播放直链 | `id`、`quality` | `song_url_v1`(按 `level` 降级探测,失败兜底旧版 `song_url` 按 `br`) | `{ url, playable, level, quality, trial }`,试听/受限时带 `restriction` | 已用 |
| `GET /api/song/qualities` | 探测账号当前实际可用音质 | `id` | 顺序调用 `song_url_v1` | `{ qualities }`;试听不计入可用档,SVIP 档按登录资料过滤 | 已用 |
| `GET /api/song/detail` | 按 id 批量补详情(歌单懒加载窗口用) | `ids`(逗号分隔,≤200) | `song_detail` | 按请求 ids 顺序重排返回 | 已用 |
| `GET /api/lyric` | 取歌词 | `id` | 优先 `lyric_new`(取 `yrc` 逐字歌词),兜底旧版 `lyric` | `{ lyric, tlyric, romalrc, yrc, source }` | 已用 |
| `GET /api/song/comments` | 歌曲评论 | `id`、`limit`、`offset` | `comment_music` | `comments` 连续最新评论，`hotComments` 仅首屏；`nextOffset` 按请求页大小推进 | 已用 |

播放取链和音质探测优先使用客户端 `eapi`，该通道收到 `-460`、`-462` 或 `429` 时，针对同一请求有限尝试网页 `weapi` 通道，继续携带当前账号 Cookie。两个通道分别对本进程所有曲目和账号共用 60 秒冷却：客户端受限时仍可用网页通道播放，冷却结束后重新尝试客户端以保留高音质能力；两个通道均受限才停止旧接口兜底与逐档重试。音质标签以实际返回档位为准。音质探测在两个通道均受限时保留已获得的档位并返回 `incomplete: true`。60 秒是应用的止损等待时间，不表示上游限制必定解除；其他接口不在此冷却范围内。

网页取链的参考实现见 [NeriPlayer 的 getSongUrl](https://github.com/cwuom/NeriPlayer/blob/master/modules/platform/src/main/java/moe/ouom/neriplayer/platform/netease/api/client/NeteaseClient.kt#L865)；本仓库使用现有依赖支持的 `crypto` 选项，不更换整个 API 依赖，也不将试听标为完整音频。

播放栏不再随网易云切歌自动预探测档位，只在打开「更多」面板时查询。`lyric_new` 明确风控时不继续请求旧歌词接口；普通网络错误仍可兜底。

## 6. 歌单(`routes/netease.ts`)

| 路由 | 用途 | 关键参数 | NCM 接口 | 返回要点 | 状态 |
|---|---|---|---|---|---|
| `GET /api/user/playlists` | 我创建/收藏的歌单 | `limit`(12~100) | `user_playlist` | 需登录 | 已用 |
| `GET /api/playlist/tracks` | 歌单曲目(懒加载骨架) | `id` | `playlist_detail`(meta+全量 trackIds)→`song_detail`(补前 100 首详情)→失败兜底 `playlist_track_all`(`limit:500`) | `{ playlist, trackIds, tracks }`,三路上游全失败才报 500,与"真空歌单"区分 | 已用 |
| `POST /api/playlist/create` | 创建歌单 | body `name`、`privacy` | `playlist_create` | 需登录 | 已用 |
| `POST /api/playlist/add-song` | 收藏歌曲到歌单 | body `pid`、`id` | 优先 `playlist_tracks`(`op:'add'`),失败兜底 `playlist_track_add` | 记录两次尝试的 `attempts` | 已用 |
| `POST /api/playlist/remove-songs` | 批量移除歌单曲目 | body `pid`、`ids` | `playlist_tracks`(`op:'del'`) | 漫游保存歌单的“清空重塞”流程使用 | 已用 |
| `POST /api/playlist/order/update` | 同步漫游曲目顺序 | body `pid`、完整有序 `ids` 数组 | `song_order_update` | 核对本人普通歌单、当前完整 ID 集合与 Cookie 后排序 | 已用 |
| `POST /api/playlist/desc/update` | 更新歌单简介 | body `id`、`desc` | `playlist_desc_update` | 漫游保存歌单写入日期/歌手说明 | 已用 |

追加曲目时，主接口返回明确风控码不再尝试备用写入接口，沿用已有失败结果返回实际错误码。

## 7. 收藏 / 红心(`routes/netease.ts`)

| 路由 | 用途 | 关键参数 | NCM 接口 | 返回要点 | 状态 |
|---|---|---|---|---|---|
| `GET /api/song/like/check` | 查询红心状态 | `ids`(逗号分隔) | 优先直接 `song_like_check`,失败兜底 `likelist`(取全量红心 id 集合再本地比对) | `{ liked: Record<id, boolean> }` | 已用 |
| `POST /api/song/like` | 红心/取消红心 | body `id`、`like` | `like` | 需登录 | 已用 |

红心直接查询成功且全部未喜欢时直接返回，不再额外拉取全量 `likelist`；查询失败或结构不可识别时保留兜底，明确风控时停止兜底。

## 8. 代理(`routes/netease.ts`)

| 路由 | 用途 | 关键参数 | 说明 | 状态 |
|---|---|---|---|---|
| `GET /api/audio` | 音频流代理(支持 Range) | `url` | 渲染层 `AudioEngine` 播放入口;按 host 区分网易/QQ 的 Referer,按扩展名推断 `Content-Type` | 已用 |
| `GET /api/cover` | 流式封面代理 | `url` | 带 CORS/CORP 与 24 小时缓存头；当前渲染层未直接调用 | 兼容保留 |
| `GET /proxy/cover` | canvas 取色使用的封面代理 | `url` | `api.coverImage()` 的当前入口，带 CORS 与 24 小时缓存头；会整图读入内存后返回 | 已用 |

## 9. 账号播放历史(`routes/netease.ts`)

| 路由 | 用途 | 关键参数 | NCM 接口 | 返回要点 | 状态 |
|---|---|---|---|---|---|
| `GET /api/netease/record` | 近一周听歌排行 | — | `user_record`(`type:1`) | 需登录；未登录或失败返回空数组 | 已用 |
| `GET /api/netease/playback/session` | 捕获收听账号凭证 | — | 本地 Cookie HMAC | `accountToken` 或 null；不缓存、不暴露 Cookie | 已用 |
| `POST /api/netease/scrobble` | 有效收听上报 | body `id`、`sourceId`、`time`（实际秒）、`accountToken` | `weblog`（eapi/clientlog，`startplay` + `play`） | 换号拒绝；检查上游业务码；官方记录和累计时长待实测 | 已接入，统计待验证 |

## 10. 播客(DJ 电台,`routes/podcast.ts`,同样走 netease cookie)

| 路由 | 用途 | 关键参数 | NCM 接口 | 返回要点 | 状态 |
|---|---|---|---|---|---|
| `GET /api/podcast/search` | 搜索播客 | `keywords`、`limit` | `cloudsearch`(`type:1009`) | `{ podcasts, total }` | 已用 |
| `GET /api/podcast/hot` | 热门播客 | `limit`、`offset` | `dj_hot` | `{ podcasts, more }` | 已用 |
| `GET /api/podcast/detail` | 播客详情 | `id`/`rid` | `dj_detail` | `{ podcast }` | 已用 |
| `GET /api/podcast/programs` | 播客节目列表 | `id`/`rid`、`limit`、`offset` | `dj_program`(`asc:false`) | `{ radio, programs, more, total }` | 已用 |
| `GET /api/podcast/my` | 我的播客(三个分类概览) | — | `dj_sublist`(收藏)+ `user_audio`(创建)+ `sati_resource_sub_list`/`record_recent_voice`(喜欢的声音) | `{ collections }`,需登录 | 已用 |
| `GET /api/podcast/my/items` | 我的播客分项详情 | `key`(collect/created/liked)、`limit`、`offset` | 同上,额外 `dj_paygift`(付费,当前 `key` 枚举未包含 paid 入口) | `{ items, itemType }` | 已用 |
| `GET /api/podcast/dj-beatmap` | DJ 长音频离线锁拍分析 | `url`、`duration`、`intro` | 非 NCM 接口,`lib/dj-analyzer.ts` 本地音频分析 | `{ map }` | 已用(非上游 API,本地计算) |

---

## 附:未在项目中使用的相关 NCM 接口(仅供后续参考)

`fetchMyPodcastItems` 中的 `dj_paygift`(付费播客,`key==='paid'`)分支已实现,但 `/api/podcast/my` 概览的 `keys` 数组固定为 `['collect', 'created', 'liked']`,不包含 `paid`;仅能通过 `/api/podcast/my/items?key=paid` 单独访问,概览页不展示付费播客分类。

## 参考来源

- 本项目源码:`server/lib/netease-client.ts`、`server/routes/netease.ts`、`server/routes/podcast.ts`
- [Binaryify/NeteaseCloudMusicApi](https://github.com/Binaryify/NeteaseCloudMusicApi) — 接口参数与返回结构的权威来源
