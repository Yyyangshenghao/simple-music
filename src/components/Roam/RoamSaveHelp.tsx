import { useId, useState } from 'react'
import { RevealText } from '../ui/RevealText'
import styles from './RoamSaveHelp.module.css'

const HELP_TEXT = '选好歌手后，逐位调整首数和歌曲，再存成一份应用歌单。可聚合不同平台的歌曲，不会修改平台歌单。'

export function RoamSaveHelp() {
  const [open, setOpen] = useState(false)
  const panelId = useId()

  return (
    <div className={styles.help} data-open={open}>
      <button
        type="button"
        className={`${styles.trigger} no-drag`}
        aria-expanded={open}
        aria-controls={panelId}
        aria-describedby={open ? panelId : undefined}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || !open) return
          event.preventDefault()
          event.stopPropagation()
          setOpen(false)
        }}
      >
        <svg viewBox="0 0 12 12" aria-hidden="true"><path d="m4 2 4 4-4 4" /></svg>
        这是什么
      </button>
      <p id={panelId} role="note" aria-hidden={!open} aria-label={HELP_TEXT} className={styles.panel}>
        <RevealText text={HELP_TEXT} />
      </p>
    </div>
  )
}
