import { forceSimulation, forceManyBody, forceCollide, forceLink, forceX, forceY } from 'd3-force'
import type { Simulation, SimulationNodeDatum, SimulationLinkDatum, ForceLink } from 'd3-force'

/** 选歌手画布的力导向仿真：碰撞保证不重叠，连线弹簧把新歌手留在来源附近，微弱向心力防止散开。 */

export interface GraphSimNode extends SimulationNodeDatum {
  id: string
  /** 占位半径（含名字与间隙）；不填按默认头像计算。 */
  collide?: number
}

export type GraphSimLink<N extends GraphSimNode> = SimulationLinkDatum<N>

export const NODE_COLLIDE_RADIUS = 62
export const LINK_DISTANCE = 170

/** 头像外圈留白：约 16 位歌手铺满窗口（扣掉顶栏与已选栏）时每人能分到的空间，人再多也不缩小，画布向外延伸。 */
export function roomFor(width: number, height: number): number {
  const cell = Math.sqrt(Math.max(1, width * 0.92 * (height - 230)) / 16)
  return Math.min(100, Math.max(34, cell / 2 - 40))
}

const collideOf = (node: GraphSimNode) => node.collide ?? NODE_COLLIDE_RADIUS

export function createArtistGraphSimulation<N extends GraphSimNode>(
  nodes: N[],
  links: GraphSimLink<N>[]
): Simulation<N, GraphSimLink<N>> {
  return forceSimulation(nodes)
    // distanceMax 裁掉远处的排斥计算：隔了大半张画布的节点本来就不需要互相推挤。
    .force('charge', forceManyBody().strength(-30).distanceMax(320))
    // iterations 保持 2：调到 1 收敛不充分，密集处会残留重叠，头像点不到。
    .force('collide', forceCollide<N>(collideOf).strength(0.9).iterations(2))
    .force('link', forceLink<N, GraphSimLink<N>>(links).id((d) => d.id).distance(link => Math.max(LINK_DISTANCE, (collideOf(link.source as N) + collideOf(link.target as N)) * 1.04)).strength(0.28))
    // 横向更松、纵向更紧，团簇贴合横向窗口。
    .force('x', forceX<N>(0).strength(0.007))
    .force('y', forceY<N>(0).strength(0.05))
    .alphaDecay(0.035)
    .velocityDecay(0.42)
}

export function getLinkForce<N extends GraphSimNode>(
  sim: Simulation<N, GraphSimLink<N>>
): ForceLink<N, GraphSimLink<N>> {
  return sim.force('link') as ForceLink<N, GraphSimLink<N>>
}

/** 第 index 个节点的出发位置：黄金角螺旋，靠前的在中心，仿真只需轻推，不会从一点炸开。 */
export function spiralSpot(index: number, spread = 74): { x: number; y: number } {
  const angle = index * 2.39996
  const distance = spread * Math.sqrt(index)
  return { x: Math.cos(angle) * distance * 1.4, y: Math.sin(angle) * distance * 0.75 }
}

/**
 * 两位歌手之间的连接形状：近时是液滴拉出的粗颈，拉开后收成一根两端略粗的细线（手法参考 LeiBox 黏球菜单）。
 * 直接算轮廓，不用模糊滤镜，画布再大也不增加绘制面积。
 */
export function neckPath(sx: number, sy: number, tx: number, ty: number, sourceRadius: number, targetRadius: number, bend: number): string {
  const dx = tx - sx
  const dy = ty - sy
  const distance = Math.hypot(dx, dy)
  if (distance < 1) return ''
  const nx = -dy / distance
  const ny = dx / distance
  const reach = sourceRadius + targetRadius
  // 1 = 贴在一起，0 = 已经拉断成细线
  const cling = Math.max(0, Math.min(1, 1 - (distance - reach * 0.7) / (reach * 1.2)))
  const thick = cling ** 1.5
  const a = 4 + (sourceRadius * 0.8 - 4) * thick
  const b = 3 + (targetRadius * 0.8 - 3) * thick
  const waist = 0.7 + Math.min(a, b) * 0.7 * thick
  const mx = (sx + tx) / 2 - dy * bend
  const my = (sy + ty) / 2 + dx * bend
  const p = (x: number, y: number) => `${x.toFixed(1)} ${y.toFixed(1)}`
  // 控制点按 2 倍腰宽偏移再减端宽平均，使曲线中点宽度等于 waist。
  const w = 2 * waist - (a + b) / 2
  return `M${p(sx + nx * a, sy + ny * a)}Q${p(mx + nx * w, my + ny * w)} ${p(tx + nx * b, ty + ny * b)}`
    + `L${p(tx - nx * b, ty - ny * b)}Q${p(mx - nx * w, my - ny * w)} ${p(sx - nx * a, sy - ny * a)}Z`
}
