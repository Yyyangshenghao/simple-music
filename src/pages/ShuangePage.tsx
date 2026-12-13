import { useCallback, useEffect, useRef } from 'react'
import { motion, useIsPresent, type PanInfo } from 'motion/react'
import { ShuangeCard } from '../components/Shuange/ShuangeCard'
import { SHUANGE_NO_SOURCE, useShuangeStore } from '../stores/shuange'
import { ActionButton } from '../components/ui/ActionButton'
import { useLikesStore } from '../stores/likes'
import { useNavigationStore } from '../stores/navigation'
import { useShortcutStore } from '../stores/shortcuts'
import { shouldIgnoreShortcut } from '../lib/shortcuts'
import styles from './ShuangePage.module.css'
import { usePageTransition } from '../hooks/useMotion'

export function ShuangePage() {
  const pageTransition = usePageTransition()
  const present = useIsPresent()
  const current = useNavigationStore((s) => s.currentView === 'shuange')
  const pageActive = present && current
  const pageActiveRef = useRef(pageActive)
  pageActiveRef.current = pageActive
  const active = useShuangeStore((s) => s.active)
  const feed = useShuangeStore((s) => s.feed)
  const index = useShuangeStore((s) => s.index)
  const direction = useShuangeStore((s) => s.direction)
  const loading = useShuangeStore((s) => s.loading)
  const error = useShuangeStore((s) => s.error)
  const track = feed[index]
  const wheelDistance = useRef(0)
  const wheelReset = useRef<number | null>(null)
  const gestureUnlock = useRef<number | null>(null)
  const gestureLocked = useRef(false)

  const exit = useCallback(() => {
    if (!pageActiveRef.current) return
    const navigation = useNavigationStore.getState()
    if (navigation.currentView !== 'shuange') return
    useShuangeStore.getState().leave()
    if (navigation.history.length) navigation.goBack()
    else navigation.navigateTo('explore')
  }, [])

  const step = useCallback((nextDirection: 1 | -1) => {
    if (!pageActiveRef.current || useNavigationStore.getState().currentView !== 'shuange') return
    const state = useShuangeStore.getState()
    if (!state.active || gestureLocked.current) return
    if (nextDirection < 0 && state.index <= 0) return
    gestureLocked.current = true
    gestureUnlock.current = window.setTimeout(() => {
      gestureLocked.current = false
      gestureUnlock.current = null
    }, 300)
    if (nextDirection > 0) void state.next()
    else void state.prev()
  }, [])

  // 离页即释放界面交互；会话由宿主按真实导航进入/离开管理。
  useEffect(() => {
    if (!pageActive) return
    return () => {
      if (wheelReset.current != null) window.clearTimeout(wheelReset.current)
      if (gestureUnlock.current != null) window.clearTimeout(gestureUnlock.current)
      wheelDistance.current = 0
      gestureLocked.current = false
    }
  }, [pageActive])

  useEffect(() => {
    if (!pageActive || !active) return
    const onKey = (event: KeyboardEvent) => {
      if (!pageActiveRef.current || useNavigationStore.getState().currentView !== 'shuange'
        || event.defaultPrevented || event.isComposing || event.keyCode === 229
        || event.metaKey || event.ctrlKey || event.altKey
        || (event.shiftKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown'))
        || useShortcutStore.getState().recording || shouldIgnoreShortcut(event.target)) return
      const shuange = useShuangeStore.getState()
      if (event.key === 'ArrowDown') { event.preventDefault(); event.stopPropagation(); if (!event.repeat) step(1) }
      else if (event.key === 'ArrowUp') { event.preventDefault(); event.stopPropagation(); if (!event.repeat) step(-1) }
      else if (event.key === 'Escape') exit()
      else if (event.key === 'f' || event.key === 'F') shuange.playFullCurrent()
      else if (event.key === 'l' || event.key === 'L') {
        const target = shuange.feed[shuange.index]
        if (!target) return
        if (useLikesStore.getState().supports(target)) void shuange.toggleLike(target)
      }
    }
    const onArrowKey = (event: KeyboardEvent) => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') onKey(event)
    }
    document.addEventListener('keydown', onArrowKey, true)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onArrowKey, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [pageActive, active, exit, step])

  function handleWheel(event: React.WheelEvent) {
    if (!pageActiveRef.current) return
    if (Math.abs(event.deltaY) < 2) return
    wheelDistance.current += event.deltaY
    if (wheelReset.current != null) window.clearTimeout(wheelReset.current)
    wheelReset.current = window.setTimeout(() => { wheelDistance.current = 0 }, 160)
    if (Math.abs(wheelDistance.current) < 64) return
    const nextDirection = wheelDistance.current > 0 ? 1 : -1
    wheelDistance.current = 0
    step(nextDirection)
  }

  function handleDragEnd(_: PointerEvent, info: PanInfo) {
    if (info.offset.y < -70 || info.velocity.y < -650) step(1)
    else if (info.offset.y > 70 || info.velocity.y > 650) step(-1)
  }

  return (
    <div className={styles.page} onWheel={handleWheel} aria-hidden={!pageActive || undefined}
      {...(!pageActive ? { inert: true } : {})}>
      {active && track && (
        <motion.div
          key={`${track.source}-${String(track.id)}`}
          className={styles.slide}
          initial={{ opacity: 0.2, y: direction > 0 ? '20%' : '-20%', scale: 0.985 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={pageTransition({ duration: 0.28, ease: [0.22, 1, 0.36, 1] })}
          drag="y"
          dragConstraints={{ top: 0, bottom: 0 }}
          dragElastic={0.13}
          onDragEnd={handleDragEnd}
        >
          <ShuangeCard track={track} switching={loading} onExit={exit} />
        </motion.div>
      )}

      {loading && !track && (
        <div className={styles.loading} role="status">
          <span className={styles.loadingMark} />
          <strong>正在挑一段好听的</strong>
          <span>从今日推荐里寻找副歌与重复段</span>
        </div>
      )}

      {error && !track && (
        <div className={styles.error} role="alert">
          <strong>{error}</strong>
          {error === SHUANGE_NO_SOURCE
            ? <ActionButton label="打开音源设置" primary onClick={() => {
              const navigation = useNavigationStore.getState()
              navigation.requestSettingsMusic()
              navigation.navigateTo('settings')
            }} />
            : <ActionButton label="再试一次" primary onClick={() => void useShuangeStore.getState().enter()} />}
        </div>
      )}
    </div>
  )
}
