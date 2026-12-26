import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Track } from '../../types/domain'
import { AppPlaylistCover } from './AppPlaylistCover'
vi.mock('../../hooks/useTrackCover', async () => {
  const { appPlaylistCovers } = await vi.importActual<typeof import('../../lib/app-playlist-presentation')>('../../lib/app-playlist-presentation')
  return { useAppPlaylistCovers: appPlaylistCovers }
})

const track = (cover?: string): Track => ({ provider: 'netease', source: 'netease', type: 'song', id: cover, name: '歌曲', artist: '', artists: [], cover })

describe('应用歌单拼图封面', () => {
  it('空歌单和无效封面使用 SVG 音符，不请求占位地址', () => {
    const html = renderToStaticMarkup(<AppPlaylistCover tracks={[track('?n=1')]} />)
    expect(html).toContain('data-cover-count="0"')
    expect(html).toContain('aria-label="应用歌单封面"')
    expect(html).toContain('<svg')
    expect(html).not.toContain('<img')
  })

  it('单张与多张采用真实封面，并继承调用方样式', () => {
    const single = renderToStaticMarkup(<AppPlaylistCover tracks={[track('https://covers.test/a')]} className="cardCover" />)
    expect(single).toContain('cardCover')
    expect(single).toContain('data-cover-count="1"')
    expect(single).toContain('src="https://covers.test/a"')
    const collage = renderToStaticMarkup(<AppPlaylistCover tracks={['a', 'b', 'c', 'd', 'e'].map(id => track(`https://covers.test/${id}`))} />)
    expect(collage).toContain('data-cover-count="4"')
    expect(collage.match(/<img/g)).toHaveLength(4)
    expect(collage).not.toContain('src="https://covers.test/e"')
  })

  it('每张封面后方都垫着 SVG 音符，图片失败变透明后即可露出', () => {
    const html = renderToStaticMarkup(<AppPlaylistCover tracks={['a', 'b'].map(id => track(`https://covers.test/${id}`))} />)
    expect(html.match(/<svg/g)).toHaveLength(2)
    expect(html.indexOf('<svg')).toBeLessThan(html.indexOf('<img'))
  })
})
