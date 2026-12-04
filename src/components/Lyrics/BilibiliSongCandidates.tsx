import { useEffect, useRef, useState } from 'react'
import type { Track } from '../../types/domain'
import type { TrackMatchResult } from '../../lib/track-match'
import { bilibiliIdentityKey } from '../../lib/bilibili-song-match'
import { useBilibiliCoverStore } from '../../stores/bilibili-covers'
import { sizedImage } from '../../lib/image-size'
import { fetchCandidateLyrics, type CandidateLyricLine } from '../../lib/bilibili-candidate-lyrics'
import { usePlayerStore } from '../../stores/player'
import { normalizeMatchText } from '../../lib/match-text'
import styles from './LyricsSourceDialog.module.css'

interface Props {
  track: Track
  disabled: boolean
  onBusyChange(busy: boolean): void
  onConfirmed(): Promise<void>
}

type LyricPreview = { status: 'loading' } | { status: 'ready'; lines: CandidateLyricLine[] } | { status: 'error' }

const candidateKey = (candidate: Track) => `${candidate.source}:${String(candidate.mid ?? candidate.id)}`
/** 候选列表已合并跨平台副本，按歌名与歌手认同一录音。 */
const recordingKey = (song: Track) => `${normalizeMatchText(song.name)}#${normalizeMatchText(song.artist)}`

/** 候选仅供确认歌曲身份，不会在预览时更换正在播放的音频；点开候选可先看歌词片段再决定。 */
export function BilibiliSongCandidates({ track, disabled, onBusyChange, onConfirmed }: Props) {
  const [candidates, setCandidates] = useState<TrackMatchResult[]>([])
  const [loading, setLoading] = useState(true)
  const [choosing, setChoosing] = useState(false)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [previews, setPreviews] = useState<Record<string, LyricPreview>>({})
  const [lyricSong, setLyricSong] = useState<Track | undefined>(undefined)
  const request = useRef<AbortController | undefined>(undefined)
  const identity = bilibiliIdentityKey(track)

  useEffect(() => {
    const controller = new AbortController()
    request.current = controller
    setCandidates([])
    setExpanded(null)
    setPreviews({})
    setLoading(true)
    setChoosing(false)
    setError('')
    setLyricSong(undefined)
    void useBilibiliCoverStore.getState().querySongCandidates(track, retry > 0)
      .then(found => {
        if (controller.signal.aborted) return
        setCandidates(found.slice(0, 3))
        // 自动取词已按某首候选取到歌词时标出来；查不到不影响确认。
        if (found.length) void useBilibiliCoverStore.getState().currentLyricIdentity(track, controller.signal)
          .then(song => { if (!controller.signal.aborted) setLyricSong(song) }, () => {})
      })
      .catch(() => { if (!controller.signal.aborted) setError('歌曲识别失败，请重试') })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => {
      controller.abort()
      onBusyChange(false)
    }
  }, [identity, retry])

  const togglePreview = (candidate: Track) => {
    const controller = request.current
    const key = candidateKey(candidate)
    if (!controller || controller.signal.aborted) return
    if (expanded === key) { setExpanded(null); return }
    setExpanded(key)
    const cached = previews[key]
    if (cached && cached.status !== 'error') return
    setPreviews(state => ({ ...state, [key]: { status: 'loading' } }))
    void fetchCandidateLyrics(candidate, usePlayerStore.getState().position, controller.signal)
      .then(lines => { if (!controller.signal.aborted) setPreviews(state => ({ ...state, [key]: { status: 'ready', lines } })) })
      .catch(() => { if (!controller.signal.aborted) setPreviews(state => ({ ...state, [key]: { status: 'error' } })) })
  }

  const confirm = async (candidate: Track) => {
    const controller = request.current
    if (!controller || controller.signal.aborted || disabled || choosing) return
    setChoosing(true)
    setError('')
    onBusyChange(true)
    try {
      await useBilibiliCoverStore.getState().confirmSongCandidate(track, candidate)
      if (controller.signal.aborted) return
      await onConfirmed()
      if (!controller.signal.aborted) setCandidates([])
    } catch {
      if (!controller.signal.aborted) setError('未能更新歌曲，请重新查找后再试')
    } finally {
      if (!controller.signal.aborted) {
        setChoosing(false)
        onBusyChange(false)
      }
    }
  }

  if (!loading && !error && !candidates.length) return null
  return <section className={styles.songCandidates} aria-label="确认视频对应歌曲" aria-busy={loading || choosing}>
    <div className={styles.songCandidatesHeading}>
      <h3>确认歌曲</h3>
      {loading ? <p role="status">正在识别歌曲…</p> : <p>选择视频对应的歌曲，更新歌名、封面和歌词。</p>}
    </div>
    {candidates.map(({ track: candidate, score }) => {
      const key = candidateKey(candidate)
      const open = expanded === key
      const preview = previews[key]
      const current = !!lyricSong && (candidateKey(lyricSong) === key || recordingKey(lyricSong) === recordingKey(candidate))
      return <div className={styles.songCandidateItem} key={key}>
        <div className={styles.songCandidate}>
          <button type="button" className={styles.songCandidateToggle} aria-expanded={open} aria-controls={`song-lyrics-${key}`}
            title={open ? '收起歌词' : '预览歌词'} disabled={loading || choosing} onClick={() => togglePreview(candidate)}>
            <span className={styles.songCandidateCover}>{candidate.cover && <img src={sizedImage(candidate.cover, 76)} alt="" loading="lazy" onError={event => { event.currentTarget.style.visibility = 'hidden' }} />}</span>
            <span className={styles.songCandidateInfo}>
              <span className={styles.songCandidateTitle}>
                <strong>{candidate.name}</strong>
                {current && <small className={styles.songCandidateCurrent} title="当前歌词按这首歌取得，可改选其他歌曲">当前歌词</small>}
              </span>
              <span>{candidate.artist}{candidate.album ? ` · ${candidate.album}` : ''}</span>
            </span>
            <svg className={styles.songCandidateChevron} viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
          </button>
          <span className={styles.songCandidateScore} data-tip="匹配分用于比较候选，不代表识别正确率">{score} 分</span>
          <button type="button" className={styles.ghost} data-icon="check" data-busy={choosing || undefined} aria-label={`使用此歌曲：${candidate.name} · ${candidate.artist}`} disabled={disabled || choosing || loading} onClick={() => void confirm(candidate)}>{choosing ? '更新中…' : '使用此歌曲'}</button>
        </div>
        <div id={`song-lyrics-${key}`} className={styles.hitDrawer} data-open={open} aria-hidden={!open}>
          <div className={styles.hitDrawerInner}>
            <div className={styles.songCandidateLyrics} aria-live="polite">
              {!preview || preview.status === 'loading' ? <p className={styles.songCandidateLyricsHint} role="status">正在获取歌词…</p>
                : preview.status === 'error' ? <p className={styles.songCandidateLyricsHint}>歌词获取失败，收起后再点开可重试</p>
                : preview.lines.length ? preview.lines.map((line, index) => <p key={`${line.time}:${index}`}>{line.text}{line.translation && <span>{line.translation}</span>}</p>)
                : <p className={styles.songCandidateLyricsHint}>这首歌没有收录歌词</p>}
            </div>
          </div>
        </div>
      </div>
    })}
    {error && <div className={styles.songCandidateError}><p role="alert">{error}</p><button type="button" className={styles.ghost} data-size="sm" data-icon="refresh" disabled={disabled || choosing} onClick={() => setRetry(value => value + 1)}>重新查找</button></div>}
  </section>
}
