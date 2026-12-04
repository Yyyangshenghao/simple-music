import type { Track } from '../types/domain'
import { bilibiliTagSet } from './bilibili-song-match'
import { bilibiliSongReadings, bilibiliTitleText } from './bilibili-title'
import { normalizeMatchText } from './match-text'

/**
 * B 站视频取词用的多平台候选评分。视频本身没有歌词，标题、歌手、时长都不可靠，
 * 严格识别（封面、歌名展示用）认不出时，取词改为在所有平台候选里打分选最高：
 *
 * - 参考 Lyricify Lyrics Helper：歌名、歌手、时长各分等级（7/6/5/4/2/0），再相加；缺失项不扣分。
 * - 参考 LDDC：时长差超过阈值直接淘汰（这里放宽到 8 秒：录音棚试听、转载常差几秒），
 *   与第一名接近的不同录音视为无法区分。
 * - B 站特有的证据：投稿标签里的歌手、多平台都收录同一首（原唱）、平台搜索排第一，
 *   以及标题摘句/简介/评论里的歌词句出现在候选歌词里（最强证据）。
 *
 * 非原唱录音（演奏、鼓谱、教学、翻唱、现场、DJ 等）不取原曲歌词：时间轴与人声对不上。
 */

/** 视频标题里出现即视为非原唱录音。伴奏仍对应原曲（K 歌跟唱需要歌词），不在此列。 */
// live、dj 后面紧跟英文单词时是歌名或艺名（Live Forever、DJ Snake），不是版本标记；官方对唱写作「合唱」也不拦，只拦万人/大合唱。
const NOT_ORIGINAL_VIDEO = /翻唱|翻自|翻弹|\bcover\b|演奏|指弹|弹唱|教学|教程|鼓谱|简谱|吉他谱|钢琴|古筝|二胡|笛子|口琴|八音盒|尤克里里|改编|[男女]声(?:完整)?版|童声|小女孩|现场|演唱会|\blive\b(?!\s+[a-z])|\bremix\b|\bdj\b(?!\s+[a-z])|混音|加速|减速|倍速|降调|升调|\d(?:\.\d+)?x\b|串烧|万人合唱|大合唱|伪合唱|总谱/iu
const NOT_ORIGINAL_TAG = /^(?:翻唱|cover|翻弹|演奏|乐器|教学|鼓谱|简谱|吉他谱|live|现场|dj)$/iu
/** 候选歌名里的版本标注：与视频不是同一录音。 */
const CANDIDATE_VERSION = /原唱|翻唱|\bcover\b|\blive\b(?!\s+[a-z])|现场|演唱会|伴奏|\binst(?:rumental)?\b|\bkaraoke\b|纯音乐|\bdj\b|\bremix\b|\bmix\b|混音|[男女]生?声?(?:独唱)?版|童声|钢琴|弦乐|吉他|古筝|八音盒|\bdemo\b|片段|加速|减速|降调|升调|倍速|\d(?:\.\d+)?x\b|dj版|铃声|治愈版|伤感版|抖音|翻自/iu

/** 去掉标题里的歌词摘句：摘句里的字不能当版本标记，也不能当歌名证据。 */
function withoutQuotes(title: string): string {
  return title.replace(/「[^」]*」|『[^』]*』|[“"][^”"]*[”"]|(?:‘|(?<!\p{L})')[^’']{4,}(?:’|'(?!\p{L}))/gu, ' ')
}

function videoTitleOf(video: Track): string {
  const raw = typeof video.videoTitle === 'string' && video.videoTitle.trim() ? video.videoTitle : video.name
  return bilibiliTitleText(raw).normalize('NFKC')
}

export function isNonOriginalBilibiliVideo(video: Track): boolean {
  const tags = Array.isArray(video.bilibiliTags) ? video.bilibiliTags.filter((tag): tag is string => typeof tag === 'string') : []
  return NOT_ORIGINAL_VIDEO.test(withoutQuotes(videoTitleOf(video))) || tags.some(tag => NOT_ORIGINAL_TAG.test(tag.trim()))
}

function baseName(name: string): string {
  return name.normalize('NFKC').replace(/[(（[【][^)）\]】]*[)）\]】]/gu, ' ').replace(/\s+/g, ' ').trim()
}

function artistNames(track: Track): string[] {
  return (track.artists?.length ? track.artists.map(artist => artist.name) : [track.artist])
    .flatMap(name => String(name ?? '').split(/\s*[/／、,，&;；]\s*/u)).map(name => name.trim()).filter(Boolean)
}

const artistKey = (track: Track) => artistNames(track).map(normalizeMatchText).sort().join('|')
const recordingKey = (track: Track) => `${normalizeMatchText(baseName(track.name))}#${artistKey(track)}`

/** 歌名等级：与标题某种读法的歌名完全一致 7；歌名完整出现在标题（摘句除外）5；否则不是这首。 */
function nameLevel(video: Track, candidate: Track): number {
  const name = normalizeMatchText(baseName(candidate.name))
  if (!name) return 0
  const readings = bilibiliSongReadings(videoTitleOf(video), video.bilibiliLyricHint)
  if (readings.some(reading => normalizeMatchText(baseName(reading.name)) === name)) return 7
  const title = normalizeMatchText(withoutQuotes(videoTitleOf(video)))
  return [...name].length >= 2 && title.includes(name) ? 5 : 0
}

/** 歌手名的几种写法：全名，以及中英混写（「G.E.M.邓紫棋」）里单独的中文部分、外文部分。 */
function artistVariants(name: string): string[] {
  const full = normalizeMatchText(name)
  const cjk = full.replace(/[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu, '')
  const latin = full.replace(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu, '')
  return [...new Set([full, cjk.length >= 2 && cjk !== full ? cjk : '', latin.length >= 3 && latin !== full ? latin : ''])]
    .filter(variant => [...variant].length >= 2)
}

/** 歌手等级：标题（摘句除外）写了候选歌手 7；投稿标签里有 6；没有证据 0（B 站常不写歌手，不扣分）。 */
function artistLevel(video: Track, candidate: Track): number {
  const title = normalizeMatchText(withoutQuotes(videoTitleOf(video)))
  const names = artistNames(candidate).flatMap(artistVariants)
  if (names.some(name => title.includes(name))) return 7
  const tags = bilibiliTagSet(video)
  return names.some(name => tags.has(name)) ? 6 : 0
}

/** 时长等级（毫秒差）：1.5 秒 7、3 秒 6、5 秒 4、8 秒 2，超过 8 秒淘汰。 */
function durationLevel(video: Track, candidate: Track): number | null {
  const a = Number(video.duration)
  const b = Number(candidate.duration)
  if (!(a > 0) || !(b > 0)) return null
  const diff = Math.abs(a - b)
  return diff <= 1500 ? 7 : diff <= 3000 ? 6 : diff <= 5000 ? 4 : diff <= 8000 ? 2 : null
}

export interface BilibiliLyricScore {
  track: Track
  score: number
  /** 歌手证据等级：0 表示标题和标签都没有提到这位歌手。 */
  artist: number
  /** 同一录音被几个平台收录（同歌名同歌手、时长 8 秒内）。 */
  catalogs: number
  /** 是否为所在平台搜索结果里第一首同名歌曲。 */
  top: boolean
  /** 歌词核验：true 摘句出现在候选歌词里。 */
  verified?: boolean
}

/** 给全部平台候选打分；不满足歌名、时长、版本门槛的直接排除。候选顺序即各平台搜索顺序。 */
export function scoreBilibiliLyricCandidates(video: Track, candidates: Track[]): BilibiliLyricScore[] {
  if (video.source !== 'bilibili' || isNonOriginalBilibiliVideo(video)) return []
  const eligible: Array<{ track: Track; name: number; artist: number; duration: number }> = []
  const seen = new Set<string>()
  for (const candidate of candidates) {
    if (candidate.source === 'bilibili' || candidate.source === 'local' || !artistKey(candidate)) continue
    const id = `${candidate.source}:${String(candidate.mid ?? candidate.id)}`
    if (seen.has(id)) continue
    seen.add(id)
    if (CANDIDATE_VERSION.test(candidate.name)) continue
    const duration = durationLevel(video, candidate)
    const name = nameLevel(video, candidate)
    if (duration === null || name === 0) continue
    eligible.push({ track: candidate, name, artist: artistLevel(video, candidate), duration })
  }
  // 标题点名的歌手在曲库里有这首歌（哪怕时长对不上）时，只认这位歌手：标签里可能是作曲、原唱或翻唱者。
  const titleNamed = candidates.some(candidate => !CANDIDATE_VERSION.test(candidate.name)
    && nameLevel(video, candidate) > 0 && artistLevel(video, candidate) === 7)
  if (titleNamed) eligible.splice(0, eligible.length, ...eligible.filter(item => item.artist === 7))
  const firstBySource = new Map<string, Track>()
  for (const candidate of candidates) {
    if (!firstBySource.has(String(candidate.source)) && eligible.some(item => item.track === candidate)) firstBySource.set(String(candidate.source), candidate)
  }
  return eligible.map(item => {
    const key = recordingKey(item.track)
    const catalogs = new Set(eligible.filter(other => recordingKey(other.track) === key).map(other => other.track.source)).size
    const top = [...firstBySource.values()].some(first => recordingKey(first) === key)
    const score = item.name + item.artist + item.duration + (catalogs >= 2 ? 2 : 0) + (top ? 1 : 0)
    return { track: item.track, score, artist: item.artist, catalogs, top }
  }).sort((a, b) => b.score - a.score || Number(!!b.track.cover) - Number(!!a.track.cover))
}

/** 歌词核验加分：摘句出现在候选歌词里是最强证据。 */
export const LYRIC_VERIFIED_BONUS = 6
/** 自动采用的最低分：歌名 7 + 时长 6 + 原唱共识 2 即可；没有歌手证据时还要求平台收录共识或歌词核验。 */
export const LYRIC_PICK_THRESHOLD = 15
/** 与另一录音的最小分差，分不开时不猜。 */
export const LYRIC_PICK_MARGIN = 3

/** 从打分结果里选一首；第一名与另一录音分不开、或缺少歌手与共识证据时返回 null。 */
export function pickBilibiliLyricCandidate(scored: BilibiliLyricScore[]): BilibiliLyricScore | null {
  const ranked = scored.map(item => ({ ...item, score: item.score + (item.verified ? LYRIC_VERIFIED_BONUS : 0) }))
    .sort((a, b) => b.score - a.score)
  const [best] = ranked
  if (!best || best.score < LYRIC_PICK_THRESHOLD) return null
  if (!best.artist && !best.verified && best.catalogs < 2) return null
  const rival = ranked.find(item => recordingKey(item.track) !== recordingKey(best.track))
  if (rival && best.score - rival.score < LYRIC_PICK_MARGIN) return null
  return best
}

/** 歌词核验：把候选歌词归一化后查找线索句（6 字以上）。 */
export function lyricsContainClue(lyricsText: string, clues: string[]): boolean {
  const haystack = normalizeMatchText(lyricsText)
  return clues.map(normalizeMatchText).some(clue => [...clue].length >= 6 && haystack.includes(clue))
}
