import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { useBilibiliTrackDisplay } from '../../hooks/useBilibiliTrackDisplay'
import { useTrackCover } from '../../hooks/useTrackCover'
import { useLyricsStore } from '../../stores/lyrics'
import { usePlayerStore } from '../../stores/player'
import { seekPlayback } from '../../lib/playback-controls'
import { useProviderStore } from '../../stores/providers'
import { useSettingsStore } from '../../stores/settings'
import { useLyricsSourceDialogStore } from '../../stores/lyrics-source-dialog'
import { useShortcutStore } from '../../stores/shortcuts'
import { shouldIgnoreShortcut } from '../../lib/shortcuts'
import { useVisualStore } from '../../stores/visual'
import { useLightTheme } from '../../hooks/useLightTheme'
import { useMotion } from '../../hooks/useMotion'
import { useLyricsSourceLabel } from '../../hooks/useLyricsSourceLabel'
import { LyricLine } from './LyricLine'
import { KtvLine } from './KtvLine'
import { ArtistLinks } from '../ui/ArtistLinks'
import { SourceFallbackBadge } from '../Player/SourceFallbackBadge'
import { PlayerBar } from '../Player/PlayerBar'
import { LyricStylePicker } from './LyricStylePicker'
import { LYRIC_STYLE_VIEWS } from './styles/registry'
import { DEFAULT_LYRIC_STYLE, isLyricStyleId, lyricStyleInfo, resolveLyricsView } from '../../lib/lyric-style-catalog'
import { useLyricStylesStore } from '../../stores/lyric-styles'
import { LibraryTabs } from '../../pages/LibraryTabs'
import { ScrubSlider } from '../ui/ScrubSlider'
import styles from './LyricsPanel.module.css'
import { LYRICS_COVER_PX, sizedImage } from '../../lib/image-size'
import { CoverImage } from '../ui/CoverImage'
import { useWorkingCover } from '../../hooks/useWorkingCover'
import { gearPopoverTwist, LYRICS_PANEL_FADE_MS } from '../../lib/motion-presets'
import { LYRIC_FOLLOW_DURATION_MS, LYRIC_FOLLOW_EASING, lyricDistance, lyricFollowDelay } from '../../lib/lyric-follow'
import { fitLyricTransition, lyricLineDwellSec, lyricLineInstantFill } from '../../lib/lyric-tempo'

const LyricsScene = lazy(() => import('./LyricsScene'))

/** 当前句切行过渡相对正常句的时长比例（以跟随弹簧为基准），供 JS 动画和 CSS 过渡共用。 */
function lyricSwitchScale(lines: readonly { time: number; text: string }[], index: number): number {
  return fitLyricTransition(LYRIC_FOLLOW_DURATION_MS / 1000, lyricLineDwellSec(lines, index)) / (LYRIC_FOLLOW_DURATION_MS / 1000)
}

interface LyricsPanelProps {
  open: boolean
  /** 沉浸模式:淡出 header 控件并隐藏鼠标指针 */
  controlsHidden?: boolean
  onClose: () => void
}

/** 进入歌词页后停留多久再躲起来，让用户先看到收起与切换在哪。 */
const HEADER_INTRO_MS = 1400
/** 指针离开后稍等再躲，避免擦边时来回闪。 */
const HEADER_LEAVE_MS = 450

/**
 * 页头两端的自动躲藏（与歌手页返回按钮同一套节奏，独立于播放栏的空闲隐藏）：
 * 打开歌词页先露面，随后各自滑出最近的窗口边；指针移到对应角落或键盘聚焦时滑回，pinned 时保持可见。
 */
function HeaderDock({ side, open, pinned, children }: { side: 'left' | 'right'; open: boolean; pinned: boolean; children: React.ReactNode }) {
  const dockRef = useRef<HTMLDivElement>(null)
  const [introDone, setIntroDone] = useState(false)
  const [hovering, setHovering] = useState(false)
  const [focused, setFocused] = useState(false)
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const hidden = open && introDone && !hovering && !focused && !pinned

  // 每次打开重新走一遍「先露面再躲起」
  useEffect(() => {
    setIntroDone(false)
    if (!open) return
    const timer = setTimeout(() => setIntroDone(true), HEADER_INTRO_MS)
    return () => clearTimeout(timer)
  }, [open])
  useEffect(() => () => clearTimeout(leaveTimer.current), [])

  // 躲藏距离按当前位置量：整组控件移出最近的窗口边，而不是固定像素。
  useEffect(() => {
    const content = dockRef.current?.firstElementChild
    if (!hidden || !content || !dockRef.current) return
    const rect = content.getBoundingClientRect()
    const distance = side === 'left' ? -Math.ceil(rect.right + 12) : Math.ceil(window.innerWidth - rect.left + 12)
    dockRef.current.style.setProperty('--dock-hide-x', `${distance}px`)
  }, [hidden, side])

  return (
    <div
      ref={dockRef}
      className={`${styles.headerDock} no-drag`}
      data-side={side}
      data-hidden={hidden}
      onPointerEnter={() => { clearTimeout(leaveTimer.current); setHovering(true) }}
      onPointerLeave={() => { leaveTimer.current = setTimeout(() => setHovering(false), HEADER_LEAVE_MS) }}
      onFocus={(event) => setFocused(event.target.matches(':focus-visible'))}
      onBlur={() => setFocused(false)}
    >
      <div className={styles.headerDockContent}>{children}</div>
    </div>
  )
}

function ChevronDown() {
  return (
    <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor"
      strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="4 7 10 13 16 7" />
    </svg>
  )
}

function GearIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="3.2" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  )
}

function TranslateIcon() {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 5h9M8.5 3v2M11 5c-.8 3.6-3.2 6.6-6.5 8.2M6.6 8.6c1.2 2 3 3.6 5 4.4" />
      <path d="m12.5 21 4-9 4 9M14 17.6h5" />
    </svg>
  )
}

/** 罗马音：上方小注音、下方正文 */
function RomaIcon() {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 4.5h8" strokeWidth="1.5" opacity="0.6" />
      <path d="m6 20 6-12 6 12M8.2 15.6h7.6" />
    </svg>
  )
}

function ChevronRight() {
  return (
    <svg viewBox="0 0 20 20" width="12" height="12" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="8 5 13 10 8 15" />
    </svg>
  )
}

/** 歌词同步步进：单箭头 0.1 秒，双箭头 0.5 秒；方向与时间轴一致（左 = 延后） */
function StepIcon({ dir, double }: { dir: -1 | 1; double?: boolean }) {
  return (
    <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor"
      strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
      style={dir < 0 ? { transform: 'scaleX(-1)' } : undefined}>
      {double ? <><polyline points="5 5 10 10 5 15" /><polyline points="11 5 16 10 11 15" /></> : <polyline points="8 5 13 10 8 15" />}
    </svg>
  )
}

/** 排版预设缩略：左封面方块、右三行歌词，按预设比例画 */
function LayoutGlyph({ cover, lines }: { cover: number; lines: number }) {
  const y = 12 - cover / 2
  return (
    <svg viewBox="0 0 36 24" width="36" height="24" fill="none" aria-hidden="true">
      <rect x={11 - cover / 2} y={y} width={cover} height={cover} rx="2.5" fill="currentColor" opacity="0.55" />
      {[8, 12, 16].map((ly, i) => (
        <rect key={ly} x={20} y={ly - 1} width={i === 1 ? lines : lines * 0.72} height="2" rx="1" fill="currentColor" opacity={i === 1 ? 0.95 : 0.45} />
      ))}
    </svg>
  )
}

/** 歌名溢出时左右往返滚动展示完整内容,未溢出时保持静态 */
function MarqueeTrackName({ text }: { text: string }) {
  const outerRef = useRef<HTMLDivElement>(null)
  const innerRef = useRef<HTMLSpanElement>(null)
  const [dist, setDist] = useState(0)

  useEffect(() => {
    const outer = outerRef.current
    const inner = innerRef.current
    if (!outer || !inner) return
    const measure = () => {
      const overflow = inner.scrollWidth - outer.clientWidth
      setDist(overflow > 1 ? overflow : 0)
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(outer)
    ro.observe(inner)
    return () => ro.disconnect()
  }, [text])

  const scrolling = dist > 0
  return (
    <div
      ref={outerRef}
      className={`${styles.trackName} ${scrolling ? styles.trackNameScrolling : ''}`}
      title={text}
    >
      <span
        ref={innerRef}
        className={styles.trackNameInner}
        style={
          scrolling
            ? ({
                '--marquee-dist': `${dist}px`,
                '--marquee-duration': `${Math.max(6, Math.round(dist / 24) + 3)}s`
              } as React.CSSProperties)
            : undefined
        }
      >
        {text}
      </span>
    </div>
  )
}

/** 舞台封面：切歌时旧封面叠在上方，等新封面解码完成后再淡出，未命中预热时也不露出空白。 */
function StageCoverArt({ src, alt, fallback }: { src: string; alt: string; fallback: React.ReactNode }) {
  const reducedMotion = !useMotion('lyricsLineMotion')
  const [current, setCurrent] = useState(src)
  const [leaving, setLeaving] = useState<string | null>(null)
  const [loaded, setLoaded] = useState<string | null>(null)
  if (src !== current) {
    setLeaving(reducedMotion ? null : current)
    setCurrent(src)
  }
  useEffect(() => { if (reducedMotion) setLeaving(null) }, [reducedMotion])
  // 失败也视为就绪，避免旧封面一直压在上面
  const settle = () => setLoaded(src)
  return (
    <>
      <CoverImage className={styles.coverArt} src={src} alt={alt} draggable={false} onLoad={settle} onError={settle} fallback={fallback} />
      {leaving && !reducedMotion && (
        <img
          key={leaving}
          className={`${styles.coverArt} ${styles.coverArtLeaving}`}
          data-waiting={loaded !== src}
          src={leaving}
          alt=""
          aria-hidden="true"
          draggable={false}
          onAnimationEnd={() => setLeaving(null)}
        />
      )}
    </>
  )
}

/** 排版预设按流式尺寸体系调校：封面大小与分栏比例联动，不再叠加位移。 */
/**
 * 没有歌词时的状态：加载中、纯音乐、暂无歌词。
 * 选择入口在加载中也占位，状态切换时文字不跳动；纯音乐只留一个轻量入口，并可在设置里整个隐藏。
 */
function LyricsEmptyState({ stage = false, onChoose }: { stage?: boolean; onChoose: () => void }) {
  const track = usePlayerStore((s) => s.currentTrack)
  const loading = useLyricsStore((s) => s.loading)
  const instrumental = useLyricsStore((s) => s.instrumental)
  const instrumentalHint = useSettingsStore((s) => s.lyricsInstrumentalHint)
  const hasMatchingSource = useProviderStore((s) => [s.byId.netease, s.byId.qq].some(source => source.enabled && source.auth === 'authenticated'))
  const message = loading ? '正在加载歌词…'
    : instrumental ? '纯音乐，请欣赏'
    : track?.source === 'apple'
      ? hasMatchingSource ? '暂无可用歌词' : '暂无 Apple Music 原生歌词，可启用网易云或 QQ 音乐补充匹配'
      : '暂无歌词'
  // 用户关掉纯音乐提示时只留舞台本身；仍可从更多菜单选择歌词。
  if (instrumental && !loading && !instrumentalHint) return stage ? null : <div className={styles.empty} />
  return (
    <div className={stage ? styles.stageEmpty : styles.empty} data-state={loading ? 'loading' : instrumental ? 'instrumental' : 'none'}>
      <span className={instrumental && !loading ? styles.emptyInstrumental : undefined}>{message}</span>
      {track && (
        <button
          type="button"
          className={`${instrumental ? styles.emptySourceLink : styles.emptySourceButton} no-drag`}
          style={loading ? { visibility: 'hidden' } : undefined}
          disabled={loading}
          tabIndex={loading ? -1 : undefined}
          onClick={onChoose}
        >
          {instrumental ? '仍要选择歌词' : '选择歌词'}
        </button>
      )}
    </div>
  )
}

const LAYOUT_PRESETS = [
  { label: '平衡', glyph: { cover: 12, lines: 11 }, fontScale: 1, layout: { coverScale: 1, coverX: 0, coverY: 0, lyricsWidth: 56, lyricsX: 0, lyricsY: 0 } },
  { label: '封面主导', glyph: { cover: 16, lines: 8 }, fontScale: 0.9, layout: { coverScale: 1.18, coverX: 0, coverY: 0, lyricsWidth: 50, lyricsX: 0, lyricsY: 0 } },
  { label: '歌词主导', glyph: { cover: 8, lines: 14 }, fontScale: 1.12, layout: { coverScale: 0.8, coverX: 0, coverY: 0, lyricsWidth: 62, lyricsX: 0, lyricsY: 0 } },
]

const PLAYER_STYLES = [
  { id: 'stage', label: '舞台控件' },
  { id: 'dock', label: '底部栏' },
] as const

/** 用户手动滚动歌词后,这么久没再滚动才恢复自动居中 */
const USER_SCROLL_RESUME_MS = 4000

interface LayoutSliderProps {
  label: string
  value: number
  min: number
  max: number
  step: number
  format: (value: number) => string
  onChange: (value: number) => void
}

function LayoutSlider({ label, value, min, max, step, format, onChange }: LayoutSliderProps) {
  return (
    <div className={styles.layoutSliderRow} title={label}>
      <span className={styles.fontGlyph} data-size="s" aria-hidden="true">A</span>
      <div className={styles.layoutSlider}>
        <ScrubSlider variant="knob" ariaLabel={label} ariaValueText={format} min={min} max={max} step={step} value={value} onChange={onChange} />
      </div>
      <span className={styles.fontGlyph} data-size="l" aria-hidden="true">A</span>
      <span className={styles.layoutValue}>{format(value)}</span>
    </div>
  )
}

/** 是否有别的层（弹窗、下拉、歌曲菜单、播放栏展开的菜单）会处理这次 Esc；主内容区里的展开状态不算。 */
function escapeHandledElsewhere(): boolean {
  if (document.querySelector('dialog[open], :popover-open, [data-track-action-layer]')) return true
  const shell = document.querySelector('[data-app-shell]')
  return Array.from(document.querySelectorAll('[aria-expanded="true"]')).some(element => !shell?.contains(element))
}

export function LyricsPanel({ open, controlsHidden, onClose }: LyricsPanelProps) {
  // 跟随当前行的滚动属于换句的一部分，由「歌词换句动画」统一控制。
  const reducedMotion = !useMotion('lyricsLineMotion')
  const coverFlight = useMotion('pageTransitionMotion')
  // 浏览恢复计时器会保留旧闭包，滚动执行时读取最新开关。
  const reducedMotionRef = useRef(reducedMotion)
  reducedMotionRef.current = reducedMotion
  const track = usePlayerStore((s) => s.currentTrack)
  const trackDisplay = useBilibiliTrackDisplay(track)
  const trackCover = useTrackCover(track)
  const lines = useLyricsStore((s) => s.lines)
  const translation = useLyricsStore((s) => s.translation)
  const romaji = useLyricsStore((s) => s.romaji)
  const offsetSec = useLyricsStore((s) => s.offsetSec)
  const setOffsetSec = useLyricsStore((s) => s.setOffsetSec)
  const currentIndex = useLyricsStore((s) => s.currentIndex)
  const wordLines = useLyricsStore((s) => s.wordLines)           // added by Agent A
  const storedMode = useSettingsStore((s) => s.lyricsPanelMode)  // added by Agent A
  const setMode = useSettingsStore((s) => s.setLyricsPanelMode)  // added by Agent A
  const lyricsFontScale = useSettingsStore((s) => s.lyricsFontScale)
  const activeGlow = useSettingsStore((s) => s.lyricsActiveGlow)
  const setLyricsFontScale = useSettingsStore((s) => s.setLyricsFontScale)
  const lyricsLayout = useSettingsStore((s) => s.lyricsLayout)
  const setLyricsLayout = useSettingsStore((s) => s.setLyricsLayout)
  const showTranslation = useSettingsStore((s) => s.lyricsShowTranslation)
  const setShowTranslation = useSettingsStore((s) => s.setLyricsShowTranslation)
  const showRoma = useSettingsStore((s) => s.lyricsShowRoma)
  const setShowRoma = useSettingsStore((s) => s.setLyricsShowRoma)
  const playerStyle = useSettingsStore((s) => s.lyricsPlayerStyle)
  const setPlayerStyle = useSettingsStore((s) => s.setLyricsPlayerStyle)
  const lyricStyle = useLyricStylesStore((s) => s.style)
  // 「动态」下实际显示的样式：未知样式回落默认样式，不改写用户的选择。
  const view = resolveLyricsView({ mode: storedMode, style: lyricStyle })
  // 下方逐行歌词、封面飞入与 3D 场景沿用这三种布局：除 3D 舞台外的动态样式都走跃字这套舞台底。
  const mode = view === 'stage3d' ? '3d' : view === 'lyrics' ? 'lyrics' : 'pop'
  const StyleStage = view !== 'lyrics' ? LYRIC_STYLE_VIEWS[view].Stage : undefined
  // 模式切换右侧显示的样式名：歌词模式下也显示上次选的样式，切过去就是它
  const dynamicLabel = lyricStyleInfo(isLyricStyleId(lyricStyle) ? lyricStyle : DEFAULT_LYRIC_STYLE).label
  const opaqueStyle = view !== 'lyrics' && !!lyricStyleInfo(view).opaque
  const lightTheme = useLightTheme()
  const playing = usePlayerStore((s) => s.status === 'playing' || (s.currentTrack?.source === 'apple' && s.status === 'loading'))
  const lowPower = useVisualStore((s) => s.performanceMode === 'eco')
  const backgroundColor = useVisualStore((s) => s.fx.backgroundColor)

  // 面板常驻挂载,关闭时仅 translateY(100%) 移出视口——若内容照常渲染,
  // 激活行 KtvLine 的 rAF 扫光、封面模糊层、数百行歌词节点会在后台空转。
  // 关闭后等收起过渡(0.42s)结束再卸载内容;打开时渲染期同步挂载,
  // 保证依赖 scrollRef 容器的定位 effect 在同一次提交后就能拿到 DOM
  const [contentMounted, setContentMounted] = useState(open)
  const backdropCover = useWorkingCover(contentMounted ? sizedImage(trackCover ?? '', LYRICS_COVER_PX) : '')
  if (open && !contentMounted) setContentMounted(true)
  useEffect(() => {
    if (open) return
    const timer = setTimeout(() => setContentMounted(false), 460)
    return () => clearTimeout(timer)
  }, [open])

  // 动态歌词样式选择器（页头样式按钮展开）
  const [stylePickerOpen, setStylePickerOpen] = useState(false)

  // 右缘侧栏的歌词设置浮层(自由排版/字号/同步)
  const [settingsPopOpen, setSettingsPopOpen] = useState(false)
  const sourceDialogOpen = useLyricsSourceDialogStore((s) => s.open)
  const lyricSourceLabel = useLyricsSourceLabel()
  const openSourceDialog = () => {
    setSettingsPopOpen(false)
    setStylePickerOpen(false)
    useLyricsSourceDialogStore.getState().show()
  }
  useEffect(() => {
    if (!sourceDialogOpen) return
    setSettingsPopOpen(false)
    setStylePickerOpen(false)
  }, [sourceDialogOpen])
  // Esc 收起歌词页。捕获阶段监听（快捷键层会拦下冒泡并 preventDefault，故不看 defaultPrevented）；
  // 本页浮层、弹窗或播放栏菜单打开时 Esc 只关它们，同一次按键不连带收起歌词。
  useEffect(() => {
    if (!open || typeof window === 'undefined') return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.repeat || event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
      if (useShortcutStore.getState().recording || shouldIgnoreShortcut(event.target)) return
      if (settingsPopOpen || stylePickerOpen || sourceDialogOpen || escapeHandledElsewhere()) return
      onClose()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [open, settingsPopOpen, stylePickerOpen, sourceDialogOpen, onClose])
  // 点浮层与齿轮以外的地方或按 Esc 收起设置浮层；Esc 走捕获阶段，全局快捷键层会拦下冒泡的按键。
  const settingsAnchorRef = useRef<HTMLDivElement>(null)
  const settingsGearRef = useRef<HTMLButtonElement>(null)
  const settingsPopRef = useRef<HTMLDivElement>(null)
  const popTwist = useMotion('popoverSproutMotion')
  // 浮层以齿轮中心为旋转轴：用未变换的布局位置换算，浮层自身的 translateY(-50%) 也要补回。
  useLayoutEffect(() => {
    const gear = settingsGearRef.current
    const pop = settingsPopRef.current
    if (!settingsPopOpen || !gear || !pop) return
    const x = gear.offsetLeft + gear.offsetWidth / 2 - pop.offsetLeft
    const y = gear.offsetTop + gear.offsetHeight / 2 - pop.offsetTop + pop.offsetHeight / 2
    pop.style.transformOrigin = `${x}px ${y}px`
  }, [settingsPopOpen])
  useEffect(() => {
    if (!settingsPopOpen) return
    const onPointerDown = (event: PointerEvent) => {
      if (!settingsAnchorRef.current?.contains(event.target as Node)) setSettingsPopOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !settingsPopRef.current?.querySelector('[data-glide-select]:popover-open')) {
        setSettingsPopOpen(false)
      }
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [settingsPopOpen])

  const scrollRef = useRef<HTMLDivElement>(null)
  const coverFlipRef = useRef<HTMLDivElement>(null)
  const splitRef = useRef<HTMLDivElement>(null)
  const stageControlsRef = useRef<HTMLDivElement>(null)
  const followAnimsRef = useRef(new Map<HTMLElement, Animation>())
  const lastFollowRef = useRef({ index: -1, at: 0 })

  // 用户手动滚动的挂起窗口:在此时间戳之前不做自动居中
  const userScrollUntilRef = useRef(0)
  const resumeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // 浏览态:用户滚动后为 true,此时歌词行才显示悬停高亮、才可点击跳转
  const [browsing, setBrowsing] = useState(false)

  const clearResumeTimer = () => {
    if (resumeTimerRef.current) {
      clearTimeout(resumeTimerRef.current)
      resumeTimerRef.current = null
    }
  }

  const scrollToLine = (index: number, behavior: ScrollBehavior) => {
    const container = scrollRef.current
    if (!container) return
    const el = container.querySelector<HTMLElement>(`[data-line='${index}']`)
    if (!el && index >= 0) return
    const top = el ? el.offsetTop - container.clientHeight / 2 + el.clientHeight / 2 : 0
    container.scrollTo({ top, behavior: reducedMotionRef.current ? 'instant' : behavior })
  }

  /** 自动跟随切行：先瞬移到目标位置，再让附近各行带弹性依次追上(错峰弹簧)，而不是整块平移。 */
  const followToLine = (index: number) => {
    const container = scrollRef.current
    if (!container) return
    const el = container.querySelector<HTMLElement>(`[data-line='${index}']`)
    if (!el) return
    const anims = followAnimsRef.current
    // 弹簧只用于正常播放推进到下一句。拖动进度条、跳转时行号会在几十毫秒内连续跳变，
    // 每次重启带延迟的弹簧会让歌词原地抖动，这类变化直接平滑滚动。
    const now = performance.now()
    const last = lastFollowRef.current
    lastFollowRef.current = { index, at: now }
    const natural = index === last.index + 1 && now - last.at > 250
    const view = container.clientHeight
    const from = container.scrollTop
    const top = el.offsetTop - view / 2 + el.clientHeight / 2
    if (!natural || reducedMotionRef.current || Math.abs(top - from) < 1 || Math.abs(top - from) > view) {
      for (const anim of anims.values()) anim.finish()
      anims.clear()
      scrollToLine(index, 'smooth')
      return
    }
    // 上一次切行还没落位时，接着当前的偏移继续补间，避免跳帧。
    const carries = new Map<HTMLElement, number>()
    for (const [row, anim] of anims) {
      if (anim.playState !== 'finished') carries.set(row, new DOMMatrixReadOnly(getComputedStyle(row).transform).m42)
      anim.cancel()
    }
    anims.clear()
    container.scrollTo({ top, behavior: 'instant' })
    // 以实际滚动量为准：到达首尾时浏览器会钳住 scrollTop。
    const delta = container.scrollTop - from
    if (!delta) return
    // 只处理切行前后落在视口内的行：从当前行向两侧找到出视口为止。
    // 固定行数在窗口高、字号小时盖不住最上方的行，没有补间的行会直接跳到新位置。
    const visibleTop = Math.min(from, container.scrollTop)
    const visibleBottom = Math.max(from, container.scrollTop) + view
    const rows: HTMLElement[] = [el]
    for (let row = el.previousElementSibling; row instanceof HTMLElement && row.dataset.line !== undefined; row = row.previousElementSibling) {
      if (row.offsetTop + row.offsetHeight < visibleTop) break
      rows.push(row)
    }
    for (let row = el.nextElementSibling; row instanceof HTMLElement && row.dataset.line !== undefined; row = row.nextElementSibling) {
      if (row.offsetTop > visibleBottom) break
      rows.push(row)
    }
    // 短句停留不够一整段弹簧，按停留时长等比压缩时长和错峰。
    const scale = lyricSwitchScale(useLyricsStore.getState().lines, index)
    rows.forEach((row) => {
      const line = Number(row.dataset.line)
      const anim = row.animate(
        [{ transform: `translateY(${delta + (carries.get(row) ?? 0)}px)` }, { transform: 'translateY(0)' }],
        { duration: LYRIC_FOLLOW_DURATION_MS * scale, delay: lyricFollowDelay(line, index) * scale, easing: LYRIC_FOLLOW_EASING, fill: 'backwards' }
      )
      anims.set(row, anim)
      anim.onfinish = () => { if (anims.get(row) === anim) anims.delete(row) }
    })
  }

  // 播放栏 ↔ 歌词页衔接：打开时舞台封面从播放栏封面的位置飞出，收起时飞回播放栏。
  // 播放栏在打开后保留一小段淡出(见 App)，收起时与面板同一次提交挂载，因此两端都量得到。
  const wasOpenRef = useRef(open)
  useLayoutEffect(() => {
    const wasOpen = wasOpenRef.current
    wasOpenRef.current = open
    const flip = coverFlipRef.current
    if (!coverFlight) {
      for (const animation of flip?.getAnimations() ?? []) animation.cancel()
      return
    }
    if (wasOpen === open || mode !== 'lyrics') return
    const dockCover = document.querySelector<HTMLElement>('[data-dock-cover]')
    if (!flip || !dockCover) return
    const dock = dockCover.getBoundingClientRect()
    const stage = flip.getBoundingClientRect()
    if (!dock.width || !stage.width) return
    const docked = `translate(${dock.left - stage.left}px, ${dock.top - stage.top}px) scale(${dock.width / stage.width})`
    for (const anim of flip.getAnimations()) anim.cancel()
    flip.animate(
      open ? [{ transform: docked }, { transform: 'none' }] : [{ transform: 'none' }, { transform: docked }],
      open
        ? { duration: 620, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
        : { duration: 420, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', fill: 'forwards' }
    )
  }, [open, mode, coverFlight])

  // 舞台控件随沉浸隐去后，封面区要整体下移半个控件高度，才与居中的歌词列重新对齐。
  // 控件高度随窗口与字号变化，按实际尺寸写入 CSS 变量，不触发重渲染。
  useEffect(() => {
    const split = splitRef.current
    const controls = stageControlsRef.current
    if (!split) return
    // 底部播放栏模式由 CSS 按播放栏留白给出下移量。
    if (!controls) {
      split.style.removeProperty('--lyrics-idle-shift')
      return
    }
    const measure = () => {
      const gap = parseFloat(getComputedStyle(controls.parentElement ?? controls).rowGap) || 0
      split.style.setProperty('--lyrics-idle-shift', `${Math.round((controls.offsetHeight + gap) / 2)}px`)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(controls)
    return () => observer.disconnect()
  }, [contentMounted, mode, playerStyle])

  // 面板收起/切模式时顺带收起下拉与浮层,避免下次打开残留展开态
  useEffect(() => {
    if (!open || mode === 'lyrics') setStylePickerOpen(false)
    if (!open || mode !== 'lyrics') setSettingsPopOpen(false)
  }, [open, mode])

  // 歌词就位、重新打开或切回普通模式时，按当前播放行恢复定位。
  // 先解除浏览挂起；只有尚未进入第一句时才回到开头，避免覆盖当前行定位。
  useEffect(() => {
    userScrollUntilRef.current = 0
    clearResumeTimer()
    setBrowsing(false)
    if (open && mode === 'lyrics' && contentMounted) {
      scrollToLine(useLyricsStore.getState().currentIndex, 'instant')
    }
  }, [lines, mode, open, contentMounted])

  // 平滑滚动到当前行（仅纯歌词模式;用户正在浏览歌词时挂起,不抢滚动位置）
  useEffect(() => {
    if (mode !== 'lyrics' || currentIndex < 0 || !open) return
    if (Date.now() < userScrollUntilRef.current) return
    followToLine(currentIndex)
  }, [currentIndex, open, mode, reducedMotion])

  // 手动滚动检测:wheel/touchmove 只来自用户(程序 scrollTo 不触发),
  // 挂起自动居中,停止滚动 4s 后恢复并平滑回到当前行
  useEffect(() => {
    if (mode !== 'lyrics' || !open) return
    const container = scrollRef.current
    if (!container) return
    const onUserScroll = () => {
      userScrollUntilRef.current = Date.now() + USER_SCROLL_RESUME_MS
      setBrowsing(true)
      clearResumeTimer()
      resumeTimerRef.current = setTimeout(() => {
        userScrollUntilRef.current = 0
        setBrowsing(false)
        const idx = useLyricsStore.getState().currentIndex
        if (idx >= 0) scrollToLine(idx, 'smooth')
      }, USER_SCROLL_RESUME_MS)
    }
    container.addEventListener('wheel', onUserScroll, { passive: true })
    container.addEventListener('touchmove', onUserScroll, { passive: true })
    return () => {
      container.removeEventListener('wheel', onUserScroll)
      container.removeEventListener('touchmove', onUserScroll)
      clearResumeTimer()
    }
    // lines.length 影响滚动容器是否渲染(空歌词是 .empty 占位),变化时需重新挂监听;
    // contentMounted 变化意味着容器刚重建,同样要重挂
  }, [mode, open, lines.length, contentMounted])

  // 点击歌词行跳转:仅浏览态(滚动过)可点——没滚动过说明用户没有跳转意图。
  // 行时间是"歌词时间轴"上的值,换算回播放位置要减去用户偏移;
  // 加 10ms 保证落点在该行内而不是压在边界上。点击即表达了"回到跟唱位置",立即解除滚动挂起
  const seekToLine = (lineTime: number, index: number) => {
    if (!browsing) return
    userScrollUntilRef.current = 0
    clearResumeTimer()
    setBrowsing(false)
    seekPlayback(Math.max(0, lineTime - offsetSec + 0.01))
    // 点击当前高亮行时行号可能不变，也需要主动恢复定位。
    scrollToLine(index, 'smooth')
  }

  // 内容不透明铺满面板时(有封面的纯歌词模式/3D 场景),面板自身的全屏
  // modal 级 backdrop-filter 完全被遮挡,却仍迫使 GPU 逐帧模糊取样整个视口——去掉它
  const backdropOccluded = contentMounted && ((mode !== '3d' && !!trackCover) || mode === '3d' || opaqueStyle)
  // 不透明面板完全铺满后，底下的页面与背景都看不见，却仍随每一帧整窗重绘（粒光每帧都更新）。
  // 打开过渡结束后在根节点标记，相关组件按此跳过渲染（保留 DOM 与滚动位置）；开始收起时立即撤掉。
  const [coverSettled, setCoverSettled] = useState(false)
  useEffect(() => {
    if (!open || !backdropOccluded) {
      setCoverSettled(false)
      return
    }
    const timer = setTimeout(() => setCoverSettled(true), LYRICS_PANEL_FADE_MS + 40)
    return () => clearTimeout(timer)
  }, [open, backdropOccluded])
  const coveringApp = open && backdropOccluded && coverSettled
  useEffect(() => {
    if (!coveringApp) return
    document.documentElement.setAttribute('data-lyrics-covering', '')
    return () => document.documentElement.removeAttribute('data-lyrics-covering')
  }, [coveringApp])
  // 阅读设置时保持控件可见，收起菜单后恢复空闲沉浸。
  const immersive = controlsHidden && !stylePickerOpen && !settingsPopOpen && !sourceDialogOpen

  return (
    <div style={{ '--lyrics-panel-fade': `${LYRICS_PANEL_FADE_MS}ms` } as React.CSSProperties} className={`${styles.panel}${lowPower ? ` ${styles.lowPower}` : ''}${mode === 'lyrics' ? ` ${styles.listeningRoom}` : ''}${mode === 'lyrics' && playerStyle === 'dock' ? ` ${styles.dockPlayer}` : ''}${mode === '3d' && lightTheme ? ` ${styles.lightScene}` : ''}${view !== 'lyrics' && lyricStyleInfo(view).darkStage ? ` ${styles.darkStage}` : ''}${open ? ` ${styles.open}` : ''}${immersive ? ` ${styles.immersive}` : ''}${backdropOccluded ? ` ${styles.noBackdrop}` : ''}`} data-playing={mode === 'lyrics' ? playing : undefined} data-active-glow={activeGlow ? undefined : 'off'} aria-hidden={!open}>
      {/* 关页后随正文卸载页头，停止隐藏的透镜贴图更新。 */}
      {contentMounted && <div className={styles.header}>
        <HeaderDock side="left" open={open} pinned={false}>
          <button data-lg="" className={`${styles.closeBtn} no-drag`} onClick={onClose} aria-label="收起歌词" title="收起">
            <span className={styles.closeBtnIcon}><ChevronDown /></span>
            <span className={styles.closeBtnLabel} aria-hidden="true"><span>收起</span></span>
          </button>
        </HeaderDock>

        {/* 模式切换：逐行歌词 / 动态；动态样式收在样式按钮的选择器里，平时不铺开 */}
        <HeaderDock side="right" open={open} pinned={stylePickerOpen}>
        <div className={`${styles.modeBar} no-drag`}>
          {/* 与我的库分类同一枚流体玻璃透镜；配色在 .modeTabs 里换成歌词页墨色。
              右侧标签直接显示所选的动态样式名（换样式时透镜随宽度流过去），已在动态下再点它打开样式选择器。 */}
          <div className={styles.modeBtnAnchor}>
            <LibraryTabs
              ariaLabel="歌词显示模式"
              className={styles.modeTabs}
              tabClassName={styles.modeTab}
              value={storedMode}
              items={[
                { value: 'lyrics', label: '歌词' },
                { value: 'dynamic', label: dynamicLabel },
              ]}
              onChange={(next) => {
                if (next === 'lyrics') {
                  setMode('lyrics')
                  setStylePickerOpen(false)
                } else if (storedMode === 'dynamic') setStylePickerOpen(!stylePickerOpen)
                else setMode('dynamic')
              }}
            />
            {/* 动态下才浮现的下箭头：盖在透镜之上单独做动效（透镜里是静态贴图，放在标签内会被挡住）；面板展开时翻成上箭头 */}
            <svg className={styles.modeChevron} data-show={storedMode === 'dynamic'} data-open={stylePickerOpen} viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
              <path d="M2.5 4.5 6 8l3.5-3.5" pathLength={1} />
            </svg>
            <AnimatePresence>
              {stylePickerOpen && (
                <LyricStylePicker
                  onClose={() => setStylePickerOpen(false)}
                />
              )}
            </AnimatePresence>
          </div>
        </div>
        </HeaderDock>

      </div>}

      {/* ===== 跃字模式 =====(与纯歌词共用封面虚化底与氛围霞光;收起后卸载) */}
      {mode === 'pop' && contentMounted && (
        <>
          {/* 不透明铺满的样式（如镜台）会盖住底层：不垫封面虚化与霞光，免得它们在下面空转动画。 */}
          {!opaqueStyle && <>
            {trackCover && (
              <div
                className={styles.blurBg}
                style={{ backgroundImage: `url(${backdropCover})` }}
              />
            )}
            <div className={styles.auroraStage} aria-hidden="true" />
            <div className={styles.flowStage} aria-hidden="true" />
          </>}
          {StyleStage && <div className={styles.styleStage}><StyleStage /></div>}
          {lines.length === 0 && <LyricsEmptyState stage onChoose={openSourceDialog} />}
        </>
      )}

      {/* ===== 纯歌词模式 =====(关闭并收起完成后卸载,不在后台空转) */}
      {mode === 'lyrics' && contentMounted && (
        <>
          {/* 封面模糊背景 */}
          {trackCover && (
            <div
              className={styles.blurBg}
              style={{ backgroundImage: `url(${backdropCover})` }}
            />
          )}

          {/* 氛围霞光舞台：两团氛围色缓慢漂移，跟切歌变色 */}
          <div className={styles.auroraStage} aria-hidden="true" />

          {/* Apple Music 式左右分栏:左侧封面+信息,右侧歌词 */}
          <div
            ref={splitRef}
            className={styles.splitLayout}
            style={{
              '--lyrics-cover-scale': lyricsLayout.coverScale,
              '--lyrics-cover-x': `${lyricsLayout.coverX}vw`,
              '--lyrics-cover-y': `${lyricsLayout.coverY}vh`,
              '--lyrics-column-width': `${lyricsLayout.lyricsWidth}%`,
              '--lyrics-column-x': `${lyricsLayout.lyricsX}vw`,
              '--lyrics-column-y': `${lyricsLayout.lyricsY}vh`,
              '--lyrics-font-scale': lyricsFontScale
            } as React.CSSProperties}
          >
            <div className={styles.coverSection}>
              <div className={styles.record}>
                <div className={styles.recordIdentity}>
                  <div className={styles.coverFlip} ref={coverFlipRef}>
                    <div className={styles.coverBreath} data-playing={playing}>
                      <StageCoverArt src={sizedImage(trackCover ?? '', LYRICS_COVER_PX)} alt={trackDisplay?.name ?? track?.name ?? ''} fallback={
                        <div className={styles.coverPlaceholder} aria-hidden="true">
                          <svg viewBox="0 0 24 24" width="48" height="48" fill="none" stroke="currentColor" strokeWidth="1.2">
                            <path d="M9 18V5l11-2v13M9 9l11-2" />
                            <ellipse cx="6" cy="18" rx="3" ry="2.5" /><ellipse cx="17" cy="16" rx="3" ry="2.5" />
                          </svg>
                        </div>
                      } />
                    </div>
                  </div>
                  <div className={styles.trackMeta}>
                    <MarqueeTrackName text={trackDisplay?.name ?? track?.name ?? '未在播放'} />
                    <div className={styles.artistRow}>
                      <ArtistLinks
                        className={styles.artistName}
                        artists={trackDisplay ? undefined : track?.artists}
                        fallback={trackDisplay?.artist ?? track?.artist ?? '—'}
                        source={track?.source ?? 'netease'}
                        onBeforeNavigate={onClose}
                      />
                      <SourceFallbackBadge />
                    </div>
                    {trackDisplay?.caption && <p className={styles.trackCaption} title={trackDisplay.caption}>{trackDisplay.caption}</p>}
                  </div>
                </div>
                {playerStyle === 'stage' && (
                  <div className={styles.stageControls} ref={stageControlsRef}>
                    <PlayerBar variant="lyrics" />
                  </div>
                )}
              </div>
            </div>

            {lines.length === 0 ? (
              <LyricsEmptyState onChoose={openSourceDialog} />
            ) : (
              <div
                className={`${styles.lyricsScroll}${browsing ? ` ${styles.browsing}` : ''}`}
                style={{ '--lyric-switch-scale': lyricSwitchScale(lines, currentIndex) } as React.CSSProperties}
                ref={scrollRef}
              >
                <div className={styles.lyricsPad} aria-hidden="true" />
                {lines.map((line, i) => {
                  const isActive = i === currentIndex
                  const wordLine = wordLines[i]
                  const depth = { '--lyric-distance': lyricDistance(i, currentIndex) } as React.CSSProperties

                  // 所有行统一用 KtvLine 渲染：切行时是同一节点上的 CSS 过渡，
                  // 字号一致，激活态只靠 scale/亮度区分
                  if (wordLine?.words.length) {
                    return (
                      <div
                        key={`${line.time}-${i}`}
                        data-line={i}
                        className={styles.ktvLineWrap}
                        style={depth}
                        onClick={() => seekToLine(line.time, i)}
                      >
                        <KtvLine
                          words={wordLine.words}
                          lineStartMs={wordLine.time * 1000}
                          active={isActive && open}
                          dim={!isActive}
                          past={i < currentIndex}
                          translationText={showTranslation ? translation[i]?.text || undefined : undefined}
                          romaText={showRoma ? romaji[i]?.text || undefined : undefined}
                          alignLeft
                          instantFill={lyricLineInstantFill(lyricLineDwellSec(lines, i))}
                        />
                      </div>
                    )
                  }

                  return (
                    <div key={`${line.time}-${i}`} data-line={i} style={depth} onClick={() => seekToLine(line.time, i)}>
                      <LyricLine
                        text={line.text}
                        translation={showTranslation ? translation[i]?.text || undefined : undefined}
                        roma={showRoma ? romaji[i]?.text || undefined : undefined}
                        active={isActive}
                        alignLeft
                      />
                    </div>
                  )
                })}
                <div className={styles.lyricsPad} aria-hidden="true" />
              </div>
            )}
          </div>

          {/* 右缘悬停控制栏:译/罗马音开关按歌显示,字号/快慢收进齿轮浮层;平时隐藏,鼠标移入右缘显现 */}
          <div className={`${styles.sideRail} no-drag${settingsPopOpen ? ` ${styles.sideRailPinned}` : ''}`}>
            <div className={styles.sideRailInner}>
              {translation.length > 0 && (
                <button
                  data-lg="" className={`${styles.railBtn}${showTranslation ? ` ${styles.railBtnActive}` : ''}`}
                  onClick={() => setShowTranslation(!showTranslation)}
                  title="显示/隐藏中文翻译"
                  aria-label="中文翻译"
                  aria-pressed={showTranslation}
                >
                  <TranslateIcon />
                </button>
              )}
              {romaji.length > 0 && (
                <button
                  data-lg="" className={`${styles.railBtn}${showRoma ? ` ${styles.railBtnActive}` : ''}`}
                  onClick={() => setShowRoma(!showRoma)}
                  title="显示/隐藏罗马音"
                  aria-label="罗马音"
                  aria-pressed={showRoma}
                >
                  <RomaIcon />
                </button>
              )}
              <div ref={settingsAnchorRef} className={styles.railPopAnchor}>
                <button
                  ref={settingsGearRef}
                  data-lg="" className={`${styles.railBtn}${settingsPopOpen ? ` ${styles.railBtnActive}` : ''}`}
                  onClick={() => setSettingsPopOpen((v) => !v)}
                  title="歌词设置"
                  aria-label="歌词设置"
                >
                  <GearIcon />
                </button>
                <AnimatePresence>
                {settingsPopOpen && (
                  <motion.div
                    ref={settingsPopRef}
                    data-lg="" className={styles.lyricsSettingsPop}
                    style={{ y: '-50%' }}
                    initial={{ opacity: 0, rotate: gearPopoverTwist.turn, scale: gearPopoverTwist.scale }}
                    animate={{ opacity: 1, rotate: 0, scale: 1, transition: popTwist ? gearPopoverTwist.open : { duration: 0 } }}
                    exit={{ opacity: 0, rotate: gearPopoverTwist.turn, scale: gearPopoverTwist.scale, transition: popTwist ? gearPopoverTwist.close : { duration: 0 } }}
                  >
                    {/* 歌词对不上时最先要改的是来源，放在最上方做成整块入口 */}
                    {track && (
                      <button type="button" className={styles.sourceSetting} onClick={openSourceDialog}>
                        <span className={styles.sourceTitle}>歌词来源</span>
                        <span className={styles.sourceValue} title={lyricSourceLabel}>{lyricSourceLabel}<ChevronRight /></span>
                      </button>
                    )}
                    <section className={styles.popSection}>
                      <span className={styles.popLabel}>排版</span>
                      <div className={styles.layoutPresets}>
                        {LAYOUT_PRESETS.map((preset) => (
                          <button key={preset.label} type="button" aria-pressed={Object.entries(preset.layout).every(([key, value]) => lyricsLayout[key as keyof typeof lyricsLayout] === value)} onClick={() => {
                            setLyricsLayout(preset.layout)
                            setLyricsFontScale(preset.fontScale)
                          }}>
                            <LayoutGlyph {...preset.glyph} />
                            <span>{preset.label}</span>
                          </button>
                        ))}
                      </div>
                      <LayoutSlider label="字号" value={lyricsFontScale} min={0.7} max={1.5} step={0.05} format={(v) => `${v.toFixed(2)}×`} onChange={setLyricsFontScale} />
                    </section>
                    <section className={styles.popSection}>
                      <div className={styles.popRow}>
                        <span className={styles.popLabel}>播放控制</span>
                        <div className={styles.playerStyleSwitch} role="radiogroup" aria-label="播放控制">
                          {PLAYER_STYLES.map(({ id, label }) => (
                            <button
                              key={id}
                              type="button"
                              role="radio"
                              aria-checked={playerStyle === id}
                              onClick={() => setPlayerStyle(id)}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className={styles.popRow}>
                        <span className={styles.popLabel}>歌词同步</span>
                        <div className={styles.syncStepper}>
                        <button type="button" className={styles.syncStep} onClick={() => setOffsetSec(offsetSec - 0.5)} title="歌词延后 0.5 秒" aria-label="歌词延后 0.5 秒">
                          <StepIcon dir={-1} double />
                        </button>
                        <button type="button" className={styles.syncStep} onClick={() => setOffsetSec(offsetSec - 0.1)} title="歌词延后 0.1 秒" aria-label="歌词延后 0.1 秒">
                          <StepIcon dir={-1} />
                        </button>
                          <button
                            type="button"
                            className={styles.syncValue}
                            data-active={offsetSec !== 0 || undefined}
                            disabled={offsetSec === 0}
                            onClick={() => setOffsetSec(0)}
                            title={offsetSec !== 0 ? '点击归零' : '当前未偏移'}
                          >
                            {offsetSec > 0 ? '+' : ''}{offsetSec.toFixed(1)}s
                          </button>
                        <button type="button" className={styles.syncStep} onClick={() => setOffsetSec(offsetSec + 0.1)} title="歌词提前 0.1 秒" aria-label="歌词提前 0.1 秒">
                          <StepIcon dir={1} />
                        </button>
                        <button type="button" className={styles.syncStep} onClick={() => setOffsetSec(offsetSec + 0.5)} title="歌词提前 0.5 秒" aria-label="歌词提前 0.5 秒">
                          <StepIcon dir={1} double />
                        </button>
                        </div>
                      </div>
                    </section>
                  </motion.div>
                )}
                </AnimatePresence>
              </div>
            </div>
          </div>
        </>
      )}

      {/* ===== 3D 粒子模式 ===== */}
      {mode === '3d' && open && (
        <div
          className={`${styles.scene3d} ${styles.scene3dGlow}`}
          style={{ '--scene-base': backgroundColor || '#05060c' } as React.CSSProperties}
        >
          <Suspense fallback={null}>
            <LyricsScene coverUrl={trackCover} lightBackground={lightTheme} />
          </Suspense>

          <div className={styles.sceneTopFade} aria-hidden="true" />
          <div className={styles.sceneVignette} aria-hidden="true" />
          {lines.length === 0 && <LyricsEmptyState stage onChoose={openSourceDialog} />}

          {/* 只在进入 3D 时遮住画布启动；切换效果由 LyricsScene 的柔焦过渡负责 */}
          <motion.div
            className={`${styles.effectFade} ${styles.scene3dGlow}`}
            style={{ '--scene-base': backgroundColor || '#05060c' } as React.CSSProperties}
            initial={{ opacity: 1 }}
            animate={{ opacity: 0 }}
            transition={{ duration: 0.5, ease: 'easeOut' }}
            aria-hidden="true"
          />

        </div>
      )}
    </div>
  )
}
