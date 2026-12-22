import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { sliderLensRise, sliderLensStretch } from '../../lib/motion-presets'
import { acquireGlassFilter } from '../../lib/liquid-glass'
import styles from './ScrubSlider.module.css'

/** 拖出两端时轨道最多拉伸的像素，越拉越费劲（sigmoid 衰减）。 */
const MAX_STRETCH = 5
/** commit 模式松手后，外部值迟迟不回传（如迷你条经 IPC seek）时最多保留预览值的时长。 */
const SETTLE_MS = 900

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
 * 流体玻璃风格下按住圆钮时浮起的宽透镜，只在按下到缩回期间挂载，平时不占合成层。
 * 浮起、缩回与拉伸都是 CSS 过渡，由指针移动触发、合成器播放，不逐帧占用主线程。
 */
function KnobLens({ knob, offset, dragging, onGone }: { knob: number; offset: number; dragging: boolean; onGone(): void }) {
  const width = Math.round(knob * 1.6 + 9)
  const height = knob + 6
  const ref = useRef<HTMLDivElement>(null)
  const last = useRef({ x: offset, at: 0 })

  useLayoutEffect(() => {
    if (window.matchMedia('(prefers-reduced-transparency: reduce)').matches) return
    const filter = acquireGlassFilter({ width, height, radius: height / 2, bevel: 7 }, 7)
    if (!filter) return
    ref.current?.style.setProperty('--lg-refract', filter.url)
    return filter.release
  }, [width, height])
  // 拖得越快越扁长，停下后回到原形。
  useEffect(() => {
    const now = performance.now()
    const { x, at } = last.current
    last.current = { x: offset, at: now }
    const lens = ref.current
    if (!lens || !at || x === offset) return
    const speed = Math.abs(offset - x) / Math.max(8, now - at) * 1000
    // 按 0.04 取整，细小的速度起伏不重启过渡。
    const stretch = 1 + Math.round(Math.min(1, speed / sliderLensStretch.speed) * sliderLensStretch.max * 25) / 25
    lens.style.scale = `${stretch} ${1 / stretch}`
    const timer = setTimeout(() => { lens.style.scale = '1' }, 70)
    return () => clearTimeout(timer)
  }, [offset])
  useEffect(() => {
    if (dragging) return
    const timer = setTimeout(onGone, sliderLensRise.duration)
    return () => clearTimeout(timer)
  }, [dragging])

  return <div className={styles.lensAnchor} aria-hidden="true">
    <div ref={ref} className={styles.lens} style={{
      width, height, left: -width / 2, top: -height / 2,
      '--lens-rest': `${knob / width}, ${knob / height}`,
      '--lens-rise': `${sliderLensRise.duration}ms ${sliderLensRise.ease}`,
    } as CSSProperties} />
  </div>
}

/**
 * 统一的进度/音量拖动条：悬停加粗并显示滑块与预览气泡，点按平滑跳转，拖动跟手，
 * 拖出两端轨道橡皮筋拉伸、松手回弹。应用全局屏蔽控件键盘操作，这里不处理按键。
 */
export function ScrubSlider({
  value, min = 0, max, step, mode = 'live', onChange, onPreview, format,
  ariaLabel, ariaValueText, size = 'regular', variant = 'line', disabled, className
}: ScrubSliderProps) {
  const trackRef = useRef<HTMLDivElement>(null)
  const thumbRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{ pointerId: number; value: number; moved: boolean } | null>(null)
  const settleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [dragValue, setDragValue] = useState<number | null>(null)
  const [settleValue, setSettleValue] = useState<number | null>(null)
  const [hoverRatio, setHoverRatio] = useState<number | null>(null)
  const [jumping, setJumping] = useState(false)
  const [stretch, setStretch] = useState(0)
  /** 透镜存在期间为圆钮直径，缩回后置空。 */
  const [lensKnob, setLensKnob] = useState<number | null>(null)
  const range = max - min

  // 外部值一变化（seek 已生效）就放弃保留的预览值。
  useEffect(() => {
    setSettleValue(null)
  }, [value])
  useEffect(() => () => clearTimeout(settleTimer.current), [])

  const shown = dragValue ?? settleValue ?? value
  const ratio = range > 0 ? clamp01((shown - min) / range) : 0
  const dragging = dragValue !== null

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
      setSettleValue(drag.value)
      clearTimeout(settleTimer.current)
      settleTimer.current = setTimeout(() => setSettleValue(null), SETTLE_MS)
    } else if (!commit && mode === 'live') {
      onChange(drag.value)
    }
    setDragValue(null)
    setJumping(false)
    setStretch(0)
    onPreview?.(null)
  }

  function handlePointerDown(event: PointerEvent<HTMLDivElement>): void {
    if (disabled || event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    const hit = read(event.clientX)
    dragRef.current = { pointerId: event.pointerId, value: hit.value, moved: false }
    setJumping(true)
    if (variant !== 'capsule' && lensAllowed()) setLensKnob(thumbRef.current?.offsetWidth || null)
    update(hit.value)
  }

  function handlePointerMove(event: PointerEvent<HTMLDivElement>): void {
    const hit = read(event.clientX)
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) {
      if (event.pointerType === 'mouse' && !disabled) setHoverRatio(hit.ratio)
      return
    }
    if (!drag.moved) {
      drag.moved = true
      setJumping(false)
    }
    setStretch(decay(hit.overflow))
    if (hit.value !== drag.value) update(hit.value)
  }

  const bubbleRatio = dragging ? ratio : hoverRatio
  const style = {
    '--scrub-ratio': ratio,
    '--scrub-hover': hoverRatio ?? 0,
    '--scrub-bubble': bubbleRatio ?? ratio,
    '--scrub-stretch': `${stretch}px`,
  } as CSSProperties

  return (
    <div
      className={`${styles.root} no-drag${className ? ` ${className}` : ''}`}
      style={style}
      data-size={size}
      data-variant={variant}
      data-dragging={dragging || undefined}
      data-jumping={jumping || undefined}
      data-hover={hoverRatio !== null || undefined}
      data-stretch={stretch < 0 ? 'start' : stretch > 0 ? 'end' : undefined}
      data-disabled={disabled || undefined}
      data-lens={lensKnob !== null || undefined}
      role="slider"
      aria-label={ariaLabel}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={Math.round(shown * 1000) / 1000}
      aria-valuetext={ariaValueText?.(shown) ?? format?.(shown)}
      aria-disabled={disabled || undefined}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={() => finish(true)}
      onPointerCancel={() => finish(true)}
      onLostPointerCapture={() => finish(true)}
      onPointerLeave={() => setHoverRatio(null)}
    >
      <div ref={trackRef} className={styles.track}>
        <div className={styles.rail}>
          <div className={styles.ghost} />
          <div className={styles.fill} />
        </div>
        <div ref={thumbRef} className={styles.thumb} />
        {lensKnob !== null && <KnobLens knob={lensKnob} offset={ratio * (trackRef.current?.clientWidth ?? 0)} dragging={dragging} onGone={() => setLensKnob(null)} />}
        {format && range > 0 && (
          <div className={styles.bubble} data-visible={bubbleRatio !== null || undefined} aria-hidden="true">
            {format(dragging ? shown : quantize(min + (bubbleRatio ?? ratio) * range))}
          </div>
        )}
      </div>
    </div>
  )
}
