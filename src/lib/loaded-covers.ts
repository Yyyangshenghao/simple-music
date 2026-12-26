import { sizedImage } from './image-size'

const MAX_ENTRIES = 300
/** 封面身份（抹去尺寸）→ 已成功显示过的地址与实际像素。 */
const loaded = new Map<string, { src: string; width: number }>()

// 各图床的尺寸写法不同，统一缩到同一档后即可当作同一张图的标识。
const identity = (url: string) => sizedImage(url, 1)

export function rememberLoadedCover(src: string, width: number): void {
  const key = identity(src)
  const known = loaded.get(key)
  loaded.delete(key)
  loaded.set(key, known && known.width > width ? known : { src, width })
  if (loaded.size > MAX_ENTRIES) loaded.delete(loaded.keys().next().value!)
}

/**
 * 优先复用界面上已经显示过、且足够清晰的同一张封面，没有才按尺寸请求。
 * 图床对没生成过的尺寸要现场处理，繁忙时会返回 429；点开卡片时没必要再冒这个险。
 */
export function loadedCoverOr(url: string, px: number): string {
  const known = url ? loaded.get(identity(url)) : undefined
  return known && known.width >= px ? known.src : sizedImage(url, px)
}
