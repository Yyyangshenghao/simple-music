import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { LyricsPanel } from './LyricsPanel'
import styles from './LyricsPanel.module.css'

const scene = vi.hoisted(() => ({ loads: 0 }))
const settings = vi.hoisted(() => ({ mode: 'lyrics' as 'lyrics' | 'dynamic', style: 'stage3d', theme: 'dark' as 'light' | 'dark' }))

vi.mock('./LyricsScene', () => {
  scene.loads += 1
  return { default: ({ lightBackground }: { lightBackground: boolean }) => <div data-testid="lyrics-scene" data-light-background={lightBackground} /> }
})
// 只选中粒光并打开歌词页时才加载其场景。
vi.mock('../../stores/lyric-styles', () => ({
  useLyricStylesStore: (selector: (value: { style: string }) => unknown) => selector({ style: settings.style }),
  useLyricStyleTuning: () => ({ intensity: 1, camera: true }),
}))
vi.mock('../../stores/settings', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../stores/settings')>()
  return {
    ...original,
    useSettingsStore: Object.assign((selector: (value: unknown) => unknown) => {
      const state = original.useSettingsStore.getState()
      return selector({
        ...state,
        lyricsPanelMode: settings.mode,
        themeMode: settings.theme
      })
    }, original.useSettingsStore)
  }
})

// 服务端渲染读 store 的初始快照；改读当前状态，用例才能设置歌词与曲目。
vi.mock('../../stores/lyrics', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../stores/lyrics')>()
  const store = original.useLyricsStore
  return { ...original, useLyricsStore: Object.assign((selector: (value: unknown) => unknown) => selector(store.getState()), store) }
})
vi.mock('../../stores/player', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../stores/player')>()
  const store = original.usePlayerStore
  return { ...original, usePlayerStore: Object.assign((selector: (value: unknown) => unknown) => selector(store.getState()), store) }
})

describe('歌词场景按需加载', () => {
  it('关闭、纯歌词和其他样式均不加载粒光，打开粒光才加载场景', async () => {
    const render = (open: boolean) => renderToStaticMarkup(<LyricsPanel open={open} onClose={vi.fn()} />)

    settings.mode = 'dynamic'
    expect(render(false)).not.toContain('aria-label="歌词显示模式"')
    settings.mode = 'lyrics'
    const ordinary = render(true)
    expect(ordinary).toContain('aria-label="歌词显示模式"')
    expect(ordinary).toContain('暂无歌词')
    expect(ordinary).toContain(styles.auroraStage)
    expect(ordinary).not.toContain(styles.flowStage)
    expect(ordinary).toContain('aria-label="歌词播放控制"')
    expect(ordinary).not.toContain('aria-label="查看歌词"')
    expect(render(false)).not.toContain('aria-label="歌词播放控制"')
    settings.mode = 'dynamic'
    settings.style = 'pop'
    const pop = render(true)
    expect(pop).toContain(styles.flowStage)
    expect(pop).not.toContain('data-testid="lyrics-scene"')
    await vi.dynamicImportSettled()
    expect(scene.loads).toBe(0)

    settings.style = 'stage3d'
    render(true)
    await vi.dynamicImportSettled()
    expect(scene.loads).toBe(1)
    expect(render(true)).toContain('data-testid="lyrics-scene"')
    expect(render(true)).not.toContain('aria-label="歌词播放控制"')
    expect(render(true)).not.toContain(styles.lightScene)
    expect(render(true)).toContain('data-light-background="false"')
    settings.theme = 'light'
    expect(render(true)).toContain(styles.lightScene)
    expect(render(true)).toContain('data-light-background="true"')
    settings.theme = 'dark'
    expect(render(false)).not.toContain('data-testid="lyrics-scene"')
    settings.mode = 'lyrics'
    expect(render(true)).not.toContain('data-testid="lyrics-scene"')
  })
})

describe('纯音乐提示', () => {
  it('纯音乐显示提示，关闭提示后歌词区与舞台都留空', async () => {
    const { useLyricsStore } = await import('../../stores/lyrics')
    const { useSettingsStore } = await import('../../stores/settings')
    const { usePlayerStore } = await import('../../stores/player')
    usePlayerStore.setState({ currentTrack: { source: 'netease', provider: 'netease', type: 'song', id: 1, name: 'Summer', artist: '久石譲', artists: [], duration: 153_906 } })
    useLyricsStore.setState({ loading: false, lines: [], instrumental: true })
    const render = () => renderToStaticMarkup(<LyricsPanel open onClose={vi.fn()} />)
    try {
      for (const [mode, style] of [['lyrics', 'pop'], ['dynamic', 'pop']] as const) {
        settings.mode = mode
        settings.style = style
        useSettingsStore.setState({ lyricsInstrumentalHint: true })
        expect(render()).toContain('纯音乐，请欣赏')
        useSettingsStore.setState({ lyricsInstrumentalHint: false })
        const hidden = render()
        expect(hidden).not.toContain('纯音乐，请欣赏')
        expect(hidden).not.toContain('选择歌词')
      }
    } finally {
      useSettingsStore.setState({ lyricsInstrumentalHint: true })
      useLyricsStore.setState({ instrumental: false })
      usePlayerStore.setState({ currentTrack: null })
    }
  })
})
