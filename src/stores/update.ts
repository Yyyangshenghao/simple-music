import { create } from 'zustand'
import { api } from '../lib/api'
import { useToastStore } from './toast'
import type { LastUpdateInstall } from '../types/ipc'
import { version as appVersion } from '../../package.json'
import { compareVersions, getReleaseHistory } from '../lib/release-history'

export interface UpdateAsset {
  name: string
  size: number
  downloadUrl: string
  downloadUrls: string[]
}

export interface UpdateRelease {
  tagName: string
  name: string
  version: string
  htmlUrl: string
  downloadUrl: string
  asset?: UpdateAsset | null
  summary: string
  notes: string[]
  /** 发行说明原文（Markdown），备用线路下可能为空 */
  body?: string
}

export interface UpdateInfo {
  configured: boolean
  preview: boolean
  updateAvailable: boolean
  currentVersion: string
  latestVersion: string
  release: UpdateRelease
  reason?: string
  error?: string
}

export type DownloadJobStatus = 'queued' | 'downloading' | 'ready' | 'error'

export interface DownloadJob {
  ok: boolean
  id?: string
  status: DownloadJobStatus
  progress: number
  received: number
  total: number
  speedBps: number
  etaSeconds: number
  sourceLabel: string
  message: string
  fileName: string
  filePath: string
  version: string
  error: string
  errorReason: string
}

const DISMISS_KEY = 'simplemusic-update-dismissed-version'
/** 上次启动时的版本号：版本变大说明刚完成更新，启动后展示这段时间的改动。 */
export const LAST_RUN_VERSION_KEY = 'simplemusic-last-run-version'
const POLL_INTERVAL_MS = 800
// 开着的应用也要能收到新版本：定时检查间隔、回到前台时的最短补查间隔，以及判断时机的心跳。
// 心跳比较时间差而不是直接 setInterval(6h)，睡眠唤醒后也能按实际经过的时间补查。
export const AUTO_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000
export const FOCUS_CHECK_MIN_GAP_MS = 60 * 60 * 1000
const AUTO_CHECK_TICK_MS = 30 * 60 * 1000

interface UpdateStore {
  checking: boolean
  checkedAt: number
  info: UpdateInfo | null
  dismissedVersion: string
  job: DownloadJob | null
  downloading: boolean
  installing: boolean
  /** 更新内容弹窗：preview 是新版本的改动，installed 是刚更新完、从 installedFrom 之后的改动。 */
  notesDialog: 'preview' | 'installed' | null
  installedFrom: string
  openNotes(mode: 'preview' | 'installed', from?: string): void
  closeNotes(): void
  checkForUpdate(): Promise<void>
  startDownload(): Promise<void>
  installUpdate(): Promise<void>
  dismiss(): void
}

let pollTimer: ReturnType<typeof setTimeout> | null = null
let downloadSession = 0
let lastAttemptAt = 0

function stopPolling(): void {
  if (pollTimer) clearTimeout(pollTimer)
  pollTimer = null
}

export const useUpdateStore = create<UpdateStore>((set, get) => ({
  checking: false,
  checkedAt: 0,
  info: null,
  dismissedVersion: typeof window !== 'undefined' ? localStorage.getItem(DISMISS_KEY) || '' : '',
  job: null,
  downloading: false,
  installing: false,
  notesDialog: null,
  installedFrom: '',

  openNotes(mode, from) {
    set({ notesDialog: mode, ...(from !== undefined ? { installedFrom: from } : {}) })
  },

  closeNotes() {
    set({ notesDialog: null })
  },

  async checkForUpdate() {
    if (get().checking) return
    set({ checking: true })
    lastAttemptAt = Date.now()
    try {
      const info = await api.get<UpdateInfo>('/api/update/latest')
      const { info: previous, downloading, installing } = get()
      // 下载/安装中的版本信息不能被替换；检测失败的兜底结果不能冲掉已显示的新版本提示。
      if (downloading || installing) return
      if (previous?.updateAvailable && !info.updateAvailable && (info.error || info.reason)) return
      set({ info, checkedAt: Date.now() })
    } catch {
      // 检测更新失败静默忽略，不影响正常使用
    } finally {
      set({ checking: false })
    }
  },

  async startDownload() {
    if (get().downloading) return
    const session = ++downloadSession
    stopPolling()
    set({ downloading: true })
    try {
      const job = await api.post<DownloadJob>('/api/update/download')
      if (session !== downloadSession) return
      set({ job })
      if (job.ok && job.status !== 'ready' && job.status !== 'error') {
        const jobId = job.id
        const poll = async () => {
          if (session !== downloadSession) return
          try {
            const next = await api.get<DownloadJob>('/api/update/download/status', { id: jobId })
            if (session !== downloadSession) return
            set({ job: next })
            if (next.status === 'ready' || next.status === 'error') {
              stopPolling()
              set({ downloading: false })
            } else {
              pollTimer = setTimeout(() => void poll(), POLL_INTERVAL_MS)
            }
          } catch {
            if (session !== downloadSession) return
            stopPolling()
            set({ downloading: false })
          }
        }
        pollTimer = setTimeout(() => void poll(), POLL_INTERVAL_MS)
      } else {
        set({ downloading: false })
      }
    } catch {
      if (session === downloadSession) set({ downloading: false })
    }
  },

  async installUpdate() {
    const filePath = get().job?.filePath
    if (!filePath || get().installing) return
    set({ installing: true })
    try {
      // win32：静默装完自动重启；darwin：后台原地替换后重启，条件不满足时改为打开 dmg 让用户拖入。
      // 几种情况都会导致应用退出，不需要复位 installing；只有失败才复位让用户能重试。
      const result = await window.desktop?.installUpdate(filePath, get().job?.version || undefined)
      if (result && !result.ok) set({ installing: false })
    } catch {
      set({ installing: false })
    }
  },

  dismiss() {
    const version = get().info?.latestVersion || ''
    if (typeof window !== 'undefined') localStorage.setItem(DISMISS_KEY, version)
    set({ dismissedVersion: version })
  }
}))

/**
 * 是否支持在应用内下载并安装更新：Windows 安装版跑安装包，macOS 后台原地替换 DMG。
 * Windows 便携版保留手动下载入口，不能通过安装器更新成另一份安装版。
 * Linux 只发布 AppImage/deb，由用户到 Release 页手动下载，检测到新版本时只提供入口。
 */
export function supportsInAppUpdate(): boolean {
  const desktop = typeof window !== 'undefined' ? window.desktop : undefined
  return desktop?.platform === 'darwin' || (desktop?.platform === 'win32' && !desktop.isPortable)
}

/** macOS 上次后台原地替换的结果，启动后提示一次；失败时替换脚本已经打开了安装包。 */
export function lastUpdateInstallMessage(record: LastUpdateInstall | null | undefined): string | null {
  if (!record) return null
  if (record.ok) return `已更新到 v${record.to}`
  if (record.code === 'ROLLBACK_FAILED') return '自动更新未完成，旧版本已备份在更新目录的 backup 中，请用已打开的安装包重新安装'
  return '自动更新未完成，已打开安装包，请把 Simple Music 拖入"应用程序"完成更新'
}

/**
 * 记下本次启动的版本，返回刚更新前的版本号；首次运行、版本未变或回退时返回空串。
 * 旧版本没有记录时用 macOS 原地替换留下的 from 兜底。
 */
export function takeUpdatedFromVersion(currentVersion: string, fallbackFrom = ''): string {
  let previous = ''
  try {
    previous = localStorage.getItem(LAST_RUN_VERSION_KEY) || ''
    localStorage.setItem(LAST_RUN_VERSION_KEY, currentVersion)
  } catch {
    return ''
  }
  const from = previous || fallbackFrom
  return from && compareVersions(currentVersion, from) > 0 ? from : ''
}

/** 启动时检查一次，之后定时检查，并在窗口回到前台时补查；返回停止函数。 */
export function startUpdateAutoCheck(): () => void {
  const checkIfDue = (gap: number) => {
    if (Date.now() - lastAttemptAt >= gap) void useUpdateStore.getState().checkForUpdate()
  }
  const onForeground = () => {
    if (document.visibilityState === 'visible') checkIfDue(FOCUS_CHECK_MIN_GAP_MS)
  }
  void useUpdateStore.getState().checkForUpdate()
  const takeInstall = window.desktop?.takeLastUpdateInstall?.() ?? Promise.resolve(null)
  void takeInstall
    .catch(() => null)
    .then((record) => {
      // 更新成功由「已更新」弹窗交代改动，不再另弹提示；失败仍提示用户手动完成。
      let from = takeUpdatedFromVersion(appVersion, record?.ok ? record.from : '')
      if (from && getReleaseHistory(appVersion, from).length === 0) from = ''
      if (from) useUpdateStore.getState().openNotes('installed', from)
      const message = from && record?.ok ? null : lastUpdateInstallMessage(record)
      if (message) useToastStore.getState().show(message)
    })
  const tick = setInterval(() => checkIfDue(AUTO_CHECK_INTERVAL_MS), AUTO_CHECK_TICK_MS)
  window.addEventListener('focus', onForeground)
  document.addEventListener('visibilitychange', onForeground)
  return () => {
    clearInterval(tick)
    window.removeEventListener('focus', onForeground)
    document.removeEventListener('visibilitychange', onForeground)
  }
}
