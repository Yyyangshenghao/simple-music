import type { Track } from '../types/domain'
import { bilibiliSongReadings } from './bilibili-title'
import { bilibiliTagSet, NOT_ORIGINAL_RECORDING, selectBilibiliSongMatch } from './bilibili-song-match'
import { bilibiliTitleText } from './bilibili-title'
import { normalizeMatchText } from './match-text'

export function bilibiliVideoTitle(track: Track): string {
  return typeof track.videoTitle === 'string' && track.videoTitle.trim() ? track.videoTitle : track.name
}

/** 只附加曲库确认过的读法，保留投稿标题与 UP 主供播放、匹配和存档使用。 */
export function withBilibiliDisplayReading(track: Track, catalogTracks: Track[]): Track {
  if (track.source !== 'bilibili' || !catalogTracks.length) return track
  const best = selectBilibiliSongMatch(track, catalogTracks)
  return best ? { ...track, bilibiliDisplayReading: {
    name: best.track.name, artists: best.track.artists.length ? best.track.artists.map(artist => artist.name) : [best.track.artist],
  } } : track
}

/** 分 P 合集里的单曲：服务端已按整张合集认出歌名歌手，分 P 标题只是「歌手 - 歌名」，不再重复展示。 */
function partReading(track: Track): { name: string; artists: string[] } | undefined {
  const saved = track.bilibiliDisplayReading
  return Number(track.page) > 0 && typeof saved?.name === 'string' && saved.name.trim() && Array.isArray(saved.artists) ? saved : undefined
}

const GENERIC_SEGMENT = /^(?:循环(?:歌曲|播放|歌单)?|单曲循环|歌单|纯享|现场|完整版|原版|和声伴奏|伴奏|纯伴奏|原版伴奏|[男女]声)$/u

/**
 * 未经曲库确认时用投稿标签校正标题拆出的歌手：标签里的段保留；段首尾带着标签（「大声听刘若英」）只取标签；
 * 都对不上时取与【】内容一致的标签。有段被标签确认时，其余宣传尾句丢掉；完全对不上则原样保留。
 */
function tagCheckedArtists(track: Track, name: string, artists: string[]): string[] {
  const tags = bilibiliTagSet(track)
  if (!tags.size) return artists
  const nameKey = normalizeMatchText(name)
  const tagNames = (track.bilibiliTags as unknown[]).filter((tag): tag is string => typeof tag === 'string')
    .filter(tag => { const key = normalizeMatchText(tag); return tags.has(key) && key !== nameKey && !GENERIC_SEGMENT.test(tag) })
  const confirmed = artists.flatMap(artist => {
    const key = normalizeMatchText(artist)
    if (tagNames.some(tag => normalizeMatchText(tag) === key)) return [artist]
    const edge = tagNames.filter(tag => { const value = normalizeMatchText(tag); return key.startsWith(value) || key.endsWith(value) })
      .sort((a, b) => b.length - a.length)[0]
    return edge ? [edge] : []
  })
  if (confirmed.length) return [...new Set(confirmed)]
  const brackets = [...bilibiliTitleText(bilibiliVideoTitle(track)).normalize('NFKC').matchAll(/【([^】]+)】|\[([^\]]+)\]/gu)]
    .map(match => normalizeMatchText(match[1] ?? match[2]))
  const bracketed = tagNames.filter(tag => brackets.includes(normalizeMatchText(tag)))
  return bracketed.length ? bracketed : artists
}

export function bilibiliTrackDisplay(track?: Track | null, matched?: Track) {
  if (track?.source !== 'bilibili') return undefined
  const original = bilibiliVideoTitle(track)
  const part = partReading(track)
  if (matched) return {
    name: matched.name,
    artist: matched.artist,
    caption: !part && matched.name !== original ? original : undefined,
  }
  if (part) {
    const uploader = typeof track.uploader === 'string' ? track.uploader : ''
    return { name: part.name, artist: part.artists.join(' / ') || (uploader ? `UP 主 · ${uploader}` : '歌手未识别'), caption: undefined }
  }
  const readings = bilibiliSongReadings(original, track.bilibiliLyricHint)
  const saved = track.bilibiliDisplayReading
  const reading = readings.length === 1 ? readings[0] : readings.find(item => item.name === saved?.name
    && Array.isArray(saved.artists) && item.artists.join(' / ') === saved.artists.join(' / '))
  const inferredCover = reading !== track.bilibiliLyricHint && NOT_ORIGINAL_RECORDING.test(original)
  const titleArtists = inferredCover ? [] : reading?.artists
    .map(artist => reading === track.bilibiliLyricHint ? artist : artist.replace(/\s*[(（](?:和声伴奏|伴奏|纯伴奏|原版伴奏)[)）]$/u, '').trim())
    .filter(artist => artist && !GENERIC_SEGMENT.test(artist))
  const artists = reading && titleArtists && reading !== track.bilibiliLyricHint ? tagCheckedArtists(track, reading.name, titleArtists) : titleArtists
  const uploader = typeof track.uploader === 'string' ? track.uploader : track.artist
  return {
    name: reading?.name ?? original,
    artist: artists?.join(' / ') || (uploader ? `UP 主 · ${uploader}` : '歌手未识别'),
    caption: reading?.name && reading.name !== original ? original : undefined,
  }
}
