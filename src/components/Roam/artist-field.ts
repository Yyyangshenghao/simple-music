import type { Simulation } from 'd3-force'
import { createArtistGraphSimulation, getLinkForce, neckPath, roomFor, type GraphSimLink, type GraphSimNode } from '../../lib/artist-graph-sim'
import type { PickerGraph } from '../../lib/artist-picker-graph'
import { pickerCamera } from '../../lib/motion-presets'

interface Body extends GraphSimNode {
  x: number
  y: number
  radius: number
  selected: boolean
  /** 上一次仿真步的位置，用来在高刷新率屏幕上插值。 */
  px: number
  py: number
  /** 收回时飞向的歌手。 */
  leaving?: string | null
}

const STEP = 1000 / 60
const LABEL_ROOM = 26
const MIN_SCALE = 0.45
/** 为容下新长出的人，最多缩到这个比例，名字仍看得清。 */
const READABLE_SCALE = 0.74
const MAX_SCALE = 1.25

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/** 连线弯曲方向按目标 id 固定，重渲染不会换边抖动。 */
function bendOf(id: string): number {
  let hash = 0
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0
  return hash & 1 ? 0.09 : -0.09
}

/**
 * 选歌手画布的运动层：力导向仿真、镜头（拖动惯性、滚轮、平滑跟随）和逐帧写 DOM 都在这里，不经过 React。
 * 只在有东西运动时占用动画帧，静止后完全停下。
 */
export class ArtistField {
  private bodies = new Map<string, Body>()
  private links: GraphSimLink<Body>[] = []
  private sim: Simulation<Body, GraphSimLink<Body>>
  private nodeEls = new Map<string, HTMLElement>()
  private linkEls = new Map<string, SVGPathElement>()
  private camera = { x: 0, y: 0, k: 1, vx: 0, vy: 0, vk: 0 }
  private target: { x: number; y: number; k: number } | null = null
  /** 跟随中的歌手（null 为看全所有人）：他们还在移动，目标每帧重算。 */
  private follow: { id: string | null; family: string[] } | null = null
  /** 最近一次置中的歌手；用户自己移动画布后清空。 */
  private centered: string | null = null
  private coasting = false
  private dragging = false
  private frame = 0
  private last = 0
  private carry = 0
  private size = { width: 1, height: 1 }
  /** 头像外圈留白，随窗口大小变化。 */
  private room = 34
  private observer: ResizeObserver
  /** 关闭转场动效时：仿真直接算到静止，镜头直接到位。 */
  animated = true
  onCamera: ((x: number, y: number) => void) | null = null

  constructor(private viewport: HTMLElement, private world: HTMLElement) {
    this.sim = createArtistGraphSimulation<Body>([], []).stop()
    this.observer = new ResizeObserver(() => this.measure())
    this.observer.observe(viewport)
    this.measure()
  }

  dispose(): void {
    cancelAnimationFrame(this.frame)
    this.observer.disconnect()
    this.sim.stop()
    this.bodies.clear()
    this.written.clear()
  }

  private measure(): void {
    this.size = { width: this.viewport.clientWidth || 1, height: this.viewport.clientHeight || 1 }
    const room = roomFor(this.size.width, this.size.height)
    if (Math.abs(room - this.room) > 3) {
      this.room = room
      if (this.bodies.size) {
        for (const body of this.bodies.values()) body.collide = this.collideFor(body.radius, body.selected)
        this.arrange()
        this.heat(0.3)
      }
    }
    this.writeCamera()
  }

  /** 开场螺旋的疏密，与最终间距一致，铺开时不用再大幅推挤。 */
  get spread(): number {
    return 40 + this.room
  }

  /** 选中的歌手多占一圈，长出的人围着他散开。 */
  private collideFor(radius: number, selected: boolean): number {
    return selected ? radius * 1.16 + this.room * 1.25 : radius + this.room
  }

  /** 间距或结构变化后重新交给仿真；碰撞与连线会缓存半径，必须重设。 */
  private arrange(): void {
    this.sim.nodes([...this.bodies.values()].filter(body => body.leaving === undefined))
    getLinkForce(this.sim).links(this.links)
  }

  registerNode(id: string, el: HTMLElement | null): void {
    if (!el) {
      this.nodeEls.delete(id)
      if (this.bodies.get(id)?.leaving !== undefined) this.bodies.delete(id)
      return
    }
    this.nodeEls.set(id, el)
    this.written.delete(id)
    const body = this.bodies.get(id)
    if (body) this.placeNode(id, body.x, body.y, el)
  }

  registerLink(key: string, el: SVGPathElement | null): void {
    if (!el) { this.linkEls.delete(key); return }
    this.linkEls.set(key, el)
    const link = this.links.find(item => `${(item.source as Body).id}>${(item.target as Body).id}` === key)
    if (link) this.writeLink(link, el, 1)
  }

  /** 让仿真与结构数据一致；spots 给出新节点的出发位置，缺省从来源头像中心长出。 */
  sync(graph: PickerGraph, spots?: Map<string, { x: number; y: number }>): void {
    const chosen = new Set(graph.selected)
    const alive = new Set(graph.nodes.map(node => node.id))
    for (const node of graph.nodes) {
      const selected = chosen.has(node.id)
      const collide = this.collideFor(node.radius, selected)
      const body = this.bodies.get(node.id)
      if (body && body.leaving === undefined) {
        Object.assign(body, { collide, selected, radius: node.radius })
        continue
      }
      const parent = node.parentId ? this.bodies.get(node.parentId) : undefined
      const angle = (node.spawnIndex * 2.39996) + (parent ? Math.atan2(parent.y, parent.x) : 0)
      const spot = body ?? spots?.get(node.id) ?? { x: (parent?.x ?? this.camera.x) + Math.cos(angle) * 6, y: (parent?.y ?? this.camera.y) + Math.sin(angle) * 6 }
      this.bodies.set(node.id, { id: node.id, x: spot.x, y: spot.y, px: spot.x, py: spot.y, vx: 0, vy: 0, collide, radius: node.radius, selected })
    }
    for (const body of this.bodies.values()) {
      if (alive.has(body.id) || body.leaving !== undefined) continue
      const parent = this.links.find(link => (link.target as Body).id === body.id)?.source as Body | undefined
      body.leaving = parent?.id ?? null
    }
    this.links = graph.links.map(link => ({ source: this.bodies.get(link.source)!, target: this.bodies.get(link.target)! }))
    this.arrange()
    this.heat(0.6)
  }

  private heat(alpha: number): void {
    this.sim.alpha(Math.max(this.sim.alpha(), alpha))
    if (!this.animated) this.settle()
    this.wake()
  }

  private settle(): void {
    for (let i = 0; i < 160 && this.sim.alpha() > 0.02; i++) this.sim.tick()
    for (const body of this.bodies.values()) { body.px = body.x; body.py = body.y }
  }

  /** 选中时从该头像向外推一下周围的人。 */
  pulse(id: string): void {
    const origin = this.bodies.get(id)
    if (!origin || !this.animated) return
    for (const body of this.bodies.values()) {
      if (body === origin || body.leaving !== undefined) continue
      const dx = body.x - origin.x
      const dy = body.y - origin.y
      const distance = Math.hypot(dx, dy) || 1
      if (distance > 420) continue
      const push = 11 * (1 - distance / 420)
      body.vx = (body.vx ?? 0) + dx / distance * push
      body.vy = (body.vy ?? 0) + dy / distance * push
    }
    this.heat(0.3)
  }

  center(): { x: number; y: number } {
    return { x: this.camera.x, y: this.camera.y }
  }

  /** 把这位歌手平移到画面正中；他还在移动时镜头一直跟着。 */
  focus(id: string): void {
    if (this.dragging) return
    this.centered = id
    this.follow = { id, family: [] }
    this.coasting = false
    this.wake()
  }

  /** 从他长出新歌手后仍以他为中心，必要时缩小一点容下这些人；期间用户另点了别人或动过画布就不打扰。 */
  widen(id: string, family: string[]): void {
    if (this.centered !== id || this.dragging) return
    this.follow = { id, family }
    this.wake()
  }

  /** 看全所有歌手。 */
  overview(): void {
    this.centered = null
    this.follow = { id: null, family: [] }
    this.coasting = false
    this.wake()
  }

  private boxOf(ids: string[]): { left: number; right: number; top: number; bottom: number } | null {
    const bodies = ids.length ? ids.flatMap(id => this.bodies.get(id) ?? []) : [...this.bodies.values()].filter(body => body.leaving === undefined)
    if (!bodies.length) return null
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity
    for (const { x, y, radius } of bodies) {
      left = Math.min(left, x - radius); right = Math.max(right, x + radius)
      top = Math.min(top, y - radius); bottom = Math.max(bottom, y + radius + LABEL_ROOM)
    }
    return { left, right, top, bottom }
  }

  private aim(): void {
    if (!this.follow) return
    const { id, family } = this.follow
    if (id === null) {
      const box = this.boxOf([])
      if (!box) { this.follow = null; return }
      const k = Math.min(this.size.width / (box.right - box.left + 120), this.size.height / (box.bottom - box.top + 230))
      this.target = { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2, k: clamp(k, MIN_SCALE, 1) }
      return
    }
    const body = this.bodies.get(id)
    if (!body || body.leaving !== undefined) { this.follow = null; return }
    const box = this.boxOf([id, ...family])!
    const halfW = Math.max(body.x - box.left, box.right - body.x) + 60
    const halfH = Math.max(body.y - box.top, box.bottom - body.y) + 115
    const fit = Math.max(READABLE_SCALE, Math.min(this.size.width / 2 / halfW, this.size.height / 2 / halfH))
    this.target = { x: body.x, y: body.y, k: Math.min(this.camera.k, fit) }
  }

  grab(): void {
    this.dragging = true
    this.coasting = false
    this.follow = this.target = null
    this.centered = null
    this.camera.vx = this.camera.vy = this.camera.vk = 0
  }

  drag(dx: number, dy: number): void {
    this.camera.x -= dx / this.camera.k
    this.camera.y -= dy / this.camera.k
    this.contain()
    this.writeCamera()
  }

  /** 松手后按最后的速度（px/ms）滑行。 */
  release(vx: number, vy: number, inertia: boolean): void {
    this.dragging = false
    if (!inertia || Math.hypot(vx, vy) < 0.05) return
    this.camera.vx = -vx * 1000 / this.camera.k
    this.camera.vy = -vy * 1000 / this.camera.k
    this.coasting = true
    this.wake()
  }

  /** 以指针为中心缩放。 */
  zoom(factor: number, clientX: number, clientY: number): void {
    this.follow = this.target = null
    this.centered = null
    this.coasting = false
    const rect = this.viewport.getBoundingClientRect()
    const ox = clientX - rect.left - this.size.width / 2
    const oy = clientY - rect.top - this.size.height / 2
    const next = clamp(this.camera.k * factor, MIN_SCALE, MAX_SCALE)
    this.camera.x += ox / this.camera.k - ox / next
    this.camera.y += oy / this.camera.k - oy / next
    this.camera.k = next
    this.contain()
    this.writeCamera()
  }

  pan(dx: number, dy: number): void {
    this.follow = this.target = null
    this.centered = null
    this.coasting = false
    this.drag(-dx, -dy)
  }

  /** 镜头不离开歌手群，拖再远也不会迷失。 */
  private contain(): void {
    const box = this.boxOf([])
    if (!box) return
    this.camera.x = clamp(this.camera.x, box.left, box.right)
    this.camera.y = clamp(this.camera.y, box.top, box.bottom)
  }

  private wake(): void {
    if (this.frame) return
    this.last = performance.now()
    this.frame = requestAnimationFrame(this.tick)
  }

  private tick = (now: number): void => {
    this.frame = 0
    const elapsed = Math.min(50, now - this.last)
    this.last = now
    this.carry += elapsed
    const running = this.sim.alpha() > 0.012
    while (this.carry >= STEP) {
      this.carry -= STEP
      if (!running) continue
      for (const body of this.sim.nodes()) { body.px = body.x; body.py = body.y }
      this.sim.tick()
    }
    let leaving = false
    for (const body of this.bodies.values()) {
      if (body.leaving === undefined) continue
      leaving = true
      const home = body.leaving ? this.bodies.get(body.leaving) : undefined
      if (home) {
        const ease = 1 - Math.exp(-elapsed / 70)
        body.px = body.x += (home.x - body.x) * ease
        body.py = body.y += (home.y - body.y) * ease
      }
    }
    const blend = running ? this.carry / STEP : 1
    this.writeNodes(blend)
    this.writeLinks(blend)
    const moving = this.moveCamera(elapsed / 1000)
    if (running || leaving || moving) {
      this.frame = requestAnimationFrame(this.tick)
    }
  }

  private moveCamera(seconds: number): boolean {
    const camera = this.camera
    if (this.coasting) {
      const decay = Math.exp(-seconds / pickerCamera.coast)
      camera.x += camera.vx * seconds
      camera.y += camera.vy * seconds
      camera.vx *= decay
      camera.vy *= decay
      this.contain()
      this.writeCamera()
      if (Math.hypot(camera.vx, camera.vy) < 6) this.coasting = false
      return this.coasting
    }
    this.aim()
    const target = this.target
    if (!target) return false
    if (!this.animated) {
      Object.assign(camera, target, { vx: 0, vy: 0, vk: 0 })
      this.target = this.follow = null
      this.writeCamera()
      return false
    }
    const { stiffness, damping } = pickerCamera.spring
    // 分小步积分，掉帧时弹簧也不发散。
    const steps = Math.max(1, Math.ceil(seconds / 0.008))
    const dt = seconds / steps
    for (let i = 0; i < steps; i++) {
      camera.vx += ((target.x - camera.x) * stiffness - camera.vx * damping) * dt
      camera.vy += ((target.y - camera.y) * stiffness - camera.vy * damping) * dt
      camera.vk += ((target.k - camera.k) * stiffness - camera.vk * damping) * dt
      camera.x += camera.vx * dt
      camera.y += camera.vy * dt
      camera.k += camera.vk * dt
    }
    this.writeCamera()
    const resting = Math.hypot(target.x - camera.x, target.y - camera.y) < 0.3 && Math.hypot(camera.vx, camera.vy) < 2 && Math.abs(target.k - camera.k) < 0.001
    if (resting && this.sim.alpha() <= 0.012) { this.target = this.follow = null; return false }
    return true
  }

  private writeCamera(): void {
    const { x, y, k } = this.camera
    this.world.style.transform = `translate3d(${(this.size.width / 2 - x * k).toFixed(2)}px, ${(this.size.height / 2 - y * k).toFixed(2)}px, 0) scale(${k.toFixed(4)})`
    this.onCamera?.(x, y)
  }

  private written = new Map<string, string>()

  private placeNode(id: string, x: number, y: number, el: HTMLElement): void {
    const value = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`
    // 收敛尾声多数头像已经不动，跳过写入省下样式重算。
    if (this.written.get(id) === value) return
    el.style.transform = value
    this.written.set(id, value)
  }

  private writeNodes(blend: number): void {
    for (const body of this.bodies.values()) {
      const el = this.nodeEls.get(body.id)
      if (!el) continue
      this.placeNode(body.id, body.px + (body.x - body.px) * blend, body.py + (body.y - body.py) * blend, el)
    }
  }

  private writeLinks(blend: number): void {
    for (const link of this.links) {
      const source = link.source as Body
      const target = link.target as Body
      const el = this.linkEls.get(`${source.id}>${target.id}`)
      if (el) this.writeLink(link, el, blend)
    }
  }

  private writeLink(link: GraphSimLink<Body>, el: SVGPathElement, blend: number): void {
    const source = link.source as Body
    const target = link.target as Body
    const at = (body: Body) => [body.px + (body.x - body.px) * blend, body.py + (body.y - body.py) * blend] as const
    const [sx, sy] = at(source)
    const [tx, ty] = at(target)
    el.setAttribute('d', neckPath(sx, sy, tx, ty, source.radius, target.radius, bendOf(target.id)))
  }
}
