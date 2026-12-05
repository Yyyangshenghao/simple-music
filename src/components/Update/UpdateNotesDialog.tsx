import { useEffect, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'motion/react'
import { Button } from '@astryxdesign/core/Button'
import { version as appVersion } from '../../../package.json'
import { getReleaseHistory, parseReleaseNotes, type ReleaseHistoryEntry } from '../../lib/release-history'
import { springSnappy } from '../../lib/motion-presets'
import { useNavigationStore } from '../../stores/navigation'
import { useUpdateStore, type UpdateRelease } from '../../stores/update'
import { CloseIcon } from '../ui/CloseIcon'
import { ReleaseChanges } from './ReleaseHistory'
import { useUpdateAction } from './useUpdateAction'
import historyStyles from './ReleaseHistory.module.css'
import styles from './UpdateNotesDialog.module.css'

/** 新版本的改动：优先解析完整发行说明，备用线路只有摘要条目时退回摘要。 */
export function previewEntries(release: UpdateRelease): ReleaseHistoryEntry[] {
  const full = release.body ? parseReleaseNotes(release.body, release.version) : null
  if (full) return [full]
  const brief = parseReleaseNotes(`## 更新日志\n${release.notes.map((note) => `- ${note}`).join('\n')}`, release.version)
  return brief ? [brief] : []
}

function ReleaseList({ entries }: { entries: ReleaseHistoryEntry[] }) {
  const multiple = entries.length > 1
  return (
    <>
      {entries.map((entry) => (
        <section key={entry.version} className={styles.release}>
          {multiple && <h3 className={styles.version}>v{entry.version}</h3>}
          <div className={`${historyStyles.body} ${styles.changes}`}>
            <ReleaseChanges release={entry} />
          </div>
        </section>
      ))}
    </>
  )
}

function PreviewFooter({ onClose }: { onClose(): void }) {
  const action = useUpdateAction()
  return (
    <footer className={styles.footer}>
      {action.showProgress && (
        <div className={styles.progressTrack} aria-hidden="true">
          <div className={styles.progressFill} style={{ width: `${action.progress}%` }} />
        </div>
      )}
      <Button label="稍后" variant="ghost" size="md" className="no-drag" onClick={onClose} />
      {action.manual ? (
        <Button label={action.label} variant="primary" size="md" className="no-drag" isDisabled={!action.href}
          href={action.href} target="_blank" rel="noopener noreferrer" />
      ) : (
        <Button label={action.label} variant="primary" size="md" className="no-drag" isDisabled={action.disabled} onClick={action.run} />
      )}
    </footer>
  )
}

/** 更新内容弹窗：更新前看新版本改了什么，更新后首次启动看这次跨过的各版本改动。 */
export function UpdateNotesDialog() {
  const mode = useUpdateStore((s) => s.notesDialog)
  const info = useUpdateStore((s) => s.info)
  const installedFrom = useUpdateStore((s) => s.installedFrom)
  const close = useUpdateStore((s) => s.closeNotes)

  const release = info?.updateAvailable ? info.release : null
  const entries = useMemo(() => {
    if (mode === 'preview') return release ? previewEntries(release) : []
    if (mode === 'installed') return getReleaseHistory(appVersion, installedFrom)
    return []
  }, [mode, release, installedFrom])

  const open = mode === 'installed' ? entries.length > 0 : mode === 'preview' && !!release

  useEffect(() => {
    if (!open) return
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.isComposing) close() }
    // 全局快捷键会拦截冒泡阶段的按键，与其他浮层一样在捕获阶段处理 Esc。
    window.addEventListener('keydown', escape, true)
    return () => window.removeEventListener('keydown', escape, true)
  }, [open, close])

  if (typeof document === 'undefined') return null
  const title = mode === 'installed' ? `已更新到 v${appVersion}` : `v${release?.version ?? ''} 更新内容`
  const subtitle = mode === 'installed'
    ? `原版本 v${installedFrom}`
    : `当前 v${info?.currentVersion ?? appVersion}`

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div key="update-notes" className={`${styles.backdrop} no-drag`} onPointerDown={(event) => { if (event.target === event.currentTarget) close() }}
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }}>
          <motion.div data-lg="" className={styles.dialog} data-astryx-theme="neutral" role="dialog" aria-modal="true" aria-label={title}
            initial={{ opacity: 0, scale: 0.96, y: 6 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.98 }} transition={springSnappy}>
            <header className={styles.header}>
              <div className={styles.heading}>
                <strong>{title}</strong>
                <span>{subtitle}</span>
              </div>
              <button type="button" className={`${styles.close} no-drag`} aria-label="关闭" title="关闭" onClick={close}><CloseIcon /></button>
            </header>
            <div className={styles.content}>
              {entries.length > 0
                ? <ReleaseList entries={entries} />
                : <p className={styles.empty}>此版本暂无详细说明。</p>}
            </div>
            {mode === 'installed' ? (
              <footer className={styles.footer}>
                <Button label="全部更新日志" variant="ghost" size="md" className="no-drag" onClick={() => {
                  close()
                  useNavigationStore.getState().navigateTo('release-history')
                }} />
                <Button label="知道了" variant="primary" size="md" className="no-drag" onClick={close} />
              </footer>
            ) : <PreviewFooter onClose={close} />}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  )
}
