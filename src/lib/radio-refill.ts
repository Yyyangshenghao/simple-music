import { usePlaylistStore } from '../stores/playlist'
import { useSettingsStore } from '../stores/settings'
import { queueDisplayOrder } from './queue-display'
import type { Track } from '../types/domain'

const REFILL_WHEN_LEFT = 3
const HISTORY_KEEP = 30
const RETRY_DELAY_MS = 30_000

function queuePosition() {
  const { queue, queueIndex, shuffleOrder } = usePlaylistStore.getState()
  return queueDisplayOrder(queue.length, queueIndex, shuffleOrder, useSettingsStore.getState().playMode)
}

/** 当前歌之后还没放到的歌，按实际播放顺序给出队列下标。 */
export function upcomingIndices(): number[] {
  const { indices, currentDisplayIndex } = queuePosition()
  return currentDisplayIndex < 0 ? [] : indices.slice(currentDisplayIndex + 1)
}

/** 从大到小移除，前面的下标不受影响。 */
export function removeQueueIndices(indices: number[]): void {
  for (const index of [...indices].sort((a, b) => b - a)) usePlaylistStore.getState().removeQueueItem(index)
}

function trimHistory(): void {
  const { indices, currentDisplayIndex } = queuePosition()
  removeQueueIndices(indices.slice(0, Math.max(0, currentDisplayIndex - HISTORY_KEEP)))
}

interface RadioRefillOptions {
  /** 队列属于这种连续播放时返回 true。 */
  owns(contextId: unknown): boolean
  available?(): boolean
  load(contextId: string): Promise<Track[]>
  now?: () => number
}

/**
 * 连续播放：队列快播完时要下一批，只要还在同一语境就一直续上；同时丢掉较早播过的歌，让它们之后还能再回来。
 * 在播放宿主内运行：队列只在这里变动，主窗口经远程动作转发。
 */
export function initRadioRefill({ owns, available = () => true, load, now = Date.now }: RadioRefillOptions): () => void {
  let loadingContext: string | null = null
  let retryAt = 0
  let stopped = false

  async function refill(context: string) {
    loadingContext = context
    try {
      const tracks = await load(context)
      if (stopped || usePlaylistStore.getState().queueContextId !== context) return
      trimHistory()
      const added = await usePlaylistStore.getState().addManyToQueue(tracks)
      if (!added) retryAt = now() + RETRY_DELAY_MS
    } catch {
      // 补不上时队列按原样循环，稍后再试，不打断正在播放的歌。
      retryAt = now() + RETRY_DELAY_MS
    } finally {
      if (loadingContext === context) loadingContext = null
    }
  }

  function check() {
    const { queueContextId, queueIndex } = usePlaylistStore.getState()
    if (!owns(queueContextId) || queueIndex < 0 || loadingContext === queueContextId || now() < retryAt || !available()) return
    if (upcomingIndices().length <= REFILL_WHEN_LEFT) void refill(queueContextId as string)
  }

  const unsubscribe = usePlaylistStore.subscribe((state, previous) => {
    if (state.queueIndex === previous.queueIndex && state.queueContextId === previous.queueContextId) return
    if (state.queueContextId !== previous.queueContextId) retryAt = 0
    check()
  })
  // 重启后恢复的队列可能正停在末尾。
  check()

  return () => {
    stopped = true
    unsubscribe()
  }
}
