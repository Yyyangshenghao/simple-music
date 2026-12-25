import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { cancelFrame, frame, motion, type MotionStyle, useMotionValue, useSpring, useTransform } from 'motion/react'
import { liquidLensGrip, liquidLiftSpring, liquidPillSpring } from '../lib/motion-presets'
import { useMotion } from '../hooks/useMotion'
import { useMotionVelocity } from '../hooks/useMotionVelocity'
import { useSettingsStore } from '../stores/settings'
import { LiquidLensRenderer, lensOutline, lensRect, rasterizeTabStrip } from '../lib/liquid-lens'
import styles from './LibraryPage.module.css'

interface TabItem<T extends string> { value: T; label: string; icon?: ReactNode }

/** 点击切换时指示器保持透镜态的时长，覆盖弹簧横移与落位回弹。 */
const TRANSIT_LIFT_MS = 260
/** 按住不动多久后浮起成透镜。 */
const HOLD_LIFT_MS = 140
/** 透镜放大倍数。 */
const LENS_MAGNIFY = 1.08
/** 新画布延后创建 WebGL 上下文的时长：页面或面板刚出现时 GPU 正忙，实测此时创建要 30–50ms，500ms 后约 2ms。 */
const LENS_INIT_DELAY_MS = 500
/** 静置与浮起时的斜面宽度、折射深度（占透镜高度）：静置斜面窄，只弯折边缘不碰文字；浮起后更厚。 */
const REST_LENS = { bezel: 0.1, depth: 0.04 }
const LIFT_LENS = { bezel: 0.22, depth: 0.09 }

/**
 * 流体玻璃分段控件（参照 Apple Music）：指示器按速度横向拉伸、落位过冲回弹；
 * 选中项静置时也是一片薄玻璃：原标签挖空，由 WebGL 按玻璃折射重绘，边缘斜面弯折并带彩边；
 * 按住或拖动时浮起成更厚的凸透镜并放大；WebGL 就绪前或拿不到时用清晰的 DOM 副本顶上。
 */
export function LibraryTabs<T extends string>({ items, value, onChange, ariaLabel = '我的库分类', className, tabClassName }: {
  items: TabItem<T>[]
  value: T
  onChange(value: T): void
  ariaLabel?: string
  /** 复用到其他页面时的外观覆盖：className 加在轨道上，tabClassName 加在每个标签（含透镜副本）上。 */
  className?: string
  tabClassName?: string
}) {
  const rootRef = useRef<HTMLDivElement>(null)
  const gesture = useRef<{ pointer: number; start: number; startY: number; index: number; moved: boolean } | null>(null)
  const suppressClick = useRef(false)
  const holdTimer = useRef<number | undefined>(undefined)
  const transitTimer = useRef<number | undefined>(undefined)
  const measured = useRef(false)
  const rootHeight = useRef(0)
  // 各标签相对轨道的偏移，挖空路径按它平移到标签自身坐标系。
  const tabOffsets = useRef<{ left: number; top: number }[]>([])
  const rimId = useId()
  const syncHole = useRef<(() => void) | undefined>(undefined)
  const lastValue = useRef(value)
  const [ready, setReady] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [holding, setHolding] = useState(false)
  const [overflowing, setOverflowing] = useState(false)
  const [glFailed, setGlFailed] = useState(false)
  // 标签贴图已画进画布；在此之前透镜里显示 DOM 副本，进页面时直接就是玻璃，不先露出磨砂底板。
  const [glReady, setGlReady] = useState(false)
  const lensRef = useRef<HTMLSpanElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  // 渲染器跟随 canvas 复用：同一 canvas 上的 WebGL 上下文一旦释放就拿不回来，效果重跑时不能重建。
  const rendererRef = useRef<{ canvas: HTMLCanvasElement; renderer: LiquidLensRenderer } | null>(null)
  // 父组件每次渲染都会新建 items，按内容签名触发标签贴图重画。
  const itemsKey = items.map(item => `${item.value}:${item.label}`).join('|')
  const reducedMotion = !useMotion('indicatorMotion')
  // 玻璃透镜只属于「流体玻璃」风格；简单与毛玻璃下选中项是随风格（--ctl-*）的普通胶囊。
  const surfaceStyle = useSettingsStore(s => s.surfaceStyle)
  const lensOn = !reducedMotion && surfaceStyle === 'liquid'

  const targetX = useMotionValue(0)
  const targetWidth = useMotionValue(0)
  const liftTarget = useMotionValue(0)
  // 静置玻璃：流体玻璃风格下始终为 1，选中项从首帧起就由透镜表示。
  const rest = useMotionValue(lensOn ? 1 : 0)
  const flowXTarget = useMotionValue(0)
  const flowYTarget = useMotionValue(0)
  const x = useSpring(targetX, liquidPillSpring)
  const width = useSpring(targetWidth, liquidPillSpring)
  const lift = useSpring(liftTarget, liquidLiftSpring)
  const flowX = useSpring(flowXTarget, liquidLiftSpring)
  const flowY = useSpring(flowYTarget, liquidLiftSpring)
  const velocity = useMotionVelocity(x)
  // 横移越快越拉长变扁，减速撞停时速度反向，形成液滴碰撞回弹。
  const stretch = useTransform(velocity, v => reducedMotion ? 0 : Math.min(Math.abs(v) / 2600, 0.3))
  const scaleX = useTransform(() => 1 + stretch.get() + lift.get() * 0.3)
  const scaleY = useTransform(() => 1 - stretch.get() * 0.4 + lift.get() * 0.42)
  const outline = useTransform(() => lensOutline(
    { left: 0, top: 0, width: width.get() * scaleX.get(), height: (rootHeight.current - 6) * scaleY.get() },
    flowX.get(), flowY.get(), scaleX.get(), scaleY.get(),
  ))
  const lensClip = useTransform(outline, path => `path('${path}')`)
  const glass = useTransform(() => Math.max(lift.get(), rest.get()))
  // 玻璃接管后磨砂指示器退场，静置也是透明玻璃；玻璃不可用（减弱动效）时仍由指示器表示选中。
  const pillOpacity = useTransform(glass, g => 1 - g)
  const lensCopyX = useTransform(x, v => -v)
  // 透镜外形会被拉伸，副本反向缩放抵消，保证透镜内文字始终等比放大。
  const magnify = useTransform(lift, l => 1 + l * (LENS_MAGNIFY - 1))
  const lensCopyScaleX = useTransform(() => magnify.get() / scaleX.get())
  const lensCopyScaleY = useTransform(() => magnify.get() / scaleY.get())
  const lensCopyOrigin = useTransform(() => `${x.get() + width.get() / 2}px 50%`)

  function buttons() { return Array.from(rootRef.current?.querySelectorAll<HTMLButtonElement>(':scope > button') ?? []) }
  function place(left: number, w: number, immediate = false) {
    targetX.set(left)
    targetWidth.set(w)
    if (immediate || reducedMotion) { x.jump(left); width.jump(w) }
  }
  function measure(index: number) {
    const button = buttons()[index]
    if (!button) return
    place(button.offsetLeft, button.offsetWidth, !measured.current)
    if (!measured.current) { measured.current = true; setReady(true) }
  }
  function setLifted(on: boolean, byPress = false) {
    setHolding(on && byPress)
    flowXTarget.set(on && byPress && lensOn ? liquidLensGrip.x : 0)
    flowYTarget.set(on && byPress && lensOn ? liquidLensGrip.y : 0)
    liftTarget.set(on && lensOn ? 1 : 0)
    if (!lensOn) lift.jump(0)
  }
  function nearest(clientX: number) {
    let index = 0
    let distance = Infinity
    buttons().forEach((button, i) => {
      const rect = button.getBoundingClientRect()
      const next = Math.abs(clientX - rect.left - rect.width / 2)
      if (next < distance) { distance = next; index = i }
    })
    return index
  }
  /** 拖动时指示器中心跟随指针，宽度在相邻两项之间插值，悬停在两项中间时横跨二者。 */
  function follow(clientX: number) {
    const root = rootRef.current
    const list = buttons()
    if (!root || !list.length) return 0
    const centers = list.map(button => button.offsetLeft + button.offsetWidth / 2)
    const pointer = Math.max(centers[0], Math.min(centers[centers.length - 1], clientX - root.getBoundingClientRect().left + root.scrollLeft))
    let i = 0
    while (i < centers.length - 2 && pointer > centers[i + 1]) i++
    const span = (centers[i + 1] ?? centers[i]) - centers[i]
    const t = span > 0 ? (pointer - centers[i]) / span : 0
    const w = list[i].offsetWidth + ((list[i + 1]?.offsetWidth ?? list[i].offsetWidth) - list[i].offsetWidth) * t
    place(pointer - w / 2, w)
    return t < 0.5 ? i : Math.min(i + 1, list.length - 1)
  }
  function endGesture() {
    window.clearTimeout(holdTimer.current)
    gesture.current = null
    setDragging(false)
    setLifted(false)
  }
  function resetGesture() {
    endGesture()
    measure(items.findIndex(item => item.value === value))
  }

  // 首次定位赶在绘制前完成，否则进页面的头一两帧会露出选中标签自带的灰底。
  useLayoutEffect(() => {
    rootHeight.current = rootRef.current?.clientHeight ?? 0
    measure(items.findIndex(item => item.value === value))
  }, [])

  useEffect(() => {
    const update = () => {
      measure(items.findIndex(item => item.value === value))
      tabOffsets.current = buttons().map(button => ({ left: button.offsetLeft, top: button.offsetTop }))
      const root = rootRef.current
      if (root) { rootHeight.current = root.clientHeight; setOverflowing(root.scrollWidth > root.clientWidth + 1) }
      // 静置玻璃常驻挖空，标签位置变了要按新偏移重算挖空路径。
      if (syncHole.current) frame.render(syncHole.current)
    }
    update()
    const observer = new ResizeObserver(update)
    if (rootRef.current) observer.observe(rootRef.current)
    for (const button of buttons()) observer.observe(button)
    return () => observer.disconnect()
  }, [items, value, reducedMotion])

  useEffect(() => {
    rest.set(lensOn ? 1 : 0)
    if (lensOn) return
    window.clearTimeout(holdTimer.current)
    window.clearTimeout(transitTimer.current)
    liftTarget.set(0)
    lift.jump(0)
    flowXTarget.set(0)
    flowYTarget.set(0)
    flowX.jump(0)
    flowY.jump(0)
  }, [lensOn])

  // 点击/键盘切换：横移途中短暂浮起成透镜，落位后再沉回。
  useEffect(() => {
    if (lastValue.current === value) return
    lastValue.current = value
    if (gesture.current || !lensOn) return
    setLifted(true)
    window.clearTimeout(transitTimer.current)
    transitTimer.current = window.setTimeout(() => { if (!gesture.current) setLifted(false) }, TRANSIT_LIFT_MS)
  }, [value])

  // 选中项的文字变了（如歌词页「动态」换成所选样式名）：同样浮起一下，透镜随宽度变化流过去再沉回。
  const activeLabel = items.find(item => item.value === value)?.label
  const lastLabel = useRef(activeLabel)
  useEffect(() => {
    if (lastLabel.current === activeLabel) return
    lastLabel.current = activeLabel
    if (gesture.current || !lensOn) return
    setLifted(true)
    window.clearTimeout(transitTimer.current)
    transitTimer.current = window.setTimeout(() => { if (!gesture.current) setLifted(false) }, TRANSIT_LIFT_MS)
  }, [activeLabel])

  useEffect(() => () => { window.clearTimeout(holdTimer.current); window.clearTimeout(transitTimer.current) }, [])

  // 按透镜位置给真实标签挖空；静置玻璃也挖空，透镜消失时洞随之收拢。
  // 多个弹簧值同帧变化只合并写一次；尺寸取缓存值，避免写样式后读布局逼出整页同步重排。
  // 用 clip-path 的 evenodd 路径而不是 SVG data URI 遮罩：后者每帧都是新图片，Blink 逐张解码缓存，来回切换会持续涨内存。
  useEffect(() => {
    // 透镜尚未挂出时不挖空，避免选中文字消失一帧。
    if (!ready) return
    let holeOpen = true
    const sync = () => {
      const root = rootRef.current
      if (!root) return
      const hole = glass.get() > 0.01 ? glass.get() : 0
      // 洞已收拢且仍收拢时不再改样式，普通横移不触发标签重绘。
      if (!hole && !holeOpen) return
      holeOpen = hole > 0
      const list = buttons()
      if (!hole) { for (const button of list) button.style.clipPath = ''; return }
      const rect = lensRect(x.get(), width.get(), 3, rootHeight.current - 6, scaleX.get() * hole, scaleY.get() * hole)
      list.forEach((button, i) => {
        const offset = tabOffsets.current[i] ?? { left: button.offsetLeft, top: button.offsetTop }
        const path = lensOutline({ ...rect, left: rect.left - offset.left, top: rect.top - offset.top }, flowX.get(), flowY.get())
        button.style.clipPath = `path(evenodd, 'M-9999,-9999H9999V9999H-9999Z${path}')`
      })
    }
    syncHole.current = sync
    const schedule = () => frame.render(sync)
    const stops = [x, width, scaleX, scaleY, glass, flowX, flowY].map(value => value.on('change', schedule))
    sync()
    return () => { stops.forEach(stop => stop()); cancelFrame(sync) }
  }, [ready])

  // WebGL 透镜：标签条预先画成贴图，布局、主题或字体变化时重画；弹簧值变化时同帧合并重绘一次，透镜消失时不画。
  useEffect(() => {
    const root = rootRef.current
    const canvas = canvasRef.current
    if (!ready || !lensOn || glFailed || !root || !canvas) return
    const setup = (): (() => void) | undefined => {
      if (rendererRef.current?.canvas !== canvas) {
        const created = LiquidLensRenderer.create(canvas)
        rendererRef.current = created ? { canvas, renderer: created } : null
      }
      const renderer = rendererRef.current?.renderer
      if (!renderer) { setGlFailed(true); return }
      let version = 0
      let disposed = false
      let lastPalette = ''
      const paletteKey = () => {
        const style = getComputedStyle(root)
        return `${lensRef.current ? getComputedStyle(lensRef.current).color : '#fff'}|${style.getPropertyValue('--sm-bg-base')}|${style.backgroundColor}`
      }
      const draw = () => {
        if (disposed || glass.get() < 0.01) return
        const rect = lensRect(x.get(), width.get(), 3, rootHeight.current - 6, scaleX.get(), scaleY.get())
        const l = lift.get()
        renderer.render({
          ...rect, magnify: magnify.get(),
          bezel: rect.height * (REST_LENS.bezel + (LIFT_LENS.bezel - REST_LENS.bezel) * l),
          depth: rect.height * (REST_LENS.depth + (LIFT_LENS.depth - REST_LENS.depth) * l),
          flowX: flowX.get(), flowY: flowY.get(),
        }, window.devicePixelRatio || 1)
      }
      const rebuild = async () => {
        if (disposed) return
        const current = ++version
        const color = lensRef.current ? getComputedStyle(lensRef.current).color : '#fff'
        lastPalette = paletteKey()
        const strip = await rasterizeTabStrip(root, buttons(), color, (window.devicePixelRatio || 1) * LENS_MAGNIFY)
        if (!strip) return
        if (!disposed && current === version) renderer.setStrip(strip.canvas, strip.width, strip.height, strip.backdrop)
        // 贴图已上传到 GPU（或已过期），立即释放离屏画布的位图。
        strip.canvas.width = 0
        strip.canvas.height = 0
        if (disposed || current !== version) return
        draw()
        setGlReady(true)
      }
      const schedule = () => frame.render(draw)
      const stops = [x, width, scaleX, scaleY, glass, flowX, flowY].map(value => value.on('change', schedule))
      // 尺寸连续变化（如标签展开）时等它停下再重画贴图，不逐帧栅格化
      let resizeTimer: number | undefined
      const resize = new ResizeObserver(() => {
        window.clearTimeout(resizeTimer)
        resizeTimer = window.setTimeout(() => void rebuild(), 90)
      })
      resize.observe(root)
      // 文字色和底色共同决定色散合成；主题变化时同步更新，避免浅底黑字留下暗边。
      // 根节点 style 在切歌时会被氛围色补间连续改写，取色要强制整页样式重算，等变动停下再比对一次。
      let themeTimer: number | undefined
      const theme = new MutationObserver(() => {
        window.clearTimeout(themeTimer)
        themeTimer = window.setTimeout(() => { if (!disposed && paletteKey() !== lastPalette) void rebuild() }, 120)
      })
      theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-accent', 'style'] })
      const onLost = (event: Event) => { event.preventDefault(); setGlFailed(true) }
      canvas.addEventListener('webglcontextlost', onLost)
      void rebuild()
      void document.fonts?.ready.then(() => void rebuild())
      return () => {
        disposed = true
        setGlReady(false)
        stops.forEach(stop => stop())
        cancelFrame(draw)
        window.clearTimeout(resizeTimer)
        window.clearTimeout(themeTimer)
        resize.disconnect()
        theme.disconnect()
        canvas.removeEventListener('webglcontextlost', onLost)
        // effect 重跑仍复用原画布；只有画布真正卸载才释放其 WebGL 上下文。
        queueMicrotask(() => {
          if (canvasRef.current === canvas) return
          if (rendererRef.current?.canvas === canvas) rendererRef.current = null
          renderer.dispose()
        })
      }
    }
    // 已有上下文的画布直接复用；新画布等出现动画过去再建 WebGL 上下文，避免在 GPU 最忙时同步等待。
    // 画布就绪前由透镜内的 DOM 副本顶上。
    if (rendererRef.current?.canvas === canvas) return setup()
    let cleanup: (() => void) | undefined
    const timer = window.setTimeout(() => { cleanup = setup() }, LENS_INIT_DELAY_MS)
    return () => { window.clearTimeout(timer); cleanup?.() }
  }, [ready, lensOn, glFailed, itemsKey])

  const activeIndex = items.findIndex(item => item.value === value)
  const content = (item: TabItem<T>) => <>
    {item.icon && <span className={styles.subTabIcon}>{item.icon}</span>}
    <span>{item.label}</span>
  </>

  return <div
    ref={rootRef}
    data-lg=""
    className={`${styles.subTabs} no-drag${className ? ` ${className}` : ''}`}
    role="group"
    aria-label={ariaLabel}
    data-arrow-navigation
    data-ready={ready}
    data-dragging={dragging}
    data-holding={holding}
    data-overflowing={overflowing}
    onPointerDown={event => {
      if (event.button !== 0) return
      suppressClick.current = false
      const index = nearest(event.clientX)
      gesture.current = { pointer: event.pointerId, start: event.clientX, startY: event.clientY, index, moved: false }
      event.currentTarget.setPointerCapture(event.pointerId)
      window.clearTimeout(transitTimer.current)
      // 按在当前项上立即浮起，按在其他项上稍等片刻，避免普通点击闪一下透镜。
      if (index === activeIndex) setLifted(true, true)
      else holdTimer.current = window.setTimeout(() => { if (gesture.current) setLifted(true, true) }, HOLD_LIFT_MS)
    }}
    onPointerMove={event => {
      const current = gesture.current
      if (!current || current.pointer !== event.pointerId) return
      if (!current.moved && Math.abs(event.clientX - current.start) >= 6) {
        window.clearTimeout(holdTimer.current)
        current.moved = true; setDragging(true); setLifted(true, true)
      }
      if (lensOn && liftTarget.get() > 0) {
        const root = event.currentTarget
        const lag = event.clientX - root.getBoundingClientRect().left + root.scrollLeft - x.get() - width.get() / 2
        flowXTarget.set(Math.max(-1, Math.min(1, liquidLensGrip.x + lag / liquidLensGrip.travel)))
        flowYTarget.set(Math.max(-1, Math.min(1, liquidLensGrip.y + (event.clientY - current.startY) / liquidLensGrip.travel)))
      }
      if (!current.moved) return
      current.index = follow(event.clientX)
      if (overflowing) buttons()[current.index]?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
    }}
    onPointerUp={event => {
      const current = gesture.current
      if (!current || current.pointer !== event.pointerId) return
      // 指针已在这里提交选择，随后的 click 不再重复触发 onChange（键盘激活只有 click，不受影响）
      suppressClick.current = true
      const index = current.moved ? current.index : nearest(event.clientX)
      endGesture()
      if (items[index]) { measure(index); onChange(items[index].value); buttons()[index]?.focus({ preventScroll: true }) }
    }}
    onPointerCancel={resetGesture}
    onLostPointerCapture={() => { if (gesture.current) resetGesture() }}
    onClickCapture={event => {
      if (suppressClick.current) { event.preventDefault(); event.stopPropagation(); suppressClick.current = false }
    }}
  >
    {ready && <motion.span
      className={styles.tabPill}
      aria-hidden="true"
      style={{ x, width, scaleX, scaleY, opacity: pillOpacity }}
    />}
    {items.map((item, index) => <button
      key={item.value}
      type="button"
      className={`${styles.subTab} ${value === item.value ? styles.subTabActive : ''}${tabClassName ? ` ${tabClassName}` : ''}`}
      aria-pressed={value === item.value}
      onClick={() => onChange(item.value)}
      onKeyDown={event => {
        if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
        const next = event.key === 'ArrowRight' ? (index + 1) % items.length
          : event.key === 'ArrowLeft' ? (index - 1 + items.length) % items.length
            : event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : -1
        if (next < 0) return
        event.preventDefault()
        onChange(items[next].value)
        buttons()[next]?.focus()
      }}
    >{content(item)}</button>)}
    {/* 无透镜时胶囊内叠一层选中色的标签副本：拖动经过的标签在实色/玻璃胶囊上也看得清。 */}
    {ready && !lensOn && <motion.span className={styles.tabPillInk} aria-hidden="true" style={{ x, width, scaleX, scaleY }}>
      <motion.span className={styles.tabLensCopy} style={{ x: lensCopyX, scaleX: lensCopyScaleX, scaleY: lensCopyScaleY, transformOrigin: lensCopyOrigin }}>
        {items.map(item => <span key={item.value} data-active={item.value === value || undefined} className={`${styles.subTab}${tabClassName ? ` ${tabClassName}` : ''}`}>{content(item)}</span>)}
      </motion.span>
    </motion.span>}
    {ready && lensOn && <motion.span
      ref={lensRef}
      className={styles.tabLens}
      aria-hidden="true"
      style={{ x, width, scaleX, scaleY, opacity: glass, '--lift': lift } as MotionStyle}
    >
      <motion.span className={styles.tabLensClip} style={{ clipPath: lensClip }}>
        {!glFailed && <canvas ref={canvasRef} className={styles.tabLensCanvas} style={{ opacity: glReady ? 1 : 0 }} />}
        {(glFailed || !glReady) && <motion.span className={styles.tabLensCopy} style={{ x: lensCopyX, scaleX: lensCopyScaleX, scaleY: lensCopyScaleY, transformOrigin: lensCopyOrigin }}>
          {items.map(item => <span key={item.value} data-active={item.value === value || undefined} className={`${styles.subTab}${tabClassName ? ` ${tabClassName}` : ''}`}>{content(item)}</span>)}
        </motion.span>}
      </motion.span>
      <svg className={styles.tabLensRim} width="100%" height="100%">
        <defs><linearGradient id={rimId} x1="0.3" y1="0" x2="0.7" y2="1" gradientUnits="objectBoundingBox">
          <stop offset="0" stopColor="white" stopOpacity="0.5" />
          <stop offset="0.45" stopColor="white" stopOpacity="0.06" />
          <stop offset="1" stopColor="white" stopOpacity="0.2" />
        </linearGradient>
        {/* 墨色细边：上弱下强，与 --ctl-active-ring 的下沿墨线同语言；深色主题 --sm-lens-ink-edge 为 0 不显示。 */}
        <linearGradient id={`${rimId}-ink`} x1="0.3" y1="0" x2="0.7" y2="1" gradientUnits="objectBoundingBox">
          <stop offset="0" style={{ stopColor: 'var(--sm-text-primary)' }} stopOpacity="0.07" />
          <stop offset="0.45" style={{ stopColor: 'var(--sm-text-primary)' }} stopOpacity="0.05" />
          <stop offset="1" style={{ stopColor: 'var(--sm-text-primary)' }} stopOpacity="0.14" />
        </linearGradient></defs>
        <motion.path d={outline} fill="none" stroke={`url(#${rimId}-ink)`} strokeWidth="1" vectorEffect="non-scaling-stroke" style={{ opacity: 'var(--sm-lens-ink-edge, 0)' }} />
        <motion.path d={outline} fill="none" stroke={`url(#${rimId})`} strokeWidth="1" vectorEffect="non-scaling-stroke" />
      </svg>
    </motion.span>}
  </div>
}
