/**
 * 流体玻璃折射（界面风格 = 流体玻璃时启用）：按元素自身尺寸生成一张位移贴图，
 * 经 `backdrop-filter: url(#滤镜)` 让圆角斜面真实弯折背后的内容，内部平坦区保持通透。
 * 思路参照 Aceternity Liquid Glass；斜面剖面与我的库透镜共用 snellBend（超椭圆穹顶 + n=1.5 折射）。
 *
 * 贴图编码：R/G 为水平/垂直偏移（128 为不动），沿边缘法线向内取样——不向外取样，
 * backdrop 在元素边界外没有像素，向外取会把边缘拉黑。
 * 用法：元素加 `data-lg` 属性（可选 data-lg-scale / data-lg-bevel），CSS 写
 * `backdrop-filter: var(--lg-refract,) <原有模糊>`；startLiquidGlass 在流体风格下自动发现这些元素并写入 --lg-refract，
 * 其他风格下变量为空，退回原有毛玻璃。注意：带 backdrop-filter 的祖先会截断取样，嵌在玻璃里的玻璃不要加 data-lg。
 */
import { backgroundHoldLeft } from './background-hold'
import { snellBend } from './liquid-lens'

export interface GlassShape {
  /** 元素 border-box 尺寸，CSS px。 */
  width: number
  height: number
  /** 圆角半径，超过短边一半时按胶囊处理。 */
  radius: number
  /** 斜面宽度：折射只发生在离边缘这段距离内。 */
  bevel: number
}

/** 生成位移贴图像素（RGBA，按 density 倍采样）；纯函数，供测试校验。 */
export function displacementPixels(shape: GlassShape, density = 1) {
  const w = Math.max(1, Math.round(shape.width * density))
  const h = Math.max(1, Math.round(shape.height * density))
  const data = new Uint8ClampedArray(w * h * 4)
  const halfW = shape.width / 2
  const halfH = shape.height / 2
  const radius = Math.max(0, Math.min(shape.radius, halfW, halfH))
  const bevel = Math.max(1, Math.min(shape.bevel, halfW, halfH))
  for (let py = 0; py < h; py++) {
    // 像素中心换回 CSS 坐标，再移到以元素中心为原点。
    const y = (py + 0.5) / density - halfH
    for (let px = 0; px < w; px++) {
      const x = (px + 0.5) / density - halfW
      const qx = Math.abs(x) - (halfW - radius)
      const qy = Math.abs(y) - (halfH - radius)
      let inside: number
      let nx: number
      let ny: number
      if (qx > 0 && qy > 0) {
        // 圆角区：到圆弧的距离，法线沿圆心指向该点。
        const len = Math.hypot(qx, qy)
        inside = radius - len
        nx = qx / (len || 1)
        ny = qy / (len || 1)
      } else if (qx > qy) {
        inside = radius - qx
        nx = 1
        ny = 0
      } else {
        inside = radius - qy
        nx = 0
        ny = 1
      }
      const i = (py * w + px) * 4
      let r = 128
      let g = 128
      const t = inside / bevel
      if (t < 1) {
        // 向内取样：偏移方向与外法线相反；象限符号还原到真实方向。
        const bend = snellBend(Math.max(0, t))
        r = 128 - 127 * bend * nx * Math.sign(x || 1)
        g = 128 - 127 * bend * ny * Math.sign(y || 1)
      }
      data[i] = r
      data[i + 1] = g
      data[i + 2] = 128
      data[i + 3] = 255
    }
  }
  return { width: w, height: h, data }
}

const SVG_NS = 'http://www.w3.org/2000/svg'
let host: SVGSVGElement | null = null
let serial = 0
interface Entry { id: string, filter: SVGFilterElement, refs: number }
const entries = new Map<string, Entry>()

function svgHost() {
  if (host?.isConnected) return host
  host = document.createElementNS(SVG_NS, 'svg')
  host.setAttribute('aria-hidden', 'true')
  host.setAttribute('width', '0')
  host.setAttribute('height', '0')
  // 不能 display:none：部分实现会让其中的滤镜失效。
  host.style.cssText = 'position:fixed;width:0;height:0;overflow:hidden;pointer-events:none'
  document.body.appendChild(host)
  return host
}

// 贴图按尺寸缓存：滤镜在没人引用时会被移除，切回页面（如设置页的几十个提示气泡）不必重新逐像素生成和编码 PNG。
const MAP_CACHE_LIMIT = 32
/**
 * 单张贴图的像素上限。合成器每画一帧都要把贴图随滤镜整张送往 GPU 进程，开销与像素数成正比，
 * 播放栏这种通栏玻璃按 2 倍屏生成时占去静置渲染开销的大半；位移是平滑渐变，低采样放大后看不出差别。
 */
const MAP_PIXEL_BUDGET = 32_000
const mapCache = new Map<string, string>()

/** 贴图采样倍率：小控件跟随屏幕（最多 2 倍），大面板按像素上限降采样。 */
export function mapDensity(shape: Pick<GlassShape, 'width' | 'height'>, devicePixelRatio: number): number {
  return Math.min(2, devicePixelRatio, Math.sqrt(MAP_PIXEL_BUDGET / (shape.width * shape.height)))
}

function mapUrl(shape: GlassShape) {
  const density = mapDensity(shape, window.devicePixelRatio || 1)
  const key = `${shapeKey(shape, 0)}d${density.toFixed(2)}`
  const cached = mapCache.get(key)
  if (cached) {
    mapCache.delete(key)
    mapCache.set(key, cached)
    return cached
  }
  const { width, height, data } = displacementPixels(shape, density)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) return ''
  context.putImageData(new ImageData(data, width, height), 0, 0)
  const href = canvas.toDataURL('image/png')
  mapCache.set(key, href)
  if (mapCache.size > MAP_CACHE_LIMIT) mapCache.delete(mapCache.keys().next().value!)
  return href
}

function shapeKey(shape: GlassShape, scale: number) {
  return `${Math.round(shape.width)}x${Math.round(shape.height)}r${Math.round(shape.radius)}b${shape.bevel}s${scale}`
}

/** 取得（或建立）对应尺寸的滤镜，返回 CSS 可用的 url(#id) 与释放函数；同尺寸元素共用一份。 */
export function acquireGlassFilter(shape: GlassShape, scale: number): { url: string, release: () => void } | null {
  if (shape.width < 4 || shape.height < 4) return null
  const key = shapeKey(shape, scale)
  let entry = entries.get(key)
  if (!entry) {
    const href = mapUrl(shape)
    if (!href) return null
    // 每份滤镜一个新 id：浏览器按 id 缓存滤镜结果，复用旧 id 可能拿到旧贴图。
    const id = `sm-lg-${(serial++).toString(36)}`
    const filter = document.createElementNS(SVG_NS, 'filter')
    const pad = Math.ceil(scale / 2) + 4
    filter.setAttribute('id', id)
    filter.setAttribute('filterUnits', 'userSpaceOnUse')
    filter.setAttribute('primitiveUnits', 'userSpaceOnUse')
    filter.setAttribute('x', String(-pad))
    filter.setAttribute('y', String(-pad))
    filter.setAttribute('width', String(Math.round(shape.width) + pad * 2))
    filter.setAttribute('height', String(Math.round(shape.height) + pad * 2))
    filter.setAttribute('color-interpolation-filters', 'sRGB')
    const image = document.createElementNS(SVG_NS, 'feImage')
    image.setAttribute('href', href)
    image.setAttribute('x', '0')
    image.setAttribute('y', '0')
    image.setAttribute('width', String(Math.round(shape.width)))
    image.setAttribute('height', String(Math.round(shape.height)))
    image.setAttribute('preserveAspectRatio', 'none')
    image.setAttribute('result', 'map')
    const displace = document.createElementNS(SVG_NS, 'feDisplacementMap')
    displace.setAttribute('in', 'SourceGraphic')
    displace.setAttribute('in2', 'map')
    displace.setAttribute('scale', String(scale))
    displace.setAttribute('xChannelSelector', 'R')
    displace.setAttribute('yChannelSelector', 'G')
    filter.append(image, displace)
    svgHost().appendChild(filter)
    entry = { id, filter, refs: 0 }
    entries.set(key, entry)
  }
  entry.refs++
  const held = entry
  let released = false
  return {
    url: `url(#${held.id})`,
    release() {
      if (released) return
      released = true
      held.refs--
      if (held.refs <= 0) {
        held.filter.remove()
        entries.delete(key)
      }
    },
  }
}

/** 尺寸停止变化这么久之后才重建贴图；变化期间先撤掉折射，避免展开/收起动画里逐帧生成贴图。 */
const SETTLE_MS = 90

interface Tracked { held: ReturnType<typeof acquireGlassFilter>, timer: ReturnType<typeof setTimeout> | undefined, width: number, height: number }

/**
 * 启动全局折射管理：仅当根节点 data-surface-style='liquid' 且未要求减少透明度时工作。
 * 返回停止函数。整个渲染窗口启动一次即可。
 */
export function startLiquidGlass() {
  const root = document.documentElement
  const tracked = new Map<HTMLElement, Tracked>()
  const reduced = window.matchMedia?.('(prefers-reduced-transparency: reduce)')
  let running = false

  const build = (element: HTMLElement, state: Tracked) => {
    state.timer = undefined
    if (!element.isConnected) return
    // 浮层伸缩、切页途中不生成贴图，等停稳再补，不挤占动画帧（登记见 background-hold.ts）。
    const busy = backgroundHoldLeft()
    if (busy > 0) {
      state.timer = setTimeout(() => build(element, state), busy + 16)
      return
    }
    const width = element.offsetWidth
    const height = element.offsetHeight
    const radius = parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0
    const scale = Number(element.dataset.lgScale) || 36
    const bevel = Number(element.dataset.lgBevel) || Math.min(16, Math.min(width, height) * 0.4)
    const next = acquireGlassFilter({ width, height, radius, bevel }, scale)
    state.held?.release()
    state.held = next
    state.width = width
    state.height = height
    if (next) element.style.setProperty('--lg-refract', next.url)
    else element.style.removeProperty('--lg-refract')
  }

  const resizes = new ResizeObserver((entries) => {
    for (const entry of entries) {
      const element = entry.target as HTMLElement
      const state = tracked.get(element)
      if (!state) continue
      const width = element.offsetWidth
      const height = element.offsetHeight
      if (state.held && width === state.width && height === state.height) continue
      // 尺寸在变：旧贴图对不上新尺寸，先退回无折射，等稳定再建。
      if (state.held) {
        state.held.release()
        state.held = null
        element.style.removeProperty('--lg-refract')
      }
      clearTimeout(state.timer)
      state.timer = setTimeout(() => build(element, state), state.width ? SETTLE_MS : 0)
    }
  })

  const attach = (element: HTMLElement) => {
    if (tracked.has(element)) return
    tracked.set(element, { held: null, timer: undefined, width: 0, height: 0 })
    resizes.observe(element)
  }
  const detach = (element: HTMLElement) => {
    const state = tracked.get(element)
    if (!state) return
    clearTimeout(state.timer)
    state.held?.release()
    resizes.unobserve(element)
    element.style.removeProperty('--lg-refract')
    tracked.delete(element)
  }
  const scan = (node: Node) => {
    if (!(node instanceof HTMLElement)) return
    if (node.hasAttribute('data-lg')) attach(node)
    node.querySelectorAll<HTMLElement>('[data-lg]').forEach(attach)
  }

  const mutations = new MutationObserver((records) => {
    let removed = false
    for (const record of records) {
      if (record.type === 'attributes') {
        const element = record.target as HTMLElement
        if (element.hasAttribute('data-lg')) attach(element)
        else detach(element)
        continue
      }
      record.addedNodes.forEach(scan)
      if (record.removedNodes.length) removed = true
    }
    if (removed) for (const element of [...tracked.keys()]) if (!element.isConnected) detach(element)
  })

  const start = () => {
    if (running) return
    running = true
    mutations.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-lg'] })
    scan(document.body)
  }
  const stop = () => {
    if (!running) return
    running = false
    mutations.disconnect()
    for (const element of [...tracked.keys()]) detach(element)
  }
  const sync = () => {
    if (root.getAttribute('data-surface-style') === 'liquid' && !reduced?.matches) start()
    else stop()
  }
  const styleWatch = new MutationObserver(sync)
  styleWatch.observe(root, { attributes: true, attributeFilter: ['data-surface-style'] })
  reduced?.addEventListener?.('change', sync)
  sync()
  return () => {
    styleWatch.disconnect()
    reduced?.removeEventListener?.('change', sync)
    stop()
    resizes.disconnect()
  }
}
