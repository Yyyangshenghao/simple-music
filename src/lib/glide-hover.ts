import { glideSelectMotion } from './motion-presets'

// React Bits Glide Select 的悬停高亮推广到全应用列表：每个 [data-glide-list] 只有一块高亮，
// 指针或键盘焦点落到其中的 [data-glide-item] 时，高亮从上一项滑到这一项；离开列表淡出。
// 文档级事件委托，列表只需打标记，虚拟列表重排行也不用逐行绑定。

const LIST = '[data-glide-list]'
const ITEM = '[data-glide-item], [role="menuitem"]'
const UNAVAILABLE = ':disabled, [aria-disabled="true"]'

const pills = new WeakMap<HTMLElement, HTMLElement>()
let activeList: HTMLElement | null = null

function pillFor(list: HTMLElement): HTMLElement {
  let pill = pills.get(list)
  if (!pill || pill.parentNode !== list) {
    pill = document.createElement('span')
    pill.dataset.glidePill = ''
    pill.setAttribute('aria-hidden', 'true')
    pill.style.transition = [
      `transform ${glideSelectMotion.glide}ms ${glideSelectMotion.ease}`,
      `width ${glideSelectMotion.glide}ms ${glideSelectMotion.ease}`,
      `height ${glideSelectMotion.glide}ms ${glideSelectMotion.ease}`,
      'opacity 150ms ease'
    ].join(', ')
    // 放在末尾而不是开头：不打乱列表里 :nth-child 之类的选择器；层级靠 z-index:-1 垫在各项下面。
    list.append(pill)
    pills.set(list, pill)
    if (getComputedStyle(list).position === 'static') list.style.position = 'relative'
  }
  return pill
}

function hide(list: HTMLElement | null) {
  if (!list) return
  delete pills.get(list)?.dataset.active
  if (activeList === list) activeList = null
}

function itemOf(target: EventTarget | null): { list: HTMLElement; item: HTMLElement } | null {
  if (!(target instanceof Element)) return null
  const item = target.closest<HTMLElement>(ITEM)
  const list = item?.closest<HTMLElement>(LIST)
  if (!item || !list || item.matches(UNAVAILABLE)) return null
  return { list, item }
}

function glideTo(list: HTMLElement, item: HTMLElement) {
  if (activeList && activeList !== list) hide(activeList)
  activeList = list
  const pill = pillFor(list)
  const listRect = list.getBoundingClientRect()
  const itemRect = item.getBoundingClientRect()
  // 屏幕坐标含祖先的 zoom/transform（如歌词页大屏放大播放操作区），高亮块却按列表自身坐标摆放，先换算回来。
  const scale = list.offsetWidth > 0 && listRect.width > 0 ? listRect.width / list.offsetWidth : 1
  const rect = { width: itemRect.width / scale, height: itemRect.height / scale }
  const x = (itemRect.left - listRect.left) / scale - list.clientLeft + list.scrollLeft
  const y = (itemRect.top - listRect.top) / scale - list.clientTop + list.scrollTop
  const style = getComputedStyle(item)
  pill.style.borderRadius = style.borderRadius
  const color = style.getPropertyValue('--glide-bg').trim()
  if (color) pill.style.background = color
  else pill.style.removeProperty('background')
  const place = () => {
    pill.style.width = `${rect.width}px`
    pill.style.height = `${rect.height}px`
    pill.style.transform = `translate(${x}px, ${y}px)`
  }
  if (pill.dataset.active === undefined) {
    // 从隐藏状态出现时直接落在当前项再淡入，不从很远的上一个位置滑过来。
    const transition = pill.style.transition
    pill.style.transition = 'none'
    place()
    void pill.offsetWidth
    pill.style.transition = transition
    pill.dataset.active = ''
  } else {
    place()
  }
}

export function installGlideHover(doc: Document = document): () => void {
  const onOver = (event: PointerEvent) => {
    if (event.pointerType === 'touch') return
    const hit = itemOf(event.target)
    if (hit) {
      glideTo(hit.list, hit.item)
      return
    }
    // 落在列表内的间隙或不可用项上时保持原位，离开列表才淡出。
    if (activeList && !(event.target instanceof Node && activeList.contains(event.target))) hide(activeList)
  }
  const onOut = (event: PointerEvent) => {
    if (!event.relatedTarget) hide(activeList)
  }
  const onFocusIn = (event: FocusEvent) => {
    const target = event.target
    if (!(target instanceof Element) || !target.matches(':focus-visible')) return
    const hit = itemOf(target)
    if (hit) glideTo(hit.list, hit.item)
  }
  const onFocusOut = (event: FocusEvent) => {
    if (!activeList) return
    const next = event.relatedTarget
    if (next instanceof Node && activeList.contains(next)) return
    if (activeList.matches(':hover')) return
    hide(activeList)
  }
  doc.addEventListener('pointerover', onOver, true)
  doc.addEventListener('pointerout', onOut, true)
  doc.addEventListener('focusin', onFocusIn, true)
  doc.addEventListener('focusout', onFocusOut, true)
  return () => {
    doc.removeEventListener('pointerover', onOver, true)
    doc.removeEventListener('pointerout', onOut, true)
    doc.removeEventListener('focusin', onFocusIn, true)
    doc.removeEventListener('focusout', onFocusOut, true)
    hide(activeList)
  }
}
