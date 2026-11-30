import { useMemo } from 'react'
import { filterFontFamilies } from '../../lib/font-search'
import type { SystemFontFamily } from '../../types/ipc'
import { Select, type SelectOption } from './Select'

interface SystemFontPickerProps {
  id: string
  value: string
  fonts: SystemFontFamily[]
  loading: boolean
  defaultLabel?: string
  ariaLabel?: string
  onChange(value: string): void
}

export function SystemFontPicker({
  id,
  value,
  fonts,
  loading,
  defaultLabel = '系统默认',
  ariaLabel = '系统字体',
  onChange
}: SystemFontPickerProps) {
  const filter = useMemo(() => {
    const stored = value && !fonts.some(font => font.family === value) ? value : ''
    return (query: string): SelectOption<string>[] => {
      const keyword = query.trim().toLocaleLowerCase()
      const options: SelectOption<string>[] = keyword ? [] : [{ value: '', label: defaultLabel, previewFont: '' }]
      if (stored && stored.toLocaleLowerCase().includes(keyword)) {
        options.push({ value: stored, label: stored, previewFont: stored, tag: '存档' })
      }
      options.push(...filterFontFamilies(fonts, query).map(font => ({
        value: font.family,
        label: font.localizedName || font.family,
        description: font.localizedName && font.localizedName !== font.family ? font.family : undefined,
        previewFont: font.family
      })))
      return options
    }
  }, [defaultLabel, fonts, value])
  const options = useMemo(() => filter(''), [filter])

  return <Select id={id} aria-label={ariaLabel} value={value} options={options} disabled={loading} onChange={onChange}
    search={{ label: '搜索系统字体', placeholder: `搜索 ${fonts.length} 种字体`, empty: '没有匹配的字体', filter }} />
}
