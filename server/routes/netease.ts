import type { IncomingMessage, ServerResponse } from 'node:http'
import type { RouteHandler } from '../types'
import { readBody, sendJson } from '../lib/http'
import { isSafeUpstreamUrl } from '../lib/security'
import { abortOnResponseClose, fetchSafeUpstream } from '../lib/upstream-fetch'
import { coverRetryUrls } from '../../src/lib/cover-retry'
import { getCookie, setCookie, clearCookie } from '../lib/cookie'
import { playbackAccountToken, validListeningSeconds } from '../lib/playback-account'
import {
  findCachedAudio,
  openAudioCacheWriter,
  isFullStreamRequest,
  coversWholeFile,
  serveFileWithRange,
  type AudioCacheContext,
} from '../lib/audio-cache'
import {
  UA,
  call,
  has,
  asObj,
  asArr,
  asStr,
  asNum,
  normalizeCookieHeader,
  parseCookieString,
  readCookieFromResponse,
  normalizeApiCode,
  normalizeApiMessage,
  isUpstreamNotFoundError,
  isNeteaseRateLimited,
  normalizeLoginInfo,
  getLoginInfo,
  requireLogin,
  handleSearch,
  isNeteaseSongAvailable,
  handleArtistSearch,
  handleSongUrl,
  handleSongQualities,
  handleDiscoverHome,
  mapSongRecord,
  mapArtists,
  mapDiscoverPlaylist,
  mapArtistDetail,
  mapAlbum,
  audioProxyHeadersFor,
  audioContentTypeForUrl,
  type LoginInfo,
} from '../lib/netease-client'
import { collectNeteaseUserPlaylists } from '../lib/netease-user-playlists'
import { neteaseHeartbeatTracks, neteaseRoamTracks } from '../lib/netease-listening-modes'

const FEATURED_BATCH_SIZE = 5

/** 「私人雷达」官方共享歌单 id（社区通行做法：带登录 cookie 请求即返回个人化的每日 35 首）。 */
const RADAR_PLAYLIST_ID = '3136952023'

/** 榜单 Top3 预览缓存:同一榜在探索页/榜单页会被反复渲染,没缓存就每次进页面重打一轮上游。 */
const toplistPreviewCache = new Map<string, { at: number; preview: { name: string; artist: string }[] }>()
const TOPLIST_PREVIEW_TTL = 10 * 60 * 1000
const TOPLIST_PREVIEW_MAX = 120

/** 兼容原 readRequestBody：优先 JSON，失败回退 urlencoded。 */
async function readRequestBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const raw = await readBody(req)
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    const params = new URLSearchParams(raw)
    const out: Record<string, unknown> = {}
    params.forEach((v, k) => {
      out[k] = v
    })
    return out
  }
}

/** 取封面；上游失败时依次换用备用地址，全部失败返回最后一次的响应。 */
async function fetchCover(url: string, options: Parameters<typeof fetchSafeUpstream>[1]): Promise<Response> {
  let response = await fetchSafeUpstream(url, options)
  for (const next of coverRetryUrls(url)) {
    if (response.ok) break
    await response.body?.cancel()
    response = await fetchSafeUpstream(next, options)
  }
  return response
}

/** 把上游 fetch 响应体转发到 res：客户端断开（切歌/关闭请求）时取消上游读取，写入背压时等 drain，避免残留下载把内存吃满。
 * onChunk 为可选旁路(音频缓存落盘用);返回是否完整转发到流末尾(false = 客户端提前断开)。 */
export async function pipeReaderToResponse(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  res: ServerResponse,
  onChunk?: (chunk: Uint8Array) => void | Promise<void>
): Promise<boolean> {
  let aborted = false
  let completed = false
  const onClose = () => {
    if (aborted) return
    aborted = true
    void reader.cancel().catch(() => {})
  }
  res.once('close', onClose)
  try {
    if (res.destroyed) onClose()
    while (!aborted) {
      let c: ReadableStreamReadResult<Uint8Array>
      try {
        c = await reader.read()
      } catch (error) {
        if (aborted) return false
        throw error
      }
      if (c.done) {
        completed = !aborted
        return completed
      }
      await onChunk?.(c.value)
      if (aborted || res.destroyed) return false
      if (!res.write(c.value)) {
        if (aborted || res.destroyed) return false
        const canContinue = await new Promise<boolean>((resolve) => {
          const finish = (value: boolean) => {
            res.off('drain', onDrain)
            res.off('close', onClosed)
            resolve(value)
          }
          const onDrain = () => finish(true)
          const onClosed = () => finish(false)
          res.once('drain', onDrain)
          res.once('close', onClosed)
        })
        if (!canContinue) return false
      }
    }
    return false
  } finally {
    res.off('close', onClose)
    if (!completed && !aborted) onClose()
  }
}

function saveNeteaseCookie(ctx: { userDataDir: string; port: number }, raw: unknown): void {
  const normalized = normalizeCookieHeader(raw)
  if (normalized) setCookie(ctx, 'netease', normalized)
  else clearCookie(ctx, 'netease')
}

export const neteaseRoutes: RouteHandler = async (req, res, url, ctx) => {
  const pn = url.pathname

  if (pn === '/api/netease/playback/session') {
    res.setHeader('Cache-Control', 'no-store')
    sendJson(res, { accountToken: playbackAccountToken(getCookie(ctx, 'netease')) })
    return true
  }

  // ---------- 发现页 ----------
  if (pn === '/api/discover/home') {
    try {
      sendJson(res, await handleDiscoverHome(ctx))
    } catch (err) {
      console.error('[DiscoverHome]', err)
      sendJson(res, { error: (err as Error).message, loggedIn: false, dailySongs: [], playlists: [], podcasts: [] }, 500)
    }
    return true
  }

  // ---------- 搜索 ----------
  if (pn === '/api/search/hotkeys') {
    try {
      // 公开榜单无需账号 Cookie，失败也不应使用户登录态失效。
      const resp = await call('search_hot_detail', {})
      const body = asObj(resp.body)
      if (resp.status !== 200 || asNum(body.code) !== 200 || !Array.isArray(body.data)) {
        throw new Error('NETEASE_SEARCH_HOTKEYS_FAILED')
      }
      const keywords = [...new Set(body.data.flatMap((entry) => {
        const word = asObj(entry).searchWord
        return typeof word === 'string' && word.trim() ? [word.trim()] : []
      }))].slice(0, 10)
      sendJson(res, { provider: 'netease', keywords })
    } catch (err) {
      console.error('[NeteaseSearchHotkeys]', err)
      sendJson(res, { provider: 'netease', error: 'NETEASE_SEARCH_HOTKEYS_FAILED', keywords: [] }, 502)
    }
    return true
  }

  if (pn === '/api/search') {
    try {
      const kw = url.searchParams.get('keywords') || ''
      const limit = Math.max(1, Math.min(100, parseInt(url.searchParams.get('limit') || '20', 10) || 20))
      // guest=1：独立歌词来源的游客查询，显式不带账号 Cookie。
      const songs = await handleSearch(kw, limit, url.searchParams.get('guest') === '1' ? '' : getCookie(ctx, 'netease'),
        url.searchParams.get('type') === 'lyric' ? 'lyric' : 'song')
      sendJson(res, { songs })
    } catch (err) {
      console.error('[Search]', err)
      sendJson(res, { error: (err as Error).message, songs: [] }, 500)
    }
    return true
  }

  // ---------- Banner ----------
  if (pn === '/api/netease/banner') {
    try {
      const cookie = getCookie(ctx, 'netease')
      const resp = await call('banner', { type: 0, cookie })
      const body = asObj(resp.body)
      if (asNum(body.code) !== 200) throw new Error('网易云歌曲精选暂时无法加载')
      const selected = asArr(body.banners).map(asObj).filter(item => {
        const song = asObj(item.song)
        return (asNum(item.targetType) === 1 || (item.targetType == null && song.id != null))
          && /^[1-9]\d*$/.test(String(song.id ?? item.targetId ?? ''))
      }).slice(0, FEATURED_BATCH_SIZE)
      const missing = [...new Set(selected.filter(item => !asObj(item.song).id).map(item => String(item.targetId)))]
      const songs = new Map<string, Record<string, unknown>>()
      let detailFailed = false
      if (missing.length) {
        try {
          const details = asObj((await call('song_detail', { ids: missing.join(','), cookie })).body)
          if (asNum(details.code) !== 200) throw new Error('歌曲详情暂时无法加载')
          for (const raw of asArr(details.songs)) {
            const song = asObj(raw)
            songs.set(String(song.id), song)
          }
        } catch {
          detailFailed = true
        }
      }
      const banners = selected.flatMap(item => {
        const song = asObj(item.song).id ? asObj(item.song) : songs.get(String(item.targetId))
        if (!song?.id || !asStr(song.name)) return []
        return {
          id: item.bannerId || item.targetId,
          title: asStr(item.typeTitle || song.name || ''),
          subtitle: asStr(song.name ? mapArtists(asArr(song.ar || [])).map((a) => a.name).join('、') : ''),
          cover: asStr(item.pic || item.imageUrl || ''),
          track: mapSongRecord(song),
        }
      })
      if (detailFailed && banners.length === 0) throw new Error('网易云歌曲精选详情暂时无法加载')
      sendJson(res, { banners, partial: banners.length < selected.length })
    } catch (err) {
      console.error('[Banner]', err)
      sendJson(res, { error: '网易云歌曲精选暂时无法加载', banners: [] }, 502)
    }
    return true
  }

  if (pn === '/api/netease/featured-songs') {
    const exclude = url.searchParams.get('exclude') ?? ''
    const seen = new Set(exclude.split(',', FEATURED_BATCH_SIZE))
    const tracks: ReturnType<typeof mapSongRecord>[] = []
    try {
      const cookie = getCookie(ctx, 'netease')
      // 网易探索推荐有时每次只返回一首，逐次取歌并限制单批请求量。
      for (let attempt = 0; attempt < FEATURED_BATCH_SIZE && tracks.length < FEATURED_BATCH_SIZE; attempt++) {
        const { status, body } = await call('personal_fm_mode', { mode: 'EXPLORE', limit: FEATURED_BATCH_SIZE, cookie })
        if (res.destroyed) return true
        if (status !== 200 || asNum(body.code) !== 200) throw new Error('网易云探索推荐暂时无法加载')
        const songs = asArr(body.data)
        if (!songs.length) break
        for (const raw of songs) {
          const track = mapSongRecord(raw)
          const id = String(track.id)
          if (!/^[1-9]\d*$/.test(id) || typeof track.name !== 'string' || !track.name.trim() || seen.has(id)) continue
          seen.add(id)
          tracks.push(track)
          if (tracks.length === FEATURED_BATCH_SIZE) break
        }
      }
      sendJson(res, { tracks, partial: false })
    } catch (err) {
      if (res.destroyed) return true
      console.error('[FeaturedSongs]', err)
      if (tracks.length) sendJson(res, { tracks, partial: true })
      else sendJson(res, { error: '网易云歌曲精选暂时无法换一批' }, 502)
    }
    return true
  }

  if (pn === '/api/netease/listening-modes/tracks') {
    const mode = url.searchParams.get('mode')
    if (mode !== 'heartbeat' && mode !== 'roam') {
      sendJson(res, { error: '未知的网易云听歌模式' }, 400)
      return true
    }
    try {
      const cookie = getCookie(ctx, 'netease')
      const info = await requireLogin(res, ctx, sendJson)
      if (!info?.userId || res.destroyed) return true
      const current = () => !res.destroyed && getCookie(ctx, 'netease') === cookie
      if (!current()) {
        sendJson(res, { error: 'ACCOUNT_CHANGED' }, 409)
        return true
      }
      const exclude = new Set((url.searchParams.get('exclude') ?? '').split(',', 64))
      const result = mode === 'heartbeat'
        ? await neteaseHeartbeatTracks(info.userId, cookie, exclude, current)
        : await neteaseRoamTracks(cookie, exclude, current)
      if (current()) sendJson(res, result)
      else if (!res.destroyed) sendJson(res, { error: 'ACCOUNT_CHANGED' }, 409)
    } catch (err) {
      if (!res.destroyed) {
        console.error('[NeteaseListeningModes]', err)
        sendJson(res, { error: '网易云听歌模式暂时无法加载' }, 502)
      }
    }
    return true
  }

  // ---------- Recommend Playlists（Stack 池子：page 0 = personalized，page >= 1 = 歌单广场热门分页，可无限翻页） ----------
  if (pn === '/api/netease/recommend/playlists') {
    try {
      const cookie = getCookie(ctx, 'netease')
      const page = Math.max(0, Math.trunc(asNum(url.searchParams.get('page'))))
      const resp = page === 0
        ? await call('personalized', { limit: 30, cookie, timestamp: Date.now() })
        : await call('top_playlist', { order: 'hot', limit: 30, offset: (page - 1) * 30, cookie, timestamp: Date.now() })
      const body = asObj(resp.body)
      const mapped = asArr(body.result || body.playlists || [])
        .map((pl) => mapDiscoverPlaylist(pl, page === 0 ? '推荐歌单' : '热门歌单'))
        .filter((pl) => pl.id && pl.name)
      const seen = new Set<unknown>()
      const playlists = mapped.filter((pl) => {
        if (seen.has(pl.id)) return false
        seen.add(pl.id)
        return true
      })
      sendJson(res, { playlists })
    } catch (err) {
      console.error('[RecommendPlaylists]', err)
      sendJson(res, { playlists: [] }, 500)
    }
    return true
  }

  // ---------- 单个榜单的 Top3 预览(toplist_detail 只给一部分榜单带 tracks,其余由卡片进视口后按需补) ----------
  if (pn === '/api/netease/toplist/preview') {
    try {
      const id = url.searchParams.get('id')
      if (!id) {
        sendJson(res, { preview: [] }, 400)
        return true
      }
      const cached = toplistPreviewCache.get(id)
      if (cached && Date.now() - cached.at < TOPLIST_PREVIEW_TTL) {
        sendJson(res, { preview: cached.preview })
        return true
      }
      const cookie = getCookie(ctx, 'netease')
      const resp = await call('playlist_track_all', { id, limit: 3, offset: 0, cookie, timestamp: Date.now() })
      const preview = asArr(asObj(resp.body).songs).slice(0, 3).map((s) => {
        const song = asObj(s)
        return {
          name: asStr(song.name),
          artist: asArr(song.ar).map((a) => asStr(asObj(a).name)).filter(Boolean).join('/'),
        }
      })
      // 榜单一天更新几次,缓存足够短就不会过期太久;上限防止长跑进程无界增长
      if (toplistPreviewCache.size > TOPLIST_PREVIEW_MAX) toplistPreviewCache.clear()
      toplistPreviewCache.set(id, { at: Date.now(), preview })
      sendJson(res, { preview })
    } catch (err) {
      console.error('[ToplistPreview]', err)
      sendJson(res, { preview: [] }, 500)
    }
    return true
  }

  // ---------- 官方榜单(飙升榜/新歌榜/热歌榜等,榜单本身就是一种歌单,详情复用歌单详情接口) ----------
  if (pn === '/api/netease/toplist') {
    try {
      const cookie = getCookie(ctx, 'netease')
      // 用 toplist_detail 而非 toplist:同样是 60+ 个榜单,但每条额外带 updateFrequency
      // 与 tracks 前三首({ first: 曲名, second: 歌手 }),渲染"榜单精选"卡片不必再逐榜拉详情
      const resp = await call('toplist_detail', { cookie, timestamp: Date.now() })
      const list = asArr(asObj(resp.body).list)
      const nameOf = (item: unknown) => asStr(asObj(item).name)
      // 上游榜名里混着半角/全角空格(如"网易云ACG VOCALOID榜"),去空白后再比,免得策展名单漏匹配
      const key = (name: string) => name.replace(/\s+/g, '')

      const toEntry = (item: unknown) => {
        const o = asObj(item)
        return {
          playlist: mapDiscoverPlaylist(item, '排行榜'),
          updateFrequency: asStr(o.updateFrequency),
          preview: asArr(o.tracks).slice(0, 3).map((t) => {
            const tr = asObj(t)
            return { name: asStr(tr.first), artist: asStr(tr.second) }
          }),
        }
      }

      // 上游顺序混乱且混杂长尾,按知名度分组并固定展示顺序;未列名的榜单归入"更多榜单",
      // 只有明显的品牌/会员/站内业务榜(车机、黑胶VIP、音乐合伙人、直播等)被整体剔除
      const CURATED_GROUPS: { title: string; names: string[] }[] = [
        { title: '云音乐官方榜', names: ['飙升榜', '新歌榜', '热歌榜', '原创榜'] },
        { title: '云村特色榜', names: ['实时热度榜', '潜力爆款榜', '网络热歌榜', '听歌识曲榜', 'KTV唛榜', '潮流风向榜', 'AI歌曲榜'] },
        { title: '曲风榜', names: ['网易云电音榜', '网易云中文说唱榜', '网易云全球说唱榜', '网易云摇滚榜', '网易云民谣榜', '网易云国风榜', '网易云古典榜', '欧美R&B榜', '中文慢摇DJ榜', 'Beatport全球电子舞曲榜'] },
        { title: 'ACG 榜', names: ['网易云ACG榜', '网易云ACG动画榜', '网易云ACG游戏榜', '网易云ACG VOCALOID榜'] },
        { title: '语种 / 海外榜', names: ['网易云欧美热歌榜', '网易云欧美新歌榜', '网易云日语榜', '网易云韩语榜', 'UK排行榜周榜', '美国Billboard榜', '日本Oricon榜', '法国 NRJ Vos Hits 周榜', '俄语榜', '泰语榜', '越南语榜', '俄罗斯top hit流行音乐榜'] },
      ]
      const EXCLUDE_KEYWORDS = ['车友', 'LOOK', '音乐合伙人', '黑胶VIP', '星云榜', '喜力', '蛋仔', '赏音榜', '乐夏榜']

      const curatedNames = new Set(CURATED_GROUPS.flatMap((g) => g.names).map(key))
      const groups = CURATED_GROUPS
        .map((g) => ({
          title: g.title,
          entries: g.names
            .map((name) => list.find((item) => key(nameOf(item)) === key(name)))
            .filter((item): item is unknown => !!item)
            .map(toEntry),
        }))
        .filter((g) => g.entries.length > 0)

      const rest = list
        .filter((item) => {
          const name = nameOf(item)
          return name && !curatedNames.has(key(name)) && !EXCLUDE_KEYWORDS.some((kw) => name.includes(kw))
        })
        .map(toEntry)
      if (rest.length > 0) groups.push({ title: '更多榜单', entries: rest })

      // 一条都没匹配上(接口改版/字段变动)时整体退化为上游原始顺序,至少不空栏
      const safeGroups = groups.length > 0
        ? groups
        : [{ title: '排行榜', entries: list.slice(0, 12).map(toEntry) }]
      for (const g of safeGroups) g.entries = g.entries.filter((e) => e.playlist.id && e.playlist.name)

      sendJson(res, { groups: safeGroups.filter((g) => g.entries.length > 0) })
    } catch (err) {
      console.error('[Toplist]', err)
      sendJson(res, { groups: [] }, 500)
    }
    return true
  }

  // ---------- Recommend Songs ----------
  if (pn === '/api/netease/recommend/songs') {
    try {
      const cookie = getCookie(ctx, 'netease')
      const resp = await call('recommend_songs', { cookie, timestamp: Date.now() })
      const body = asObj(resp.body)
      const data = asObj(body.data)
      const raw = data.dailySongs || data.recommend || body.recommend
      const songs = asArr(raw).map(mapSongRecord).filter((s) => s.id && s.name).slice(0, 20)
      sendJson(res, { songs })
    } catch (err) {
      console.error('[RecommendSongs]', err)
      sendJson(res, { songs: [] }, 500)
    }
    return true
  }

  // ---------- 私人雷达 ----------
  if (pn === '/api/netease/radar') {
    try {
      const cookie = getCookie(ctx, 'netease')
      if (!cookie) {
        sendJson(res, { playlist: null, tracks: [] })
        return true
      }
      const resp = await call('playlist_detail', { id: RADAR_PLAYLIST_ID, cookie, timestamp: Date.now() })
      const raw = asObj(asObj(resp.body).playlist)
      const tracks = asArr(raw.tracks).map(mapSongRecord).filter((s) => s.id && s.name)
      const playlist = mapDiscoverPlaylist(raw, '私人雷达')
      if (!playlist.id || tracks.length === 0) {
        sendJson(res, { playlist: null, tracks: [] })
        return true
      }
      sendJson(res, { playlist, tracks })
    } catch (err) {
      console.error('[Radar]', err)
      sendJson(res, { playlist: null, tracks: [] }, 500)
    }
    return true
  }

  // ---------- 最近播放歌单（账号级播放记录，需登录 cookie） ----------
  if (pn === '/api/netease/recent/playlists') {
    try {
      const cookie = getCookie(ctx, 'netease')
      if (!cookie) {
        sendJson(res, { playlists: [] })
        return true
      }
      // 多拉一些留去重余量,最后只保留 8 条:这栏是顺手回到刚听过的东西,铺满一屏反而抢了榜单/推荐的注意力
      const resp = await call('record_recent_playlist', { limit: 12, cookie, timestamp: Date.now() })
      const list = asArr(asObj(asObj(resp.body).data).list)
      const seen = new Set<unknown>()
      const playlists = list
        .map((item) => mapDiscoverPlaylist(asObj(item).data, '最近播放'))
        .filter((pl) => pl.id && pl.name)
        .filter((pl) => {
          if (seen.has(pl.id)) return false
          seen.add(pl.id)
          return true
        })
        .slice(0, 8)
      sendJson(res, { playlists })
    } catch (err) {
      console.error('[RecentPlaylists]', err)
      sendJson(res, { playlists: [] }, 500)
    }
    return true
  }

  // ---------- 听歌排行(近一周) ----------
  if (pn === '/api/netease/record') {
    try {
      const info = await getLoginInfo(ctx)
      if (!info.loggedIn || !info.userId) {
        sendJson(res, { songs: [] })
        return true
      }
      const cookie = getCookie(ctx, 'netease')
      const resp = await call('user_record', { uid: info.userId, type: 1, cookie, timestamp: Date.now() })
      const body = asObj(resp.body)
      const songs = asArr(body.weekData || body.allData || [])
        .map((item) => mapSongRecord(asObj(item).song))
        .filter((s) => s.id && s.name)
      sendJson(res, { songs })
    } catch (err) {
      console.error('[UserRecord]', err)
      sendJson(res, { songs: [] }, 500)
    }
    return true
  }

  // ---------- Artist Detail ----------
  if (pn === '/api/netease/artist/detail') {
    try {
      const cookie = getCookie(ctx, 'netease')
      const id = url.searchParams.get('id') || ''
      const resp = await call('artist_detail', { id, cookie })
      const body = asObj(resp.body)
      const raw = asObj(body.data || body).artist || asObj(body.data || body)
      sendJson(res, { artist: mapArtistDetail(raw) })
    } catch (err) {
      console.error('[ArtistDetail]', err)
      sendJson(res, { error: (err as Error).message }, 500)
    }
    return true
  }

  // ---------- Artist Songs ----------
  if (pn === '/api/netease/artist/songs') {
    try {
      const cookie = getCookie(ctx, 'netease')
      const id = url.searchParams.get('id') || ''
      // 上游在 limit=200 时会随机截断 total/more；50 条批次可稳定遍历完整曲库。
      const limit = Math.max(1, Math.min(50, parseInt(url.searchParams.get('limit') || '50', 10) || 50))
      const offset = Math.max(0, parseInt(url.searchParams.get('offset') || '0', 10) || 0)
      const resp = await call('artist_songs', { id, limit, offset, cookie })
      const body = asObj(resp.body)
      const rawSongs = asArr(body.songs || body.data || [])
      const songs = rawSongs
        .map((rawSong) => ({ ...mapSongRecord(rawSong), playable: isNeteaseSongAvailable(rawSong) }))
        .filter((song) => song.id && song.name)
      const nextOffset = offset + rawSongs.length
      const total = Number(body.total)
      const paginationUnknown = typeof body.more !== 'boolean' && !Number.isFinite(total)
      const hasMore = body.more === true
        || (Number.isFinite(total) && nextOffset < total)
        || (paginationUnknown && rawSongs.length === limit)

      sendJson(res, { songs, nextOffset, hasMore })
    } catch (err) {
      console.error('[ArtistSongs]', err)
      sendJson(res, { songs: [] }, 500)
    }
    return true
  }

  // ---------- Artist Albums ----------
  if (pn === '/api/netease/artist/albums') {
    try {
      const cookie = getCookie(ctx, 'netease')
      const id = url.searchParams.get('id') || ''
      const limit = Math.max(1, Math.min(100, parseInt(url.searchParams.get('limit') || '20', 10) || 20))
      const resp = await call('artist_album', { id, limit, offset: 0, cookie })
      const body = asObj(resp.body)
      const albums = asArr(body.hotAlbums || body.albums || []).map(mapAlbum).filter((a) => a.id && a.name)
      sendJson(res, { albums })
    } catch (err) {
      console.error('[ArtistAlbums]', err)
      sendJson(res, { albums: [] }, 500)
    }
    return true
  }

  // ---------- Artist Similar ----------
  if (pn === '/api/netease/artist/similar') {
    try {
      const cookie = getCookie(ctx, 'netease')
      const id = url.searchParams.get('id') || ''
      const resp = await call('simi_artist', { id, cookie })
      const body = asObj(resp.body)
      const artists = asArr(body.artists || body.data || [])
        .map(mapArtistDetail)
        .filter((a) => a.id && a.name)
      sendJson(res, { artists })
    } catch (err) {
      console.error('[ArtistSimilar]', err)
      sendJson(res, { artists: [] }, 500)
    }
    return true
  }

  // ---------- Album Songs ----------
  if (pn === '/api/netease/album/songs') {
    try {
      const cookie = getCookie(ctx, 'netease')
      const id = url.searchParams.get('id') || ''
      const resp = await call('album', { id, cookie })
      const body = asObj(resp.body)
      const songs = asArr(body.songs || []).map(mapSongRecord).filter((s) => s.id && s.name)
      sendJson(res, { songs, playlist: body.album ? mapAlbum(body.album) : null })
    } catch (err) {
      console.error('[AlbumSongs]', err)
      sendJson(res, { songs: [] }, 500)
    }
    return true
  }

  // ---------- 歌手搜索 ----------
  if (pn === '/api/search/artists') {
    try {
      const kw = url.searchParams.get('keywords') || ''
      const limit = Math.max(1, Math.min(5, parseInt(url.searchParams.get('limit') || '3', 10) || 3))
      const artists = await handleArtistSearch(kw, limit, getCookie(ctx, 'netease'))
      sendJson(res, { artists })
    } catch (err) {
      console.error('[ArtistSearch]', err)
      sendJson(res, { error: (err as Error).message, artists: [] }, 500)
    }
    return true
  }

  // ---------- 歌曲 URL ----------
  if (pn === '/api/song/url') {
    try {
      const sid = url.searchParams.get('id') || ''
      const quality = url.searchParams.get('quality') || ''
      const loginInfo = await getLoginInfo(ctx)
      const info = await handleSongUrl(sid, loginInfo, quality, getCookie(ctx, 'netease'))
      sendJson(res, {
        ...info,
        loggedIn: loginInfo.loggedIn,
        vipType: loginInfo.vipType || 0,
        vipLevel: loginInfo.vipLevel || 'none',
        isVip: !!loginInfo.isVip,
        isSvip: !!loginInfo.isSvip,
        vipLabel: loginInfo.vipLabel || '无VIP',
      })
    } catch (err) {
      console.error('[SongUrl]', err)
      sendJson(res, { error: (err as Error).message }, 500)
    }
    return true
  }

  // ---------- 歌曲可用音质档 ----------
  if (pn === '/api/song/qualities') {
    try {
      const sid = url.searchParams.get('id') || ''
      const loginInfo = await getLoginInfo(ctx)
      const info = await handleSongQualities(sid, loginInfo, getCookie(ctx, 'netease'))
      sendJson(res, info)
    } catch (err) {
      console.error('[SongQualities]', err)
      sendJson(res, { error: (err as Error).message, qualities: [] }, 500)
    }
    return true
  }

  // ---------- 登录: cookie ----------
  if (pn === '/api/login/cookie') {
    try {
      const body = await readRequestBody(req)
      const raw = body.cookie || body.data || body.text || ''
      const normalized = normalizeCookieHeader(raw)
      const obj = parseCookieString(normalized)
      if (!obj.MUSIC_U) {
        sendJson(res, { loggedIn: false, error: 'INVALID_NETEASE_COOKIE', message: '网易云 cookie 缺少 MUSIC_U' }, 400)
        return true
      }
      saveNeteaseCookie(ctx, normalized)
      const cookie = getCookie(ctx, 'netease')
      let info: LoginInfo = await getLoginInfo(ctx)
      if (!info.loggedIn && cookie) {
        info = {
          loggedIn: true,
          pendingProfile: true,
          nickname: '网易云用户',
          avatar: '',
          vipType: 0,
          vipLevel: 'none',
          isVip: false,
          isSvip: false,
          vipLabel: '无VIP',
        }
      }
      sendJson(res, { ...info, saved: true, hasCookie: !!cookie })
    } catch (err) {
      console.error('[LoginCookie]', err)
      sendJson(res, { loggedIn: false, error: (err as Error).message }, 500)
    }
    return true
  }

  // ---------- 登录: QR Key ----------
  if (pn === '/api/login/qr/key') {
    try {
      const r = await call('login_qr_key', { timestamp: Date.now() })
      const key = asObj(asObj(r.body).data).unikey
      sendJson(res, { key })
    } catch (err) {
      sendJson(res, { error: (err as Error).message }, 500)
    }
    return true
  }

  // ---------- 登录: QR 二维码图片 ----------
  if (pn === '/api/login/qr/create') {
    try {
      const key = url.searchParams.get('key')
      const r = await call('login_qr_create', { key, qrimg: true, timestamp: Date.now() })
      const d = asObj(asObj(r.body).data)
      sendJson(res, { img: d.qrimg, url: d.qrurl })
    } catch (err) {
      sendJson(res, { error: (err as Error).message }, 500)
    }
    return true
  }

  // ---------- 登录: 轮询扫码状态 ----------
  if (pn === '/api/login/qr/check') {
    try {
      const key = url.searchParams.get('key')
      let r = await call('login_qr_check', { key, noCookie: true, timestamp: Date.now() })
      let body = asObj(r.body)
      let code = Number(body.code || r.status)
      let msg = asStr(body.message) || ''
      let cookie = readCookieFromResponse(r)
      if (code === 803 && !cookie) {
        try {
          const retry = await call('login_qr_check', { key, timestamp: Date.now() })
          const retryCookie = readCookieFromResponse(retry)
          if (retryCookie) {
            r = retry
            body = asObj(retry.body)
            code = Number(body.code || retry.status || code)
            msg = asStr(body.message) || msg
            cookie = retryCookie
          }
        } catch (retryErr) {
          console.warn('[Login] qr cookie retry failed:', (retryErr as Error).message)
        }
      }
      // 803 = 授权成功, 802 = 已扫待确认, 801 = 等待扫码, 800 = 二维码过期
      if (code === 803) {
        if (cookie) setCookie(ctx, 'netease', normalizeCookieHeader(cookie))
        let info: LoginInfo = await getLoginInfo(ctx)
        if (!info.loggedIn) {
          const profile = body.profile || asObj(body.data).profile || {}
          info = normalizeLoginInfo(profile, body.account || asObj(body.data).account, body.data || body)
        }
        if (!info.loggedIn && cookie) {
          const profile = asObj(body.profile)
          info = {
            loggedIn: true,
            pendingProfile: true,
            nickname: asStr(body.nickname || profile.nickname) || '网易云用户',
            avatar: asStr(body.avatarUrl || profile.avatarUrl),
            vipType: 0,
            vipLevel: 'none',
            isVip: false,
            isSvip: false,
            vipLabel: '无VIP',
          }
        }
        sendJson(res, { code, message: msg, ...info, hasCookie: !!cookie })
        return true
      }
      sendJson(res, { code, message: msg, nickname: body.nickname, avatar: body.avatarUrl })
    } catch (err) {
      sendJson(res, { error: (err as Error).message }, 500)
    }
    return true
  }

  // ---------- 登录态查询 ----------
  if (pn === '/api/login/status') {
    sendJson(res, await getLoginInfo(ctx))
    return true
  }

  // ---------- 登出 ----------
  if (pn === '/api/logout') {
    try {
      await call('logout', { cookie: getCookie(ctx, 'netease') })
    } catch {
      /* ignore */
    }
    clearCookie(ctx, 'netease')
    sendJson(res, { ok: true })
    return true
  }

  // ---------- 用户歌单 ----------
  if (pn === '/api/user/playlists') {
    try {
      const info = await getLoginInfo(ctx)
      if (!info.loggedIn || !info.userId) {
        sendJson(res, { loggedIn: false, playlists: [] })
        return true
      }
      const maxItems = Math.max(1, Math.min(2000, parseInt(url.searchParams.get('limit') || '2000', 10) || 2000))
      const cookie = getCookie(ctx, 'netease')
      const rawPlaylists = await collectNeteaseUserPlaylists(async (offset, limit) => {
        const r = await call('user_playlist', {
          uid: info.userId,
          limit,
          offset,
          cookie,
          timestamp: Date.now(),
        })
        const body = asObj(r.body)
        return { items: asArr(body.playlist), more: body.more === true }
      }, maxItems)
      const list = rawPlaylists.map((raw) => {
        const pl = asObj(raw)
        return {
          id: pl.id,
          name: pl.name,
          cover: asStr(pl.coverImgUrl),
          trackCount: asNum(pl.trackCount),
          playCount: asNum(pl.playCount),
          creator: asStr(asObj(pl.creator).nickname),
          subscribed: !!pl.subscribed,
          specialType: asNum(pl.specialType),
          // 网易 privacy 10 为隐私歌单，0 为公开。
          private: asNum(pl.privacy) === 10,
          description: asStr(pl.description),
        }
      })
      sendJson(res, { loggedIn: true, userId: info.userId, playlists: list })
    } catch (err) {
      console.error('[UserPlaylists]', err)
      sendJson(res, { error: (err as Error).message, loggedIn: false, playlists: [] }, 500)
    }
    return true
  }

  // ---------- 用户收藏的专辑 ----------
  if (pn === '/api/user/albums') {
    try {
      const info = await getLoginInfo(ctx)
      if (!info.loggedIn || !info.userId) {
        sendJson(res, { loggedIn: false, albums: [] })
        return true
      }
      const cookie = getCookie(ctx, 'netease')
      const albums: ReturnType<typeof mapAlbum>[] = []
      const seen = new Set<string>()
      for (let page = 0; page < 20; page++) {
        const body = asObj((await call('album_sublist', { limit: 100, offset: page * 100, cookie, timestamp: Date.now() })).body)
        const items = asArr(body.data)
        for (const raw of items) {
          const album = mapAlbum(raw)
          if (!album.id || seen.has(String(album.id))) continue
          seen.add(String(album.id))
          albums.push({ ...album, creator: asArr(asObj(raw).artists).map((a) => asStr(asObj(a).name)).filter(Boolean).join(' / ') })
        }
        if (body.hasMore !== true || items.length === 0) break
      }
      sendJson(res, { loggedIn: true, albums })
    } catch (err) {
      console.error('[UserAlbums]', err)
      sendJson(res, { error: (err as Error).message, loggedIn: false, albums: [] }, 500)
    }
    return true
  }

  // ---------- 红心状态 ----------
  if (pn === '/api/song/like/check') {
    try {
      const info = await requireLogin(res, ctx, sendJson)
      if (!info) return true
      const cookie = getCookie(ctx, 'netease')
      const ids = String(url.searchParams.get('ids') || url.searchParams.get('id') || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
      if (!ids.length) {
        sendJson(res, { error: 'Missing song id', liked: {}, ids: [] }, 400)
        return true
      }
      let likedIds: string[] = []
      let checkedDirectly = false
      try {
        if (has('song_like_check')) {
          const checked = await call('song_like_check', {
            ids: JSON.stringify(ids.map(Number).filter(Boolean)),
            cookie,
            timestamp: Date.now(),
          })
          const cbody = asObj(checked.body)
          if (isNeteaseRateLimited(checked)) throw checked
          const data: unknown = cbody.data ?? cbody.ids ?? cbody
          if (normalizeApiCode(checked) === 200 && Array.isArray(data)) {
            likedIds = data.map(String)
            checkedDirectly = true
          } else if (normalizeApiCode(checked) === 200 && data && typeof data === 'object') {
            const dobj = data as Record<string, unknown>
            if (ids.every(id => typeof dobj[id] === 'boolean' || dobj[id] === 0 || dobj[id] === 1)) {
              likedIds = ids.filter(id => !!dobj[id])
              checkedDirectly = true
            }
          }
        }
      } catch (e) {
        if (isNeteaseRateLimited(e)) throw new Error('网易云请求受限，请稍后再试')
        console.warn('[LikeCheck] direct check failed:', (e as Error).message)
      }
      if (!checkedDirectly) {
        const r = await call('likelist', { uid: info.userId, cookie, timestamp: Date.now() })
        likedIds = asArr(asObj(r.body).ids).map(String)
      }
      const set = new Set(likedIds)
      const liked: Record<string, boolean> = {}
      ids.forEach((id) => {
        liked[id] = set.has(String(id))
      })
      sendJson(res, { loggedIn: true, ids, liked })
    } catch (err) {
      console.error('[LikeCheck]', err)
      sendJson(res, { error: (err as Error).message }, 500)
    }
    return true
  }

  // ---------- 红心/取消红心 ----------
  if (pn === '/api/song/like') {
    try {
      const info = await requireLogin(res, ctx, sendJson)
      if (!info) return true
      const cookie = getCookie(ctx, 'netease')
      const body = req.method === 'POST' ? await readRequestBody(req) : {}
      const id = body.id || url.searchParams.get('id')
      const nextLike =
        String(body.like != null ? body.like : url.searchParams.get('like') || 'true') !== 'false'
      if (!id) {
        sendJson(res, { error: 'Missing song id' }, 400)
        return true
      }
      const r = await call('like', { id, like: String(nextLike), cookie, timestamp: Date.now() })
      const code = asObj(r.body).code || r.status || 200
      sendJson(res, { loggedIn: true, id, liked: nextLike, code, body: r.body || r })
    } catch (err) {
      console.error('[Like]', err)
      sendJson(res, { error: (err as Error).message }, 500)
    }
    return true
  }

  // ---------- 听歌打卡（更新账号"最近播放歌单"/"听歌排行"）----------
  if (pn === '/api/netease/scrobble') {
    if (req.method !== 'POST') {
      sendJson(res, { ok: false, error: 'METHOD_NOT_ALLOWED' }, 405)
      return true
    }
    try {
      const body = await readRequestBody(req)
      const cookie = getCookie(ctx, 'netease')
      if (!cookie) {
        // 未登录静默跳过：这是播放路径上的背景上报，不应该对未登录用户报错
        sendJson(res, { ok: false })
        return true
      }
      if (body.accountToken !== playbackAccountToken(cookie)) {
        sendJson(res, { ok: false, error: 'ACCOUNT_CHANGED' }, 409)
        return true
      }
      const id = String(body.id ?? '')
      const contextId = String(body.sourceId ?? '')
      const sourceId = /^[1-9]\d{0,19}$/.test(contextId) ? contextId : id
      const time = validListeningSeconds(body.time)
      if (!/^[1-9]\d{0,19}$/.test(id) || !time) {
        sendJson(res, { ok: false, error: 'INVALID_PLAYBACK_REPORT' }, 400)
        return true
      }
      // 使用维护中的上游 scrobble 协议；本地锁定的 NCM 已支持这些请求选项。
      const reportOptions = {
        cookie: normalizeCookieHeader(`${cookie}; os=osx`),
        crypto: 'eapi', domain: 'https://clientlog.music.163.com', timestamp: Date.now(),
      }
      // 最近播放与排行使用不同日志；只报告已真实收听的曲目和秒数。
      const started = await call('weblog', {
        data: { logs: JSON.stringify([{ action: 'startplay', json: { id, type: 'song', mainsite: 1, mainsiteWeb: 1, content: `id=${sourceId}` } }]) },
        ...reportOptions,
      })
      if (asNum(asObj(started.body).code) !== 200) throw new Error('PLAYBACK_REPORT_REJECTED')
      if (cookie !== getCookie(ctx, 'netease')) {
        sendJson(res, { ok: false, error: 'ACCOUNT_CHANGED' }, 409)
        return true
      }
      const reported = await call('weblog', {
        data: { logs: JSON.stringify([{ action: 'play', json: {
          id, sourceId, time, type: 'song', end: 'playend', source: 'list',
          download: 0, wifi: 0, mainsite: 1, mainsiteWeb: 1, content: `id=${sourceId}`,
        } }]) },
        ...reportOptions,
      })
      if (asNum(asObj(reported.body).code) !== 200) throw new Error('PLAYBACK_REPORT_REJECTED')
      sendJson(res, { ok: true })
    } catch (err) {
      sendJson(res, { ok: false, error: err instanceof Error ? err.message : 'PLAYBACK_REPORT_FAILED' }, 502)
    }
    return true
  }

  // ---------- 创建歌单 ----------
  if (pn === '/api/playlist/create') {
    try {
      const info = await requireLogin(res, ctx, sendJson)
      if (!info) return true
      const cookie = getCookie(ctx, 'netease')
      const body = req.method === 'POST' ? await readRequestBody(req) : {}
      const name = String(body.name || url.searchParams.get('name') || '').trim()
      const privacy = String(body.privacy || url.searchParams.get('privacy') || '0')
      if (!name) {
        sendJson(res, { error: 'Missing playlist name' }, 400)
        return true
      }
      const r = await call('playlist_create', { name, privacy, cookie, timestamp: Date.now() })
      const rbody = asObj(r.body)
      const created = rbody.playlist || rbody.data || {}
      sendJson(res, { loggedIn: true, playlist: created, body: r.body || r })
    } catch (err) {
      console.error('[PlaylistCreate]', err)
      sendJson(res, { error: (err as Error).message }, 500)
    }
    return true
  }

  // ---------- 收藏歌曲到歌单 ----------
  if (pn === '/api/playlist/add-song') {
    try {
      const info = await requireLogin(res, ctx, sendJson)
      if (!info) return true
      const cookie = getCookie(ctx, 'netease')
      const body = req.method === 'POST' ? await readRequestBody(req) : {}
      const pid = body.pid || url.searchParams.get('pid')
      const id = body.id || body.ids || url.searchParams.get('id') || url.searchParams.get('ids')
      if (!pid || !id) {
        sendJson(res, { error: 'Missing playlist id or song id' }, 400)
        return true
      }
      const attempts: Array<Record<string, unknown>> = []
      let finalBody: unknown = null
      let finalCode = 0
      let finalMessage = ''
      let success = false

      const detail = await call('playlist_detail', { id: String(pid), s: 0, n: 0, cookie })
      const target = asObj(asObj(detail.body).playlist)
      if (String(asObj(target.creator).userId) !== String(info.userId) || target.subscribed === true || asNum(target.specialType) !== 0) {
        sendJson(res, { error: 'PLAYLIST_NOT_WRITABLE' }, 409)
        return true
      }
      // 归属检查期间切换账号后，不能再用旧账号发起写入。
      if (getCookie(ctx, 'netease') !== cookie) {
        sendJson(res, { error: 'ACCOUNT_CHANGED' }, 409)
        return true
      }
      if (res.destroyed) return true
      const primary = await call('playlist_tracks', { op: 'add', pid, tracks: String(id), cookie, timestamp: Date.now() })
      finalBody = primary.body || primary
      finalCode = normalizeApiCode(primary)
      finalMessage = normalizeApiMessage(primary)
      success = finalCode === 200 && !asObj(finalBody).error
      attempts.push({ api: 'playlist_tracks', code: finalCode, message: finalMessage, body: finalBody })

      if (!success && !isNeteaseRateLimited(primary) && !res.destroyed && getCookie(ctx, 'netease') === cookie && has('playlist_track_add')) {
        try {
          const fallback = await call('playlist_track_add', { pid, ids: String(id), cookie, timestamp: Date.now() })
          finalBody = fallback.body || fallback
          finalCode = normalizeApiCode(fallback)
          finalMessage = normalizeApiMessage(fallback)
          success = finalCode === 200 && !asObj(finalBody).error
          attempts.push({ api: 'playlist_track_add', code: finalCode, message: finalMessage, body: finalBody })
        } catch (fallbackErr) {
          const fe = asObj(fallbackErr)
          const errBody = fe.body || fe.response || {}
          finalBody = errBody
          finalCode = normalizeApiCode(errBody)
          finalMessage = normalizeApiMessage(errBody) || (fallbackErr as Error).message || ''
          attempts.push({ api: 'playlist_track_add', code: finalCode, message: finalMessage, body: errBody })
        }
      }

      if (!success) {
        sendJson(
          res,
          { loggedIn: true, pid, id, success: false, code: finalCode, error: finalMessage || 'PLAYLIST_ADD_FAILED', attempts },
          finalCode === 401 ? 401 : 409
        )
        return true
      }
      sendJson(res, { loggedIn: true, pid, id, success: true, code: finalCode, body: finalBody, attempts })
    } catch (err) {
      console.error('[PlaylistAddSong]', err)
      sendJson(res, { error: (err as Error).message }, 500)
    }
    return true
  }

  // ---------- 显式同步漫游曲目顺序，添加接口不保证保持输入顺序 ----------
  if (pn === '/api/playlist/order/update') {
    try {
      if (req.method !== 'POST') {
        sendJson(res, { error: 'METHOD_NOT_ALLOWED' }, 405)
        return true
      }
      const info = await requireLogin(res, ctx, sendJson)
      if (!info) return true
      const cookie = getCookie(ctx, 'netease')
      const body = await readRequestBody(req)
      const ids = Array.isArray(body.ids) ? body.ids.map(String) : []
      if (!body.pid || !ids.length || ids.some(id => !/^[1-9]\d*$/.test(id)) || new Set(ids).size !== ids.length) {
        sendJson(res, { error: 'INVALID_PLAYLIST_ORDER' }, 400)
        return true
      }
      const pid = String(body.pid)
      const detail = await call('playlist_detail', { id: pid, s: 0, n: 0, cookie, timestamp: Date.now() })
      const target = asObj(asObj(detail.body).playlist)
      if (String(asObj(target.creator).userId) !== String(info.userId) || target.subscribed === true || asNum(target.specialType) !== 0) {
        sendJson(res, { error: 'PLAYLIST_NOT_WRITABLE' }, 409)
        return true
      }
      const currentIds = asArr(target.trackIds).map(track => String(asObj(track).id))
      const currentSet = new Set(currentIds)
      if (currentIds.length !== ids.length || ids.some(id => !currentSet.has(id))) {
        sendJson(res, { error: 'PLAYLIST_CHANGED' }, 409)
        return true
      }
      if (getCookie(ctx, 'netease') !== cookie) {
        sendJson(res, { error: 'ACCOUNT_CHANGED' }, 409)
        return true
      }
      if (res.destroyed) return true
      const result = await call('song_order_update', { pid, ids: JSON.stringify(ids), cookie, timestamp: Date.now() })
      const code = normalizeApiCode(result)
      const success = code === 200 && !asObj(result.body).error
      sendJson(res, { success, code, ...(success ? {} : { error: normalizeApiMessage(result) || 'PLAYLIST_ORDER_FAILED' }) }, success ? 200 : (code === 401 ? 401 : 409))
    } catch (error) {
      sendJson(res, { error: (error as Error).message }, 500)
    }
    return true
  }

  // ---------- 更新歌单简介(漫游功能写"水印+日期+歌手名单"用) ----------
  if (pn === '/api/playlist/desc/update') {
    try {
      const info = await requireLogin(res, ctx, sendJson)
      if (!info) return true
      const cookie = getCookie(ctx, 'netease')
      const body = req.method === 'POST' ? await readRequestBody(req) : {}
      const id = body.id || url.searchParams.get('id')
      const desc = body.desc !== undefined ? String(body.desc) : (url.searchParams.get('desc') || '')
      if (!id) {
        sendJson(res, { error: 'Missing playlist id' }, 400)
        return true
      }
      const r = await call('playlist_desc_update', { id, desc, cookie, timestamp: Date.now() })
      const code = normalizeApiCode(r)
      const success = code === 200
      sendJson(res, { loggedIn: true, success, code, body: r.body || r }, success ? 200 : 409)
    } catch (err) {
      console.error('[PlaylistDescUpdate]', err)
      sendJson(res, { error: (err as Error).message }, 500)
    }
    return true
  }

  // ---------- 从歌单批量删除曲目(漫游功能"清空重塞"用) ----------
  if (pn === '/api/playlist/remove-songs') {
    try {
      const info = await requireLogin(res, ctx, sendJson)
      if (!info) return true
      const cookie = getCookie(ctx, 'netease')
      const body = req.method === 'POST' ? await readRequestBody(req) : {}
      const pid = body.pid || url.searchParams.get('pid')
      const ids = body.ids || url.searchParams.get('ids')
      if (!pid || !ids) {
        sendJson(res, { error: 'Missing playlist id or song ids' }, 400)
        return true
      }
      const r = await call('playlist_tracks', { op: 'del', pid, tracks: String(ids), cookie, timestamp: Date.now() })
      const code = normalizeApiCode(r)
      const success = code === 200 && !asObj(r.body || r).error
      sendJson(res, { loggedIn: true, pid, success, code, body: r.body || r }, success ? 200 : (code === 401 ? 401 : 409))
    } catch (err) {
      console.error('[PlaylistRemoveSongs]', err)
      sendJson(res, { error: (err as Error).message }, 500)
    }
    return true
  }

  // ---------- 歌词 ----------
  if (pn === '/api/lyric') {
    try {
      const id = url.searchParams.get('id')
      if (!id) {
        sendJson(res, { error: 'Missing song id', lyric: '' }, 400)
        return true
      }
      const cookie = url.searchParams.get('guest') === '1' ? '' : getCookie(ctx, 'netease')
      let body: Record<string, unknown> = {}
      let source = 'lyric'
      try {
        if (has('lyric_new')) {
          const nr = await call('lyric_new', { id, cookie, timestamp: Date.now() })
          if (isNeteaseRateLimited(nr)) throw nr
          body = asObj(nr.body)
          source = 'lyric_new'
        }
      } catch (errNew) {
        if (isNeteaseRateLimited(errNew)) throw new Error('网易云请求受限，请稍后再试')
        console.warn('[LyricNew]', (errNew as Error).message)
      }
      if (!(asObj(body.lrc).lyric || asObj(body.yrc).lyric)) {
        const r = await call('lyric', { id, cookie, timestamp: Date.now() })
        body = asObj(r.body) || body
        source = 'lyric'
      }
      sendJson(res, {
        lyric: asStr(asObj(body.lrc).lyric),
        tlyric: asStr(asObj(body.tlyric).lyric),
        romalrc: asStr(asObj(body.romalrc).lyric),
        yromalrc: asStr(asObj(body.yromalrc).lyric),
        yrc: asStr(asObj(body.yrc).lyric),
        // 平台对纯音乐的标记；歌词正文通常只剩「纯音乐，请欣赏」占位。
        pureMusic: body.pureMusic === true,
        source,
      })
    } catch (err) {
      console.error('[Lyric]', err)
      sendJson(res, { error: (err as Error).message, lyric: '' }, 500)
    }
    return true
  }

  // ---------- 封面图片代理（解决跨域采样限制） ----------
  if (pn === '/proxy/cover') {
    const request = abortOnResponseClose(res)
    try {
      const targetUrl = url.searchParams.get('url')
      if (!targetUrl || !isSafeUpstreamUrl(targetUrl)) {
        res.writeHead(400)
        res.end(targetUrl ? 'Invalid url param' : 'Missing url param')
        return true
      }
      const r = await fetchCover(targetUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; SimpleMusic)' },
        signal: request.signal,
      })
      if (!r.ok) {
        res.writeHead(r.status)
        res.end(`Upstream error: ${r.status}`)
        return true
      }
      const contentType = r.headers.get('content-type') || 'image/jpeg'
      const buffer = Buffer.from(await r.arrayBuffer())
      res.writeHead(200, {
        'Content-Type': contentType,
        'Cache-Control': 'public, max-age=86400',
        'Access-Control-Allow-Origin': '*',
      })
      res.end(buffer)
    } catch (err) {
      if (!res.destroyed) {
        res.writeHead(500)
        res.end((err as Error).message)
      }
    } finally {
      request.cleanup()
    }
    return true
  }

  // ---------- 歌曲评论 ----------
  if (pn === '/api/song/comments') {
    try {
      const id = url.searchParams.get('id')
      const limit = Math.max(6, Math.min(50, parseInt(url.searchParams.get('limit') || '20', 10) || 20))
      const offset = Math.max(0, parseInt(url.searchParams.get('offset') || '0', 10) || 0)
      if (!id || !/^[1-9]\d*$/.test(id)) {
        sendJson(res, { error: 'Missing song id', comments: [] }, 400)
        return true
      }
      const cookie = getCookie(ctx, 'netease')
      const r = await call('comment_music', { id, limit, offset, cookie, timestamp: Date.now() })
      const body = asObj(r.body)
      if (r.status !== 200 || asNum(body.code) !== 200 || !Array.isArray(body.comments)) {
        throw new Error('NETEASE_SONG_COMMENTS_FAILED')
      }
      const mapComments = (raw: unknown) => asArr(raw)
        .map((item) => {
          const c = asObj(item)
          const user = asObj(c.user)
          return {
            id: c.commentId,
            content: asStr(c.content),
            likedCount: asNum(c.likedCount),
            time: asNum(c.time),
            user: c.user ? { id: user.userId, nickname: asStr(user.nickname), avatar: asStr(user.avatarUrl) } : null,
          }
        })
        .filter((c) => c.content)
      const comments = mapComments(body.comments)
      const hotComments = offset === 0 ? mapComments(body.hotComments) : []
      const total = typeof body.total === 'number' && Number.isSafeInteger(body.total) && body.total >= 0 ? body.total : null
      const hasMore = body.comments.length > 0 && body.more !== false
        && (body.more === true || (total === null ? body.comments.length >= limit : offset + limit < total))
      sendJson(res, { id, total, comments, hotComments, nextOffset: hasMore ? offset + limit : undefined, hot: hotComments.length > 0 })
    } catch (err) {
      console.error('[SongComments]', err)
      sendJson(res, { error: 'NETEASE_SONG_COMMENTS_FAILED', comments: [], hotComments: [], total: null }, 502)
    }
    return true
  }

  // ---------- 歌手主页 / 热门歌曲 ----------
  if (pn === '/api/artist/detail') {
    try {
      const id = url.searchParams.get('id')
      const limit = Math.max(10, Math.min(80, parseInt(url.searchParams.get('limit') || '30', 10) || 30))
      if (!id) {
        sendJson(res, { error: 'Missing artist id', songs: [] }, 400)
        return true
      }
      const cookie = getCookie(ctx, 'netease')
      let detailBody: Record<string, unknown> = {}
      try {
        const detail = await call('artist_detail', { id, cookie, timestamp: Date.now() })
        detailBody = asObj(detail.body)
      } catch (e) {
        console.warn('[ArtistDetail] detail failed:', (e as Error).message)
      }
      let rawSongs: unknown[] = []
      try {
        const list = await call('artist_songs', { id, order: 'hot', limit, offset: 0, cookie, timestamp: Date.now() })
        const b = asObj(list.body)
        rawSongs = Array.isArray(b.songs) ? b.songs : asArr(asObj(b.data).songs)
      } catch (e) {
        console.warn('[ArtistSongs] hot failed:', (e as Error).message)
      }
      if (!rawSongs.length) {
        const top = await call('artist_top_song', { id, cookie, timestamp: Date.now() })
        rawSongs = asArr(asObj(top.body).songs)
      }
      const data = asObj(detailBody.data)
      const artist = asObj(detailBody.artist || data.artist || data)
      const songs = rawSongs
        .map(mapSongRecord)
        .filter((s) => s.id)
        .slice(0, limit)
      sendJson(res, {
        id,
        artist: {
          id: artist.id || id,
          name: asStr(artist.name || artist.artistName),
          avatar: asStr(artist.avatar || artist.cover || artist.picUrl || artist.img1v1Url),
          brief: asStr(artist.briefDesc || artist.description || artist.desc),
          musicSize: asNum(artist.musicSize || artist.songSize),
          albumSize: asNum(artist.albumSize),
        },
        songs,
        body: detailBody,
      })
    } catch (err) {
      console.error('[ArtistDetail]', err)
      sendJson(res, { error: (err as Error).message, songs: [] }, 500)
    }
    return true
  }

  // ---------- 按 id 批量补曲目详情(歌单懒加载窗口用) ----------
  if (pn === '/api/song/detail') {
    try {
      const ids = (url.searchParams.get('ids') || '')
        .split(',')
        .map((s) => s.trim())
        .filter((s) => /^\d+$/.test(s))
        .slice(0, 200)
      if (!ids.length) {
        sendJson(res, { error: 'Missing ids', tracks: [] }, 400)
        return true
      }
      const cookie = getCookie(ctx, 'netease')
      const detail = await call('song_detail', { ids: ids.join(','), cookie, timestamp: Date.now() })
      const songs = asArr(asObj(detail.body).songs).map(mapSongRecord).filter((t) => t.id)
      // song_detail 不保证返回顺序,按请求 ids 顺序重排
      const byId = new Map(songs.map((t) => [String(t.id), t]))
      const tracks = ids.map((id) => byId.get(id)).filter(Boolean)
      sendJson(res, { tracks })
    } catch (err) {
      console.error('[SongDetail]', err)
      sendJson(res, { error: (err as Error).message, tracks: [] }, 500)
    }
    return true
  }

  // ---------- 轻量检查歌单曲目更新时间与顺序；不请求歌曲详情 ----------
  if (pn === '/api/playlist/revision') {
    const id = url.searchParams.get('id')
    if (!id) {
      sendJson(res, { error: 'Missing playlist id' }, 400)
      return true
    }
    try {
      const detail = await call('playlist_detail', { id, s: 0, n: 0, cookie: getCookie(ctx, 'netease'), timestamp: Date.now() })
      const pl = asObj(asObj(detail.body).playlist)
      if (!pl.id || !Array.isArray(pl.trackIds)) throw new Error('INVALID_PLAYLIST_DETAIL')
      const trackIds = asArr(pl.trackIds).map((track) => asStr(asObj(track).id)).filter(Boolean)
      const updatedAt = asNum(pl.trackUpdateTime)
      sendJson(res, { updatedAt: updatedAt > 0 ? updatedAt : null, trackIds })
    } catch (err) {
      sendJson(res, { error: (err as Error).message }, isUpstreamNotFoundError(err) ? 404 : 500)
    }
    return true
  }

  // ---------- 歌单曲目详情:全量 trackIds + 前 100 首详情(懒加载骨架) ----------
  if (pn === '/api/playlist/tracks') {
    try {
      const id = url.searchParams.get('id')
      if (!id) {
        sendJson(res, { error: 'Missing playlist id', trackIds: [], tracks: [] }, 400)
        return true
      }
      const cookie = getCookie(ctx, 'netease')
      let playlistMeta: { id: unknown; name: string; cover: string; trackCount: number; description: string; creator: string; playCount: number; trackUpdateTime: number | null } = {
        id,
        name: '',
        cover: '',
        trackCount: 0,
        description: '',
        creator: '',
        playCount: 0,
        trackUpdateTime: null,
      }
      let trackIds: string[] = []
      let tracks: ReturnType<typeof mapSongRecord>[] = []
      let upstreamError: string | null = null
      let detailLoaded = false
      // playlist_detail 的原始错误对象:用于区分"歌单查无"(404 给调用方清缓存/新建)
      // 与"上游瞬时故障"(500 给调用方抛错展示),避免网络抖动被误判成歌单被删
      let detailErr: unknown = null

      // 1) playlist_detail:meta + 完整 trackIds(快,不受 500 限制)
      if (has('playlist_detail')) {
        try {
          const detail = await call('playlist_detail', { id, s: 0, n: 0, cookie, timestamp: Date.now() })
          const pl = asObj(asObj(detail.body).playlist)
          playlistMeta = {
            id: pl.id || id,
            name: asStr(pl.name),
            cover: asStr(pl.coverImgUrl),
            trackCount: asNum(pl.trackCount),
            description: asStr(pl.description),
            creator: asStr(asObj(pl.creator).nickname),
            playCount: asNum(pl.playCount),
            trackUpdateTime: asNum(pl.trackUpdateTime) || null,
          }
          trackIds = asArr(pl.trackIds)
            .map((t) => asStr(asObj(t).id))
            .filter(Boolean)
          detailLoaded = Array.isArray(pl.trackIds)
        } catch (err) {
          detailErr = err
          upstreamError = (err as Error).message
          console.warn('[PlaylistTracks] playlist_detail failed:', (err as Error).message)
        }
      }

      // 2) song_detail 补前缀详情(默认 100 首;界面首屏可传 head 只取少量先展示)
      if (trackIds.length && has('song_detail')) {
        try {
          const headSize = Math.max(1, Math.min(100, Number(url.searchParams.get('head')) || 100))
          const head = trackIds.slice(0, headSize)
          const detail = await call('song_detail', { ids: head.join(','), cookie, timestamp: Date.now() })
          const songs = asArr(asObj(detail.body).songs).map(mapSongRecord).filter((t) => t.id)
          const byId = new Map(songs.map((t) => [String(t.id), t]))
          tracks = head.map((tid) => byId.get(tid)).filter((t): t is ReturnType<typeof mapSongRecord> => !!t)
        } catch (err) {
          upstreamError = (err as Error).message
          console.warn('[PlaylistTracks] song_detail failed:', (err as Error).message)
        }
      }

      // 3) fallback:playlist_track_all 旧逻辑(limit 500),trackIds 从结果推导
      if (!tracks.length && (!detailLoaded || trackIds.length > 0) && has('playlist_track_all')) {
        try {
          const all = await call('playlist_track_all', { id, limit: 500, offset: 0, cookie, timestamp: Date.now() })
          const ab = asObj(all.body)
          const rawTracks = Array.isArray(ab.songs) ? ab.songs : asArr(ab.tracks)
          tracks = rawTracks.map(mapSongRecord).filter((t) => t.id)
        } catch (err) {
          upstreamError = (err as Error).message
          console.warn('[PlaylistTracks] playlist_track_all fallback failed:', (err as Error).message)
        }
      }

      // 三路上游全部失败:歌单真不存在返回 404(调用方按"被删"处理),其余故障返回 500(调用方抛错)
      if (!trackIds.length && !tracks.length && upstreamError) {
        if (detailErr && isUpstreamNotFoundError(detailErr)) {
          sendJson(res, { error: 'PLAYLIST_NOT_FOUND', playlist: playlistMeta, trackIds: [], tracks: [] }, 404)
        } else {
          sendJson(res, { error: upstreamError, playlist: playlistMeta, trackIds: [], tracks: [] }, 500)
        }
        return true
      }

      if (!trackIds.length && tracks.length) {
        // trackIds 从 tracks 推导(fallback 路径,≤500):trackCount 同步对齐,避免与 detail 残留值矛盾
        trackIds = tracks.map((t) => asStr(t.id))
        playlistMeta.trackCount = trackIds.length
      } else if (!playlistMeta.trackCount) {
        playlistMeta.trackCount = trackIds.length
      }
      sendJson(res, { playlist: playlistMeta, trackIds, tracks })
    } catch (err) {
      console.error('[PlaylistTracks]', err)
      sendJson(res, { error: (err as Error).message, trackIds: [], tracks: [] }, 500)
    }
    return true
  }

  // ---------- 封面代理 (带 CORS 头, 给 canvas 提取像素用) ----------
  if (pn === '/api/cover') {
    const request = abortOnResponseClose(res)
    try {
      const coverUrl = url.searchParams.get('url')
      if (!coverUrl || !isSafeUpstreamUrl(coverUrl)) {
        res.writeHead(400, { 'Access-Control-Allow-Origin': '*' })
        res.end('Invalid cover url')
        return true
      }
      const resp = await fetchCover(coverUrl, {
        headers: { 'User-Agent': UA, Referer: 'https://music.163.com/' }, signal: request.signal,
      })
      const ct = resp.headers.get('content-type') || 'image/jpeg'
      const cl = resp.headers.get('content-length')
      const hdr: Record<string, string> = {
        'Content-Type': ct,
        'Access-Control-Allow-Origin': '*',
        'Cross-Origin-Resource-Policy': 'cross-origin',
        // 失败响应不能缓存，否则恢复后仍会一直显示不出来
        'Cache-Control': resp.ok ? 'public, max-age=86400' : 'no-store',
      }
      if (cl) hdr['Content-Length'] = cl
      res.writeHead(resp.status, hdr)
      const reader = resp.body?.getReader()
      if (reader) await pipeReaderToResponse(reader, res)
      res.end()
    } catch (err) {
      if (!request.signal.aborted) console.error('[Cover]', err)
      if (!res.destroyed) {
        if (res.headersSent) res.destroy()
        else {
          res.writeHead(500)
          res.end()
        }
      }
    } finally {
      request.cleanup()
    }
    return true
  }

  // ---------- 音频代理 (支持 Range + 磁盘缓存) ----------
  if (pn === '/api/audio') {
    const request = abortOnResponseClose(res)
    let writer: Awaited<ReturnType<typeof openAudioCacheWriter>> = null
    try {
      const audioUrl = url.searchParams.get('url')
      // 不校验就 fetch 等于开放代理:调用方能借它读回环/内网服务(SSRF)。
      // 上游只可能是音乐平台 CDN,限定 http(s) 且非本机/内网。
      if (!audioUrl || !isSafeUpstreamUrl(audioUrl)) {
        res.writeHead(400)
        res.end(audioUrl ? 'Invalid url' : 'Missing url')
        return true
      }
      const cacheKey = url.searchParams.get('cacheKey') || ''
      const range = String(req.headers.range || '')
      const originSource = url.searchParams.get('originSource')
      const originId = url.searchParams.get('originId') || ''
      const resolvedSource = url.searchParams.get('resolvedSource')
      const resolvedId = url.searchParams.get('resolvedId') || ''
      const quality = url.searchParams.get('quality') || ''
      const cacheContext: AudioCacheContext | undefined =
        (originSource === 'netease' || originSource === 'qq' || originSource === 'kugou')
        && (resolvedSource === 'netease' || resolvedSource === 'qq' || resolvedSource === 'kugou')
        && originId && resolvedId && quality
          ? {
              origin: { source: originSource, id: originId },
              resolved: { source: resolvedSource, id: resolvedId },
              quality,
              contentType: audioContentTypeForUrl(audioUrl, null),
            }
          : undefined

      // 命中磁盘缓存:本地文件直接服务(含 Range),不走上游
      if (cacheKey) {
        const hit = await findCachedAudio(ctx.userDataDir, cacheKey, cacheContext, true)
        if (request.signal.aborted) {
          hit?.release?.()
          return true
        }
        if (hit) {
          serveFileWithRange(res, hit.path, hit.size, range, audioContentTypeForUrl(audioUrl, null), hit.release)
          return true
        }
      }

      const hdr = audioProxyHeadersFor(audioUrl, range)
      const up = await fetchSafeUpstream(audioUrl, { headers: hdr, signal: request.signal })
      const out: Record<string, string> = {
        'Content-Type': audioContentTypeForUrl(audioUrl, up.headers.get('content-type')),
        'Access-Control-Allow-Origin': '*',
        'Accept-Ranges': 'bytes',
        // 音频落盘由 audio-cache 负责,禁止 Chromium 磁盘缓存再存一份
        'Cache-Control': 'no-store',
      }
      const cl = up.headers.get('content-length')
      if (cl) out['Content-Length'] = cl
      const cr = up.headers.get('content-range')
      if (cr) out['Content-Range'] = cr
      // 只有"从 0 起且上游覆盖完整文件"的整流才落盘;中段 Range(拖进度条)只透传
      writer =
        cacheKey && up.ok && isFullStreamRequest(range) && coversWholeFile(up.status, cr)
          ? await openAudioCacheWriter(ctx.userDataDir, cacheKey, cacheContext
            ? { ...cacheContext, contentType: out['Content-Type'] }
            : undefined)
          : null
      request.signal.throwIfAborted()
      res.writeHead(up.status, out)
      const reader = up.body?.getReader()
      if (reader) {
        const activeWriter = writer
        const completed = await pipeReaderToResponse(reader, res, activeWriter ? (c) => activeWriter.write(c) : undefined)
        if (writer) {
          if (completed) await writer.commit()
          else writer.abort()
        }
      } else {
        writer?.abort()
      }
      res.end()
    } catch (err) {
      if (!request.signal.aborted) console.error('[Audio]', err)
      if (res.headersSent) res.destroy()
      else if (!res.destroyed) {
        res.writeHead(500)
        res.end()
      }
    } finally {
      writer?.abort()
      request.cleanup()
    }
    return true
  }

  return false
}
