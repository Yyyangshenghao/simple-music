import styles from './RoamGuide.module.css'

const STEPS = [
  { title: '选歌手', text: '点头像，相近的歌手会跟着出现' },
  { title: '开始漫游', text: '从他们的歌里随机挑，马上播放' },
  { title: '一直听', text: '快播完自动续上，随时可以换歌手' },
]

/** 第一次漫游前的三步指引；开始过一次后由漫游状态取代。 */
export function RoamGuide() {
  return (
    <ol className={styles.guide} aria-label="漫游怎么用">
      {STEPS.map(({ title, text }) => (
        <li key={title}>
          <strong>{title}</strong>
          <span>{text}</span>
        </li>
      ))}
    </ol>
  )
}
