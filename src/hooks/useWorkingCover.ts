import { useEffect, useState } from 'react'
import { coverRetryUrls } from '../lib/cover-retry'

/** 依次试加载，把第一个能用的地址交给调用方；原地址可用时不回调。返回取消函数。 */
export function probeCover(src: string, use: (url: string) => void): () => void {
  const image = new Image()
  const rest = coverRetryUrls(src)
  image.onload = () => { if (image.src !== src) use(image.src) }
  image.onerror = () => {
    const next = rest.shift()
    if (next) image.src = next
  }
  image.src = src
  return () => { image.onload = null; image.onerror = null }
}

/** CSS 背景图没有失败事件：旁路探测同一地址，失败时换成备用地址。 */
export function useWorkingCover(src: string): string {
  const [working, setWorking] = useState({ src, url: src })
  useEffect(() => {
    if (src) return probeCover(src, url => setWorking({ src, url }))
  }, [src])
  return working.src === src ? working.url : src
}
