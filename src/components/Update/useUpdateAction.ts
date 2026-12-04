import { supportsInAppUpdate, useUpdateStore } from '../../stores/update'

/** 更新提示条与更新内容弹窗共用的主操作：下载 → 重启并安装；不支持应用内安装时前往下载页。 */
export function useUpdateAction() {
  const info = useUpdateStore((s) => s.info)
  const job = useUpdateStore((s) => s.job)
  const downloading = useUpdateStore((s) => s.downloading)
  const installing = useUpdateStore((s) => s.installing)
  const startDownload = useUpdateStore((s) => s.startDownload)
  const installUpdate = useUpdateStore((s) => s.installUpdate)

  // Linux 没有应用内安装链路（AppImage 由用户手动替换），只提供前往 Release 页的入口。
  const manual = !supportsInAppUpdate()
  const ready = job?.status === 'ready'
  const errored = job?.status === 'error'
  const progress = job?.progress ?? 0

  const label = manual
    ? '前往下载'
    : ready
      ? installing ? '正在安装…' : '重启并安装'
      : downloading
        ? `下载中 ${progress}%`
        : errored ? '重试下载' : '下载更新'

  const run = (): void => {
    if (manual) return
    if (ready) void installUpdate()
    else void startDownload()
  }

  return {
    manual,
    href: info?.release.htmlUrl || '',
    label,
    run,
    progress,
    showProgress: downloading && !ready,
    disabled: (downloading && !ready && !errored) || installing,
  }
}
