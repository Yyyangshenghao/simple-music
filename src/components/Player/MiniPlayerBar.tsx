import { useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react'
import { MINI_PLAYER_LYRICS_WIDTH } from '../../lib/mini-player-config'
import {
  beginMiniPlayerResize,
  updateMiniPlayerResize,
  type MiniPlayerResizeSession
} from '../../lib/mini-player-resize'
import type { MiniPlayerAppearance } from '../../types/ipc'
import { ScrubSlider } from '../ui/ScrubSlider'
import { accentTokensFor } from '../../lib/theme-tone'
import styles from './MiniPlayerBar.module.css'

interface MiniPlayerBarProps {
  trackTitle?: string
  artistName?: string
  coverUrl?: string
  playing?: boolean
  position?: number
  duration?: number
  volume?: number
  lyricLine?: string
  accent?: string
  /** 设置里的主题色原始取色，空串为单色；inkTintK 为文字染色系数。 */
  inkTint?: string
  inkTintK?: number
  appearance: MiniPlayerAppearance
  /** 当前窗口宽度,决定紧凑/展开形态。 */
  width: number
  onTogglePlay?: () => void
  onPrev?: () => void
  onNext?: () => void
  onSeek?: (seconds: number) => void
  onVolume?: (v: number) => void
  onClose?: () => void
  onOpenMain?: () => void
  onAddToPlaylist?: () => void
  /** 右边缘手柄拖拽增量(px)。 */
  onResizeBy?: (dx: number) => void
  /** 音量弹层开合:窗口需要随之增高/收回。 */
  onPopoverChange?: (open: boolean) => void
}

function PrevIcon() {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true">
      <path d="M7 6h2v12H7zM20 6v12l-9-6z" />
    </svg>
  )
}

function NextIcon() {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true">
      <path d="M15 6h2v12h-2zM4 6l9 6-9 6z" />
    </svg>
  )
}

function PlayIcon() {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor" aria-hidden="true">
      <path d="M8 5v14l11-7z" />
    </svg>
  )
}

function PauseIcon() {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor" aria-hidden="true">
      <path d="M6 5h4v14H6zM14 5h4v14h-4z" />
    </svg>
  )
}

function VolumeIcon({ muted }: { muted: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
      <path d="M3 9v6h4l5 5V4L7 9z" fill="currentColor" />
      {muted ? (
        <path d="M15.5 9.5l5 5m0-5l-5 5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" fill="none" />
      ) : (
        <path d="M16 8.5a4 4 0 0 1 0 7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" fill="none" />
      )}
    </svg>
  )
}

function CloseIcon() {
  return (
    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  )
}

/** #rrggbb → "r, g, b";解析失败返回 null。 */
function hexToRgbTriple(hex: string): string | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return null
  const h = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1]
  const n = parseInt(h, 16)
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`
}

/** 把封面主色压暗成可读底色:与近黑按 0.72 混合,保留色相但不抢文字。 */
function coverBase(accent: string | undefined): string {
  const triple = accent ? hexToRgbTriple(accent) : null
  if (!triple) return '18, 18, 20'
  const [r, g, b] = triple.split(',').map((v) => Number(v.trim()))
  const mix = (c: number, dark: number) => Math.round(c * 0.28 + dark * 0.72)
  return `${mix(r, 14)}, ${mix(g, 14)}, ${mix(b, 16)}`
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0
  const total = Math.floor(seconds)
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

/**
 * 迷你悬浮播放条（overlay 窗口内用）。
 * 窗口高度固定,底部是播放条本体,上方留白供音量弹层使用；宽度由右边缘手柄拖拽，
 * 超过断点后在信息区与控制区之间腾出歌词行。窗口拖拽由外层容器负责。
 */
export function MiniPlayerBar({
  trackTitle,
  artistName,
  coverUrl,
  playing,
  position = 0,
  duration = 0,
  volume = 1,
  lyricLine,
  accent,
  inkTint,
  inkTintK = 0,
  appearance,
  width,
  onTogglePlay,
  onPrev,
  onNext,
  onSeek,
  onVolume,
  onClose,
  onOpenMain,
  onAddToPlaylist,
  onResizeBy,
  onPopoverChange
}: MiniPlayerBarProps) {
  const [volumeOpen, setVolumeOpen] = useState(false)
  const barRef = useRef<HTMLDivElement>(null)
  const resizeSession = useRef<MiniPlayerResizeSession | null>(null)
  const pendingResizeDelta = useRef(0)
  const resizeFrame = useRef<number | null>(null)

  const hasTrack = !!trackTitle
  const expanded = width >= MINI_PLAYER_LYRICS_WIDTH
  const showLyrics = expanded && appearance.showLyrics

  const base = appearance.tint === 'light' ? '246, 246, 248' : appearance.tint === 'cover' ? coverBase(accent) : '18, 18, 20'
  // 主题色按条体明暗调到可读（浅色底调深、深色/封面底调亮），按钮用它，文字按染色系数混入。
  const tint = inkTint ? accentTokensFor(inkTint, appearance.tint === 'light')?.accent : undefined
  const rootStyle = {
    ...(tint ? { '--mp-tint': tint, '--mp-tint-k': String(inkTintK) } : {}),
    '--mp-base': base,
    '--mp-opacity': String(appearance.opacity),
    '--mp-blur': `${appearance.blur}px`
  } as CSSProperties

  useEffect(() => {
    onPopoverChange?.(volumeOpen)
  }, [volumeOpen, onPopoverChange])

  // 音量弹层:点击条外区域关闭
  useEffect(() => {
    if (!volumeOpen) return
    const onDown = (e: PointerEvent) => {
      if (!barRef.current?.contains(e.target as Node)) setVolumeOpen(false)
    }
    window.addEventListener('pointerdown', onDown)
    return () => window.removeEventListener('pointerdown', onDown)
  }, [volumeOpen])

  const flushResize = useCallback(() => {
    resizeFrame.current = null
    const dx = pendingResizeDelta.current
    pendingResizeDelta.current = 0
    if (dx !== 0) onResizeBy?.(dx)
  }, [onResizeBy])

  useEffect(() => () => {
    if (resizeFrame.current !== null) cancelAnimationFrame(resizeFrame.current)
  }, [])

  // 手柄拖拽:窗口宽度由主进程改。screenX 不受窗口自身尺寸变化影响；
  // 高频 pointermove 合并到每帧一次，避免 IPC/setBounds 队列落后于鼠标。
  const handleResizeDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.stopPropagation()
    resizeSession.current = beginMiniPlayerResize(e.screenX, width)
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const handleResizeMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.stopPropagation()
    if (!resizeSession.current) return
    // 在窗口外松开时 pointerup 不一定送得到，
    // 只靠 pointerup 清状态会让残留的 origin 把之后每次纯悬停都变成拖拽。
    if (e.buttons === 0) {
      resizeSession.current = null
      if (resizeFrame.current !== null) cancelAnimationFrame(resizeFrame.current)
      flushResize()
      return
    }
    const next = updateMiniPlayerResize(resizeSession.current, e.screenX)
    resizeSession.current = next.session
    const dx = next.delta
    if (dx === 0) return
    pendingResizeDelta.current += dx
    if (resizeFrame.current === null) resizeFrame.current = requestAnimationFrame(flushResize)
  }
  const handleResizeUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.stopPropagation()
    resizeSession.current = null
    if (resizeFrame.current !== null) cancelAnimationFrame(resizeFrame.current)
    flushResize()
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
  }

  const stop = (e: ReactPointerEvent) => e.stopPropagation()

  return (
    <div className={styles.root} style={rootStyle} data-tint={appearance.tint} data-accent={tint ? '' : undefined}>
      {volumeOpen && (
        <div className={styles.popover} onPointerDown={stop}>
          <VolumeIcon muted={volume <= 0} />
          <input
            className={styles.volumeSlider}
            type="range"
            min={0}
            max={100}
            step={1}
            value={Math.round(volume * 100)}
            onChange={(e) => onVolume?.(Number(e.target.value) / 100)}
            aria-label="音量"
          />
          <span className={styles.volumeValue}>{Math.round(volume * 100)}</span>
        </div>
      )}

      <div className={styles.bar} ref={barRef} data-expanded={expanded} data-lyrics={showLyrics}>
        <button
          type="button"
          className={styles.cover}
          onPointerDown={stop}
          onClick={onOpenMain}
          title="回到大播放器"
          aria-label="回到大播放器"
        >
          {coverUrl ? <img src={coverUrl} alt="" draggable={false} /> : <span className={styles.coverPlaceholder} />}
        </button>

        <div className={styles.info}>
          <div className={styles.title}>{hasTrack ? trackTitle : '暂无播放'}</div>
          <div className={styles.artist}>{hasTrack ? artistName : 'Simple Music'}</div>
        </div>

        {showLyrics && (
          <div className={styles.lyricWrap}>
            <div key={lyricLine || 'empty'} className={styles.lyric}>
              {lyricLine || '♪'}
            </div>
          </div>
        )}

        <div className={styles.controls}>
          <button type="button" className={styles.ctl} disabled={!hasTrack || !onAddToPlaylist} onPointerDown={stop} onClick={onAddToPlaylist} title="加入歌单" aria-label="加入歌单">
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
          </button>
          <button type="button" className={styles.ctl} disabled={!hasTrack} onPointerDown={stop} onClick={onPrev} title="上一首" aria-label="上一首">
            <PrevIcon />
          </button>
          <button
            type="button"
            className={`${styles.ctl} ${styles.ctlPlay}`}
            disabled={!hasTrack}
            onPointerDown={stop}
            onClick={onTogglePlay}
            title={playing ? '暂停' : '播放'}
            aria-label={playing ? '暂停' : '播放'}
          >
            {playing ? <PauseIcon /> : <PlayIcon />}
          </button>
          <button type="button" className={styles.ctl} disabled={!hasTrack} onPointerDown={stop} onClick={onNext} title="下一首" aria-label="下一首">
            <NextIcon />
          </button>
          <button
            type="button"
            className={styles.ctl}
            data-active={volumeOpen}
            onPointerDown={stop}
            onClick={() => setVolumeOpen((v) => !v)}
            title="音量"
            aria-label="音量"
          >
            <VolumeIcon muted={volume <= 0} />
          </button>
          <button type="button" className={`${styles.ctl} ${styles.ctlClose}`} onPointerDown={stop} onClick={onClose} title="退出迷你模式" aria-label="退出迷你模式">
            <CloseIcon />
          </button>
        </div>

        {appearance.showProgress && (
          <div className={styles.progress} onPointerDown={stop}>
            <ScrubSlider
              size="compact"
              ariaLabel="播放进度"
              mode="commit"
              value={position}
              min={0}
              max={duration > 0 ? duration : 1}
              disabled={!onSeek || duration <= 0}
              format={formatTime}
              onChange={(sec) => onSeek?.(sec)}
            />
          </div>
        )}

        <div
          className={styles.resizeHandle}
          onPointerDown={handleResizeDown}
          onPointerMove={handleResizeMove}
          onPointerUp={handleResizeUp}
          onPointerCancel={handleResizeUp}
          title="拖拽调节宽度"
        >
          <span className={styles.grip} />
        </div>
      </div>
    </div>
  )
}
