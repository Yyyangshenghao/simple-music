import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SearchPage } from './SearchPage'
import { bilibiliTrackDisplay, withBilibiliDisplayReading } from '../lib/bilibili-track-display'
import { useProviderStore } from '../stores/providers'
import { useNavigationStore } from '../stores/navigation'
import type { Track } from '../types/domain'

vi.mock('../stores/providers', async (importOriginal) => {
  const original = await importOriginal<typeof import('../stores/providers')>()
  const store = original.useProviderStore
  return { ...original, useProviderStore: Object.assign(
    (selector: (state: ReturnType<typeof store.getState>) => unknown) => selector(store.getState()), store
  ) }
})

describe('哔哩哔哩搜索结果展示', () => {
  const video = (name: string): Track => ({
    source: 'bilibili', provider: 'bilibili', type: 'song', id: 'BV1BZbSzZEGT',
    name, artist: '上传者', artists: [], videoTitle: name,
  })

  it('主展示歌名和歌手，视频原题作为辅助文字', () => {
    const original = '【4K修复】周杰伦《晴天》'
    expect(bilibiliTrackDisplay(video(original))).toEqual({
      name: '晴天', artist: '周杰伦', caption: original,
    })
  })

  it('使用已加载的曲库结果区分横线两侧的歌名和歌手', () => {
    const reference: Track = { ...video('晴天'), source: 'netease', provider: 'netease', artist: '周杰伦', duration: 269000 }
    for (const original of ['周杰伦 - 晴天', '晴天 - 周杰伦']) {
      expect(bilibiliTrackDisplay(withBilibiliDisplayReading({ ...video(original), duration: 269000 }, [reference])))
        .toMatchObject({ name: '晴天', artist: '周杰伦' })
    }
  })

  it('播放伴奏时识别歌名与歌手，伴奏说明保留在原题', () => {
    const original = '【高质量伴奏】《茉茉》 - Nzwin 黄跃成（和声伴奏）'
    expect(bilibiliTrackDisplay(video(original))).toEqual({ name: '茉茉', artist: 'Nzwin 黄跃成', caption: original })
  })

  it('翻唱标题里的原歌手和循环标签不显示为演唱者', () => {
    for (const title of ['周杰伦《晴天》女声完整版', '循环歌曲《晴天》']) {
      expect(bilibiliTrackDisplay(video(title))).toMatchObject({ name: '晴天', artist: 'UP 主 · 上传者' })
    }
  })

  it('无法确认时显示原题，上传者明确标为 UP 主', () => {
    expect(bilibiliTrackDisplay(video('周杰伦 - 晴天'))).toEqual({
      name: '周杰伦 - 晴天', artist: 'UP 主 · 上传者', caption: undefined,
    })
  })
})

describe('聚合搜索页面', () => {
  beforeEach(() => {
    useProviderStore.setState({ byId: {
      netease: { enabled: true, auth: 'authenticated' },
      qq: { enabled: true, auth: 'authenticated' },
      apple: { enabled: false, auth: 'anonymous' }, qishui: { enabled: false, auth: 'anonymous' }, kugou: { enabled: false, auth: 'authenticated' }, bilibili: { enabled: false, auth: 'anonymous' },
    } })
    useNavigationStore.setState({ currentView: 'explore', history: [], future: [] })
  })

  it('默认聚合已启用且已登录的平台，首屏提供独立加载提示', () => {
    const html = renderToStaticMarkup(<SearchPage keyword="周杰伦" />)
    expect(html).not.toContain('个音乐平台中发现')
    expect(html).toContain('全部平台')
    expect(html).toContain('正在搜索各平台…')
    expect(html).toContain('value="周杰伦"')
    expect(html).not.toContain('aria-label="多选操作"')
    expect(html).not.toContain('>多选</button>')
    expect(html).not.toContain('role="checkbox"')
    expect(html).not.toContain('悬停勾选')
    expect(html).toContain('网易云')
    expect(html).toContain('QQ音乐')
    expect(html).not.toContain('Apple Music')
    expect(html).not.toContain('哔哩哔哩')
    expect(html).not.toContain('没有找到相关歌曲')
  })

  it('空搜索页展示输入入口，不显示结果筛选和加载状态', () => {
    const html = renderToStaticMarkup(<SearchPage keyword="" />)
    expect(html).toContain('aria-label="搜索音乐"')
    expect(html).not.toContain('筛选搜索')
    expect(html).not.toContain('正在搜索')
  })

  it('首页同时展示已启用且提供热搜的平台，与当前内容平台和账号状态无关', () => {
    const { byId } = useProviderStore.getState()
    useProviderStore.setState({ contentSource: 'netease', byId: {
      ...byId,
      qq: { enabled: true, auth: 'expired' },
      apple: { enabled: true, auth: 'authenticated' },
      kugou: { enabled: true, auth: 'authenticated' },
      qishui: { enabled: true, auth: 'authenticated' },
      bilibili: { enabled: true, auth: 'anonymous' },
    } })

    const home = renderToStaticMarkup(<SearchPage keyword="" />)
    for (const source of ['网易云', 'QQ音乐', '酷狗音乐']) {
      expect(home).toContain(`aria-label="${source}热搜"`)
    }
    for (const source of ['Apple Music', '汽水音乐', '哔哩哔哩']) {
      expect(home).not.toContain(`aria-label="${source}热搜"`)
    }

    useProviderStore.setState(state => ({ byId: { ...state.byId, qq: { ...state.byId.qq, enabled: false } } }))
    expect(renderToStaticMarkup(<SearchPage keyword="" />)).not.toContain('aria-label="QQ音乐热搜"')
    expect(renderToStaticMarkup(<SearchPage keyword="晴天" />)).not.toContain('热搜"')
  })

  it('无可用平台时引导设置，不显示误导的无结果或加载状态', () => {
    useProviderStore.setState({ byId: {
      netease: { enabled: false, auth: 'authenticated' },
      qq: { enabled: true, auth: 'expired' },
      apple: { enabled: true, auth: 'anonymous' }, qishui: { enabled: false, auth: 'anonymous' }, kugou: { enabled: false, auth: 'authenticated' }, bilibili: { enabled: false, auth: 'anonymous' },
    } })
    const html = renderToStaticMarkup(<SearchPage keyword="晴天" />)
    expect(html).toContain('启用音源后即可搜索，部分平台需要先登录')
    expect(html).toContain('打开音源设置')
    expect(html).not.toContain('搜索中')
  })

  it('已启用的哔哩哔哩游客音源只展示歌曲与专辑（分 P 合集）分类', () => {
    const { byId } = useProviderStore.getState()
    useProviderStore.setState({ byId: { ...byId, bilibili: { enabled: true, auth: 'anonymous' } } })
    const html = renderToStaticMarkup(<SearchPage keyword="晴天" initialState={{ category: 'artists', sourceFilter: 'bilibili', scrollTop: 0 }} />)
    expect(html).toContain('哔哩哔哩')
    expect(html).not.toContain('实验性')
    expect(html).toContain('>专辑</button>')
    expect(html).not.toContain('>歌手</button>')
    expect(html).not.toContain('>歌单</button>')
    expect(html).not.toContain('aria-label="歌手搜索结果"')
  })

  it('搜索词作为文本显示', () => {
    const html = renderToStaticMarkup(<SearchPage keyword="<script>alert(1)</script>" />)
    expect(html).toContain('&lt;script&gt;')
    expect(html).not.toContain('<script>')
  })

  it.each(['artists', 'albums', 'playlists'] as const)('返回时首帧恢复 %s 分类和平台筛选', (category) => {
    const html = renderToStaticMarkup(<SearchPage keyword="晴天" initialState={{ category, sourceFilter: 'qq', scrollTop: 420 }} />)
    const label = { artists: '歌手', albums: '专辑', playlists: '歌单' }[category]
    expect(html).toContain(`aria-label="${label}搜索结果"`)
    expect(html).not.toContain('aria-label="歌曲搜索结果"')
    expect(html).toContain(`aria-pressed="true">${label}</button>`)
    expect(html).toContain('aria-pressed="false">全部平台</button>')
  })

  it('返回时已禁用的平台筛选回退到全部平台', () => {
    const html = renderToStaticMarkup(<SearchPage keyword="晴天" initialState={{ category: 'artists', sourceFilter: 'apple', scrollTop: 420 }} />)
    expect(html).toContain('aria-pressed="true">全部平台</button>')
    expect(html).toContain('aria-pressed="true">歌手</button>')
  })

  it('搜索词随导航历史保留，支持歌手页返回和前进', () => {
    const navigation = useNavigationStore.getState()
    navigation.navigateTo({ type: 'search', keyword: '晴天' })
    navigation.navigateTo({ type: 'artist', id: '1', source: 'qq' })
    navigation.goBack()
    expect(useNavigationStore.getState().currentView).toMatchObject({ type: 'search', keyword: '晴天' })
    navigation.goBack()
    expect(useNavigationStore.getState().currentView).toBe('explore')
    navigation.goForward()
    expect(useNavigationStore.getState().currentView).toMatchObject({ type: 'search', keyword: '晴天' })
  })
})
