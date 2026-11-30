/** 原生时间戳驱动的逐字高亮：每个词独立裁剪，媒体时钟直接定位浏览器动画。 */

import { memo, useLayoutEffect, useMemo, useRef } from 'react'
import { useSettingsStore } from '../../stores/settings'
import { subscribeLyricFrames } from '../../lib/lyric-frame-clock'
import { createWordHighlightTimeline, hasWordTiming } from '../../lib/word-highlight-timeline'
import { groupLyricBreakUnits } from '../../lib/lyric-line-break'
import type { WordToken } from '../../types/domain'
import styles from './KtvLine.module.css'

interface KtvLineProps {
  words: WordToken[]
  lineStartMs: number      // 行起始时间（歌曲内绝对毫秒）
  active: boolean          // 是否是当前正在演唱的行
  dim?: boolean            // 非当前行（过去/未来）时为 true
  past?: boolean           // 已唱过的行：字保持点亮，仅整行淡出
  translationText?: string
  romaText?: string        // 罗马音注音行,显示在主歌词与翻译之间
  alignLeft?: boolean      // 左对齐（歌词页左右布局的右栏）；默认居中（3D 叠加层）
  instantFill?: boolean    // 极短句：不逐字扫光，激活即整句点亮
}

export const KtvLine = memo(function KtvLine({ words, lineStartMs, active, dim, past, translationText, romaText, alignLeft, instantFill }: KtvLineProps) {
  const wordsRef = useRef<HTMLDivElement>(null)
  const wordMotion = useSettingsStore((s) => s.performance.lyricsWordMotion)

  const highlight = active && wordMotion && !instantFill && hasWordTiming(words)
  const solidFill = active ? !highlight : wordMotion && (!dim || past)
  // 按词组成不可拆的换行单元，标点不落单；亮层顺序与 words 一致，逐字时间轴照常对应。
  const units = useMemo(() => groupLyricBreakUnits(words.map((word) => word.text)), [words])
  // 换句时在绘制前就把新挂载的亮层对齐媒体时钟。
  useLayoutEffect(() => {
    if (!highlight || !wordsRef.current) return
    const elements = Array.from(wordsRef.current.querySelectorAll(`.${styles.charFill}`))
    const timeline = createWordHighlightTimeline(elements, words)
    if (!timeline) return
    const stop = subscribeLyricFrames(({ time }) => timeline.seek(time * 1000 - lineStartMs))
    return () => {
      stop()
      timeline.dispose()
    }
  }, [highlight, lineStartMs, words])

  return (
    <div className={[
      styles.line,
      active ? styles.active : '',
      solidFill ? styles.solidFill : '',
      dim ? styles.dim : '',
      alignLeft ? styles.alignLeft : '',
    ].filter(Boolean).join(' ')}>
      <div className={styles.words} ref={wordsRef}>
        {!wordMotion ? <span className={styles.char}>{words.map(word => word.text).join('')}</span> : units.map((unit) => (
          <span key={unit[0]} className={styles.unit}>
            {unit.map((i) => (
              <span key={i} className={styles.char}>
                {words[i].text}
                {highlight && <span className={styles.charFill} aria-hidden="true">{words[i].text}</span>}
              </span>
            ))}
          </span>
        ))}
      </div>
      {romaText && (
        <div className={styles.roma}>{romaText}</div>
      )}
      {translationText && (
        <div className={styles.translation}>{translationText}</div>
      )}
    </div>
  )
})
