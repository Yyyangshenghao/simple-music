import { Selector } from '@astryxdesign/core/Selector'
import styles from './Select.module.css'

export interface SelectOption<T extends string> {
  value: T
  label: string
  disabled?: boolean
}

/**
 * 普通单选下拉：走 Astryx Selector（popover 在 top layer，模态窗口内不被裁剪）。
 * 外层自带 neutral 主题容器，设置页外的调用方无需再包；字体等带搜索的专用选择器保留自己的交互。
 */
export function Select<T extends string>({ value, onChange, options, 'aria-label': label, id, className = '', disabled = false, placeholder = '请选择' }: {
  value: T
  onChange(value: T): void
  options: readonly SelectOption<T>[]
  'aria-label': string
  id?: string
  className?: string
  disabled?: boolean
  placeholder?: string
}) {
  const unavailable = disabled || !options.some(option => !option.disabled)
  return (
    <span className={`${styles.root} no-drag ${className}`} data-astryx-theme="neutral">
      <Selector id={id} label={label} isLabelHidden size="sm" variant="secondary" width="100%" placement="below" placeholder={placeholder}
        isDisabled={unavailable} value={options.some(option => option.value === value) ? value : undefined}
        options={options.map(option => ({ value: option.value, label: option.label, disabled: option.disabled }))}
        onChange={next => {
          const option = options.find(item => item.value === next)
          if (option && !option.disabled) onChange(option.value)
        }} />
    </span>
  )
}
