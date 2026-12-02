import { useEffect, useRef, useState } from 'react'
import { BROWSE_CACHE_MAX_AGE_MS, getCachedProviderData, requestProviderData } from '../../lib/provider-request-cache'
import { providerFor } from '../../providers/registry'
import type { Playlist, Track } from '../../types/domain'
import { neteaseListeningMode, prefetchNeteaseListeningMode, startNeteaseListeningMode, type NeteaseListeningMode } from '../../lib/netease-listening-modes'
import { providerAccountSession } from '../../lib/provider-account-session'
import { usePlayerStore } from '../../stores/player'
import { usePlaylistStore } from '../../stores/playlist'
import { useProviderStore } from '../../stores/providers'
import { EqIndicator } from '../ui/EqIndicator'
import { HeroCard } from './HeroCard'
import styles from './NeteaseListeningModes.module.css'

const MODES = [
  { id: 'heartbeat', label: '心动模式', hint: '从红心歌曲出发连续播放', glyph: 'M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.6 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10Z' },
  { id: 'roam', label: '私人漫游', hint: '按你的口味一直放下去', glyph: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm3.8 5.2-2.3 5.3-5.3 2.3 2.3-5.3 5.3-2.3Z' },
] as const

// 与「我的歌单」共用同一份账号歌单缓存，心动模式取「我喜欢的音乐」的封面。
const USER_PLAYLISTS_SCOPE = 'library:user-playlists'
const likedCoverOf = (playlists?: Playlist[]) => playlists?.find(playlist => playlist.specialType === 5)?.cover || undefined

function useLikedCover(enabled: boolean, account: number): string | undefined {
  const [cover, setCover] = useState(() => likedCoverOf(getCachedProviderData<Playlist[]>('netease', USER_PLAYLISTS_SCOPE)))
  useEffect(() => {
    const load = providerFor('netease').library?.getUserPlaylists
    if (!enabled || !load) return
    let cancelled = false
    requestProviderData('netease', USER_PLAYLISTS_SCOPE, load, { maxAgeMs: BROWSE_CACHE_MAX_AGE_MS })
      .then(playlists => { if (!cancelled) setCover(likedCoverOf(playlists)) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [enabled, account])
  return cover
}

// 私人漫游没有固定封面，也不为取封面去预取 FM（会消耗待播曲目）：记住上次漫游时的歌曲封面。
const ROAM_COVER_KEY = 'simplemusic-netease-roam-cover'
function readRoamCover(): string | undefined {
  try { return localStorage.getItem(ROAM_COVER_KEY) || undefined } catch { return undefined }
}
function writeRoamCover(cover: string) {
  try { localStorage.setItem(ROAM_COVER_KEY, cover) } catch { /* 存不下就只在本次显示 */ }
}

// 每种模式预取的首批曲目，按账号区分；开播后作废，下次不在播放该模式时重新预取。
const PREFETCH_MAX_AGE_MS = 20 * 60_000
const prefetched = new Map<NeteaseListeningMode, { account: number; tracks: Track[]; at: number }>()
const freshBatch = (mode: NeteaseListeningMode, account: number) => {
  const batch = prefetched.get(mode)
  return batch && batch.account === account && Date.now() - batch.at < PREFETCH_MAX_AGE_MS ? batch.tracks : undefined
}

function usePrefetchedBatches(enabled: boolean, account: number, active: NeteaseListeningMode | null) {
  const [batches, setBatches] = useState(() => ({ heartbeat: freshBatch('heartbeat', account), roam: freshBatch('roam', account) }))
  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    for (const mode of ['heartbeat', 'roam'] as const) {
      // 正在播放的模式卡片显示当前歌曲，不必再预取。
      if (mode === active) continue
      const cached = freshBatch(mode, account)
      if (cached) {
        setBatches(current => current[mode] === cached ? current : { ...current, [mode]: cached })
        continue
      }
      prefetchNeteaseListeningMode(mode, controller.signal).then(tracks => {
        if (controller.signal.aborted || tracks.length === 0) return
        prefetched.set(mode, { account, tracks, at: Date.now() })
        setBatches(current => ({ ...current, [mode]: tracks }))
      }).catch(() => {})
    }
    return () => controller.abort()
  }, [enabled, account, active])
  const consume = (mode: NeteaseListeningMode) => {
    const tracks = freshBatch(mode, account)
    prefetched.delete(mode)
    setBatches(current => ({ ...current, [mode]: undefined }))
    return tracks
  }
  return { batches, consume }
}

type TileState = 'idle' | 'starting' | 'playing' | 'paused'

function StateBadge({ glyph, state }: { glyph: string; state: TileState }) {
  if (state === 'starting') return <span className={styles.spinner} aria-hidden="true" />
  if (state === 'playing' || state === 'paused') return <span className={styles.eq}><EqIndicator paused={state === 'paused'} /></span>
  return <svg className={styles.glyph} width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={glyph} /></svg>
}

/** 网易云听歌模式：与每日推荐、私人雷达同款卡片，排在推荐卡片行里。 */
export function NeteaseListeningModes() {
  const enabled = useProviderStore(state => {
    const netease = state.byId.netease
    return netease.enabled && netease.auth === 'authenticated' && netease.playbackAvailable !== false
  })
  const account = useProviderStore(() => providerAccountSession('netease'))
  const active = usePlaylistStore(state => neteaseListeningMode(state.queueContextId, account))
  const isPlaying = usePlayerStore(state => state.status === 'playing' || state.status === 'loading')
  const currentCover = usePlayerStore(state => state.currentTrack?.cover || undefined)
  const likedCover = useLikedCover(enabled, account)
  const [roamCover, setRoamCover] = useState(readRoamCover)
  useEffect(() => {
    if (active !== 'roam' || !currentCover) return
    setRoamCover(currentCover)
    writeRoamCover(currentCover)
  }, [active, currentCover])
  const { batches, consume } = usePrefetchedBatches(enabled, account, active)
  const attempt = useRef(0)
  const [pending, setPending] = useState<{ account: number; mode: NeteaseListeningMode }>()
  const [feedback, setFeedback] = useState<{ account: number; mode: NeteaseListeningMode; message: string }>()
  const starting = pending?.account === account ? pending.mode : undefined
  const failed = feedback?.account === account ? feedback : undefined

  async function choose(mode: NeteaseListeningMode) {
    const request = ++attempt.current
    setFeedback(undefined)
    if (mode === active) {
      setPending(undefined)
      void usePlayerStore.getState().toggle()
      return
    }
    setPending({ account, mode })
    const tracks = consume(mode)
    try {
      const result = window.desktop?.playbackRequest
        ? await window.desktop.playbackRequest({ type: 'action', store: 'controls', action: 'startNeteaseListeningMode', args: [mode, tracks] })
        : await startNeteaseListeningMode(mode, tracks)
      if (request !== attempt.current || account !== providerAccountSession('netease')) return
      if (result === 'no-likes') setFeedback({ account, mode, message: '先在网易云喜欢一首歌' })
      else if (result === 'failed') setFeedback({ account, mode, message: '选歌失败，再点一次重试' })
    } catch {
      if (request === attempt.current && account === providerAccountSession('netease')) {
        setFeedback({ account, mode, message: '选歌失败，再点一次重试' })
      }
    } finally {
      if (request === attempt.current) setPending(undefined)
    }
  }

  if (!enabled) return null
  // 点下立即切换选中态，不等网络返回；失败时撤回高亮。
  const selected = starting ?? (failed ? null : active)
  const stateOf = (id: NeteaseListeningMode): TileState => id === starting ? 'starting'
    : id !== selected ? 'idle'
    : isPlaying ? 'playing' : 'paused'
  const subtitleOf = (id: NeteaseListeningMode): string => {
    if (failed?.mode === id) return failed.message
    const state = stateOf(id)
    return state === 'starting' ? '正在为你选歌…'
      : state === 'playing' ? '正在连续播放'
      : state === 'paused' ? '已暂停，点击继续'
      : MODES.find(mode => mode.id === id)!.hint
  }

  return <>
    {MODES.map(({ id, label, glyph }) => {
      const state = stateOf(id)
      // 正在播放的模式显示当前歌曲封面，与播放栏一致；其余显示预取首曲的封面（点开即播这首），
      // 预取未到或失败时先用红心歌单或上次漫游的封面，都没有才用渐变底。
      const cover = id === active && currentCover ? currentCover
        : batches[id]?.[0]?.cover || (id === 'heartbeat' ? likedCover : roamCover)
      return <HeroCard key={id} title={label} subtitle={subtitleOf(id)} cover={cover}
        art={<span className={styles.art} data-mode={id} aria-hidden="true">
          <svg width="112" height="112" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2"
            strokeLinecap="round" strokeLinejoin="round"><path d={glyph} /></svg>
        </span>}
        badge={<StateBadge glyph={glyph} state={state} />}
        subtitleRole={failed?.mode === id ? 'status' : undefined}
        buttonProps={{
          'aria-pressed': id === selected,
          'aria-busy': state === 'starting',
          'data-tip': id === active ? (isPlaying ? '暂停播放' : '继续播放') : undefined,
        }}
        onClick={() => void choose(id)} />
    })}
  </>
}
