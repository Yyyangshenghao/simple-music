import { useEffect, useRef } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { springSnappy } from '../../lib/motion-presets'
import { usePageTransition } from '../../hooks/useMotion'
import styles from './RollingNumber.module.css'

/** 数值变化时上下滚动换位：变大向上、变小向下；宽度固定，不推动旁边内容。 */
export function RollingNumber({ value, digits = 2 }: { value: number; digits?: number }) {
  const pageTransition = usePageTransition()
  const previous = useRef(value)
  const direction = value >= previous.current ? 1 : -1
  useEffect(() => { previous.current = value }, [value])
  return (
    <span className={styles.window} style={{ width: `${digits}ch` }}>
      <AnimatePresence initial={false} custom={direction}>
        <motion.span
          key={value}
          className={styles.value}
          custom={direction}
          variants={{
            enter: (way: number) => ({ y: `${way * 100}%`, opacity: 0 }),
            rest: { y: '0%', opacity: 1 },
            leave: (way: number) => ({ y: `${way * -100}%`, opacity: 0 }),
          }}
          initial="enter"
          animate="rest"
          exit="leave"
          transition={pageTransition(springSnappy)}
        >
          {value}
        </motion.span>
      </AnimatePresence>
    </span>
  )
}
