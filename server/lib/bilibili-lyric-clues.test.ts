import { describe, expect, it } from 'vitest'
import { lyricLinesFromComments, lyricLinesFromText, titleLyricQuotes } from './bilibili-lyric-clues'

describe('B 站歌词线索', () => {
  it('标题引号里的整句是歌词摘句，书名号歌名和过短引语不算', () => {
    expect(titleLyricQuotes('【Hi-Res】《晴天》- 周杰伦 -‘故事的小黄花’')).toEqual(['故事的小黄花'])
    expect(titleLyricQuotes('“后来 我总算学会了如何去爱”|《后来》')).toEqual(['后来 我总算学会了如何去爱'])
    expect(titleLyricQuotes('《稻香》「神作」')).toEqual([])
  })

  it('多行短句的简介取中段的句子，信息行与颜文字不算', () => {
    const desc = '歌曲：稻香\n演唱：周杰伦\n对这个世界如果你有太多的抱怨\n跌倒了就不敢继续往前走\n为什么人要这么的脆弱 堕落\n请你打开电视看看\n多少人为生命在努力勇敢的走下去\n(ノ ◑ڡ◑)ノ'
    expect(lyricLinesFromText(desc)).toEqual(['多少人为生命在努力勇敢的走下去', '为什么人要这么的脆弱 堕落'])
  })

  it('散文、长评与参数说明不当歌词', () => {
    expect(lyricLinesFromText('就是这首歌让我有了活下去的勇气，我先天性心衰，2020年被确诊，住进了ICU，高中三年都在吃药。')).toEqual([])
    expect(lyricLinesFromText('音源:FLAC / 44.1 kHz\n时长:3:43\n话筒:Neumann\n工作站:PT')).toEqual([])
    expect(lyricLinesFromText('今天去了医院。\n医生说没事。\n回家路上下雨了。\n心情还不错。')).toEqual([])
  })

  it('评论置顶优先，其次按点赞，只取像歌词的', () => {
    const lyric = '在这个世界里\n寻找着你的梦想\n你问我梦想在哪里\n我还年轻我还年轻\n他们都说我们把理想都忘在'
    expect(lyricLinesFromComments([
      { message: '这首歌啊，不是唱恋爱喜欢的，听这首歌的词也不是唱这些的，弹幕突然增加许多表白，完全词不达意。', like: 900, pinned: false },
      { message: `【置顶】${lyric}`, like: 3, pinned: true },
    ])).toEqual(['他们都说我们把理想都忘在'])
  })
})

describe('英文撇号', () => {
  it('缩写里的撇号不当引号', () => {
    expect(titleLyricQuotes("Taylor Swift - I Don't Wanna Live Forever I'm")).toEqual([])
    expect(titleLyricQuotes("《晴天》'故事的小黄花 从出生那年'")).toEqual(['故事的小黄花 从出生那年'])
  })
})
