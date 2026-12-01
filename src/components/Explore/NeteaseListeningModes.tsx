import { LayoutGroup, motion } from 'motion/react'
import { useRef, useState } from 'react'
import { useMotion } from '../../hooks/useMotion'
import { useSystemReducedMotion } from '../../hooks/useSystemReducedMotion'
import { springSnappy } from '../../lib/motion-presets'
import { neteaseListeningMode, startNeteaseListeningMode, type NeteaseListeningMode } from '../../lib/netease-listening-modes'
import { providerAccountSession } from '../../lib/provider-account-session'
import { usePlayerStore } from '../../stores/player'
import { usePlaylistStore } from '../../stores/playlist'
import { useProviderStore } from '../../stores/providers'
import { EqIndicator } from '../ui/EqIndicator'
import styles from './PersonalListeningSection.module.css'
// 与汽水听歌模式共用同一套入口样式，同一模块跨音源外观一致。
import modeStyles from './QishuiListeningModes.module.css'

const MODES = [
  { id: 'heartbeat', label: '心动模式', glyph: 'M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.6 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10Z' },
  { id: 'roam', label: '私人漫游', glyph: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm3.8 5.2-2.3 5.3-5.3 2.3 2.3-5.3 5.3-2.3Z' },
] as const

type TileState = 'idle' | 'starting' | 'playing' | 'paused'

function TileIcon({ glyph, state }: { glyph: string; state: TileState }) {
  return <span className={modeStyles.icon} aria-hidden="true">
    {state === 'starting' ? <span className={modeStyles.spinner} />
      : state === 'playing' || state === 'paused' ? <EqIndicator paused={state === 'paused'} />
      : <>
        <span className={modeStyles.glyph}>
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"
            strokeLinecap="round" strokeLinejoin="round"><path d={glyph} /></svg>
        </span>
        <svg className={modeStyles.playGlyph} width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><path d="M5 3.2v9.6a.5.5 0 0 0 .77.42l7.4-4.8a.5.5 0 0 0 0-.84l-7.4-4.8A.5.5 0 0 0 5 3.2Z" /></svg>
      </>}
  </span>
}

export function NeteaseListeningModes() {
  const enabled = useProviderStore(state => {
    const netease = state.byId.netease
    return netease.enabled && netease.auth === 'authenticated' && netease.playbackAvailable !== false
  })
  const account = useProviderStore(() => providerAccountSession('netease'))
  const active = usePlaylistStore(state => neteaseListeningMode(state.queueContextId, account))
  const isPlaying = usePlayerStore(state => state.status === 'playing' || state.status === 'loading')
  const indicatorMotion = useMotion('indicatorMotion')
  const reducedMotion = useSystemReducedMotion()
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
      if (result === 'no-likes') setFeedback({ account, message: '先在网易云喜欢一首歌，再开启心动模式' })
      else if (result === 'failed') setFeedback({ account, message: '选歌失败，再点一次重试' })
    } catch {
      if (request === attempt.current && account === providerAccountSession('netease')) {
        setFeedback({ account, message: '选歌失败，再点一次重试' })
      }
    } finally {
      if (request === attempt.current) setPending(undefined)
    }
  }

  if (!enabled) return null
  // 点下立即切换选中态，不等网络返回；失败时撤回高亮。
  const selected = starting ?? (message ? null : active)
  const selectedLabel = MODES.find(mode => mode.id === selected)?.label
  const stateOf = (id: NeteaseListeningMode): TileState => id === starting ? 'starting'
    : id !== selected ? 'idle'
    : isPlaying ? 'playing' : 'paused'
  // 状态固定占这一行，切换时页面不跳动。
  const caption = message
    ?? (starting ? `正在为你选歌：${selectedLabel}`
      : selectedLabel ? `${isPlaying ? '正在连续播放' : '已暂停'}：${selectedLabel}`
      : '点一下开始连续播放')
  const indicatorTransition = indicatorMotion && !reducedMotion ? springSnappy : { duration: 0 }

  return <section className={styles.section} aria-label="网易云听歌模式">
    <header className={styles.header}>
      <div><h3>听歌模式</h3><p className={`${styles.caption} ${message ? modeStyles.captionFailed : ''}`} role="status">{caption}</p></div>
    </header>
    <LayoutGroup id="netease-listening-modes">
      <div className={modeStyles.row} role="group" aria-label="网易云听歌模式">
        {MODES.map(({ id, label, glyph }) => {
          const state = stateOf(id)
          return <button key={id} type="button" className={`${modeStyles.tile} no-drag`}
            aria-pressed={id === selected} aria-busy={state === 'starting'} data-state={state}
            data-tip={id === active ? (isPlaying ? '暂停播放' : '继续播放') : undefined}
            onClick={() => void choose(id)}>
            {id === selected && <motion.span layoutId="netease-mode-indicator" className={modeStyles.indicator} transition={indicatorTransition} />}
            <TileIcon glyph={glyph} state={state} />
            <span className={modeStyles.label}>{label}</span>
          </button>
        })}
      </div>
    </LayoutGroup>
  </section>
}
