import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ present: false, remove: vi.fn(), effects: [] as (() => void | (() => void))[] }))
vi.mock('motion/react', () => ({ usePresence: () => [h.present, h.remove], useIsPresent: () => h.present }))
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useRef: (value: unknown) => ({ current: value }),
  useCallback: (fn: unknown) => fn,
  useLayoutEffect: (effect: () => void | (() => void)) => { h.effects.push(effect) },
}))

import { SproutPanel } from './SproutPanel'

describe('SproutPanel 不做收回动画时的退场', () => {
  beforeEach(() => { h.effects = []; h.remove.mockClear(); h.present = false })

  it('等 AnimatePresence 登记退场后才移除；同步移除会被忽略，菜单关不掉', async () => {
    SproutPanel({ anchor: () => null, children: null })
    h.effects.forEach(effect => effect())
    expect(h.remove).not.toHaveBeenCalled()
    await Promise.resolve()
    expect(h.remove).toHaveBeenCalledOnce()
  })

  it('移除前重新打开则取消', async () => {
    SproutPanel({ anchor: () => null, children: null })
    const cleanups = h.effects.map(effect => effect())
    cleanups.forEach(cleanup => cleanup?.())
    await Promise.resolve()
    expect(h.remove).not.toHaveBeenCalled()
  })
})
