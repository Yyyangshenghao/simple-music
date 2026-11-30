import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useLyricsStore } from '../../stores/lyrics'
import { usePlayerStore } from '../../stores/player'
import { KtvLine } from './KtvLine'
import styles from './KtvLine.module.css'

const h = vi.hoisted(() => ({
  enabled: true,
  deps: undefined as unknown[] | undefined,
  cleanup: undefined as (() => void) | undefined,
  element: { querySelectorAll: vi.fn() },
}))
vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  useRef: () => ({ current: h.element }),
  useLayoutEffect: (effect: () => (() => void) | undefined, deps: unknown[]) => {
    if (h.deps && deps.every((value, index) => Object.is(value, h.deps![index]))) return
    h.cleanup?.()
    h.deps = deps
    h.cleanup = effect()
  },
}))
vi.mock('../../stores/settings', () => ({
  useSettingsStore: (selector: (state: unknown) => unknown) => selector({ performance: { lyricsWordMotion: h.enabled } }),
}))
vi.mock('../../stores/player', async () => ({
  usePlayerStore: (await import('zustand')).createStore(() => ({ position: 0.5, status: 'playing' })),
}))
vi.mock('../../stores/lyrics', async () => ({
  useLyricsStore: (await import('zustand')).createStore(() => ({ offsetSec: 0 })),
}))
vi.mock('../../lib/lyric-playback-position', () => ({
  lyricPlaybackPosition: (player: { position: number }) => player.position,
}))

const words = [{ text: '歌词', startMs: 0, durationMs: 1000 }]
let animation: { currentTime: number; pause: ReturnType<typeof vi.fn>; cancel: ReturnType<typeof vi.fn> }
const animate = vi.fn()
const render = (active = true) => renderToStaticMarkup(<KtvLine words={words} lineStartMs={0} active={active} />)

beforeEach(() => {
  h.enabled = true
  h.deps = h.cleanup = undefined
  animation = { currentTime: 0, pause: vi.fn(), cancel: vi.fn() }
  animate.mockReset().mockReturnValue(animation)
  h.element.querySelectorAll.mockReturnValue([{ animate }])
  usePlayerStore.setState({ position: 0.5, status: 'playing' })
  useLyricsStore.setState({ offsetSec: 0 })
  vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }))
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 42))
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
})
afterEach(() => { h.cleanup?.(); vi.unstubAllGlobals() })

describe('逐字歌词资源生命周期', () => {
  it('逐字高亮只随自身开关：运行中关闭后取消逐字动画与帧循环，重新开启可恢复', () => {
    render()
    expect(animate).toHaveBeenCalledTimes(1)
    expect(animation.currentTime).toBe(500)
    expect(requestAnimationFrame).toHaveBeenCalledTimes(1)
    h.enabled = false
    const plain = render()
    expect(animation.cancel).toHaveBeenCalledTimes(1)
    expect(cancelAnimationFrame).toHaveBeenCalledWith(42)
    expect(plain).not.toContain('aria-hidden="true"')
    expect(plain).toContain('歌词')
    expect(requestAnimationFrame).toHaveBeenCalledTimes(1)
    h.enabled = true
    render()
    expect(animate).toHaveBeenCalledTimes(2)
  })

  it('暂停后停帧，同一句内拖动和调偏移仍刷新高亮，继续播放后恢复帧循环', () => {
    render()
    usePlayerStore.setState({ status: 'paused' })
    expect(cancelAnimationFrame).toHaveBeenCalledWith(42)
    usePlayerStore.setState({ position: 0.2 })
    expect(animation.currentTime).toBe(200)
    useLyricsStore.setState({ offsetSec: 0.05 })
    expect(animation.currentTime).toBe(250)
    expect(requestAnimationFrame).toHaveBeenCalledTimes(1)
    usePlayerStore.setState({ status: 'playing' })
    expect(requestAnimationFrame).toHaveBeenCalledTimes(2)
  })

  it('只为当前行挂载扫光层，已唱行直接使用亮色', () => {
    const line = (active: boolean, past = false) => renderToStaticMarkup(
      <KtvLine words={words} lineStartMs={0} active={active} dim={!active} past={past} />
    )
    expect(line(false)).not.toContain(styles.charFill)
    expect(line(false)).not.toContain(styles.solidFill)
    expect(line(false, true)).not.toContain(styles.charFill)
    expect(line(false, true)).toContain(styles.solidFill)
    expect(animate).not.toHaveBeenCalled()
    expect(requestAnimationFrame).not.toHaveBeenCalled()

    expect(line(true)).toContain(styles.charFill)
    expect(animate).toHaveBeenCalledTimes(1)
    expect(animation.currentTime).toBe(500)
    expect(line(false, true)).not.toContain(styles.charFill)
    expect(animation.cancel).toHaveBeenCalledTimes(1)
  })

  it('没有逐字扫光的当前行直接使用亮色', () => {
    const html = renderToStaticMarkup(<KtvLine words={words} lineStartMs={0} active instantFill />)
    expect(html).toContain(styles.solidFill)
    expect(html).not.toContain(styles.charFill)
    expect(animate).not.toHaveBeenCalled()
  })
})
