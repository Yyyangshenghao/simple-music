import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'
import { useEffect, useRef, type CSSProperties } from 'react'
import { useMotion } from '../../hooks/useMotion'
import { holdBackground } from '../../lib/background-hold'
import { glassSegmentMotion } from '../../lib/motion-presets'
import styles from './SettingsSegmented.module.css'

const segmentStyle = { '--segment-slide': glassSegmentMotion.slide, '--segment-duration': `${glassSegmentMotion.duration}ms` } as CSSProperties

export interface SegmentedOption<T extends string | number> {
  value: T
  label: string
  /** 悬停说明；Astryx 的类型没有开放 title，按原生属性透传。 */
  title?: string
  /** 只表示状态、不可点选（如动效预设里的「自定义」）。 */
  passive?: boolean
}

/** 设置页分段切换：统一走 Astryx SegmentedControl，数值型选项在这里转成字符串。 */
export function SettingsSegmented<T extends string | number>({ label, value, options, onChange, disabled, fill, className }: {
  label: string
  value: T | null | undefined
  options: readonly SegmentedOption<T>[]
  onChange(value: T): void
  disabled?: boolean
  fill?: boolean
  className?: string
}) {
  const root = useRef<HTMLDivElement>(null)
  const shown = useRef(value)
  const motionOn = useMotion('indicatorMotion')
  // 流体玻璃：Astryx 的滑动选中块画在 ::before，横移途中叠加拉长压扁。
  useEffect(() => {
    if (shown.current === value) return
    shown.current = value
    if (!motionOn || document.documentElement.dataset.surfaceStyle !== 'liquid') return
    const { duration, scaleX, scaleY, times } = glassSegmentMotion
    holdBackground(duration)
    const animation = root.current?.animate(scaleX.map((x, i) => ({ scale: `${x} ${scaleY[i]}`, offset: times[i], easing: 'ease-in-out' })), { duration, pseudoElement: '::before' })
    return () => animation?.cancel()
  }, [value, motionOn])

  return (
    <SegmentedControl ref={root} label={label} size="sm" layout={fill ? 'fill' : 'hug'} isDisabled={disabled}
      style={segmentStyle}
      className={`no-drag ${styles.root}${motionOn ? ` ${styles.springy}` : ''}${className ? ` ${className}` : ''}`}
      value={value == null ? '' : String(value)}
      onChange={(next) => {
        const option = options.find((item) => String(item.value) === next)
        if (option && !option.passive) onChange(option.value)
      }}>
      {options.map((option) => (
        <SegmentedControlItem key={String(option.value)} value={String(option.value)} label={option.label}
          {...(option.title ? { title: option.title } as object : {})} />
      ))}
    </SegmentedControl>
  )
}
