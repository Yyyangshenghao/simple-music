import { useEffect, useMemo, useRef } from 'react'
import { createWordHighlightTimeline, hasWordTiming } from '../../src/lib/word-highlight-timeline'
import { startThrottledFrameLoop } from '../../src/lib/throttled-frame'
import type { NotchLyricsPayload } from '../../src/types/ipc'
import styles from './notch.module.css'

/** 时钟快照最多外推这么久；之后等运行时重发，避免宿主异常时高亮一直跑。 */
const MAX_EXTRAPOLATE_MS = 6000
/** 逐字填充与横向滚动 60fps 足够顺滑，高刷屏不按刷新率重绘透明悬浮窗。 */
const LYRIC_FPS = 60

export interface NotchClock {
  elapsedMs: number
  playing: boolean
  rate: number
  receivedAt: number
}

function clockNow(clock: NotchClock): number {
  const delta = clock.playing ? Math.min(MAX_EXTRAPOLATE_MS, Math.max(0, performance.now() - clock.receivedAt)) : 0
  return clock.elapsedMs + delta * (clock.rate > 0 ? clock.rate : 1)
}

/**
 * 刘海里的一句歌词：有逐字时间轴时逐字填充；放不下时随本句进度横向滚动，
 * 让窄翅膀也能看完整句。只在播放中按 60fps 限帧推进。
 */
export function NotchLyricLine({ lyrics, clockRef, className }: {
  lyrics: NotchLyricsPayload
  clockRef: React.RefObject<NotchClock>
  className?: string
}) {
  const viewportRef = useRef<HTMLSpanElement>(null)
  const textRef = useRef<HTMLSpanElement>(null)
  const wordsKey = JSON.stringify(lyrics.wordLine?.words ?? [])
  const words = useMemo(() => JSON.parse(wordsKey) as NonNullable<NotchLyricsPayload['wordLine']>['words'], [wordsKey])
  const timed = hasWordTiming(words) && words.map(word => word.text).join('') === lyrics.line
  const playing = lyrics.clock.playing
  const durationMs = lyrics.lineDurationMs

  useEffect(() => {
    const viewport = viewportRef.current
    const text = textRef.current
    if (!viewport || !text) return
    const fills = timed ? Array.from(text.querySelectorAll('[data-notch-word-fill]')) : []
    const timeline = timed ? createWordHighlightTimeline(fills, words) : null
    const overflow = () => Math.max(0, text.scrollWidth - viewport.clientWidth)
    const frame = () => {
      const elapsed = clockNow(clockRef.current)
      timeline?.seek(elapsed)
      const extra = overflow()
      // 句首停一会儿、句尾留一点，中段匀速滚到末尾。
      const progress = durationMs > 0 ? Math.min(1, Math.max(0, (elapsed / durationMs - 0.12) / 0.76)) : 0
      text.style.transform = extra > 0 ? `translateX(${-Math.round(progress * extra)}px)` : ''
      viewport.toggleAttribute('data-overflow', extra > 0)
    }
    frame()
    const stop = playing ? startThrottledFrameLoop(LYRIC_FPS, frame) : undefined
    return () => {
      stop?.()
      timeline?.dispose()
    }
  }, [timed, words, playing, durationMs, clockRef, lyrics.line, lyrics.clock])

  return (
    <span ref={viewportRef} className={`${styles.lyricViewport} ${className ?? ''}`}>
      <span ref={textRef} className={styles.lyricText}>
        {timed
          ? words.map((word, index) => (
            <span className={styles.lyricWord} key={index}>
              <span className={styles.lyricWordBase}>{word.text}</span>
              <span data-notch-word-fill className={styles.lyricWordFill} aria-hidden="true">{word.text}</span>
            </span>
          ))
          : lyrics.line}
      </span>
    </span>
  )
}
