import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readStoredDeviceValue, setDeviceIdentityDir } from './device-identity'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  BilibiliRiskError,
  getBilibiliAlbum,
  getBilibiliLyricClues,
  getBilibiliPlayInfo,
  parseBilibiliCid,
  partTitleText,
  readPartTitles,
  searchBilibiliBrowse,
  getBilibiliVideoTrack,
  isBilibiliMediaHost,
  mapPlayUrl,
  mapSearchVideo,
  parseDuration,
  resetBilibiliState,
  searchBilibiliTracks,
} from './bilibili-client'
import { readingsFromTitle } from '../../src/lib/bilibili-title'
import { audioContentTypeForUrl, audioProxyHeadersFor } from './netease-client'

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

afterEach(() => resetBilibiliState())

describe('视频标题拆成歌名/歌手读法', () => {
  it('书名号里是歌名，去掉宣传标签、画质词与歌词摘句', () => {
    expect(readingsFromTitle('【𝐇𝐢-𝐑𝐞𝐬无损音质】｜《晴天》- 周杰伦 -‘故事的小黄花’', 'VV音乐局')).toEqual([
      { name: '晴天', artists: ['周杰伦', 'VV音乐局'] },
    ])
    expect(readingsFromTitle('《晴天》 - 周杰伦「刮风这天我试过握着你手」', 'UP')).toEqual([
      { name: '晴天', artists: ['周杰伦', 'UP'] },
    ])
    expect(readingsFromTitle('米津玄師「Lemon」MV', 'UP')).toEqual([{ name: 'Lemon', artists: ['米津玄師', 'UP'] }])
  })

  it('没有书名号时每段都试作歌名，英文连字符不拆', () => {
    expect(readingsFromTitle('【4K修复】周杰伦 - 晴天MV 2160P修复版', 'UP')).toEqual([
      { name: '周杰伦', artists: ['晴天', 'UP'] },
      { name: '晴天', artists: ['周杰伦', 'UP'] },
    ])
    expect(readingsFromTitle('晴天-周杰伦', 'UP').map((item) => item.name)).toEqual(['晴天', '周杰伦'])
    expect(readingsFromTitle('Jay-Z - Empire State of Mind', 'UP')[0]).toEqual({ name: 'Jay-Z', artists: ['Empire State of Mind', 'UP'] })
  })

  it('搜索结果去掉高亮标签，排除翻唱/演奏分区，时长转毫秒', () => {
    const base = { bvid: 'BV1BZbSzZEGT', author: 'UP', duration: '4:30', pic: '//i0.hdslb.com/a.jpg' }
    const [track] = mapSearchVideo({ ...base, typename: '音乐综合', title: '《<em class="keyword">晴天</em>》周杰伦' })
    expect(track).toMatchObject({ source: 'bilibili', id: 'BV1BZbSzZEGT', name: '晴天', duration: 270000, cover: 'https://i0.hdslb.com/a.jpg' })
    expect(mapSearchVideo({ ...base, typename: '翻唱', title: '《晴天》周杰伦' })).toEqual([])
    expect(mapSearchVideo({ ...base, typename: '音乐综合', title: '【史诗版】《夜曲》cover 周杰伦' })).toEqual([])
    expect(mapSearchVideo({ ...base, typename: '音乐综合', title: '朴树《平凡之路》完整伴奏背景视频' })).toEqual([])
    expect(mapSearchVideo({ ...base, typename: '音乐综合', title: '《晴天》周杰伦「从前从前 现场的风」' })).toHaveLength(1)
    expect(mapSearchVideo({ ...base, typename: '音乐综合', title: '【AI Ado】米津玄师-Lemon' })).toEqual([])
    expect(mapSearchVideo({ ...base, typename: '音乐综合', title: '【AI-MV】起风了-买辣椒也用券' })).toHaveLength(2)
    expect(mapSearchVideo({ ...base, typename: '音乐综合', title: '《稻香》', tag: '高音质,周杰伦, 周杰伦,<em>稻香</em>' })[0].bilibiliTags).toEqual(['高音质', '周杰伦', '稻香'])
    expect(mapSearchVideo({ ...base, typename: '音乐综合', title: '《稻香》' })[0]).not.toHaveProperty('bilibiliTags')
    expect(mapSearchVideo({ ...base, bvid: 'bad', typename: 'MV', title: '《晴天》' })).toEqual([])
    expect(mapSearchVideo({ ...base, typename: '翻唱', title: '《<em>晴天</em>》现场翻唱' }, 'browse'))
      .toMatchObject([{ id: base.bvid, name: '《晴天》现场翻唱', artist: 'UP', duration: 270000 }])
    const described = { ...base, title: '一个音乐视频', description: '歌名：《晴天》\n演唱：周杰伦\n原唱：另一人' }
    expect(mapSearchVideo(described, 'browse')[0]?.bilibiliLyricHint).toEqual({ name: '晴天', artists: ['周杰伦'] })
    expect(mapSearchVideo({ ...described, description: described.description + '\n歌曲：夜曲' }, 'browse')[0]?.bilibiliLyricHint).toBeUndefined()
    expect(mapSearchVideo({ ...described, description: '歌曲：晴天\n原唱：周杰伦' }, 'browse')[0]?.bilibiliLyricHint).toBeUndefined()
    expect(mapSearchVideo({ ...described, description: '歌曲：\n演唱：周杰伦' }, 'browse')[0]?.bilibiliLyricHint).toBeUndefined()
    expect(parseDuration('1:04:30')).toBe(3870000)
    expect(parseDuration('x')).toBe(0)
  })
})

describe('播放地址', () => {
  const audio = (id: number, host: string) => ({
    id, bandwidth: id, baseUrl: `https://${host}/v.m4s?deadline=2000000000`, backupUrl: [`https://upos-sz-mirrorcos.bilivideo.com/v${id}.m4s?deadline=1900000000`],
  })

  it('高档在前，主站节点优先，内网地址剔除，按最早 deadline 减余量', () => {
    const info = mapPlayUrl({ dash: { audio: [audio(30216, 'xy1.mcdn.bilivideo.cn:8082'), audio(30280, '127.0.0.1'), audio(99999, 'x.bilivideo.com')] } })
    expect(info.candidates.map((item) => [item.level, new URL(item.url).host])).toEqual([
      ['exhigh', 'upos-sz-mirrorcos.bilivideo.com'],
      ['standard', 'upos-sz-mirrorcos.bilivideo.com'],
      ['standard', 'xy1.mcdn.bilivideo.cn:8082'],
    ])
    expect(info.expiresAt).toBe(1900000000 * 1000 - 10 * 60 * 1000)
  })

  it('只回 v_voucher 视为风控并熔断，之后不再请求上游', async () => {
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      if (url.includes('finger/spi')) return json({ code: 0, data: { b_3: 'buvid-x' } })
      if (url.includes('/view')) return json({ code: 0, data: { cid: 42 } })
      return json({ code: 0, data: { v_voucher: 'voucher' } })
    }) as unknown as typeof fetch
    await expect(getBilibiliPlayInfo('BV1BZbSzZEGT', fetchImpl)).rejects.toBeInstanceOf(BilibiliRiskError)
    const calls = vi.mocked(fetchImpl).mock.calls.length
    await expect(searchBilibiliTracks('晴天', fetchImpl)).rejects.toThrow('BILIBILI_BREAKER_OPEN')
    expect(vi.mocked(fetchImpl).mock.calls.length).toBe(calls)
  })

  it('buvid3 存本地跨启动复用，触发风控后清除', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'simplemusic-bilibili-test-'))
    setDeviceIdentityDir(dir)
    try {
      const first = vi.fn(async (input: string | URL | Request) => String(input).includes('finger/spi')
        ? json({ code: 0, data: { b_3: 'buvid-saved' } })
        : json({ code: 0, data: { result: [] } }))
      await searchBilibiliTracks('歌', first as typeof fetch)
      expect(readStoredDeviceValue('bilibiliBuvid3')).toBe('buvid-saved')

      resetBilibiliState()
      const second = vi.fn(async (_input: string | URL | Request, _init?: RequestInit) => json({ code: 0, data: { result: [] } }))
      await searchBilibiliTracks('歌', second as typeof fetch)
      expect(second.mock.calls.some(([input]) => String(input).includes('finger/spi'))).toBe(false)
      expect((second.mock.calls[0][1]?.headers as Record<string, string>).Cookie).toBe('buvid3=buvid-saved')

      resetBilibiliState()
      await expect(searchBilibiliTracks('歌', (async () => json({ code: -412 })) as typeof fetch)).rejects.toThrow('BILIBILI_RISK')
      expect(readStoredDeviceValue('bilibiliBuvid3')).toBe('')
    } finally {
      setDeviceIdentityDir(null)
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('搜索带游客 buvid3 与 B 站 Referer，结果短期缓存', async () => {
    const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('finger/spi')) return json({ code: 0, data: { b_3: 'buvid-x' } })
      expect(url).toContain('tids=3')
      expect((init?.headers as Record<string, string>).Cookie).toBe('buvid3=buvid-x')
      expect((init?.headers as Record<string, string>).Referer).toBe('https://www.bilibili.com/')
      return json({ code: 0, data: { result: [{ bvid: 'BV1BZbSzZEGT', typename: 'MV', title: '《晴天》周杰伦', author: 'UP', duration: '4:30' }] } })
    }) as unknown as typeof fetch
    expect(await searchBilibiliTracks('晴天 周杰伦', fetchImpl)).toHaveLength(1)
    expect(await searchBilibiliTracks('晴天 周杰伦', fetchImpl)).toHaveLength(1)
    expect(vi.mocked(fetchImpl).mock.calls.length).toBe(2)
  })

  it('音频代理对 B 站 CDN 补 Referer，m4s 按 audio/mp4 返回', () => {
    expect(isBilibiliMediaHost('upos-sz-mirrorcos.bilivideo.com')).toBe(true)
    expect(isBilibiliMediaHost('b-x.edge.mountaintoys.cn')).toBe(true)
    expect(isBilibiliMediaHost('example.com')).toBe(false)
    expect(audioProxyHeadersFor('https://upos-sz-mirrorcos.bilivideo.com/a.m4s', '').Referer).toBe('https://www.bilibili.com/')
    expect(audioProxyHeadersFor('https://m701.music.126.net/a.mp3', '').Referer).toBe('https://music.163.com/')
    expect(audioContentTypeForUrl('https://upos-sz-mirrorcos.bilivideo.com/a.m4s', 'application/octet-stream')).toBe('audio/mp4')
  })
})

describe('直达视频详情', () => {
  const bvid = 'BV1BZbSzZEGT'
  const video = {
    bvid, cid: 42, title: '《晴天》现场翻唱', pic: '//i0.hdslb.com/a.jpg',
    owner: { name: '投稿者' }, duration: 900, desc: '歌曲：晴天\n演唱：现场歌手',
    pages: [{ cid: 42, duration: 180, part: '第一首' }, { cid: 43, duration: 720, part: '第二首' }],
  }

  it('从固定 view 读取第一 P 的时长，保留原题、UP主和真实分 P 数量，复用CID', async () => {
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input))
      expect(url.origin).toBe('https://api.bilibili.com')
      if (url.pathname.includes('finger/spi')) return json({ code: 0, data: { b_3: 'buvid-x' } })
      if (url.pathname.endsWith('/view')) {
        expect(url.searchParams.get('bvid')).toBe(bvid)
        return json({ code: 0, data: video })
      }
      if (url.pathname.endsWith('/x/tag/archive/tags')) return json({ code: 0, data: [{ tag_name: '周杰伦' }, { tag_name: '晴天' }] })
      expect(url.searchParams.get('cid')).toBe('42')
      return json({ code: 0, data: { dash: { audio: [{ id: 30280, baseUrl: 'https://upos-sz-mirrorcos.bilivideo.com/a.m4s' }] } } })
    }) as unknown as typeof fetch
    const track = await getBilibiliVideoTrack(bvid, fetchImpl)
    expect(track).toMatchObject({ id: bvid, bvid, source: 'bilibili', name: video.title, videoTitle: video.title,
      artist: '投稿者', uploader: '投稿者', duration: 180000, videoPartCount: 2, cover: 'https://i0.hdslb.com/a.jpg',
      bilibiliLyricHint: { name: '晴天', artists: ['现场歌手'] }, bilibiliTags: ['周杰伦', '晴天'] })
    expect(await getBilibiliVideoTrack(bvid, fetchImpl)).toEqual(track)
    await getBilibiliPlayInfo(bvid, fetchImpl)
    expect(vi.mocked(fetchImpl).mock.calls.filter(([input]) => String(input).includes('/view'))).toHaveLength(1)
  })

  it('错误 BV 不请求上游，不把坏详情缓存成可播放歌曲', async () => {
    const fetchImpl = vi.fn(async (input: string | URL | Request) => String(input).includes('finger/spi')
      ? json({ code: 0, data: { b_3: 'buvid-x' } })
      : json({ code: 0, data: { bvid, cid: 0, title: '损坏详情' } })) as unknown as typeof fetch
    await expect(getBilibiliVideoTrack('https://example.com/video', fetchImpl)).rejects.toThrow('INVALID_BVID')
    expect(fetchImpl).not.toHaveBeenCalled()
    await expect(getBilibiliVideoTrack(bvid, fetchImpl)).rejects.toThrow('BILIBILI_NO_CID')
    await expect(getBilibiliVideoTrack(bvid, fetchImpl)).rejects.toThrow('BILIBILI_NO_CID')
    expect(vi.mocked(fetchImpl).mock.calls).toHaveLength(3)
  })

  it('详情受风控时沿用熔断，不缓存失败', async () => {
    const fetchImpl = vi.fn(async (input: string | URL | Request) => String(input).includes('finger/spi')
      ? json({ code: 0, data: { b_3: 'buvid-x' } }) : json({ code: -352 })) as unknown as typeof fetch
    await expect(getBilibiliVideoTrack(bvid, fetchImpl)).rejects.toBeInstanceOf(BilibiliRiskError)
    const calls = vi.mocked(fetchImpl).mock.calls.length
    await expect(getBilibiliVideoTrack(bvid, fetchImpl)).rejects.toThrow('BILIBILI_BREAKER_OPEN')
    expect(vi.mocked(fetchImpl).mock.calls).toHaveLength(calls)
  })
})

describe('分 P 合集当专辑', () => {
  it('剥掉分 P 序号，纯数字歌名保留', () => {
    expect(partTitleText('001. 夜曲-周杰伦')).toBe('夜曲-周杰伦')
    expect(partTitleText('01 - 周杰伦 - 晴天')).toBe('周杰伦 - 晴天')
    expect(partTitleText('1.兰亭序')).toBe('兰亭序')
    expect(partTitleText('P3 稻香')).toBe('稻香')
    expect(partTitleText('1874')).toBe('1874')
  })

  it('按全合集重复出现的段判定歌手，合唱拆开，只写歌名的分 P 用多数歌手兜底', () => {
    const readings = readPartTitles(['周杰伦 - 夜曲', '晴天-周杰伦', '周杰伦、Lara梁心颐 - 珊瑚海', '稻香'], '周杰伦精选')
    expect(readings).toEqual([
      { name: '夜曲', artists: ['周杰伦'] },
      { name: '晴天', artists: ['周杰伦'] },
      { name: '珊瑚海', artists: ['周杰伦', 'Lara梁心颐'] },
      { name: '稻香', artists: ['周杰伦'] },
    ])
    expect(readPartTitles(['1.兰亭序', '2.花海'], '合集')).toEqual([
      { name: '兰亭序', artists: [] },
      { name: '花海', artists: [] },
    ])
  })

  it('浏览搜索把长视频拆到专辑，短视频留作歌曲', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => String(input).includes('finger/spi')
      ? json({ code: 0, data: { b_3: 'buvid' } })
      : json({ code: 0, data: { result: [
        { bvid: 'BV1q4FTeBEMj', title: '周杰伦精选100首', author: '合集UP', duration: '419:2', pic: '//i0.hdslb.com/c.jpg', play: '100' },
        { bvid: 'BV1BZbSzZEGT', title: '《晴天》周杰伦', author: 'UP', duration: '4:30', pic: '//i0.hdslb.com/a.jpg' },
      ] } }))
    const result = await searchBilibiliBrowse('周杰伦', fetchImpl as typeof fetch)
    expect(result.songs.map((track) => track.bvid)).toEqual(['BV1BZbSzZEGT'])
    expect(result.albums).toEqual([expect.objectContaining({ type: 'album', id: 'BV1q4FTeBEMj', name: '周杰伦精选100首', creator: '合集UP', trackCountKnown: false, playCount: 100 })])
  })

  it('专辑逐 P 列出，id 带分 P 序号，播放只接受本视频的 cid', async () => {
    const view = { code: 0, data: {
      bvid: 'BV1q4FTeBEMj', title: '周杰伦精选', pic: '//i0.hdslb.com/c.jpg', owner: { name: '合集UP' }, stat: { view: 5 },
      pages: [{ cid: 11, page: 1, part: '001. 夜曲-周杰伦', duration: 228 }, { cid: 22, page: 2, part: '002. 晴天-周杰伦', duration: 270 }],
    } }
    const calls: string[] = []
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      calls.push(url)
      if (url.includes('finger/spi')) return json({ code: 0, data: { b_3: 'buvid' } })
      if (url.includes('/view')) return json(view)
      return json({ code: 0, data: { dash: { audio: [{ id: 30280, baseUrl: 'https://upos-sz.bilivideo.com/a.m4s?deadline=9999999999' }] } } })
    })
    const { album, tracks } = await getBilibiliAlbum('BV1q4FTeBEMj', fetchImpl as typeof fetch)
    expect(album).toMatchObject({ type: 'album', name: '周杰伦精选', trackCount: 2, trackCountKnown: true, creator: '合集UP' })
    expect(tracks[1]).toMatchObject({
      id: 'BV1q4FTeBEMj:p2', bvid: 'BV1q4FTeBEMj', cid: 22, page: 2, name: '晴天', artist: '周杰伦', duration: 270000,
      album: '周杰伦精选', videoTitle: '晴天-周杰伦', bilibiliLyricHint: { name: '晴天', artists: ['周杰伦'] },
    })
    await getBilibiliPlayInfo('BV1q4FTeBEMj', fetchImpl as typeof fetch, Date.now(), 22)
    expect(calls.at(-1)).toContain('cid=22')
    await expect(getBilibiliPlayInfo('BV1q4FTeBEMj', fetchImpl as typeof fetch, Date.now(), 33)).rejects.toThrow('BILIBILI_PART_NOT_FOUND')
  })

  it('cid 参数只接受正整数', () => {
    expect(parseBilibiliCid(null)).toBeNull()
    expect(parseBilibiliCid('42')).toBe(42)
    expect(parseBilibiliCid('0')).toBeNaN()
    expect(parseBilibiliCid('1e3')).toBeNaN()
  })
})

describe('歌词线索', () => {
  const bvid = 'BV1BZbSzZEGT'
  it('标题摘句不足两句时看评论；评论被风控只少一类线索，不熔断播放与搜索', async () => {
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input))
      if (url.pathname.includes('finger/spi')) return json({ code: 0, data: { b_3: 'buvid-x' } })
      if (url.pathname.endsWith('/view')) return json({ code: 0, data: { bvid, aid: 7, cid: 42, title: '“还记得你说家是唯一的城堡”《稻香》', desc: '' } })
      if (url.pathname.endsWith('/reply/main')) return json({ code: -352, message: 'risk' })
      return json({ code: 0, data: { result: [] } })
    }) as unknown as typeof fetch
    expect(await getBilibiliLyricClues(bvid, fetchImpl)).toEqual(['还记得你说家是唯一的城堡'])
    expect(vi.mocked(fetchImpl).mock.calls.some(([input]) => String(input).includes('oid=7'))).toBe(true)
    await expect(searchBilibiliTracks('稻香', fetchImpl)).resolves.toEqual([])
  })
})

describe('标签接口风控', () => {
  it('标签请求被风控不熔断播放与搜索', async () => {
    const bvid = 'BV1BZbSzZEGT'
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input))
      if (url.pathname.includes('finger/spi')) return json({ code: 0, data: { b_3: 'buvid-x' } })
      if (url.pathname.endsWith('/view')) return json({ code: 0, data: { bvid, aid: 7, cid: 42, title: '《晴天》', pages: [{ cid: 42, duration: 269 }] } })
      if (url.pathname.endsWith('/x/tag/archive/tags')) return json({ code: -352, message: 'risk' })
      return json({ code: 0, data: { result: [] } })
    }) as unknown as typeof fetch
    expect(await getBilibiliVideoTrack(bvid, fetchImpl)).not.toHaveProperty('bilibiliTags')
    await expect(searchBilibiliTracks('晴天', fetchImpl)).resolves.toEqual([])
  })
})
