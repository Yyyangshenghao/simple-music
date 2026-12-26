import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { ScrubSlider } from '../../src/components/ui/ScrubSlider'
import { CoverImage } from '../../src/components/ui/CoverImage'
import { PlayButtonGlass } from '../../src/components/Player/PlayButtonGlass'
import { PauseIcon, PlayIcon, PlayStar, replayPlayStar, replaySkip, SkipIcon } from '../../src/components/Player/TransportIcons'
import { iconSwap, liquidLiftSpring, springSnappy, tapScale } from '../../src/lib/motion-presets'
import { formatDuration } from '../../src/lib/format-duration'
import type { TrayPlaybackState } from '../../src/types/ipc'
import { applyAccentTheme } from '../../src/lib/accent-theme'
import styles from './tray-player.module.css'

type Placement = 'below' | 'above'

const EMPTY: TrayPlaybackState = {
  title: '', artist: '', playing: false, hasTrack: false, canSkip: false, volume: 1, desktopLyrics: false
}

function formatSeconds(seconds: number): string {
  return formatDuration(Math.max(0, seconds) * 1000, '0:00')
}

function Icon({ d, size = 18 }: { d: string; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden="true">
      <path d={d} />
    </svg>
  )
}

const ICONS = {
  open: 'M14 4h5a1 1 0 0 1 1 1v5a1 1 0 1 1-2 0V7.41l-6.3 6.3a1 1 0 0 1-1.4-1.42L16.58 6H14a1 1 0 1 1 0-2zM5 7a2 2 0 0 1 2-2h3a1 1 0 1 1 0 2H7v10h10v-3a1 1 0 1 1 2 0v3a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2z',
  power: 'M11 3.5a1 1 0 0 1 2 0v7.5a1 1 0 1 1-2 0zM6.64 6.2a1 1 0 0 1 .02 1.41 6.5 6.5 0 1 0 10.68 0 1 1 0 1 1 1.43-1.4 8.5 8.5 0 1 1-12.54 0 1 1 0 0 1 1.41-.01z',
  gamepad: 'M7.5 6.5h9a5 5 0 0 1 4.86 3.83l1 4.17a3.1 3.1 0 0 1-5.28 2.85L15.4 15.5H8.6l-1.68 1.85a3.1 3.1 0 0 1-5.28-2.85l1-4.17A5 5 0 0 1 7.5 6.5zM8 9.2a.8.8 0 0 0-.8.8v1H6.2a.8.8 0 0 0 0 1.6h1v1a.8.8 0 0 0 1.6 0v-1h1a.8.8 0 0 0 0-1.6h-1v-1a.8.8 0 0 0-.8-.8zm7.6.6a1 1 0 1 0 0 2 1 1 0 0 0 0-2zm1.8 2.2a1 1 0 1 0 0 2 1 1 0 0 0 0-2z',
  note: 'M17 3.5v10.3A3.2 3.2 0 1 1 15 10.9V7.2l-6 1.5v7.1a3.2 3.2 0 1 1-2-2.9V6.9a1 1 0 0 1 .76-.97l8-2A1 1 0 0 1 17 3.5z',
}

function HeartIcon({ filled }: { filled: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true" fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor" strokeWidth={filled ? 0 : 1.9} strokeLinejoin="round">
      <path d="M12 20.3c-.3 0-.6-.1-.84-.28C7.2 17.1 3.5 13.9 3.5 9.6 3.5 6.9 5.6 4.8 8.2 4.8c1.55 0 2.95.75 3.8 1.95.85-1.2 2.25-1.95 3.8-1.95 2.6 0 4.7 2.1 4.7 4.8 0 4.3-3.7 7.5-7.66 10.42-.24.18-.54.28-.84.28z" />
    </svg>
  )
}

function VolumeIcon({ level }: { level: number }) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 9.5h2.6L11 6v12l-4.4-3.5H4a1 1 0 0 1-1-1v-3a1 1 0 0 1 1-1z" fill="currentColor" stroke="none" />
      {level === 0 && <path d="M15.5 9.5l5 5m0-5l-5 5" />}
      {level > 0 && <path d="M14.8 9.4a3.6 3.6 0 0 1 0 5.2" />}
      {level > 0.5 && <path d="M17.6 6.8a7.4 7.4 0 0 1 0 10.4" />}
    </svg>
  )
}

/** 与播放栏桌面歌词按钮同一图标。 */
function DesktopLyricsIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <path d="M7 9h10M7 13h10M9 17h6" />
    </svg>
  )
}

function MiniPlayerIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <rect x="12" y="12" width="7" height="5" rx="1.2" fill="currentColor" stroke="none" />
    </svg>
  )
}

function NotchIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <path d="M8.5 5v1.2a1.8 1.8 0 0 0 1.8 1.8h3.4a1.8 1.8 0 0 0 1.8-1.8V5" fill="currentColor" />
    </svg>
  )
}

/** 托盘小播放器：模糊封面打底，封面 + 曲目信息 + 进度 + 走带控制 + 音量。 */
export function TrayPlayer() {
  const overlay = window.desktopOverlay
  const [state, setState] = useState<TrayPlaybackState>(EMPTY)
  const [placement, setPlacement] = useState<Placement>('below')
  const [open, setOpen] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible')
  const [coverReady, setCoverReady] = useState<string>('')
  const lastVolume = useRef(1)
  // 只在本次打开期间点亮红心时弹跳，重新打开或切歌不重复播放。
  const [heartPop, setHeartPop] = useState(0)
  const lastLiked = useRef<{ key: string; liked: boolean }>({ key: '', liked: false })

  useEffect(() => {
    const root = document.documentElement
    root.dataset.surfaceStyle = state.surfaceStyle ?? 'frosted'
    root.toggleAttribute('data-slider-motion-off', state.sliderMotion === false)
  }, [state.surfaceStyle, state.sliderMotion])

  // 与主窗口同一套主题色：播放键、按钮与文字随设置里的主题色与「文字染色」变化（托盘播放器固定深色）。
  useEffect(() => {
    applyAccentTheme(document.documentElement, { source: state.inkTint || null, k: state.inkTintK ?? 0, light: false })
  }, [state.inkTint, state.inkTintK])

  useEffect(() => {
    document.documentElement.dataset.theme = 'dark'
    if (!overlay) return
    const offState = overlay.onTrayPlayerState(setState)
    const offShown = overlay.onTrayPlayerShown(({ placement: side, open: next }) => {
      setOpen(next)
      if (!next) return
      setPlacement(side)
      setHeartPop(0)
      setNow(Date.now())
    })
    return () => { offState(); offShown() }
  }, [overlay])

  useEffect(() => {
    const onVisibility = () => setVisible(document.visibilityState === 'visible')
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  // 只在窗口可见且正在播放时走秒，隐藏后不占用定时器。
  useEffect(() => {
    if (!visible || !state.playing) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(timer)
  }, [visible, state.playing])

  useEffect(() => {
    if (state.volume > 0) lastVolume.current = state.volume
  }, [state.volume])

  useEffect(() => {
    const key = `${state.title}\u0000${state.artist}`
    const previous = lastLiked.current
    lastLiked.current = { key, liked: !!state.liked }
    if (state.liked && !previous.liked && previous.key === key) setHeartPop(n => n + 1)
    else if (previous.key !== key) setHeartPop(0)
  }, [state.liked, state.title, state.artist])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        void overlay?.trayPlayerHide()
      } else if (event.key === ' ' && !event.repeat) {
        event.preventDefault()
        void overlay?.trayPlayerControl('play-pause')
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [overlay])

  const control = (action: string, value?: number) => { void overlay?.trayPlayerControl(action, value) }
  const duration = state.duration ?? 0
  const base = state.position ?? 0
  const elapsed = state.playing && state.positionAt ? Math.max(0, (now - state.positionAt) / 1000) * (state.rate ?? 1) : 0
  const position = Math.min(duration > 0 ? duration : Infinity, base + elapsed)
  const cover = state.hasTrack ? state.coverUrl ?? '' : ''
  const title = state.hasTrack ? state.title || '未知歌曲' : '未在播放'
  const artist = state.hasTrack ? state.artist || '未知歌手' : '在主窗口挑一首歌开始'
  // 选了主题色时点缀跟主题色，单色时跟封面主色
  const accent = state.inkTint || state.accent || '#6b6bd6'
  // 播放键流光取封面氛围色，与播放栏一致。
  const style = { '--tp-accent': accent, '--ambient-1': accent } as CSSProperties

  return (
    <div className={styles.frame} data-placement={placement} data-open={open || undefined}>
      <div className={styles.card} style={style} data-playing={state.playing || undefined}>
        <div className={styles.backdrop} aria-hidden="true">
          {cover && <CoverImage key={cover} src={cover} alt="" draggable={false} data-ready={coverReady === cover || undefined} />}
        </div>
        <div className={styles.scrim} aria-hidden="true" />

        <div className={styles.content}>
          <header className={styles.header}>
            <div className={styles.cover} data-empty={!cover || undefined}>
              <CoverImage key={cover} src={cover} draggable={false} onLoad={() => setCoverReady(cover)} data-ready={coverReady === cover || undefined}
                fallback={<Icon d={ICONS.note} size={26} />} />
            </div>
            <div className={styles.meta}>
              <div className={styles.title} title={title}>{title}</div>
              <div className={styles.artist} title={artist}>{artist}</div>
            </div>
            <div className={styles.corner}>
              <button type="button" className={styles.ghost} title="打开主窗口" aria-label="打开主窗口"
                onClick={() => { void overlay?.trayPlayerOpenMain() }}>
                <Icon d={ICONS.open} size={16} />
              </button>
              <button type="button" className={`${styles.ghost} ${styles.quit}`} title="退出 Simple Music" aria-label="退出"
                onClick={() => control('quit')}>
                <Icon d={ICONS.power} size={16} />
              </button>
              {state.likeable && (
                <button type="button" className={styles.heart} data-liked={state.liked || undefined} data-pop={heartPop > 0 || undefined}
                  title={state.liked ? '取消红心' : '红心'} aria-label={state.liked ? '取消红心' : '红心'} aria-pressed={!!state.liked}
                  onClick={() => control('like')}>
                  <HeartIcon key={heartPop} filled={!!state.liked} />
                </button>
              )}
            </div>
          </header>

          <div className={styles.progress}>
            <ScrubSlider
              size="compact"
              mode="commit"
              ariaLabel="播放进度"
              value={duration > 0 ? position : 0}
              min={0}
              max={duration > 0 ? duration : 1}
              disabled={!state.hasTrack || duration <= 0}
              locked={state.seekLocked}
              clip={{ start: state.clipStart ?? 0, end: state.clipEnd ?? 0, full: state.clipFull }}
              format={formatSeconds}
              onChange={(sec) => control('seek', sec)}
            />
            <div className={styles.times}>
              <span>{state.hasTrack ? formatSeconds(position) : '--:--'}</span>
              <span>{state.hasTrack && duration > 0 ? formatSeconds(duration) : '--:--'}</span>
            </div>
          </div>

          <div className={styles.transport}>
            <div className={styles.chipGroup}>
              <button type="button" className={styles.chip} data-active={state.desktopLyrics || undefined}
                title={state.desktopLyrics ? '关闭桌面歌词' : '打开桌面歌词'} aria-label="桌面歌词" aria-pressed={state.desktopLyrics}
                onClick={() => control('desktop-lyrics')}><DesktopLyricsIcon /></button>
              <button type="button" className={styles.chip} data-active={state.miniPlayer || undefined}
                title={state.miniPlayer ? '关闭迷你播放条' : '打开迷你播放条'} aria-label="迷你播放条" aria-pressed={!!state.miniPlayer}
                onClick={() => control('mini-player')}><MiniPlayerIcon /></button>
            </div>
            <div className={styles.transportCenter}>
              <motion.button type="button" className={styles.skip} aria-label="上一首" title="上一首"
                disabled={!state.canSkip} onClick={(e) => { replaySkip(e.currentTarget); control('prev') }}
                whileTap={state.canSkip ? tapScale : undefined} transition={springSnappy}>
                <SkipIcon dir="prev" />
              </motion.button>
              {/* 与播放栏同款：玻璃底随界面风格切换，悬停微浮、按下果冻形变、图标旋入替换、点击流光。 */}
              <motion.button type="button" className={styles.play} aria-label={state.playing ? '暂停' : '播放'}
                disabled={!state.hasTrack}
                onClick={(e) => { replayPlayStar(e.currentTarget, state.playing ? 'down' : 'up'); control('play-pause') }}
                animate={{ scaleX: 1, scaleY: 1 }}
                whileHover={state.hasTrack ? { scaleX: 1.04, scaleY: 1.04 } : undefined}
                whileTap={state.hasTrack ? { scaleX: 1.1, scaleY: 1.06 } : undefined}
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
            <div className={styles.chipGroup}>
            <button type="button" className={styles.chip} data-active={state.notch || undefined}
              title={state.notch ? '关闭灵动岛' : '打开灵动岛'} aria-label="灵动岛" aria-pressed={!!state.notch}
              onClick={() => control('notch')}><NotchIcon /></button>
            <button type="button" className={styles.chip} data-active={state.gameMode || undefined}
              title={state.gameMode ? '退出游戏模式' : '进入游戏模式：收起主窗口与悬浮窗，音乐继续播放'}
              aria-label="游戏模式" aria-pressed={!!state.gameMode}
              onClick={() => control('game-mode')}>
              <Icon d={ICONS.gamepad} size={17} />
            </button>
            </div>
          </div>

          <div className={styles.volume}>
            <button type="button" className={styles.mute} disabled={!state.hasTrack}
              aria-label={state.volume === 0 ? '取消静音' : '静音'} title={state.volume === 0 ? '取消静音' : '静音'}
              onClick={() => control('volume', state.volume === 0 ? lastVolume.current : 0)}>
              <VolumeIcon level={state.volume} />
            </button>
            <ScrubSlider
              size="compact"
              ariaLabel="音量"
              value={state.volume}
              min={0}
              max={1}
              disabled={!state.hasTrack}
              format={(v) => `${Math.round(v * 100)}`}
              onChange={(v) => control('volume', v)}
            />
          </div>
        </div>
      </div>
    </div>
  )
}
