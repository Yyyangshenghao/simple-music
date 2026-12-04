/**
 * B 站歌词匹配评测用例：真实视频 BV 号 + 人工标注。
 *
 * expect：
 * - { title, artist }：原唱录音（可能是 MV 音轨、录音棚试听等转载），应取到这首歌的歌词
 * - 'none'：演奏、鼓谱、教学、翻唱、现场等，取到原曲歌词即算配错（时间轴与人声对不上）
 * 有争议的视频（MV 加长版、伴奏、二创）不收录。视频可能被删除，取不到详情时记为跳过。
 */
export interface BilibiliEvalCase {
  bvid: string
  category: string
  expect: { title: string; artist: string } | 'none'
  note?: string
}

const song = (category: string, title: string, artist: string) =>
  (bvid: string, note?: string): BilibiliEvalCase => ({ bvid, category, expect: { title, artist }, note })
const none = (category: string) => (bvid: string, note?: string): BilibiliEvalCase => ({ bvid, category, expect: 'none', note })

const qingtian = song('晴天', '晴天', '周杰伦')
const qilixiang = song('七里香', '七里香', '周杰伦')
const houlai = song('后来', '后来', '刘若英')
const qifengle = song('起风了', '起风了', '买辣椒也用券')
const qifengleZs = song('起风了', '起风了', '周深')
const nianqing = song('我还年轻', '我还年轻 我还年轻', '老王乐队')
const guangnian = song('光年之外', '光年之外', '邓紫棋')
const yanyuan = song('演员', '演员', '薛之谦')
const lemon = song('Lemon', 'Lemon', '米津玄師')
const xingyun = song('小幸运', '小幸运', '田馥甄')
const guyong = song('孤勇者', '孤勇者', '陈奕迅')

export const CASES: BilibiliEvalCase[] = [
  qingtian('BV1BZbSzZEGT'), qingtian('BV1nnWFzGEJQ', '只有「周杰伦——《晴天》」'), qingtian('BV1k1Gcz9ETR'), qingtian('BV1uk4y1x7yJ'),
  song('晴天', '日不落', '蔡依林')('BV1SP4y1m7XY', '歌词摘句里出现「晴天」'),
  none('晴天')('BV16FktzNEiR', '虚拟主播翻唱'), none('晴天')('BV14L411g7AZ', '中阮演奏'), none('晴天')('BV1Gs411e7GX', '翻唱'),
  none('晴天')('BV1kb411e7X5', '尤克里里'),

  qilixiang('BV1qD4y1U7fs'), qilixiang('BV1E2t26vEyz', '录音棚试听，短 4 秒'), qilixiang('BV1UwkBzCEF7'), qilixiang('BV1Fw86zuEZE'),
  qilixiang('BV1P94y1h7Mu', '标题只有歌词与歌名'), qilixiang('BV1YxgwzzE6H'),
none('七里香')('BV1b5411x7Ku', '鼓谱'), none('七里香')('BV1uCeFzXEUk', '鼓谱'),

  houlai('BV1HP4y1X7ye', '录音棚试听'), houlai('BV1zV411x7BH'), houlai('BV18LPMezEzW'), houlai('BV1Fo4y1H7vt'),
  none('后来')('BV1uE4m1d713', '翻唱'), none('后来')('BV19Z421B75k', '鼓谱'), none('后来')('BV1gs411V7QP', '万人合唱'),
  song('后来', '后来', '白兰的')('BV1hYTf6gERZ', '雷鬼改编版在平台上有独立录音'), none('后来')('BV1ZS4y1P7vt', '粤语改编'),

  qifengle('BV1ft4y1G7so'), qifengle('BV1Z84y1476V', '录音棚试听'), qifengle('BV17i1MzSE9d', '旧版时长'), qifengle('BV1nvWQ6CExz'),
  qifengleZs('BV1Yv411B7Kh'), qifengleZs('BV1QfrWBsE2W'),
  none('起风了')('BV1NZ4y147dQ', '鼓谱'), none('起风了')('BV1nj411H7Ui', '简谱'), none('起风了')('BV1ra4y1Y7k9', '钢琴改编'),

  nianqing('BV1d9rLYjEWR'), nianqing('BV1RV4y1c7db'), song('我还年轻', '我还年轻', '张清芳')('BV1fx411T7K7'),
  none('我还年轻')('BV1qv4y1v77w', '鼓谱'), none('我还年轻')('BV1Eh411q7N1', '翻唱'),

  guangnian('BV1Zv4y1B71T', '录音棚试听'), guangnian('BV1ws411Y7wi'), guangnian('BV1DZ421e75i'), guangnian('BV1QU4y1n7Pa'),
  none('光年之外')('BV1d6aG6LE2G', 'DJ'), none('光年之外')('BV1W5411x7dq', '鼓谱'), none('光年之外')('BV1zUEe6VEWW', '翻唱'),
  none('光年之外')('BV1Jc41137kn', '乐队总谱'),

  yanyuan('BV1i14y117hX', '录音棚试听'), yanyuan('BV18Cwge3Eqh'), yanyuan('BV1ZXXaBDEkt'), yanyuan('BV1QxcKzXEjm'), yanyuan('BV1EB4y137Zy'),
  none('演员')('BV1bs15zHETG', '钢琴改编'), none('演员')('BV15D5TzYEs2', '钢琴'),

  lemon('BV1tY411B7T9', '录音棚试听'), lemon('BV1qD4y137t2'), lemon('BV1uLoKYjEEr'),
  none('Lemon')('BV1igWGzqERG', '鼓谱'), none('Lemon')('BV19K411c7Ei', '选秀现场'),

  xingyun('BV1y82uB2ET4'), xingyun('BV1iMQgBEE4u', '标题只有歌词'),
  none('小幸运')('BV1os41197N5', '古筝'), none('小幸运')('BV1mvaa6nEW6', '鼓谱'), none('小幸运')('BV1HpZXBhEHb', '现场'),
  none('小幸运')('BV1Gb411P7b8', '弹唱教学'),

  guyong('BV1fU4y1N7nA'), guyong('BV1p24y1E73T', '录音棚试听'),
  none('孤勇者')('BV1ES4y1R7XP', '现场'), none('孤勇者')('BV1uy1LztE3E', '小女孩翻唱'), none('孤勇者')('BV1dS4y197kY', '女声版'),
  none('孤勇者')('BV1ua411872R', '腾格尔翻唱'), none('孤勇者')('BV1Ku411j7rm', '鼓谱'),
  // 验证集：调参完成后才加入，用来检查规则有没有只贴合上面的样本。
  ...['BV1wT7C6uEG9', 'BV15X12zpEtZ', 'BV1Yg4y1R7ig', 'BV12psG6GE7K'].map(id => song('验证-平凡之路', '平凡之路', '朴树')(id)),
  ...['BV1Qj411J7dz', 'BV1ic411t7T4', 'BV1nisA6kEdb', 'BV1xG411U7Ky'].map(id => none('验证-平凡之路')(id)),
  song('验证-夜曲', '夜曲', '周杰伦')('BV1mdtB64EVv', '录音棚试听'),
  ...['BV149kkzsECp', 'BV1BeWL6BEjZ', 'BV15dDSBdEur', 'BV1gRu469EX5', 'BV1bM411T7L8', 'BV1zBddBFEGm'].map(id => none('验证-夜曲')(id)),
  ...['BV1qc411f77G', 'BV1T64y1S7Sk', 'BV1WP4y1p7Gg', 'BV1ih411q75f', 'BV1LT421D7sK'].map(id => song('验证-年少有为', '年少有为', '李荣浩')(id)),
  ...['BV1v11YzSEiK', 'BV1Hj411p7ij', 'BV1Ha4y147TG'].map(id => none('验证-年少有为')(id)),
  ...['BV1Dz4y1A7jV', 'BV14z4y1S7s2', 'BV1pV411F7cZ', 'BV11y1CzcEp6', 'BV1r3k1zDEue'].map(id => song('验证-错位时空', '错位时空', '艾辰')(id)),
  ...['BV1bT4y1k7Uh', 'BV18P4y1A753', 'BV1Rq4y1b7AM', 'BV1dA411u7sB', 'BV1pA411F7tB'].map(id => none('验证-错位时空')(id)),
]
