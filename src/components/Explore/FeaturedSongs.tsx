import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { providerAccountSession } from '../../lib/provider-account-session'
import { BROWSE_CACHE_MAX_AGE_MS, getCachedProviderData, requestProviderData } from '../../lib/provider-request-cache'
import { useProviderStore } from '../../stores/providers'
import { usePlaylistStore } from '../../stores/playlist'
import type { Track } from '../../types/domain'
import { ActionButton } from '../ui/ActionButton'
import { TrackRow } from './TrackRow'
import styles from './FeaturedSongs.module.css'

interface FeaturedResponse {
  tracks: Track[]
  partial?: boolean
}

export function FeaturedSongs() {
  const enabled = useProviderStore(state => state.byId.netease.enabled && state.byId.netease.auth === 'authenticated')
  const session = useProviderStore(() => providerAccountSession('netease'))
  const scope = `discovery:featured-songs:${session}`
  const [request, setRequest] = useState<{ scope: string; exclude?: string }>()
  const action = request?.scope === scope ? request : undefined
  const [result, setResult] = useState(() => ({
    scope,
    data: getCachedProviderData<FeaturedResponse>('netease', scope),
    failed: false,
  }))
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    setResult(current => ({ scope, data: current.scope === scope ? current.data : undefined, failed: false }))
    setLoading(true)
    const sameAccount = () => session === providerAccountSession('netease')
      && useProviderStore.getState().byId.netease.enabled && useProviderStore.getState().byId.netease.auth === 'authenticated'
    const current = () => !cancelled && sameAccount()
    void requestProviderData<FeaturedResponse>('netease', scope, async () => {
      let initialPartial = false
      if (action?.exclude === undefined) {
        const initial = await api.get<{ banners: { track: Track }[]; partial?: boolean }>('/api/netease/banner')
          .catch(() => ({ banners: [], partial: true }))
        if (initial.banners.length) return { tracks: initial.banners.map(item => item.track), partial: initial.partial }
        initialPartial = !!initial.partial
      }
      if (!sameAccount()) throw new Error('网易云账号状态已变化')
      const fresh = await api.get<FeaturedResponse>('/api/netease/featured-songs', { exclude: action?.exclude })
      if (!fresh.tracks.length && (action?.exclude !== undefined || initialPartial)) throw new Error('暂无新的精选歌曲')
      return fresh
    }, { force: !!action, maxAgeMs: BROWSE_CACHE_MAX_AGE_MS })
      .then(data => {
        if (current() && getCachedProviderData('netease', scope) === data) setResult({ scope, data, failed: false })
      })
      .catch(() => { if (current()) setResult(previous => ({ ...previous, failed: true })) })
      .finally(() => { if (current()) setLoading(false) })
    return () => { cancelled = true }
  }, [enabled, scope, session, action])

  if (!enabled) return null
  const data = result.scope === scope ? result.data : undefined
  const failed = result.scope === scope && result.failed
  const refreshing = action?.exclude !== undefined
  const seen = new Set<string>()
  const tracks = (data?.tracks ?? []).flatMap(track => {
    if (track?.source !== 'netease' || seen.has(String(track.id))) return []
    seen.add(String(track.id))
    return [track]
  })
  if (data && !tracks.length && !failed && !data.partial) return null

  return <section className={styles.section} aria-label="歌曲精选">
    <div className={styles.header}>
      <h3>歌曲精选</h3>
      {tracks.length > 0 && <div className={styles.actions}>
        <ActionButton label="换一批" icon="refresh" compact busy={loading && refreshing} disabled={loading}
          onClick={() => setRequest({ scope, exclude: tracks.map(track => String(track.id)).join(',') })} />
        <ActionButton label="播放全部" icon="play" compact onClick={() => usePlaylistStore.getState().setQueue(tracks, 0)} />
      </div>}
    </div>
    <div className={styles.tracks} data-glide-list>
      {tracks.map((track, index) => <TrackRow key={String(track.id)} track={track} index={index} hideSource
        onPlay={() => usePlaylistStore.getState().setQueue(tracks, index)} />)}
    </div>
    {!data && !failed && <p className={styles.status} role="status">正在读取歌曲精选…</p>}
    {(failed || data?.partial) && <div className={styles.feedback} role="status">
      <span>{failed && refreshing ? '暂时未能换一批' : tracks.length ? '部分精选暂时无法加载' : '歌曲精选暂时无法加载'}</span>
      {!refreshing && <ActionButton label={loading ? '正在重试…' : '重试'} compact disabled={loading} onClick={() => setRequest({ scope })} />}
    </div>}
  </section>
}
