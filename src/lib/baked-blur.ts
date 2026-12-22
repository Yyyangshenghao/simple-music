/**
 * 静态重度模糊图的预烘焙：把「满屏图片 + CSS blur」换成按模糊半径缩小的画布，再由合成器放大。
 * 满屏滤镜在大窗口上要常驻多张与窗口同尺寸的中间纹理（4K 级窗口实测 400MB 以上），
 * 而模糊后的画面没有高频细节，缩小后双线性放大与原画面看不出差别。
 */

/** 画布里保留的模糊半径（像素）：低于它放大后会看出采样格，高于它只是多占显存。 */
const BAKED_SIGMA = 4

/** CSS 像素到画布像素的比例；模糊太轻、缩小没有收益时返回 null，调用方继续用 CSS 滤镜。 */
export function bakedBlurScale(blur: number, dpr: number): number | null {
  if (!(blur > 0)) return null
  const scale = BAKED_SIGMA / blur
  return scale <= dpr * 0.75 ? scale : null
}

/** 滤镜串里最大的 blur 半径（px）。 */
export function filterBlur(filter: string): number {
  return Math.max(0, ...[...filter.matchAll(/blur\(\s*([\d.]+)px\s*\)/g)].map((match) => Number(match[1])))
}

/** 把滤镜串里的 blur 半径换算到画布像素，其余函数与尺寸无关，原样保留。 */
export function scaleFilterBlur(filter: string, scale: number): string {
  return filter.replace(/blur\(\s*([\d.]+)px\s*\)/g, (_, radius: string) => `blur(${+(Number(radius) * scale).toFixed(3)}px)`)
}

/** object-fit: cover 居中裁切对应的源图区域。 */
export function coverCrop(sw: number, sh: number, dw: number, dh: number): [number, number, number, number] {
  const ratio = Math.max(dw / sw, dh / sh)
  const w = dw / ratio
  const h = dh / ratio
  return [(sw - w) / 2, (sh - h) / 2, w, h]
}
