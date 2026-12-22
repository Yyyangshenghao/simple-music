import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { PROVIDER_IDS } from '../../providers/types'
import { useProviderStore } from '../../stores/providers'
import { providerAccountSession } from '../../lib/provider-account-session'
import { resolveAppPlaylistTracks, resolveBatchTracks } from '../../lib/batch-tracks'
import { AddToPlaylistDialog } from './AddToPlaylistDialog'
import { usePlaylistStore } from '../../stores/playlist'
import { useOfflineCacheStore } from '../../stores/offline-cache'
import { useToastStore } from '../../stores/toast'
import type { Playlist, Track } from '../../types/domain'
import { isCatalogUnavailable } from '../../lib/track-availability'
import { AnimatePresence } from 'motion/react'
import { anchorOf, placePopover } from '../../stores/track-actions'
import { SproutPanel } from '../ui/SproutPanel'
import styles from './BatchTrackActions.module.css'

/** 紧凑菜单末尾追加的集合级操作（刷新、改名等），不依赖歌曲是否已加载。 */
export interface ExtraMenuItem {
  key: string
  label: string
  icon: ReactNode
  disabled?: boolean
  danger?: boolean
  onSelect(): void
}

interface Props {
  tracks: Track[]
  collections?: Playlist[]
  label?: string
  compact?: boolean
  selectLabel?: string
  menuLabel?: string
  onSelect?(): void
  selection?: { total: number; onSelectAll(): void; onClear(): void; onExit(): void }
  onDone?(): void
  offline?: boolean
  onDelete?(signal: AbortSignal): Promise<void>
  onRemove?(signal: AbortSignal): Promise<void>
  onAddToQueue?(signal: AbortSignal): number | Promise<number>
  removeLabel?: string
  extraItems?: ExtraMenuItem[]
}

export function BatchTrackActions({ tracks, collections = [], label, compact = false, selectLabel = '多选歌曲', menuLabel = '更多操作', onSelect, selection, onDone, offline = false, onDelete, onRemove, onAddToQueue, removeLabel = '移出平台歌单', extraItems = [] }: Props) {
  const [open, setOpen] = useState(false)
  const menuId = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [choosingPlaylist, setChoosingPlaylist] = useState(false)
  const operation = useRef<AbortController | null>(null)
  const accountSignature = useProviderStore((state) => offline ? '' : PROVIDER_IDS.map((source) => `${state.byId[source].enabled}:${state.byId[source].auth}:${providerAccountSession(source)}`).join('|'))
  const signature = [...tracks, ...collections].map((item) => `${item.source}:${item.type}:${String(item.id)}`).join('|')
  const sourceSet = new Set([...tracks, ...collections].map((item) => item.source))
  const canSave = !offline && (sourceSet.size === 0 || [...sourceSet].every((item) => item === 'netease' || item === 'qq'))
  const count = tracks.length + collections.length
  const downloadTrackCount = new Set(tracks.filter(track => !isCatalogUnavailable(track)).map(track => `${track.source}:${String(track.id)}`)).size
  const downloadCountLabel = collections.length
    ? collections.every(collection => collection.trackCountKnown !== false && (collection.trackCount > 0 || collection.trackCountKnown === true))
      ? `约 ${downloadTrackCount + collections.reduce((total, collection) => total + collection.trackCount, 0)} 首`
      : '曲数待确认'
    : `${downloadTrackCount} 首`
  const downloadLabel = `${compact ? '全部下载' : '下载所选'}（${downloadCountLabel}）`
  // 弹窗副标题只说明「加什么」：单个歌单/专辑直接显示名称，其余给出数量。
  const playlistContextLabel = collections.length === 1 && !tracks.length
    ? collections[0].name
    : collections.length
      ? `${label ?? '所选项目'} · ${tracks.length ? `${tracks.length} 首歌曲、` : ''}${collections.length} 份歌单/专辑`
      : label ?? (selection ? '已选歌曲' : '当前列表')

  useEffect(() => {
    operation.current?.abort()
    setBusy(false)
    setOpen(false)
    setError('')
    setChoosingPlaylist(false)
    return () => { operation.current?.abort() }
  }, [signature, accountSignature])

  async function run(action: (signal: AbortSignal) => Promise<void>) {
    if (busy || !count) return
    operation.current?.abort()
    const controller = new AbortController()
    operation.current = controller
    setBusy(true)
    setError('')
    if (compact) closeMenu()
    try {
      await action(controller.signal)
    } catch (failure) {
      if (!controller.signal.aborted && !(failure instanceof Error && failure.name === 'AbortError')) {
        const message = failure instanceof Error ? failure.message : '操作失败，请重试'
        if (compact) useToastStore.getState().show(message)
        else setError(message)
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  function closeMenu() {
    setOpen(false)
    triggerRef.current?.focus()
  }

  // 菜单进顶层显示：页面边缘的渐隐遮罩会让页内玻璃模糊失效。位置跟随按钮，按钮滚出可视区就收起。
  useLayoutEffect(() => {
    const panel = panelRef.current
    if (!open || !panel) return
    if (!panel.matches(':popover-open')) panel.showPopover()
    const place = () => {
      if (!triggerRef.current) return
      const anchor = anchorOf(triggerRef.current)
      if (anchor.y + anchor.height < 0 || anchor.y > window.innerHeight) { setOpen(false); return }
      const { left, top } = placePopover({ ...anchor, x: anchor.x + anchor.width - panel.offsetWidth },
        { width: panel.offsetWidth, height: panel.offsetHeight }, { width: window.innerWidth, height: window.innerHeight })
      panel.style.left = `${left}px`
      panel.style.top = `${top}px`
    }
    place()
    const onScroll = (event: Event) => { if (!panel.contains(event.target as Node)) place() }
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', place)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    panelRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
    const onPointerDown = (event: globalThis.PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onFocus = (event: FocusEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeMenu() }
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('focusin', onFocus)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('focusin', onFocus)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  function onMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    event.stopPropagation()
    const items = Array.from(panelRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])
    if (!items.length) return
    const current = items.indexOf(document.activeElement as HTMLButtonElement)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
    items[next].focus()
  }

  const commands = <>
    <button type="button" role={compact ? 'menuitem' : undefined} disabled={busy || !count} onClick={() => { closeMenu(); setChoosingPlaylist(true) }}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5" /><path d="M12 7v10M7 12h10" strokeLinecap="round" /></svg>加入歌单
    </button>
    {selection && onRemove && <button type="button" className={styles.danger} disabled={busy || !count} onClick={() => void run(onRemove)}>{removeLabel}</button>}
    <button type="button" className={compact ? undefined : styles.primary} role={compact ? 'menuitem' : undefined} disabled={busy || !count} onClick={() => void run(async (signal) => {
      let added: number
      if (onAddToQueue) added = await onAddToQueue(signal)
      else {
        const resolved = offline ? tracks : await resolveBatchTracks(tracks, collections, signal)
        if (signal.aborted) return
        added = await usePlaylistStore.getState().addManyToQueue(resolved, offline)
      }
      if (signal.aborted) return
      useToastStore.getState().show(added ? `已追加 ${added} 首到播放队列` : '播放队列已包含所选歌曲')
      onDone?.()
    })}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M4 6h16M4 11h10M4 16h7m7-3v8m-4-4h8" strokeLinecap="round" /></svg>添加到播放队列</button>
    {canSave && <button type="button" role={compact ? 'menuitem' : undefined} disabled={busy || !count} onClick={() => void run(async (signal) => {
      const resolved = await resolveBatchTracks(tracks, collections, signal)
      if (signal.aborted) return
      if (!resolved.length) { useToastStore.getState().show('没有可下载的歌曲'); return }
      if ((compact || collections.length) && !window.confirm(`确认下载${compact ? label ?? '当前列表' : '所选项目'}中的全部 ${resolved.length} 首歌曲？`)) return
      const added = await useOfflineCacheStore.getState().saveMany(resolved, signal)
      if (signal.aborted) return
      useToastStore.getState().show(added ? `${added} 首已加入下载队列` : '所选歌曲已在下载队列中')
      onDone?.()
    })}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M12 3v12m-4-4 4 4 4-4M5 18v3h14v-3" strokeLinecap="round" strokeLinejoin="round" /></svg>{downloadLabel}</button>}
    {onDelete && <button type="button" className={styles.danger} disabled={busy || !count} onClick={() => void run(onDelete)}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7" strokeLinecap="round" strokeLinejoin="round" /></svg>批量删除
    </button>}
    {busy && <><span className={styles.processing} role="status">处理中…</span><button type="button" role={compact ? 'menuitem' : undefined} onClick={() => { operation.current?.abort(); setBusy(false); if (compact) closeMenu() }}>取消操作</button></>}
  </>

  const picker = choosingPlaylist && <AddToPlaylistDialog tracks={collections.length ? undefined : tracks} sources={[...sourceSet]} allowPlatform={!offline} contextLabel={playlistContextLabel}
    loadTracks={signal => resolveAppPlaylistTracks(tracks, collections, signal)} onDone={onDone} onClose={() => setChoosingPlaylist(false)} />

  if (compact) return (
    <div className={styles.compact} ref={rootRef}>
      <button ref={triggerRef} type="button" className={styles.more} aria-label={menuLabel} title={busy ? '处理中，可打开菜单取消' : menuLabel}
        aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} aria-busy={busy} disabled={!count && !extraItems.length}
        onClick={() => setOpen(value => !value)} onKeyDown={event => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); event.stopPropagation(); setOpen(true) }
        }}>
        {busy ? <span className={styles.spinner} aria-hidden="true" /> : <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></svg>}
      </button>
      <AnimatePresence>{open && <SproutPanel key="menu" popover="manual" anchor={() => triggerRef.current && anchorOf(triggerRef.current)} className={styles.menu} ref={panelRef} id={menuId} role="menu" aria-label={menuLabel} data-glide-list onKeyDown={onMenuKeyDown}>
        {label && <span className={styles.menuHeading}>{label}</span>}
        {commands}
        {onSelect && <button type="button" role="menuitem" disabled={busy || !count} className={styles.selectItem} onClick={() => { closeMenu(); onSelect() }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5" /><path d="m7 12 3 3 7-7" strokeLinecap="round" strokeLinejoin="round" /></svg>{selectLabel}
        </button>}
        {extraItems.map((item, index) => <button key={item.key} type="button" role="menuitem" disabled={item.disabled} className={[index === 0 && !onSelect ? styles.selectItem : '', item.danger ? styles.danger : ''].filter(Boolean).join(' ') || undefined} onClick={() => { closeMenu(); item.onSelect() }}>
          {item.icon}{item.label}
        </button>)}
      </SproutPanel>}</AnimatePresence>
      {picker}
    </div>
  )

  return (
    <div className={styles.actions} data-selecting={!!selection} role="region" aria-label={selection ? '多选操作' : '集合操作'}>
      <div data-lg="" className={styles.bar}>
        <div className={styles.identity}>
          {selection ? <><strong className={styles.count}>{count}</strong><div><span className={styles.label}>已选项目</span><span className={styles.hint} title="⌘/Ctrl+A 全选 · Esc 退出 · ⌘/Ctrl 框选反选">共 {selection.total} 项 · 拖动框选 / Shift 连选</span></div></> : <span className={styles.label}>{label ?? `${count} 项已选`}</span>}
        </div>
        {selection && <div className={styles.selectionTools}>
          <button type="button" disabled={busy || !selection.total} onClick={selection.onSelectAll}>全选</button>
          <button type="button" disabled={busy || !count} onClick={selection.onClear}>清空</button>
        </div>}
        <div className={styles.commands}>
          {commands}
        </div>
        {selection && <button type="button" className={styles.exit} aria-label="退出多选" title="退出多选（Esc）" onClick={selection.onExit}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" strokeLinecap="round" /></svg></button>}
      </div>
      {error && <p className={styles.error} role="alert">{error}</p>}
      {picker}
    </div>
  )
}
