import { describe, expect, it } from 'vitest'
import { notchLyricsPayload } from './notch-lyrics-sync'

const lines = [
  { time: 10, text: '第一句' },
  { time: 14, text: '第二句' },
]
const base = { trackKey: 'local:1', currentIndex: 0, lines, wordLines: [], offsetSec: 0 }

describe('notchLyricsPayload', () => {
  it('歌词属于当前曲目时给出当前句、下一句、句长与时钟', () => {
    const payload = notchLyricsPayload('local:1', base, 11.5, true, 1)
    expect(payload).toMatchObject({ lineIndex: 0, line: '第一句', nextLine: '第二句', lineDurationMs: 4000 })
    expect(payload.clock).toEqual({ elapsedMs: 1500, playing: true, rate: 1 })
  })

  it('歌词还停在上一首或前奏时正文为空', () => {
    expect(notchLyricsPayload('local:2', base, 11, true, 1).line).toBe('')
    expect(notchLyricsPayload('local:1', { ...base, currentIndex: -1 }, 2, true, 1).line).toBe('')
  })

  it('只采用与正文一致的逐字时间轴，并以其时长为句长', () => {
    const wordLine = { time: 10, durationMs: 3200, words: [
      { text: '第一', startMs: 0, durationMs: 1600 }, { text: '句', startMs: 1600, durationMs: 1600 },
    ] }
    expect(notchLyricsPayload('local:1', { ...base, wordLines: [wordLine] }, 10, true, 1))
      .toMatchObject({ wordLine, lineDurationMs: 3200 })
    const mismatched = { ...wordLine, words: [{ text: '别的', startMs: 0, durationMs: 100 }] }
    expect(notchLyricsPayload('local:1', { ...base, wordLines: [mismatched] }, 10, true, 1).wordLine).toBeUndefined()
  })

  it('歌词偏移计入时钟，最后一句用兜底句长', () => {
    const payload = notchLyricsPayload('local:1', { ...base, currentIndex: 1, offsetSec: 0.5 }, 15, false, 1)
    expect(payload).toMatchObject({ nextLine: '', lineDurationMs: 4000 })
    expect(payload.clock.elapsedMs).toBe(1500)
  })
})
