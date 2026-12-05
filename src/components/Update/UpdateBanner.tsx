import { AnimatePresence, motion } from 'motion/react'
import { useUpdateStore } from '../../stores/update'
import { useUpdateAction } from './useUpdateAction'
import { springGentle, springSnappy, tapScale } from '../../lib/motion-presets'
import { CloseIcon } from '../ui/CloseIcon'
import styles from './UpdateBanner.module.css'
import { useFeedback, usePageTransition } from '../../hooks/useMotion'

/** 顶部更新提示条：检测到新版本时出现，下载/安装走 job 状态机，用户可关闭并记住该版本不再提示。 */
export function UpdateBanner() {
  const pageTransition = usePageTransition()
  const tap = useFeedback('tapFeedbackMotion')
  const info = useUpdateStore((s) => s.info)
  const dismissedVersion = useUpdateStore((s) => s.dismissedVersion)
  const dismiss = useUpdateStore((s) => s.dismiss)
  const openNotes = useUpdateStore((s) => s.openNotes)
  const action = useUpdateAction()

  const visible = !!info?.updateAvailable && info.release.version !== dismissedVersion && !!window.desktop?.isDesktop

  return (
    <div className={styles.root} aria-live="polite">
      <AnimatePresence>
        {visible && info && (
          <motion.div
            data-lg="" className={styles.card}
            initial={{ opacity: 0, y: -16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -16 }}
            transition={pageTransition(springGentle)}
          >
            <div className={styles.text}>
              <span className={styles.title}>发现新版本 v{info.release.version}</span>
              <span className={styles.summary}>{info.release.summary}</span>
            </div>
            {action.showProgress && (
              <div className={styles.progressTrack}>
                <div className={styles.progressFill} style={{ width: `${action.progress}%` }} />
              </div>
            )}
            <div className={styles.actions}>
              <button type="button" className={styles.notesBtn} onClick={() => openNotes('preview')}>
                更新内容
              </button>
              {action.manual ? (
                <a
                  className={styles.actionBtn}
                  href={action.href}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {action.label}
                </a>
              ) : (
                <motion.button
                  className={styles.actionBtn}
                  onClick={action.run}
                  whileTap={tap(tapScale)}
                  transition={springSnappy}
                  disabled={action.disabled}
                >
                  {action.label}
                </motion.button>
              )}
              <button className={styles.dismissBtn} onClick={dismiss} aria-label="关闭更新提示">
                <CloseIcon size={14} />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
