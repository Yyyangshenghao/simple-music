import { coverRetryUrls } from './cover-retry'

const MAX_ENTRIES = 300
/** 原地址失败 → 换用后成功的地址；本次运行内各处再显示同一封面时直接使用。 */
const recovered = new Map<string, string>()

export function rememberRecoveredCover(src: string, url: string): void {
  recovered.delete(src)
  if (url === src) return
  recovered.set(src, url)
  if (recovered.size > MAX_ENTRIES) recovered.delete(recovered.keys().next().value!)
}

export function recoveredCover(src: string): string {
  return recovered.get(src) ?? src
}

/**
 * 用 image 依次试加载，成功的地址与 src 不同时记下并交给 use；全部失败则停止。
 * 供没有 <img> 可挂的场合使用：CSS 背景、系统媒体封面、预热。返回取消函数。
 */
export function probeCover(src: string, use?: (url: string) => void, image: HTMLImageElement = new Image()): () => void {
  let url = recoveredCover(src)
  const rest = coverRetryUrls(src).filter(candidate => candidate !== url)
  image.onload = () => {
    if (url === src) return
    rememberRecoveredCover(src, url)
    use?.(url)
  }
  image.onerror = () => {
    const next = rest.shift()
    if (next) image.src = url = next
  }
  image.src = url
  return () => { image.onload = null; image.onerror = null }
}
