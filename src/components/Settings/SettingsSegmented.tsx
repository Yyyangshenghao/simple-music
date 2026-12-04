import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'
import styles from './SettingsSegmented.module.css'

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
  return (
    <SegmentedControl label={label} size="sm" layout={fill ? 'fill' : 'hug'} isDisabled={disabled}
      className={`no-drag ${styles.root}${className ? ` ${className}` : ''}`}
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
