import { describe, expect, it } from 'vitest'
import { addRoots, deselect, EMPTY_GRAPH, growFrom, select } from './artist-picker-graph'
import type { ArtistInfo } from '../types/domain'

const artist = (id: string): ArtistInfo => ({ id, name: id, avatar: '', source: 'qq' })
const ids = (graph: { nodes: { artist: ArtistInfo }[] }) => graph.nodes.map(node => node.artist.id)

describe('选歌手画布结构', () => {
  const base = select(select(addRoots(EMPTY_GRAPH, [artist('a'), artist('b')]), 'qq:a'), 'qq:b')

  it('取消选择时收回只由它带出来的歌手，保留已选中的和别人也关联到的', () => {
    let graph = growFrom(base, 'qq:a', [artist('only'), artist('picked'), artist('shared')])
    graph = growFrom(graph, 'qq:b', [], ['qq:shared'])
    graph = select(graph, 'qq:picked')
    const result = deselect(graph, 'qq:a')
    expect(result.removed).toEqual(['qq:only'])
    expect(ids(result.graph)).toEqual(['a', 'b', 'picked', 'shared'])
    expect(result.graph.selected).toEqual(['qq:b', 'qq:picked'])
  })

  it('开场歌手即使与它有连线也不收回', () => {
    const graph = growFrom(select(addRoots(EMPTY_GRAPH, [artist('a'), artist('b')]), 'qq:a'), 'qq:a', [], ['qq:b'])
    expect(deselect(graph, 'qq:a').removed).toEqual([])
  })

  it('重复生长不产生重复歌手或重复连线', () => {
    const once = growFrom(base, 'qq:a', [artist('x')], ['qq:b'])
    const twice = growFrom(once, 'qq:a', [artist('x')], ['qq:b'])
    expect(twice.nodes).toHaveLength(3)
    expect(twice.links).toEqual(once.links)
    expect(growFrom(twice, 'qq:b', [], ['qq:a']).links).toEqual(once.links)
  })

  it('来源已不在画布时忽略迟到的结果', () => {
    expect(growFrom(base, 'qq:gone', [artist('x')])).toBe(base)
  })
})
