import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { formatDuration } from '../../lib/format-duration'
import type { HighlightRange } from '../../lib/highlight-offset'
import { usePlayerStore } from '../../stores/player'
import { useShuangeStore } from '../../stores/shuange'
import styles from './ClipTimeline.module.css'

interface ClipTimelineProps {
  duration: number
  range: HighlightRange | null
  /** 听全曲时从头计进度，片段只留淡淡的标记。 */
  full: boolean
  disabled: boolean
}

/** 整首歌的时间轴，标出精彩片段所在区间；点按或拖动可跳到任意位置。 */
export function ClipTimeline({ duration, range, full, disabled }: ClipTimelineProps) {
  const position = usePlayerStore(state => state.position)
  const playing = usePlayerStore(state => state.status === 'playing')
  const track = useRef<HTMLDivElement>(null)
  const [preview, setPreview] = useState<number | null>(null)
  const [hover, setHover] = useState<number | null>(null)
  const dragging = useRef(false)
  const releaseTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const previous = useRef(position)
  useEffect(() => () => clearTimeout(releaseTimer.current), [])

  const known = duration > 0 && !disabled
  const now = known ? Math.min(duration, preview ?? position) : 0
  // 只有正常播放的小步推进才补间；跳转和换歌直接到位。
  const step = now - previous.current
  const smooth = playing && preview === null && step >= 0 && step < 1.2
  useEffect(() => { previous.current = now }, [now])

  // 拖动途中换了歌就取消，不把旧位置落到新歌上。
  useEffect(() => {
    if (known) return
    dragging.current = false
    setPreview(null)
  }, [known])

  const share = (seconds: number) => known ? Math.max(0, Math.min(1, seconds / duration)) : 0
  const start = range ? share(range.startSec) : 0
  const end = range ? share(range.endSec) : 0
  const from = full || !range ? 0 : start
  const to = full || !range ? 1 : end

  const secondsAt = (event: PointerEvent) => {
    const box = track.current!.getBoundingClientRect()
    return Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)) * duration
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!known || event.button !== 0) return
    clearTimeout(releaseTimer.current)
    dragging.current = true
    event.currentTarget.setPointerCapture(event.pointerId)
    setPreview(secondsAt(event))
  }
  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!known) return
    setHover(secondsAt(event))
    if (dragging.current) setPreview(secondsAt(event))
  }
  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    if (!dragging.current) return
    dragging.current = false
    if (event.type === 'pointercancel') { setPreview(null); return }
    const seconds = secondsAt(event)
    setPreview(seconds)
    void useShuangeStore.getState().seekTo(seconds)
    // 等宿主回传新位置再交还，避免圆点先弹回旧处。
    releaseTimer.current = setTimeout(() => setPreview(null), 300)
  }

  const tip = preview ?? hover
  return (
    <div
      className={`${styles.timeline} no-drag`}
      role="slider"
      aria-label="播放进度"
      aria-valuemin={0}
      aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round(now)}
      aria-valuetext={formatDuration(now * 1000)}
      aria-disabled={!known || undefined}
      data-dragging={preview !== null || undefined}
      data-smooth={smooth || undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={() => setHover(null)}
    >
      <div ref={track} className={styles.track}>
        <span className={styles.rail} />
        {known && range && <span className={styles.clip} data-dim={full || undefined} style={{ left: `${start * 100}%`, width: `${(end - start) * 100}%` }} />}
        {known && <span className={styles.window} style={{ left: `${from * 100}%`, width: `${(to - from) * 100}%` }}>
          <span className={styles.fill} style={{ transform: `scaleX(${to > from ? Math.max(0, Math.min(1, (share(now) - from) / (to - from))) : 0})` }} />
        </span>}
        {known && <span className={styles.head} style={{ '--at': `${share(now) * 100}%` } as CSSProperties}><i /></span>}
        {known && tip !== null && <span className={styles.tip} style={{ left: `${share(tip) * 100}%` }}>{formatDuration(tip * 1000)}</span>}
      </div>
    </div>
  )
}
