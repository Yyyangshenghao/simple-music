import { motion } from 'motion/react'
import { useFeedback } from '../../hooks/useMotion'
import { formatDuration } from '../../lib/format-duration'
import type { ClipLength } from '../../lib/highlight-offset'
import { springSnappy, tapScale } from '../../lib/motion-presets'
import { shuangeTrackKey } from '../../lib/shuange-deck'
import { usePlayerStore } from '../../stores/player'
import { useSettingsStore } from '../../stores/settings'
import { useShuangeStore } from '../../stores/shuange'
import { useSleepTimerStore } from '../../stores/sleep-timer'
import type { Track } from '../../types/domain'
import { VolumeButton } from '../Player/PlayerBar'
import { PauseIcon, PlayIcon } from '../Player/TransportIcons'
import { ActionButton } from '../ui/ActionButton'
import { ScrubSlider } from '../ui/ScrubSlider'
import { ClipTimeline } from './ClipTimeline'
import styles from './ShuangeDock.module.css'

const LENGTHS: { value: ClipLength; label: string; tip: string }[] = [
  { value: 'short', label: '短', tip: '每段约 15 秒' },
  { value: 'standard', label: '标准', tip: '每段约 30 秒' },
  { value: 'long', label: '长', tip: '每段约 60 秒' },
]

/** 状态行固定占一行；秒数单独订阅，每秒最多更新一次。 */
function ClipStatus({ matches }: { matches: boolean }) {
  const loading = useShuangeStore(state => state.loading)
  const stage = useShuangeStore(state => state.stage)
  const full = useShuangeStore(state => state.full)
  const end = useShuangeStore(state => state.offset?.endSec ?? 0)
  const status = usePlayerStore(state => state.status)
  const left = usePlayerStore(state => Math.max(0, Math.ceil((end - state.position) / (state.rate || 1))))
  const finishing = useSleepTimerStore(state => state.phase === 'finishing-track')
  if (loading) return stage === 'candidates' ? '正在准备新歌曲' : stage === 'highlight' ? '正在定位精彩片段' : '正在缓冲'
  if (!matches) return ''
  if (status === 'loading') return '正在缓冲'
  if (status === 'idle') return '这首歌放不出来，即将换下一首'
  if (finishing) return '播完这首后停止'
  if (full) return '正在听全曲，播完后继续刷歌'
  if (status === 'paused') return '已暂停'
  return `精彩片段，${left} 秒后换下一首`
}

function TimeText({ duration, matches }: { duration: number; matches: boolean }) {
  const seconds = usePlayerStore(state => Math.floor(state.position))
  return <span className={styles.time}>{formatDuration(matches ? seconds * 1000 : 0)} / {formatDuration(duration * 1000)}</span>
}

function Volume() {
  const volume = usePlayerStore(state => state.volume)
  const setVolume = usePlayerStore(state => state.setVolume)
  return (
    <div className={styles.volume}>
      <VolumeButton />
      <ScrubSlider className={styles.volumeSlider} value={volume} max={1} step={0.01} onChange={setVolume} ariaLabel="音量"
        ariaValueText={value => `${Math.round(value * 100)}%`} format={value => `${Math.round(value * 100)}%`} />
    </div>
  )
}

/** 底部控制区：播放、整首时间轴、听全曲、片段长度与音量。 */
export function ShuangeDock({ track, onRetry }: { track: Track; onRetry(): void }) {
  const tap = useFeedback('tapFeedbackMotion')
  const loading = useShuangeStore(state => state.loading)
  const offset = useShuangeStore(state => state.offset)
  const full = useShuangeStore(state => state.full)
  const error = useShuangeStore(state => state.error)
  const finishing = useSleepTimerStore(state => state.phase === 'finishing-track')
  const matches = usePlayerStore(state => !!state.currentTrack && shuangeTrackKey(state.currentTrack) === shuangeTrackKey(track))
  const playing = usePlayerStore(state => state.status === 'playing' || state.status === 'loading')
  const playerDuration = usePlayerStore(state => state.duration)
  const length = useSettingsStore(state => state.shuangeClipLength)
  const duration = matches && playerDuration > 0 ? playerDuration : (track.duration ?? 0) / 1000
  const ready = matches && !loading

  return (
    <footer className={styles.dock}>
      <motion.button type="button" className={`${styles.play} no-drag`} disabled={!ready} data-tip={playing ? '暂停' : '播放'} aria-label={playing ? '暂停' : '播放'}
        onClick={() => usePlayerStore.getState().toggle()} whileTap={tap(tapScale)} transition={springSnappy}>
        {playing ? <PauseIcon /> : <PlayIcon />}
      </motion.button>

      <div className={styles.progress}>
        <div className={styles.status}>
          {error
            ? <span className={styles.error} role="alert"><span title={error}>{error}</span><button type="button" className="no-drag" onClick={onRetry}>重试</button></span>
            : <span className={styles.message} role="status"><ClipStatus matches={matches} /></span>}
          <TimeText duration={duration} matches={matches} />
        </div>
        <ClipTimeline duration={duration} range={ready ? offset : null} full={full || finishing} disabled={!ready} />
      </div>

      <ActionButton className={styles.full} label={full ? '回到片段' : '听全曲'} primary aria-pressed={full}
        title={full ? '回到精彩片段' : '从这里接着播完整首'} disabled={!ready} onClick={() => useShuangeStore.getState().setFull(!full)} />

      <div className={styles.segmented} role="radiogroup" aria-label="片段长度">
        {LENGTHS.map(item => (
          <button key={item.value} type="button" role="radio" className={`${styles.segment} no-drag`} aria-checked={length === item.value} data-tip={item.tip}
            onClick={() => { if (length !== item.value) useSettingsStore.getState().setShuangeClipLength(item.value) }}>{item.label}</button>
        ))}
      </div>
      <Volume />
    </footer>
  )
}
