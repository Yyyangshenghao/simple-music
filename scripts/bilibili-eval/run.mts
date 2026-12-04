/**
 * B 站歌词匹配真实数据评测：按 BV 号取视频详情，用应用自己的歌词来源查询（queryLyricsSource）在网易云、QQ、酷狗取词，
 * 统计取对、漏配、配错。走真实网络，不属于 npm test。
 *
 *   npm run eval:bilibili                     # 全部用例
 *   npm run eval:bilibili -- --only 晴天,BV1xx  # 指定分类或 BV 号
 *   npm run eval:bilibili -- --verbose         # 打印各来源结果
 *
 * 判定：期望原唱的用例，任一来源取到歌词且对上的曲目歌名、歌手都正确即通过；
 * 任何来源对上了别的歌、别的歌手，或「none」用例取到了歌词，都记为配错——必须为零。
 */
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DOMParser } from '@xmldom/xmldom'
import { CASES, type BilibiliEvalCase } from './cases'

const values = new Map<string, string>()
Object.assign(globalThis, {
  DOMParser,
  localStorage: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, String(value)) },
    removeItem: (key: string) => { values.delete(key) },
    clear: () => values.clear(),
  },
})

const args = process.argv.slice(2)
const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null
const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : null
const verbose = args.includes('--verbose')
const concurrency = Number(args.includes('--concurrency') ? args[args.indexOf('--concurrency') + 1] : 2)

const { startServer } = await import('../../server/index')
const server = await startServer({ port: 0, userDataDir: mkdtempSync(join(tmpdir(), 'bilibili-eval-')) })
Object.assign(globalThis, { window: { desktop: { serverPort: server.port } } })

const { useProviderStore } = await import('../../src/stores/providers')
const { useSettingsStore } = await import('../../src/stores/settings')
const { queryLyricsSource } = await import('../../src/lib/lyrics-source-query')
const { normalizeMatchText } = await import('../../src/lib/match-text')
const { api } = await import('../../src/lib/api')
type Track = import('../../src/types/domain').Track

useProviderStore.setState({ byId: {
  netease: { enabled: false, auth: 'unauthenticated' },
  qq: { enabled: false, auth: 'unauthenticated' },
  apple: { enabled: false, auth: 'unauthenticated' },
} } as never)
useSettingsStore.setState({
  lyricsGuestSources: { netease: true, qq: true },
  lyricsPlatformSources: { netease: true, qq: true, apple: false, qishui: false },
  lyricsAmllFallback: false,
  lyricsKugouFallback: true,
} as never)

const ORIGINS = ['netease', 'qq', 'kugou'] as const
const text = (value: unknown) => normalizeMatchText(String(value ?? ''))
/** 歌名比主体：去掉括注版本（「起风了 (旧版)」算起风了）。 */
const baseTitle = (value: unknown) => text(String(value ?? '').replace(/[(（[【][^)）\]】]*[)）\]】]/gu, ''))
const artistText = (track: Track) => [track.artist, ...(track.artists ?? []).flatMap(a => [a.name, ...((a as { aliases?: string[] }).aliases ?? [])])].map(text).join('|')

type Verdict = 'ok' | 'wrong' | 'none'
interface Outcome { origin: string; status: string; match?: string; verdict: Verdict }
interface CaseResult { item: BilibiliEvalCase; title?: string; result: 'pass' | 'miss' | 'wrong' | 'skip'; outcomes: Outcome[]; reason?: string }

function judge(item: BilibiliEvalCase, status: string, match: Track | undefined): Verdict {
  if (status !== 'ready') return 'none'
  if (item.expect === 'none') return 'wrong'
  if (!match) return 'ok'
  const artist = text(item.expect.artist)
  return baseTitle(match.name) === baseTitle(item.expect.title) && artistText(match).includes(artist) ? 'ok' : 'wrong'
}

async function runCase(item: BilibiliEvalCase): Promise<CaseResult> {
  let track: Track
  try {
    track = (await api.get<{ track: Track }>('/api/bilibili/song/detail', { bvid: item.bvid })).track
  } catch (error) {
    return { item, result: 'skip', outcomes: [], reason: `详情失败：${error instanceof Error ? error.message : String(error)}` }
  }
  const outcomes: Outcome[] = []
  for (const origin of ORIGINS) {
    const res = await queryLyricsSource(track, origin, ['netease', 'qq']).catch(error => ({ status: 'error', message: String(error) }) as never)
    outcomes.push({ origin, status: res.status, match: res.match ? `${res.match.name} / ${res.match.artist}` : undefined, verdict: judge(item, res.status, res.match) })
  }
  const result = outcomes.some(o => o.verdict === 'wrong') ? 'wrong'
    : item.expect === 'none' ? 'pass'
      : outcomes.some(o => o.verdict === 'ok') ? 'pass' : 'miss'
  return { item, title: String(track.videoTitle ?? track.name), result, outcomes }
}

const selected = CASES.filter(item => !only || only.includes(item.category) || only.includes(item.bvid))
const results: CaseResult[] = []
let cursor = 0
await Promise.all(Array.from({ length: Math.max(1, concurrency) }, async () => {
  while (cursor < selected.length) {
    const item = selected[cursor++]
    const outcome = await runCase(item)
    results.push(outcome)
    const mark = { pass: '✓', miss: '·', wrong: '✗', skip: '–' }[outcome.result]
    const expect = item.expect === 'none' ? '不应匹配' : `${item.expect.title} / ${item.expect.artist}`
    console.log(`${mark} [${item.category}] ${item.bvid} ${(outcome.title ?? '').slice(0, 36)} → ${expect}${outcome.reason ? ` — ${outcome.reason}` : ''}`)
    for (const o of outcome.outcomes.filter(o => o.verdict === 'wrong' || (verbose && o.status !== 'unavailable'))) {
      console.log(`    ${o.verdict === 'wrong' ? '配错 ' : ''}${o.origin}: ${o.status}${o.match ? ` → ${o.match}` : ''}`)
    }
  }
}))

server.close()
const total = (kind: CaseResult['result']) => results.filter(r => r.result === kind).length
const positives = results.filter(r => r.item.expect !== 'none' && r.result !== 'skip')
console.log(`\n合计 ${results.length} 条：通过 ${total('pass')}，漏配 ${total('miss')}，配错 ${total('wrong')}，跳过 ${total('skip')}`)
console.log(`原唱取词率 ${positives.filter(r => r.result === 'pass').length}/${positives.length}`)
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(results, null, 2))
process.exit(total('wrong') ? 1 : 0)
