import { bilibiliTitleText } from '../../src/lib/bilibili-title'

/**
 * 从 B 站标题摘句、简介、评论里挑可用来「按歌词搜歌」的句子。
 * 只认歌词的形态：标题里成对引号括起的整句；简介/评论里连续多行短句（散文、长评通常是一整段长句）。
 */
const QUERY_MIN = 6
const QUERY_MAX = 24
/** 歌曲信息行（「词:」「话筒:」这类键值）、链接、时间轴等不是歌词。 */
const NOT_LYRIC_LINE = /https?:\/\/|www\.|@|[:：]|作词|作曲|编曲|演唱|原唱|翻唱|歌手|歌名|曲名|混音|母带|制作|出品|策划|后期|封面|视频|bgm|^\s*[(（【\[]?\s*(?:置顶|歌词)\s*[)）】\]]?\s*$/iu

function cleanLine(line: string): string {
  return line
    .replace(/【\s*置顶\s*】|\[\s*置顶\s*\]/gu, ' ')
    .replace(/\[[^\]]{1,12}\]/gu, ' ') // 表情 [doge]
    .replace(/\s*\d{1,2}:\d{2}(?::\d{2})?\s*$/u, '') // 行尾时间戳
    .replace(/[\s　]+/gu, ' ')
    .trim()
}

function queryText(line: string): string {
  return line.replace(/[，,。.！!？?；;、~～…“”"‘’'「」『』《》]+/gu, ' ').replace(/\s+/g, ' ').trim()
}

const length = (text: string) => [...text.replace(/\s/g, '')].length
/** 颜文字、符号行：文字占比不足七成。 */
const wordy = (text: string) => [...text.replace(/\s/g, '')].filter(char => /[\p{L}\p{N}]/u.test(char)).length >= length(text) * 0.7

/** 标题里引号括起的摘句（「故事的小黄花」“后来 我总算学会了如何去爱”）。《》是歌名，不算。 */
export function titleLyricQuotes(rawTitle: string): string[] {
  const title = bilibiliTitleText(rawTitle).normalize('NFKC')
  // ASCII 撇号两侧是字母时是英文缩写（Don't、I'm），不是引号。
  const quotes = [...title.matchAll(/「([^」]+)」|『([^』]+)』|[“"]([^”"]+)[”"]|(?:‘|(?<!\p{L})')([^’']+)(?:’|'(?!\p{L}))/gu)]
    .map(match => queryText(match[1] ?? match[2] ?? match[3] ?? match[4] ?? ''))
  return quotes.filter(text => length(text) >= QUERY_MIN && length(text) <= 40)
}

/**
 * 一段文字像歌词时返回其中适合搜索的一两句：至少四行，七成以上是 4–30 字的短行，句号结尾的行不超过三成。
 * 取中段的较长句，开头几行常是歌名或歌手。
 */
export function lyricLinesFromText(text: unknown, max = 2): string[] {
  if (typeof text !== 'string') return []
  const lines = bilibiliTitleText(text.slice(0, 3000)).normalize('NFKC').split(/\r?\n/u).map(cleanLine).filter(Boolean)
  const lyricLines = lines.filter(line => !NOT_LYRIC_LINE.test(line) && wordy(line))
  if (lyricLines.length < 4) return []
  const short = lyricLines.filter(line => length(line) >= 4 && length(line) <= 30)
  const prose = lyricLines.filter(line => /[。！？!?]$/u.test(line))
  if (short.length < lyricLines.length * 0.7 || prose.length > lyricLines.length * 0.3) return []
  const middle = short.slice(Math.min(2, Math.floor(short.length / 3)))
  const picked = middle.map(queryText).filter(line => length(line) >= QUERY_MIN && length(line) <= QUERY_MAX)
    .sort((a, b) => length(b) - length(a))
  return [...new Set(picked)].slice(0, max)
}

export interface CommentLike { message: string; like: number; pinned: boolean }

/** 置顶评论优先，其余按点赞；只取像歌词的那几条。 */
export function lyricLinesFromComments(comments: CommentLike[], max = 2): string[] {
  const ordered = [...comments].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.like - a.like)
  const lines: string[] = []
  for (const comment of ordered) {
    if (length(comment.message) < 30) continue
    for (const line of lyricLinesFromText(comment.message, 1)) if (!lines.includes(line)) lines.push(line)
    if (lines.length >= max) break
  }
  return lines
}
