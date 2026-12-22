import { useEffect, useLayoutEffect, useRef, type CSSProperties } from 'react'
import { bakedBlurScale, coverCrop, filterBlur, scaleFilterBlur } from '../../lib/baked-blur'

interface BakedBlurImageProps {
  src: string
  /** 作用在图片上的完整滤镜；以 `--` 开头时读取画布上的同名 CSS 变量。 */
  filter: string
  /** 接在变量滤镜之后的附加滤镜。 */
  extraFilter?: string
  /** 变化时重新烘焙，用于 CSS 变量随主题切换的场景。 */
  revision?: unknown
  crossOrigin?: 'anonymous'
  className?: string
  style?: CSSProperties
  onLoad?(image: HTMLImageElement): void
}

/** 铺满容器（等价于 object-fit: cover）的静态模糊图，画面与 CSS 滤镜一致，见 lib/baked-blur。 */
export function BakedBlurImage({ src, filter, extraFilter = '', revision, crossOrigin, className, style, onLoad }: BakedBlurImageProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const imageRef = useRef<HTMLImageElement | null>(null)
  const loadRef = useRef(onLoad)
  const drawRef = useRef(() => {})

  useLayoutEffect(() => { loadRef.current = onLoad }, [onLoad])

  useLayoutEffect(() => {
    drawRef.current = () => {
      const canvas = canvasRef.current
      const image = imageRef.current
      if (!canvas || !image) return
      // 布局尺寸不受 transform 影响，与 CSS 滤镜的作用尺寸一致。
      const { offsetWidth: boxWidth, offsetHeight: boxHeight } = canvas
      if (!boxWidth || !boxHeight || !image.naturalWidth || !image.naturalHeight) return
      const base = filter.startsWith('--') ? getComputedStyle(canvas).getPropertyValue(filter).trim() : filter
      const resolved = `${base} ${extraFilter}`.trim()
      const scale = bakedBlurScale(filterBlur(resolved), window.devicePixelRatio) ?? window.devicePixelRatio
      const width = Math.max(1, Math.round(boxWidth * scale))
      const height = Math.max(1, Math.round(boxHeight * scale))
      // 重设尺寸会清空画布，与下面的绘制在同一帧完成，不会闪空。
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext('2d')
      if (!context) return
      context.imageSmoothingQuality = 'high'
      context.filter = scaleFilterBlur(resolved, scale) || 'none'
      context.drawImage(image, ...coverCrop(image.naturalWidth, image.naturalHeight, width, height), 0, 0, width, height)
    }
    drawRef.current()
  }, [filter, extraFilter, revision])

  useEffect(() => {
    const image = new Image()
    if (crossOrigin) image.crossOrigin = crossOrigin
    image.onload = () => {
      imageRef.current = image
      drawRef.current()
      loadRef.current?.(image)
    }
    image.src = src
    return () => { image.onload = null }
  }, [src, crossOrigin])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || typeof ResizeObserver === 'undefined') return
    // 回调在绘制前执行，窗口缩放时画面不会先被拉伸再纠正。
    const observer = new ResizeObserver(() => drawRef.current())
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [])

  return <canvas ref={canvasRef} className={className} style={style} aria-hidden="true" />
}
