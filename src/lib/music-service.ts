import type { Track, Playlist, LyricLine, ArtistInfo } from '../types/domain'
import type { PlaylistManagementSession, PlatformPlaylistRef, PlatformPlaylistInspection, PlatformPlaylistMutation, PlatformPlaylistMutationResult, CollectionSubscription } from '../types/platform-playlist'

export interface MusicService {
  /** 推荐歌单分页拉取：page 0 为个性化推荐，之后每页拉更远的一批（可无限翻页的音源按 page 返回不同内容）。 */
  getRecommendPlaylists(page?: number): Promise<Playlist[]>
  /** 歌单骨架:完整 trackIds(顺序即歌单顺序)+ 已带详情的前缀批次(QQ/小歌单可能就是全部)。 */
  getPlaylistSkeleton(id: unknown, options?: { prefix?: number }): Promise<PlaylistSkeleton>
  /** 歌单单页曲目（可选；骨架需要整单翻页的音源实现，供预览浮窗按页加载）。 */
  getPlaylistPage?(id: unknown, offset: number, limit: number): Promise<PlaylistPage>
  /** 可选的轻量歌单变更检查；曲目顺序用于兜底判断时间戳未更新的情况。 */
  getPlaylistRevision?(id: unknown): Promise<PlaylistRevision>
  /** 按 id 批量补曲目详情;返回顺序与入参一致,查不到的跳过。 */
  getTracksByIds(ids: unknown[]): Promise<Track[]>
  searchTracks(keyword: string): Promise<Track[]>
  searchArtists(keyword: string): Promise<ArtistInfo[]>
  searchAlbums?(keyword: string): Promise<Playlist[]>
  searchPlaylists?(keyword: string): Promise<Playlist[]>
  /** 公开热搜词（可选；只作快捷填词，不预搜索）。 */
  getSearchHotkeys?(): Promise<string[]>
  getSimilarTracks?(track: Track): Promise<Track[]>
  getRelatedPlaylists?(track: Track, previousIds?: string[]): Promise<RelatedPlaylistsPage>
  getArtistDetail(id: unknown): Promise<ArtistInfo>
  getArtistSongs(id: unknown): Promise<Track[]>
  /** 歌手单曲分页（可选；支持时歌手页可继续加载，nextOffset 是音源自己的游标）。 */
  getArtistSongsPage?(id: unknown, offset: number, limit: number): Promise<ArtistSongsPage>
  /** 相似歌手（可选；未实现的音源不渲染相似歌手胶囊）。 */
  getSimilarArtists?(id: unknown): Promise<ArtistInfo[]>
  /** 近一周听歌排行（可选；网易专属，用于漫游页猜测常听歌手）。 */
  getListeningRanking?(): Promise<Track[]>
  getArtistAlbums(id: unknown): Promise<Playlist[]>
  /** 专辑详情 meta（可选；用于进入专辑后补发行信息与简介，不替代曲目接口）。 */
  getAlbumDetail?(id: unknown): Promise<Playlist | null>
  /** 专辑曲目全量拉取(`Playlist.type === 'album'` 的详情页用;专辑规模小,不走懒加载)。 */
  getAlbumTracks(id: unknown): Promise<Track[]>
  getTrackUrl(track: Track): Promise<string>
  getLyrics(track: Track): Promise<LyricLine[]>
  /** 每日/猜你喜欢曲目推荐（可选；未实现的音源不渲染该卡片）。 */
  getDailySongs?(): Promise<Track[]>
  /** 平台原生的连续推荐流；与固定每日推荐分别展示。 */
  getRadioSongs?(): Promise<Track[]>
  /** 刷歌补货用的账号个性化歌曲（可选）；excludeIds 为近期已出现的歌曲。 */
  getPersonalizedSongs?(excludeIds: string[]): Promise<Track[]>
  /** 私人雷达歌单（可选；null = 不可用，隐藏卡片）。 */
  getRadarPlaylist?(): Promise<RadarPlaylist | null>
  /** 最近播放歌单（网易专属，账号级播放记录；空数组 = 未登录或无记录，隐藏栏目）。 */
  getRecentPlaylists?(): Promise<Playlist[]>
  /** 账号最近歌曲窗口，按最近收听顺序；不等同于听歌排行。 */
  getRecentTracks?(): Promise<Track[]>
  /** 官方榜单(飙升榜/新歌榜/热歌榜等;可选,不含账号数据,未登录也能拿),按主题分组返回。
   *  榜单本身就是歌单,entry.playlist 可直接丢进 PlaylistDetailView 复用懒加载详情。 */
  getToplists?(): Promise<ToplistGroup[]>
  /** 补拉某个榜单的 Top3 预览(上游只对部分榜单直接返回,其余由卡片进视口后按需补)。 */
  getToplistPreview?(id: unknown): Promise<ToplistPreviewTrack[]>
  /** 红心/取消红心（可选;未实现的音源不渲染红心按钮）。resolve true 表示服务端成功。 */
  likeTrack?(track: Track, like: boolean): Promise<boolean>
  /** 批量查询红心状态,key 为 String(id)（可选,需登录）。 */
  checkLiked?(ids: unknown[]): Promise<Record<string, boolean>>
  /** "我喜欢的音乐"歌单（可选;null = 未登录或不可用）。 */
  getLikedPlaylist?(): Promise<Playlist | null>
  /** 当前账号的歌单列表（可选;网易/QQ 各有自己的端点,本地音乐无此概念）。未登录返回空数组。 */
  getUserPlaylists?(): Promise<Playlist[]>
  /** 当前账号资料库中的专辑（可选；与歌单、收藏歌曲分开展示）。 */
  getUserAlbums?(): Promise<Playlist[]>
  /** 按名字列出账号歌单候选项（可选;仅网易实现,漫游功能用于识别归属;含 description 供调用方按业务规则筛选,如水印校验）。 */
  findUserPlaylistsByName?(name: string): Promise<PlaylistMeta[]>
  /** 按 id 取歌单当前 meta(含 description)+ 全部曲目（可选;仅网易实现）。找不到返回 null。 */
  getPlaylistWithDescription?(id: unknown): Promise<{ playlist: PlaylistMeta; tracks: Track[] } | null>
  /** 建歌单,返回新歌单 id（可选;仅网易实现）。 */
  createPlaylist?(name: string, opts: { private: boolean }): Promise<{ id: unknown }>
  getPlaylistManagementSession?(signal?: AbortSignal): Promise<PlaylistManagementSession>
  inspectPlatformPlaylist?(input: PlatformPlaylistRef, signal?: AbortSignal): Promise<PlatformPlaylistInspection>
  mutatePlatformPlaylist?(input: PlatformPlaylistMutation, signal?: AbortSignal): Promise<PlatformPlaylistMutationResult>
  /** 收藏或取消收藏他人歌单/专辑，返回平台读回的收藏状态。 */
  setCollectionSubscribed?(input: CollectionSubscription, signal?: AbortSignal): Promise<{ subscribed: boolean }>
  /** 清空歌单当前曲目并替换为新的一批（可选;仅网易实现）。 */
  replacePlaylistTracks?(playlistId: unknown, currentTrackIds: unknown[], newTrackIds: unknown[]): Promise<boolean>
  /** 覆盖歌单简介（可选;仅网易实现）。 */
  updatePlaylistDescription?(playlistId: unknown, description: string): Promise<boolean>
  /** 捕获本次播放对应的服务端账号，不将旧收听发送给后来登录的账号。 */
  getPlaybackAccountToken?(): Promise<string | null>
  /** seconds 是真实收听秒数；失败不打断播放。 */
  reportPlayback?(trackId: unknown, opts: { sourceId?: unknown; seconds: number; accountToken?: string; songId?: unknown }): Promise<void>
}

export interface RelatedPlaylistsPage {
  playlists: Playlist[]
  hasMore: boolean
}

export interface ArtistSongsPage {
  songs: Track[]
  nextOffset: number
  hasMore: boolean
}

export interface RadarPlaylist {
  playlist: Playlist
  tracks: Track[]
}

/** 榜单卡片上的 Top3 预览行:上游只给曲名+歌手字符串,不是完整 Track(点进详情才拉真曲目)。 */
export interface ToplistPreviewTrack {
  name: string
  artist: string
}

export interface ToplistEntry {
  playlist: Playlist
  /** 上游给的更新节奏文案,如"刚刚更新"/"每周五更新";可能为空。 */
  updateFrequency: string
  preview: ToplistPreviewTrack[]
}

/** 一组同主题榜单(官方榜/曲风榜/语种榜…),分组与顺序由服务端策展。 */
export interface ToplistGroup {
  title: string
  entries: ToplistEntry[]
}

export interface PlaylistSkeleton {
  trackIds: unknown[]
  tracks: Track[]
  updatedAt?: number | null
  /** 歌单接口顺带返回的资料;入口数据缺简介等字段时供详情页补全。 */
  meta?: PlaylistDetailMeta
}

export interface PlaylistDetailMeta {
  description?: string
  creator?: string
  playCount?: number
}

export interface PlaylistPage {
  tracks: Track[]
  /** 平台报告的歌单总数；未知时为 null。 */
  total: number | null
  /** 下一页游标：按上游原始条目数推进，过滤掉的条目也计入。 */
  nextOffset: number
  hasMore: boolean
}

export interface PlaylistRevision {
  trackIds: unknown[]
  updatedAt: number | null
}

/** 漫游功能用的轻量歌单 meta——只包含实际会用到的字段,不是完整的 Playlist。 */
export interface PlaylistMeta {
  id: unknown
  name: string
  description: string
}
