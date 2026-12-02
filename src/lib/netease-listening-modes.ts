import { isProviderParticipating, useProviderStore } from '../stores/providers'
import { usePlayerStore } from '../stores/player'
import { usePlaylistStore } from '../stores/playlist'
import { useSettingsStore } from '../stores/settings'
import type { Track } from '../types/domain'
import { api } from './api'
import { beginPlaybackIntent, isCurrentPlaybackIntent } from './playback-intent'
import { providerAccountSession } from './provider-account-session'
import { queueDisplayOrder } from './queue-display'

export type NeteaseListeningMode = 'heartbeat' | 'roam'

const HISTORY_KEEP = 30
const REFILL_WHEN_LEFT = 2
const RETRY_DELAY_MS = 30_000

function listeningContext(value: unknown) {
  const match = typeof value === 'string' ? /^netease-radio:(heartbeat|roam):(\d+):\d+$/.exec(value) : null
  return match ? { mode: match[1] as NeteaseListeningMode, account: Number(match[2]) } : null
}

export function neteaseListeningMode(value: unknown, account: number): NeteaseListeningMode | null {
  const context = listeningContext(value)
  return context?.account === account ? context.mode : null
}

function requestTracks(mode: NeteaseListeningMode, signal: AbortSignal, exclude?: string) {
  return api.get<{ tracks: Track[]; noLikes?: boolean }>('/api/netease/listening-modes/tracks', { mode, exclude }, { signal })
}

let starting: AbortController | undefined

/** 探索页静默预取一批曲目：卡片显示首曲封面，点开时用同一批开播，封面即第一首。 */
export async function prefetchNeteaseListeningMode(mode: NeteaseListeningMode, signal: AbortSignal): Promise<Track[]> {
  return (await requestTracks(mode, signal)).tracks.filter(track => track.source === 'netease')
}

function prefetchedTracks(value: unknown): Track[] | null {
  if (!Array.isArray(value) || value.length === 0) return null
  return value.every(track => track && typeof track === 'object' && (track as Track).source === 'netease') ? value as Track[] : null
}

/** 在播放宿主发起点播。新选曲、暂停与账号变化都可作废尚未返回的选曲。 */
export async function startNeteaseListeningMode(mode: unknown, prefetched?: unknown): Promise<'started' | 'cancelled' | 'no-likes' | 'failed'> {
  if ((mode !== 'heartbeat' && mode !== 'roam') || !isProviderParticipating('netease')) return 'cancelled'
  const intent = beginPlaybackIntent()
  const account = providerAccountSession('netease')
  starting?.abort()
  const controller = new AbortController()
  starting = controller
  const sameAccount = () => account === providerAccountSession('netease') && isProviderParticipating('netease')
  const off = useProviderStore.subscribe(() => {
    if (!sameAccount()) controller.abort()
  })
  const current = () => !controller.signal.aborted && sameAccount() && isCurrentPlaybackIntent(intent)
  try {
    const { tracks, noLikes } = prefetchedTracks(prefetched) ? { tracks: prefetchedTracks(prefetched)!, noLikes: false }
      : await requestTracks(mode, controller.signal)
    if (!current()) return 'cancelled'
    if (!tracks.length) return noLikes ? 'no-likes' : 'failed'
    usePlaylistStore.getState().setQueue(tracks, 0, `netease-radio:${mode}:${account}:${intent}`)
    return 'started'
  } catch {
    return current() ? 'failed' : 'cancelled'
  } finally {
    off()
    if (starting === controller) starting = undefined
  }
}

function queuePosition() {
  const { queue, queueIndex, shuffleOrder } = usePlaylistStore.getState()
  return queueDisplayOrder(queue.length, queueIndex, shuffleOrder, useSettingsStore.getState().playMode)
}

/** 在后台队列即将耗尽时补货，失败保留现有曲目并延迟重试。 */
export function initNeteaseListeningModes(): () => void {
  let owner: unknown
  let request: AbortController | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  let stopped = false

  function reset() {
    request?.abort()
    request = undefined
    clearTimeout(retry)
    retry = undefined
  }

  function refillIfNeeded() {
    if (stopped) return
    const state = usePlaylistStore.getState()
    if (state.queueContextId !== owner) {
      owner = state.queueContextId
      reset()
    }
    const account = providerAccountSession('netease')
    const context = listeningContext(owner)
    if (!context) return
    if (context.account !== account || !isProviderParticipating('netease')) {
      usePlaylistStore.setState({ queueContextId: null })
      return
    }
    const player = usePlayerStore.getState()
    // 刷歌会暂存原队列，只有当前播放器仍在此模式才补货。
    if (player.contextId !== owner) {
      reset()
      return
    }
    if (request || retry || (player.status !== 'loading' && player.status !== 'playing')) return
    const { indices, currentDisplayIndex } = queuePosition()
    if (currentDisplayIndex < 0 || indices.length - currentDisplayIndex - 1 > REFILL_WHEN_LEFT) return
    const exclude = indices.slice(Math.max(0, currentDisplayIndex - HISTORY_KEEP))
      .map(index => state.queue[index]).filter(track => track.source === 'netease').map(track => String(track.id)).join(',')
    const controller = new AbortController()
    request = controller
    const activeContext = owner
    const current = () => !stopped && request === controller && usePlaylistStore.getState().queueContextId === activeContext
      && usePlayerStore.getState().contextId === activeContext
      && account === providerAccountSession('netease') && isProviderParticipating('netease')
    const retryLater = () => {
      retry = setTimeout(() => {
        retry = undefined
        refillIfNeeded()
      }, RETRY_DELAY_MS)
    }
    void requestTracks(context.mode, controller.signal, exclude).then(async ({ tracks }) => {
      if (!current()) return
      if (!await usePlaylistStore.getState().addManyToQueue(tracks)) {
        if (current()) retryLater()
        return
      }
      if (!current()) return
      const position = queuePosition()
      const expired = position.indices.slice(0, Math.max(0, position.currentDisplayIndex - HISTORY_KEEP))
      for (const index of expired.sort((a, b) => b - a)) usePlaylistStore.getState().removeQueueItem(index)
    }).catch(() => {
      if (current()) retryLater()
    }).finally(() => {
      if (request === controller) request = undefined
    })
  }

  const offQueue = usePlaylistStore.subscribe((state, previous) => {
    if (state.queueIndex !== previous.queueIndex || state.queueContextId !== previous.queueContextId
      || state.queue !== previous.queue || state.shuffleOrder !== previous.shuffleOrder) refillIfNeeded()
  })
  const offPlayer = usePlayerStore.subscribe((state, previous) => {
    if (state.status !== previous.status || state.contextId !== previous.contextId) refillIfNeeded()
  })
  const offProvider = useProviderStore.subscribe(refillIfNeeded)
  return () => {
    stopped = true
    starting?.abort()
    reset()
    offQueue()
    offPlayer()
    offProvider()
  }
}
