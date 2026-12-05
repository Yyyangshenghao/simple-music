import { useEffect, useRef, useState } from 'react'
import { Button } from '@astryxdesign/core/Button'
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput'
import { useLikesStore } from '../../stores/likes'
import dialogStyles from './WindowCloseDialog.module.css'
import styles from './UnlikeConfirmDialog.module.css'

export function UnlikeConfirmDialog() {
  const prompt = useLikesStore((s) => s.unlikePrompt)
  const resolve = useLikesStore((s) => s.resolveUnlike)
  const [skip, setSkip] = useState(false)
  const [pending, setPending] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const keep = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    setSkip(false)
    setPending(false)
    const element = dialog.current
    if (!prompt || !element) return
    element.showModal()
    keep.current?.focus()
    return () => { if (element.open) element.close() }
  }, [prompt?.id])

  if (!prompt) return null
  const source = prompt.track.source === 'qq' ? 'QQ 音乐' : '网易云音乐'
  const decide = async (confirm: boolean) => {
    if (pending) return
    setPending(true)
    try { await resolve(prompt.id, confirm, confirm && skip) }
    finally { setPending(false) }
  }

  return (
    <dialog
      ref={dialog}
      data-lg="" className={`${dialogStyles.dialog} ${styles.dialog} no-drag`}
      data-unlike-confirm
      data-astryx-theme="neutral"
      aria-labelledby="unlike-confirm-title"
      aria-describedby="unlike-confirm-description"
      aria-busy={pending}
      onCancel={(event) => { event.preventDefault(); void decide(false) }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return
        const rect = event.currentTarget.getBoundingClientRect()
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) void decide(false)
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <form onSubmit={(event) => { event.preventDefault(); void decide(true) }}>
        <h2 id="unlike-confirm-title" className={dialogStyles.title}>取消红心？</h2>
        <p className={styles.track} title={prompt.track.name}>{prompt.track.name}</p>
        <p className={styles.artist}>{prompt.track.artist || '未知歌手'} · {source}</p>
        <p id="unlike-confirm-description" className={styles.description}>这首歌将从{source}的“我喜欢”中移除。</p>
        <CheckboxInput label="不再提示（可在设置中恢复）" size="sm" value={skip} isDisabled={pending} onChange={(checked) => setSkip(checked)} />
        <div className={dialogStyles.footer}>
          <div className={dialogStyles.actions}>
            <Button ref={keep} label="保留红心" variant="ghost" size="lg" isDisabled={pending} onClick={() => void decide(false)} />
            <Button type="submit" label="取消红心" variant="destructive" size="lg" isLoading={pending} isDisabled={pending} />
          </div>
        </div>
      </form>
    </dialog>
  )
}
