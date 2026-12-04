import { providerFor } from '../providers/registry'
import type { ProviderId } from '../providers/types'
import type { Track } from '../types/domain'
import { matchedBilibiliTrack, useBilibiliCoverStore } from '../stores/bilibili-covers'
import { bilibiliCanonicalTrack, bilibiliIdentityKey, bilibiliMatchQueries, rankBilibiliSongCandidates, selectBilibiliSongMatch } from './bilibili-song-match'
import { bilibiliSongReadings } from './bilibili-title'
import { isNonOriginalBilibiliVideo, lyricsContainClue, pickBilibiliLyricCandidate, scoreBilibiliLyricCandidates } from './bilibili-lyric-pick'
import { api } from './api'
import { lyricServiceMode, searchGuestTracks, searchLyricCatalog } from './lyric-service'
import { normalizeMatchText } from './match-text'
import { providerAccountSession } from './provider-account-session'
import { TrackMatchMismatchError, type TrackMatchResult } from './track-match'

/**
 * 主曲库并行查询：网易、QQ 走游客搜索，酷狗搜索本身不需要登录（实测约 0.3 秒）。
 * 任一家失败（如 QQ 匿名搜索被风控）时其余几家仍能认出歌曲。
 */
const CATALOGS = ['netease', 'qq', 'kugou'] as const
/** 主曲库都没有候选时才查的兜底曲库：汽水慢（约 1.4 秒）且翻唱多，但能补上抖音独有的歌；遵守歌词设置里的汽水开关。 */
const FALLBACK_CATALOGS = ['qishui'] as const
const isGuestCatalog = (source: ProviderId) => source === 'netease' || source === 'qq'
const isIdentityCatalog = (source: ProviderId) => isGuestCatalog(source) || source === 'kugou'
const MAX_ENTRIES = 200
const MISS_TTL_MS = 5 * 60_000
const HIT_TTL_MS = 30 * 24 * 60 * 60_000

/** pool：各平台搜到的全部候选（保持各平台搜索顺序），供取词评分使用。 */
interface Identification { match: TrackMatchResult | null; mismatch: boolean; ambiguous?: boolean; candidates?: Track[]; pool?: Track[]; failure?: unknown }
interface Job {
  controller: AbortController
  promise: Promise<Identification>
  users: number
  settled: boolean
}
const pending = new Map<string, Job>()
const cache = new Map<string, { value: Identification; expiresAt: number }>()
const cancelled = () => new DOMException('Song identification cancelled', 'AbortError')

function context(sources: readonly ProviderId[]): string {
  return JSON.stringify(['bilibili-guest-v1', sources.filter(source => !isIdentityCatalog(source))
    .map(source => [source, lyricServiceMode(source), providerAccountSession(source)])])
}

/** 同一识别由封面和歌词共用；只有最后一个调用者退出时才取消上游。 */
function shared(key: string, work: (signal: AbortSignal) => Promise<Identification>, signal?: AbortSignal, refresh = false): Promise<Identification> {
  if (signal?.aborted) return Promise.reject(cancelled())
  const hit = cache.get(key)
  if (!refresh && hit && !hit.value.failure && hit.expiresAt > Date.now()) return Promise.resolve(hit.value)
  let job = pending.get(key)
  if (job?.controller.signal.aborted) job = undefined
  if (!job) {
    const created: Job = { controller: new AbortController(), promise: Promise.resolve({ match: null, mismatch: false }), users: 0, settled: false }
    created.promise = Promise.resolve().then(() => work(created.controller.signal)).then(value => {
      if (created.controller.signal.aborted) throw cancelled()
      cache.delete(key)
      cache.set(key, { value, expiresAt: Date.now() + (value.match ? HIT_TTL_MS : MISS_TTL_MS) })
      while (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value!)
      return value
    }).finally(() => {
      created.settled = true
      if (pending.get(key) === created) pending.delete(key)
    })
    job = created
    pending.set(key, job)
  }
  const active = job
  active.users++
  return new Promise((resolve, reject) => {
    let done = false
    const release = () => {
      if (done) return false
      done = true
      signal?.removeEventListener('abort', abort)
      if (--active.users === 0 && !active.settled) active.controller.abort()
      return true
    }
    const abort = () => { if (release()) reject(cancelled()) }
    signal?.addEventListener('abort', abort, { once: true })
    active.promise.then(value => { if (release()) resolve(value) }, error => { if (release()) reject(error) })
  })
}

async function search(track: Track, source: ProviderId, signal: AbortSignal, current: () => void): Promise<Identification> {
  const mode = isIdentityCatalog(source) ? 'guest' : lyricServiceMode(source)
  if (!mode) return { match: null, mismatch: false }
  const queries = bilibiliMatchQueries(track)
  const readings = typeof track.bilibiliLyricVersionTitle === 'string' ? [track]
    : bilibiliSongReadings(String(track.videoTitle ?? track.name), track.bilibiliLyricHint)
  const candidates: Track[] = []
  let failure: unknown
  const deadline = Date.now() + 4500
  for (const [index, keyword] of queries.entries()) {
    current()
    let timer: ReturnType<typeof setTimeout> | undefined
    let found: Track[]
    try {
      const request = mode === 'guest' && isIdentityCatalog(source)
        ? searchGuestTracks(source, keyword, signal)
        : providerFor(source).catalog.searchTracks(keyword)
      found = await Promise.race([request, new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('歌曲探测超时')), Math.max(1, deadline - Date.now()))
      })])
    } catch (error) {
      current()
      failure = error
      break
    } finally { clearTimeout(timer) }
    current()
    candidates.push(...found.filter(item => item.source === source).slice(0, 20))
    // 有多种读法时，两种有序组合词共用候选集，不能先搜到哪一边就采用哪一边。
    if (readings.length <= 1 || index >= 1) {
      const match = selectBilibiliSongMatch(track, candidates)
      if (match && match.score >= 95) return { match, mismatch: false, candidates }
    }
  }
  if (failure && !candidates.length) throw failure
  const match = selectBilibiliSongMatch(track, candidates)
  return { match, candidates, failure, mismatch: candidates.length > 0, ambiguous: !match && candidates.some(candidate => !!selectBilibiliSongMatch(track, [candidate])) }
}

/** 按歌词搜到的歌名去掉版本括注：「晴天 (女声版)」「《稻香》童声」都归到同一首。 */
function baseSongName(name: string): string {
  return name.normalize('NFKC').replace(/[(（[【][^)）\]】]*[)）\]】]/gu, ' ').replace(/《([^》]+)》.*$/u, '$1').replace(/\s+/g, ' ').trim()
}

/** 把歌词反查出的歌名作为标题歌名，其余标题段与投稿标签照常参与核验。 */
function lyricProbe(track: Track, name: string): Track {
  const original = String(track.videoTitle ?? track.name)
  const rest = original.replace(/《[^》]*》/gu, ' - ')
  return { ...track, videoTitle: `《${name}》 ${rest}`, name, bilibiliLyricHint: undefined }
}

/**
 * 标题读不出可用歌名时的兜底：取标题摘句、简介或评论里的歌词，到网易云按歌词搜歌得到歌名，
 * 再按歌名走一遍正常识别（时长、标题与标签里的歌手照常核验）。歌词搜索结果多是翻唱，只取歌名不取歌手。
 * 分 P 合集的简介与评论属于整部视频，不用于单集。
 */
async function identifyByLyrics(track: Track, signal: AbortSignal, current: () => void): Promise<{ match: TrackMatchResult; probe: Track; candidates: Track[] } | null> {
  if (Number(track.page) > 0 || !track.bvid || isNonOriginalBilibiliVideo(track)) return null
  let clues: string[] = []
  try {
    const res = await api.get<{ clues?: string[] }>('/api/bilibili/lyric-clues', { bvid: String(track.bvid) }, { signal })
    clues = Array.isArray(res?.clues) ? res.clues.filter((clue): clue is string => typeof clue === 'string') : []
  } catch { /* 线索只是兜底 */ }
  current()
  const names = new Map<string, { name: string; count: number }>()
  for (const clue of clues.slice(0, 2)) {
    let found: Track[] = []
    try { found = await searchLyricCatalog('netease', clue, 'lyric', true, 10, signal) } catch { /* 换下一句 */ }
    current()
    for (const song of found) {
      const name = baseSongName(song.name)
      const key = normalizeMatchText(name)
      if (key) names.set(key, { name, count: (names.get(key)?.count ?? 0) + 1 })
    }
  }
  const ranked = [...names.values()].sort((a, b) => b.count - a.count).slice(0, 2)
  for (const { name } of ranked) {
    const probe = lyricProbe(track, name)
    const results = await Promise.allSettled(CATALOGS.map(source => search(probe, source, signal, current)))
    current()
    const candidates = results.flatMap(result => result.status === 'fulfilled' ? result.value.candidates ?? [] : [])
    const match = selectBilibiliSongMatch(probe, candidates)
    if (match) return { match, probe, candidates }
  }
  return null
}

/** 手动确认可接受的候选来源。识别缓存键不含汽水开关：它只在主曲库无候选时兜底，切换设置不必作废已有结果。 */
const IDENTITY_SOURCES = [...CATALOGS, ...FALLBACK_CATALOGS]
const identityKey = (track: Track) => `identity:${bilibiliIdentityKey(track)}:${context(CATALOGS)}`

function identify(track: Track, signal?: AbortSignal, refresh = false): Promise<Identification> {
  const session = context(CATALOGS)
  return shared(`identity:${bilibiliIdentityKey(track)}:${session}`, async operation => {
    const current = () => { if (operation.aborted || context(CATALOGS) !== session) throw cancelled() }
    current()
    const saved = matchedBilibiliTrack(track)
    if (saved && (saved.bilibiliIdentityConfirmed === true || !refresh)) {
      // 歌词反查认出的身份已在保存时核验过，标题本身读不出这个歌名，不能再按标题重算。
      const match = saved.bilibiliIdentityVia === 'lyrics' ? { track: saved, score: 90 }
        : saved.bilibiliIdentityConfirmed === true
          ? rankBilibiliSongCandidates(track, [saved])[0] : selectBilibiliSongMatch(track, [saved])
      if (match) return { match, mismatch: false }
    }
    let mismatch = false
    let failure: unknown
    const candidates: Track[] = []
    const results = await Promise.allSettled(CATALOGS.map(source =>
      search(track, source, operation, current)))
    current()
    for (const result of results) {
      if (result.status === 'fulfilled') {
        candidates.push(...result.value.candidates ?? [])
        mismatch ||= result.value.mismatch
        failure ||= result.value.failure
      } else failure = result.reason
    }
    current()
    let match = selectBilibiliSongMatch(track, candidates)
    // 主曲库没有任何可用候选（含全部失败）时才查兜底曲库；已有歧义候选不靠换库掩盖。
    if (!match && !rankBilibiliSongCandidates(track, candidates).length) {
      for (const source of FALLBACK_CATALOGS) {
        const extra = await search(track, source, operation, current).catch(error => {
          current()
          failure ||= error
          return null
        })
        if (!extra) continue
        candidates.push(...extra.candidates ?? [])
        mismatch ||= extra.mismatch
        if (extra.match) break
      }
      match = selectBilibiliSongMatch(track, candidates)
    }
    if (match) {
      useBilibiliCoverStore.getState().rememberIdentity(track, match.track)
      return { match, mismatch: false, candidates }
    }
    // 标题没读出任何可用候选时才按歌词反查；已有歧义候选留给用户确认。
    // 主曲库全部失败（如离线）时歌词搜索多半也失败，不再白等。
    if (!rankBilibiliSongCandidates(track, candidates).length && !(failure && !candidates.length)) {
      const byLyrics = await identifyByLyrics(track, operation, current)
      if (byLyrics) {
        useBilibiliCoverStore.getState().rememberIdentity(track, byLyrics.match.track, false, byLyrics.probe)
        return { match: byLyrics.match, mismatch: false, candidates: byLyrics.candidates }
      }
    }
    const ranked = rankBilibiliSongCandidates(track, candidates)
    if (failure && !ranked.length && !candidates.length) throw failure
    return { match: null, mismatch, failure, ambiguous: ranked.length > 0, candidates: ranked.map(item => item.track), pool: candidates }
  }, signal, refresh)
}

/** 与后台自动识别共用请求和评分，已自动命中时不打扰用户。 */
export async function getBilibiliSongCandidates(track: Track, signal?: AbortSignal, refresh = false): Promise<TrackMatchResult[]> {
  const result = await identify(track, signal, refresh)
  if (result.match) return []
  const ranked = rankBilibiliSongCandidates(track, result.candidates ?? [])
  // 部分平台失败且没有可确认的候选时报告失败，界面可重试，不显示成「没有候选」。
  if (result.failure && !ranked.length) throw result.failure
  return ranked
}

/** 仅接受本次上下文实际提供过的候选，确认后复用曲库 ID，不能信任界面回传的元数据。 */
export function confirmBilibiliSongCandidate(track: Track, candidate: Track): void {
  const key = identityKey(track)
  const entry = cache.get(key)
  const offered = entry && entry.expiresAt > Date.now() ? entry.value.candidates?.find(item =>
    item.source === candidate.source && String(item.mid ?? item.id) === String(candidate.mid ?? candidate.id)) : undefined
  const match = offered && rankBilibiliSongCandidates(track, [offered])[0]
  if (!match || !IDENTITY_SOURCES.includes(match.track.source as typeof IDENTITY_SOURCES[number])) throw new Error('歌曲候选已过期，请重新查找')
  pending.get(key)?.controller.abort()
  pending.delete(key)
  cache.set(key, { value: { match, mismatch: false }, expiresAt: Date.now() + HIT_TTL_MS })
  useBilibiliCoverStore.getState().rememberIdentity(track, match.track, true)
}

export async function resolveBilibiliSongIdentity(track: Track, signal?: AbortSignal): Promise<TrackMatchResult | null> {
  return (await identify(track, signal)).match
}

/** 先识别一次身份，再按规范身份映射所选歌词平台；同平台直接复用歌曲 ID。 */
export async function findBilibiliLyricMatch(track: Track, source: ProviderId, signal?: AbortSignal, strict = false, refresh = false): Promise<TrackMatchResult | null> {
  let identified: Identification = await identify(track, signal, refresh).catch(error => {
    if (signal?.aborted || (error instanceof Error && error.name === 'AbortError')
      || source === 'netease' || source === 'qq' || !lyricServiceMode(source)) throw error
    return { match: null, mismatch: false }
  })
  if (signal?.aborted) throw cancelled()
  // 演奏、翻唱、现场等非原唱录音：即使认出了是哪首歌，也不套原曲时间轴；用户手动确认过的除外。
  if (isNonOriginalBilibiliVideo(track) && !userConfirmed(track)) {
    if (strict && (identified.match || identified.mismatch)) throw new TrackMatchMismatchError()
    return null
  }
  if (!identified.match && identified.pool?.length) {
    const picked = await pickLyricIdentity(track, identified, signal ?? new AbortController().signal, refresh)
    if (signal?.aborted) throw cancelled()
    if (picked) identified = { ...identified, match: picked, candidates: identified.pool }
  }
  if (!identified.match) {
    // 主曲库未收录时，明确选择的 Apple/汽水仍可自行核验；已有歧义不能靠换库掩盖。
    if (!identified.ambiguous && source !== 'netease' && source !== 'qq' && lyricServiceMode(source)) {
      const session = context(CATALOGS)
      const result = await shared(`target:${bilibiliIdentityKey(track)}:${source}:${session}`, async operation => {
        const current = () => { if (operation.aborted || context(CATALOGS) !== session) throw cancelled() }
        const found = await search(track, source, operation, current)
        current()
        if (found.match) {
          useBilibiliCoverStore.getState().rememberIdentity(track, found.match.track)
          cache.delete(`identity:${bilibiliIdentityKey(track)}:${session}`)
        }
        return found
      }, signal, refresh)
      if (strict && !result.match && (result.mismatch || identified.mismatch)) throw new TrackMatchMismatchError()
      return result.match
    }
    if (strict && identified.mismatch) throw new TrackMatchMismatchError()
    // 部分平台失败且什么都没认出时报告失败（与识别直接失败一致），歌词来源显示为可重试。
    if (identified.failure && (source === 'netease' || source === 'qq' || !lyricServiceMode(source))) throw identified.failure
    return null
  }
  if (!isGuestCatalog(source) && !lyricServiceMode(source)) return null
  if (identified.match.track.source === source) return identified.match
  const canonical = bilibiliCanonicalTrack(track, identified.match.track)
  const probed = selectBilibiliSongMatch(canonical, (identified.candidates ?? []).filter(item => item.source === source))
  if (probed) return probed
  const session = context([...CATALOGS, source])
  const result = await shared(`mapping:${bilibiliIdentityKey(canonical)}:${source}:${session}`, operation => {
    const current = () => { if (operation.aborted || context([...CATALOGS, source]) !== session) throw cancelled() }
    return search(canonical, source, operation, current)
  }, signal, refresh)
  if (strict && !result.match && result.mismatch) throw new TrackMatchMismatchError()
  return result.match
}

/** 严格识别失败后由取词评分选出的身份：只用于取歌词，不写入封面与歌名展示。null 为短期记住的「选不出」。 */
const lyricPicks = new Map<string, { track: Track | null; expiresAt: number }>()
const pickJobs = new Map<string, Promise<TrackMatchResult | null>>()
const MAX_LYRIC_PICKS = 200
const PICK_MISS_TTL_MS = 5 * 60_000
/** 评分用到投稿标签，同一视频搜索结果与详情里的标签可能不同，键里一并区分。 */
const pickKey = (track: Track) => JSON.stringify([bilibiliIdentityKey(track), Array.isArray(track.bilibiliTags) ? track.bilibiliTags : null])
/** 参与歌词核验的候选数：每个都要取一次歌词。 */
const VERIFY_CANDIDATES = 3

/** 用户在选择歌曲里确认过：确认标记记在封面存档里，识别缓存中的候选曲目本身不带标记。 */
const userConfirmed = (track: Track) => matchedBilibiliTrack(track)?.bilibiliIdentityConfirmed === true

/** 取词用的歌曲身份：严格识别结果优先，其次是取词评分选出的。 */
export function bilibiliLyricIdentity(track: Track): Track | undefined {
  return matchedBilibiliTrack(track) ?? (track.source === 'bilibili' ? lyricPicks.get(pickKey(track))?.track ?? undefined : undefined)
}

async function lyricClues(track: Track, signal: AbortSignal): Promise<string[]> {
  if (Number(track.page) > 0 || !track.bvid) return []
  try {
    const res = await api.get<{ clues?: string[] }>('/api/bilibili/lyric-clues', { bvid: String(track.bvid) }, { signal })
    return Array.isArray(res?.clues) ? res.clues.filter((clue): clue is string => typeof clue === 'string') : []
  } catch {
    if (signal.aborted) throw cancelled()
    return []
  }
}

/**
 * 严格识别认不出时，把各平台候选放在一起打分（见 bilibili-lyric-pick）。分不开或缺少证据时，
 * 取前几名的歌词与标题摘句、简介、评论里的歌词句核对，核对上的加分后再选。
 */
function pickLyricIdentity(track: Track, identified: Identification, signal: AbortSignal, refresh = false): Promise<TrackMatchResult | null> {
  const key = pickKey(track)
  if (refresh) lyricPicks.delete(key)
  const remembered = lyricPicks.get(key)
  if (remembered && (remembered.track || remembered.expiresAt > Date.now())) return Promise.resolve(remembered.track && { track: remembered.track, score: 80 })
  // 各歌词来源并发进入时共用一次评分与核验，结果一致；任务不随单个调用者取消。
  let job = pickJobs.get(key)
  if (!job) {
    job = runLyricPick(track, identified, new AbortController().signal).then(match => {
      lyricPicks.delete(key)
      lyricPicks.set(key, { track: match?.track ?? null, expiresAt: Date.now() + PICK_MISS_TTL_MS })
      while (lyricPicks.size > MAX_LYRIC_PICKS) lyricPicks.delete(lyricPicks.keys().next().value!)
      return match
    }).finally(() => pickJobs.delete(key))
    pickJobs.set(key, job)
  }
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(cancelled())
    const abort = () => reject(cancelled())
    signal.addEventListener('abort', abort, { once: true })
    job!.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

async function runLyricPick(track: Track, identified: Identification, signal: AbortSignal): Promise<TrackMatchResult | null> {
  const scored = scoreBilibiliLyricCandidates(track, identified.pool ?? [])
  if (!scored.length) return null
  let pick = pickBilibiliLyricCandidate(scored)
  if (!pick || !pick.artist) {
    const clues = await lyricClues(track, signal)
    if (clues.length) {
      const { fetchLyrics } = await import('./lyrics-fetch')
      const checked = new Set<string>()
      for (const item of scored) {
        if (checked.size >= VERIFY_CANDIDATES) break
        if (item.track.source !== 'netease' && item.track.source !== 'qq') continue
        const recording = `${normalizeMatchText(item.track.name)}#${normalizeMatchText(item.track.artist)}`
        if (checked.has(recording)) continue
        checked.add(recording)
        const lyrics = await fetchLyrics(item.track, [], signal, false, false, false, 'guest').catch(() => null)
        if (signal.aborted) throw cancelled()
        if (lyrics?.main.length) item.verified = lyricsContainClue(lyrics.main.map(line => line.text).join('\n'), clues)
      }
      pick = pickBilibiliLyricCandidate(scored)
    }
  }
  return pick && { track: pick.track, score: 80 }
}

/** 取词用身份：严格识别，认不出时按多平台评分。非原唱录音（演奏、翻唱、现场等）不取原曲歌词。 */
export async function resolveBilibiliLyricIdentity(track: Track, signal?: AbortSignal): Promise<TrackMatchResult | null> {
  const identified = await identify(track, signal)
  if (isNonOriginalBilibiliVideo(track) && !userConfirmed(track)) return null
  if (identified.match) return identified.match
  return pickLyricIdentity(track, identified, signal ?? new AbortController().signal)
}

export function clearBilibiliSongIdentityCache(): void {
  for (const job of pending.values()) job.controller.abort()
  pending.clear()
  cache.clear()
  lyricPicks.clear()
  pickJobs.clear()
}
