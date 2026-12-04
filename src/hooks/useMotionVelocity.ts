import { useEffect } from 'react'
import { cancelFrame, frame, useMotionValue, type MotionValue } from 'motion/react'

/**
 * 替代 motion 的 useVelocity：官方实现用 keepAlive 把回调挂进全局帧循环且卸载时不取消，
 * 值一旦变过，组件卸载后仍每帧执行并被帧循环持有（开关、标签反复挂载会无限累积，帧循环也停不下来）。
 * 这里只在有速度时逐帧跟进，速度归零即停，卸载时取消订阅与已排的帧任务。
 */
export function useMotionVelocity(value: MotionValue<number>): MotionValue<number> {
  const velocity = useMotionValue(value.getVelocity())
  useEffect(() => {
    const update = () => {
      const latest = value.getVelocity()
      velocity.set(latest)
      if (latest) frame.update(update)
    }
    const unsubscribe = value.on('change', () => frame.update(update))
    return () => {
      unsubscribe()
      cancelFrame(update)
    }
  }, [value, velocity])
  return velocity
}
