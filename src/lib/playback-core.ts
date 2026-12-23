import type { AudioEngine, AudioEngineCallbacks, PlaybackStatus } from './audio-engine'
import type { AppleMusicPlayback, ApplePlaybackState } from './apple-music-playback'
import type { PlaybackResolver, PlaybackAttempt, PlaybackResolution, PlaybackSourcePreferences } from './playback-resolver'
import type { OfflineCacheStatus } from './offline-cache'
import type { PreloadedResolution } from './track-preload'
import {
  canUseOriginPlaybackShortcut,
  mediaFailureReasonFromPlayError,
  playbackStatusForEngineEvent,
  shouldRecoverAfterOutputDeviceChange,
  shouldAutoplayPlaybackReload,
} from './playback-load-policy'
import { SOURCE_BRAND } from './source-brand'
import { ListeningClock } from './listening-clock'
import { accompanimentId, accompanimentOriginal } from './karaoke-library'
import { isFallbackOnlyProvider, isProviderId, type PlaybackCandidate, type ProviderId, type QualityOption } from '../providers/types'
import type { Track, AudioQuality, MusicSource } from '../types/domain'

const FALLBACK_UNPLAYABLE_MESSAGE = '这首歌暂时无法播放，可以换一首试试'
const EMPTY_FREQUENCY = new Uint8Array(0)

// 实际听满 20 秒或播放过歌曲的 60%，避免快速切歌也上报。
const SCROBBLE_MIN_SECONDS = 20

export type PlaybackEngine = Pick<AudioEngine,
  'load' | 'play' | 'pause' | 'seek' | 'setVolume' | 'setPlaybackRate' | 'clearSource'
  | 'getFrequencyData' | 'hasSource' | 'position' | 'destroy'
> & Partial<Pick<AudioEngine, 'preloadAudio' | 'waitForPreload' | 'releasePreloads' | 'fadeTo' | 'fadeNextEntry' | 'setKaraoke' | 'prepareAlternate' | 'armNext' | 'disarmNext'>>
type ApplePlayback = Pick<AppleMusicPlayback, 'load' | 'command' | 'stop' | 'lyricPosition'>
type PlaybackResolverPort = Pick<PlaybackResolver,
  'sourceOrder' | 'attempts' | 'failureMessage' | 'next' | 'abort' | 'complete'
  | 'completeExternal' | 'ignoreUrl' | 'recordExternalMediaFailure'
> & Partial<Pick<PlaybackResolver, 'defersTrial'>>

export interface TrackTransition {
  mode: 'off' | 'gapless' | 'crossfade'
  /** 交叉淡化秒数，仅 crossfade 生效 */
  seconds: number
}

/** 进入当前曲最后这么多秒（再加淡化时长）才预备下一首，避免整首歌都占着第二份下载。 */
const ARM_AHEAD_SEC = 30

export interface PlaybackCoreDependencies {
  getState(): PlaybackPlayer
  setState(state: Partial<PlaybackPlayer>): void
  createEngine(callbacks: AudioEngineCallbacks): PlaybackEngine
  createApplePlayback(onState: (state: ApplePlaybackState) => void): ApplePlayback
  createResolver(track: Track, quality: AudioQuality, preferences: PlaybackSourcePreferences): PlaybackResolverPort
  getQuality(): AudioQuality
  setQuality(quality: AudioQuality): void
  subscribeQuality(listener: (quality: AudioQuality) => void): () => void
  getSourcePreferences(): PlaybackSourcePreferences
  isParticipating(source: ProviderId): boolean
  subscribeProviders(listener: () => void): () => void
  subscribeAccompaniments?(listener: () => void): () => void
  resolvePending(track: Track): Promise<Track>
  localAudioUrl(track: Track): string | null
  findAccompaniment(track: Track, id?: string): Track | null
  fetchOfflineStatus(track: Track): Promise<OfflineCacheStatus>
  offlineFileUrl(status: OfflineCacheStatus, track: Track): string | null
  getPreloadedResolution(track: Track, quality: AudioQuality): PreloadedResolution | undefined
  /** 相邻曲预解析过期时重新取地址，完成后再读 getPreloadedResolution。 */
  refreshPreloadedResolution?(track: Track, quality: AudioQuality): Promise<void>
  /** 自然播完时的歌曲衔接方式；未提供视为关闭。 */
  getTrackTransition?(): TrackTransition
  audioDiskCacheKey(track: Track, quality: string): string
  accountSession(source: 'netease' | 'qq'): number | null
  capturePlaybackAccount(source: 'netease' | 'qq'): Promise<string | null>
  reportPlayback(track: Track, options: { sourceId: unknown; seconds: number; accountToken: string }): Promise<void> | void
  now?(): number
  beginIntent(kind?: 'pause'): void
  notify(message: string): void
  appleSpectrum: {
    requestCapture(): void
    stop(): void
    read(): Uint8Array
  }
}

export interface PlaybackPlayer {
  status: PlaybackStatus
  currentTrack: Track | null
  /** 当前原曲使用的已生成伴奏；切歌清空，不改变队列和歌词身份。 */
  accompaniment: Track | null
  position: number
  /** 显式定位序号，供各窗口区分 seek 与迟到的离散进度采样；不持久化。 */
  seekRevision: number
  duration: number
  volume: number
  quality: AudioQuality
  /** 实际出声的档位标签(服务端返回,如"超清母带");直链/未知时为 null。 */
  currentQuality: string | null
  source: MusicSource
  /** 当前真正交付音频的平台；候选尚未进入 canplay 时为 null。 */
  actualSource: MusicSource | null
  /** 实际用于解析和听歌上报的曲目；内容元数据仍由 currentTrack 提供。 */
  resolvedTrack: Track | null
  /** 在线音源的完整解析结果；本地音乐为 null。 */
  resolution: PlaybackResolution | null
  /** 当前音频实际来自网络、本地离线缓存或本地音乐。 */
  playbackTransport: 'online' | 'offline' | 'local' | 'musickit' | null
  playbackAttempts: PlaybackAttempt[]
  /** 当前曲目的播放语境(来源歌单/专辑 id),随队列传入,供切歌时的听歌打卡上报使用。 */
  contextId: unknown
  /** 播放速度(保留音高),不持久化,重启回 1。 */
  rate: number
  play(opts?: { preservePlaybackIntent?: boolean }): void
  pause(): void
  stop(): void
  toggle(): void
  toggleAccompaniment(): Promise<void>
  selectAccompaniment(id: string | null, expectedTrackKey: string): Promise<void>
  seek(seconds: number): void
  setVolume(v: number): void
  setQuality(q: AudioQuality): void
  setRate(r: number): void
  loadTrack(track: Track, opts?: { startAt?: number; contextId?: unknown; preferredSource?: ProviderId; autoplay?: boolean; preservePlaybackIntent?: boolean; accompaniment?: Track | null; seamless?: boolean }): Promise<void>
  /** 当前曲目仅本次重载时软优先指定平台，不改变全局播放顺序。 */
  preferSourceOnce(source: ProviderId): void
  _lyricPosition(): number
  _engine(): PlaybackEngine
  _frequencyData(): Uint8Array
}

/** 会话编排只通过宿主接口读写状态、控制音频；创建时不注册全局订阅。 */
/** 「最高」档下仍可直接复用的缓存档位；更低的档和音效变体（环绕声 / 鲸云音效）会重新在线解析。 */
const MAX_QUALITY_CACHE_LEVELS = new Set(['lossless', 'hires', 'jymaster'])

/**
 * 缓存的文件是否符合当前所选音质。缓存只记得写入时的档位，
 * 不一致时（包括切换音质后的热重载）改走在线解析，否则切换音质永远听到旧缓存；
 * 平台未登录或已停用时仍用缓存，保证离线可播。
 */
export function offlineQualityUsable(cached: string | undefined, wanted: AudioQuality, online: () => boolean): boolean {
  if (!cached || (wanted === 'max' ? MAX_QUALITY_CACHE_LEVELS.has(cached) : cached === wanted)) return true
  // 档位不符才查平台状态：离线命中本身不依赖登录
  return !online()
}

export function createPlaybackCore(deps: PlaybackCoreDependencies) {
  const get = deps.getState
  const set = deps.setState
  let disposed = false
  let subscriptions: Array<() => void> | null = null

  let engine: PlaybackEngine | null = null
  const now = deps.now ?? (() => performance.now())
  const reports = new Set<Promise<void>>()
  let reportingFlushed = false
  let seeking = false
  let listening: {
    track: Track & { source: 'netease' | 'qq' }
    sourceId: unknown
    accountSession: number
    accountToken: Promise<string | null>
    duration: number
    clock: ListeningClock
  } | null = null

  function listeningPosition(): number {
    const position = engine?.position
    return Number.isFinite(position) ? position! : get().position
  }

  function suspendListening(): void {
    listening?.clock.update(false, listeningPosition(), now(), get().rate)
  }

  function finishListening(): void {
    suspendListening()
    const finished = listening
    listening = null
    if (!finished || finished.duration <= 0) return
    const seconds = Math.floor(finished.clock.seconds)
    if (seconds < 1 || (seconds < SCROBBLE_MIN_SECONDS && finished.clock.mediaSeconds < finished.duration * 0.6)) return
    const { track, accountSession, sourceId } = finished
    const report = finished.accountToken.then((accountToken) => {
      if (!accountToken || deps.accountSession(track.source) !== accountSession) return
      return deps.reportPlayback(track, { sourceId, seconds, accountToken })
    }).catch(() => { /* 上报失败不打断播放；不自动重试造成重复记录。 */ }).finally(() => reports.delete(report))
    reports.add(report)
  }

  function resumeListening(): void {
    if (disposed || reportingFlushed || seeking) return
    const state = get()
    const track = state.resolvedTrack
    if (state.playbackTransport !== 'online' || !track || (track.source !== 'netease' && track.source !== 'qq')) return
    const source = track.source
    const accountSession = deps.accountSession(source)
    if (listening && listening.accountSession !== deps.accountSession(listening.track.source)) listening = null
    if (listening && (listening.track.source !== source || String(listening.track.id) !== String(track.id))) finishListening()
    if (accountSession === null || state.status !== 'playing') return
    if (!listening) {
      listening = {
        track: { ...track, source },
        sourceId: state.currentTrack?.source === source ? state.contextId ?? undefined : undefined,
        accountSession,
        accountToken: deps.capturePlaybackAccount(source).catch(() => null),
        duration: state.duration,
        clock: new ListeningClock(),
      }
      listening.clock.rebase(listeningPosition(), now())
    }
    listening.clock.update(true, listeningPosition(), now(), state.rate)
  }

  async function flushListeningReports(): Promise<void> {
    finishListening()
    reportingFlushed = true
    await Promise.allSettled([...reports])
  }

  // 自然播完的后续走序（切下一首/单曲重播）由 playlist store 决定;
  // 用注册回调解耦,避免 player → playlist 反向导入成环。
  let onTrackEnded: (() => void) | null = null
  function registerTrackEndedHandler(cb: () => void): void {
    onTrackEnded = cb
  }

  // 尚未选曲时由队列决定首次播放目标，所有播放入口共用此路径。
  let onPlayFromQueue: (() => void) | null = null
  function registerPlayFromQueueHandler(cb: () => void): void {
    onPlayFromQueue = cb
  }

  // 自然播完后将要播放的曲目（不改动队列）；单曲循环、队列为空等情况返回 null，不做衔接预备。
  let peekAutoNext: (() => Track | null) | null = null
  function registerAutoNextPeek(cb: () => Track | null): void {
    peekAutoNext = cb
  }

  // 特殊播放模式可在自然结束时优先接管走序；返回 true 表示已处理，不再落到普通队列。
  let onTrackEndedInterceptor: (() => boolean) | null = null
  function registerTrackEndedInterceptor(cb: () => boolean): () => void {
    onTrackEndedInterceptor = cb
    return () => {
      if (onTrackEndedInterceptor === cb) onTrackEndedInterceptor = null
    }
  }

  // loadTrack 会话计数:兜底搜索/URL 解析都是异步窗口,期间用户切歌要丢弃过期结果
  let loadSession = 0
  interface ActivePlayback {
    session: number
    originTrack: Track
    accompaniment: Track | null
    resolver: PlaybackResolverPort | null
    candidate: PlaybackCandidate | null
    candidateKind: 'external' | 'resolver' | 'offline' | 'local'
    offlineStatus?: OfflineCacheStatus
    offlineFallback?: { status: OfflineCacheStatus; url: string }
    engineLoadId: number
    engineLoad?: EngineLoad
    seamless?: boolean
    restored?: PlaybackMetadata
    startAt: number
    /** 仅刷歌允许接管暂停预加载元素 */
    usePreparedAudio: boolean
    advancing: boolean
    fallbackNotified: boolean
    autoplay: boolean
    preferredSource?: ProviderId
    offlineFailed?: boolean
    /** 自然结束已处理上报；切歌不重复上报，单曲重播时重置。 */
    scrobbledOnEnd?: boolean

  }

  interface EngineLoad {
    url: string
    cacheKey?: string
    cacheContext?: Parameters<PlaybackEngine['load']>[3]
  }

  let activePlayback: ActivePlayback | null = null
  type PlaybackMetadata = Pick<PlaybackPlayer, 'actualSource' | 'resolvedTrack' | 'resolution' | 'currentQuality' | 'playbackTransport' | 'playbackAttempts'>
  let originalAudio: {
    load: EngineLoad
    metadata: PlaybackMetadata
    quality: AudioQuality
    candidate: PlaybackCandidate | null
    kind: ActivePlayback['candidateKind']
    offlineStatus?: OfflineCacheStatus
  } | null = null
  let switchFallback: { active: ActivePlayback; state: PlaybackPlayer } | null = null

  /** 已交给引擎静音缓冲的下一首，以及它起播后应提交的候选信息。 */
  interface ArmedNext {
    session: number
    key: string
    track: Track
    kind: 'external' | 'offline' | 'local'
    candidate: PlaybackCandidate | null
    load: EngineLoad
    offlineStatus?: OfflineCacheStatus
    /** 离线文件音质不符而改走在线时，保留它作为在线失败后的兜底 */
    offlineFallback?: { status: OfflineCacheStatus; url: string }
  }
  let armed: ArmedNext | null = null
  /** 正在准备（或已确认无法预备）的下一首，同一会话内不重复尝试。 */
  let arming: { session: number; key: string } | null = null
  /** 引擎已接替出声、等待队列 loadTrack 认领的下一首。 */
  let handoff: { armed: ArmedNext; loadId: number } | null = null

  function trackIdentity(track: Track): string {
    return `${track.source}:${String(track.mid ?? track.id ?? '')}`
  }

  function disarm(): void {
    armed = null
    arming = null
    engine?.disarmNext?.()
  }

  /** 同一张专辑的相邻曲（现场、概念专辑常是连续的）不做淡化，只无缝接上；做法同 Strawberry 的默认设置。 */
  function sameAlbum(a: Track | null, b: Track): boolean {
    const album = (t: Track) => String(t.album ?? '').trim().toLowerCase()
    const artist = (t: Track) => String(t.artists?.[0]?.name ?? t.artist ?? '').trim().toLowerCase()
    return !!a && a.source === b.source && !!album(a) && album(a) === album(b) && artist(a) === artist(b)
  }

  function transitionOverlap(transition: TrackTransition, next: Track): number {
    if (transition.mode !== 'crossfade') return 0
    if (sameAlbum(get().currentTrack, next)) return 0
    const seconds = Math.max(0, Math.min(12, transition.seconds))
    const current = get().duration
    const upcoming = (next.duration ?? 0) / 1000
    // 短曲不让淡化吃掉太多正文
    return Math.min(seconds, current > 0 ? current / 3 : seconds, upcoming > 0 ? upcoming / 3 : seconds)
  }

  /** 播放进度推进时检查是否该预备下一首；条件不满足就撤下已有预备。 */
  function maybeArmNext(position: number): void {
    const eng = engine
    const active = activePlayback
    const transition = deps.getTrackTransition?.()
    const state = get()
    if (!eng?.armNext || !transition || transition.mode === 'off' || !active?.engineLoadId || !active.autoplay
      || active.accompaniment || active.seamless || stopAfterCurrentCb
      || String(state.contextId ?? '').startsWith('shuange:') || !(state.duration > 0)) {
      if (armed || arming) disarm()
      return
    }
    const next = peekAutoNext?.() ?? null
    if (!next || next.pending || next.source === 'apple' || next.source === 'bilibili') {
      if (armed || arming) disarm()
      return
    }
    const overlap = transitionOverlap(transition, next)
    if (state.duration - position > ARM_AHEAD_SEC + overlap) return
    const key = `${trackIdentity(next)}:${state.quality}`
    if (armed && (armed.key !== key || armed.session !== loadSession)) disarm()
    if (armed) {
      eng.armNext({ url: armed.load.url, startAt: 0, cacheKey: armed.load.cacheKey, cacheContext: armed.load.cacheContext }, overlap)
      return
    }
    if (arming?.key === key && arming.session === loadSession) return
    if (arming) disarm()
    arming = { session: loadSession, key }
    void prepareArmed(next, key, loadSession)
  }

  /** 按 loadTrack 的同一取舍算出下一首的起播地址；需要解析器搜索换源的情况不预备。 */
  async function prepareArmed(track: Track, key: string, session: number): Promise<void> {
    const quality = get().quality
    const stale = () => session !== loadSession || arming?.key !== key || arming.session !== session
    let result: Omit<ArmedNext, 'session' | 'key' | 'track'> | null = null
    try {
      if (track.source === 'local') {
        const url = deps.localAudioUrl(track)
        if (url) result = { kind: 'local', candidate: null, load: { url } }
      } else {
        const offlineStatus = await deps.fetchOfflineStatus(track).catch(() => null)
        if (stale()) return
        const offlineUrl = offlineStatus ? deps.offlineFileUrl(offlineStatus, track) : null
        if (offlineStatus && offlineUrl && (offlineStatus.state === 'downloaded'
          || offlineQualityUsable(offlineStatus.quality, quality, () => isProviderId(track.source) && deps.isParticipating(track.source)))) {
          result = { kind: 'offline', candidate: null, load: { url: offlineUrl }, offlineStatus }
        } else if (isProviderId(track.source) && deps.isParticipating(track.source)) {
          const providerState = deps.getSourcePreferences()
          const resolver = deps.createResolver(track, quality, {
            playbackOrder: providerState.playbackOrder.filter(deps.isParticipating),
            preferOriginSource: providerState.preferOriginSource,
            multiSourceFallback: providerState.multiSourceFallback,
          })
          const shortcut = canUseOriginPlaybackShortcut(track.source, resolver.sourceOrder[0])
          resolver.abort()
          if (shortcut) {
            let preloaded = track.url ? undefined : deps.getPreloadedResolution(track, quality)
            if (!track.url && !preloaded && deps.refreshPreloadedResolution) {
              await deps.refreshPreloadedResolution(track, quality)
              if (stale()) return
              preloaded = deps.getPreloadedResolution(track, quality)
            }
            // 试听片段交给普通起播流程找完整音频
            const url = track.url ?? (preloaded?.trial ? undefined : preloaded?.url)
            if (url) {
              const level = preloaded?.level ?? track.quality ?? quality
              const candidate: PlaybackCandidate = {
                source: track.source,
                track,
                quality: { id: level, label: preloaded?.quality ?? (track.url ? '直链' : String(level)), rank: 0 },
                url,
                trial: false,
              }
              result = { kind: 'external', candidate, load: engineLoadFor(track, candidate, !track.url, false),
                offlineFallback: offlineStatus && offlineUrl ? { status: offlineStatus, url: offlineUrl } : undefined }
            }
          }
        }
      }
    } catch {
      result = null
    }
    if (stale() || !result) return
    const transition = deps.getTrackTransition?.()
    if (!transition || transition.mode === 'off') return
    armed = { session, key, track, ...result }
    ensureEngine().armNext?.({ url: result.load.url, startAt: 0, cacheKey: result.load.cacheKey, cacheContext: result.load.cacheContext },
      transitionOverlap(transition, track))
  }

  /** 引擎到衔接点时再核对一遍：队列、播放模式或睡眠定时变了就放弃，等自然结束。 */
  function shouldAdvance(): boolean {
    const active = activePlayback
    const transition = deps.getTrackTransition?.()
    if (!armed || armed.session !== loadSession || !active?.autoplay || !transition || transition.mode === 'off'
      || stopAfterCurrentCb || String(get().contextId ?? '').startsWith('shuange:')) return false
    const next = peekAutoNext?.() ?? null
    return !!next && trackIdentity(next) === trackIdentity(armed.track)
  }

  function handleAdvance(loadId: number): void {
    const current = armed
    armed = null
    arming = null
    if (!current) return
    handoff = { armed: current, loadId }
    trackEnded()
    if (handoff?.loadId === loadId) {
      // 队列没有认领（理论上不会发生）：停下已接替的音频，避免界面与声音不一致。
      handoff = null
      ensureEngine().clearSource()
      set({ status: 'paused' })
    }
  }

  function metadata(state: PlaybackPlayer): PlaybackMetadata {
    const { actualSource, resolvedTrack, resolution, currentQuality, playbackTransport, playbackAttempts } = state
    return { actualSource, resolvedTrack, resolution, currentQuality, playbackTransport, playbackAttempts }
  }
  let outputRecoveryTimer: ReturnType<typeof setTimeout> | null = null

  // 睡眠定时器「播完当前曲再停」:置位后自然播完不走 next,改调该回调(由 sleep-timer store 注册)
  let stopAfterCurrentCb: (() => void) | null = null
  function setStopAfterCurrent(cb: (() => void) | null): void {
    stopAfterCurrentCb = cb
  }

  let applePlayback: ApplePlayback | null = null

  function trackEnded(): void {
    if (activePlayback) activePlayback.autoplay = false
    if (activePlayback && !activePlayback.scrobbledOnEnd) {
      activePlayback.scrobbledOnEnd = true
      finishListening()
    }
    if (stopAfterCurrentCb) {
      deps.beginIntent('pause')
      set({ status: 'paused', position: 0 })
      const cb = stopAfterCurrentCb
      stopAfterCurrentCb = null
      cb()
      return
    }
    if (onTrackEndedInterceptor?.()) return
    set({ status: 'paused', position: 0 })
    onTrackEnded?.()
  }

  function appleCommand(command: Parameters<AppleMusicPlayback['command']>[0]): void {
    const playback = applePlayback
    if (!playback) return
    void playback.command(command).catch(() => {
      if (applePlayback !== playback) return
      set({ status: 'paused' })
      deps.notify('Apple Music 播放控制失败，请重试')
    })
  }

  function createResolver(active: ActivePlayback): PlaybackResolverPort {
    const providerState = deps.getSourcePreferences()
    return deps.createResolver(
      active.originTrack,
      get().quality,
      {
        playbackOrder: providerState.playbackOrder.filter(deps.isParticipating),
        preferOriginSource: providerState.preferOriginSource,
        multiSourceFallback: providerState.multiSourceFallback,
        preferredSource: active.preferredSource,
      }
    )
  }

  function failPlayback(active: ActivePlayback): void {
    if (activePlayback !== active || active.session !== loadSession) return
    finishListening()
    active.resolver?.abort()
    activePlayback = null
    const eng = ensureEngine()
    eng.clearSource()
    set({
      status: 'idle',
      actualSource: null,
      resolvedTrack: null,
      resolution: null,
      playbackTransport: null,
      playbackAttempts: [...(active.resolver?.attempts ?? [])],
    })
    deps.notify(active.resolver?.failureMessage || FALLBACK_UNPLAYABLE_MESSAGE)
  }

  function loadCandidate(
    active: ActivePlayback,
    candidate: PlaybackCandidate,
    kind: 'external' | 'resolver',
    cacheable = true
  ): void {
    if (activePlayback !== active || active.session !== loadSession) return
    suspendListening()
    active.candidate = candidate
    active.candidateKind = kind
    if (candidate.source === 'apple') {
      finishListening()
      ensureEngine().clearSource()
      ensureEngine().setPlaybackRate(1)
      const library = candidate.url.startsWith('apple-music:library:')
      const id = decodeURIComponent(candidate.url.slice(library ? 'apple-music:library:'.length : 'apple-music:'.length))
      let committed = false
      const playback = deps.createApplePlayback((state) => {
        if (applePlayback !== playback || activePlayback !== active || active.session !== loadSession) return
        if (state.status === 'error') {
          deps.appleSpectrum.stop()
          playback.stop()
          applePlayback = null
          activePlayback = null
          set({ status: 'paused', actualSource: null, resolvedTrack: null, resolution: null, playbackTransport: null, currentQuality: null })
          deps.notify(state.error || 'Apple Music 播放失败，请检查网络与订阅状态')
          return
        }
        if (!committed && (state.status === 'playing' || state.status === 'paused')) {
          committed = true
          const resolution = active.resolver?.complete(candidate) ?? null
          set({ actualSource: 'apple', resolvedTrack: candidate.track, resolution, playbackAttempts: [...(resolution?.attempts ?? [])], playbackTransport: 'musickit', currentQuality: 'Apple Music', rate: 1 })
          deps.appleSpectrum.requestCapture()
        } else if (state.status === 'playing' && get().status !== 'playing') {
          deps.appleSpectrum.requestCapture()
        }
        set({
          status: state.status === 'ended' ? 'paused' : state.status,
          position: state.position,
          ...(state.duration > 0 ? { duration: state.duration } : {}),
        })
        if (state.status === 'ended') {
          playback.stop()
          applePlayback = null
          const endedSession = loadSession
          trackEnded()
          // 同步开始下一首 Apple 曲目时保留捕获；队列结束则释放音轨。
          queueMicrotask(() => {
            if (loadSession === endedSession && !applePlayback) deps.appleSpectrum.stop()
          })
        }
      })
      applePlayback = playback
      set({ status: active.autoplay ? 'loading' : 'paused', currentQuality: 'Apple Music', rate: 1 })
      void playback.load(id, library, active.startAt, active.autoplay, get().volume, (candidate.track.duration ?? 0) / 1000).catch((error) => {
        if (applePlayback !== playback || activePlayback !== active) return
        deps.appleSpectrum.stop()
        playback.stop()
        applePlayback = null
        activePlayback = null
        set({ status: 'paused', actualSource: null, resolvedTrack: null, resolution: null, playbackTransport: null, currentQuality: null })
        deps.notify(error instanceof Error ? error.message : '请在设置中登录 Apple Music 后重试')
      })
      return
    }
    const load = engineLoadFor(active.originTrack, candidate, cacheable, !!active.offlineFailed)
    set({
      status: active.autoplay ? 'loading' : 'paused',
      currentQuality: candidate.quality.label,
      actualSource: null,
      resolvedTrack: null,
      resolution: null,
      playbackAttempts: [...(active.resolver?.attempts ?? [])],
    })
    const eng = ensureEngine()
    const loadId = loadOriginal(active, load)
    active.engineLoadId = loadId
    eng.setVolume(get().volume)
    if (active.autoplay) {
      void eng.play().catch((error) => {
        const reason = mediaFailureReasonFromPlayError(error)
        if (!reason || activePlayback !== active || active.engineLoadId !== loadId) return
        void advancePlayback(reason)
      })
    }
  }

  /** 在线候选的引擎加载参数：缓存键与跨源缓存语境，实际起播与衔接预备共用。 */
  function engineLoadFor(originTrack: Track, candidate: PlaybackCandidate, cacheable: boolean, offlineFailed: boolean): EngineLoad {
    // 兜底平台（B 站用户上传视频）的音频只在线播放，不写播放缓存；汽水音乐的缓存与下载未接入（server 端不认 qishui）。
    const cacheKey = candidate.trial || !cacheable || offlineFailed || isFallbackOnlyProvider(candidate.source) || candidate.source === 'qishui'
      ? undefined
      : deps.audioDiskCacheKey(candidate.track, candidate.quality.id)
    const originSource = originTrack.source
    const resolvedSource = candidate.source
    const cacheContext = cacheKey && (originSource === 'netease' || originSource === 'qq' || originSource === 'kugou')
      && (resolvedSource === 'netease' || resolvedSource === 'qq' || resolvedSource === 'kugou')
      ? {
          originSource,
          originId: String(originTrack.id),
          resolvedSource,
          resolvedId: String(candidate.track.mid ?? candidate.track.id),
          quality: String(candidate.quality.id),
        }
      : undefined
    return { url: candidate.url, cacheKey, cacheContext }
  }

  function loadOfflineCandidate(active: ActivePlayback): boolean {
    const fallback = active.offlineFallback
    if (!fallback) return false
    // 只尝试一次；文件损坏后不能从耗尽的在线候选再次回到同一缓存。
    active.offlineFallback = undefined
    deps.appleSpectrum.stop()
    active.candidate = null
    active.candidateKind = 'offline'
    active.offlineStatus = fallback.status
    set({
      status: active.autoplay ? 'loading' : 'paused',
      actualSource: null, resolvedTrack: null, resolution: null,
      playbackTransport: null, currentQuality: null,
    })
    const eng = ensureEngine()
    const loadId = loadOriginal(active, { url: fallback.url })
    active.engineLoadId = loadId
    eng.setVolume(get().volume)
    if (active.autoplay) {
      void eng.play().catch((error) => {
        const reason = mediaFailureReasonFromPlayError(error)
        if (!reason || activePlayback !== active || active.engineLoadId !== loadId) return
        void advancePlayback(reason)
      })
    }
    return true
  }

  async function advancePlayback(reason?: string): Promise<void> {
    const active = activePlayback
    if (!active || active.advancing) return
    if (active.accompaniment) {
      const state = get()
      deps.notify('伴奏文件无法播放，已切回原曲，可在“我的伴奏”中刷新或重新生成')
      await state.loadTrack(active.originTrack, {
        startAt: Math.max(active.startAt, state.position), contextId: state.contextId, autoplay: active.autoplay, preservePlaybackIntent: true,
      })
      return
    }
    if (active.candidateKind === 'offline') {
      // 本次在线回退不得经代理重新读到同一个坏缓存，也不删除用户固定的文件。
      active.offlineFailed = true
      active.resolver ??= createResolver(active)
    }
    if (!active.resolver) {
      failPlayback(active)
      return
    }
    active.advancing = true
    if (reason) {
      suspendListening()
      active.startAt = Math.max(active.startAt, get().position)
      active.engineLoadId = 0
      ensureEngine().clearSource()
    }
    try {
      let candidate: PlaybackCandidate | null
      if (reason && active.candidateKind === 'external' && active.candidate) {
        active.resolver.recordExternalMediaFailure(active.candidate, reason)
        active.candidate = null
        candidate = await active.resolver.next()
      } else {
        candidate = await active.resolver.next(reason)
      }
      if (activePlayback !== active || active.session !== loadSession) return
      if (!candidate) {
        if (!loadOfflineCandidate(active)) failPlayback(active)
        return
      }
      loadCandidate(active, candidate, 'resolver')
    } finally {
      if (activePlayback === active) active.advancing = false
    }
  }

  function loadOriginal(active: ActivePlayback, load: EngineLoad): number {
    active.engineLoad = load
    if (active.seamless) return ensureEngine().load(load.url, ensureEngine().position, load.cacheKey, load.cacheContext, false, true)
    if (active.usePreparedAudio) return ensureEngine().load(load.url, active.startAt, load.cacheKey, load.cacheContext, true)
    return load.cacheKey
      ? ensureEngine().load(load.url, active.startAt, load.cacheKey, load.cacheContext)
      : ensureEngine().load(load.url, active.startAt)
  }

  function commitPlayableCandidate(loadId: number): void {
    const active = activePlayback
    if (!active || active.session !== loadSession || active.engineLoadId !== loadId) return
    commitCandidate(active)
    switchFallback = null
    prepareAccompaniment()
  }

  function prepareAccompaniment(): void {
    const active = activePlayback
    if (!active || !active.engineLoadId) return
    if (!active.accompaniment && active.originTrack.source !== 'apple' && !accompanimentOriginal(active.originTrack)) {
      const stem = deps.findAccompaniment(active.originTrack)
      const url = stem && deps.localAudioUrl(stem)
      if (url) ensureEngine().prepareAlternate?.(url)
    }
  }

  function commitCandidate(active: ActivePlayback): void {
    if (active.restored) {
      set(active.restored)
      resumeListening()
      return
    }
    if (active.candidateKind === 'local') {
      finishListening()
      set({
        actualSource: 'local',
        resolvedTrack: active.accompaniment ?? active.originTrack,
        resolution: null,
        currentQuality: null,
        playbackTransport: 'local',
      })
      return
    }
    if (active.candidateKind === 'offline') {
      finishListening()
      const status = active.offlineStatus
      const resolved = status?.resolved
      const origin = active.originTrack
      set({
        actualSource: resolved?.source ?? origin.source,
        resolvedTrack: resolved ? {
          provider: resolved.source,
          source: resolved.source,
          type: origin.type,
          id: resolved.id,
          mid: resolved.source === 'qq' ? resolved.id : undefined,
          name: resolved.name ?? origin.name,
          artist: resolved.artist ?? origin.artist,
          artists: [],
          duration: origin.duration,
        } : origin,
        resolution: null,
        currentQuality: status?.quality ?? null,
        playbackTransport: 'offline',
      })
      return
    }
    const candidate = active.candidate
    if (!candidate || !deps.isParticipating(candidate.source)) {
      void advancePlayback('PROVIDER_INACTIVE')
      return
    }
    const resolution = active.candidateKind === 'external'
      ? active.resolver?.completeExternal(candidate) ?? null
      : active.resolver?.complete(candidate) ?? null
    if (!resolution) return
    set({
      actualSource: resolution.actualSource,
      resolvedTrack: resolution.resolvedTrack,
      resolution,
      currentQuality: resolution.quality.label,
      playbackAttempts: [...resolution.attempts],
      playbackTransport: 'online',
    })
    resumeListening()
    if (resolution.actualSource !== active.originTrack.source && !active.fallbackNotified) {
      active.fallbackNotified = true
      deps.notify(`已从${SOURCE_BRAND[resolution.actualSource].label}换源播放`)
    }
  }

  function ensureEngine(): PlaybackEngine {
    if (disposed) throw new Error('播放核心已释放')
    if (engine) return engine
    engine = deps.createEngine({
      onPosition: (s) => {
        if (!activePlayback?.engineLoadId || get().currentTrack?.source === 'apple') return
        listening?.clock.sample(s, now())
        set({ position: s })
        resumeListening()
        maybeArmNext(s)
      },
      onDuration: (d) => {
        if (!activePlayback?.engineLoadId || get().currentTrack?.source === 'apple') return
        set({ duration: d })
        if (listening) listening.duration = d
      },
      onStatus: (status) => {
        if (!activePlayback?.engineLoadId || get().currentTrack?.source === 'apple') return
        suspendListening()
        set({ status: playbackStatusForEngineEvent(status, activePlayback.autoplay) })
        resumeListening()
      },
      onSeeking: () => {
        seeking = true
        listening?.clock.rebase(listeningPosition(), now())
        suspendListening()
      },
      onSeeked: () => {
        seeking = false
        listening?.clock.rebase(listeningPosition(), now())
        resumeListening()
      },
      onCanPlay: commitPlayableCandidate,
      onError: (reason, loadId) => {
        const active = activePlayback
        if (active?.engineLoadId !== loadId) return
        if (reason === 'MEDIA_SWITCH_FAILED' && switchFallback) {
          const previous = switchFallback
          switchFallback = null
          activePlayback = previous.active
          activePlayback.session = loadSession
          activePlayback.engineLoadId = loadId
          activePlayback.autoplay = active.autoplay
          if (activePlayback.candidate && activePlayback.candidate.source !== 'apple') {
            activePlayback.resolver = createResolver(activePlayback)
            activePlayback.candidateKind = 'external'
          }
          set({ ...metadata(previous.state), currentTrack: previous.state.currentTrack, accompaniment: previous.state.accompaniment,
            position: ensureEngine().position, status: active.autoplay ? 'playing' : 'paused' })
          resumeListening()
          deps.notify('目标音轨暂时无法切换，已继续播放当前音轨')
          return
        }
        active.restored = undefined
        void advancePlayback(reason)
      },
      onOutputDeviceChange: (wasPlaying) => {
        if (disposed || get().currentTrack?.source === 'apple') return
        const state = get()
        if (!state.currentTrack || !shouldRecoverAfterOutputDeviceChange(state.status, wasPlaying)) return
        const session = loadSession
        if (outputRecoveryTimer) clearTimeout(outputRecoveryTimer)
        outputRecoveryTimer = setTimeout(() => {
          outputRecoveryTimer = null
          const latest = get()
          if (session !== loadSession || !latest.currentTrack || !shouldAutoplayPlaybackReload(latest.status)) return
          void latest.loadTrack(latest.currentTrack, {
            startAt: latest.position,
            contextId: latest.contextId,
            autoplay: true,
            preservePlaybackIntent: true,
            accompaniment: latest.accompaniment,
          })
        }, 200)
      },
      onEnded: () => {
        if (activePlayback?.engineLoadId && get().currentTrack?.source !== 'apple') trackEnded()
      },
      shouldAdvance,
      onAdvance: handleAdvance,
    })
    return engine
  }

  const player: PlaybackPlayer = {
    status: 'idle',
    currentTrack: null,
    accompaniment: null,
    position: 0,
    seekRevision: 0,
    duration: 0,
    volume: 0.8,
    quality: deps.getQuality(),
    currentQuality: null,
    source: 'netease',
    actualSource: null,
    resolvedTrack: null,
    resolution: null,
    playbackTransport: null,
    playbackAttempts: [],
    contextId: null,
    rate: 1,

    play(opts) {
      if (disposed) return
      reportingFlushed = false
      if (!opts?.preservePlaybackIntent) deps.beginIntent()
      if (!get().currentTrack) { onPlayFromQueue?.(); return }
      if (applePlayback) { appleCommand({ type: 'play' }); set({ status: 'loading' }); return }
      if (activePlayback) {
        activePlayback.autoplay = true
        activePlayback.scrobbledOnEnd = false
      }
      if (activePlayback && !activePlayback.engineLoadId && (!activePlayback.candidate || activePlayback.advancing)) {
        set({ status: 'loading' })
        return
      }
      const eng = ensureEngine()
      // 重启恢复态:有曲目但引擎还没加载过源,先按断点位置重新解析加载
      const { currentTrack, position, contextId } = get()
      if (!eng.hasSource && currentTrack) {
        void get().loadTrack(currentTrack, { startAt: position, contextId, preservePlaybackIntent: opts?.preservePlaybackIntent, accompaniment: get().accompaniment })
        return
      }
      void eng.play()
    },
    pause() {
      if (disposed) return
      suspendListening()
      deps.beginIntent('pause')
      if (activePlayback) activePlayback.autoplay = false
      if (applePlayback) { appleCommand({ type: 'pause' }); set({ status: 'paused' }); return }
      ensureEngine().pause()
      set({ status: 'paused' })
    },
    stop() {
      if (disposed) return
      finishListening()
      deps.beginIntent()
      ++loadSession
      originalAudio = null
      switchFallback = null
      activePlayback?.resolver?.abort()
      activePlayback = null
      if (outputRecoveryTimer) clearTimeout(outputRecoveryTimer)
      outputRecoveryTimer = null
      const playback = applePlayback
      applePlayback = null
      playback?.stop()
      deps.appleSpectrum.stop()
      engine?.clearSource()
      if (String(get().contextId).startsWith('shuange:')) engine?.releasePreloads?.()
      set({
        currentTrack: null, accompaniment: null, status: 'idle', position: 0, duration: 0,
        actualSource: null, resolvedTrack: null, resolution: null,
        playbackTransport: null, playbackAttempts: [], currentQuality: null, contextId: null,
      })
      // 当前曲已主动停止，结束“播完当前曲再停”的一次性等待。
      const afterStop = stopAfterCurrentCb
      stopAfterCurrentCb = null
      afterStop?.()
    },
    toggle() {
      if (disposed) return
      const s = get().status
      if (s === 'playing' || s === 'loading') get().pause()
      else get().play()
    },
    async toggleAccompaniment() {
      if (disposed) return
      const state = get()
      const track = state.currentTrack
      if (!track || track.source === 'apple') return
      const original = accompanimentOriginal(track)
      const accompaniment = state.accompaniment || original ? null : deps.findAccompaniment(track)
      if (!state.accompaniment && !original && !accompaniment) {
        deps.notify('这首歌还没有可用伴奏，请先在“更多”中生成')
        return
      }
      await state.selectAccompaniment(accompaniment ? accompanimentId(accompaniment) : null, `${track.source}:${String(track.id)}`)
    },
    async selectAccompaniment(id, expectedTrackKey) {
      if (disposed) return
      const state = get()
      const track = state.currentTrack
      if (!track || track.source === 'apple' || `${track.source}:${String(track.id)}` !== expectedTrackKey) return
      if (id === accompanimentId(state.accompaniment ?? track)) return
      const original = accompanimentOriginal(track)
      const accompaniment = id === null ? null : deps.findAccompaniment(track, id)
      if (id !== null && (!accompaniment || accompanimentId(accompaniment) !== id)) {
        deps.notify('这个伴奏版本暂不可用，请刷新后重试')
        return
      }
      await state.loadTrack(original ?? track, {
        startAt: state.position, contextId: state.contextId,
        autoplay: activePlayback?.autoplay ?? shouldAutoplayPlaybackReload(state.status), accompaniment,
        seamless: !original && !!activePlayback?.engineLoadId && !!ensureEngine().prepareAlternate && state.status !== 'loading',
      })
    },
    seek(seconds) {
      if (disposed) return
      suspendListening()
      listening?.clock.rebase(seconds, now())
      if (activePlayback) activePlayback.startAt = seconds
      const patch = { position: seconds, seekRevision: get().seekRevision + 1 }
      if (applePlayback) { appleCommand({ type: 'seek', seconds }); set(patch); return }
      if (activePlayback?.originTrack.source === 'apple' && !activePlayback.candidate) {
        set(patch)
        return
      }
      ensureEngine().seek(seconds)
      set(patch)
    },
    setVolume(v) {
      if (disposed) return
      if (applePlayback) appleCommand({ type: 'volume', volume: v })
      ensureEngine().setVolume(v)
      set({ volume: v })
    },
    setQuality(q) {
      if (disposed) return
      // 音质以 settings 为单一来源（含持久化），经下方订阅回流到本 store
      deps.setQuality(q)
    },
    setRate(r) {
      if (disposed) return
      suspendListening()
      if (applePlayback) {
        deps.notify('当前音源暂不支持倍速')
        return
      }
      ensureEngine().setPlaybackRate(r)
      set({ rate: r })
      resumeListening()
    },
    async loadTrack(track, opts) {
      if (disposed) return
      // 自然播完时引擎已让预备曲接替出声：同一首、从头自动播放才认领，否则照常重新加载。
      const adopted = handoff && !opts?.seamless && !opts?.accompaniment && opts?.startAt === undefined
        && (opts?.autoplay ?? true) && trackIdentity(handoff.armed.track) === trackIdentity(track) ? handoff : null
      handoff = null
      armed = null
      arming = null
      const seamless = !adopted && !!opts?.seamless && !!activePlayback && ensureEngine().hasSource
      if (seamless && activePlayback) {
        switchFallback ??= { active: activePlayback, state: get() }
        if (!get().accompaniment && activePlayback.engineLoad && get().actualSource) {
          originalAudio = { load: activePlayback.engineLoad, metadata: metadata(get()), quality: get().quality,
            candidate: activePlayback.candidate, kind: activePlayback.candidateKind, offlineStatus: activePlayback.offlineStatus }
        }
      } else {
        originalAudio = null
        switchFallback = null
      }
      reportingFlushed = false
      seeking = false
      suspendListening()
      const previous = get().currentTrack
      if (!previous || previous.source !== track.source || String(previous.id) !== String(track.id)
        || opts?.startAt === undefined || opts.accompaniment) finishListening()
      if (!opts?.preservePlaybackIntent) deps.beginIntent()
      if (track.source !== 'apple') deps.appleSpectrum.stop()
      applePlayback?.stop()
      applePlayback = null
      const eng = ensureEngine()
      // 切歌/重载统一终止旧解析会话，晚到的搜索、URL 和媒体回调都不得写回。
      activePlayback?.resolver?.abort()
      activePlayback = null
      if (!seamless && !adopted) {
        if (String(opts?.contextId ?? '').startsWith('shuange:') && String(get().contextId ?? '').startsWith('shuange:')) eng.clearSource(true)
        else eng.clearSource()
      }
      const session = ++loadSession
      const startAt = opts?.startAt ?? 0
      const autoplay = opts?.autoplay ?? true
      const nextContextId = opts?.contextId ?? null
      const accompaniment = track.source === 'apple' ? null : opts?.accompaniment ?? null
      // Track.duration 约定为毫秒,store.duration 是秒(引擎元数据就绪后会覆盖)
      set({
        currentTrack: track,
        accompaniment,
        source: track.source,
        actualSource: null,
        resolvedTrack: null,
        resolution: null,
        playbackTransport: null,
        playbackAttempts: [],
        contextId: nextContextId,
        status: autoplay ? adopted ? 'playing' : seamless ? get().status : 'loading' : 'paused',
        position: startAt,
        duration: (track.duration ?? 0) / 1000,
        currentQuality: null,
      })

      const active: ActivePlayback = {
        session,
        originTrack: track,
        accompaniment,
        resolver: null,
        candidate: null,
        candidateKind: accompaniment || track.source === 'local' ? 'local' : 'resolver',
        engineLoadId: 0,
        seamless,
        startAt,
        usePreparedAudio: !accompaniment && String(nextContextId).startsWith('shuange:'),
        advancing: false,
        fallbackNotified: false,
        autoplay,
        preferredSource: opts?.preferredSource,
      }
      activePlayback = active

      if (adopted) {
        const { armed: prepared, loadId } = adopted
        active.originTrack = prepared.track
        active.candidate = prepared.candidate
        active.candidateKind = prepared.kind
        active.offlineStatus = prepared.offlineStatus
        active.offlineFallback = prepared.offlineFallback
        active.engineLoad = prepared.load
        if (prepared.candidate) {
          active.resolver = createResolver(active)
          active.resolver.ignoreUrl(prepared.candidate.source, prepared.candidate.url)
        }
        active.engineLoadId = loadId
        eng.setVolume(get().volume)
        commitPlayableCandidate(loadId)
        return
      }

      if (seamless && !accompaniment && originalAudio && originalAudio.quality === get().quality
        && (!isProviderId(originalAudio.metadata.actualSource) || deps.isParticipating(originalAudio.metadata.actualSource))) {
        active.restored = originalAudio.metadata
        active.candidate = originalAudio.candidate
        active.candidateKind = active.candidate ? 'external' : originalAudio.kind
        active.offlineStatus = originalAudio.offlineStatus
        if (active.candidate) active.resolver = createResolver(active)
        active.engineLoadId = loadOriginal(active, originalAudio.load)
        return
      }

      // 补详情也属于当前播放会话；等待期间暂停、恢复和定位沿用同一份意图。
      if (track.pending) {
        track = await deps.resolvePending(track)
        if (activePlayback !== active || active.session !== loadSession) return
        active.originTrack = track
        set({ currentTrack: track, duration: (track.duration ?? 0) / 1000 })
      }

      if (accompaniment || track.source === 'local') {
        // 本地音乐不依赖 track.url:最近播放等场景落盘会剥掉 url、或存的 url 绑定的是
        // 上一会话端口(端口每次随机注入),直接用 track.id 经本地 api 重建当前可用地址。
        // 重建出的就是 127.0.0.1:<port>/api/local/audio,load 侧 isLocalApiUrl 判定成立,
        // 不会套 /api/audio 代理被 SSRF 防护拦掉。
        const localUrl = deps.localAudioUrl(accompaniment ?? track)
        if (!localUrl) {
          if (accompaniment) { await advancePlayback('LOCAL_AUDIO_MISSING'); return }
          eng.clearSource()
          set({ status: 'idle' })
          deps.notify(FALLBACK_UNPLAYABLE_MESSAGE)
          return
        }
        active.engineLoadId = loadOriginal(active, { url: localUrl })
        eng.setVolume(get().volume)
        if (active.autoplay) void eng.play().catch(error => {
          const reason = mediaFailureReasonFromPlayError(error)
          if (accompaniment && reason && activePlayback === active) void advancePlayback(reason)
        })
        return
      }

      // 在线曲目先查本地离线索引；命中时不依赖平台登录或网络，媒体文件失效则回到解析器降级链。
      const offlineStatus = await deps.fetchOfflineStatus(track).catch(() => null)
      if (activePlayback !== active || active.session !== loadSession) return
      const offlineUrl = offlineStatus ? deps.offlineFileUrl(offlineStatus, track) : null
      // 手动优先的平台与缓存实际音源不一致时，交给解析器按本次选择起播。
      const canUseOfflineCache = !active.preferredSource
        || active.preferredSource === (offlineStatus?.resolved?.source ?? track.source)
      if (offlineStatus && offlineUrl && canUseOfflineCache) {
        // 音质不符时先尝试在线升级；账号有效不代表网络可用，保留文件供候选耗尽后兜底。
        active.offlineFallback = { status: offlineStatus, url: offlineUrl }
        // 已下载的文件是用户自己的那一份，不因音质设置改走在线。
        if (offlineStatus.state === 'downloaded' || offlineQualityUsable(offlineStatus.quality, get().quality, () => isProviderId(track.source) && deps.isParticipating(track.source))) {
          loadOfflineCandidate(active)
          return
        }
      }

      const resolver = createResolver(active)
      active.resolver = resolver
      // 自带直链或相邻曲目预解析命中时先起播；媒体失败仍会回到同一 resolver 会话继续降级。
      const originAvailable = deps.isParticipating(track.source)
      const canUseOriginShortcut = canUseOriginPlaybackShortcut(track.source, resolver.sourceOrder[0])
      const preloadedResolution = track.source !== 'apple' && originAvailable && canUseOriginShortcut && !track.url
        ? deps.getPreloadedResolution(track, get().quality)
        : undefined
      // 有兜底平台时预解析到的试听片段不抢先起播，交给解析器先找完整音频。
      const preloaded = preloadedResolution?.trial && resolver.defersTrial ? undefined : preloadedResolution
      const externalUrl = track.source !== 'apple' && originAvailable && canUseOriginShortcut ? track.url ?? preloaded?.url : undefined
      if (externalUrl) {
        resolver.ignoreUrl(track.source, externalUrl)
        const level = preloaded?.level ?? track.quality ?? get().quality
        const quality: QualityOption = {
          id: level,
          label: preloaded?.quality ?? (track.url ? '直链' : String(level)),
          rank: 0,
        }
        loadCandidate(active, {
          source: track.source,
          track,
          quality,
          url: externalUrl,
          trial: !!preloaded?.trial,
        }, 'external', !track.url)
        return
      }
      await advancePlayback()
    },

    preferSourceOnce(source) {
      if (disposed) return
      const state = get()
      if (!state.currentTrack || !deps.isParticipating(source)) return
      void state.loadTrack(state.currentTrack, {
        startAt: state.position,
        contextId: state.contextId,
        preferredSource: source,
        autoplay: shouldAutoplayPlaybackReload(state.status),
      })
    },

    _lyricPosition: () => applePlayback?.lyricPosition ?? get().position,
    _engine: ensureEngine,
    _frequencyData: () => disposed ? EMPTY_FREQUENCY : get().playbackTransport === 'musickit' && get().status === 'playing'
      ? deps.appleSpectrum.read()
      : get().playbackTransport === 'musickit' ? EMPTY_FREQUENCY : ensureEngine().getFrequencyData()
  }

  // 音质/平台同步属于核心宿主生命周期，不能由页面挂载和卸载决定。
  function syncQuality(quality: AudioQuality): void {
    if (disposed || quality === get().quality) return
    set({ quality })
    const state = get()
    if (state.currentTrack && !state.accompaniment && state.currentTrack.source !== 'apple' && !state.currentTrack.url
      && shouldAutoplayPlaybackReload(state.status)) {
      void state.loadTrack(state.currentTrack, {
        startAt: state.position,
        contextId: state.contextId,
        preservePlaybackIntent: true,
      })
    }
  }

  function syncProviders(): void {
    if (listening && listening.accountSession !== deps.accountSession(listening.track.source)) listening = null
    const active = activePlayback
    const candidateSource = active?.candidate?.source
    if (disposed || !active || !candidateSource || deps.isParticipating(candidateSource)) return
    const state = get()
    if (!state.currentTrack) return
    active.resolver?.abort()
    void state.loadTrack(state.currentTrack, {
      startAt: state.position,
      contextId: state.contextId,
      autoplay: shouldAutoplayPlaybackReload(state.status),
      preservePlaybackIntent: true,
    })
  }

  function start(): void {
    if (disposed || subscriptions) return
    subscriptions = [deps.subscribeQuality(syncQuality), deps.subscribeProviders(syncProviders)]
    if (deps.subscribeAccompaniments) subscriptions.push(deps.subscribeAccompaniments(prepareAccompaniment))
    syncQuality(deps.getQuality())
    syncProviders()
  }

  /** 终止本实例；不触发睡眠回调或改写最后快照，宿主可先持久化再释放。 */
  function dispose(): void {
    if (disposed) return
    finishListening()
    disposed = true
    ++loadSession
    for (const unsubscribe of subscriptions ?? []) unsubscribe()
    subscriptions = null
    activePlayback?.resolver?.abort()
    activePlayback = null
    originalAudio = null
    switchFallback = null
    if (outputRecoveryTimer) clearTimeout(outputRecoveryTimer)
    outputRecoveryTimer = null
    const playback = applePlayback
    applePlayback = null
    playback?.stop()
    deps.appleSpectrum.stop()
    const previousEngine = engine
    engine = null
    previousEngine?.destroy()
    onTrackEnded = null
    onPlayFromQueue = null
    onTrackEndedInterceptor = null
    peekAutoNext = null
    stopAfterCurrentCb = null
    armed = null
    arming = null
    handoff = null
  }

  return {
    player,
    start,
    dispose,
    flushListeningReports,
    registerTrackEndedHandler,
    registerPlayFromQueueHandler,
    registerTrackEndedInterceptor,
    registerAutoNextPeek,
    setStopAfterCurrent,
  }
}
