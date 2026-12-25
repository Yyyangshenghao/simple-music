import type { RouteHandler } from '../types'
import { readJson, sendJson } from '../lib/http'
import { CHORUS_SOURCES, getChorus, normalizeChorus, saveChorus, type ChorusSource } from '../lib/chorus'

const MAX_ID_LENGTH = 256

function identityOf(source: unknown, id: unknown): { source: ChorusSource; id: string } | null {
  const known = CHORUS_SOURCES.find(item => item === source)
  const value = String(id ?? '').trim()
  if (!known || !value || value.length > MAX_ID_LENGTH) return null
  if (known === 'netease' && !/^\d+$/.test(value)) return null
  if ((known === 'qq' || known === 'kugou') && !/^\w+$/.test(value)) return null
  return { source: known, id: value }
}

/**
 * 歌曲高潮区间（毫秒）：
 * - GET /api/chorus?source&id → { chorus: { start, end, via } | null }，没有标注为 null；上游失败 502。
 * - POST /api/chorus { source, id, start, end, via }：保存跨平台匹配（match）或音频分析（audio）的结果。
 */
export const chorusRoutes: RouteHandler = async (req, res, url, ctx) => {
  if (url.pathname !== '/api/chorus') return false
  if (req.method === 'POST') {
    const body = await readJson<Record<string, unknown> | null>(req).catch(() => null)
    const identity = identityOf(body?.source, body?.id)
    const chorus = body && (body.via === 'match' || body.via === 'audio') ? normalizeChorus(body.start, body.end, body.via) : null
    if (!identity || !chorus) {
      sendJson(res, { error: 'INVALID_PARAMS' }, 400)
      return true
    }
    saveChorus(ctx.userDataDir, identity.source, identity.id, chorus)
    sendJson(res, { ok: true })
    return true
  }
  if (req.method && req.method !== 'GET') {
    sendJson(res, { error: 'METHOD_NOT_ALLOWED' }, 405)
    return true
  }
  const identity = identityOf(url.searchParams.get('source'), url.searchParams.get('id'))
  if (!identity) {
    sendJson(res, { error: 'INVALID_PARAMS' }, 400)
    return true
  }
  try {
    sendJson(res, { chorus: await getChorus(ctx.userDataDir, identity.source, identity.id) })
  } catch (error) {
    console.warn('[Chorus]', identity.source, error instanceof Error ? error.message : error)
    sendJson(res, { error: 'UPSTREAM_FAILED' }, 502)
  }
  return true
}
