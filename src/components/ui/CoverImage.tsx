import { useEffect, useState, type ImgHTMLAttributes, type ReactNode } from 'react'

const RETRY_DELAY_MS = 1500
// 图床限流时一屏封面会同时失败，错开重试时间，避免再次一起撞上限流。
const RETRY_JITTER_MS = 1500
/** 等待重试时顶替裂图图标，保留图片自身的尺寸与底色。 */
const BLANK_IMAGE = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'

interface CoverImageProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'onError'> {
  /** 已按显示尺寸处理过的地址；为空时直接显示占位。 */
  src: string
  /** 没有封面或重试后仍加载失败时的占位。 */
  fallback?: ReactNode
  /** 叠在封面上的标识，只跟随图片显示，不叠在占位上。 */
  overlay?: ReactNode
}

/** 远程封面：加载失败后稍等重试一次，仍失败则显示占位，不露出裂图图标。 */
export function CoverImage(props: CoverImageProps) {
  if (!props.src) return <>{props.fallback}</>
  return <RetryingImage key={props.src} {...props} />
}

function RetryingImage({ src, fallback, overlay, alt = '', ...rest }: CoverImageProps) {
  const [phase, setPhase] = useState<'first' | 'waiting' | 'retry' | 'failed'>('first')

  useEffect(() => {
    if (phase !== 'waiting') return
    const timer = window.setTimeout(() => setPhase('retry'), RETRY_DELAY_MS + Math.random() * RETRY_JITTER_MS)
    return () => window.clearTimeout(timer)
  }, [phase])

  if (phase === 'failed') return <>{fallback}</>
  return <>
    <img
      {...rest}
      src={phase === 'waiting' ? BLANK_IMAGE : src}
      alt={alt}
      onError={() => setPhase((current) => current === 'first' ? 'waiting' : current === 'retry' ? 'failed' : current)}
    />
    {overlay}
  </>
}
