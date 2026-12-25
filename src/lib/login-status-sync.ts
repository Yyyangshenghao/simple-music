import { GUEST_LOGIN_PROVIDER_IDS } from '../providers/types'
import { api } from './api'
import { providerAccountSession } from './provider-account-session'
import { useSettingsStore } from '../stores/settings'
import { useProviderStore } from '../stores/providers'
import { useAppleMusicConnection } from '../stores/apple-music-connection'
import { useGameModeStore } from '../stores/game-mode'

interface LoginStatusResponse {
  loggedIn?: boolean
  avatar?: string
  nickname?: string
}

/** 启动核实失败后的重试间隔，之后一直按最后一档重试。 */
const RETRY_DELAYS_MS = [2000, 5000, 15_000, 30_000]

let stopSync: (() => void) | undefined

/** 宿主核实留存账号；界面重挂不重复查询，游戏模式暂停 Apple 状态轮询。 */
export function initLoginStatusSync(): () => void {
  if (stopSync) return stopSync
  let stopped = false
  const controller = new AbortController()
  const initialAccounts = { ...useProviderStore.getState().byId }
  const retries = new Set<ReturnType<typeof setTimeout>>()
  // 查询失败必须重试：状态停在「正在核实」时，该平台不参与推荐和播放。
  const verify = (source: 'netease' | 'qq', session: number, attempt = 0): void => {
    const initial = initialAccounts[source]
    void api.get<LoginStatusResponse>(source === 'netease' ? '/api/login/status' : '/api/qq/login/status', undefined, { signal: controller.signal })
      .then(result => {
        const current = useProviderStore.getState().byId[source]
        if (stopped || session !== providerAccountSession(source) || current.auth !== initial.auth || current.profile !== initial.profile) return
        const settings = useSettingsStore.getState()
        const loggedIn = !!result.loggedIn
        const profile = loggedIn ? { avatar: result.avatar || '', nickname: result.nickname || '' } : undefined
        if (source === 'netease') {
          settings.setNeteaseLoggedIn(loggedIn)
          if (profile) settings.setNeteaseProfile(profile.avatar, profile.nickname)
        } else {
          settings.setQQLoggedIn(loggedIn)
          if (profile) settings.setQQProfile(profile.avatar, profile.nickname)
        }
        useProviderStore.getState().setAccountState(source, loggedIn ? 'authenticated' : 'anonymous', profile)
      }).catch(() => {
        if (stopped || session !== providerAccountSession(source)) return
        const retry = setTimeout(() => {
          retries.delete(retry)
          if (session === providerAccountSession(source)) verify(source, session, attempt + 1)
        }, RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)])
        retries.add(retry)
      })
  }
  for (const source of ['netease', 'qq'] as const) verify(source, providerAccountSession(source))

  for (const source of GUEST_LOGIN_PROVIDER_IDS) {
    const session = providerAccountSession(source)
    void api.get<LoginStatusResponse>(`/api/${source}/login/status`, undefined, { signal: controller.signal })
      .then(result => {
        if (stopped || session !== providerAccountSession(source)) return
        useProviderStore.getState().setAccountState(source, result.loggedIn ? 'authenticated' : 'anonymous',
          result.loggedIn ? { avatar: result.avatar || '', nickname: result.nickname || '' } : undefined)
      }).catch(() => {})
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  let appleRequest: AbortController | undefined
  function pauseApple(): void {
    clearTimeout(timer)
    timer = undefined
    appleRequest?.abort()
    appleRequest = undefined
  }
  async function syncApple(): Promise<void> {
    timer = undefined
    const request = new AbortController()
    appleRequest = request
    try { await useAppleMusicConnection.getState().refresh(request.signal) } catch { /* 单次刷新失败不停止后续检测。 */ }
    if (stopped || request !== appleRequest || request.signal.aborted) return
    appleRequest = undefined
    timer = setTimeout(() => void syncApple(), 3000)
  }
  const unsubscribe = useGameModeStore.subscribe((state, previous) => {
    if (state.enabled === previous.enabled) return
    pauseApple()
    if (!state.enabled) void syncApple()
  })
  if (!useGameModeStore.getState().enabled) void syncApple()
  stopSync = () => {
    if (stopped) return
    stopped = true
    controller.abort()
    for (const retry of retries) clearTimeout(retry)
    pauseApple()
    unsubscribe()
    stopSync = undefined
  }
  return stopSync
}
