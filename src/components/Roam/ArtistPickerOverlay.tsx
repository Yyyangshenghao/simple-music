import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion, useIsPresent } from 'motion/react'
import { useFeedback, useMotion, usePageTransition } from '../../hooks/useMotion'
import { pickerFlight, springGentle, springSnappy, tapScale } from '../../lib/motion-presets'
import type { PickerNode } from '../../lib/artist-picker-graph'
import type { ProviderId } from '../../providers/types'
import { useBackdropStore } from '../../stores/backdrop'
import { MAX_ARTISTS, useRoamStore } from '../../stores/roam'
import type { ArtistInfo } from '../../types/domain'
import { CloseIcon } from '../ui/CloseIcon'
import { ArtistField } from './artist-field'
import { ArtistNode } from './ArtistNode'
import { PickerBackdrop } from './PickerBackdrop'
import { PickerDock } from './PickerDock'
import { PickerSearch } from './PickerSearch'
import { usePickerGraph } from './usePickerGraph'
import styles from './ArtistPickerOverlay.module.css'

interface ArtistPickerOverlayProps {
  /** 重开编辑时预置已选歌手，曲库由 store 在确认时决定是否复用。 */
  initialSelected: ArtistInfo[]
  sources: ProviderId[]
  confirmLabel: string
  onConfirm(artists: ArtistInfo[]): void
  onClose(): void
}

/** 按住移动超过这个距离才算拖动画布，否则是点选。 */
const DRAG_THRESHOLD = 5

/**
 * 全屏选歌手画布。点选一位，相近的歌手从头像里长出来；选中的头像飞入底部已选栏。
 * 结构与推荐在 usePickerGraph，逐帧运动在 ArtistField，这里负责组装与手势。
 */
export function ArtistPickerOverlay({ initialSelected, sources, confirmLabel, onConfirm, onClose }: ArtistPickerOverlayProps) {
  const pageTransition = usePageTransition()
  const tap = useFeedback('tapFeedbackMotion')
  const animated = useMotion('pageTransitionMotion')
  const inertia = useMotion('dragMotion')
  const present = useIsPresent()
  const rootRef = useRef<HTMLDivElement>(null)
  const viewportRef = useRef<HTMLDivElement>(null)
  const worldRef = useRef<HTMLDivElement>(null)
  const flightsRef = useRef<HTMLDivElement>(null)
  const field = useRef<ArtistField | null>(null)
  const camera = useRef({ x: 0, y: 0 })
  const { graph, latest, ready, expanding, toggle, place } = usePickerGraph(initialSelected, field)
  const [landing, setLanding] = useState<ReadonlySet<string>>(new Set())
  const departures = useRef<{ id: string; from: DOMRect; image: string }[]>([])
  const signature = sources.join(',')

  // 布局阶段创建，早于 usePickerGraph 铺开场歌手的副作用。
  useLayoutEffect(() => {
    const instance = new ArtistField(viewportRef.current!, worldRef.current!)
    instance.onCamera = (x, y) => { camera.current.x = x; camera.current.y = y }
    field.current = instance
    return () => { instance.dispose(); field.current = null }
  }, [])
  useLayoutEffect(() => { if (field.current) field.current.animated = animated }, [animated])

  useEffect(() => {
    void useRoamStore.getState().loadSuggestions(sources)
    // sources 由父级按固定平台顺序生成，用 signature 代表。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature])

  // 淡入完成后全局背景停帧，开始退场就恢复。
  useEffect(() => {
    if (!present) return
    const timer = setTimeout(() => useBackdropStore.getState().setObscured(true), 500)
    return () => {
      clearTimeout(timer)
      useBackdropStore.getState().setObscured(false)
    }
  }, [present])

  const faceOf = useCallback((id: string) =>
    worldRef.current?.querySelector<HTMLElement>(`[data-node="${CSS.escape(id)}"] [data-face]`) ?? null, [])

  const pick = useCallback((id: string) => {
    const face = faceOf(id)
    if (!toggle(id) || !animated || !face) return
    departures.current.push({ id, from: face.getBoundingClientRect(), image: face.querySelector('img')?.currentSrc ?? '' })
    setLanding(current => new Set(current).add(id))
  }, [animated, faceOf, toggle])

  // 已选栏留好位置后再起飞；横向与纵向用不同曲线，合成一条弧线。
  useLayoutEffect(() => {
    for (const { id, from, image } of departures.current.splice(0)) {
      const slot = rootRef.current?.querySelector<HTMLElement>(`[data-slot="${CSS.escape(id)}"]`)
      const layer = flightsRef.current
      const land = () => setLanding(current => { const next = new Set(current); next.delete(id); return next })
      if (!slot || !layer) { land(); continue }
      const to = slot.getBoundingClientRect()
      const carrier = document.createElement('div')
      const body = document.createElement('div')
      carrier.className = styles.flight
      body.className = styles.flyer
      Object.assign(carrier.style, { left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px`, height: `${from.height}px` })
      if (image) body.style.backgroundImage = `url("${image}")`
      carrier.append(body)
      layer.append(carrier)
      const dx = to.left + to.width / 2 - from.left - from.width / 2
      const dy = to.top + to.height / 2 - from.top - from.height / 2
      const { duration, across, down } = pickerFlight
      carrier.animate([{ transform: 'none' }, { transform: `translateX(${dx}px)` }], { duration, easing: across, fill: 'forwards' })
      const arrival = body.animate([{ transform: 'none' }, { transform: `translateY(${dy}px) scale(${to.width / from.width})` }], { duration, easing: down, fill: 'forwards' })
      const finish = () => { carrier.remove(); land() }
      arrival.finished.then(finish, finish)
    }
  }, [landing])

  const hoverTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  /** 指向某位歌手时，与其无关的人和连线退后；直接写属性，不触发整张画布重渲染。 */
  const highlight = useCallback((id: string | null) => {
    clearTimeout(hoverTimer.current)
    const world = worldRef.current
    if (!world) return
    const links = id ? latest.current.links.filter(link => link.source === id || link.target === id) : []
    const apply = () => {
      world.querySelectorAll('[data-related]').forEach(el => el.removeAttribute('data-related'))
      world.toggleAttribute('data-highlight', links.length > 0)
      if (!links.length) return
      const near = new Set(links.flatMap(link => [link.source, link.target]))
      world.querySelectorAll<HTMLElement>('[data-node]').forEach(el => el.toggleAttribute('data-related', near.has(el.dataset.node!)))
      for (const link of links) world.querySelector(`[data-link="${CSS.escape(`${link.source}>${link.target}`)}"]`)?.setAttribute('data-related', '')
    }
    hoverTimer.current = setTimeout(apply, links.length ? 140 : 60)
  }, [latest])
  useEffect(() => () => clearTimeout(hoverTimer.current), [])
  useEffect(() => { highlight(null) }, [graph, highlight])

  const pressed = useRef<{ x: number; y: number } | null>(null)
  /** 点选后画面自己移动，停在原处的指针会碰到别的头像，那不算用户在指。 */
  const hover = useCallback((id: string | null, x = 0, y = 0) => {
    const still = pressed.current && Math.hypot(x - pressed.current.x, y - pressed.current.y) < DRAG_THRESHOLD
    if (id && still) return
    if (id) pressed.current = null
    highlight(id)
  }, [highlight])

  const locate = useCallback((id: string) => field.current?.focus(id), [])
  const registerNode = useCallback((id: string, el: HTMLElement | null) => field.current?.registerNode(id, el), [])

  const gesture = useRef<{ x: number; y: number; moved: boolean; trail: { x: number; y: number; at: number }[] } | null>(null)
  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return
    pressed.current = { x: event.clientX, y: event.clientY }
    gesture.current = { x: event.clientX, y: event.clientY, moved: false, trail: [] }
  }
  function onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = gesture.current
    if (!drag) return
    if (!drag.moved) {
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < DRAG_THRESHOLD) return
      drag.moved = true
      // 捕获后松手不会落成头像的点击，从头像上起手也能拖动画布。
      event.currentTarget.setPointerCapture(event.pointerId)
      event.currentTarget.dataset.dragging = ''
      field.current?.grab()
    }
    field.current?.drag(event.clientX - drag.x, event.clientY - drag.y)
    drag.x = event.clientX
    drag.y = event.clientY
    drag.trail = [...drag.trail.filter(point => event.timeStamp - point.at < 80), { x: drag.x, y: drag.y, at: event.timeStamp }]
  }
  function onPointerEnd(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = gesture.current
    gesture.current = null
    if (!drag?.moved) return
    delete event.currentTarget.dataset.dragging
    const first = drag.trail.find(point => event.timeStamp - point.at < 80)
    const span = first ? Math.max(8, event.timeStamp - first.at) : 0
    field.current?.release(first ? (drag.x - first.x) / span : 0, first ? (drag.y - first.y) / span : 0, inertia)
  }

  useEffect(() => {
    const viewport = viewportRef.current!
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      // 触控板双指张合与按住 Ctrl 滚动都带 ctrlKey。
      if (event.ctrlKey) field.current?.zoom(Math.exp(-event.deltaY * 0.01), event.clientX, event.clientY)
      else field.current?.pan(event.deltaX, event.deltaY)
    }
    viewport.addEventListener('wheel', onWheel, { passive: false })
    return () => viewport.removeEventListener('wheel', onWheel)
  }, [])

  const byId = useMemo(() => new Map(graph.nodes.map(node => [node.id, node])), [graph.nodes])
  const selectedNodes = graph.selected.map(id => byId.get(id)).filter((node): node is PickerNode => !!node)
  const selectedArtists = useMemo(() => graph.selected.flatMap(id => byId.get(id)?.artist ?? []), [byId, graph.selected])
  const chosen = new Set(graph.selected)
  const full = graph.selected.length >= MAX_ARTISTS

  // 挂到 body：漫游页外层的转场带 transform，会让 fixed 与层级只在页面内部生效，被播放栏挡住。
  return createPortal(
    <motion.div
      ref={rootRef}
      className={styles.overlay}
      role="dialog"
      aria-modal="true"
      aria-label="选择歌手"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={pageTransition({ duration: 0.28, ease: 'easeOut' })}
    >
      <PickerBackdrop selected={selectedArtists} camera={camera} />

      <div
        ref={viewportRef}
        className={`${styles.viewport} no-drag`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
      >
        <div ref={worldRef} className={styles.world}>
          <svg className={styles.links} width="1" height="1" aria-hidden="true">
            {graph.links.map(link => {
              const key = `${link.source}>${link.target}`
              return <path key={key} data-link={key} ref={el => { field.current?.registerLink(key, el); return () => field.current?.registerLink(key, null) }} />
            })}
          </svg>
          <AnimatePresence>
            {graph.nodes.map(node => (
              <ArtistNode
                key={node.id}
                node={node}
                selected={chosen.has(node.id)}
                expanding={expanding.has(node.id)}
                disabled={full && !chosen.has(node.id)}
                register={registerNode}
                onToggle={pick}
                onHover={hover}
              />
            ))}
          </AnimatePresence>
        </div>
      </div>
      <div className={styles.fade} aria-hidden="true" />

      <AnimatePresence>
        {!ready && graph.nodes.length === 0 && (
          <motion.div key="loading" className={styles.waiting} role="status" exit={{ opacity: 0, scale: 1.3 }} transition={pageTransition({ duration: 0.3 })}>
            <span className={styles.orbit} aria-hidden="true"><i /><i /><i /></span>
            正在挑选歌手
          </motion.div>
        )}
        {ready && graph.nodes.length === 0 && (
          <motion.p key="empty" className={styles.waiting} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={pageTransition({ duration: 0.2 })}>
            搜索一位歌手开始选择
          </motion.p>
        )}
      </AnimatePresence>

      <motion.header className={styles.header} initial={{ y: -16 }} animate={{ y: 0 }} transition={pageTransition(springGentle)}>
        <motion.button data-lg="" type="button" className={`${styles.round} no-drag`} onClick={onClose} aria-label="关闭选歌手" whileTap={tap(tapScale)} transition={springSnappy}>
          <CloseIcon size={15} />
        </motion.button>
        <h2 className={styles.title}>选择歌手</h2>
        <PickerSearch sources={sources} selected={graph.selected} full={full} onPick={artist => {
          const id = place(artist)
          if (!latest.current.selected.includes(id)) requestAnimationFrame(() => pick(id))
          field.current?.focus(id)
        }} />
      </motion.header>

      <motion.div className={styles.footer} initial={{ y: 28 }} animate={{ y: 0 }} transition={pageTransition(springGentle)}>
        <PickerDock selected={selectedNodes} landing={landing} limit={MAX_ARTISTS} confirmLabel={confirmLabel} onRemove={toggle} onLocate={locate}
          onConfirm={() => { if (selectedArtists.length) onConfirm(selectedArtists) }} />
        <motion.button data-lg="" type="button" className={`${styles.round} ${styles.overview} no-drag`} onClick={() => field.current?.overview()} aria-label="查看全部歌手" title="查看全部歌手" whileTap={tap(tapScale)} transition={springSnappy}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4" /></svg>
        </motion.button>
      </motion.div>
      <div ref={flightsRef} className={styles.flights} aria-hidden="true" />
    </motion.div>,
    document.body
  )
}
