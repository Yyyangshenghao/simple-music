import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import { glassSelectMotion, glideSelectMotion } from '../../lib/motion-presets'
import { settleGlass } from '../../lib/background-hold'
import styles from './Select.module.css'

export interface SelectOption<T extends string> {
  value: T
  label: string
  disabled?: boolean
  description?: string
  previewFont?: string
  tag?: string
}

const motionStyle = {
  '--select-open': `${glideSelectMotion.open}ms`,
  '--select-close': `${glideSelectMotion.close}ms`,
  '--select-glide': `${glideSelectMotion.glide}ms`,
  '--select-ease': glideSelectMotion.ease,
  '--select-grow-open': `${glassSelectMotion.open}ms`,
  '--select-grow-close': `${glassSelectMotion.close}ms`,
  '--select-grow': glassSelectMotion.grow
} as CSSProperties

interface SelectSearch<T extends string> {
  label: string
  placeholder: string
  empty: string
  filter(query: string): readonly SelectOption<T>[]
}

/** React Bits Glide Select：菜单从触发器一角展开，同一块高亮在选项间滑动。 */
export function Select<T extends string>({ value, onChange, options, 'aria-label': label, id, className = '', disabled = false, placeholder = '请选择', search }: {
  value: T
  onChange(value: T): void
  options: readonly SelectOption<T>[]
  'aria-label': string
  id?: string
  className?: string
  disabled?: boolean
  placeholder?: string
  search?: SelectSearch<T>
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const menuId = useId()
  const listId = `${menuId}-list`
  const [phase, setPhase] = useState<'idle' | 'open' | 'closed'>('idle')
  const [query, setQuery] = useState('')
  const [activeValue, setActiveValue] = useState<T | null>(null)
  const open = phase === 'open'
  const selected = options.find(option => option.value === value)
  const unavailable = disabled || !options.some(option => !option.disabled)
  const searchable = !!search
  const visible = search && query ? search.filter(query) : options
  const selectedIndex = visible.findIndex(option => option.value === value && !option.disabled)
  const activeIndex = visible.findIndex(option => option.value === activeValue && !option.disabled)
  const highlight = activeIndex === -1 && search && query
    ? visible.findIndex(option => !option.disabled)
    : activeIndex

  function scrollToOption(index: number) {
    const viewport = list.current
    const row = viewport?.children[index + 1] as HTMLElement | undefined
    if (!viewport || !row || index < 0) return
    const top = row.offsetTop
    const bottom = top + row.offsetHeight
    if (top < viewport.scrollTop) viewport.scrollTop = top
    else if (bottom > viewport.scrollTop + viewport.clientHeight) viewport.scrollTop = bottom - viewport.clientHeight
  }

  useLayoutEffect(() => {
    const chip = trigger.current
    const panel = menu.current
    if (!open || !chip || !panel) return
    if (unavailable) {
      panel.hidePopover()
      return
    }
    // beforetoggle 可先于浮层进入 top layer，下一帧再测量实际尺寸和聚焦搜索框。
    const frame = requestAnimationFrame(() => {
      if (!panel.matches(':popover-open')) return
      const rect = chip.getBoundingClientRect()
      const { clientWidth, clientHeight } = document.documentElement
      const margin = 8
      const gap = 6
      const width = Math.min(Math.max(rect.width, searchable ? 276 : 176), clientWidth - margin * 2)
      const below = clientHeight - rect.bottom - gap - margin
      const above = rect.top - gap - margin
      // 先测量自然高度，再按可用空间截短，长列表在浮层内部滚动。
      panel.style.maxHeight = 'none'
      const flip = panel.offsetHeight > below && above > below
      const alignRight = rect.left + width > clientWidth - margin
      const left = Math.min(clientWidth - width - margin, Math.max(margin, alignRight ? rect.right - width : rect.left))
      Object.assign(panel.style, {
        width: `${width}px`,
        left: `${left}px`,
        top: flip ? 'auto' : `${rect.bottom + gap}px`,
        bottom: flip ? `${clientHeight - rect.top + gap}px` : 'auto',
        maxHeight: `${Math.min(320, flip ? above : below)}px`,
        transformOrigin: `${alignRight ? 'right' : 'left'} ${flip ? 'bottom' : 'top'}`
      })
      // 流体玻璃：收起态恰好盖住触发器，先提交一次样式，再由 data-positioned 触发长出过渡。
      panel.style.setProperty('--select-from-x', String(rect.width / width))
      panel.style.setProperty('--select-from-y', String(rect.height / panel.offsetHeight))
      panel.style.setProperty('--select-from-shift', `${(flip ? 1 : -1) * (rect.height + gap)}px`)
      void panel.offsetHeight
      settleGlass(panel, glassSelectMotion.open)
      panel.dataset.positioned = ''
      scrollToOption(selectedIndex)
      searchInput.current?.focus({ preventScroll: true })
    })
    return () => { cancelAnimationFrame(frame); settleGlass(panel, glassSelectMotion.close) }
  }, [open, unavailable, searchable])

  useEffect(() => {
    if (!open) return
    const closeOnMove = (event: Event) => {
      const target = event.target
      if (event.type === 'scroll' && target instanceof Node && !target.contains(trigger.current)) return
      menu.current?.hidePopover()
    }
    window.addEventListener('resize', closeOnMove)
    window.addEventListener('scroll', closeOnMove, true)
    return () => {
      window.removeEventListener('resize', closeOnMove)
      window.removeEventListener('scroll', closeOnMove, true)
    }
  }, [open])

  function pick(option: SelectOption<T>) {
    if (unavailable || option.disabled) return
    menu.current?.hidePopover()
    trigger.current?.focus({ preventScroll: true })
    if (option.value !== value) onChange(option.value)
  }

  function optionAtPointer(event: PointerEvent<HTMLDivElement>) {
    const row = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-select-index]')
    if (!row || !event.currentTarget.contains(row)) return
    const option = visible[Number(row.dataset.selectIndex)]
    return option?.disabled ? undefined : option
  }

  function updateQuery(next: string) {
    setQuery(next)
    setActiveValue(null)
    if (list.current) list.current.scrollTop = 0
  }

  function navigate(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      event.stopPropagation()
      menu.current?.hidePopover()
      trigger.current?.focus({ preventScroll: true })
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) {
        trigger.current?.click()
        return
      }
      const direction = event.key === 'ArrowDown' ? 1 : -1
      const from = highlight === -1 ? selectedIndex : highlight
      for (let step = 1; step <= visible.length; step++) {
        const index = ((from === -1 && direction === -1 ? 0 : from) + step * direction + visible.length) % visible.length
        if (!visible[index].disabled) {
          setActiveValue(visible[index].value)
          scrollToOption(index)
          break
        }
      }
    } else if (open && (event.key === 'Enter' || (!search && event.key === ' '))) {
      const option = visible[highlight === -1 ? selectedIndex : highlight]
      if (option) {
        event.preventDefault()
        pick(option)
      }
    }
  }

  return (
    <div className={`${styles.root} ${className}`} data-searchable={search ? '' : undefined} style={motionStyle}>
      <button ref={trigger} id={id} type="button" className={`${styles.trigger} no-drag`}
        aria-label={label} aria-haspopup="listbox" aria-expanded={open} aria-controls={phase === 'idle' ? undefined : listId}
        aria-activedescendant={open && !search && highlight >= 0 ? `${listId}-${highlight}` : undefined}
        role={search ? undefined : 'combobox'} aria-disabled={unavailable || undefined} popoverTarget={menuId} disabled={unavailable} onKeyDown={navigate}>
        <span className={styles.label} title={selected?.description ? `${selected.label} · ${selected.description}` : selected?.label}>
          {selected?.label ?? placeholder}
        </span>
        <svg className={styles.chevron} viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
      </button>
      <div id={menuId} ref={menu} popover="auto" data-glide-select="" data-lg="" className={`${styles.menu} no-drag`}
        onBeforeToggle={event => {
          if (event.target !== event.currentTarget) return
          const opening = event.newState === 'open'
          setPhase(opening ? 'open' : 'closed')
          if (opening) {
            delete event.currentTarget.dataset.positioned
            setQuery('')
            setActiveValue(search && selected && !selected.disabled ? selected.value : null)
          }
        }}>
        {phase !== 'idle' && <>
          {search && <div className={styles.searchBar}>
            <input ref={searchInput} className={styles.search} role="combobox" autoComplete="off"
              aria-label={search.label} aria-expanded={open} aria-controls={listId}
              aria-activedescendant={highlight >= 0 ? `${listId}-${highlight}` : undefined}
              placeholder={search.placeholder} value={query} onKeyDown={navigate}
              onChange={event => updateQuery(event.target.value)} />
            {query && <button type="button" className={styles.clear} aria-label="清空搜索" onClick={() => {
              updateQuery('')
              searchInput.current?.focus({ preventScroll: true })
            }}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m5 5 6 6m0-6-6 6" /></svg></button>}
          </div>}
          <div id={listId} ref={list} className={styles.list} role="listbox" aria-label={label}
            data-gliding={highlight >= 0 ? '' : undefined}
            onPointerDown={event => {
              if (event.pointerType !== 'mouse' || event.button !== 0 || !optionAtPointer(event)) return
              event.preventDefault()
              event.currentTarget.setPointerCapture(event.pointerId)
            }}
            onPointerMove={event => {
              if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
              const option = optionAtPointer(event)
              if (option) setActiveValue(option.value)
            }}
            onPointerUp={event => {
              if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
              const option = optionAtPointer(event)
              if (option) pick(option)
            }}>
            <span aria-hidden="true" className={styles.highlight} data-active={highlight >= 0 ? '' : undefined}
              style={{ '--select-row-index': Math.max(0, highlight >= 0 ? highlight : selectedIndex) } as CSSProperties} />
            {visible.map((option, index) => (
              <div key={option.value} id={`${listId}-${index}`} className={styles.option} role="option"
                aria-selected={option.value === value} aria-disabled={option.disabled || undefined}
                data-select-index={index}
                onPointerEnter={event => {
                  if (event.pointerType !== 'touch' && !option.disabled) setActiveValue(option.value)
                }}
                onMouseDown={event => event.preventDefault()}
                onClick={() => pick(option)}>
                {option.previewFont !== undefined && <span className={styles.preview} style={{ fontFamily: option.previewFont || undefined }} aria-hidden="true">Aa</span>}
                <span className={styles.optionLabels}>
                  <span className={styles.label} title={option.label}>{option.label}</span>
                  {option.description && <span className={styles.description}>{option.description}</span>}
                </span>
                {option.tag && <span className={styles.description}>{option.tag}</span>}
                <svg className={styles.check} viewBox="0 0 16 16" aria-hidden="true"><path d="m3.5 8 3 3 6-6" /></svg>
              </div>
            ))}
          </div>
          {search && !visible.length && <div className={styles.empty} role="status">{search.empty}</div>}
        </>}
      </div>
    </div>
  )
}
