import type { RouteHandler } from '../types'
import { readBody, sendJson } from '../lib/http'
import { getCookie, setCookie, clearCookie } from '../lib/cookie'
import { playbackAccountToken, validListeningSeconds } from '../lib/playback-account'
import { reportQQPlayback } from '../lib/qq-playback-report'
import { checkQQQr, createQQQr, type QQQrType } from '../lib/qq-qr-login'
import {
  isQQNumericPlaylistId,
  handleQQSearch,
  handleQQSearchHotkeys,
  handleQQSimilarSongs,
  handleQQRelatedPlaylists,
  parseQQRelatedId,
  handleQQSongUrl,
  handleQQSongQualities,
  handleQQLyric,
  getQQLoginInfo,
  handleQQUserPlaylists,
  handleQQUserAlbums,
  handleQQLikedPlaylist,
  handleQQRadarSong,
  handleQQRecommendFeed,
  handleQQRecommendSongs,
  handleQQPlaylistTracks,
  handleQQPlaylistPage,
  handleQQToplistPreview,
  handleQQToplists,
  handleQQArtistDetail,
  handleQQArtistSimilar,
  handleQQArtistSearch,
  handleQQArtistSongs,
  handleQQArtistAlbums,
  handleQQAlbumDetail,
  handleQQAlbumSongs,
  handleQQSongComments,
  normalizeQQCookieInput,
  parseCookieString,
  qqCookieUin,
  qqCookieMusicKey,
  computeSavedQQCookie,
  qqAuthErrorStatus,
  isQQLikedPlaylistReference,
  isQQToplistReference,
  QQ_LIKED_PLAYLIST_ID,
  QQ_TOPLIST_PREFIX,
} from '../lib/qq-client'

/**
 * 读取请求体并解析为对象。忠实移植原 server.js 的 readRequestBody：
 * 先按 JSON 解析，失败则回退为 application/x-www-form-urlencoded。
 */
async function readRequestObject(req: Parameters<RouteHandler>[0]): Promise<Record<string, unknown>> {
  const raw = await readBody(req)
  if (!raw) return {}
  try {
    return JSON.parse(raw) as Record<string, unknown>
  } catch {
    const params = new URLSearchParams(raw)
    const out: Record<string, unknown> = {}
    params.forEach((v, k) => {
      out[k] = v
    })
    return out
  }
}

/**
 * QQ 音乐相关端点。返回 true 表示已处理，false 表示未命中。
 * 移植自参考项目 server.js 调度器（第 3426~3558 行）。
 */
export const qqRoutes: RouteHandler = async (req, res, url, ctx) => {
  const pn = url.pathname

  if (pn === '/api/qq/playback/session') {
    res.setHeader('Cache-Control', 'no-store')
    sendJson(res, { accountToken: playbackAccountToken(getCookie(ctx, 'qq')) })
    return true
  }

  if (pn === '/api/qq/scrobble') {
    if (req.method !== 'POST') {
      sendJson(res, { ok: false, error: 'METHOD_NOT_ALLOWED' }, 405)
      return true
    }
    try {
      const body = await readRequestObject(req)
      const cookie = getCookie(ctx, 'qq')
      if (!cookie) { sendJson(res, { ok: false }); return true }
      if (body.accountToken !== playbackAccountToken(cookie)) {
        sendJson(res, { ok: false, error: 'ACCOUNT_CHANGED' }, 409)
        return true
      }
      const id = String(body.id ?? '')
      const seconds = validListeningSeconds(body.time)
      if (!/^[a-zA-Z0-9]{1,64}$/.test(id) || !seconds) {
        sendJson(res, { ok: false, error: 'INVALID_PLAYBACK_REPORT' }, 400)
        return true
      }
      await reportQQPlayback(cookie, id, body.songId, seconds, () => cookie === getCookie(ctx, 'qq'))
      // 官网此通道只返回收集响应，无法据此确认账号统计已更新。
      sendJson(res, { ok: true, status: 'submitted' })
    } catch {
      sendJson(res, { ok: false, error: 'PLAYBACK_REPORT_FAILED' }, 502)
    }
    return true
  }

  if (pn === '/api/qq/song/similar' || pn === '/api/qq/song/related-playlists') {
    const similar = pn.endsWith('/similar')
    const empty = similar ? { songs: [] } : { playlists: [], hasMore: false }
    const songId = parseQQRelatedId(url.searchParams.get('songid'))
    const previous = url.searchParams.get('previousIds') || ''
    const previousIds = previous ? previous.split(',').map(parseQQRelatedId) : []
    if (songId === null || (!similar && (previousIds.length > 30 || previousIds.includes(null)))) {
      sendJson(res, { provider: 'qq', error: 'INVALID_QQ_RELATED_IDS', ...empty }, 400)
      return true
    }
    try {
      const data = similar
        ? { songs: await handleQQSimilarSongs(songId) }
        : await handleQQRelatedPlaylists(songId, previousIds as number[])
      sendJson(res, { provider: 'qq', ...data })
    } catch (err) {
      console.error('[QQRelatedContent]', err)
      sendJson(res, { provider: 'qq', error: 'QQ_RELATED_CONTENT_FAILED', ...empty }, 502)
    }
    return true
  }

  if (pn === '/api/qq/search/hotkeys') {
    try {
      sendJson(res, { provider: 'qq', keywords: await handleQQSearchHotkeys() })
    } catch (err) {
      console.error('[QQSearchHotkeys]', err)
      sendJson(res, { provider: 'qq', error: 'QQ_SEARCH_HOTKEYS_FAILED', keywords: [] }, 502)
    }
    return true
  }

  if (pn === '/api/qq/search') {
    try {
      const kw = url.searchParams.get('keywords') || ''
      const limit = Math.max(4, Math.min(20, parseInt(url.searchParams.get('limit') || '8', 10) || 8))
      // guest=1：独立歌词来源的游客查询，显式不带账号 Cookie。
      const songs = await handleQQSearch(url.searchParams.get('guest') === '1' ? '' : getCookie(ctx, 'qq'), kw, limit,
        url.searchParams.get('type') === 'lyric' ? 'lyric' : 'song')
      sendJson(res, { provider: 'qq', songs })
    } catch (err) {
      console.error('[QQSearch]', err)
      sendJson(res, { provider: 'qq', error: (err as Error).message, songs: [] }, 500)
    }
    return true
  }

  if (pn === '/api/qq/search/artists') {
    try {
      const kw = url.searchParams.get('keywords') || ''
      const limit = Math.max(1, Math.min(10, parseInt(url.searchParams.get('limit') || '5', 10) || 5))
      const artists = await handleQQArtistSearch(getCookie(ctx, 'qq'), kw, limit)
      sendJson(res, { provider: 'qq', artists })
    } catch (err) {
      console.error('[QQArtistSearch]', err)
      sendJson(res, { provider: 'qq', error: (err as Error).message, artists: [] }, 500)
    }
    return true
  }

  if (pn === '/api/qq/song/url') {
    try {
      const mid = url.searchParams.get('mid') || url.searchParams.get('id') || ''
      const mediaMid = url.searchParams.get('mediaMid') || url.searchParams.get('media_mid') || ''
      const quality = url.searchParams.get('quality') || ''
      const fee = url.searchParams.get('fee') || ''
      const info = await handleQQSongUrl(getCookie(ctx, 'qq'), mid, mediaMid, quality, fee)
      sendJson(res, info)
    } catch (err) {
      console.error('[QQSongUrl]', err)
      sendJson(res, { provider: 'qq', url: '', playable: false, error: (err as Error).message }, 500)
    }
    return true
  }

  if (pn === '/api/qq/song/qualities') {
    try {
      const mid = url.searchParams.get('mid') || url.searchParams.get('id') || ''
      const mediaMid = url.searchParams.get('mediaMid') || url.searchParams.get('media_mid') || ''
      const info = await handleQQSongQualities(getCookie(ctx, 'qq'), mid, mediaMid)
      sendJson(res, info)
    } catch (err) {
      console.error('[QQSongQualities]', err)
      sendJson(res, { qualities: [], error: (err as Error).message }, 500)
    }
    return true
  }

  if (pn === '/api/qq/lyric') {
    try {
      const mid = url.searchParams.get('mid') || url.searchParams.get('songmid') || ''
      const id = url.searchParams.get('id') || url.searchParams.get('qqId') || ''
      if (!mid && !id) {
        sendJson(res, { provider: 'qq', error: 'Missing QQ song mid or id', lyric: '' }, 400)
        return true
      }
      const cookie = url.searchParams.get('guest') === '1' ? '' : getCookie(ctx, 'qq')
      const data = await handleQQLyric(cookie, mid, id, url.searchParams.get('words') === '1')
      sendJson(res, data)
    } catch (err) {
      console.error('[QQLyric]', err)
      sendJson(res, { provider: 'qq', error: (err as Error).message, lyric: '' }, 500)
    }
    return true
  }

  // ---------- 应用内扫码登录（QQ / 微信） ----------
  // 成功时把与网页登录窗同格式的 Cookie 交还渲染层，由宿主走 /api/qq/login/cookie 完成账号切换。
  if (pn === '/api/qq/login/qr' || pn === '/api/qq/login/qr/check') {
    const type: QQQrType = url.searchParams.get('type') === 'wx' ? 'wx' : 'qq'
    try {
      if (pn === '/api/qq/login/qr') {
        if (req.method !== 'POST') {
          sendJson(res, { error: 'METHOD_NOT_ALLOWED' }, 405)
          return true
        }
        sendJson(res, await createQQQr(type))
        return true
      }
      const key = String(url.searchParams.get('key') ?? '')
      const last = String(url.searchParams.get('last') ?? '')
      // key 会进上游 Cookie/查询串：只收 qrsig / uuid 的字符集。
      if (!/^[A-Za-z0-9_*-]{8,128}$/.test(key) || !/^\d{0,3}$/.test(last)) {
        sendJson(res, { error: 'INVALID_PARAMS' }, 400)
        return true
      }
      sendJson(res, await checkQQQr(type, key, last))
    } catch (err) {
      console.warn('[QQQrLogin]', type, (err as Error).message)
      sendJson(res, { status: 'failed', error: (err as Error).message }, 502)
    }
    return true
  }

  if (pn === '/api/qq/login/status') {
    try {
      const info = await getQQLoginInfo(getCookie(ctx, 'qq'))
      sendJson(res, info)
    } catch (err) {
      console.error('[QQLoginStatus]', err)
      sendJson(res, { provider: 'qq', loggedIn: false, error: (err as Error).message }, 500)
    }
    return true
  }

  if (pn === '/api/qq/login/cookie') {
    try {
      const body = await readRequestObject(req)
      const raw = String(body.cookie || body.data || body.text || '')
      const normalized = normalizeQQCookieInput(raw)
      const obj = parseCookieString(normalized)
      if (!qqCookieUin(obj) || !qqCookieMusicKey(obj)) {
        sendJson(
          res,
          {
            provider: 'qq',
            loggedIn: false,
            error: 'INVALID_QQ_COOKIE',
            message: 'QQ cookie 缺少 uin 或有效登录票据',
          },
          400
        )
        return true
      }
      // 移植自原 saveQQCookie(normalized)：规范化后写入，空值则清除。
      const saved = computeSavedQQCookie(normalized)
      if (saved) setCookie(ctx, 'qq', saved)
      else clearCookie(ctx, 'qq')
      const info = await getQQLoginInfo(getCookie(ctx, 'qq'))
      sendJson(res, { ...info, saved: true })
    } catch (err) {
      console.error('[QQLoginCookie]', err)
      sendJson(res, { provider: 'qq', loggedIn: false, error: (err as Error).message }, 500)
    }
    return true
  }

  if (pn === '/api/qq/logout') {
    // 移植自原 saveQQCookie('')：清除 cookie。
    clearCookie(ctx, 'qq')
    sendJson(res, { provider: 'qq', ok: true, loggedIn: false })
    return true
  }

  if (pn === '/api/qq/user/playlists') {
    try {
      const data = await handleQQUserPlaylists(getCookie(ctx, 'qq'))
      sendJson(res, data)
    } catch (err) {
      console.error('[QQUserPlaylists]', err)
      sendJson(res, { provider: 'qq', loggedIn: false, error: (err as Error).message, playlists: [] }, 500)
    }
    return true
  }

  if (pn === '/api/qq/user/albums') {
    try {
      const data = await handleQQUserAlbums(getCookie(ctx, 'qq'))
      sendJson(res, data)
    } catch (err) {
      console.error('[QQUserAlbums]', err)
      sendJson(res, { provider: 'qq', loggedIn: false, error: (err as Error).message, albums: [] }, 500)
    }
    return true
  }

  if (pn === '/api/qq/liked/playlist') {
    try {
      const data = await handleQQLikedPlaylist(getCookie(ctx, 'qq'))
      sendJson(res, data, data.loggedIn === false ? 401 : 200)
    } catch (err) {
      console.error('[QQLikedPlaylist]', err)
      const status = qqAuthErrorStatus(err)
      sendJson(
        res,
        { provider: 'qq', loggedIn: false, error: status ? 'AUTH_EXPIRED' : (err as Error).message, playlist: null },
        status ?? 500
      )
    }
    return true
  }

  if (pn === '/api/qq/radar') {
    try {
      const data = await handleQQRadarSong(getCookie(ctx, 'qq'))
      sendJson(res, data)
    } catch (err) {
      console.error('[QQRadar]', err)
      sendJson(res, { provider: 'qq', error: (err as Error).message, playlist: null, tracks: [] }, 500)
    }
    return true
  }

  if (pn === '/api/qq/recommend/playlists') {
    try {
      const page = Math.max(0, parseInt(url.searchParams.get('page') || '0', 10) || 0)
      const data = await handleQQRecommendFeed(getCookie(ctx, 'qq'), page)
      sendJson(res, data)
    } catch (err) {
      console.error('[QQRecommendFeed]', err)
      sendJson(res, { provider: 'qq', error: (err as Error).message, playlists: [] }, 500)
    }
    return true
  }

  if (pn === '/api/qq/recommend/songs') {
    try {
      const data = await handleQQRecommendSongs(getCookie(ctx, 'qq'))
      sendJson(res, data)
    } catch (err) {
      console.error('[QQRecommendSongs]', err)
      sendJson(res, { provider: 'qq', error: (err as Error).message, songs: [] }, 500)
    }
    return true
  }

  if (pn === '/api/qq/toplist') {
    try {
      const data = await handleQQToplists(getCookie(ctx, 'qq'))
      sendJson(res, data)
    } catch (err) {
      console.error('[QQToplists]', err)
      sendJson(res, { provider: 'qq', error: (err as Error).message, groups: [] }, 500)
    }
    return true
  }

  if (pn === '/api/qq/toplist/preview') {
    try {
      const id = url.searchParams.get('id') || ''
      if (!isQQToplistReference(id)) {
        sendJson(res, { provider: 'qq', error: 'INVALID_QQ_TOPLIST_ID', preview: [] }, 400)
        return true
      }
      const data = await handleQQToplistPreview(getCookie(ctx, 'qq'), id)
      sendJson(res, data)
    } catch (err) {
      console.error('[QQToplistPreview]', err)
      sendJson(res, { provider: 'qq', error: (err as Error).message, preview: [] }, 500)
    }
    return true
  }

  if (pn === '/api/qq/playlist/tracks' || pn === '/api/qq/playlist/page') {
    try {
      const id = url.searchParams.get('id') || url.searchParams.get('disstid') || ''
      const invalidLikedId = id.startsWith('qq-liked:') && !isQQLikedPlaylistReference(id)
      const invalidToplistId = id.startsWith(QQ_TOPLIST_PREFIX) && !isQQToplistReference(id)
      const invalidPlaylistId = !isQQLikedPlaylistReference(id) && !isQQToplistReference(id) && !isQQNumericPlaylistId(id)
      if (!id || invalidLikedId || invalidToplistId || invalidPlaylistId) {
        sendJson(res, {
          provider: 'qq',
          error: invalidLikedId
            ? 'INVALID_QQ_LIKED_PLAYLIST_ID'
            : invalidToplistId ? 'INVALID_QQ_TOPLIST_ID' : id ? 'INVALID_QQ_PLAYLIST_ID' : 'Missing QQ playlist id',
          trackIds: [],
          tracks: [],
        }, 400)
        return true
      }
      const data = pn === '/api/qq/playlist/page'
        ? await handleQQPlaylistPage(getCookie(ctx, 'qq'), id, Number(url.searchParams.get('offset')), Number(url.searchParams.get('limit')))
        : await handleQQPlaylistTracks(getCookie(ctx, 'qq'), id)
      sendJson(res, data, id === QQ_LIKED_PLAYLIST_ID && data.loggedIn === false ? 401 : 200)
    } catch (err) {
      console.error('[QQPlaylistTracks]', err)
      const status = qqAuthErrorStatus(err)
      sendJson(
        res,
        { provider: 'qq', loggedIn: false, error: status ? 'AUTH_EXPIRED' : (err as Error).message, trackIds: [], tracks: [] },
        status ?? 500
      )
    }
    return true
  }

  if (pn === '/api/qq/artist/detail') {
    try {
      const mid = url.searchParams.get('mid') || url.searchParams.get('singermid') || ''
      const limit = Math.max(10, Math.min(80, parseInt(url.searchParams.get('limit') || '36', 10) || 36))
      if (!mid) {
        sendJson(res, { provider: 'qq', error: 'MISSING_SINGER_MID', artist: null, songs: [] }, 400)
        return true
      }
      const data = await handleQQArtistDetail(getCookie(ctx, 'qq'), mid, limit)
      sendJson(res, data)
    } catch (err) {
      console.error('[QQArtistDetail]', err)
      sendJson(res, { provider: 'qq', error: (err as Error).message, artist: null, songs: [] }, 500)
    }
    return true
  }

  if (pn === '/api/qq/artist/similar') {
    try {
      const mid = (url.searchParams.get('mid') || url.searchParams.get('singermid') || '').trim()
      const limit = Math.max(1, Math.min(30, parseInt(url.searchParams.get('limit') || '10', 10) || 10))
      if (!mid) {
        sendJson(res, { provider: 'qq', error: 'MISSING_SINGER_MID', artists: [] }, 400)
        return true
      }
      const data = await handleQQArtistSimilar(getCookie(ctx, 'qq'), mid, limit)
      sendJson(res, data)
    } catch (err) {
      console.error('[QQArtistSimilar]', err)
      const status = qqAuthErrorStatus(err)
      sendJson(
        res,
        { provider: 'qq', error: status ? 'AUTH_EXPIRED' : 'QQ_ARTIST_SIMILAR_FAILED', artists: [] },
        status ?? 502
      )
    }
    return true
  }

  if (pn === '/api/qq/artist/songs') {
    try {
      const mid = url.searchParams.get('id') || url.searchParams.get('mid') || url.searchParams.get('singermid') || ''
      const limit = Math.max(1, Math.min(100, parseInt(url.searchParams.get('limit') || '30', 10) || 30))
      const offset = Math.max(0, parseInt(url.searchParams.get('offset') || '0', 10) || 0)
      const data = await handleQQArtistSongs(getCookie(ctx, 'qq'), mid, limit, offset)
      sendJson(res, data)
    } catch (err) {
      console.error('[QQArtistSongs]', err)
      sendJson(res, { provider: 'qq', error: (err as Error).message, songs: [] }, 500)
    }
    return true
  }

  if (pn === '/api/qq/artist/albums') {
    try {
      const mid = url.searchParams.get('id') || url.searchParams.get('mid') || url.searchParams.get('singermid') || ''
      const limit = Math.max(1, Math.min(80, parseInt(url.searchParams.get('limit') || '30', 10) || 30))
      const offset = Math.max(0, parseInt(url.searchParams.get('offset') || '0', 10) || 0)
      const data = await handleQQArtistAlbums(getCookie(ctx, 'qq'), mid, limit, offset)
      sendJson(res, data)
    } catch (err) {
      console.error('[QQArtistAlbums]', err)
      sendJson(res, { provider: 'qq', error: (err as Error).message, albums: [] }, 500)
    }
    return true
  }

  if (pn === '/api/qq/album/songs') {
    try {
      const mid = url.searchParams.get('id') || url.searchParams.get('mid') || url.searchParams.get('albummid') || ''
      const data = await handleQQAlbumSongs(getCookie(ctx, 'qq'), mid)
      sendJson(res, data)
    } catch (err) {
      console.error('[QQAlbumSongs]', err)
      sendJson(res, { provider: 'qq', error: (err as Error).message, songs: [] }, 500)
    }
    return true
  }

  if (pn === '/api/qq/album/detail') {
    try {
      const mid = (url.searchParams.get('mid') || url.searchParams.get('albummid') || '').trim()
      if (!mid) {
        sendJson(res, { provider: 'qq', error: 'MISSING_ALBUM_MID', playlist: null }, 400)
        return true
      }
      const data = await handleQQAlbumDetail(getCookie(ctx, 'qq'), mid)
      sendJson(res, data)
    } catch (err) {
      console.error('[QQAlbumDetail]', err)
      sendJson(res, { provider: 'qq', error: (err as Error).message, playlist: null }, 500)
    }
    return true
  }

  if (pn === '/api/qq/song/comments') {
    try {
      const id = url.searchParams.get('id') || url.searchParams.get('qqId') || ''
      const mid = url.searchParams.get('mid') || url.searchParams.get('songmid') || ''
      if ((!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))) && !mid.trim()) {
        sendJson(res, { provider: 'qq', error: 'MISSING_QQ_SONG_ID', comments: [], hotComments: [], total: null }, 400)
        return true
      }
      const limit = Math.max(6, Math.min(50, parseInt(url.searchParams.get('limit') || '20', 10) || 20))
      const offset = Math.max(0, parseInt(url.searchParams.get('offset') || '0', 10) || 0)
      const data = await handleQQSongComments(getCookie(ctx, 'qq'), id, mid, limit, offset)
      sendJson(res, data)
    } catch (err) {
      console.error('[QQSongComments]', err)
      sendJson(res, { provider: 'qq', error: 'QQ_SONG_COMMENTS_FAILED', comments: [], hotComments: [], total: null }, 502)
    }
    return true
  }

  return false
}
