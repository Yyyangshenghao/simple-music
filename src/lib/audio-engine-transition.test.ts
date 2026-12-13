import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AudioEngine, type AudioEngineCallbacks } from './audio-engine'

class Media extends EventTarget {
  static instances: Media[] = []
  src = ''
  crossOrigin = ''
  preload = ''
  paused = true
  ended = false
  seeking = false
  readyState = 0
  currentTime = 0
  duration = 180
  volume = 1
  defaultPlaybackRate = 1
  playbackRate = 1
  error = null
  load = vi.fn()
  play = vi.fn(async () => { this.paused = false; this.emit('playing') })
  pause = vi.fn(() => { this.paused = true; this.emit('pause') })
  constructor() { super(); Media.instances.push(this) }
  removeAttribute(name: string) { if (name === 'src') this.src = '' }
  emit(name: string) { this.dispatchEvent(new Event(name)) }
}

const gains: Array<ReturnType<typeof gainNode>> = []
function gainNode() {
  return { connect: vi.fn(), disconnect: vi.fn(), gain: {
    value: 1, cancelScheduledValues: vi.fn(), setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), setValueCurveAtTime: vi.fn(),
  } }
}
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve() }
let engine: AudioEngine

beforeEach(() => {
  vi.useFakeTimers()
  gains.length = 0
  Media.instances = []
  vi.stubGlobal('Audio', Media)
  vi.stubGlobal('navigator', {})
  vi.stubGlobal('window', { AudioContext: class {
    state = 'running'
    currentTime = 10
    destination = {}
    createMediaElementSource() { return { connect: vi.fn(), disconnect: vi.fn() } }
    createAnalyser() { return { frequencyBinCount: 1, connect: vi.fn(), disconnect: vi.fn() } }
    createGain() { const node = gainNode(); gains.push(node); return node }
    close = vi.fn()
  } })
})
afterEach(() => { engine?.destroy(); vi.useRealTimers(); vi.unstubAllGlobals() })

async function playingNearEnd(callbacks: AudioEngineCallbacks = {}) {
  const cbs = { onEnded: vi.fn(), onAdvance: vi.fn(), shouldAdvance: vi.fn(() => true), ...callbacks }
  engine = new AudioEngine(cbs)
  engine.load('/current')
  const current = Media.instances[0]
  current.readyState = 4
  await engine.play()
  return { current, cbs }
}

describe('歌曲衔接', () => {
  it('无缝：结尾前静音起播预备曲，接缝处短交接，旧曲播完尾巴且不触发 onEnded', async () => {
    const { current, cbs } = await playingNearEnd()
    engine.armNext({ url: '/next', startAt: 0 }, 0)
    const next = Media.instances[1]
    next.readyState = 4
    expect(next.paused).toBe(true)
    current.currentTime = 179
    current.emit('timeupdate')
    await vi.advanceTimersByTimeAsync(940)
    expect(next.play).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(20)
    expect(next.play).toHaveBeenCalledOnce()
    expect(cbs.onAdvance).toHaveBeenCalledOnce()
    expect(current.pause).not.toHaveBeenCalled()
    await flush()
    const [, oldGain, nextGain] = gains
    // 新曲静音起播，出声后只在接缝处做几十毫秒交接
    expect(nextGain.gain.setValueAtTime).toHaveBeenCalledWith(0, 10)
    const [, , seam] = nextGain.gain.setValueCurveAtTime.mock.calls[0]
    expect(seam).toBeGreaterThan(0)
    expect(seam).toBeLessThanOrEqual(0.04)
    expect(oldGain.gain.setValueCurveAtTime).toHaveBeenCalledWith(expect.any(Float32Array), 10, seam)
    current.ended = true
    current.emit('ended')
    expect(cbs.onEnded).not.toHaveBeenCalled()
    expect(current.src).toBe('')
    expect(engine.position).toBe(next.currentTime)
  })

  it('交叉淡化：提前淡化时长起播，新曲出声后用升余弦曲线交接，两轨增益和恒为 1', async () => {
    const { current } = await playingNearEnd()
    engine.armNext({ url: '/next', startAt: 0 }, 6)
    Media.instances[1].readyState = 4
    current.currentTime = 172
    current.emit('timeupdate')
    await vi.advanceTimersByTimeAsync(2000)
    const [, oldGain, nextGain] = gains
    expect(nextGain.gain.setValueAtTime).toHaveBeenCalledWith(0, 10)
    expect(nextGain.gain.setValueCurveAtTime).toHaveBeenCalledWith(expect.any(Float32Array), 10, 6)
    expect(oldGain.gain.setValueCurveAtTime).toHaveBeenCalledWith(expect.any(Float32Array), 10, 6)
    const fadeIn = nextGain.gain.setValueCurveAtTime.mock.calls[0][0] as Float32Array
    const fadeOut = oldGain.gain.setValueCurveAtTime.mock.calls[0][0] as Float32Array
    expect(fadeIn[0]).toBe(0)
    expect(fadeOut[0]).toBe(1)
    for (let i = 0; i < fadeIn.length; i++) expect(fadeIn[i] + fadeOut[i]).toBeCloseTo(1, 6)
    // 两端平缓：10% 处新曲仍低于 -30dB
    expect(20 * Math.log10(fadeIn[Math.round(fadeIn.length * 0.1)])).toBeLessThan(-28)
    expect(current.pause).not.toHaveBeenCalled()
  })

  it('交叉淡化起播前旧曲已被撤下时，新曲增益拉回而不是停在静音', async () => {
    const { current } = await playingNearEnd()
    engine.armNext({ url: '/next', startAt: 0 }, 6)
    const next = Media.instances[1]
    next.readyState = 4
    let resolvePlay!: () => void
    next.play = vi.fn(() => new Promise<void>((resolve) => { resolvePlay = () => { next.paused = false; resolve() } }))
    current.currentTime = 172
    current.emit('timeupdate')
    await vi.advanceTimersByTimeAsync(2000)
    engine.seek(10)
    resolvePlay()
    await flush()
    const [, , nextGain] = gains
    expect(nextGain.gain.setValueCurveAtTime).not.toHaveBeenCalled()
    expect(nextGain.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(1, expect.any(Number))
  })

  it('上层否决或预备曲未缓冲好时不接替，当前曲自然结束', async () => {
    const shouldAdvance = vi.fn(() => false)
    const { current, cbs } = await playingNearEnd({ shouldAdvance })
    engine.armNext({ url: '/next', startAt: 0 }, 0)
    current.currentTime = 179.5
    current.emit('timeupdate')
    await vi.advanceTimersByTimeAsync(1000)
    expect(shouldAdvance).not.toHaveBeenCalled()
    Media.instances[1].readyState = 4
    current.emit('timeupdate')
    await vi.advanceTimersByTimeAsync(1000)
    expect(shouldAdvance).toHaveBeenCalledOnce()
    expect(cbs.onAdvance).not.toHaveBeenCalled()
    expect(Media.instances[1].src).toBe('')
    current.emit('ended')
    expect(cbs.onEnded).toHaveBeenCalledOnce()
  })

  it('暂停取消衔接定时，换歌撤下预备曲', async () => {
    const { current, cbs } = await playingNearEnd()
    engine.armNext({ url: '/next', startAt: 0 }, 0)
    Media.instances[1].readyState = 4
    current.currentTime = 179.5
    current.emit('timeupdate')
    engine.pause()
    await vi.advanceTimersByTimeAsync(1000)
    expect(cbs.onAdvance).not.toHaveBeenCalled()
    engine.load('/other')
    expect(Media.instances[1].src).toBe('')
    await flush()
  })
})
