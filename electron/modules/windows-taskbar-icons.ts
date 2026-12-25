/**
 * 任务栏缩略图按钮图标。Electron 只把 1 倍位图交给系统，缩放由 Windows 完成且很粗糙，
 * 因此按任务栏的实际像素尺寸用距离场直接绘制，边缘抗锯齿，不依赖图片资源。
 */
export type TaskbarIcon = 'prev' | 'back' | 'play' | 'pause' | 'forward' | 'next'

type Distance = (x: number, y: number) => number
type Point = readonly [number, number]

/** 所有图形画在 16×16 的坐标系里。 */
const GRID = 16

function segment(x: number, y: number, a: Point, b: Point): number {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy)))
  return Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t)
}

/** 圆角凸多边形，顶点按顺时针给出（y 轴向下）。 */
function polygon(points: readonly Point[], radius: number): Distance {
  return (x, y) => {
    let distance = Infinity
    let inside = true
    points.forEach((a, i) => {
      const b = points[(i + 1) % points.length]
      distance = Math.min(distance, segment(x, y, a, b))
      if ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) < 0) inside = false
    })
    return (inside ? -distance : distance) - radius
  }
}

function box(left: number, top: number, right: number, bottom: number, radius: number): Distance {
  return (x, y) => {
    const dx = Math.abs(x - (left + right) / 2) - (right - left) / 2 + radius
    const dy = Math.abs(y - (top + bottom) / 2) - (bottom - top) / 2 + radius
    return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - radius
  }
}

const union = (...shapes: Distance[]): Distance => (x, y) => Math.min(...shapes.map(shape => shape(x, y)))

/** 顶部留缺口的圆环加箭头，表示向前跳一小段。 */
function seekShape(): Distance {
  const cy = 8.6
  const radius = 5.5
  const half = 0.7
  // 缺口位于右上，箭头从顶部指向右侧。
  const start: Point = [8, cy - radius]
  const gapEnd = -Math.PI / 9
  const end: Point = [8 + radius * Math.cos(gapEnd), cy + radius * Math.sin(gapEnd)]
  const ring: Distance = (x, y) => {
    const angle = Math.atan2(y - cy, x - 8)
    if (angle > -Math.PI / 2 && angle < gapEnd) {
      return Math.min(Math.hypot(x - start[0], y - start[1]), Math.hypot(x - end[0], y - end[1])) - half
    }
    return Math.abs(Math.hypot(x - 8, y - cy) - radius) - half
  }
  const arrow = polygon([[7.9, 0.9], [11.1, cy - radius], [7.9, 5.3]], 0.4)
  return union(ring, arrow)
}

/** 圆环中间的 10，仅在 24px 以上清晰可读时绘制；快退镜像时不能跟着翻转。 */
function tenShape(): Distance {
  const one: Distance = (x, y) => Math.min(
    segment(x, y, [6.3, 6.9], [6.3, 10.5]), segment(x, y, [6.3, 6.9], [5.5, 7.5])
  ) - 0.48
  const zero = box(7.7, 6.42, 10.7, 10.98, 1.5)
  return union(one, (x, y) => Math.abs(zero(x, y) + 0.48) - 0.48)
}

function shapeOf(icon: TaskbarIcon, size: number): Distance {
  // 竖直边对齐到整像素，非整数缩放下也不会发虚。
  const snap = (value: number) => Math.round(value * size / GRID) * GRID / size
  switch (icon) {
    case 'play':
      return polygon([[5, 3.4], [12.6, 8], [5, 12.6]], 0.9)
    case 'pause':
      return union(box(snap(4), snap(3), snap(7), snap(13), 0.8), box(snap(9), snap(3), snap(12), snap(13), 0.8))
    case 'prev':
    case 'next':
      return union(polygon([[3.7, 4.1], [9.1, 8], [3.7, 11.9]], 0.8), box(snap(11.4), snap(3), snap(13), snap(13), 0.6))
    default:
      return seekShape()
  }
}

/** 返回预乘 alpha 的 BGRA 像素，与 nativeImage.createFromBitmap 的约定一致。 */
export function drawTaskbarIcon(icon: TaskbarIcon, size: number, dark: boolean): Buffer {
  const pixels = Buffer.alloc(size * size * 4)
  const color = dark ? 255 : 28
  const scale = size / GRID
  const shape = shapeOf(icon, size)
  const mirrored = icon === 'prev' || icon === 'back'
  const digits = (icon === 'back' || icon === 'forward') && size >= 24 ? tenShape() : undefined
  for (let row = 0; row < size; row++) {
    for (let column = 0; column < size; column++) {
      const x = (column + 0.5) / scale
      const y = (row + 0.5) / scale
      let distance = shape(mirrored ? GRID - x : x, y)
      if (digits) distance = Math.min(distance, digits(x, y))
      const alpha = Math.max(0, Math.min(1, 0.5 - distance * scale))
      if (!alpha) continue
      const offset = (row * size + column) * 4
      pixels.fill(Math.round(color * alpha), offset, offset + 3)
      pixels[offset + 3] = Math.round(255 * alpha)
    }
  }
  return pixels
}
