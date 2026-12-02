import styles from './TransportIcons.module.css'

/* 播放栏与托盘小播放器共用的走带图标与点击动效，保证两处控件同一套语言。 */

/** 切歌图标：双三角。点击时前一个三角缩小退场、后一个补到前面、末尾长出新三角；上一首整体镜像。 */
export function SkipIcon({ dir }: { dir: 'prev' | 'next' }) {
  return (
    <svg className={styles.skipIcon} viewBox="0 0 24 24" width="22" height="22" fill="currentColor" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true">
      <g transform={dir === 'prev' ? 'matrix(-1 0 0 1 24 0)' : undefined}>
        <path className={styles.skipLead} d="M0 6.5 9.5 12 0 17.5z" />
        <path className={styles.skipTrail} d="M0 6.5 9.5 12 0 17.5z" />
        <path className={styles.skipNew} d="M0 6.5 9.5 12 0 17.5z" />
      </g>
    </svg>
  )
}

/** 重播切歌推进动画：同 replayPlayStar，先移除再强制回流后写回，连点也能从头播。 */
export function replaySkip(button: Element | undefined) {
  const icon = button?.querySelector<SVGElement>(`.${styles.skipIcon}`)
  if (!icon) return
  delete icon.dataset.skip
  void icon.getBoundingClientRect()
  icon.dataset.skip = ''
}

export function PlayIcon() {
  return (
    <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true">
      <path d="M8 5v14l11-7z" />
    </svg>
  )
}

export function PauseIcon() {
  return (
    <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true">
      <path d="M6 5h4v14H6zM14 5h4v14h-4z" />
    </svg>
  )
}

/** 重播播放键的点击流光：开始播放时从下往上、暂停时从上往下。直接改 DOM 属性而不走 state，
 *  先移除再强制回流后写回，连点也能从头重播。 */
export function replayPlayStar(button: Element | undefined, dir: 'up' | 'down') {
  const star = button?.querySelector<HTMLElement>(`.${styles.playStar}`)
  if (!star) return
  delete star.dataset.dir
  void star.offsetWidth
  star.dataset.dir = dir
}

/** 播放键点击流光的载体，放在播放键内部；由 replayPlayStar 触发。 */
export function PlayStar() {
  return <span className={styles.playStar} aria-hidden="true" />
}
