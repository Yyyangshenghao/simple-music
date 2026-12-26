const REFRESH_TIMEOUT_MS = 10_000

/**
 * 绕过 HTTP 缓存重新请求图片，并用新响应覆盖原缓存条目。
 * 网易图床繁忙时返回 429 QueueFull，部分响应带一年的 max-age，浏览器会把失败长期缓存；
 * 只按原地址重新加载 <img> 永远读到这份坏缓存。
 * 这里不判断结果：跨域响应读不到状态码，成败由随后的 <img> 加载决定。
 */
export async function refreshImageCache(url: string, signal: AbortSignal): Promise<void> {
  try {
    const response = await fetch(url, {
      cache: 'reload',
      mode: 'no-cors',
      // 与 <img> 默认的凭据模式一致，确保落在同一个缓存条目上。
      credentials: 'include',
      signal: AbortSignal.any([signal, AbortSignal.timeout(REFRESH_TIMEOUT_MS)]),
    })
    await response.blob()
  } catch {
    // 网络失败或超时同样交给随后的 <img> 判定
  }
}
