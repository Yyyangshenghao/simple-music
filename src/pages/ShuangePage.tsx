import { useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion, useIsPresent } from 'motion/react'
import { ShuangeDock } from '../components/Shuange/ShuangeDock'
import { ShuangeHeader } from '../components/Shuange/ShuangeHeader'
import { ShuangeRail } from '../components/Shuange/ShuangeRail'
import { ShuangeStage } from '../components/Shuange/ShuangeStage'
import { useShuangeDeck } from '../components/Shuange/useShuangeDeck'
import { ActionButton } from '../components/ui/ActionButton'
import { HoverTips } from '../components/ui/HoverTips'
import { usePageTransition } from '../hooks/useMotion'
import { useBackdropStore } from '../stores/backdrop'
import { useNavigationStore } from '../stores/navigation'
import { SHUANGE_NO_SOURCE, useShuangeStore } from '../stores/shuange'
import styles from './ShuangePage.module.css'

/** 连续快速切歌时，背景只在停下后换一次。 */
const BACKDROP_DELAY = 140

/** 刷歌：会话与自动续播由播放宿主管理，页面只负责画面与手势。 */
export function ShuangePage() {
  const pageTransition = usePageTransition()
  const present = useIsPresent()
  const inView = useNavigationStore(state => state.currentView === 'shuange')
  const pageActive = present && inView
  const pageActiveRef = useRef(pageActive)
  pageActiveRef.current = pageActive
  const active = useShuangeStore(state => state.active)
  const loading = useShuangeStore(state => state.loading)
  const error = useShuangeStore(state => state.error)
  const [historyOpen, setHistoryOpen] = useState(false)
  const deck = useShuangeDeck()
  const { step } = deck
  const track = active ? deck.current : undefined

  const exit = useCallback(() => {
    if (!pageActiveRef.current) return
    const navigation = useNavigationStore.getState()
    if (navigation.currentView !== 'shuange') return
    // 导航离开时宿主自行收尾并恢复原来的队列。
    if (navigation.history.length) navigation.goBack()
    else navigation.navigateTo('explore')
  }, [])

  // 整个应用铺当前封面的虚化背景。
  const cover = track?.cover
  const clearBackdrop = useRef<() => void>(undefined)
  useEffect(() => {
    if (!pageActive || !cover) return
    const timer = setTimeout(() => { clearBackdrop.current = useBackdropStore.getState().setCover(cover, 'immersive') }, clearBackdrop.current ? BACKDROP_DELAY : 0)
    return () => clearTimeout(timer)
  }, [pageActive, cover])
  useEffect(() => {
    if (!pageActive) return
    return () => { clearBackdrop.current?.(); clearBackdrop.current = undefined }
  }, [pageActive])

  return (
    <div className={styles.page} aria-hidden={!pageActive || undefined} {...(!pageActive ? { inert: true } : {})}>
      <AnimatePresence initial={false}>
        {track ? (
          <motion.div key="player" className={styles.layer} initial={{ opacity: 0, scale: 0.985 }} animate={{ opacity: 1, scale: 1 }} transition={pageTransition({ duration: 0.36, ease: [0.22, 1, 0.36, 1] })}>
            <ShuangeStage deck={deck} enabled={pageActiveRef} />
            <ShuangeRail track={track} hasPrevious={deck.hasPrevious} onStep={step} />
            <ShuangeDock track={track} onRetry={() => step(1)} />
            <ShuangeHeader open={historyOpen} onOpenChange={setHistoryOpen} onJump={deck.jumpTo} onExit={exit} />
            <HoverTips match="[data-tip]" />
          </motion.div>
        ) : error ? (
          <motion.div key="error" className={styles.notice} role="alert" exit={{ opacity: 0 }} transition={pageTransition({ duration: 0.2 })}>
            <strong>{error}</strong>
            {error === SHUANGE_NO_SOURCE
              ? <ActionButton label="打开音源设置" primary onClick={() => {
                const navigation = useNavigationStore.getState()
                navigation.requestSettingsMusic()
                navigation.navigateTo('settings')
              }} />
              : <ActionButton label="再试一次" primary onClick={() => void useShuangeStore.getState().enter()} />}
          </motion.div>
        ) : (loading || !active) && pageActive ? (
          <motion.div key="loading" className={styles.notice} role="status" exit={{ opacity: 0 }} transition={pageTransition({ duration: 0.2 })}>
            <span className={styles.stack} aria-hidden="true"><i /><i /><i /></span>
            正在挑选歌曲
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  )
}
