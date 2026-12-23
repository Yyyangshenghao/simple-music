import { describe, it, expect } from 'vitest'
import { descendantsOf, isTransient, labelForUrl, parseFootprint, parseIoregGpu, parsePs, parseVmStatAvailable } from './dev-metrics'

describe('labelForUrl', () => {
  it('按入口页面识别窗口', () => {
    expect(labelForUrl('http://localhost:5173/index.html#/library')).toBe('主窗口')
    expect(labelForUrl('file:///App/out/renderer/playback-host.html')).toBe('播放宿主')
    expect(labelForUrl('http://localhost:5173/overlays/desktop-lyrics/desktop-lyrics.html')).toBe('桌面歌词')
    expect(labelForUrl('https://music.apple.com/cn/')).toBe('Apple Music')
  })

  it('未知页面回退到 host，无效 URL 返回 null', () => {
    expect(labelForUrl('https://example.com/a')).toBe('example.com')
    expect(labelForUrl('')).toBeNull()
  })
})

describe('parsePs / descendantsOf', () => {
  const out = [
    '  100     1   3.5  204800 /Applications/Electron.app/Contents/MacOS/Electron',
    '  200   100   0.0   10240 /Applications/Electron.app/Contents/Frameworks/Electron Helper (GPU).app/Contents/MacOS/Electron Helper (GPU)',
    '  300   100  12.0   51200 Electron',
    '  301   300   1.0    2048 Electron Helper',
    '  400     1   9.9    1024 other',
    'garbage line'
  ].join('\n')

  it('解析含空格的命令名', () => {
    const rows = parsePs(out)
    expect(rows).toHaveLength(5)
    expect(rows[1]).toEqual({ pid: 200, ppid: 100, cpu: 0, rssKb: 10240, command: 'Electron Helper (GPU)' })
  })

  it('只返回指定根的后代', () => {
    expect(descendantsOf(parsePs(out), 100).map((row) => row.pid)).toEqual([200, 300, 301])
  })
})

describe('isTransient', () => {
  it('识别启动或退出中的进程，保留正常子进程', () => {
    const rows = parsePs('  1 9 0.0 0 (Electron)\n  2 9 0.0 512 (footprint)\n  3 9 0.0 51200 /App/Electron Helper (GPU)\n  4 9 0.0 51200 Electron')
    expect(rows.map(isTransient)).toEqual([true, true, false, false])
  })
})

describe('parseVmStatAvailable', () => {
  it('总内存减去联动、压缩与 App 内存', () => {
    const out = [
      'Mach Virtual Memory Statistics: (page size of 16384 bytes)',
      'Pages free:                                    10.',
      'Pages wired down:                             100.',
      'Pages purgeable:                               20.',
      'Anonymous pages:                              220.',
      'Pages stored in compressor:                   900.',
      'Pages occupied by compressor:                 200.'
    ].join('\n')
    expect(parseVmStatAvailable(out, 1000 * 16384)).toBe(500 * 16384)
    expect(parseVmStatAvailable('', 1000)).toBeNull()
  })
})

describe('parseIoregGpu', () => {
  it('提取利用率与在用内存', () => {
    const out = '"PerformanceStatistics" = {"Renderer Utilization %"=40,"Device Utilization %"=42,"In use system memory"=3501359104}'
    expect(parseIoregGpu(out)).toEqual({ utilization: 42, inUseMemory: 3501359104 })
    expect(parseIoregGpu('')).toEqual({ utilization: null, inUseMemory: null })
  })
})

describe('parseFootprint', () => {
  it('按 pid 取各进程 footprint（KB），忽略共享区块行', () => {
    const out = [
      '======================================================================',
      'Electron Helper [52141]: 64-bit    Footprint: 402867880 B (16384 bytes per page)',
      'Shared with Electron Helper (Renderer) [52167], Electron [52140]:',
      'Electron Helper (Renderer) [52167]: 64-bit    Footprint: 361039888 B (16384 bytes per page)',
      '    phys_footprint: 361039888 B'
    ].join('\n')
    expect([...parseFootprint(out)]).toEqual([[52141, 393426], [52167, 352578]])
    expect(parseFootprint('').size).toBe(0)
  })
})
