import type { RouteHandler } from '../types'
import { sendJson } from '../lib/http'
import { BilibiliRiskError, getBilibiliAlbum, getBilibiliLyricClues, getBilibiliPlayInfo, getBilibiliVideoTrack, isBvid, parseBilibiliCid, parseBilibiliKeyword, searchBilibiliBrowse, searchBilibiliTracks } from '../lib/bilibili-client'

/**
 * 哔哩哔哩搜索与音频播放（只读游客接口，见 lib/bilibili-client.ts）：
 * - GET /api/bilibili/search?keywords=…：默认返回同曲匹配候选；mode=browse 保留视频原题和 UP 主，
 *   并把长视频拆到 albums（分 P 合集按专辑浏览）
 * - GET /api/bilibili/album?bvid=…：视频的分 P 列表 { album, tracks }，每 P 一首
 * - GET /api/bilibili/song/url?bvid=…[&cid=…]：DASH 音频候选 { candidates: [{ url, level, quality, br }], expiresAt }
 * - GET /api/bilibili/song/qualities?bvid=…[&cid=…]：该视频（分 P）实际可得的游客档位 { qualities: [{ level, label, br }] }
 * - GET /api/bilibili/lyric-clues?bvid=…：标题摘句、简介与评论里像歌词的句子 { clues }，供识别失败时按歌词搜歌
 * 音频地址交给 /api/audio 代理播放（补 Referer、经 SSRF 校验）。风控熔断时返回 503。
 */
export const bilibiliRoutes: RouteHandler = async (req, res, url) => {
  const pn = url.pathname
  if (!pn.startsWith('/api/bilibili/')) return false
  if (req.method && req.method !== 'GET') {
    sendJson(res, { error: 'METHOD_NOT_ALLOWED' }, 405)
    return true
  }
  try {
    if (pn === '/api/bilibili/search') {
      const keyword = parseBilibiliKeyword(url.searchParams.get('keywords'))
      if (!keyword) {
        sendJson(res, { error: 'INVALID_PARAMS', songs: [] }, 400)
        return true
      }
      if (url.searchParams.get('mode') === 'browse') {
        sendJson(res, await searchBilibiliBrowse(keyword))
      } else {
        sendJson(res, { songs: await searchBilibiliTracks(keyword) })
      }
      return true
    }
    if (pn === '/api/bilibili/lyric-clues') {
      const bvid = url.searchParams.get('bvid')
      if (!isBvid(bvid)) {
        sendJson(res, { error: 'INVALID_PARAMS', clues: [] }, 400)
        return true
      }
      sendJson(res, { clues: await getBilibiliLyricClues(bvid) })
      return true
    }
    if (pn === '/api/bilibili/song/detail' || pn === '/api/bilibili/song/url' || pn === '/api/bilibili/song/qualities' || pn === '/api/bilibili/album') {
      const bvid = url.searchParams.get('bvid')
      const cid = parseBilibiliCid(url.searchParams.get('cid'))
      if (!isBvid(bvid) || Number.isNaN(cid)) {
        sendJson(res, { error: 'INVALID_PARAMS' }, 400)
        return true
      }
      if (pn === '/api/bilibili/song/detail') {
        sendJson(res, { track: await getBilibiliVideoTrack(bvid) })
        return true
      }
      if (pn === '/api/bilibili/album') {
        sendJson(res, await getBilibiliAlbum(bvid))
        return true
      }
      const info = await getBilibiliPlayInfo(bvid, fetch, Date.now(), cid)
      if (pn === '/api/bilibili/song/url') {
        sendJson(res, info)
      } else {
        const seen = new Set<string>()
        const qualities = info.candidates
          .filter((item) => !seen.has(item.level) && seen.add(item.level))
          .map((item) => ({ level: item.level, label: item.quality, br: item.br }))
        sendJson(res, { qualities })
      }
      return true
    }
    sendJson(res, { error: 'NOT_FOUND' }, 404)
  } catch (err) {
    const risk = err instanceof BilibiliRiskError
    console.warn('[Bilibili]', err instanceof Error ? err.message : err)
    sendJson(res, { error: risk ? 'BILIBILI_RATE_LIMITED' : 'UPSTREAM_FAILED', songs: [], albums: [], tracks: [], candidates: [] }, risk ? 503 : 502)
  }
  return true
}
