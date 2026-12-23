import { memo, type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { providerErrorOf, type ProviderResult } from '../../lib/content-hub'
import { BROWSE_CACHE_MAX_AGE_MS, getCachedProviderData, requestProviderData } from '../../lib/provider-request-cache'
import { createPool, needsRefill, redeal, refill, swipeTop, type StackPoolState } from '../../lib/stack-pool'
import { springGentle } from '../../lib/motion-presets'
import { providerFor } from '../../providers/registry'
import type {
  ProviderId,
  RecommendationPage,
  RecommendationSurface,
} from '../../providers/types'
import { useNavigationStore } from '../../stores/navigation'
import type { Playlist, Track } from '../../types/domain'
import { HeroCard } from './HeroCard'
import { PlaylistCard } from './PlaylistCard'
import { Stack } from './Stack'
import styles from './ProviderRecommendationSection.module.css'
import { usePageTransition } from '../../hooks/useMotion'

type SurfaceResult = ProviderResult<RecommendationPage> & { surface: RecommendationSurface }

// 每个平台只保留最近一副牌；必须与仍有效的首页缓存对象相同才复用，最多 3 份。
const deckSnapshots = new Map<ProviderId, { page: RecommendationPage; pool: StackPoolState<Playlist>; nextCursor?: string }>()

const EMPTY_POOL: StackPoolState<Playlist> = { hand: [], reserve: [], discarded: [] }
const qqDay = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10)
function recommendationScope(surface: RecommendationSurface, day = qqDay()): string {
  const suffix = surface.id === 'qq:daily' ? `:${day}`
    : surface.id === 'netease:daily-songs' ? `:${new Date().toDateString()}` : ''
  return `recommendation:${surface.id}:root${suffix}`
}

function discoveryPlaylists(playlists: Playlist[]): Playlist[] {
  // 网易云私人雷达已有独立入口，不重复放入发现歌单牌堆。
  return playlists.filter((playlist) => playlist.source !== 'netease' || String(playlist.id) !== '3136952023')
}

// 只有歌单推荐的平台（酷狗）牌堆右侧会空出一半；从首批推荐末尾固定留几张平铺在那里，不进牌堆，两边不重复。
const SIDE_COUNT = 6
const SIDE_MIN_FEED = 18
function splitFeed(playlists: Playlist[], withSide: boolean): { deck: Playlist[]; side: Playlist[] } {
  const all = discoveryPlaylists(playlists)
  if (!withSide || all.length < SIDE_MIN_FEED) return { deck: all, side: [] }
  return { deck: all.slice(0, -SIDE_COUNT), side: all.slice(-SIDE_COUNT) }
}

function isEmptyPage(page: RecommendationPage): boolean {
  if (page.content.type === 'tracks') return page.content.tracks.length === 0
  if (page.content.type === 'playlists') return page.content.playlists.length === 0
  return page.content.radar === null
}

function playlistFromTracks(surface: RecommendationSurface, tracks: Track[]): Playlist {
  return {
    provider: surface.source,
    source: surface.source,
    type: 'playlist',
    id: surface.id,
    name: surface.title,
    cover: tracks[0]?.cover ?? '',
    trackCount: tracks.length,
    playCount: 0,
    creator: '',
  }
}

interface RecommendationStageProps {
  source: ProviderId
  onPreview(playlist: Playlist): void
  /** 排在平台推荐卡后面的同款卡片（网易云听歌模式）。 */
  extraCards?: ReactNode
}

export const RecommendationStage = memo(function RecommendationStage({ source, onPreview, extraCards }: RecommendationStageProps) {
  const pageTransition = usePageTransition()
  const provider = providerFor(source)
  const surfaces = source === 'apple' ? [] : provider.recommendations?.listSurfaces() ?? []
  const [dailyDay, setDailyDay] = useState(qqDay)
  const cachedResults = () => Object.fromEntries(surfaces.flatMap((surface) => {
    const page = getCachedProviderData<RecommendationPage>(source, recommendationScope(surface))
    return page ? [[surface.id, { surface, source, status: isEmptyPage(page) ? 'empty' : 'ready', data: page } as SurfaceResult]] : []
  }))
  const feedSurface = surfaces.find((surface) => surface.kind === 'playlist-feed')
  const feedOnly = !!feedSurface && surfaces.length === 1 && !extraCards
  const cachedFeed = feedSurface ? getCachedProviderData<RecommendationPage>(source, `recommendation:${feedSurface.id}:root`) : undefined
  const savedDeck = deckSnapshots.get(source)
  const initialDeck = cachedFeed && savedDeck?.page === cachedFeed ? savedDeck : undefined
  const [results, setResults] = useState<Record<string, SurfaceResult>>(cachedResults)
  const [pool, setPool] = useState<StackPoolState<Playlist>>(() => {
    if (initialDeck) return initialDeck.pool
    return cachedFeed?.content.type === 'playlists' ? createPool(splitFeed(cachedFeed.content.playlists, feedOnly).deck) : EMPTY_POOL
  })
  const [dealId, setDealId] = useState(0)
  const sessionRef = useRef(0)
  const nextCursorRef = useRef(initialDeck ? initialDeck.nextCursor : cachedFeed?.nextCursor)
  const refilling = useRef(false)

  const commit = useCallback((surface: RecommendationSurface, result: ProviderResult<RecommendationPage>) => {
    setResults((current) => ({ ...current, [surface.id]: { ...result, surface } }))
  }, [])

  const loadSurface = useCallback(async (surface: RecommendationSurface, session: number, force = false) => {
    const startedDay = qqDay()
    const scope = recommendationScope(surface, startedDay)
    const cached = !force && getCachedProviderData<RecommendationPage>(source, scope)
    if (!cached) commit(surface, { source, status: 'loading', data: null })
    try {
      const page = await requestProviderData(
        source,
        scope,
        () => provider.recommendations!.load(surface.id),
        { force, maxAgeMs: BROWSE_CACHE_MAX_AGE_MS }
      )
      if (sessionRef.current !== session || (surface.id === 'qq:daily' && startedDay !== qqDay())) return
      commit(surface, {
        source,
        status: isEmptyPage(page) ? 'empty' : 'ready',
        data: page,
      })
      if (surface.kind === 'playlist-feed' && page.content.type === 'playlists') {
        const saved = !force && deckSnapshots.get(source)
        if (!saved || saved.page !== page) {
          setPool(createPool(splitFeed(page.content.playlists, feedOnly).deck))
          nextCursorRef.current = page.nextCursor
        }
      }
    } catch (error) {
      if (sessionRef.current !== session || (surface.id === 'qq:daily' && startedDay !== qqDay())) return
      commit(surface, {
        source,
        status: 'error',
        data: null,
        error: providerErrorOf(source, error),
      })
    }
  }, [commit, feedOnly, provider, source])

  useEffect(() => {
    const session = ++sessionRef.current
    void Promise.all(surfaces.map((surface) => loadSurface(surface, session)))
    return () => { sessionRef.current++ }
    // provider 和 surfaces 由静态注册表提供，source 变化时才需重建会话。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source])

  useEffect(() => {
    if (source !== 'qq') return
    const timer = setInterval(() => setDailyDay(qqDay()), 60_000)
    return () => clearInterval(timer)
  }, [source])

  useEffect(() => {
    if (source !== 'qq') return
    const daily = surfaces.find(surface => surface.id === 'qq:daily')
    if (daily) void loadSurface(daily, sessionRef.current)
    // 仅日推跨日刷新，其余平台栏目与牌堆不重置。
  }, [dailyDay, source, loadSurface])

  useEffect(() => {
    if (!feedSurface || !nextCursorRef.current || pool.hand.length === 0 || !needsRefill(pool) || refilling.current) return
    refilling.current = true
    const session = sessionRef.current
    const cursor = nextCursorRef.current
    requestProviderData(
      source,
      `recommendation:${feedSurface.id}:${cursor}`,
      () => provider.recommendations!.load(feedSurface.id, cursor)
    )
      .then((page) => {
        if (sessionRef.current !== session || page.content.type !== 'playlists') return
        const playlists = discoveryPlaylists(page.content.playlists)
        nextCursorRef.current = page.nextCursor
        const saved = deckSnapshots.get(source)
        if (saved) saved.nextCursor = page.nextCursor
        setPool((current) => refill(current, playlists, (playlist) => `${playlist.source}:${String(playlist.id)}`))
      })
      .catch(() => {})
      .finally(() => { refilling.current = false })
  }, [feedSurface, pool, provider])

  function openSurface(result: SurfaceResult): void {
    const page = result.data
    if (!page) return
    if (page.content.type === 'tracks') {
      const playlist = playlistFromTracks(result.surface, page.content.tracks)
      useNavigationStore.getState().navigateTo({
        type: 'playlist',
        from: 'explore',
        playlist,
        tracks: page.content.tracks,
      })
    } else if (page.content.type === 'radar' && page.content.radar) {
      useNavigationStore.getState().navigateTo({
        type: 'playlist',
        from: 'explore',
        playlist: page.content.radar.playlist,
        tracks: page.content.radar.tracks,
      })
    }
  }

  const heroResults = surfaces
    .filter((surface) => surface.kind !== 'playlist-feed')
    .map((surface) => results[surface.id])
    .filter((result): result is SurfaceResult => !!result)
  const readyHeroes = heroResults.filter((result) => result.status === 'ready' && result.data)
  const errors = Object.values(results).filter((result) => result.status === 'error')
  const loading = Object.keys(results).length < surfaces.length
    || Object.values(results).some((result) => result.status === 'loading')
  const top = pool.hand.at(-1) ?? null
  const feedPage = feedSurface ? results[feedSurface.id]?.data : null
  const side = feedPage?.content.type === 'playlists' ? splitFeed(feedPage.content.playlists, feedOnly).side : []
  useLayoutEffect(() => {
    if (feedPage && getCachedProviderData(source, `recommendation:${feedSurface?.id}:root`) === feedPage) {
      deckSnapshots.set(source, { page: feedPage, pool, nextCursor: nextCursorRef.current })
    } else {
      deckSnapshots.delete(source)
    }
  }, [source, feedPage, pool])
  const showRecommendationStage = source !== 'qishui' && (source !== 'apple' || loading || readyHeroes.length > 0 || pool.hand.length > 0)

  return (
    <motion.div
      initial={false}
      animate={{ opacity: 1, y: 0 }}
      transition={pageTransition(springGentle)}
      aria-label={`${provider.descriptor.label}推荐`}
    >
        {(loading || errors.length > 0) && (
          <div className={styles.status}>
            {loading ? <span>正在连接平台…</span> : <span>{errors.length} 个栏目暂不可用</span>}
            {errors.length > 0 && (
              <button
                className="no-drag"
                onClick={() => {
                  const session = sessionRef.current
                  void Promise.all(errors.map((result) => loadSurface(result.surface, session, true)))
                }}
              >
                重试
              </button>
            )}
          </div>
        )}


      {showRecommendationStage && <div className={styles.content}>
        {(readyHeroes.length > 0 || extraCards) && (
          <div className={styles.heroCards} data-with-extra={extraCards ? '' : undefined}>
            {readyHeroes.map((result) => {
              const content = result.data!.content
              const cover = content.type === 'tracks'
                ? content.tracks[0]?.cover
                : content.type === 'radar'
                  ? content.radar?.playlist.cover
                  : undefined
              const count = content.type === 'tracks'
                ? content.tracks.length
                : content.type === 'radar'
                  ? content.radar?.tracks.length ?? 0
                  : 0
              const layoutEntityId = content.type === 'radar' && content.radar
                ? content.radar.playlist.id
                : result.surface.id
              return (
                <HeroCard
                  key={result.surface.id}
                  title={result.surface.title}
                  subtitle={`${count} 首 · ${result.surface.subtitle ?? '平台原生推荐'}`}
                  cover={cover}
                  badge={result.surface.kind === 'daily-tracks' ? <span>{new Date().getDate()}</span> : undefined}
                  layoutId={`explore-cover-${String(layoutEntityId)}`}
                  onClick={() => openSurface(result)}
                />
              )
            })}
            {extraCards}
          </div>
        )}

        {pool.hand.length > 0 && (
          <div className={styles.stage} data-feed-only={feedOnly || undefined}>
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={dealId}
                initial={{ x: 70, opacity: 0, rotate: 4 }}
                animate={{ x: 0, opacity: 1, rotate: 0 }}
                exit={{ x: -90, opacity: 0, rotate: -6 }}
                transition={pageTransition(springGentle)}
              >
                <Stack cards={pool.hand} onSwipe={() => setPool((current) => swipeTop(current))} onCardClick={onPreview} />
              </motion.div>
            </AnimatePresence>
            {top && (
              <div className={styles.topInfo}>
                <p className={styles.eyebrow}>发现歌单</p>
                <p className={styles.topName}>{top.name}</p>
                {top.description && <p className={styles.topDesc}>{top.description}</p>}
                <p className={styles.hint}>拖拽换一张 · 点击查看</p>
                <button
                  className={`${styles.redealButton} no-drag`}
                  onClick={() => {
                    setDealId((current) => current + 1)
                    setPool((current) => redeal(current))
                  }}
                >
                  ↻ 换一叠
                </button>
              </div>
            )}
            {side.length > 0 && (
              <div className={styles.side}>
                <div className={styles.sideGrid}>
                  {side.map((playlist) => (
                    <PlaylistCard key={`${playlist.source}:${String(playlist.id)}`} playlist={playlist} onClick={() => onPreview(playlist)} quiet />
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {!loading && readyHeroes.length === 0 && pool.hand.length === 0 && (
          <div className={styles.empty}>
            <p>{errors[0]?.error?.message ?? '这个平台暂时没有推荐内容'}</p>
            {errors.length > 0 && (
              <button
                className={`${styles.retryButton} no-drag`}
                onClick={() => {
                  const session = ++sessionRef.current
                  void Promise.all(surfaces.map((surface) => loadSurface(surface, session, true)))
                }}
              >
                重试平台栏目
              </button>
            )}
          </div>
        )}
      </div>}
    </motion.div>
  )
})
