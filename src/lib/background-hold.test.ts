import { afterEach, beforeEach, expect, it, vi } from 'vitest'

let hold: typeof import('./background-hold')
const root = { dataset: { surfaceStyle: 'liquid' } as Record<string, string> }
const panel = () => ({ dataset: {} as Record<string, string> }) as unknown as HTMLElement

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  vi.stubGlobal('document', { documentElement: root })
  root.dataset.surfaceStyle = 'liquid'
  vi.resetModules()
  hold = await import('./background-hold')
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

it('停帧取最晚的到期时刻，短的登记不会提前结束长的', () => {
  hold.holdBackground(400)
  hold.holdBackground(100)
  expect(hold.backgroundHoldLeft()).toBe(400)
  vi.advanceTimersByTime(400)
  expect(hold.backgroundHoldLeft()).toBe(0)
})

it('浮层连续开合时折射从最后一次起算，停稳后恢复', () => {
  const element = panel()
  hold.settleGlass(element, 200)
  vi.advanceTimersByTime(150)
  hold.settleGlass(element, 200)
  vi.advanceTimersByTime(150)
  expect(element.dataset.lgMoving).toBe('')
  vi.advanceTimersByTime(50)
  expect(element.dataset.lgMoving).toBeUndefined()
})

it('其他界面风格不停背景、不加标记', () => {
  root.dataset.surfaceStyle = 'frosted'
  const element = panel()
  hold.settleGlass(element, 200)
  expect(element.dataset.lgMoving).toBeUndefined()
  expect(hold.backgroundHoldLeft()).toBe(0)
})
