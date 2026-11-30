import { useEffect, useState } from 'react'

const LARGE_RENDER_VIEWPORT = [
  '(min-width: 1600px) and (min-height: 900px) and (min-resolution: 1.5dppx)',
  '(min-width: 1280px) and (min-height: 720px) and (min-resolution: 2.5dppx)',
  '(min-width: 2560px) and (min-height: 1440px)'
].join(', ')

/** 只在视口跨过高像素边界时更新，跨屏和系统缩放切换也生效。 */
export function useLargeRenderViewport(): boolean {
  const [large, setLarge] = useState(() => typeof window !== 'undefined' && window.matchMedia?.(LARGE_RENDER_VIEWPORT).matches === true)
  useEffect(() => {
    if (!window.matchMedia) return
    const media = window.matchMedia(LARGE_RENDER_VIEWPORT)
    const sync = () => setLarge(media.matches)
    media.addEventListener('change', sync)
    sync()
    return () => media.removeEventListener('change', sync)
  }, [])
  return large
}
