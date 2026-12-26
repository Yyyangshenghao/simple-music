import { memo, useContext, useEffect, useRef, useState } from 'react'
import { ListScrollActivity } from '../ui/list-scroll-activity'
import { motion } from 'motion/react'
import { loadPlaylistQueue } from '../../hooks/useLazyPlaylist'
import { usePlaylistStore } from '../../stores/playlist'
import { getCachedToplistPreview, requestToplistPreview } from '../../lib/toplist-cache'
import { sizedImage } from '../../lib/image-size'
import { CoverImage } from '../ui/CoverImage'
import { springGentle } from '../../lib/motion-presets'
import { beginPlaybackIntent, isCurrentPlaybackIntent } from '../../lib/playback-intent'
import { providerAccountSession } from '../../lib/provider-account-session'
import { isProviderId } from '../../providers/types'
import { isProviderParticipating, useProviderStore } from '../../stores/providers'
import type { ToplistEntry, ToplistPreviewTrack } from '../../lib/music-service'
import styles from './ToplistCard.module.css'
import { useFeedback } from '../../hooks/useMotion'

function PlayIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4 2.6c0-.9 1-1.5 1.8-1l7.7 5.4a1.2 1.2 0 0 1 0 2L5.8 14.4c-.8.5-1.8-.1-1.8-1V2.6z" fill="currentColor" />
    </svg>
  )
}

/** 已知的预览:上游随分组带回来的 > 本地缓存 > 空(待补拉)。 */
function initialPreview(entry: ToplistEntry): ToplistPreviewTrack[] {
  if (entry.preview.length > 0) return entry.preview
  return getCachedToplistPreview(entry.playlist.source, entry.playlist.id) ?? []
}

interface ToplistCardProps {
  entry: ToplistEntry
  /** 点击卡片主体：打开榜单详情。 */
  onOpen(): void
}

/**
 * 榜单精选卡片:榜名 + 更新节奏 + 叠层封面 + Top3 预览。
 * 整卡点击进详情,封面上的圆钮直接把整榜灌进播放队列(不进详情页)。
 */
export const ToplistCard = memo(function ToplistCard({ entry, onOpen }: ToplistCardProps) {
  const tap = useFeedback('hoverLiftMotion')
  const scrolling = useContext(ListScrollActivity)
  const [loading, setLoading] = useState(false)
  const { playlist, updateFrequency } = entry
  const [preview, setPreview] = useState<ToplistPreviewTrack[]>(() => initialPreview(entry))
  /** 预览是否已有定论：false 时铺骨架行，避免补拉期间卡片先塌成一行又弹回去。 */
  const [resolved, setResolved] = useState(() => initialPreview(entry).length > 0)
  const cardRef = useRef<HTMLElement>(null)
  const playRequest = useRef(0)

  useEffect(() => {
    const source = playlist.source
    let accountSession = isProviderId(source) ? providerAccountSession(source) : 0
    const unsubscribe = useProviderStore.subscribe(() => {
      if (isProviderId(source) && (!isProviderParticipating(source) || providerAccountSession(source) !== accountSession)) {
        playRequest.current++
        accountSession = providerAccountSession(source)
        setLoading(false)
      }
    })
    return () => { playRequest.current++; unsubscribe() }
  }, [playlist.source, playlist.id])

  // 上游只对少数榜单直接给 Top3。其余走 toplist-cache 的并发池：卡片一挂载就排队后台预取，
  // 用户滚到下面时通常已经就绪；进视口的卡片再插队到队首，保证看得见的先出。
  useEffect(() => {
    const known = initialPreview(entry)
    setPreview(known)
    setResolved(known.length > 0)
    if (known.length > 0) return
    const { source, id } = entry.playlist
    let cancelled = false
    const el = cardRef.current
    const io = el
      ? new IntersectionObserver(
          ([e]) => {
            if (!e.isIntersecting) return
            io?.disconnect()
            void requestToplistPreview(source, id, { priority: 'high' })
          },
          { rootMargin: '200px' }
        )
      : null
    if (el && io) io.observe(el)
    requestToplistPreview(source, id)
      .then((tracks) => { if (!cancelled) setPreview(tracks) })
      .catch(() => {})
      .finally(() => { if (!cancelled) setResolved(true) })
    return () => { cancelled = true; io?.disconnect() }
  }, [entry])

  async function play(e: React.MouseEvent) {
    // 播放钮嵌在可点击的卡片里,不拦截会连带触发详情导航
    e.stopPropagation()
    if (loading) return
    if (isProviderId(playlist.source) && !isProviderParticipating(playlist.source)) return
    const request = ++playRequest.current
    const intent = beginPlaybackIntent()
    setLoading(true)
    try {
      const queue = await loadPlaylistQueue(playlist)
      if (request !== playRequest.current || !isCurrentPlaybackIntent(intent)) return
      if (queue.length) usePlaylistStore.getState().setQueue(queue, 0, playlist.id)
    } catch {
      // 拉取失败静默忽略:详情页里还能重试
    } finally {
      if (request === playRequest.current) setLoading(false)
    }
  }

  return (
    <motion.article
      ref={cardRef}
      data-scrolling={scrolling || undefined}
      className={`${styles.card} no-drag`}
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onOpen()
        }
      }}
      whileHover={tap(scrolling ? {} : { y: -3 })}
      transition={scrolling ? { duration: 0 } : springGentle}
      aria-label={`${playlist.name},共 ${playlist.trackCount} 首`}
    >
      <header className={styles.head}>
        <h3 className={styles.name}>{playlist.name}</h3>
        {updateFrequency && <span className={styles.freq}>{updateFrequency}</span>}
      </header>

      <div className={styles.body}>
        <div className={styles.coverWrap}>
          {/* 两层错位薄片:模仿一叠唱片，暗示这张卡背后是一整个榜单而不是单曲 */}
          <span className={styles.sheetBack} />
          <span className={styles.sheetMid} />
          <CoverImage className={styles.cover} src={sizedImage(playlist.cover, 168)} loading="lazy" decoding="async"
            fallback={<span className={`${styles.cover} ${styles.coverFallback}`} aria-hidden="true"><span>{playlist.name}</span></span>} />
          <button
            className={`${styles.playBtn} no-drag`}
            onClick={play}
            aria-label={`播放${playlist.name}`}
            title="播放整个榜单"
          >
            {loading ? <span className={styles.spinner} /> : <PlayIcon />}
          </button>
        </div>

        <ol className={styles.list}>
          {preview.length > 0
            ? preview.map((t, i) => (
                <li className={styles.row} key={`${t.name}-${i}`}>
                  <span className={styles.rank}>{i + 1}</span>
                  <span className={styles.song} title={`${t.name} - ${t.artist}`}>
                    {t.name}
                    {t.artist && <span className={styles.artist}> – {t.artist}</span>}
                  </span>
                </li>
              ))
            : resolved
              ? <li className={styles.empty}>{playlist.trackCount} 首</li>
              : [0, 1, 2].map((i) => (
                  <li className={styles.row} key={i}>
                    <span className={styles.rank}>{i + 1}</span>
                    <span className={styles.skeleton} style={{ width: `${72 - i * 12}%` }} />
                  </li>
                ))}
        </ol>
      </div>
    </motion.article>
  )
})
