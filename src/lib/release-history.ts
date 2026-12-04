/// <reference types="vite/client" />

export type ReleaseChangeType = 'feat' | 'perf' | 'fix' | 'note'

export interface ReleaseChange {
  type: ReleaseChangeType
  title?: string
  description: string
}

export interface ReleaseHistoryEntry {
  version: string
  updates: ReleaseChange[]
  compatibility: string[]
}

const releaseNotes = import.meta.glob<string>('../../docs/release-notes-*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
})

/** 只比较主.次.修订，预发后缀（如 3.0.0-beta.1）按同号正式版处理。 */
export function compareVersions(left: string, right: string): number {
  const parts = (value: string) => value.replace(/^v/i, '').split(/[-+]/)[0].split('.').map((n) => Number(n) || 0)
  const a = parts(left)
  const b = parts(right)
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) - (b[i] ?? 0)
  }
  return 0
}

function plainText(text: string): string {
  return text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/`/g, '').replace(/\*\*([^*]+)\*\*/g, '$1').trim()
}

function parseChange(text: string): ReleaseChange {
  const labels: Record<string, ReleaseChangeType> = {
    新增: 'feat', feat: 'feat', 优化: 'perf', perf: 'perf',
    修复: 'fix', fix: 'fix', 说明: 'note', note: 'note',
  }
  const labelled = text.match(/^(新增|优化|修复|说明|feat|perf|fix|note)\s*[·：:]\s*(.+)$/i)
  if (labelled) {
    const content = labelled[2]
    const titled = content.match(/^([^：:]+)[：:]\s*(.+)$/)
    return {
      type: labels[labelled[1].toLowerCase()],
      ...(titled ? { title: titled[1].trim() } : {}),
      description: titled ? titled[2] : content,
    }
  }
  const type = /^(新增|支持|补齐)/.test(text) ? 'feat'
    : /^修复/.test(text) ? 'fix'
    : /^(优化|完善)/.test(text) ? 'perf' : 'note'
  return { type, description: text }
}

/** 把一份发行说明 Markdown 解析成版本条目；没有可展示的改动时返回 null。 */
export function parseReleaseNotes(markdown: string, version: string): ReleaseHistoryEntry | null {
  const updates: string[] = []
  const compatibility: string[] = []
  let section: string[] | null = null
  for (const line of markdown.split(/\r?\n/)) {
    const heading = line.match(/^##\s+(.+?)\s*$/)?.[1]
    if (heading) {
      section = heading === '更新日志' || heading === '主要变化'
        ? updates
        : heading === '兼容说明' ? compatibility : null
      continue
    }
    if (!section) continue
    const bullet = line.match(/^\s*[-*]\s+(.+)$/)?.[1]
    if (bullet) section.push(plainText(bullet))
    else if (/^\s+\S/.test(line) && section.length > 0) {
      section[section.length - 1] += ` ${plainText(line)}`
    }
  }
  return updates.length > 0 ? { version, updates: updates.map(parseChange), compatibility } : null
}

export function buildReleaseHistory(notes: Record<string, string>, currentVersion: string, sinceVersion?: string): ReleaseHistoryEntry[] {
  const entries: ReleaseHistoryEntry[] = []
  for (const [path, markdown] of Object.entries(notes)) {
    const version = path.match(/release-notes-(\d+\.\d+\.\d+)\.md$/)?.[1]
    if (!version || compareVersions(version, currentVersion) > 0) continue
    if (sinceVersion && compareVersions(version, sinceVersion) <= 0) continue
    const entry = parseReleaseNotes(markdown, version)
    if (entry) entries.push(entry)
  }
  return entries.sort((a, b) => compareVersions(b.version, a.version))
}

/** 本机打包的发行说明：currentVersion 及更早；给 sinceVersion 时只取 (sinceVersion, currentVersion] 之间的版本。 */
export function getReleaseHistory(currentVersion: string, sinceVersion?: string): ReleaseHistoryEntry[] {
  return buildReleaseHistory(releaseNotes, currentVersion, sinceVersion)
}
