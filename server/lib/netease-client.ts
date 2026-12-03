import * as NCM from 'NeteaseCloudMusicApi'
import { createRequire } from 'node:module'
import type { ServerContext } from '../types'
import { getCookie, clearCookie } from './cookie'
import { deviceHex } from './device-identity'
import { installNeteaseProxy } from './netease-proxy'
import { BILIBILI_REFERER, isBilibiliMediaHost } from './bilibili-client'

export const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'

// ---------- NeteaseCloudMusicApi 调用封装 ----------
// NCM 的响应 body 带索引签名，统一视为 Record<string, unknown> 处理。
export interface NcmResponse {
  status: number
  body: Record<string, unknown>
  cookie: string[]
}
type NcmParams = Record<string, unknown>
type NcmFn = (params: NcmParams) => Promise<NcmResponse>

// NeteaseCloudMusicApi 是 CommonJS 包：ESM 下 `import * as NCM` 会把接口函数
// 放在 `NCM.default` 上，命名空间本身只有 default/get。这里统一解包到接口表。
const ncmNs = NCM as unknown as Record<string, unknown>
const ncmTable = (ncmNs.default as Record<string, unknown> | undefined) ?? ncmNs
// NCM 走 axios，不读 undici 全局 dispatcher；默认出口由 netease-proxy 的拦截器接管。
installNeteaseProxy()

/** 与原项目 `typeof fn === 'function'` 等价的可用性探测。 */
export function has(name: string): boolean {
  return typeof ncmTable[name] === 'function'
}

/** 游客请求带固定设备字段，否则 NCM 每次请求都会生成新的随机值；已登录账号不改动。 */
export function withGuestDevice(params: NcmParams): NcmParams {
  const cookie = params.cookie
  if (typeof cookie === 'string' ? /(?:^|;\s*)MUSIC_U=/.test(cookie) : !!asObj(cookie).MUSIC_U) return params
  const nuid = deviceHex('netease:nuid').slice(0, 32)
  const mark = deviceHex('netease:wnmcid').slice(0, 6).replace(/\d/g, digit => 'abcdefghij'[Number(digit)])
  const device: Record<string, string> = {
    _ntes_nuid: nuid,
    _ntes_nnid: `${nuid},1700000000000`,
    WNMCID: `${mark}.1700000000000.01.0`,
    deviceId: deviceHex('netease:device').slice(0, 32).toUpperCase(),
  }
  if (typeof cookie === 'string') {
    const present = parseCookieString(cookie)
    const added = Object.entries(device).filter(([key]) => !present[key]).map(([key, value]) => `${key}=${value}`)
    return { ...params, cookie: [cookie, ...added].filter(Boolean).join('; ') }
  }
  return { ...params, cookie: { ...device, ...asObj(cookie) } }
}

/** 调用 NCM 接口；未导出时抛错（仅用于必然存在的接口）。 */
/**
 * NCM 的 playlist_detail 把 n 写死为 100000：大歌单会附带全部曲目详情（870 首约 2MB、近 1 秒）。
 * 只要歌单信息与 trackIds 时传 n（通常 0），按同一接口与 NCM 自己的请求、Cookie 处理发出。
 */
let ncmInternals: { request: NcmRequest; option: (query: NcmParams) => unknown; cookieToJson: (cookie: string) => Record<string, unknown> } | null = null
type NcmRequest = (uri: string, data: Record<string, unknown>, options: unknown) => Promise<NcmResponse>
function playlistDetailWithLimit(params: NcmParams): Promise<NcmResponse> {
  if (!ncmInternals) {
    const require = createRequire(import.meta.url)
    ncmInternals = {
      request: require('NeteaseCloudMusicApi/util/request.js'),
      option: require('NeteaseCloudMusicApi/util/option.js'),
      cookieToJson: require('NeteaseCloudMusicApi/util/index.js').cookieToJson,
    }
  }
  const { request, option, cookieToJson } = ncmInternals
  const query = { ...params, cookie: typeof params.cookie === 'string' ? cookieToJson(params.cookie) : params.cookie ?? {} }
  return request('/api/v6/playlist/detail', { id: params.id, n: params.n, s: params.s ?? 8 }, option(query))
}

export function call(name: string, params: NcmParams): Promise<NcmResponse> {
  const fn = name === 'playlist_detail' && typeof params.n === 'number' ? playlistDetailWithLimit : ncmTable[name]
  if (typeof fn !== 'function') throw new Error(`${name} not available`)
  return (fn as NcmFn)(withGuestDevice(params)).catch((err: unknown) => {
    // NCM 自己的 [ERR] 日志不带接口名，这里补一行便于定位风控(-460)等失败来源。
    const body = asObj(asObj(err).body)
    console.warn('[NCM]', name, 'failed:', body.code ?? asObj(err).status, 'logged-in:', /MUSIC_U=/.test(String(params.cookie ?? '')))
    throw err
  })
}

// ---------- 通用取值收窄 ----------
export function isObj(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}
export function asObj(v: unknown): Record<string, unknown> {
  return isObj(v) ? v : {}
}
export function asArr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : []
}
export function asStr(v: unknown): string {
  return v == null ? '' : String(v)
}
export function asNum(v: unknown): number {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

// ---------- Cookie 规范化 ----------
const COOKIE_ATTRIBUTE_NAMES = new Set([
  'path',
  'domain',
  'expires',
  'max-age',
  'samesite',
  'secure',
  'httponly',
])
function collectCookiePair(picked: Map<string, string>, key: unknown, value: unknown): void {
  const k = String(key || '').trim()
  if (!k || COOKIE_ATTRIBUTE_NAMES.has(k.toLowerCase())) return
  if (value === null || value === undefined) return
  picked.set(k, String(value).trim())
}
function collectCookieInput(input: unknown, picked: Map<string, string>): void {
  if (input === null || input === undefined) return
  if (Array.isArray(input)) {
    input.forEach((item) => collectCookieInput(item, picked))
    return
  }
  if (typeof input === 'object') {
    const obj = input as Record<string, unknown>
    if (obj.name && Object.prototype.hasOwnProperty.call(obj, 'value')) {
      collectCookiePair(picked, obj.name, obj.value)
      return
    }
    Object.keys(obj).forEach((key) => {
      const value = obj[key]
      if (value && typeof value === 'object' && Object.prototype.hasOwnProperty.call(value, 'value')) {
        collectCookiePair(picked, key, (value as Record<string, unknown>).value)
      } else if (typeof value !== 'object') {
        collectCookiePair(picked, key, value)
      }
    })
    return
  }
  String(input)
    .split(/\r?\n/)
    .forEach((line) => {
      line.split(';').forEach((part) => {
        const raw = String(part || '').trim()
        const idx = raw.indexOf('=')
        if (idx <= 0) return
        collectCookiePair(picked, raw.slice(0, idx), raw.slice(idx + 1))
      })
    })
}
export function normalizeCookieHeader(input: unknown): string {
  const picked = new Map<string, string>()
  collectCookieInput(input, picked)
  return Array.from(picked.entries())
    .filter(([key, value]) => key && value != null && String(value) !== '')
    .map(([key, value]) => `${key}=${value}`)
    .join('; ')
}
export function parseCookieString(cookieText: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  String(cookieText || '')
    .split(';')
    .forEach((part) => {
      const raw = String(part || '').trim()
      if (!raw) return
      const idx = raw.indexOf('=')
      if (idx <= 0) return
      const key = raw.slice(0, idx).trim()
      const value = raw.slice(idx + 1).trim()
      if (key) out[key] = value
    })
  return out
}
export function readCookieFromResponse(resp: unknown): string {
  const r = asObj(resp)
  const body = asObj(r.body)
  const data = asObj(body.data)
  const candidates: unknown[] = [r.cookie, body.cookie, data.cookie, data.cookies]
  for (const candidate of candidates) {
    const cookie = normalizeCookieHeader(candidate)
    if (cookie) return cookie
  }
  return ''
}

// ---------- API code/message 归一 ----------
export function normalizeApiCode(payload: unknown): number {
  const p = asObj(payload)
  const body = isObj(p.body) ? p.body : p
  const inner = asObj(body.body)
  return Number(asNum(body.code) || asNum(inner.code) || asNum(p.status) || 0)
}
export function normalizeApiMessage(payload: unknown): string {
  const p = asObj(payload)
  const body = isObj(p.body) ? p.body : p
  const inner = asObj(body.body)
  return (
    asStr(body.message || body.msg || body.error) ||
    asStr(inner.message || inner.msg || inner.error) ||
    ''
  )
}

/**
 * 上游抛错是否为"资源不存在"(歌单被删等)。
 * 供路由把"查无"与"上游瞬时故障"区分成 404/500:调用方据此决定
 * 清缓存/新建(404)还是把错误抛给用户(500),避免一次网络抖动被误判成
 * "歌单没了"而往账号里再建一个同名单孤儿歌单。
 */
export function isUpstreamNotFoundError(err: unknown): boolean {
  if (normalizeApiCode(err) === 404) return true
  const text = normalizeApiMessage(err) || (err instanceof Error ? err.message : asStr(err))
  return /404|歌单不存在|无此歌单|没有此歌单|not\s*found/i.test(text)
}

// ---------- 业务: 数据映射 ----------
export interface MappedArtist {
  id: unknown
  name: string
  /** 歌手别名与译名（alias / tns），供跨平台同曲匹配；没有时省略。 */
  aliases?: string[]
}
export function mapArtists(raw: unknown): MappedArtist[] {
  return asArr(raw)
    .map((a) => {
      const o = asObj(a)
      const name = asStr(o.name)
      const aliases = [...new Set([...asArr(o.alias ?? o.alia), ...asArr(o.tns)].map(asStr).filter((alias) => alias && alias !== name))]
      return aliases.length ? { id: o.id, name, aliases } : { id: o.id, name }
    })
    .filter((a) => a.name)
}

export interface MappedSong {
  provider: string
  source: string
  type: string
  id: unknown
  name: unknown
  artist: string
  artists: MappedArtist[]
  artistId: unknown
  album: string
  cover: string
  duration: number
  fee: unknown
  /** 仅按歌词搜索时有：命中的歌词片段。 */
  lyricSnippet?: string
}
export function mapSongRecord(song: unknown): MappedSong {
  const s = asObj(song)
  const artists = mapArtists(s.ar ?? s.artists)
  const album = asObj(s.al ?? s.album)
  return {
    provider: 'netease',
    source: 'netease',
    type: 'song',
    id: s.id,
    name: s.name,
    artist: artists.map((a) => a.name).join(' / '),
    artists,
    artistId: artists[0] && artists[0].id,
    album: asStr(album.name),
    cover: asStr(album.picUrl || album.coverUrl),
    duration: asNum(s.dt || s.duration),
    fee: s.fee,
  }
}

/** 网易云目录里的明确下架版本：保留 VIP/付费歌曲，只排除平台已标记无版权的记录。 */
export function isNeteaseSongAvailable(song: unknown): boolean {
  const item = asObj(song)
  const privilege = asObj(item.privilege)
  const songStatus = Number(item.st)
  const privilegeStatus = Number(privilege.st)
  if (Number.isFinite(songStatus) && songStatus < 0) return false
  if (Number.isFinite(privilegeStatus) && privilegeStatus < 0) return false
  return item.noCopyrightRcmd == null
}

export interface MappedPlaylist {
  provider: string
  source: string
  type: string
  id: unknown
  name: string
  cover: string
  trackCount: number
  playCount: number
  creator: string
  tag: string
  description: string
}
export function mapDiscoverPlaylist(playlist: unknown, tag?: string): MappedPlaylist {
  const pl = asObj(playlist)
  const creator = asObj(pl.creator || pl.user)
  const id = pl.id || pl.resourceId || pl.creativeId
  const uiImage = asObj(asObj(pl.uiElement).image)
  return {
    provider: 'netease',
    source: 'netease',
    type: 'playlist',
    id,
    name: asStr(pl.name || pl.title),
    cover: asStr(pl.picUrl || pl.coverImgUrl || pl.coverUrl || uiImage.imageUrl),
    trackCount: asNum(pl.trackCount || pl.songCount || pl.programCount),
    playCount: asNum(pl.playCount || pl.playcount),
    creator: asStr(creator.nickname || creator.name),
    tag: tag || asStr(pl.alg),
    description: asStr(pl.copywriter || pl.description),
  }
}

export interface MappedPodcastRadio {
  id: unknown
  rid: unknown
  name: string
  cover: string
  desc: string
  djName: string
  category: string
  programCount: number
  subCount: number
}
export function mapPodcastRadio(radio: unknown): MappedPodcastRadio {
  const r = asObj(radio)
  const dj = asObj(r.dj || r.djSimple || r.djUser || r.creator)
  const id = r.id || r.rid || r.radioId
  return {
    id,
    rid: id,
    name: asStr(r.name || r.radioName),
    cover: asStr(r.picUrl || r.picURL || r.coverUrl || r.coverImgUrl || r.avatarUrl),
    desc: asStr(r.desc || r.description || r.rcmdText),
    djName: asStr(dj.nickname || r.djName || r.nickname),
    category: asStr(r.category || r.categoryName),
    programCount: asNum(r.programCount || r.programNum || r.programCnt),
    subCount: asNum(r.subCount || r.subedCount || r.subscriberCount),
  }
}

function lowSignalText(value: unknown): string {
  return String(value || '').trim().toLowerCase()
}
export function isLowSignalPodcastItem(item: unknown): boolean {
  const o = asObj(item)
  const name = lowSignalText(o.name || o.title || o.radioName)
  const sub = lowSignalText(o.djName || o.category || o.desc || o.sub)
  const text = name + ' ' + sub
  return /购买播客|付费精品|qzone|空间背景音乐|背景音乐|四只烤翅|试纸烤翅/i.test(text)
}

// ---------- 音频/封面代理 header ----------
export function audioProxyHeadersFor(audioUrl: string, range: string): Record<string, string> {
  const headers: Record<string, string> = { 'User-Agent': UA, Referer: 'https://music.163.com/' }
  try {
    const host = new URL(audioUrl).hostname.toLowerCase()
    if (host.includes('qq.com') || host.includes('qpic.cn')) headers.Referer = 'https://y.qq.com/'
    else if (isBilibiliMediaHost(host)) headers.Referer = BILIBILI_REFERER
    // 汽水音乐的抖音点播 CDN 拒绝外站 Referer。
    else if (host.endsWith('.douyinvod.com') || host.endsWith('.douyinpic.com')) headers.Referer = 'https://www.qishui.com/'
  } catch {
    /* ignore */
  }
  if (range) headers.Range = range
  return headers
}
export function audioContentTypeForUrl(audioUrl: string, upstreamType: string | null): string {
  let pathname = ''
  try {
    pathname = new URL(audioUrl).pathname.toLowerCase()
  } catch {
    /* ignore */
  }
  if (/\.flac$/.test(pathname)) return 'audio/flac'
  if (/\.mp3$/.test(pathname)) return 'audio/mpeg'
  if (/\.(m4a|mp4|m4s)$/.test(pathname)) return 'audio/mp4'
  if (/\.ogg$/.test(pathname)) return 'audio/ogg'
  if (/\.wav$/.test(pathname)) return 'audio/wav'
  return upstreamType || 'audio/mpeg'
}

// ---------- 音质偏好 / 播放限制 ----------
export interface PlaybackRestriction {
  provider: string
  category: string
  action: string
  message: string
  [k: string]: unknown
}
export function playbackRestriction(
  provider: string,
  category: string,
  message: string,
  action?: string,
  extra?: Record<string, unknown>
): PlaybackRestriction {
  return { provider, category, action: action || '', message, ...(extra || {}) }
}
export function classifyNeteasePlaybackRestriction(
  lastData: unknown,
  loginInfo: LoginInfo | null
): PlaybackRestriction {
  const loggedIn = !!(loginInfo && loginInfo.loggedIn)
  const d = asObj(lastData)
  const fee = Number(d.fee)
  const code = Number(d.code)
  const freeTrial = d.freeTrialInfo
  if (!loggedIn) {
    return playbackRestriction('netease', 'login_required', '网易云需要登录后尝试获取完整播放地址', 'login', { code, fee })
  }
  if (freeTrial) {
    return playbackRestriction('netease', 'trial_only', '网易云仅返回试听片段，完整播放需要会员或购买', 'upgrade', { code, fee })
  }
  if (fee === 1) {
    return playbackRestriction('netease', 'vip_required', '网易云歌曲需要 VIP 权限，当前无法获取完整播放地址', 'upgrade', { code, fee })
  }
  if (fee === 4 || fee === 8) {
    return playbackRestriction('netease', 'paid_required', '网易云歌曲需要单曲、专辑购买或更高权限', 'purchase', { code, fee })
  }
  if (code === 404 || code === 403) {
    return playbackRestriction('netease', 'copyright_unavailable', '网易云版权暂不可播，换源或稍后重试会更稳', 'switch_source', { code, fee })
  }
  return playbackRestriction(
    'netease',
    'url_unavailable',
    '网易云没有返回可播放地址，可能是版权、会员或地区限制',
    loggedIn ? 'switch_source' : 'login',
    { code, fee }
  )
}

interface QualityCandidate {
  level: string
  br: number
  label: string
  svip?: boolean
  /** 音效变体档（环绕声 / 鲸云音效），不是更高保真；「最高」不取。 */
  effect?: boolean
}
const NETEASE_QUALITY_CANDIDATES: QualityCandidate[] = [
  { level: 'jymaster', br: 1999000, label: '超清母带', svip: true },
  // sky/jyeffect 是音效变体档(码率高于 hires):无母带的歌请求 jymaster 时上游常降级返回 jyeffect
  { level: 'sky', br: 1999000, label: '沉浸环绕声', svip: true, effect: true },
  { level: 'jyeffect', br: 1999000, label: '鲸云音效', effect: true },
  { level: 'hires', br: 1999000, label: '高清臻音' },
  { level: 'lossless', br: 1411000, label: '无损' },
  { level: 'exhigh', br: 999000, label: '极高' },
  { level: 'higher', br: 192000, label: '较高' },
  { level: 'standard', br: 128000, label: '标准' },
]
export function normalizeQualityPreference(value: unknown): string {
  const raw = String(value || '').toLowerCase().trim()
  // max = 逐首歌取实际可得的最高保真档(跳过音效变体);candidates 里无此 level,findIndex 落空后从头(母带)开始整链回退
  if (['max', 'best', 'highest', 'auto'].includes(raw)) return 'max'
  if (['jymaster', 'master', 'studio', 'svip'].includes(raw)) return 'jymaster'
  if (['sky', 'surround'].includes(raw)) return 'sky'
  if (['jyeffect', 'effect'].includes(raw)) return 'jyeffect'
  if (['hires', 'hi-res', 'highres', 'zhenyin', 'spatial'].includes(raw)) return 'hires'
  if (['lossless', 'flac', 'sq'].includes(raw)) return 'lossless'
  if (['exhigh', 'high', '320', '320k', 'hq'].includes(raw)) return 'exhigh'
  if (['higher', 'medium', '192', '192k'].includes(raw)) return 'higher'
  // aac 是 QQ 侧的兜底档,网易无对应 level,跨音源沿用偏好时归入标准
  if (['standard', 'normal', '128', '128k', 'std', 'aac'].includes(raw)) return 'standard'
  return 'hires'
}
function qualityCandidatesFrom(target: string, candidates: QualityCandidate[]): QualityCandidate[] {
  const t = normalizeQualityPreference(target)
  let start = candidates.findIndex((item) => item.level === t)
  if (start < 0) start = 0
  return candidates.slice(start)
}
export function hasNeteaseSvip(loginInfo: LoginInfo | null): boolean {
  return !!(
    loginInfo &&
    loginInfo.loggedIn &&
    (loginInfo.vipLevel === 'svip' || loginInfo.isSvip || Number(loginInfo.vipType || 0) >= 10)
  )
}

// ---------- 登录态 / 用户信息 ----------
export interface VipInfo {
  vipType: number
  vipLevel: string
  isVip: boolean
  isSvip: boolean
  vipLabel: string
}
export interface LoginInfo extends Partial<VipInfo> {
  loggedIn: boolean
  userId?: string | number
  nickname?: string
  avatar?: string
  hasCookie?: boolean
  pendingProfile?: boolean
}

function firstPositiveNumberFrom(objects: unknown[], keys: string[]): number {
  for (const obj of objects) {
    if (!isObj(obj)) continue
    for (const key of keys) {
      const value = Number(obj[key])
      if (Number.isFinite(value) && value > 0) return value
    }
  }
  return 0
}
function collectStringValues(value: unknown, out: string[], depth: number): string[] {
  if (depth > 4 || value == null) return out
  if (typeof value === 'string') {
    if (value) out.push(value)
    return out
  }
  if (Array.isArray(value)) {
    value.forEach((item) => collectStringValues(item, out, depth + 1))
    return out
  }
  if (typeof value === 'object') {
    Object.keys(value as Record<string, unknown>).forEach((key) =>
      collectStringValues((value as Record<string, unknown>)[key], out, depth + 1)
    )
  }
  return out
}
function collectVipStringValues(value: unknown, out: string[], depth: number): string[] {
  if (depth > 4 || value == null) return out
  if (Array.isArray(value)) {
    value.forEach((item) => collectVipStringValues(item, out, depth + 1))
    return out
  }
  if (typeof value !== 'object') return out
  const obj = value as Record<string, unknown>
  Object.keys(obj).forEach((key) => {
    const child = obj[key]
    if (/vip|svip|member|associator|privilege|right|level|package|label|title|type/i.test(key)) {
      collectStringValues(child, out, depth + 1)
    } else if (child && typeof child === 'object') {
      collectVipStringValues(child, out, depth + 1)
    }
  })
  return out
}
function normalizeNeteaseVip(profile: unknown, account: unknown, extra: unknown): VipInfo {
  const p = asObj(profile)
  const a = asObj(account)
  const e = asObj(extra)
  const vipInfo = asObj(p.vipInfo || p.vipinfo || a.vipInfo || a.vipinfo || e.vipInfo || e.vipinfo)
  const objects = [a, p, vipInfo, e]
  const vipType = firstPositiveNumberFrom(objects, [
    'vipType', 'vip_type', 'viptype', 'musicVipType', 'music_vip_type',
    'musicVipLevel', 'music_vip_level', 'redVipLevel', 'red_vip_level',
    'blackVipLevel', 'black_vip_level', 'luxuryVipLevel', 'luxury_vip_level',
    'svipType', 'svip_type',
  ])
  const text = collectVipStringValues({ account: a, profile: p, vipInfo, extra: e }, [], 0)
    .join(' ')
    .toLowerCase()
  const svipFlag =
    objects.some(
      (obj) =>
        obj.isSvip === true ||
        obj.is_svip === true ||
        obj.svip === true ||
        Number(obj.isSvip || obj.is_svip || obj.svip || obj.svipType || obj.svip_type || 0) > 0
    ) || /svip|supervip|super_vip|blackvip|black_vip|黑胶svip|超级会员/.test(text)
  const vipFlag =
    objects.some(
      (obj) =>
        obj.isVip === true ||
        obj.is_vip === true ||
        obj.vip === true ||
        Number(obj.isVip || obj.is_vip || obj.vip || obj.vipFlag || obj.vipflag || 0) > 0
    ) || /vip|黑胶|会员/.test(text)
  const isSvip = svipFlag || vipType >= 10
  const isVip = isSvip || vipFlag || vipType > 0
  const vipLevel = isSvip ? 'svip' : isVip ? 'vip' : 'none'
  return {
    vipType,
    vipLevel,
    isVip,
    isSvip,
    vipLabel: vipLevel === 'svip' ? 'SVIP' : vipLevel === 'vip' ? 'VIP' : '无VIP',
  }
}
export function normalizeLoginInfo(profile: unknown, account: unknown, extra: unknown): LoginInfo {
  const p = asObj(profile)
  const a = asObj(account)
  const userId = p.userId || p.user_id || p.id || a.userId || a.id || ''
  if (!(userId || userId === 0)) return { loggedIn: false }
  const vip = normalizeNeteaseVip(p, a, extra)
  return {
    loggedIn: true,
    userId: userId as string | number,
    nickname: asStr(p.nickname || p.userName) || '网易云用户',
    avatar: asStr(p.avatarUrl || p.avatar),
    ...vip,
  }
}
function isNeteaseAuthInvalidPayload(payload: unknown): boolean {
  const code = normalizeApiCode(payload)
  if (code === 301 || code === 401) return true
  const msg = normalizeApiMessage(payload)
  return /未登录|需要登录|请先登录|login/i.test(msg) && code >= 300
}

const LOGGED_OUT: LoginInfo = {
  loggedIn: false,
  vipType: 0,
  vipLevel: 'none',
  isVip: false,
  isSvip: false,
  vipLabel: '无VIP',
}

const LOGIN_INFO_TTL_MS = 30_000
const loginInfoRequests = new WeakMap<ServerContext, {
  cookie: string
  expiresAt: number
  request: Promise<LoginInfo>
}>()

/** 同一服务上下文和 Cookie 合并查询；仅成功资料短暂复用，换账号立即失效。 */
export async function getLoginInfo(ctx: ServerContext): Promise<LoginInfo> {
  const cookie = getCookie(ctx, 'netease')
  if (!cookie) {
    loginInfoRequests.delete(ctx)
    return { ...LOGGED_OUT }
  }
  const cached = loginInfoRequests.get(ctx)
  if (cached?.cookie === cookie && cached.expiresAt > Date.now()) return { ...await cached.request }
  const entry = { cookie, expiresAt: Infinity, request: Promise.resolve(LOGGED_OUT) }
  entry.request = fetchLoginInfo(ctx).then(info => {
    if (loginInfoRequests.get(ctx) === entry) {
      if (info.loggedIn && getCookie(ctx, 'netease') === cookie) entry.expiresAt = Date.now() + LOGIN_INFO_TTL_MS
      else loginInfoRequests.delete(ctx)
    }
    return info
  }).catch(error => {
    if (loginInfoRequests.get(ctx) === entry) loginInfoRequests.delete(ctx)
    throw error
  })
  loginInfoRequests.set(ctx, entry)
  return { ...await entry.request }
}

async function fetchLoginInfo(ctx: ServerContext): Promise<LoginInfo> {
  const cookie = getCookie(ctx, 'netease')
  if (!cookie) return { ...LOGGED_OUT }
  const staleInfo = (): LoginInfo => ({ ...LOGGED_OUT, hasCookie: !!getCookie(ctx, 'netease') })

  // login_status 对二维码 cookie 的资料刷新通常更及时；失败时再降级到 user_account。
  try {
    const st = await call('login_status', { cookie, timestamp: Date.now() })
    if (getCookie(ctx, 'netease') !== cookie) return staleInfo()
    if (isNeteaseRateLimited(st)) throw st
    const body = asObj(st.body)
    const data = isObj(body.data) ? body.data : body
    const info = normalizeLoginInfo(data.profile || body.profile, data.account || body.account, data)
    if (info.loggedIn) return info
  } catch (e) {
    console.warn('[Login] login_status failed:', (e as Error).message)
    if (isNeteaseRateLimited(e)) throw new NeteaseRateLimitError()
  }
  if (getCookie(ctx, 'netease') !== cookie) return staleInfo()

  try {
    const acc = await call('user_account', { cookie, timestamp: Date.now() })
    if (getCookie(ctx, 'netease') !== cookie) return staleInfo()
    if (isNeteaseRateLimited(acc)) throw acc
    const body = asObj(acc.body)
    const info = normalizeLoginInfo(body.profile, body.account, body)
    if (info.loggedIn) return info
    if (isNeteaseAuthInvalidPayload(acc)) clearCookie(ctx, 'netease')
    return { ...LOGGED_OUT, hasCookie: !!getCookie(ctx, 'netease') }
  } catch (e) {
    console.warn('[Login] account check failed:', (e as Error).message)
    if (isNeteaseRateLimited(e)) throw new NeteaseRateLimitError()
    return staleInfo()
  }
}

export async function requireLogin(
  res: import('node:http').ServerResponse,
  ctx: ServerContext,
  sendJson: (res: import('node:http').ServerResponse, data: unknown, status?: number) => void
): Promise<LoginInfo | null> {
  const cookie = getCookie(ctx, 'netease')
  const info = await getLoginInfo(ctx)
  // 当前会话确实失效时会自行清 Cookie，继续使用原有的 401 登录失效响应。
  if (getCookie(ctx, 'netease') !== cookie && (info.loggedIn || info.hasCookie)) {
    sendJson(res, { error: 'ACCOUNT_CHANGED', loggedIn: false }, 409)
    return null
  }
  if (!info.loggedIn || !info.userId) {
    sendJson(res, { error: 'LOGIN_REQUIRED', loggedIn: false }, 401)
    return null
  }
  return info
}

// ---------- 业务: 搜索 ----------

export interface ArtistSearchResult {
  id: unknown
  name: string
  avatar: string
  musicSize: number
}

export async function handleArtistSearch(keywords: string, limit: number, cookie: string): Promise<ArtistSearchResult[]> {
  console.log('[ArtistSearch]', keywords, 'limit:', limit)
  const result = await call('cloudsearch', { keywords, limit, type: 100, cookie })
  const artists = asArr(asObj(asObj(result.body).result).artists)
  return artists
    .map((a) => {
      const obj = asObj(a)
      return {
        id: obj.id,
        name: asStr(obj.name),
        avatar: asStr(obj.avatar || obj.img1v1Url || obj.picUrl),
        musicSize: asNum(obj.musicSize || obj.songSize || 0),
      }
    })
    .filter((a) => a.name)
    .slice(0, Math.max(1, Math.min(limit, 5)))
}

/** 按歌词搜索时网易返回的命中片段：取带 <b> 高亮的那一行及下一行，去掉标签。 */
export function neteaseLyricSnippet(lyrics: unknown): string {
  const lines = Array.isArray(lyrics) ? lyrics.filter((line): line is string => typeof line === 'string')
    : typeof asObj(lyrics).txt === 'string' ? String(asObj(lyrics).txt).split('\n') : []
  const hit = Math.max(0, lines.findIndex(line => line.includes('<b>')))
  return lines.slice(hit, hit + 2).map(line => line.replace(/<\/?b>/g, '').trim()).filter(Boolean).join(' / ').slice(0, 120)
}

export async function handleSearch(keywords: string, limit: number, cookie: string, mode: 'song' | 'lyric' = 'song'): Promise<MappedSong[]> {
  console.log('[Search]', keywords, 'limit:', limit, mode)
  const candidateLimit = Math.min(100, Math.max(limit, limit * 4))
  if (mode === 'lyric') {
    // 歌词搜索只用于取词：无版权的录音仍可取歌词，不按可播放状态过滤。
    const result = await call('cloudsearch', { keywords, limit, type: 1006, cookie })
    return asArr(asObj(asObj(result.body).result).songs).slice(0, limit)
      .map((s) => ({ ...mapSongRecord(s), lyricSnippet: neteaseLyricSnippet(asObj(s).lyrics) }))
  }
  const result = await call('cloudsearch', { keywords, limit: candidateLimit, cookie })
  const songs = asArr(asObj(asObj(result.body).result).songs)
    .filter(isNeteaseSongAvailable)
    .slice(0, limit)
  let mapped = songs.map((s) => mapSongRecord(s))

  // 兜底: 补齐缺失的封面
  const missing = mapped.filter((s) => !s.cover).map((s) => s.id)
  if (missing.length) {
    try {
      console.log('[Search] backfilling covers for', missing.length, 'songs')
      const dd = await call('song_detail', { ids: missing.join(','), cookie })
      const songsArr = asArr(asObj(dd.body).songs)
      const idToPic: Record<string, string> = {}
      songsArr.forEach((raw) => {
        const s = asObj(raw)
        const pic = asStr(asObj(s.al).picUrl || asObj(s.album).picUrl)
        if (pic) idToPic[String(s.id)] = pic
      })
      mapped = mapped.map((s) => (s.cover ? s : { ...s, cover: idToPic[String(s.id)] || '' }))
    } catch (e) {
      console.warn('[Search] backfill failed:', (e as Error).message)
    }
  }
  return mapped
}

// ---------- 业务: 取歌曲 URL (探测试听) ----------
export interface SongUrlResult {
  url: string | null
  trial: boolean
  playable: boolean
  level?: string
  quality?: string
  br?: unknown
  requestedQuality: string
  trialInfo?: unknown
  restriction?: PlaybackRestriction
  reason?: string
  message?: string
  lastCode?: unknown
  fee?: unknown
  error?: string
}

// 同一通道的取链冷却由所有曲目和账号共用；客户端受限不代表网页通道也不可用。
const SONG_URL_COOLDOWN_MS = 60_000
const songUrlBlockedUntil = { eapi: 0, weapi: 0 }

class NeteaseRateLimitError extends Error {
  constructor() {
    super('NETEASE_RATE_LIMITED: 网易云请求受限，请稍后再试')
  }
}

export function isNeteaseRateLimited(payload: unknown): boolean {
  return [-460, -462, 429].includes(normalizeApiCode(payload)) || asObj(payload).status === 429
}

async function callSongUrl(name: 'song_url_v1' | 'song_url', params: NcmParams): Promise<NcmResponse> {
  for (const crypto of ['eapi', 'weapi'] as const) {
    if (Date.now() < songUrlBlockedUntil[crypto]) continue
    try {
      const result = await call(name, { ...params, crypto })
      if (isNeteaseRateLimited(result)) throw result
      return result
    } catch (error) {
      if (!isNeteaseRateLimited(error)) throw error
      songUrlBlockedUntil[crypto] = Date.now() + SONG_URL_COOLDOWN_MS
    }
  }
  throw new NeteaseRateLimitError()
}

export async function handleSongUrl(
  id: string,
  loginInfo: LoginInfo,
  qualityPreference: string,
  cookie: string
): Promise<SongUrlResult> {
  console.log('[SongUrl] id:', id, 'logged-in:', !!cookie)
  const requestedQuality = normalizeQualityPreference(qualityPreference)
  const svipReady = hasNeteaseSvip(loginInfo)
  // 「最高」按保真取：母带 → 臻音 → 无损…，环绕声 / 鲸云音效只在用户明确选择时取
  const skipEffects = requestedQuality === 'max'
  const qualities = qualityCandidatesFrom(requestedQuality, NETEASE_QUALITY_CANDIDATES).filter(
    (q) => (!q.svip || svipReady) && !(skipEffects && q.effect)
  )

  let trialFallback: SongUrlResult | null = null
  let lastData: Record<string, unknown> | null = null
  let lastError: Error | null = null

  for (const q of qualities) {
    try {
      let result: NcmResponse
      try {
        result = await callSongUrl('song_url_v1', { id, level: q.level, cookie })
      } catch (error) {
        if (error instanceof NeteaseRateLimitError) throw error
        result = await callSongUrl('song_url', { id, br: q.br, cookie })
      }
      const d = asObj(asArr(asObj(result.body).data)[0])
      if (Object.keys(d).length) lastData = d
      const url = d.url
      const freeTrial = d.freeTrialInfo
      // 上游对不存在的档位会降级返回,按响应里的真实 level 打标签,避免"请求母带实得音效/臻音"却标成母带
      const actualLevel = asStr(d.level) || q.level
      const actualMeta = NETEASE_QUALITY_CANDIDATES.find((c) => c.level === actualLevel)
      console.log('[SongUrl]', q.level, '->', url ? `OK (${actualLevel})` : 'no url', freeTrial ? '(TRIAL)' : '')
      // 无母带的歌请求母带时上游常降级成鲸云音效：「最高」不收，继续向下取臻音 / 无损
      if (url && skipEffects && actualMeta?.effect) continue
      if (url && !freeTrial) {
        return {
          url: asStr(url),
          trial: false,
          playable: true,
          level: actualLevel,
          quality: actualMeta?.label ?? q.label,
          br: d.br,
          requestedQuality,
        }
      }
      if (url && freeTrial && !trialFallback) {
        trialFallback = {
          url: asStr(url),
          trial: true,
          playable: true,
          level: actualLevel,
          quality: actualMeta?.label ?? q.label,
          br: d.br,
          requestedQuality,
          trialInfo: freeTrial,
          restriction: classifyNeteasePlaybackRestriction(d, loginInfo),
        }
      }
    } catch (err) {
      if (err instanceof NeteaseRateLimitError) {
        return {
          url: null,
          trial: false,
          playable: false,
          reason: 'rate_limited',
          message: err.message,
          error: 'NETEASE_RATE_LIMITED',
          requestedQuality,
        }
      }
      lastError = err as Error
      console.log('[SongUrl]', q.level, 'failed:', (err as Error).message)
    }
  }
  if (trialFallback) return trialFallback
  const restriction = classifyNeteasePlaybackRestriction(lastData, loginInfo)
  return {
    url: null,
    trial: false,
    playable: false,
    reason: restriction.category,
    message: restriction.message,
    restriction,
    lastCode: lastData && lastData.code,
    fee: lastData && lastData.fee,
    error: lastError ? lastError.message : undefined,
    requestedQuality,
  }
}

export interface SongQualityOption {
  level: string
  label: string
  br: number
}

const QUALITY_PROBE_RETRY_DELAY_MS = 600

/**
 * 探测单曲实际可得的音质档:从最高候选档起顺序走阶——上游对不存在的档位会降级返回,
 * "请求档 ≠ 返回档"即请求档不存在,且返回档就是其下一个真实档,可直接跳到再下一档继续。
 * 必须顺序发请求:上游对同曲并发取链会去重/降级,并行探测会漏掉母带档(实测)。
 * 试听片段不算可得。
 * 普通瞬时错误稍等重试一次；明确风控立即停止，保留已得档并标记 incomplete，
 * 调用方不应缓存这份可能缺档的结果。
 */
export async function handleSongQualities(
  id: string,
  loginInfo: LoginInfo,
  cookie: string,
  retryDelayMs = QUALITY_PROBE_RETRY_DELAY_MS
): Promise<{ qualities: SongQualityOption[]; incomplete?: boolean }> {
  const svipReady = hasNeteaseSvip(loginInfo)
  const candidates = NETEASE_QUALITY_CANDIDATES.filter((q) => !q.svip || svipReady)
  const qualities: SongQualityOption[] = []
  let incomplete = false
  let retried = -1
  let i = 0
  while (i < candidates.length) {
    const q = candidates[i]
    try {
      const result = await callSongUrl('song_url_v1', { id, level: q.level, cookie })
      const d = asObj(asArr(asObj(result.body).data)[0])
      if (d.url && !d.freeTrialInfo) {
        const actual = String(d.level || q.level)
        const idx = candidates.findIndex((c) => c.level === actual)
        if (idx >= 0) {
          if (!qualities.some((item) => item.level === actual)) {
            qualities.push({ level: actual, label: candidates[idx].label, br: Number(d.br) || 0 })
          }
          // 防上游返回高于请求档导致回跳死循环:游标只前进
          i = Math.max(i + 1, idx + 1)
          continue
        }
        // 未知档(如 dolby 等设备鉴权变体)不列入选单,继续探测下一档
      }
    } catch (error) {
      if (error instanceof NeteaseRateLimitError) return { qualities, incomplete: true }
      if (retried !== i) {
        retried = i
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs))
        continue
      }
      // 重试仍失败按不可得处理，继续走下一档，但结果不完整
      incomplete = true
    }
    i += 1
  }
  return incomplete ? { qualities, incomplete } : { qualities }
}

export interface MappedArtistDetail {
  id: unknown
  name: string
  avatar: string
  cover: string
  description: string
  musicSize: number
  songNum: number
  source: 'netease'
}

export function mapArtistDetail(raw: unknown): MappedArtistDetail {
  const a = asObj(raw)
  const basic = asObj(a.artist || a)
  return {
    id: basic.id ?? basic.artistId,
    name: asStr(basic.name),
    avatar: asStr(basic.avatar || basic.img1v1Url || basic.picUrl || ''),
    cover: asStr(basic.cover || basic.picUrl),
    description: asStr(basic.briefDesc || basic.description || basic.desc),
    musicSize: asNum(basic.musicSize),
    songNum: asNum(basic.songNum || basic.musicSize),
    source: 'netease',
  }
}

export function mapAlbum(raw: unknown): MappedPlaylist {
  const a = asObj(raw)
  return {
    id: a.id,
    name: asStr(a.name),
    cover: asStr(a.picUrl || a.coverImgUrl || ''),
    trackCount: asNum(a.size || a.trackCount),
    playCount: 0,
    creator: '',
    tag: '专辑',
    description: asStr(a.description),
    source: 'netease',
    type: 'album',
    provider: 'netease',
  }
}

// ---------- 业务: 发现页 ----------
export async function handleDiscoverHome(ctx: ServerContext): Promise<Record<string, unknown>> {
  const cookie = getCookie(ctx, 'netease')
  const info = await getLoginInfo(ctx)
  const loggedIn = !!(info && info.loggedIn)
  if (!loggedIn) {
    return {
      loggedIn: false,
      user: null,
      dailySongs: [],
      playlists: [],
      podcasts: [],
      mode: 'starter',
      updatedAt: Date.now(),
    }
  }
  const tasks = [
    call('personalized', { limit: 8, cookie, timestamp: Date.now() }),
    call('dj_hot', { limit: 6, offset: 0, cookie, timestamp: Date.now() }),
    call('recommend_resource', { cookie, timestamp: Date.now() }),
    call('recommend_songs', { cookie, timestamp: Date.now() }),
  ]
  const result = await Promise.allSettled(tasks)

  const personalizedBody =
    result[0].status === 'fulfilled' ? asObj(result[0].value.body) : {}
  const publicPlaylists = asArr(personalizedBody.result || personalizedBody.data)
    .map((pl) => mapDiscoverPlaylist(pl, '推荐歌单'))
    .filter((pl) => pl.id && pl.name)
    .slice(0, 8)

  const podcastBody = result[1].status === 'fulfilled' ? asObj(result[1].value.body) : {}
  const podcastRaw =
    podcastBody.djRadios || podcastBody.djradios || podcastBody.radios || podcastBody.data
  const podcasts = asArr(podcastRaw)
    .map(mapPodcastRadio)
    .filter((p) => p.id && !isLowSignalPodcastItem(p))
    .slice(0, 6)

  let privatePlaylists: MappedPlaylist[] = []
  if (result[2].status === 'fulfilled') {
    const body = asObj(result[2].value.body)
    privatePlaylists = asArr(body.recommend || body.data)
      .map((pl) => mapDiscoverPlaylist(pl, '私人推荐'))
      .filter((pl) => pl.id && pl.name)
      .slice(0, 6)
  }

  let dailySongs: MappedSong[] = []
  if (result[3].status === 'fulfilled') {
    const body = asObj(result[3].value.body)
    const data = asObj(body.data)
    const raw = data.dailySongs || data.recommend || body.recommend
    dailySongs = asArr(raw)
      .map(mapSongRecord)
      .filter((s) => s.id && s.name)
      .slice(0, 12)
  }

  return {
    loggedIn,
    user: loggedIn
      ? { userId: info.userId, nickname: info.nickname || '', avatar: info.avatar || '' }
      : null,
    dailySongs,
    playlists: privatePlaylists.concat(publicPlaylists).slice(0, 10),
    podcasts,
    updatedAt: Date.now(),
  }
}
