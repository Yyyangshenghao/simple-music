import * as THREE from 'three'

/**
 * 柔和圆点精灵纹理(干净圆点带衰减缘,无外圈 glow)。
 * 封面粒子云与 3D 舞台歌词的星点共用;模块级缓存。使用方卸载时调 releaseDotSpriteTexture:
 * three 会在纹理上为每个用过它的渲染器挂 dispose 监听，不释放就会把已卸载的渲染器、GL 上下文和画布一直留着。
 */
let cached: THREE.CanvasTexture | null = null

export function getDotSpriteTexture(): THREE.CanvasTexture {
  if (cached) return cached
  const cv = document.createElement('canvas')
  cv.width = cv.height = 64
  const ctx = cv.getContext('2d')!
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 31)
  g.addColorStop(0.0, 'rgba(255,255,255,0.96)')
  g.addColorStop(0.42, 'rgba(255,255,255,0.78)')
  g.addColorStop(0.72, 'rgba(255,255,255,0.22)')
  g.addColorStop(1.0, 'rgba(255,255,255,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 64, 64)
  cached = new THREE.CanvasTexture(cv)
  cached.minFilter = THREE.LinearFilter
  cached.magFilter = THREE.LinearFilter
  return cached
}

/** 释放各渲染器里的 GL 纹理并摘掉它们的监听；纹理对象保留，下次使用时自动重新上传。 */
export function releaseDotSpriteTexture(): void {
  cached?.dispose()
}
