/**
 * 封面加载失败后依次换用的地址，渲染层与本地封面代理共用。
 * 网易图床对没生成过的尺寸要现场处理，繁忙时返回 429 QueueFull，且部分响应带一年的 max-age：
 * 浏览器和 CDN 节点都会把失败缓存下来，同一地址重试多少次都是 429。
 * 各主机的缓存互不相通，所以先换主机；仍失败再取不经处理的原图。
 */
export function coverRetryUrls(src: string): string[] {
  let url: URL
  try { url = new URL(src) } catch { return [] }
  const host = /^p(\d+)(\.music\.12[67]\.net)$/.exec(url.hostname)
  if (!host) return []
  url.hostname = `p${host[1] === '1' ? 3 : 1}${host[2]}`
  const swapped = url.toString()
  if (!url.searchParams.has('param')) return [swapped]
  url.searchParams.delete('param')
  return [swapped, url.toString()]
}
