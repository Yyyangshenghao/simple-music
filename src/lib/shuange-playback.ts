import { initShuangeSession, useShuangeStore } from '../stores/shuange'
import { registerTrackEndedInterceptor, usePlayerStore } from '../stores/player'
import { useNavigationStore } from '../stores/navigation'
import { useSleepTimerStore } from '../stores/sleep-timer'
import { currentPlaybackIntent, isCurrentPlaybackIntent } from './playback-intent'
import { clipFadeOutSeconds, shouldAdvanceShuangeClip, shouldReleaseShuangeAdvanceLock } from './shuange-playback-policy'

/** 放不出来的歌停留这么久再跳过，让提示看得清。 */
const UNPLAYABLE_SKIP_MS = 1200
/** 连续这么多首都放不出来就停下，多半是网络或账号问题，不再空转。 */
const UNPLAYABLE_LIMIT = 3

let stopShuangePlayback: (() => void) | undefined

/** 导航决定会话进入/离开，界面卸载不结束刷歌；片段与自然结束走同一推进入口。 */
export function initShuangePlayback(): () => void {
  if (stopShuangePlayback) return stopShuangePlayback
  const stopSession = initShuangeSession()
  let stopped = false
  let revision = 0
  let advancing = false
  const advance = (ended = false) => {
    // 到点后等待整曲自然结束，由播放核心的播完即停闸门接管。
    if (stopped || useSleepTimerStore.getState().phase === 'finishing-track') return false
    const state = useShuangeStore.getState()
    const track = state.feed[state.index]
    const player = usePlayerStore.getState()
    const current = player.currentTrack
    if (!state.active) return false
    // 仅已接管的片段在换曲加载中吞掉旧 ended；首屏等推荐仍保留原队列行为。
    if (state.loading) return ended && String(player.contextId).startsWith('shuange:') && !!current
      && state.feed.some(item => item.source === current.source && String(item.id) === String(current.id))
    if (!state.offset || state.offset.endSec <= state.offset.startSec
      || !track || !current || track.source !== current.source || String(track.id) !== String(current.id)) return false
    // 失败后保留刷歌接管 等待用户重试避免每次进度都补货
    if (state.error) return true
    if (advancing) return true
    advancing = true
    const request = revision
    const intent = currentPlaybackIntent()
    const beforeIndex = state.index
    const release = () => {
      const latest = useShuangeStore.getState()
      if (!stopped && revision === request && latest.active && latest.error) usePlayerStore.getState().pause()
      if (!stopped && revision === request && shouldReleaseShuangeAdvanceLock(beforeIndex, latest.index, latest.active)) advancing = false
    }
    void state.next(() => !stopped && revision === request && isCurrentPlaybackIntent(intent)
      && useSleepTimerStore.getState().phase !== 'finishing-track').then(release, release)
    return true
  }
  const stopState = useShuangeStore.subscribe((state, previous) => {
    if (state.active !== previous.active || state.index !== previous.index || state.offset !== previous.offset
      || state.feed[state.index] !== previous.feed[previous.index]) {
      ++revision
      advancing = false
    }
    if (stopped) return
    if (state.full !== previous.full || state.offset !== previous.offset || state.index !== previous.index) syncFade()
    if (state.loading !== previous.loading || state.error !== previous.error) syncUnplayable()
  })
  /** 当前卡片就是播放器里的这首时返回真；切歌途中两边会短暂不一致。 */
  const showing = () => {
    const { active, feed, index } = useShuangeStore.getState()
    const track = feed[index]
    const current = usePlayerStore.getState().currentTrack
    return active && !!track && !!current && track.source === current.source && String(track.id) === String(current.id)
  }

  // 片段结尾渐出；转为听全曲、拖回片段中间或改长片段时把音量拉回来。
  let faded = false
  const syncFade = () => {
    const state = useShuangeStore.getState()
    const player = usePlayerStore.getState()
    const seconds = showing() && !state.full && !state.error && useSleepTimerStore.getState().phase !== 'finishing-track'
      ? clipFadeOutSeconds(player.position, player.status, state.offset, player.rate) : null
    if ((seconds !== null) === faded) return
    faded = seconds !== null
    if (typeof Audio === 'undefined') return
    const engine = usePlayerStore.getState()._engine()
    if (seconds !== null) engine?.fadeTo?.(0, seconds)
    else if (showing() && !state.loading) engine?.fadeTo?.(1, 0.25)
  }

  // 解析不到可播放地址时播放器落回空闲，自动换下一首。
  let skipTimer: ReturnType<typeof setTimeout> | undefined
  let failures = 0
  const clearSkip = () => { clearTimeout(skipTimer); skipTimer = undefined }
  const syncUnplayable = () => {
    const state = useShuangeStore.getState()
    const { status } = usePlayerStore.getState()
    if (status === 'playing') failures = 0
    if (!showing() || state.loading || state.error || status !== 'idle') { clearSkip(); return }
    if (skipTimer) return
    if (failures >= UNPLAYABLE_LIMIT) {
      failures = 0
      useShuangeStore.setState({ error: '连续几首都放不出来，请检查网络或音源后重试' })
      return
    }
    skipTimer = setTimeout(() => {
      skipTimer = undefined
      failures++
      void useShuangeStore.getState().next(() => !stopped && showing() && usePlayerStore.getState().status === 'idle').catch(() => {})
    }, UNPLAYABLE_SKIP_MS)
  }

  const stopPlayer = usePlayerStore.subscribe((player) => {
    if (stopped) return
    syncFade()
    syncUnplayable()
    if (useShuangeStore.getState().full) return
    if (shouldAdvanceShuangeClip(player.position, player.status, useShuangeStore.getState().offset)) advance()
  })
  const stopEnded = registerTrackEndedInterceptor(() => {
    const consumed = advance(true)
    // 已播完但仍在等补货时确实没有出声；到点应立即结束，不能再等一次 ended。
    if (consumed && !useShuangeStore.getState().loading) usePlayerStore.setState({ status: 'paused', position: 0 })
    return consumed
  })
  const syncNavigation = () => {
    if (stopped) return
    const state = useShuangeStore.getState()
    if (useNavigationStore.getState().currentView === 'shuange') {
      if (!state.active) void state.enter()
    } else if (state.active) state.leave()
  }
  const stopNavigation = useNavigationStore.subscribe((state, previous) => {
    if ((state.currentView === 'shuange') !== (previous.currentView === 'shuange')) syncNavigation()
  })
  syncNavigation()
  stopShuangePlayback = () => {
    if (stopped) return
    stopped = true
    clearSkip()
    stopState()
    stopPlayer()
    stopEnded()
    stopNavigation()
    stopSession()
    stopShuangePlayback = undefined
  }
  return stopShuangePlayback
}
