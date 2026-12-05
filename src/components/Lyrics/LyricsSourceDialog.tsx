import { useEffect, useRef, useState } from 'react'
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput'
import { useBilibiliTrackDisplay } from '../../hooks/useBilibiliTrackDisplay'
import type { LyricPreviewLine } from '../../types/lyrics-source'
import { usePlayerStore } from '../../stores/player'
import { normalizeLyricsSourceOrder, useLyricsSourceStore } from '../../stores/lyrics-source'
import { useLyricsSourceDialogStore } from '../../stores/lyrics-source-dialog'
import { useNavigationStore } from '../../stores/navigation'
import { useToastStore } from '../../stores/toast'
import { LYRIC_HIT_ORIGINS, LYRIC_SEARCH_MAX_LENGTH, LYRIC_SOURCE_LABELS, normalizeLyricSearch, sameLyricSearch, type LyricHitOrigin, type LyricOrigin, type LyricSourceCandidate, type LyricSearchInput } from '../../types/lyrics-source'
import { formatDuration } from '../../lib/format-duration'
import type { Track } from '../../types/domain'
import { LyricOriginInline, LyricOriginRow } from './LyricOriginIcon'
import { BilibiliSongCandidates } from './BilibiliSongCandidates'
import styles from './LyricsSourceDialog.module.css'

const EMPTY_CANDIDATES: LyricSourceCandidate[] = []

const STATUS_LABELS = {
  idle: '尚未查询', loading: '查找中…', ready: '逐行', empty: '未收录', mismatch: '未找到同曲同版本',
  error: '连接失败', disabled: '已停用', login: '需登录', unavailable: '当前不可用',
}

/** 查过但没找到（含连接失败）的来源：在行右侧给重新查找图标。 */
const NOT_FOUND = new Set<LyricSourceCandidate['status']>(['empty', 'mismatch', 'error'])

/** 有搜索结果的来源本身可用：某条结果取不到词只说明这一条，不让整个来源变灰或挪到失效组。需登录、已停用等仍按来源失效处理。 */
const hitFailed = (candidate: LyricSourceCandidate) => !!candidate.hits?.length && NOT_FOUND.has(candidate.status)

function hitFailure(candidate: LyricSourceCandidate): string {
  const subject = candidate.hitId ? '这条结果' : '前几条结果'
  return subject + (candidate.status === 'mismatch' ? '与本曲时长不符' : candidate.status === 'error' ? '取词失败' : '没有歌词')
}

function candidateDescription(candidate: LyricSourceCandidate): string {
  const count = candidate.hits && candidate.hits.length > 1 ? `${candidate.hits.length} 条结果` : ''
  if (hitFailed(candidate)) return [hitFailure(candidate), count].filter(Boolean).join(' · ')
  if (candidate.status !== 'ready') return [candidate.message || STATUS_LABELS[candidate.status], candidate.status !== 'loading' && count].filter(Boolean).join(' · ')
  return [candidate.wordTimed ? '逐字' : '逐行', candidate.hasTranslation && '翻译', candidate.hasRomaji && '音译', count].filter(Boolean).join(' · ')
}

/** 收起时显示的结果条数：选中项排在后面时也一并露出。 */
const HIT_PREVIEW_COUNT = 3

/** 手动搜索时该来源的全部结果：点哪条就按哪首歌取词预览，「使用此歌词」用当前这条；结果多时其余收进可展开的抽屉。 */
function HitList({ candidate, disabled, onSelect }: { candidate: LyricSourceCandidate; disabled: boolean; onSelect: (hitId: string) => void }) {
  const [expanded, setExpanded] = useState(false)
  const hits = candidate.hits!
  const selectedIndex = hits.findIndex(hit => hit.id === candidate.hitId)
  const pinned = (index: number) => index < HIT_PREVIEW_COUNT || (!expanded && index === selectedIndex)
  const head = hits.filter((_, index) => pinned(index))
  const rest = hits.filter((_, index) => !pinned(index))
  const item = (hit: NonNullable<LyricSourceCandidate['hits']>[number], hidden = false) => {
    const current = hit.id === candidate.hitId
    return <button key={hit.id} type="button" role="radio" aria-checked={current} className={styles.hit} data-selected={current}
      data-busy={current && candidate.status === 'loading' || undefined} disabled={disabled} tabIndex={hidden ? -1 : undefined}
      title={[hit.name, hit.artist].filter(Boolean).join(' · ')}
      onClick={() => { if (!current || candidate.status !== 'ready') onSelect(hit.id) }}>
      <span className={styles.hitHead}><span>{hit.name}</span>{hit.durationMs ? <time>{formatDuration(hit.durationMs)}</time> : null}</span>
      <span className={styles.hitMeta}>{hit.artist || '未知歌手'}</span>
      {hit.snippet && <span className={styles.hitSnippet}>{hit.snippet}</span>}
    </button>
  }
  return <div className={styles.hits} role="radiogroup" aria-label={`${LYRIC_SOURCE_LABELS[candidate.origin]}搜索结果`}>
    {head.map(hit => item(hit))}
    {rest.length > 0 && <>
      <div className={styles.hitDrawer} data-open={expanded} aria-hidden={!expanded}>
        <div className={styles.hitDrawerInner}>{rest.map(hit => item(hit, !expanded))}</div>
      </div>
      <button type="button" className={styles.hitToggle} aria-expanded={expanded} disabled={disabled} onClick={() => setExpanded(!expanded)}>
        <span>{expanded ? '收起' : `展开其余 ${rest.length} 条`}</span>
        <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
      </button>
    </>}
  </div>
}

function openSettings(section: 'lyrics' | 'music') {
  useLyricsSourceDialogStore.getState().close()
  const navigation = useNavigationStore.getState()
  if (section === 'lyrics') navigation.requestSettingsLyrics()
  else navigation.requestSettingsMusic()
  navigation.navigateTo('settings')
}

/** 每次打开或切歌都创建独立草稿；关闭会取消尚未提交的选择。 */
export function LyricsSourceDialog() {
  const open = useLyricsSourceDialogStore((s) => s.open)
  const track = usePlayerStore((s) => s.currentTrack)
  useEffect(() => { if (open && !track) useLyricsSourceDialogStore.getState().close() }, [open, track])
  if (!open || !track) return null
  return <LyricsSourceSelection key={`${track.source}:${String(track.id)}`} track={track} />
}

export function LyricsSourceSelection({ track }: { track: Track }) {
  const display = useBilibiliTrackDisplay(track)
  const name = display?.name ?? track.name
  const artist = display?.artist ?? track.artist
  const trackKey = `${track.source}:${String(track.id)}`
  const token = useRef(crypto.randomUUID()).current
  const dialog = useRef<HTMLDialogElement>(null)
  const active = useRef(true)
  const searchSequence = useRef(0)
  const [activeSearch, setActiveSearch] = useState<LyricSearchInput | null>(null)
  const candidates = useLyricsSourceStore((s) => s.candidateTrackKey === trackKey && s.candidateToken === token
    && sameLyricSearch(s.candidateSearch, activeSearch) ? s.candidates : EMPTY_CANDIDATES)
  const appliedOrigin = useLyricsSourceStore((s) => s.appliedOrigin)
  const requestedOrigin = useLyricsSourceStore((s) => s.requestedOrigin)
  const remembered = useLyricsSourceStore((s) => s.remembered[trackKey])
  const defaultSource = useLyricsSourceStore((s) => s.defaultSource)
  const appliedPreference = useLyricsSourceStore((s) => s.appliedPreference)
  const fallbackReason = useLyricsSourceStore((s) => s.fallbackReason)
  const sourceOrder = useLyricsSourceStore((s) => s.sourceOrder)
  // 记下每个来源最近一次查完的状态：重新查找时状态短暂变为查找中，仍按上次结果排位，列表不跳动。
  const settled = useRef(new Map<LyricOrigin, LyricSourceCandidate['status']>()).current
  const autoActive = requestedOrigin === 'auto'
  const [selected, setSelected] = useState<LyricOrigin | 'auto'>(requestedOrigin)
  const [remember, setRemember] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [showSearch, setShowSearch] = useState(false)
  const [searchMode, setSearchMode] = useState<'song' | 'lyric'>(remembered?.search?.mode === 'lyric' ? 'lyric' : 'song')
  const [searchName, setSearchName] = useState(remembered?.search?.mode === 'lyric' ? '' : remembered?.search?.name ?? '')
  const [searchArtist, setSearchArtist] = useState(remembered?.search?.artist ?? '')
  const [searchLyric, setSearchLyric] = useState(remembered?.search?.mode === 'lyric' ? remembered.search.name : '')
  const searchInput = normalizeLyricSearch(searchMode === 'lyric' ? { name: searchLyric, artist: '', mode: 'lyric' } : { name: searchName, artist: searchArtist })
  const searchChanged = !!activeSearch && !sameLyricSearch(searchInput, activeSearch)
  const querying = !error && !!activeSearch && (!candidates.length || candidates.some(candidate => candidate.status === 'loading'))
  const selectedCandidate = candidates.find((candidate) => candidate.origin === (selected === 'auto' ? activeSearch ? null : appliedOrigin : selected))
  const savedSelection = selected !== 'auto' && remembered?.origin === selected
  const sameSelection = selected === requestedOrigin && (selected === 'auto' || selected === appliedOrigin)
  const defaultChanged = selected === 'auto' && defaultSource !== appliedPreference
  const canApply = !busy && (selected === 'auto'
    ? requestedOrigin !== 'auto' || !!remembered || defaultChanged
    : !searchChanged && selectedCandidate?.status === 'ready' && (!!activeSearch || !sameSelection || (remember && !savedSelection)))
  for (const candidate of candidates) {
    if (candidate.status !== 'loading' && candidate.status !== 'idle') settled.set(candidate.origin, hitFailed(candidate) ? 'ready' : candidate.status)
  }
  const invalid = (origin: LyricOrigin) => { const status = settled.get(origin); return !!status && status !== 'ready' }
  // 可用的在前、失效的（未找到、需登录、已停用等）在后，两组内各按设置里的歌词来源顺序；本地歌词不在顺序里，组内最前。
  const order: readonly LyricOrigin[] = normalizeLyricsSourceOrder(sourceOrder)
  const sortedCandidates = candidates.map((candidate, index) => ({ candidate, index }))
    .sort((a, b) => Number(invalid(a.candidate.origin)) - Number(invalid(b.candidate.origin))
      || order.indexOf(a.candidate.origin) - order.indexOf(b.candidate.origin) || a.index - b.index)
    .map(({ candidate }) => candidate)
  const close = () => {
    active.current = false
    useLyricsSourceStore.getState().cancelSelection(token)
    useLyricsSourceDialogStore.getState().close()
  }

  useEffect(() => {
    active.current = true
    const element = dialog.current
    element?.showModal()
    void useLyricsSourceStore.getState().queryCandidates(trackKey, token).catch(() => {
      if (active.current) setError('来源查询失败，请重试')
    })
    return () => {
      active.current = false
      useLyricsSourceStore.getState().cancelSelection(token)
      if (element?.open) element.close()
    }
  }, [trackKey, token])

  useEffect(() => {
    if (typeof window === 'undefined') return
    // 全局快捷键层会对 Esc 调用 preventDefault，原生 cancel 不再触发；与其他浮层一样在捕获阶段处理。
    // 先打开的下拉由快捷键层优先收起，不会到这里。preventDefault 避免输入框里的原生 cancel 再关一次。
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
      event.preventDefault()
      close()
    }
    window.addEventListener('keydown', escape, true)
    return () => window.removeEventListener('keydown', escape, true)
  }, []) // close 只读 ref 与 store，挂载期间不变。

  const selectHit = (origin: LyricHitOrigin, hitId: string) => {
    setSelected(origin)
    setError('')
    void useLyricsSourceStore.getState().selectHit(trackKey, token, origin, hitId).catch(() => {
      if (active.current) setError('无法预览这条结果，请重新搜索')
    })
  }
  const query = (origin?: LyricOrigin) => {
    void useLyricsSourceStore.getState().queryCandidates(trackKey, token, origin).catch(() => {
      if (active.current) setError('来源查询失败，请重试')
    })
  }
  const search = (input: LyricSearchInput | null) => {
    const sequence = ++searchSequence.current
    setError('')
    settled.clear()
    setActiveSearch(input)
    void useLyricsSourceStore.getState().queryCandidates(trackKey, token, undefined, input).catch(() => {
      if (active.current && searchSequence.current === sequence) setError('歌词搜索失败，请重试')
    })
  }
  const apply = async () => {
    if (!canApply) return
    setBusy(true)
    setError('')
    try {
      const result = await useLyricsSourceStore.getState().chooseSource(trackKey, token, selected, remember)
      if (!active.current) return
      let message = selected === 'auto' ? '已恢复自动选择' : remember
        ? result.saved ? '已切换，下次仍使用此来源' : '已切换，但未能记住选择，请重试保存'
        : '已切换，仅本次使用'
      if (result.offsetReset) message += '；歌词同步偏移已归零'
      close()
      useToastStore.getState().show(message)
    } catch {
      if (active.current) setError('切换失败，仍使用原歌词。请重试。')
    } finally {
      if (active.current) setBusy(false)
    }
  }
  const applyLabel = busy ? '正在切换…' : selected === 'auto'
    ? defaultChanged && requestedOrigin === 'auto' && !remembered ? '应用当前默认规则' : '恢复自动选择'
    : sameSelection && !activeSearch ? '保存选择' : '使用此歌词'

  return (
    <dialog ref={dialog} data-copyable-text data-lg="" className={`${styles.dialog} no-drag`} data-astryx-theme="neutral" aria-labelledby="lyrics-source-title" aria-busy={busy}
      onCancel={(event) => { event.preventDefault(); close() }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return
        const rect = event.currentTarget.getBoundingClientRect()
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close()
      }}>
      <header className={styles.header}>
        <div className={styles.heading}>
          <h2 id="lyrics-source-title">选择歌词</h2>
          <p title={`${name} · ${artist}`}>{name} · {artist || '未知歌手'}</p>
          {display?.caption && <p className={styles.originalTitle} title={display.caption}>{display.caption}</p>}
        </div>
        <button type="button" className={styles.close} aria-label="关闭歌词选择" onClick={close}>
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
        </button>
      </header>
      {remembered && fallbackReason && <p className={styles.notice} role="status">{fallbackReason}。{appliedOrigin ? `当前使用${LYRIC_SOURCE_LABELS[appliedOrigin]}` : '暂无可用歌词'}</p>}
      <div className={styles.searchPanel}>
        <button type="button" className={styles.ghost} data-size="sm" data-icon="search" aria-expanded={showSearch} aria-controls="lyrics-manual-search"
          disabled={busy} onClick={() => setShowSearch(!showSearch)}>手动搜索</button>
        {activeSearch && !showSearch && <span className={styles.hint}>{activeSearch.mode === 'lyric' ? `歌词：${activeSearch.name}` : [activeSearch.name, activeSearch.artist].filter(Boolean).join(' · ')}</span>}
        {showSearch && <form id="lyrics-manual-search" className={styles.searchForm} aria-label="手动搜索歌词" onSubmit={event => {
          event.preventDefault()
          if (!busy && searchInput) search(searchInput)
        }}>
          <div className={styles.searchModes} role="radiogroup" aria-label="搜索方式">
            {(['song', 'lyric'] as const).map(mode => <button key={mode} type="button" role="radio" aria-checked={searchMode === mode}
              data-selected={searchMode === mode} disabled={busy} onClick={() => setSearchMode(mode)}>{mode === 'song' ? '按歌名' : '按歌词'}</button>)}
          </div>
          {searchMode === 'lyric'
            ? <label className={styles.lyricField}>歌词片段<input value={searchLyric} maxLength={LYRIC_SEARCH_MAX_LENGTH} required disabled={busy}
              placeholder="输入记得的一句歌词，仅网易云、QQ 音乐支持" onChange={event => setSearchLyric(event.target.value)} /></label>
            : <>
              <label>歌名<input value={searchName} maxLength={LYRIC_SEARCH_MAX_LENGTH} required disabled={busy} onChange={event => setSearchName(event.target.value)} /></label>
              <label>歌手<input value={searchArtist} maxLength={LYRIC_SEARCH_MAX_LENGTH} placeholder="可留空" disabled={busy} onChange={event => setSearchArtist(event.target.value)} /></label>
            </>}
          <button type="submit" className={styles.ghost} data-icon="search" data-busy={querying && !searchChanged || undefined} disabled={busy || !searchInput || (querying && !searchChanged)}>{querying && !searchChanged ? '搜索中…' : '搜索歌词'}</button>
          {activeSearch && <button type="button" className={styles.ghost} data-size="sm" data-icon="back" disabled={busy} onClick={() => search(null)}>按原曲查找</button>}
        </form>}
      </div>
      <div className={styles.body}>
        {track.source === 'bilibili' && <BilibiliSongCandidates track={track} disabled={busy} onBusyChange={setBusy} onConfirmed={async () => {
          if (!active.current) return
          ++searchSequence.current
          settled.clear()
          setActiveSearch(null)
          setSearchName('')
          setSearchArtist('')
          setSearchLyric('')
          setSelected('auto')
          setError('')
          await useLyricsSourceStore.getState().queryCandidates(trackKey, token, undefined, null)
          if (active.current) useToastStore.getState().show('已确认歌曲，歌名、封面和歌词按此歌曲匹配')
        }} />}
        <div className={styles.sources} role="radiogroup" aria-label="歌词来源" data-glide-list>
          <button type="button" role="radio" aria-checked={selected === 'auto'} className={styles.source} data-glide-item data-selected={selected === 'auto'} disabled={busy} onClick={() => { setSelected('auto'); setError('') }}>
            <LyricOriginRow origin="auto">
              <span className={styles.sourceHead}><span>自动选择</span>{autoActive && <small>使用中</small>}</span>
              {/* 自动选择生效时直接写出它为本曲选中的来源，「使用中」只挂在自动选择上 */}
              <span className={styles.sourceHint}>{autoActive
                ? appliedOrigin ? <>已选用 <LyricOriginInline origin={appliedOrigin}>{LYRIC_SOURCE_LABELS[appliedOrigin]}</LyricOriginInline></> : '本曲未找到可用歌词'
                : defaultSource === 'auto' ? '按默认规则选择' : `优先${LYRIC_SOURCE_LABELS[defaultSource]}`}</span>
            </LyricOriginRow>
          </button>
          {sortedCandidates.map((candidate) => { const usable = hitFailed(candidate) || candidate.status === 'ready' || candidate.status === 'loading' || candidate.status === 'idle'
            return <div className={styles.sourceItem} key={candidate.origin}>
            <button type="button" role="radio" aria-checked={selected === candidate.origin} className={styles.source} data-glide-item data-selected={selected === candidate.origin} data-available={usable} disabled={busy} onClick={() => {
              setSelected(candidate.origin)
              setError('')
              if (candidate.status === 'ready' || candidate.status === 'idle') query(candidate.origin)
            }}>
              <LyricOriginRow origin={candidate.origin} dim={!usable}>
                <span className={styles.sourceHead}><span>{LYRIC_SOURCE_LABELS[candidate.origin]}</span><span className={styles.badges}>
                  {!autoActive && appliedOrigin === candidate.origin && <small>使用中</small>}{remembered?.origin === candidate.origin && <small>已记住</small>}
                </span></span>
                <span className={styles.sourceHint}>{candidateDescription(candidate)}</span>
              </LyricOriginRow>
            </button>
            {NOT_FOUND.has(settled.get(candidate.origin)!) && (NOT_FOUND.has(candidate.status) || candidate.status === 'loading') && <button type="button" className={styles.retry}
              aria-label={`重新查找${LYRIC_SOURCE_LABELS[candidate.origin]}`} title="重新查找" data-busy={candidate.status === 'loading' || undefined}
              disabled={busy || candidate.status === 'loading'} onClick={() => { setSelected(candidate.origin); setError(''); query(candidate.origin) }}>
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" /></svg>
            </button>}
            {selected === candidate.origin && !!candidate.hits?.length && LYRIC_HIT_ORIGINS.includes(candidate.origin as LyricHitOrigin)
              && <HitList candidate={candidate} disabled={busy} onSelect={hitId => selectHit(candidate.origin as LyricHitOrigin, hitId)} />}
            {selected === candidate.origin && (candidate.status === 'login' || (candidate.status === 'unavailable' && candidate.message === '需启用可匹配的平台')) && <button type="button" className={`${styles.ghost} ${styles.sourceAction}`} data-size="sm" data-icon="settings" onClick={() => openSettings('music')}>音源设置…</button>}
            {selected === candidate.origin && candidate.status === 'disabled' && <button type="button" className={`${styles.ghost} ${styles.sourceAction}`} data-size="sm" data-icon="settings" onClick={() => openSettings(candidate.origin === 'apple' && candidate.message !== '已在设置中关闭' ? 'music' : 'lyrics')}>前往启用…</button>}
          </div> })}
          {candidates.length === 0 && <>
            <p className={styles.sourceHint} role="status">{error ? '未能获取来源信息' : '正在查找歌词来源…'}</p>
            {error && <button type="button" className={`${styles.ghost} ${styles.sourceAction}`} data-size="sm" data-icon="refresh" onClick={() => { setError(''); if (activeSearch) search(activeSearch); else query() }}>重试查询</button>}
          </>}
        </div>
        <section className={styles.preview} aria-label="歌词预览" aria-live="polite">
          <h3>预览</h3>
          {selectedCandidate?.status === 'ready' ? <>
            <p className={styles.capabilities}>{candidateDescription(selectedCandidate)}</p>
            {activeSearch && <p className={styles.matchLabel}>{[selectedCandidate.matchedName ?? activeSearch.name, selectedCandidate.matchedArtist ?? activeSearch.artist].filter(Boolean).join(' · ')}</p>}
            <PreviewLines key={selectedCandidate.origin} lines={selectedCandidate.preview} />
            <details className={styles.details}><summary>歌曲与来源详情</summary>
              <p>{selectedCandidate.matchedName || name} · {selectedCandidate.matchedArtist || artist}</p>
              <p>正文：{LYRIC_SOURCE_LABELS[selectedCandidate.origin]}</p>
              {selectedCandidate.hasTranslation && <p>翻译：{LYRIC_SOURCE_LABELS[selectedCandidate.translationOrigin ?? selectedCandidate.origin]}</p>}
              {selectedCandidate.hasRomaji && <p>音译：{LYRIC_SOURCE_LABELS[selectedCandidate.romajiOrigin ?? selectedCandidate.origin]}</p>}
            </details>
          </> : <p className={styles.previewEmpty}>{selectedCandidate ? hitFailed(selectedCandidate) ? `${hitFailure(selectedCandidate)}，请在左侧点选其他结果预览。` : candidateDescription(selectedCandidate) : activeSearch ? '选择一个搜索到的来源预览歌词。' : '选择来源后可预览歌词，播放中的歌词保持不变。'}</p>}
          {track.source === 'local' && <p className={styles.capabilities}>本地歌词读取同名 .lrc 或文件内嵌的同步歌词；在线来源按文件标签匹配，只发送歌名、歌手与时长，不上传文件或路径</p>}
        </section>
      </div>
      <footer className={styles.footer}>
        <div className={styles.saveOptions}>
          {selected !== 'auto' && <CheckboxInput label="下次仍使用" size="sm" value={remember} isDisabled={busy} onChange={(checked) => setRemember(checked)} />}
          {selected !== 'auto' && !remember && remembered && <p className={styles.hint}>下次仍按已记住的{LYRIC_SOURCE_LABELS[remembered.origin]}</p>}
          <button className={styles.ghost} data-size="sm" data-icon="settings" type="button" onClick={() => openSettings('lyrics')}>默认选择设置…</button>
        </div>
        <div className={styles.applyArea}>{error && <p role="alert" className={styles.error}>{error}</p>}<button type="button" className={styles.primary} data-icon="check" data-busy={busy || undefined} disabled={!canApply} onClick={() => void apply()}>{applyLabel}</button></div>
      </footer>
    </dialog>
  )
}

/**
 * 预览按真实时间轴循环演示：逐字来源一个字一个字点亮，逐行来源整行同时亮起，一眼区分两者。
 * 时钟只写容器上的 --t（毫秒），点亮进度由 CSS 计算，不触发 React 重渲染。
 */
function PreviewLines({ lines }: { lines: LyricPreviewLine[] }) {
  const root = useRef<HTMLDivElement>(null)
  const start = lines[0]?.time ?? 0
  const last = lines[lines.length - 1]
  const cycle = last ? (last.time - start) * 1000 + (last.durationMs ?? 3000) + 1200 : 0
  useEffect(() => {
    const element = root.current
    if (!element || !cycle || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const origin = performance.now()
    let frame = requestAnimationFrame(function tick(now) {
      element.style.setProperty('--t', String((now - origin) % cycle))
      frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
  }, [cycle])
  return <div ref={root} className={styles.previewLines}>{lines.map((line, index) => {
    const offset = (line.time - start) * 1000
    return <div key={`${line.time}:${index}`} className={styles.line}>
      <time>{`${Math.floor(line.time / 60)}:${String(Math.floor(line.time % 60)).padStart(2, '0')}`}</time>
      <p>{line.words?.length
        ? line.words.map((word, wordIndex) => <span key={wordIndex} className={styles.fill}
          style={{ '--s': offset + word.startMs, '--w': Math.max(word.durationMs, 1) } as React.CSSProperties}>{word.text}</span>)
        : <span className={styles.fill} style={{ '--s': offset, '--w': 1 } as React.CSSProperties}>{line.text}</span>}</p>
      {line.translation && <span>{line.translation}</span>}{line.romaji && <span>{line.romaji}</span>}
    </div>
  })}</div>
}
