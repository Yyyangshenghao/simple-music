import { motion } from 'motion/react'
import { useFeedback } from '../../hooks/useMotion'
import { sizedImage } from '../../lib/image-size'
import { CoverImage } from '../ui/CoverImage'
import { springSnappy, tapScale } from '../../lib/motion-presets'
import { isRoamContext } from '../../lib/roam-radio-context'
import { singerOf } from '../../lib/roam-radio-pick'
import { usePlayerStore } from '../../stores/player'
import { usePlaylistStore } from '../../stores/playlist'
import { useRoamRadioStore } from '../../stores/roam-radio'
import { EqIndicator } from '../ui/EqIndicator'
import styles from './RoamRadioPanel.module.css'

/** 漫游状态与控制：谁在这场漫游里、正在放谁的歌。 */
export function RoamRadioPanel({ onChange }: { onChange(): void }) {
  const tap = useFeedback('tapFeedbackMotion')
  const { artists, starting, error } = useRoamRadioStore()
  const active = usePlaylistStore(state => isRoamContext(state.queueContextId))
  const track = usePlayerStore(state => state.currentTrack)
  const status = usePlayerStore(state => state.status)
  const playing = status === 'playing' || status === 'loading'
  const singer = active ? singerOf(track, artists) : undefined

  const line = starting ? '正在挑歌…'
    : error ?? (active && track ? `${track.name} · ${track.artist}` : `上次漫游：${artists.map(artist => artist.name).join('、')}`)

  return (
    <div className={styles.panel}>
      <div className={styles.faces}>
        {artists.map(artist => (
          <span key={`${artist.source}:${String(artist.id)}`} className={styles.face} title={artist.name}
            data-singing={artist === singer || undefined}>
            {artist.name.slice(0, 1)}
            {artist.avatar && <CoverImage src={sizedImage(artist.avatar, 184)} alt="" decoding="async" draggable={false} />}
          </span>
        ))}
      </div>
      <p className={styles.line} data-error={!starting && !!error || undefined} role="status">
        {active && !starting && !error && <EqIndicator paused={!playing} />}
        <span title={line}>{line}</span>
      </p>
      <div className={styles.actions}>
        <motion.button type="button" className={`${styles.primary} no-drag`} disabled={starting}
          onClick={() => { if (active) usePlayerStore.getState().toggle(); else useRoamRadioStore.getState().start(artists) }}
          whileTap={tap(tapScale)} transition={springSnappy}>
          {active ? playing ? '暂停' : '继续' : '继续漫游'}
        </motion.button>
        <button type="button" className={`${styles.secondary} no-drag`} onClick={onChange}>换歌手</button>
        <button type="button" className={`${styles.secondary} no-drag`} disabled={!active && !starting}
          onClick={() => useRoamRadioStore.getState().stop()}>停止漫游</button>
      </div>
    </div>
  )
}
