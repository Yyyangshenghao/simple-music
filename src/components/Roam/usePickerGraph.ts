import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { artistNameKey } from '../../lib/artist-affinity'
import { chooseRelated, relatedArtists, resolveArtist } from '../../lib/artist-discovery'
import { spiralSpot } from '../../lib/artist-graph-sim'
import { addRoots, artistKey, deselect, EMPTY_GRAPH, growFrom, select, type PickerGraph } from '../../lib/artist-picker-graph'
import { MAX_ARTISTS, useRoamStore } from '../../stores/roam'
import type { ArtistInfo } from '../../types/domain'
import type { ArtistField } from './artist-field'

/** 每次长出的人数。 */
const GROW_COUNT = 5
/** 借来的名字未必都能在目标平台找到，多挑几位备用。 */
const SPARE = 3
/** 画布上已有、同样相关的歌手最多补几条连线。 */
const CROSS_LINKS = 2
const OPENING_ROOM = 14

/** 选歌手画布的结构与推荐：谁在画布上、选了谁、点选后长出谁。确认前不写入 store。 */
export function usePickerGraph(initialSelected: ArtistInfo[], field: RefObject<ArtistField | null>) {
  const suggestions = useRoamStore(state => state.suggestions)
  const ready = useRoamStore(state => state.suggestionsLoaded)
  const [graph, setGraph] = useState<PickerGraph>(EMPTY_GRAPH)
  const [expanding, setExpanding] = useState<ReadonlySet<string>>(new Set())
  const latest = useRef(graph)
  const related = useRef(new Map<string, Set<string>>())
  const mounted = useRef(true)
  const seeded = useRef(false)

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  // 先让运动层记下新节点的位置，React 挂载头像时就能直接落在正确的地方。
  const commit = useCallback((next: PickerGraph, spots?: Map<string, { x: number; y: number }>) => {
    latest.current = next
    field.current?.sync(next, spots)
    setGraph(next)
  }, [field])

  useEffect(() => {
    if (seeded.current || !ready) return
    seeded.current = true
    const names = new Set([...initialSelected, ...latest.current.nodes.map(node => node.artist)].map(artist => artistNameKey(artist.name)))
    const opening = suggestions.filter(artist => !names.has(artistNameKey(artist.name)))
    const roots = [...initialSelected, ...opening.slice(0, Math.max(6, OPENING_ROOM - initialSelected.length))]
    commit(
      addRoots(latest.current, roots, initialSelected.map(artistKey)),
      new Map(roots.map((artist, index) => [artistKey(artist), spiralSpot(index, field.current?.spread)])),
    )
    field.current?.overview()
    // 只在开场歌手就绪时铺一次，之后的变化不重铺。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready])

  const expand = useCallback(async (id: string, artist: ArtistInfo) => {
    if (artist.source === 'local') return
    const source = artist.source
    setExpanding(current => new Set(current).add(id))
    const chosen = () => mounted.current && latest.current.selected.includes(id)
    try {
      const list = await relatedArtists(artist)
      if (!chosen()) return
      related.current.set(id, new Set(list.map(item => artistNameKey(item.name))))
      const present = () => new Map(latest.current.nodes.map(node => [artistNameKey(node.artist.name), node.id]))
      const before = present()
      const liked = useRoamStore.getState().suggestions.map(item => artistNameKey(item.name))
      const picks = chooseRelated({
        related: list,
        overlap: key => latest.current.selected.filter(other => other !== id && related.current.get(other)?.has(key)).length,
        affinity: key => { const rank = liked.indexOf(key); return rank < 0 ? 0 : 1 - rank / liked.length },
        onCanvas: key => before.has(key),
      }, GROW_COUNT + SPARE)
      const found = (await Promise.all(picks.map(item => resolveArtist(item, source).catch(() => null)))).filter((item): item is ArtistInfo => !!item)
      if (!chosen()) return
      // 等待期间别处可能已长出同一位歌手，按最新画布再去一次重。
      const now = present()
      const fresh = found.filter(item => !now.has(artistNameKey(item.name))).slice(0, GROW_COUNT)
      const shared = list.slice(0, 10).flatMap(item => now.get(artistNameKey(item.name)) ?? []).slice(0, CROSS_LINKS)
      if (!fresh.length && !shared.length) return
      commit(growFrom(latest.current, id, fresh, shared))
      field.current?.widen(id, fresh.map(artistKey))
    } catch {
      /* 找不到相近歌手不影响选择本身。 */
    } finally {
      if (mounted.current) setExpanding(current => { const next = new Set(current); next.delete(id); return next })
    }
  }, [commit, field])

  /** 返回这次操作是否新选中了歌手。 */
  const toggle = useCallback((id: string): boolean => {
    const current = latest.current
    if (current.selected.includes(id)) {
      related.current.delete(id)
      commit(deselect(current, id).graph)
      return false
    }
    const node = current.nodes.find(item => item.id === id)
    if (!node || current.selected.length >= MAX_ARTISTS) return false
    commit(select(current, id))
    field.current?.pulse(id)
    field.current?.focus(id)
    void expand(id, node.artist)
    return true
  }, [commit, expand, field])

  /** 搜索选中：画布上没有就放到镜头中央。返回歌手 id。 */
  const place = useCallback((artist: ArtistInfo): string => {
    const id = artistKey(artist)
    if (!latest.current.nodes.some(node => node.id === id)) {
      const spot = field.current?.center() ?? { x: 0, y: 0 }
      commit(addRoots(latest.current, [artist]), new Map([[id, spot]]))
    }
    return id
  }, [commit, field])

  return { graph, latest, ready, expanding, toggle, place }
}
