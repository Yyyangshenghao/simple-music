import { useLayoutEffect, useRef, useState } from 'react'
import { usePreciseLineIndex } from '../../hooks/usePreciseLineIndex'
import { shuangeTrackKey } from '../../lib/shuange-deck'
import { useLyricsStore } from '../../stores/lyrics'
import { useSettingsStore } from '../../stores/settings'
import { useShuangeStore } from '../../stores/shuange'
import type { Track, WordLyricLine } from '../../types/domain'
import styles from './ShuangeLyrics.module.css'

const NO_WORDS: WordLyricLine[] = []

/** 多行歌词：当前句放大，前后句按距离淡出；点一句就从那里开始听。 */
export function ShuangeLyrics({ track }: { track: Track }) {
  const key = shuangeTrackKey(track)
  const matches = useLyricsStore(state => state.trackKey === key)
  const loading = useLyricsStore(state => state.loading)
  const instrumental = useLyricsStore(state => state.instrumental)
  const lines = useLyricsStore(state => state.lines)
  const translation = useLyricsStore(state => state.translation)
  const showTranslation = useSettingsStore(state => state.lyricsShowTranslation)
  const switching = useShuangeStore(state => state.loading)
  if (!matches || (loading && !lines.length) || (switching && !lines.length)) return <div className={styles.viewport} />
  if (!lines.length) return <div className={styles.viewport}><p className={styles.empty}>{instrumental ? '纯音乐' : '暂无歌词'}</p></div>
  return <LyricLines key={key} lines={lines} translation={showTranslation ? translation : null} />
}

function LyricLines({ lines, translation }: { lines: { time: number; text: string }[]; translation: { text: string }[] | null }) {
  const fallback = useLyricsStore(state => state.currentIndex)
  const active = usePreciseLineIndex(lines, NO_WORDS, fallback)
  const viewport = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLOListElement>(null)
  const [ready, setReady] = useState(false)

  useLayoutEffect(() => {
    const box = viewport.current
    const items = list.current
    if (!box || !items) return
    const place = () => {
      // 上一句完整留在最上面，当前句紧随其后，余下空间都给后面的歌词。
      const line = items.children[Math.max(0, active - 1)] as HTMLElement | undefined
      if (line) items.style.transform = `translate3d(0, ${-line.offsetTop}px, 0)`
    }
    place()
    // 首次直接就位，之后换句才滑动。
    const frame = requestAnimationFrame(() => setReady(true))
    const observer = new ResizeObserver(place)
    observer.observe(box)
    observer.observe(items)
    return () => { cancelAnimationFrame(frame); observer.disconnect() }
  }, [active, lines, translation])

  return (
    <div ref={viewport} className={styles.viewport}>
      <ol ref={list} className={styles.lines} data-ready={ready || undefined}>
        {lines.map((line, i) => {
          const distance = i - active
          return (
            <li key={i} data-active={distance === 0 || undefined} data-near={distance < 0 ? Math.max(-3, distance) : Math.min(6, distance)}>
              {line.text.trim() && <button type="button" className="no-drag" tabIndex={-1} onClick={() => useShuangeStore.getState().seekTo(line.time)}>
                {line.text}
                {translation?.[i]?.text && <small>{translation[i].text}</small>}
              </button>}
            </li>
          )
        })}
      </ol>
    </div>
  )
}
