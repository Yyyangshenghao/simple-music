import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { animate, useMotionValue, useMotionValueEvent, type AnimationPlaybackControls, type MotionValue } from 'motion/react'
import { usePageTransition } from '../../hooks/useMotion'
import { shuangeSpring } from '../../lib/motion-presets'
import { alignDeck, shuangeTrackKey, type DeckOrder } from '../../lib/shuange-deck'
import { useShuangeStore } from '../../stores/shuange'
import type { Track } from '../../types/domain'

/** 画面前后各保留的歌曲数，快速连切时离场的那首不会提前消失。 */
const REACH = 2

export interface DeckSlide { track: Track; ordinal: number }

export interface ShuangeDeck {
  /** 连续位置，整数即停在某一首；拖动、滚动和切歌动画都只改它。 */
  position: MotionValue<number>
  slides: DeckSlide[]
  /** 画面正停在（或正滑向）的那首；切歌时先于声音更新。 */
  view: number
  current: Track | undefined
  hasPrevious: boolean
  hasNext: boolean
  step(direction: 1 | -1, velocity?: number): void
  jumpTo(index: number): void
  /** 回到当前这首的停靠位。 */
  settle(velocity?: number): void
  grab(): void
}

/**
 * 刷歌的画面位置。切歌要等宿主准备音频，界面先滑过去，声音随后跟上；
 * 宿主没有切成（补货失败、被更新的操作取代）时滑回实际播放的那首。
 */
export function useShuangeDeck(): ShuangeDeck {
  const pageTransition = usePageTransition()
  const feed = useShuangeStore(state => state.feed)
  const index = useShuangeStore(state => state.index)
  const upcoming = useShuangeStore(state => state.upcoming)

  const [order, setOrder] = useState<DeckOrder & { feed: Track[] }>(() => ({ ...alignDeck({ keys: [], base: 0 }, feed), feed }))
  let { base } = order
  if (order.feed !== feed) {
    const next = { ...alignDeck(order, feed), feed }
    base = next.base
    setOrder(next)
  }
  const playing = base + Math.max(0, index)

  // 当前批刷到末尾时，把已备好的下一批首曲接在后面。
  const list = upcoming && feed.length && index === feed.length - 1
    && !feed.some(track => shuangeTrackKey(track) === shuangeTrackKey(upcoming)) ? [...feed, upcoming] : feed

  const [intent, setIntent] = useState<number | null>(null)
  const pending = useRef(0)
  const wanted = intent ?? playing
  const view = Math.max(base, Math.min(wanted, base + Math.max(0, list.length - 1)))

  const position = useMotionValue(view)
  const motion = useRef<AnimationPlaybackControls | null>(null)
  const latest = useRef({ view, base, length: list.length })
  latest.current = { view, base, length: list.length }

  const glide = useCallback((target: number, velocity = 0) => {
    motion.current?.stop()
    motion.current = animate(position, target, pageTransition({ ...shuangeSpring, velocity }))
  }, [pageTransition, position])

  const throwVelocity = useRef(0)
  useLayoutEffect(() => {
    // 从「刷过的歌」跳得很远时不逐首滑过，只走最后半程。
    if (Math.abs(position.get() - view) > 1.6) position.jump(view - Math.sign(view - position.get()) * 0.5)
    if (position.get() !== view) glide(view, throwVelocity.current)
    throwVelocity.current = 0
  }, [glide, position, view])
  useEffect(() => () => motion.current?.stop(), [])

  const follow = useCallback((target: number | null, action: Promise<void>) => {
    if (target !== null) setIntent(target)
    pending.current++
    const done = () => { if (--pending.current === 0) setIntent(null) }
    void Promise.resolve(action).then(done, done)
  }, [])

  const step = useCallback((direction: 1 | -1, velocity = 0) => {
    const { view, base, length } = latest.current
    const target = view + direction
    if (target < base) { glide(view, velocity); return }
    const available = target < base + length
    throwVelocity.current = velocity
    if (!available) glide(view, velocity)
    const store = useShuangeStore.getState()
    // 立即记下新位置，同一帧内连续操作也按最新位置计算。
    if (available) latest.current = { ...latest.current, view: target }
    follow(available ? target : null, direction > 0 ? store.next() : store.prev())
  }, [follow, glide])

  const jumpTo = useCallback((next: number) => {
    follow(latest.current.base + next, useShuangeStore.getState().loadIndex(next))
  }, [follow])

  const settle = useCallback((velocity = 0) => glide(latest.current.view, velocity), [glide])
  const grab = useCallback(() => motion.current?.stop(), [])

  const slides = list.map((track, i) => ({ track, ordinal: base + i })).filter(slide => Math.abs(slide.ordinal - view) <= REACH)
  return {
    position, slides, view, current: list[view - base],
    hasPrevious: view > base, hasNext: view < base + list.length - 1,
    step, jumpTo, settle, grab,
  }
}

/** 把与停靠位的距离写成 --d（带方向）与 --a（0 到 1），位移、缩放和透明度都由 CSS 推算，拖动时不触发 React 渲染。 */
export function useSlideDistance(ref: RefObject<HTMLElement | null>, position: MotionValue<number>, ordinal: number): void {
  const apply = (value: number) => {
    const distance = ordinal - value
    ref.current?.style.setProperty('--d', distance.toFixed(4))
    ref.current?.style.setProperty('--a', Math.min(1, Math.abs(distance)).toFixed(4))
  }
  useLayoutEffect(() => apply(position.get()))
  useMotionValueEvent(position, 'change', apply)
}
