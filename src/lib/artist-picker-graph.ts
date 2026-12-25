import type { ArtistInfo } from '../types/domain'

/** 选歌手画布的结构数据；位置由 ArtistField 持有，不进这里。 */
export interface PickerNode {
  id: string
  artist: ArtistInfo
  /** 头像半径（px）：越常听越大。 */
  radius: number
  /** 开场或搜索放上来的歌手，取消选择后仍留在画布。 */
  rooted: boolean
  parentId: string | null
  /** 同一批里的序号，决定依次弹出的先后。 */
  spawnIndex: number
}

export interface PickerLink { source: string; target: string }

export interface PickerGraph {
  nodes: PickerNode[]
  links: PickerLink[]
  selected: string[]
}

export const EMPTY_GRAPH: PickerGraph = { nodes: [], links: [], selected: [] }
export const CHILD_RADIUS = 36

export function artistKey(artist: Pick<ArtistInfo, 'source' | 'id'>): string {
  return `${artist.source}:${String(artist.id)}`
}

/** 开场歌手按常听程度从大到小。 */
export function rootRadius(rank: number, total: number): number {
  return Math.round(46 - 12 * (total > 1 ? rank / (total - 1) : 0))
}

export function addRoots(graph: PickerGraph, artists: ArtistInfo[], selected: string[] = []): PickerGraph {
  const known = new Set(graph.nodes.map(node => node.id))
  const fresh = artists.filter(artist => !known.has(artistKey(artist)) && !!known.add(artistKey(artist)))
  return {
    ...graph,
    nodes: [...graph.nodes, ...fresh.map((artist, index) => ({
      id: artistKey(artist), artist, radius: rootRadius(index, fresh.length), rooted: true, parentId: null, spawnIndex: index,
    }))],
    selected: [...new Set([...graph.selected, ...selected])],
  }
}

/** 从 parent 长出一批歌手；existing 是已在画布上、同样与 parent 有关的人，只补连线。 */
export function growFrom(graph: PickerGraph, parentId: string, artists: ArtistInfo[], existing: string[] = []): PickerGraph {
  if (!graph.nodes.some(node => node.id === parentId)) return graph
  const known = new Set(graph.nodes.map(node => node.id))
  const fresh = artists.filter(artist => !known.has(artistKey(artist)) && !!known.add(artistKey(artist)))
  const linked = new Set(graph.links.flatMap(link => link.source === parentId ? [link.target] : link.target === parentId ? [link.source] : []))
  const targets = [...fresh.map(artistKey), ...existing.filter(id => known.has(id) && id !== parentId && !linked.has(id))]
  return {
    ...graph,
    nodes: [...graph.nodes, ...fresh.map((artist, index) => ({
      id: artistKey(artist), artist, radius: CHILD_RADIUS, rooted: false, parentId, spawnIndex: index,
    }))],
    links: [...graph.links, ...targets.map(target => ({ source: parentId, target }))],
  }
}

export function select(graph: PickerGraph, id: string): PickerGraph {
  return graph.selected.includes(id) ? graph : { ...graph, selected: [...graph.selected, id] }
}

/** 取消选择：只由它带出来、还没选中的歌手一起收回；本人留在原位，避免点一下就消失。 */
export function deselect(graph: PickerGraph, id: string): { graph: PickerGraph; removed: string[] } {
  const selected = graph.selected.filter(item => item !== id)
  const chosen = new Set(selected)
  const neighbours = new Set(graph.links.flatMap(link => link.source === id ? [link.target] : []))
  const supported = new Set(graph.links.flatMap(link => chosen.has(link.source) ? [link.target] : []))
  const removed = graph.nodes
    .filter(node => neighbours.has(node.id) && !node.rooted && !chosen.has(node.id) && !supported.has(node.id))
    .map(node => node.id)
  const gone = new Set(removed)
  return {
    removed,
    graph: {
      nodes: graph.nodes.filter(node => !gone.has(node.id)),
      links: graph.links.filter(link => !gone.has(link.source) && !gone.has(link.target)),
      selected,
    },
  }
}
