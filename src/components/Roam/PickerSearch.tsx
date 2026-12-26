import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { usePageTransition } from '../../hooks/useMotion'
import { artistNameKey } from '../../lib/artist-affinity'
import { withAvatar } from '../../lib/artist-discovery'
import { artistKey } from '../../lib/artist-picker-graph'
import { sizedImage } from '../../lib/image-size'
import { CoverImage } from '../ui/CoverImage'
import { providerFor } from '../../providers/registry'
import type { ProviderId } from '../../providers/types'
import type { ArtistInfo } from '../../types/domain'
import { CheckIcon } from '../ui/CheckIcon'
import { CloseIcon } from '../ui/CloseIcon'
import { SourceBadge } from '../ui/SourceBadge'
import styles from './PickerSearch.module.css'

/** 名字完全一致的排前面，其余按各平台的顺序交错，不让一个平台占满列表。 */
function mergeResults(lists: ArtistInfo[][], keyword: string): ArtistInfo[] {
  const mixed = Array.from({ length: Math.max(0, ...lists.map(list => list.length)) }, (_, index) => lists.flatMap(list => list[index] ?? [])).flat()
  const wanted = artistNameKey(keyword)
  const exact = (artist: ArtistInfo) => artistNameKey(artist.name) === wanted ? 0 : 1
  const seen = new Set<string>()
  return mixed.filter(artist => !seen.has(artistKey(artist)) && !!seen.add(artistKey(artist))).sort((a, b) => exact(a) - exact(b)).slice(0, 12)
}

interface PickerSearchProps {
  sources: ProviderId[]
  selected: string[]
  full: boolean
  onPick(artist: ArtistInfo): void
}

export function PickerSearch({ sources, selected, full, onPick }: PickerSearchProps) {
  const pageTransition = usePageTransition()
  const [keyword, setKeyword] = useState('')
  const [results, setResults] = useState<ArtistInfo[] | null>(null)
  const [active, setActive] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)
  const query = keyword.trim()
  const signature = sources.join(',')

  useEffect(() => {
    setResults(null)
    setActive(0)
    if (!query) return
    let cancelled = false
    const timer = setTimeout(async () => {
      const settled = await Promise.allSettled(sources.map(source => providerFor(source).catalog.searchArtists(query)))
      if (cancelled) return
      const found = mergeResults(settled.map(result => result.status === 'fulfilled' ? result.value : []), query)
      setResults(found)
      // 头像随后补上，不耽误结果先出来。
      if (found.every(artist => artist.avatar)) return
      const complete = await Promise.all(found.map(withAvatar))
      if (!cancelled) setResults(complete)
    }, 220)
    return () => { cancelled = true; clearTimeout(timer) }
    // sources 由 signature 代表。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, signature])

  useEffect(() => {
    listRef.current?.querySelector('[data-active]')?.scrollIntoView({ block: 'nearest' })
  }, [active])

  function pick(artist: ArtistInfo | undefined) {
    if (!artist || (full && !selected.includes(artistKey(artist)))) return
    onPick(artist)
    setKeyword('')
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape' && keyword) {
      event.stopPropagation()
      setKeyword('')
    } else if (event.key === 'Enter') {
      event.preventDefault()
      pick(results?.[active])
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && results?.length) {
      event.preventDefault()
      setActive(index => (index + (event.key === 'ArrowDown' ? 1 : results.length - 1)) % results.length)
    }
  }

  return (
    <div className={styles.search}>
      <label data-lg="" className={`${styles.field} no-drag`}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></svg>
        <input
          value={keyword}
          onChange={event => setKeyword(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder="搜索歌手"
          aria-label="搜索歌手"
          role="combobox"
          aria-expanded={!!query}
          aria-controls="picker-search-results"
          aria-activedescendant={results?.length ? `picker-result-${active}` : undefined}
        />
        {keyword && <button type="button" className={styles.clear} onClick={() => setKeyword('')} aria-label="清空搜索"><CloseIcon size={11} /></button>}
      </label>
      <AnimatePresence>
        {query && (
          <motion.div
            data-lg=""
            ref={listRef}
            id="picker-search-results"
            role="listbox"
            aria-label="歌手搜索结果"
            className={styles.results}
            initial={{ opacity: 0, y: -8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={pageTransition({ duration: 0.18, ease: [0.22, 1, 0.36, 1] })}
          >
            {!results && <p className={styles.note}>搜索中…</p>}
            {results?.length === 0 && <p className={styles.note}>没有找到这位歌手</p>}
            {results?.map((artist, index) => {
              const chosen = selected.includes(artistKey(artist))
              return (
                <button
                  key={artistKey(artist)}
                  id={`picker-result-${index}`}
                  type="button"
                  role="option"
                  aria-selected={chosen}
                  data-active={index === active || undefined}
                  disabled={full && !chosen}
                  className={`${styles.row} no-drag`}
                  onPointerMove={() => setActive(index)}
                  onClick={() => pick(artist)}
                >
                  <span className={styles.avatar}>
                    {artist.name.slice(0, 1)}
                    {artist.avatar && <CoverImage src={sizedImage(artist.avatar, 72)} alt="" decoding="async" draggable={false} />}
                  </span>
                  <span className={styles.name}>{artist.name}</span>
                  {chosen && <CheckIcon size={13} />}
                  <SourceBadge source={artist.source} compact displayMode="always" />
                </button>
              )
            })}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
