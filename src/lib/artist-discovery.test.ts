import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ArtistInfo, Track } from '../types/domain'

const services = vi.hoisted(() => ({} as Record<string, Record<string, unknown>>))
vi.mock('./service-registry', () => ({ serviceFor: (source: string) => services[source] }))
vi.mock('./toplist-cache', () => ({ loadToplistGroups: vi.fn(async () => []) }))

import { artistNameKey } from './artist-affinity'
import { chooseRelated, clearArtistDiscovery, relatedArtists, resolveArtist } from './artist-discovery'

const artist = (name: string, source: ArtistInfo['source'], avatar = ''): ArtistInfo => ({ id: `${source}-${name}`, name, avatar, source })
const song = (...names: string[]) => ({ artists: names.map(name => ({ id: null, name })) }) as unknown as Track

beforeEach(() => {
  clearArtistDiscovery()
  services.qq = {
    searchArtists: vi.fn(async (name: string) => [artist(`${name}翻唱`, 'qq'), artist(name, 'qq')]),
    getSimilarArtists: vi.fn(async (id: string) => id === 'qq-陈奕迅' ? [artist('古巨基', 'qq'), artist('张敬轩', 'qq')] : []),
  }
  services.kugou = {
    getArtistSongs: vi.fn(async () => [song('陈奕迅', '王菲'), song('陈奕迅', '张敬轩')]),
    searchArtists: vi.fn(async (name: string) => name === '查无此人' ? [artist('别人', 'kugou')] : [artist(name, 'kugou')]),
    getArtistDetail: vi.fn(async (id: string) => ({ ...artist('', 'kugou'), id, avatar: 'https://img/a.jpg' })),
  }
})

describe('歌手关系', () => {
  it('没有相似歌手接口的平台借名字，再补合作歌手，去重且不含本人', async () => {
    const list = await relatedArtists(artist('陈奕迅', 'kugou'))
    expect(list.map(item => item.name)).toEqual(['古巨基', '张敬轩', '王菲'])
    await relatedArtists(artist('陈奕迅', 'kugou'))
    expect(services.kugou.getArtistSongs).toHaveBeenCalledTimes(1)
  })

  it('关系来源失败时仍返回合作歌手；全部为空则不缓存', async () => {
    services.qq.searchArtists = vi.fn(async () => { throw new Error('限流') })
    services.qq.searchTracks = vi.fn(async () => { throw new Error('限流') })
    expect((await relatedArtists(artist('陈奕迅', 'kugou'))).map(item => item.name)).toEqual(['王菲', '张敬轩'])
    services.kugou.getArtistSongs = vi.fn(async () => [])
    await relatedArtists(artist('新人', 'kugou'))
    await relatedArtists(artist('新人', 'kugou'))
    expect(services.kugou.getArtistSongs).toHaveBeenCalledTimes(2)
  })

  it('歌手搜索被限流时从歌曲搜索取歌手 id', async () => {
    services.qq.searchArtists = vi.fn(async () => { throw new Error('限流') })
    services.qq.searchTracks = vi.fn(async () => [{ artists: [{ id: 'qq-陈奕迅', name: '陈奕迅' }] }])
    expect((await relatedArtists(artist('陈奕迅', 'kugou'))).map(item => item.name)).toContain('古巨基')
  })

  it('落实到目标平台时名字必须一致，并补上头像', async () => {
    expect(await resolveArtist({ name: '古巨基' }, 'kugou')).toMatchObject({ source: 'kugou', name: '古巨基', avatar: 'https://img/a.jpg' })
    expect(await resolveArtist({ name: '查无此人' }, 'kugou')).toBeNull()
  })
})

describe('chooseRelated', () => {
  const related = ['一', '二', '三', '四', '五', '六'].map(name => ({ name }))
  const base = { related, overlap: () => 0, affinity: () => 0, onCanvas: () => false }

  it('多位已选歌手共同关联的人优先，已在画布上的跳过', () => {
    const names = chooseRelated({ ...base, overlap: key => key === artistNameKey('五') ? 2 : 0, onCanvas: key => key === artistNameKey('一') }, 3, () => 0).map(item => item.name)
    expect(names[0]).toBe('五')
    expect(names).not.toContain('一')
  })

  it('最后一个名额从其余人里随机抽', () => {
    expect(chooseRelated(base, 3, () => 0.99).map(item => item.name)).toEqual(['一', '二', '六'])
  })

  it('人数不足时全部返回', () => {
    expect(chooseRelated(base, 10)).toHaveLength(6)
  })
})
