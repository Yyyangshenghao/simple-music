import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { Select } from './Select'

const options = [{ value: 'first', label: '第一项' }, { value: 'second', label: '第二项', disabled: true }]
function render(props: Partial<Parameters<typeof Select<string>>[0]> = {}) {
  return renderToStaticMarkup(<Select value="first" options={options} onChange={vi.fn()} aria-label="排序" {...props} />)
}

it('显示当前值并关联原生下拉浮层', () => {
  const html = render({ id: 'order' })
  const popover = html.match(/popoverTarget="([^"]+)"/)?.[1]
  expect(popover).toBeTruthy()
  expect(html).toContain(`id="${popover}" popover="auto" data-glide-select=""`)
  expect(html).toMatch(/<button[^>]*id="order"[^>]*aria-expanded="false"[^>]*role="combobox"/)
  expect(html).toContain('>第一项</span>')
})

it('禁用或无可选项时整体禁用', () => {
  expect(render({ disabled: true })).toContain('disabled=""')
  expect(render({ options: options.slice(1) })).toContain('disabled=""')
  expect(render({ options: [] })).toContain('disabled=""')
  expect(render()).not.toContain('disabled=""')
})

it('值不在选项里时显示占位文案', () => {
  expect(render({ value: '', placeholder: '改为…' })).toContain('>改为…</span>')
})
