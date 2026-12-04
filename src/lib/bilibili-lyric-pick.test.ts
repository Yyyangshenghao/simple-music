import { describe, expect, it } from 'vitest'
import type { Track } from '../types/domain'
import { isNonOriginalBilibiliVideo, lyricsContainClue, pickBilibiliLyricCandidate, scoreBilibiliLyricCandidates } from './bilibili-lyric-pick'

const video = (title: string, duration: number, extra: Partial<Track> = {}): Track => ({
  provider: 'bilibili', source: 'bilibili', type: 'song', id: 'BV1', bvid: 'BV1', name: title, videoTitle: title,
  artist: 'UP', artists: [], uploader: 'UP', duration, ...extra,
})
const song = (source: 'netease' | 'qq', id: string, name: string, artist: string, duration: number): Track => ({
  provider: source, source, type: 'song', id, name, artist, artists: [{ id: null, name: artist }], duration,
})
const pick = (v: Track, candidates: Track[]) => pickBilibiliLyricCandidate(scoreBilibiliLyricCandidates(v, candidates))?.track.id ?? null

describe('B 站取词多平台评分', () => {
  it('录音棚试听差几秒仍按标题歌手取词，严格识别的 3 秒门槛不适用', () => {
    expect(pick(video('在百万豪装录音棚大声听邓紫棋《光年之外》【Hi-res】', 241_000), [
      song('netease', 'gem', '光年之外', 'G.E.M.邓紫棋', 236_000), song('netease', 'x', '光年之外', '爱因斯毯', 235_000),
    ])).toBe('gem')
    expect(pick(video('邓紫棋《光年之外》', 250_000), [song('netease', 'gem', '光年之外', 'G.E.M.邓紫棋', 236_000)])).toBeNull()
  })

  it('标题只有歌名时，靠多平台收录与搜索排名选原唱；翻唱版本标注直接排除', () => {
    const qq = song('qq', 'jay', '晴天', '周杰伦', 269_000)
    const candidates = [
      song('netease', 'rya', '晴天 (原唱 周杰伦)', 'RyaVocal', 270_700), song('netease', 'jay-n', '晴天', '周杰伦', 269_000),
      qq, song('qq', 'mc', '晴天 (女声独唱版)', '梅菜扣肉肉', 268_000),
    ]
    expect(pick(video('「晴天」故事的小黄花从出生那年就飘着', 270_000), candidates)).toBe('jay-n')
    // 只有一个平台、没有歌手证据：不猜。
    expect(pick(video('「晴天」故事的小黄花从出生那年就飘着', 270_000), [qq, song('qq', 'other', '晴天', '其他歌手', 270_000)])).toBeNull()
  })

  it('标签里的歌手可作证据，但标题点名的歌手优先', () => {
    expect(pick(video('“原来你是我最想留住的幸运” #小幸运', 261_000, { bilibiliTags: ['田馥甄', '耳机'] }), [
      song('qq', 'hebe', '小幸运', '田馥甄', 265_000), song('qq', 'other', '小幸运', '别人', 262_000),
    ])).toBe('hebe')
    // 标题写的是张清芳，标签里的熊美玲（作曲）时长更接近也不采用。
    expect(pick(video('张清芳-我还年轻', 265_000, { bilibiliTags: ['张清芳', '熊美玲'] }), [
      song('qq', 'zqf', '我还年轻', '张清芳', 294_000), song('qq', 'xml', '我还年轻', '熊美玲', 265_000),
    ])).toBeNull()
  })

  it('不同录音分数接近时不猜，歌词核验对上的候选胜出', () => {
    const v = video('“还记得你说家是唯一的城堡”', 223_000)
    const scored = scoreBilibiliLyricCandidates(v, [song('qq', 'a', '还记得你说家是唯一的城堡', '甲', 223_000), song('qq', 'b', '还记得你说家是唯一的城堡', '乙', 223_000)])
    expect(scored).toEqual([])
    const names = scoreBilibiliLyricCandidates(video('《稻香》', 223_000), [
      song('netease', 'lie', '稻香', 'Lie', 223_000), song('qq', 'jay', '稻香', '周杰伦', 223_500),
    ])
    expect(pickBilibiliLyricCandidate(names)).toBeNull()
    names.find(item => item.track.id === 'jay')!.verified = true
    expect(pickBilibiliLyricCandidate(names)?.track.id).toBe('jay')
  })

  it('演奏、鼓谱、翻唱、现场不取原曲歌词；歌词摘句里的字不算版本标记', () => {
    for (const title of ['《我还年轻 我还年轻》 老王乐队 动态鼓谱', '【钢琴改编】《演员》', '小女孩版《孤勇者》', '陈奕迅《孤勇者》现场']) {
      expect(isNonOriginalBilibiliVideo(video(title, 1))).toBe(true)
    }
    expect(isNonOriginalBilibiliVideo(video('《晴天》', 1, { bilibiliTags: ['翻唱'] }))).toBe(true)
    expect(isNonOriginalBilibiliVideo(video('周杰伦《晴天》「从前从前 现场的风」', 1))).toBe(false)
    expect(isNonOriginalBilibiliVideo(video('田馥甄-小幸运（伴奏）', 1))).toBe(false)
  })

  it('歌词核验忽略标点与换行，过短的线索不算', () => {
    expect(lyricsContainClue('还记得你说家是唯一的城堡\n随着稻香河流继续奔跑', ['还记得你说家是唯一的城堡 随着稻香河流继续奔跑'])).toBe(true)
    expect(lyricsContainClue('晴天', ['晴天'])).toBe(false)
  })
})

describe('非原唱判定不误伤歌名与艺名', () => {
  it.each(['Oasis - Live Forever', 'DJ Snake - Taki Taki', '周杰伦 费玉清 合唱《千里之外》'])('%s 仍是原唱录音', title => {
    expect(isNonOriginalBilibiliVideo(video(title, 1))).toBe(false)
  })
  it.each(['周杰伦《晴天》LIVE', '《光年之外》DJ版', '万人合唱《后来》'])('%s 是非原唱', title => {
    expect(isNonOriginalBilibiliVideo(video(title, 1))).toBe(true)
  })
  it('Demons、Live Forever 这类候选歌名不当版本标注', () => {
    expect(pick(video('Imagine Dragons - Demons', 177_000), [song('qq', 'd', 'Demons', 'Imagine Dragons', 177_000)])).toBe('d')
  })
})
