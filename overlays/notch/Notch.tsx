import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { ScrubSlider } from '../../src/components/ui/ScrubSlider'
import { PlayButtonGlass } from '../../src/components/Player/PlayButtonGlass'
import { PauseIcon, PlayIcon, PlayStar, replayPlayStar, replaySkip, SkipIcon } from '../../src/components/Player/TransportIcons'
import { iconSwap, liquidLiftSpring, liquidPillSpring, springSnappy, tapScale } from '../../src/lib/motion-presets'
import { formatDuration } from '../../src/lib/format-duration'
import { clampNotchLyricWidth, DEFAULT_NOTCH_APPEARANCE, NOTCH_PANEL, notchExpandedHeight, notchExpandedWidth, notchWindowSize, notchWings } from '../../src/lib/notch-layout'
import type { NotchLayout, NotchLyricsPayload, TrayPlaybackState } from '../../src/types/ipc'
import { NotchLyricLine, type NotchClock } from './NotchLyricLine'
import styles from './notch.module.css'

type Shape = 'hidden' | 'idle' | 'compact' | 'peek' | 'expanded'

const EMPTY: TrayPlaybackState = {
  title: '', artist: '', playing: false, hasTrack: false, canSkip: false, volume: 1, desktopLyrics: false
}
const DEFAULT_LAYOUT: NotchLayout = { mode: 'island', notchWidth: NOTCH_PANEL.islandWidth, notchHeight: NOTCH_PANEL.islandHeight }
/** 切歌后在刘海下方短暂露出歌名。 */
const PEEK_MS = 2600
/** 离开热区后延迟收起，光标掠过边缘时不抖动。 */
const COLLAPSE_DELAY_MS = 220
/** 超过这段时间没收到频谱，改用模拟律动。 */
const SPECTRUM_STALE_MS = 400
const BAR_COUNT = 5
const PEEK_EXTRA = { width: 56, height: 30 }
/** 浮岛切歌时横向加宽，在同一行放下歌名与歌手。 */
const ISLAND_PEEK_EXTRA = 130

function formatSeconds(seconds: number): string {
  return formatDuration(Math.max(0, seconds) * 1000, '0:00')
}

function HeartIcon({ filled }: { filled: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor" strokeWidth={filled ? 0 : 1.9} strokeLinejoin="round">
      <path d="M12 20.3c-.3 0-.6-.1-.84-.28C7.2 17.1 3.5 13.9 3.5 9.6 3.5 6.9 5.6 4.8 8.2 4.8c1.55 0 2.95.75 3.8 1.95.85-1.2 2.25-1.95 3.8-1.95 2.6 0 4.7 2.1 4.7 4.8 0 4.3-3.7 7.5-7.66 10.42-.24.18-.54.28-.84.28z" />
    </svg>
  )
}

function OpenIcon() {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true">
      <path d="M14 4h5a1 1 0 0 1 1 1v5a1 1 0 1 1-2 0V7.41l-6.3 6.3a1 1 0 0 1-1.4-1.42L16.58 6H14a1 1 0 1 1 0-2zM5 7a2 2 0 0 1 2-2h3a1 1 0 1 1 0 2H7v10h10v-3a1 1 0 1 1 2 0v3a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2z" />
    </svg>
  )
}

function Cover({ src, size, onClick }: { src: string; size: number; onClick?: () => void }) {
  const [ready, setReady] = useState('')
  return (
    <button type="button" className={styles.cover} style={{ width: size, height: size }} onClick={onClick}
      title="打开主窗口" aria-label="打开主窗口" tabIndex={-1}>
      {src && <img key={src} src={src} alt="" draggable={false} onLoad={() => setReady(src)} data-ready={ready === src || undefined} />}
    </button>
  )
}

function Bars({ bars, simulated, playing }: { bars: number[]; simulated: boolean; playing: boolean }) {
  return (
    <div className={styles.bars} data-simulated={(simulated && playing) || undefined} aria-hidden="true">
      {Array.from({ length: BAR_COUNT }, (_, i) => (
        <span key={i} style={{ transform: `scaleY(${playing && !simulated ? Math.max(0.12, bars[i] ?? 0) : 0.12})`, animationDelay: `${i * -137}ms` }} />
      ))}
    </div>
  )
}

/** 刘海播放器：收起时刘海两侧显示封面与频谱，切歌时下方露出歌名，悬停展开成播放面板。 */
export function Notch() {
  const overlay = window.desktopOverlay
  const [state, setState] = useState<TrayPlaybackState>(EMPTY)
  const [layout, setLayout] = useState<NotchLayout>(DEFAULT_LAYOUT)
  const [hovered, setHovered] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [peek, setPeek] = useState(false)
  const [bars, setBars] = useState<number[]>([])
  const [spectrumAt, setSpectrumAt] = useState(0)
  const [now, setNow] = useState(() => Date.now())
  const [lyrics, setLyrics] = useState<NotchLyricsPayload | null>(null)
  const clockRef = useRef<NotchClock>({ elapsedMs: 0, playing: false, rate: 1, receivedAt: 0 })
  const trackKey = useRef<string | null>(null)

  useEffect(() => {
    document.documentElement.dataset.theme = 'dark'
    if (!overlay) return
    const offState = overlay.onNotchState(setState)
    const offLayout = overlay.onNotchLayout(setLayout)
    const offHover = overlay.onNotchHover(setHovered)
    const offSpectrum = overlay.onNotchSpectrum((next) => {
      setBars(next)
      setSpectrumAt(next.length ? Date.now() : 0)
    })
    const offLyrics = overlay.onNotchLyrics((next) => {
      clockRef.current = { ...next.clock, receivedAt: performance.now() }
      setLyrics(next)
    })
    return () => { offState(); offLayout(); offHover(); offSpectrum(); offLyrics() }
  }, [overlay])

  useEffect(() => {
    document.documentElement.dataset.surfaceStyle = state.surfaceStyle ?? 'frosted'
  }, [state.surfaceStyle])

  // 悬停立即展开，离开稍等再收起。
  useEffect(() => {
    if (hovered) {
      setExpanded(true)
      return
    }
    const timer = setTimeout(() => setExpanded(false), COLLAPSE_DELAY_MS)
    return () => clearTimeout(timer)
  }, [hovered])

  // 切歌时露出歌名；首次收到状态（含窗口重载）不弹。
  useEffect(() => {
    const key = state.hasTrack ? `${state.title}\u0000${state.artist}` : ''
    const previous = trackKey.current
    trackKey.current = key
    if (!previous || !key || key === previous) return
    setPeek(true)
    const timer = setTimeout(() => setPeek(false), PEEK_MS)
    return () => clearTimeout(timer)
  }, [state.hasTrack, state.title, state.artist])

  // 只在展开且播放时走秒；也用于判断频谱是否过期。
  useEffect(() => {
    if (!state.playing) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), expanded ? 500 : SPECTRUM_STALE_MS)
    return () => clearInterval(timer)
  }, [expanded, state.playing])

  const isNotch = layout.mode === 'notch'
  const shape: Shape = !state.hasTrack
    ? (isNotch ? 'idle' : 'hidden')
    : expanded ? 'expanded'
      : peek ? 'peek'
        : state.playing || !isNotch ? 'compact' : 'idle'

  // 当前曲目有歌词正文才显示；歌词与曲目状态各自推送，按标题变化时可能短暂不同步，以歌词 trackKey 为准。
  const lyricLine = state.hasTrack && lyrics?.line ? lyrics : null
  const hasLyric = !!lyricLine
  // 外观设置：歌词放左/右/不显示、歌词区宽度、频谱开关。
  const appearance = {
    lyrics: state.notchLyrics ?? DEFAULT_NOTCH_APPEARANCE.lyrics,
    lyricWidth: clampNotchLyricWidth(state.notchLyricWidth ?? DEFAULT_NOTCH_APPEARANCE.lyricWidth),
    spectrum: state.notchSpectrum ?? DEFAULT_NOTCH_APPEARANCE.spectrum,
  }
  const wingLyric = hasLyric && appearance.lyrics !== 'off' ? appearance.lyrics : null
  // 刘海模式两翼按设置伸缩，形状不再对称；peek 沿用收起态的两翼。
  const wings = notchWings(appearance, hasLyric)
  const leftWing = wings.left
  const rightWing = wings.right

  const size = useMemo(() => {
    const compactWidth = isNotch
      ? layout.notchWidth + leftWing + rightWing
      : wingLyric ? appearance.lyricWidth + NOTCH_PANEL.islandChrome - (appearance.spectrum ? 0 : NOTCH_PANEL.spectrumSlot) : NOTCH_PANEL.islandWidth
    const rowHeight = isNotch ? layout.notchHeight : NOTCH_PANEL.islandHeight
    switch (shape) {
      case 'expanded': return { width: notchExpandedWidth(layout), height: notchExpandedHeight(layout, hasLyric) }
      case 'peek': return isNotch
        ? { width: compactWidth + PEEK_EXTRA.width, height: rowHeight + PEEK_EXTRA.height }
        : { width: Math.max(compactWidth, NOTCH_PANEL.islandWidth + ISLAND_PEEK_EXTRA), height: rowHeight }
      case 'compact': return { width: compactWidth, height: rowHeight }
      case 'idle': return { width: layout.notchWidth, height: layout.notchHeight }
      default: return { width: NOTCH_PANEL.islandHeight, height: NOTCH_PANEL.islandHeight }
    }
  }, [shape, layout, isNotch, hasLyric, wingLyric, leftWing, rightWing, appearance.lyricWidth, appearance.spectrum])

  const windowSize = notchWindowSize(layout)
  const top = isNotch ? 0 : NOTCH_PANEL.islandTop
  // 刘海模式下收起/切歌提示要让实体刘海保持在窗口正中：按左翼定位；其余形状居中。
  const asymmetric = isNotch && (shape === 'compact' || shape === 'peek')
  const shapeLeft = asymmetric
    ? windowSize.width / 2 - layout.notchWidth / 2 - leftWing - (shape === 'peek' ? PEEK_EXTRA.width / 2 : 0)
    : (windowSize.width - size.width) / 2

  // 热区按目标形状（而非动画中间帧）上报，主进程据此判断悬停并切换鼠标穿透。
  useEffect(() => {
    if (!overlay) return
    if (shape === 'hidden') {
      void overlay.setNotchHitBounds(null)
      return
    }
    void overlay.setNotchHitBounds({ left: shapeLeft, top, right: shapeLeft + size.width, bottom: top + size.height })
  }, [overlay, shape, size.width, size.height, shapeLeft, top])

  const control = (action: string, value?: number) => { void overlay?.notchControl(action, value) }
  const openMain = () => { void overlay?.notchOpenMain() }
  const duration = state.duration ?? 0
  const elapsed = state.playing && state.positionAt ? Math.max(0, (now - state.positionAt) / 1000) : 0
  const position = Math.min(duration > 0 ? duration : Infinity, (state.position ?? 0) + elapsed)
  const cover = state.hasTrack ? state.coverUrl ?? '' : ''
  const title = state.title || '未知歌曲'
  const artist = state.artist || '未知歌手'
  const accent = state.accent || '#8b8bf0'
  const simulated = !spectrumAt || now - spectrumAt > SPECTRUM_STALE_MS
  const radius = isNotch
    ? { top: 0, bottom: shape === 'expanded' ? 26 : shape === 'peek' ? 18 : 10 }
    : { top: shape === 'expanded' ? 26 : size.height / 2, bottom: shape === 'expanded' ? 26 : size.height / 2 }
  const rowHeight = isNotch ? layout.notchHeight : NOTCH_PANEL.islandHeight
  const wingCover = Math.min(rowHeight - 10, 24)
  const style = { '--notch-accent': accent, '--ambient-1': accent, '--notch-row': `${rowHeight}px` } as CSSProperties

  return (
    <div className={styles.stage} style={style} data-mode={layout.mode}>
      <motion.div
        className={styles.shape}
        data-shape={shape}
        style={{ top }}
        initial={false}
        animate={{
          left: shapeLeft,
          width: size.width,
          height: size.height,
          borderTopLeftRadius: radius.top,
          borderTopRightRadius: radius.top,
          borderBottomLeftRadius: radius.bottom,
          borderBottomRightRadius: radius.bottom,
          opacity: shape === 'hidden' ? 0 : 1,
          scale: shape === 'hidden' ? 0.6 : 1,
        }}
        transition={{ type: 'spring', ...liquidPillSpring }}
      >
        {isNotch && <><i className={styles.shoulderLeft} aria-hidden="true" /><i className={styles.shoulderRight} aria-hidden="true" /></>}

        {/* 收起态：左翼封面；右翼频谱，有歌词时加宽放当前句。浮岛中间放歌词或歌名。 */}
        <div className={styles.row} data-visible={(shape === 'compact' || shape === 'peek') || undefined}
          style={isNotch ? { gridTemplateColumns: `${leftWing}px ${layout.notchWidth}px ${rightWing}px` } : undefined}>
          <span className={styles.wingLeft}>
            <Cover src={cover} size={wingCover} onClick={openMain} />
            {isNotch && wingLyric === 'left' && <LyricSwap lyrics={lyricLine!} clockRef={clockRef} className={styles.wingLyric} />}
          </span>
          {isNotch && <span aria-hidden="true" />}
          {!isNotch && (
            shape !== 'peek' && wingLyric
              ? <LyricSwap lyrics={lyricLine!} clockRef={clockRef} className={styles.islandLyric} />
              : (
                <span className={styles.islandTitle} data-peek={shape === 'peek' || undefined}>
                  {title}
                  {shape === 'peek' && <span className={styles.islandArtist}>{artist}</span>}
                </span>
              )
          )}
          <span className={styles.wingRight}>
            {isNotch && wingLyric === 'right' && <LyricSwap lyrics={lyricLine!} clockRef={clockRef} className={styles.wingLyric} />}
            {appearance.spectrum && <Bars bars={bars} simulated={simulated} playing={state.playing} />}
          </span>
        </div>

        <AnimatePresence>
          {isNotch && shape === 'peek' && (
            <motion.div key="peek" className={styles.peek}
              initial={{ opacity: 0, y: -6, filter: 'blur(4px)' }}
              animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
              exit={{ opacity: 0, y: -4, filter: 'blur(4px)' }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}>
              <span className={styles.peekTitle}>{title}</span>
              <span className={styles.peekArtist}>{artist}</span>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {shape === 'expanded' && (
            <motion.div key="panel" className={styles.panel}
              style={{ paddingTop: isNotch ? layout.notchHeight : 0 }}
              initial={{ opacity: 0, scale: 0.94, filter: 'blur(6px)' }}
              animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
              exit={{ opacity: 0, scale: 0.96, filter: 'blur(4px)', transition: { duration: 0.12 } }}
              transition={{ duration: 0.26, delay: 0.06, ease: [0.16, 1, 0.3, 1] }}>
              {isNotch && (
                <div className={styles.notchBar}>
                  <span className={styles.brand}>Simple Music</span>
                  <button type="button" className={styles.ghost} onClick={openMain} title="打开主窗口" aria-label="打开主窗口">
                    <OpenIcon />
                  </button>
                </div>
              )}
              <div className={styles.main}>
                <Cover src={cover} size={56} onClick={openMain} />
                <div className={styles.meta}>
                  <div className={styles.title} title={title}>{title}</div>
                  <div className={styles.artist} title={artist}>{artist}</div>
                </div>
                {state.likeable && (
                  <button type="button" className={styles.heart} data-liked={state.liked || undefined}
                    title={state.liked ? '取消红心' : '红心'} aria-label={state.liked ? '取消红心' : '红心'} aria-pressed={!!state.liked}
                    onClick={() => control('like')}>
                    <HeartIcon filled={!!state.liked} />
                  </button>
                )}
                <div className={styles.transport}>
                  <motion.button type="button" className={styles.skip} aria-label="上一首" title="上一首"
                    disabled={!state.canSkip} onClick={(e) => { replaySkip(e.currentTarget); control('prev') }}
                    whileTap={state.canSkip ? tapScale : undefined} transition={springSnappy}>
                    <SkipIcon dir="prev" />
                  </motion.button>
                  <motion.button type="button" className={styles.play} aria-label={state.playing ? '暂停' : '播放'}
                    onClick={(e) => { replayPlayStar(e.currentTarget, state.playing ? 'down' : 'up'); control('play-pause') }}
                    animate={{ scaleX: 1, scaleY: 1 }}
                    whileHover={{ scaleX: 1.04, scaleY: 1.04 }}
                    whileTap={{ scaleX: 1.1, scaleY: 1.06 }}
                    transition={{ type: 'spring', ...liquidLiftSpring }}>
                    <PlayButtonGlass />
                    <AnimatePresence mode="wait" initial={false}>
                      <motion.span key={state.playing ? 'pause' : 'play'} className={styles.playIcon}
                        initial={{ opacity: 0, scale: 0.6, rotate: -20 }}
                        animate={{ opacity: 1, scale: 1, rotate: 0 }}
                        exit={{ opacity: 0, scale: 0.6, rotate: 20 }}
                        transition={iconSwap}>
                        {state.playing ? <PauseIcon /> : <PlayIcon />}
                      </motion.span>
                    </AnimatePresence>
                    <PlayStar />
                  </motion.button>
                  <motion.button type="button" className={styles.skip} aria-label="下一首" title="下一首"
                    disabled={!state.canSkip} onClick={(e) => { replaySkip(e.currentTarget); control('next') }}
                    whileTap={state.canSkip ? tapScale : undefined} transition={springSnappy}>
                    <SkipIcon dir="next" />
                  </motion.button>
                </div>
              </div>
              {lyricLine && (
                <div className={styles.panelLyrics}>
                  <LyricSwap lyrics={lyricLine} clockRef={clockRef} className={styles.panelLyricCurrent} />
                  <span className={styles.panelLyricNext}>{lyricLine.nextLine}</span>
                </div>
              )}
              <div className={styles.progress}>
                <span>{formatSeconds(position)}</span>
                <ScrubSlider
                  size="compact"
                  mode="commit"
                  ariaLabel="播放进度"
                  value={duration > 0 ? position : 0}
                  min={0}
                  max={duration > 0 ? duration : 1}
                  disabled={duration <= 0}
                  format={formatSeconds}
                  onChange={(sec) => control('seek', sec)}
                />
                <span>{duration > 0 ? formatSeconds(duration) : '--:--'}</span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </div>
  )
}

/** 换句时旧句上移淡出、新句从下方进入。 */
function LyricSwap({ lyrics, clockRef, className }: { lyrics: NotchLyricsPayload; clockRef: React.RefObject<NotchClock>; className?: string }) {
  return (
    <span className={`${styles.lyricSwap} ${className ?? ''}`}>
      <AnimatePresence initial={false}>
        <motion.span key={`${lyrics.trackKey}:${lyrics.lineIndex}`} className={styles.lyricSlot}
          initial={{ opacity: 0, y: 10, filter: 'blur(3px)' }}
          animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
          exit={{ opacity: 0, y: -10, filter: 'blur(3px)' }}
          transition={{ duration: 0.32, ease: [0.16, 1, 0.3, 1] }}>
          <NotchLyricLine lyrics={lyrics} clockRef={clockRef} />
        </motion.span>
      </AnimatePresence>
    </span>
  )
}
