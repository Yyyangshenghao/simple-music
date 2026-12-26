import { afterEach, describe, expect, it, vi } from 'vitest'
import { refreshImageCache } from './image-cache-refresh'

const url = 'http://p4.music.126.net/a.jpg?param=176y176'
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

describe('刷新图片缓存', () => {
  it('绕过已缓存的失败响应，地址与凭据模式保持和 <img> 一致', async () => {
    const blob = vi.fn(async () => new Blob())
    const fetch = vi.fn(async () => ({ blob }))
    vi.stubGlobal('fetch', fetch)
    await refreshImageCache(url, new AbortController().signal)
    expect(fetch).toHaveBeenCalledWith(url, expect.objectContaining({ cache: 'reload', mode: 'no-cors', credentials: 'include' }))
    expect(blob).toHaveBeenCalledOnce()
  })

  it('网络失败不抛出', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    await expect(refreshImageCache(url, new AbortController().signal)).resolves.toBeUndefined()
  })

  it('调用方取消时中断请求', async () => {
    const abort = new AbortController()
    let signal!: AbortSignal
    vi.stubGlobal('fetch', vi.fn((_: string, init: RequestInit) => {
      signal = init.signal!
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
    }))
    const pending = refreshImageCache(url, abort.signal)
    abort.abort()
    await pending
    expect(signal.aborted).toBe(true)
  })
})
