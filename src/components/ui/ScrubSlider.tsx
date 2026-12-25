import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type RefObject } from 'react'
import { sliderLensFall, sliderLensRise, sliderLensStretch } from '../../lib/motion-presets'
import { acquireGlassFilter } from '../../lib/liquid-glass'
import { glideSettled, retarget, stepGlide, type GlideState } from '../../lib/slider-glide'
import styles from './ScrubSlider.module.css'

/** 拖出两端时轨道最多拉伸的像素，越拉越费劲（sigmoid 衰减）。 */
const MAX_STRETCH = 5
/** commit 模式松手后，外部值迟迟不回传（如迷你条经 IPC seek）时最多保留预览值的时长。 */
const SETTLE_MS = 900

export interface ScrubClip {
  start: number
  end: number
  /** 播完整首：填充从头开始，片段只留淡标记。 */
  full?: boolean
}

interface ScrubSliderProps {
  value: number
  min?: number
  max: number
  step?: number
  /**
   * live：拖动中持续 onChange（音量）；
   * commit：拖动只预览，松手才 onChange（播放进度，避免逐帧 seek 造成卡顿与爆音）。
   */
  mode?: 'live' | 'commit'
  onChange(value: number): void
  /** 拖动中的预览值，结束或取消时回调 null；用于同步时间文字。 */
  onPreview?(value: number | null): void
  /** 提供时显示悬停/拖动气泡。 */
  format?(value: number): string
  ariaLabel: string
  ariaValueText?(value: number): string
  size?: 'regular' | 'compact'
  /** capsule：常态即为有体积的圆角胶囊，不显示滑块与悬停预览段；knob：细轨 + 常显圆形滑块（设置页）。 */
  variant?: 'line' | 'capsule' | 'knob'
  disabled?: boolean
  /** 暂时不接受操作但外观不变（换歌途中），避免进度条忽明忽暗；进行中的拖动随之取消。 */
  locked?: boolean
  /** 标出一段区间（刷歌精彩片段）；end 不大于 start 视为没有。 */
  clip?: ScrubClip
  className?: string
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

function decay(overflow: number): number {
  const sign = Math.sign(overflow)
  return sign * 2 * (1 / (1 + Math.exp(-Math.abs(overflow) / MAX_STRETCH)) - 0.5) * MAX_STRETCH
}

/** 流体玻璃风格且「滑杆手感」开启时才浮起透镜；读根节点属性，悬浮窗不必接入设置 store。 */
function lensAllowed(): boolean {
  const root = document.documentElement
  return root.dataset.surfaceStyle === 'liquid' && !root.hasAttribute('data-slider-motion-off')
}

/**
 * 圆钮、填充与透镜的画面位置：按住期间逐帧直接写样式，连续跟随指针，不受 step 取整和 React 渲染节奏影响；
 * 松手后滑到最终值再交还给 React 写入的 --scrub-ratio。
 */
function useGlide(root: RefObject<HTMLDivElement | null>, lens: RefObject<HTMLDivElement | null>, ratio: number) {
  const latest = useRef(ratio)
  latest.current = ratio
  const run = useRef<{ state: GlideState; shown: number; at: number; width: number; held: boolean; frame: number } | null>(null)
  useEffect(() => () => { if (run.current) cancelAnimationFrame(run.current.frame) }, [])

  function tick(now: number): void {
    const current = run.current
    const element = root.current
    if (!current || !element) return
    const { state } = current
    if (!current.held) retarget(state, latest.current)
    if (document.documentElement.hasAttribute('data-slider-motion-off')) state.gap = 0
    const shown = stepGlide(state, current.shown, (now - current.at) / 1000, current.width, sliderLensStretch)
    current.at = now
    // 按住不动时不重复写样式。
    if (current.held && shown === current.shown && glideSettled(state)) {
      current.frame = requestAnimationFrame(tick)
      return
    }
    current.shown = shown
    // React 若在两帧之间写入取整后的比例，这里会在绘制前覆盖。
    element.style.setProperty('--scrub-ratio', String(shown))
    if (current.held) element.style.setProperty('--scrub-bubble', String(shown))
    if (lens.current) lens.current.style.scale = `${1 + state.stretch} ${1 / (1 + state.stretch)}`
    if (!current.held && glideSettled(state)) {
      delete element.dataset.gliding
      run.current = null
      return
    }
    current.frame = requestAnimationFrame(tick)
  }

  return {
    press(target: number, width: number): void {
      if (run.current) cancelAnimationFrame(run.current.frame)
      const shown = run.current?.shown ?? latest.current
      const state = run.current?.state ?? { target: shown, gap: 0, stretch: 0, stretchSpeed: 0 }
      retarget(state, target)
      run.current = { state, shown, at: performance.now(), width, held: true, frame: requestAnimationFrame(tick) }
      if (root.current) root.current.dataset.gliding = ''
    },
    drag(target: number): void { if (run.current) run.current.state.target = target },
    release(): void { if (run.current) run.current.held = false },
  }
}

/**
 * 流体玻璃风格下按住圆钮时浮起的宽透镜，只在按下到缩回期间挂载，平时不占合成层。
 * 浮起与缩回是 CSS 过渡；位置与拉伸由 useGlide 逐帧写入。
 */
function KnobLens({ ref, knob, dragging, onGone }: { ref: RefObject<HTMLDivElement | null>; knob: number; dragging: boolean; onGone(): void }) {
  const width = Math.round(knob * 1.6 + 9)
  const height = knob + 6

  useLayoutEffect(() => {
    if (window.matchMedia('(prefers-reduced-transparency: reduce)').matches) return
    const filter = acquireGlassFilter({ width, height, radius: height / 2, bevel: 7 }, 7)
    if (!filter) return
    ref.current?.style.setProperty('--lg-refract', filter.url)
    return filter.release
  }, [width, height])
  useEffect(() => {
    if (dragging) return
    const timer = setTimeout(onGone, sliderLensFall.duration)
    return () => clearTimeout(timer)
  }, [dragging])

  return <div className={styles.lensAnchor} aria-hidden="true">
    <div ref={ref} className={styles.lens} style={{
      width, height, left: -width / 2, top: -height / 2,
      '--lens-rest': `${knob / width}, ${knob / height}`,
      '--lens-rise': `${sliderLensRise.duration}ms ${sliderLensRise.ease}`,
      '--lens-fall': `${sliderLensFall.duration}ms ${sliderLensFall.ease}`,
    } as CSSProperties} />
  </div>
}

/**
 * 统一的进度/音量拖动条：悬停加粗并显示滑块与预览气泡，点按平滑跳转，拖动跟手，
 * 拖出两端轨道橡皮筋拉伸、松手回弹。应用全局屏蔽控件键盘操作，这里不处理按键。
 */
export function ScrubSlider({
  value, min = 0, max, step, mode = 'live', onChange, onPreview, format,
  ariaLabel, ariaValueText, size = 'regular', variant = 'line', disabled, locked, clip, className
}: ScrubSliderProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const lensRef = useRef<HTMLDivElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const thumbRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{ pointerId: number; value: number } | null>(null)
  const settleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [dragValue, setDragValue] = useState<number | null>(null)
  /** 松手后保留的目标值；from 是定位前的外部值。 */
  const [settle, setSettle] = useState<{ value: number; from: number } | null>(null)
  const [hoverRatio, setHoverRatio] = useState<number | null>(null)
  const [stretch, setStretch] = useState(0)
  /** 透镜存在期间为圆钮直径，缩回后置空。 */
  const [lensKnob, setLensKnob] = useState<number | null>(null)
  const range = max - min

  // 外部值到了目标附近（seek 已生效）才放弃保留的预览值；悬浮窗自行走秒的旧进度离原位更近，不算。
  useEffect(() => {
    setSettle(current => current && Math.abs(value - current.value) <= Math.abs(value - current.from) ? null : current)
  }, [value])
  useEffect(() => { setSettle(null) }, [max])
  const blocked = disabled || locked
  useEffect(() => { if (blocked) finish(false) }, [blocked])
  useEffect(() => () => clearTimeout(settleTimer.current), [])

  const shown = dragValue ?? settle?.value ?? value
  const ratio = range > 0 ? clamp01((shown - min) / range) : 0
  const dragging = dragValue !== null
  const glide = useGlide(rootRef, lensRef, ratio)

  function quantize(next: number): number {
    const stepped = step ? min + Math.round((next - min) / step) * step : next
    return Math.min(max, Math.max(min, stepped))
  }

  function read(clientX: number): { value: number; overflow: number; ratio: number } {
    const rect = trackRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0 || range <= 0) return { value: shown, overflow: 0, ratio }
    const overflow = clientX < rect.left ? clientX - rect.left : clientX > rect.right ? clientX - rect.right : 0
    const r = clamp01((clientX - rect.left) / rect.width)
    return { value: quantize(min + r * range), overflow, ratio: r }
  }

  function update(next: number): void {
    if (dragRef.current) dragRef.current.value = next
    setDragValue(next)
    onPreview?.(next)
    if (mode === 'live') onChange(next)
  }

  function finish(commit: boolean): void {
    const drag = dragRef.current
    if (!drag) return
    dragRef.current = null
    if (commit && mode === 'commit') {
      onChange(drag.value)
      setSettle({ value: drag.value, from: value })
      clearTimeout(settleTimer.current)
      settleTimer.current = setTimeout(() => setSettle(null), SETTLE_MS)
    } else if (!commit && mode === 'live') {
      onChange(drag.value)
    }
    setDragValue(null)
    setStretch(0)
    glide.release()
    onPreview?.(null)
  }

  function handlePointerDown(event: PointerEvent<HTMLDivElement>): void {
    if (blocked || event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    const hit = read(event.clientX)
    dragRef.current = { pointerId: event.pointerId, value: hit.value }
    glide.press(hit.ratio, trackRef.current?.clientWidth ?? 0)
    if (variant !== 'capsule' && lensAllowed()) setLensKnob(thumbRef.current?.offsetWidth || null)
    update(hit.value)
  }

  function handlePointerMove(event: PointerEvent<HTMLDivElement>): void {
    const hit = read(event.clientX)
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) {
      if (event.pointerType === 'mouse' && !blocked) setHoverRatio(hit.ratio)
      return
    }
    glide.drag(hit.ratio)
    setStretch(decay(hit.overflow))
    if (hit.value !== drag.value) update(hit.value)
  }

  const bubbleRatio = dragging ? ratio : hoverRatio
  const clipFrom = clip && range > 0 ? clamp01((clip.start - min) / range) : 0
  const clipSpan = clip && range > 0 ? clamp01((clip.end - min) / range) - clipFrom : 0
  const hasClip = clipSpan > 0
  const style = {
    '--scrub-ratio': ratio,
    '--scrub-hover': hoverRatio ?? 0,
    '--scrub-bubble': bubbleRatio ?? ratio,
    '--scrub-stretch': `${stretch}px`,
    ...(hasClip && { '--scrub-clip-from': clipFrom, '--scrub-clip-span': clipSpan }),
  } as CSSProperties

  return (
    <div
      ref={rootRef}
      className={`${styles.root} no-drag${className ? ` ${className}` : ''}`}
      style={style}
      data-size={size}
      data-variant={variant}
      data-dragging={dragging || undefined}
      data-hover={hoverRatio !== null || undefined}
      data-stretch={stretch < 0 ? 'start' : stretch > 0 ? 'end' : undefined}
      data-disabled={disabled || undefined}
      data-clip={hasClip ? clip?.full ? 'full' : 'only' : undefined}
      data-lens={lensKnob !== null || undefined}
      role="slider"
      aria-label={ariaLabel}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={Math.round(shown * 1000) / 1000}
      aria-valuetext={ariaValueText?.(shown) ?? format?.(shown)}
      aria-disabled={blocked || undefined}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={() => finish(true)}
      onPointerCancel={() => finish(true)}
      onLostPointerCapture={() => finish(true)}
      onPointerLeave={() => setHoverRatio(null)}
    >
      <div ref={trackRef} className={styles.track}>
        <div className={styles.rail}>
          {hasClip && <div className={styles.clip} />}
          <div className={styles.ghost} />
          <div className={styles.fill} />
        </div>
        <div ref={thumbRef} className={styles.thumb} />
        {lensKnob !== null && <KnobLens ref={lensRef} knob={lensKnob} dragging={dragging} onGone={() => setLensKnob(null)} />}
        {format && range > 0 && (
          <div className={styles.bubble} data-visible={bubbleRatio !== null || undefined} aria-hidden="true">
            {format(dragging ? shown : quantize(min + (bubbleRatio ?? ratio) * range))}
          </div>
        )}
      </div>
    </div>
  )
}
