import { useRef, useState } from 'react'
import { neteaseListeningMode, startNeteaseListeningMode, type NeteaseListeningMode } from '../../lib/netease-listening-modes'
import { providerAccountSession } from '../../lib/provider-account-session'
import { usePlayerStore } from '../../stores/player'
import { usePlaylistStore } from '../../stores/playlist'
import { useProviderStore } from '../../stores/providers'
import { ActionButton } from '../ui/ActionButton'
import styles from './NeteaseListeningModes.module.css'

const MODES = [
  { id: 'heartbeat', label: '心动模式' },
  { id: 'roam', label: '私人漫游' },
] as const

export function NeteaseListeningModes() {
  const enabled = useProviderStore(state => {
    const netease = state.byId.netease
    return netease.enabled && netease.auth === 'authenticated' && netease.playbackAvailable !== false
  })
  const account = useProviderStore(() => providerAccountSession('netease'))
  const active = usePlaylistStore(state => neteaseListeningMode(state.queueContextId, account))
  const status = usePlayerStore(state => state.status)
  const attempt = useRef(0)
  const [pending, setPending] = useState<{ account: number; mode: NeteaseListeningMode }>()
  const [feedback, setFeedback] = useState<{ account: number; message: string }>()
  const starting = pending?.account === account ? pending.mode : undefined
  const message = feedback?.account === account ? feedback.message : undefined

  async function choose(mode: NeteaseListeningMode) {
    const request = ++attempt.current
    setFeedback(undefined)
    if (mode === active) {
      setPending(undefined)
      void usePlayerStore.getState().toggle()
      return
    }
    setPending({ account, mode })
    try {
      const result = window.desktop?.playbackRequest
        ? await window.desktop.playbackRequest({ type: 'action', store: 'controls', action: 'startNeteaseListeningMode', args: [mode] })
        : await startNeteaseListeningMode(mode)
      if (request !== attempt.current || account !== providerAccountSession('netease')) return
      if (result === 'no-likes') setFeedback({ account, message: '先在网易云喜欢一首歌，再开启心动模式。' })
      else if (result === 'failed') setFeedback({ account, message: '暂时无法选歌，点一下模式即可重试。' })
    } catch {
      if (request === attempt.current && account === providerAccountSession('netease')) {
        setFeedback({ account, message: '暂时无法开始播放，请重试。' })
      }
    } finally {
      if (request === attempt.current) setPending(undefined)
    }
  }

  if (!enabled) return null
  return <section className={styles.section} aria-label="网易云听歌模式">
    <h3>听歌模式</h3>
    <div className={styles.modes}>
      {MODES.map(({ id, label }) => {
        const playing = active === id && (status === 'playing' || status === 'loading')
        return <ActionButton key={id} className={styles.mode} label={label} icon={playing ? 'pause' : 'play'}
          aria-pressed={active === id} busy={starting === id}
          data-tip={active === id ? (playing ? '暂停播放' : '继续播放') : undefined} onClick={() => void choose(id)} />
      })}
    </div>
    {message && <p className={styles.feedback} role="status">{message}</p>}
  </section>
}
