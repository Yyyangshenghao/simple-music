import { randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ServerContext, RouteHandler } from './types'
import { catalogSearchRoutes } from './routes/catalog-search'
import { neteaseRoutes } from './routes/netease'
import { neteasePlaylistManagementRoutes } from './routes/netease-playlist-management'
import { qqPlaylistManagementRoutes } from './routes/qq-playlist-management'
import { platformCollectionRoutes } from './routes/platform-collections'
import { qqFavoriteRoutes } from './routes/qq-favorites'
import { qqAccountDataRoutes } from './routes/qq-account-data'
import { audioCacheRoutes } from './routes/audio-cache'
import { karaokeRoutes } from './routes/karaoke'
import { songDownloadRoutes } from './routes/song-downloads'
import { podcastRoutes } from './routes/podcast'
import { beatmapRoutes } from './routes/beatmap'
import { qqRoutes } from './routes/qq-music'
import { localMusicRoutes } from './routes/local-music'
import { customBackgroundRoutes } from './routes/custom-background'
import { wallpaperEngineRoutes } from './routes/wallpaper-engine'
import { wallpaperEngineWebRoutes } from './routes/wallpaper-engine-web'
import { weatherRoutes } from './routes/weather'
import { amllLyricRoutes } from './routes/amll-lyrics'
import { kugouLyricRoutes } from './routes/kugou-lyrics'
import { chorusRoutes } from './routes/chorus'
import { kugouRoutes } from './routes/kugou-music'
import { bilibiliRoutes } from './routes/bilibili'
import { qishuiRoutes } from './routes/qishui-music'
import { updateRoutes } from './routes/update'
import { staticRoutes } from './routes/static'
import { appleMusicRoutes } from './routes/apple-music'
import { appleMusicBridgeRoutes, publicAppleMusicBridgeRoutes } from './routes/apple-music-bridge'
import { networkRoutes } from './routes/network'
import { setDeviceIdentityDir } from './lib/device-identity'
import { sendError } from './lib/http'
import { isAllowedOrigin, isAllowedToken } from './lib/security'

// 静态路由放最后兜底（总是返回 true）；API 路由在前，未命中返回 false 继续匹配。
const chain: RouteHandler[] = [
  appleMusicBridgeRoutes,
  appleMusicRoutes,
  networkRoutes,
  audioCacheRoutes,
  karaokeRoutes,
  songDownloadRoutes,
  catalogSearchRoutes,
  neteasePlaylistManagementRoutes,
  qqPlaylistManagementRoutes,
  platformCollectionRoutes,
  qqFavoriteRoutes,
  qqAccountDataRoutes,
  neteaseRoutes,
  amllLyricRoutes,
  kugouLyricRoutes,
  chorusRoutes,
  kugouRoutes,
  bilibiliRoutes,
  qishuiRoutes,
  podcastRoutes,
  beatmapRoutes,
  qqRoutes,
  localMusicRoutes,
  customBackgroundRoutes,
  wallpaperEngineRoutes,
  weatherRoutes,
  updateRoutes,
  staticRoutes
]

/**
 * 额外监听的端口数。Chromium 对同一主机端口最多 6 个并发连接，主窗口与播放宿主共用；
 * 慢的上游请求会占满连接，让只要几毫秒的本地查询排队数百毫秒。客户端按地址固定分到各端口。
 */
const EXTRA_LISTENERS = 2

export function startServer(
  partial: Partial<ServerContext> = {}
): Promise<{ port: number; ports: number[]; close(): void }> {
  const ctx: ServerContext = {
    userDataDir: partial.userDataDir ?? join(tmpdir(), 'simplemusic'),
    defaultSongDownloadDir: partial.defaultSongDownloadDir,
    defaultKaraokeDir: partial.defaultKaraokeDir,
    fallbackKaraokeDir: partial.fallbackKaraokeDir,
    karaokeMemory: partial.karaokeMemory,
    port: partial.port ?? 0,
    // 独立跑(npm run server:dev)与 electron dev 默认放行 localhost;打包应用由主进程传 false
    allowLocalhostOrigins: partial.allowLocalhostOrigins ?? true,
    appleMusicWeb: partial.appleMusicWeb,
    appleMusicLoginMode: partial.appleMusicLoginMode,
    token: partial.token,
    applySessionProxy: partial.applySessionProxy,
    resolveSystemProxy: partial.resolveSystemProxy,
    trashItem: partial.trashItem,
    // 每次启动随机：壁纸页面只能读取壁纸目录，拿不到 API token。
    wallpaperWebToken: partial.wallpaperWebToken ?? randomBytes(32).toString('hex')
  }
  setDeviceIdentityDir(ctx.userDataDir)
  return new Promise((resolve) => {
    const server = createServer(handle)
    async function handle(req: IncomingMessage, res: ServerResponse) {
      let url: URL
      try {
        url = new URL(req.url ?? '/', 'http://127.0.0.1')
      } catch {
        sendError(res, 400, 'Invalid URL')
        return
      }
      // 浏览器播放页仅持有 Apple 专用会话凭据；不得取得桌面 API token。
      try {
        if (await publicAppleMusicBridgeRoutes(req, res, url, ctx)) return
      } catch {
        if (!res.headersSent) sendError(res, 500, 'Apple Music 播放连接失败')
        else res.end()
        return
      }
      // 网页型壁纸在 iframe 里整页加载，子资源带不上 query token，由路由自行校验路径里的 token。
      try {
        if (await wallpaperEngineWebRoutes(req, res, url, ctx)) return
      } catch {
        if (!res.headersSent) sendError(res, 500, '壁纸加载失败')
        else res.end()
        return
      }
      // CORS：dev 下渲染层(localhost:5173)与 API server 不同源，需放行；
      // prod 下 file:// origin 为 null 同样需要 *。
      res.setHeader('Access-Control-Allow-Origin', '*')
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS')
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
      // ACAO 为 * 意味着任何网页只要猜到端口就能读本地 API（扫盘、拿文件路径、
      // 借音频代理访问内网）。按 Origin 拒绝非渲染层来源，预检一并挡掉。
      if (!isAllowedOrigin(req.headers.origin, ctx.allowLocalhostOrigins)) {
        sendError(res, 403, 'Forbidden origin')
        return
      }
      if (req.method === 'OPTIONS') {
        res.writeHead(204)
        res.end()
        return
      }
      // 一次性 token 校验。<audio>/<img> 直连只能走 query,fetch/XHR 两者皆可 —— 两处都收。
      // ctx.token 缺省(独立 server / dev)时 isAllowedToken 放行。预检 OPTIONS 已在上方放行。
      const headerToken = req.headers['x-simplemusic-token']
      const provided =
        url.searchParams.get('token') ?? (Array.isArray(headerToken) ? headerToken[0] : headerToken)
      if (!isAllowedToken(ctx.token, provided)) {
        sendError(res, 401, 'Invalid token')
        return
      }
      try {
        for (const handler of chain) {
          if (await handler(req, res, url, ctx)) return
        }
        sendError(res, 404, 'Not Found')
      } catch (e) {
        if (!res.headersSent) sendError(res, 500, (e as Error).message)
        else res.end()
      }
    }
    const listen = (target: Server, port: number) => new Promise<number>((done) => {
      target.listen(port, '127.0.0.1', () => {
        const addr = target.address()
        done(typeof addr === 'object' && addr ? addr.port : port)
      })
    })
    void (async () => {
      const port = await listen(server, ctx.port)
      // 服务端生成的本地地址（本地音乐、封面）统一用主端口
      ctx.port = port
      const extras = Array.from({ length: EXTRA_LISTENERS }, () => createServer(handle))
      const extraPorts = await Promise.all(extras.map(extra => listen(extra, 0)))
      resolve({ port, ports: [port, ...extraPorts], close: () => { server.close(); for (const extra of extras) extra.close() } })
    })()
  })
}

// 直接运行：tsx server/index.ts
if (import.meta.url === `file://${process.argv[1]}`) {
  startServer({ port: Number(process.env.PORT) || 35530 }).then(({ port }) =>
    console.log(`[server] listening on http://127.0.0.1:${port}`)
  )
}
