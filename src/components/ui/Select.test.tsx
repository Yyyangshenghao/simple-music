import type { ReactElement } from 'react'
import { expect, it, vi } from 'vitest'
import { Selector } from '@astryxdesign/core/Selector'
import { Select } from './Select'

type Props = Record<string, any>
const options = [{ value: 'first', label: '第一项' }, { value: 'second', label: '第二项', disabled: true }]
function selector(props: Partial<Parameters<typeof Select<string>>[0]> = {}) {
  const root = Select({ value: 'first', options, onChange: vi.fn(), 'aria-label': '排序', ...props }) as ReactElement<Props>
  expect(root.props['data-astryx-theme']).toBe('neutral')
  const child = root.props.children as ReactElement<Props>
  expect(child.type).toBe(Selector)
  return child.props
}

it('选中值与禁用选项原样交给 Selector，禁用选项不会写入业务状态', () => {
  const change = vi.fn()
  const props = selector({ onChange: change })
  expect(props.value).toBe('first')
  expect(props.label).toBe('排序')
  expect(props.isLabelHidden).toBe(true)
  expect(props.options[1].disabled).toBe(true)
  props.onChange('second')
  expect(change).not.toHaveBeenCalled()
  props.onChange('first')
  expect(change).toHaveBeenCalledWith('first')
})

it('禁用或无可选项时整体禁用', () => {
  expect(selector({ disabled: true }).isDisabled).toBe(true)
  expect(selector({ options: [{ value: 'x', label: 'x', disabled: true }] }).isDisabled).toBe(true)
  expect(selector().isDisabled).toBe(false)
})

it('值不在选项里时显示占位文案', () => {
  const props = selector({ value: '', placeholder: '改为…' })
  expect(props.value).toBeUndefined()
  expect(props.placeholder).toBe('改为…')
})
