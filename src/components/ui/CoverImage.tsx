import { useEffect, useState, type ImgHTMLAttributes, type ReactNode } from 'react'
import { refreshImageCache } from '../../lib/image-cache-refresh'
import { rememberLoadedCover } from '../../lib/loaded-covers'

/** 每次重试前的等待；上游排队已满时失败率高但恢复快，先短后长。 */
export const COVER_RETRY_DELAYS_MS = [400, 1500]
/** 一屏封面会同时失败，按等待时长随机错开，避免又一起挤上去。 */
export const COVER_RETRY_JITTER = 1
/** 顶替裂图图标的透明图，保留图片自身的尺寸与底色。 */
export const BLANK_IMAGE = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'

interface CoverImageProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> {
  /** 已按显示尺寸处理过的地址；为空时直接显示占位。 */
  src: string | undefined
  /** 没有封面或重试后仍加载失败时的占位；不传则失败后留一张同尺寸的透明图，布局不跳动。 */
  fallback?: ReactNode
  /** 叠在封面上的标识，只跟随图片显示，不叠在占位上。 */
  overlay?: ReactNode
}

/** 远程封面：加载失败后绕过缓存重试，仍失败则显示占位，不露出裂图图标。 */
export function CoverImage({ src, fallback, overlay, alt = '', onLoad, onError, ...rest }: CoverImageProps) {
  // 进度跟着地址走而不用 key 重挂：换封面时沿用同一个 img，新图解码前旧图仍在，不闪空白。
  const [progress, setProgress] = useState({ src, failures: 0, waiting: false })
  const { failures, waiting } = progress.src === src ? progress : { failures: 0, waiting: false }
  const failed = failures > COVER_RETRY_DELAYS_MS.length

  useEffect(() => {
    if (!waiting || !src) return
    const abort = new AbortController()
    const delay = COVER_RETRY_DELAYS_MS[failures - 1]
    const timer = setTimeout(() => {
      void refreshImageCache(src, abort.signal).then(() => {
        if (!abort.signal.aborted) setProgress({ src, failures, waiting: false })
      })
    }, delay * (1 + Math.random() * COVER_RETRY_JITTER))
    return () => { clearTimeout(timer); abort.abort() }
  }, [src, failures, waiting])

  if (!src || (failed && fallback !== undefined)) return <>{fallback}</>
  const blank = waiting || failed
  return <>
    <img
      {...rest}
      src={blank ? BLANK_IMAGE : src}
      alt={alt}
      onLoad={blank ? undefined : (event) => {
        rememberLoadedCover(src, event.currentTarget.naturalWidth)
        onLoad?.(event)
      }}
      onError={blank ? undefined : (event) => {
        setProgress({ src, failures: failures + 1, waiting: failures < COVER_RETRY_DELAYS_MS.length })
        onError?.(event)
      }}
    />
    {overlay}
  </>
}
