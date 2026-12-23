import { usePlayerStore } from '../stores/player'
import { usePlaylistStore } from '../stores/playlist'
import { markRoamHeard, nextRoamTracks, noteRoamListen } from '../stores/roam-radio'
import { initRadioRefill } from './radio-refill'
import { isRoamContext } from './roam-radio-context'

/** 放了没多久就切走算跳过。 */
const SKIP_SECONDS = 30
const ERROR_SKIP_MS = 1500
const MAX_ERRORS = 5

/** 播放宿主内运行：续歌、记下听过与跳过的歌，遇到放不了的歌自动换下一首。 */
export function initRoamRadio(): () => void {
  const stopRefill = initRadioRefill({ owns: isRoamContext, load: () => nextRoamTracks() })
  let position = 0
  let errors = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  const roaming = () => isRoamContext(usePlaylistStore.getState().queueContextId)
  const same = (a: { source: string; id: unknown } | null, b: { source: string; id: unknown } | null) =>
    a?.source === b?.source && String(a?.id) === String(b?.id)

  const unsubscribe = usePlayerStore.subscribe((state, previous) => {
    if (!same(state.currentTrack, previous.currentTrack)) {
      clearTimeout(timer)
      if (roaming()) {
        const length = previous.duration || (previous.currentTrack?.duration ?? 0) / 1000
        if (previous.currentTrack && position > 0) {
          noteRoamListen(previous.currentTrack, position < Math.min(SKIP_SECONDS, length ? length * 0.3 : SKIP_SECONDS))
        }
        if (state.currentTrack) markRoamHeard(state.currentTrack)
      }
      position = 0
    } else if (state.position > 0) position = state.position

    if (state.status === previous.status) return
    if (state.status === 'playing') errors = 0
    // 所有来源都放不了时，播放器停在 idle 并保留当前歌；主动停止会清掉当前歌。
    if (state.status !== 'idle' || !state.currentTrack || !roaming() || errors >= MAX_ERRORS) return
    errors++
    const failed = state.currentTrack
    clearTimeout(timer)
    timer = setTimeout(() => {
      const now = usePlayerStore.getState()
      if (roaming() && now.status === 'idle' && same(now.currentTrack, failed)) usePlaylistStore.getState().next()
    }, ERROR_SKIP_MS)
  })

  return () => {
    clearTimeout(timer)
    unsubscribe()
    stopRefill()
  }
}
