import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import LiquidEther from './LiquidEther'

const h = vi.hoisted(() => ({
  refs: [] as { current: unknown }[],
  effects: [] as { deps: unknown[]; cleanup?: () => void }[],
  pending: [] as (() => void)[],
  refIndex: 0,
  effectIndex: 0,
  mount: null as unknown,
  rendererCount: 0,
  outputSize: [0, 0],
  targetSize: [0, 0],
  targetFormats: new Set<number>(),
  floatRenderTargets: true,
  forces: [] as { x: number; y: number }[],
  cursorRadius: 0,
}))

vi.mock('react', () => ({
  useRef: (initial: unknown) => {
    const index = h.refIndex++
    return h.refs[index] ??= { current: index === 0 ? h.mount : initial }
  },
  useEffect: (effect: () => void | (() => void), deps: unknown[]) => {
    const index = h.effectIndex++
    const previous = h.effects[index]
    if (!previous || deps.some((value, i) => !Object.is(value, previous.deps[i]))) {
      h.pending.push(() => {
        previous?.cleanup?.()
        h.effects[index] = { deps, cleanup: effect() || undefined }
      })
    }
  },
}))

// 保留真实向量、模拟和着色器参数，仅替换 GPU 输出，检查实际注入力。
vi.mock('three', async (importOriginal) => ({
  ...await importOriginal<typeof import('three')>(),
  WebGLRenderer: class {
    domElement = { width: 0, height: 0, style: {} }
    extensions = { has: () => h.floatRenderTargets }
    constructor() { h.rendererCount += 1 }
    setClearColor() {}
    setSize(width: number, height: number) {
      this.domElement.width = width
      this.domElement.height = height
      h.outputSize = [width, height]
    }
    setRenderTarget(target: import('three').WebGLRenderTarget | null) {
      if (target) {
        h.targetSize = [target.width, target.height]
        h.targetFormats.add(target.texture.format)
      }
    }
    dispose() {}
    forceContextLoss() {}
    render(scene: import('three').Scene) {
      for (const child of scene.children) {
        const material = (child as import('three').Mesh).material as import('three').RawShaderMaterial
        const force = material?.uniforms?.force?.value as { x: number; y: number } | undefined
        if (force) {
          h.forces.push({ x: force.x, y: force.y })
          h.cursorRadius = material.uniforms.scale.value.x * material.uniforms.px.value.x
        }
      }
    }
  },
}))

const frames = new Map<number, FrameRequestCallback>()
const listeners = new Map<string, EventListener>()
const documentListeners = new Map<string, EventListener>()
const colors = ['#5227FF', '#FF9FFC']
let now = 0
let nextFrame = 0
let width = 1000
let height = 700
let notifyResize: (() => void) | undefined

function render(pointerInteraction?: boolean, autoDemo = true, pauseOnBlur?: boolean, paused?: boolean, resolution?: number, pauseWhileScrolling?: boolean) {
  h.refIndex = h.effectIndex = 0
  LiquidEther({ pointerInteraction, colors, autoDemo, fpsCap: 20, interactFpsCap: 60, autoResumeDelay: 2000, pauseOnBlur, paused, resolution, pauseWhileScrolling })
  h.pending.splice(0).forEach((effect) => effect())
}

function frame(time: number) {
  // 限帧时循环靠定时器睡到临近下一帧，先让它醒来排上显示帧。
  if (!frames.size) vi.runOnlyPendingTimers()
  now = time
  const [id, callback] = frames.entries().next().value as [number, FrameRequestCallback]
  frames.delete(id)
  callback(time)
}

function move(x: number, y: number) {
  listeners.get('mousemove')?.({ clientX: x, clientY: y } as unknown as Event)
}

beforeEach(() => {
  vi.useFakeTimers()
  h.refs = []
  h.effects = []
  h.pending = []
  h.rendererCount = 0
  h.outputSize = [0, 0]
  h.targetSize = [0, 0]
  h.targetFormats.clear()
  h.floatRenderTargets = true
  h.forces = []
  h.cursorRadius = 0
  frames.clear()
  listeners.clear()
  documentListeners.clear()
  now = nextFrame = 0
  width = 1000
  height = 700
  notifyResize = undefined
  const view = {
    addEventListener: (name: string, callback: EventListener) => listeners.set(name, callback),
    removeEventListener: (name: string) => listeners.delete(name),
    setTimeout: vi.fn(() => 1),
    clearTimeout: vi.fn(),
  }
  const doc = {
    defaultView: view, hidden: false, hasFocus: () => true,
    addEventListener: (name: string, callback: EventListener) => documentListeners.set(name, callback),
    removeEventListener: (name: string) => documentListeners.delete(name),
  }
  h.mount = {
    style: {}, ownerDocument: doc, prepend: vi.fn(),
    getBoundingClientRect: () => ({ width, height, left: 0, top: 0, right: width, bottom: height }),
  }
  vi.stubGlobal('window', view)
  vi.stubGlobal('document', doc)
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++nextFrame, callback)
    return nextFrame
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { notifyResize = callback }
    observe() {}
    disconnect() {}
  })
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  vi.spyOn(Math, 'random').mockReturnValue(0.75)
})

afterEach(() => {
  h.effects.forEach((effect) => effect.cleanup?.())
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('流体鼠标跟随解耦', () => {
  it('浮点渲染支持时只保留速度、压力和散度所需通道', async () => {
    const { RedFormat, RGFormat } = await import('three')
    render()
    frame(100)
    expect(h.targetFormats).toEqual(new Set([RedFormat, RGFormat]))
  })

  it('浮点渲染扩展不可用时沿用 RGBA 纹理', async () => {
    const { RGBAFormat } = await import('three')
    h.floatRenderTargets = false
    render()
    frame(100)
    expect(h.targetFormats).toEqual(new Set([RGBAFormat]))
  })

  it.each([
    { resolution: 0.5, large: [800, 450], small: [450, 300] },
    { resolution: 0.4, large: [640, 360], small: [360, 240] },
  ])('模拟分辨率比例为 $resolution 时，大窗口限像素并保留鼠标作用范围', ({ resolution, large, small }) => {
    width = 1920
    height = 1080
    render(undefined, true, undefined, undefined, resolution)
    frame(100)
    expect(h.outputSize).toEqual([1280, 720])
    expect(h.targetSize).toEqual(large)
    expect(h.cursorRadius).toBeCloseTo(100 / (width * resolution))

    width = 1200
    notifyResize?.()
    vi.advanceTimersByTime(90)
    expect(h.outputSize).toEqual([1280, 720])

    width = 900
    height = 600
    notifyResize?.()
    vi.advanceTimersByTime(90)
    expect(h.outputSize).toEqual([1280, 720])
    vi.advanceTimersByTime(30)
    frame(200)
    expect(h.outputSize).toEqual([900, 600])
    expect(h.targetSize).toEqual(small)
    expect(h.rendererCount).toBe(1)
  })

  it('关闭跟随仍自动漂流，不监听鼠标触摸且不触发交互提帧', () => {
    render(false)
    expect(listeners.has('mousemove')).toBe(false)
    expect(listeners.has('touchstart')).toBe(false)
    expect(documentListeners.has('mouseleave')).toBe(false)
    frame(100)
    frame(300)
    expect(h.forces.some(({ x, y }) => x !== 0 || y !== 0)).toBe(true)
    const count = h.forces.length
    move(900, 50)
    frame(320)
    expect(h.forces).toHaveLength(count)
    frame(350)
    expect(h.forces).toHaveLength(count + 1)
  })

  it('高像素窗口中，鼠标跟随关闭时实际滚动仍暂停流体，结束后复用场景继续', () => {
    render(false, true, undefined, undefined, undefined, true)
    frame(100)
    const count = h.forces.length
    const scroll = documentListeners.get('scroll')
    expect(scroll).toBeDefined()
    scroll?.({} as Event)
    width = 1200
    notifyResize?.()
    vi.advanceTimersByTime(120)
    frame(180)
    scroll?.({} as Event)
    frame(280)
    expect(h.forces).toHaveLength(count)
    expect(h.outputSize).toEqual([1000, 700])
    frame(340)
    expect(h.forces).toHaveLength(count + 1)
    expect(h.outputSize).toEqual([1200, 700])
    expect(h.rendererCount).toBe(1)
    render(false, true, undefined, undefined, undefined, false)
    expect(documentListeners.has('scroll')).toBe(false)
  })

  it('触摸滚动期间跳过触控注入，停止后可继续跟随', () => {
    render(true, false, undefined, undefined, undefined, true)
    frame(100)
    const touch = { touches: [{ clientX: 500, clientY: 250 }] } as unknown as Event
    documentListeners.get('scroll')?.({} as Event)
    listeners.get('touchmove')?.(touch)
    frame(280)
    expect(h.forces.at(-1)).toEqual({ x: 0, y: 0 })

    listeners.get('touchmove')?.(touch)
    frame(330)
    expect(h.forces.at(-1)).not.toEqual({ x: 0, y: 0 })
  })

  it('热切换清理悬停和接管状态，恢复自动漂流，不重建场景；再次开启可交互', () => {
    render()
    expect(listeners.has('mousemove')).toBe(true)
    frame(2100)
    frame(2200)
    move(900, 50)
    frame(2250)
    const staleMove = listeners.get('mousemove')
    render(false)
    expect(h.rendererCount).toBe(1)
    expect(window.clearTimeout).toHaveBeenCalledWith(1)
    for (const event of ['mousemove', 'touchstart', 'touchmove', 'touchend']) expect(listeners.has(event)).toBe(false)
    expect(documentListeners.has('mouseleave')).toBe(false)
    staleMove?.({ clientX: 0, clientY: 0 } as unknown as Event)
    frame(2300)
    expect(h.forces.at(-1)).toEqual({ x: 0, y: 0 })
    frame(2400)
    expect(h.forces.at(-1)).not.toEqual({ x: 0, y: 0 })
    const count = h.forces.length
    frame(2420)
    expect(h.forces).toHaveLength(count)

    render(true)
    expect(h.rendererCount).toBe(1)
    expect(listeners.has('touchmove')).toBe(true)
    move(100, 650)
    frame(2440)
    expect(h.forces.length).toBeGreaterThan(count)
    expect(h.forces.at(-1)).not.toEqual({ x: 0, y: 0 })
    h.effects.forEach((effect) => effect.cleanup?.())
    expect(listeners.size).toBe(0)
    expect(documentListeners.size).toBe(0)
    expect(frames.size).toBe(0)
  })

  it('失焦是否停帧可热切换，关闭后切走窗口仍继续渲染', () => {
    render(undefined, true, false)
    const doc = document as unknown as { hasFocus: () => boolean }
    doc.hasFocus = () => false
    listeners.get('blur')?.({} as Event)
    expect(frames.size).toBe(1)
    const count = h.forces.length
    frame(100)
    frame(300)
    expect(h.forces.length).toBeGreaterThan(count)

    // 打开失焦暂停后，不等新的焦点事件就立即停帧。
    render(undefined, true, true)
    expect(frames.size).toBe(0)
  })

  it('被详情页封面遮挡时停帧，揭开后接着画且不重建流体', () => {
    render(undefined, true, true, false)
    expect(frames.size).toBe(1)

    // 遮挡期间即便重新获得焦点也不能把已经看不见的流体拉起来。
    render(undefined, true, true, true)
    expect(frames.size).toBe(0)
    listeners.get('focus')?.({} as Event)
    expect(frames.size).toBe(0)

    render(undefined, true, true, false)
    expect(frames.size).toBe(1)
    expect(h.rendererCount).toBe(1)
  })
})
