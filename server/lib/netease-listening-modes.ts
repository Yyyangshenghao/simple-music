import { asArr, asNum, asObj, call, isNeteaseSongAvailable, mapSongRecord } from './netease-client'

const HEARTBEAT_BATCH_SIZE = 20
const ROAM_BATCH_SIZE = 4

function songId(value: unknown): string | undefined {
  const id = String(value ?? '')
  return /^[1-9]\d*$/.test(id) ? id : undefined
}

function checkedBody(response: Awaited<ReturnType<typeof call>>) {
  if (response.status !== 200 || asNum(response.body.code) !== 200) throw new Error('网易云听歌模式暂时无法加载')
  return response.body
}

function collectSongs(raw: unknown, seen: Set<string>) {
  return asArr(raw).flatMap(item => {
    if (!isNeteaseSongAvailable(item)) return []
    const track = mapSongRecord(item)
    const id = songId(track.id)
    if (!id || typeof track.name !== 'string' || !track.name.trim() || seen.has(id)) return []
    seen.add(id)
    return [track]
  })
}

export async function neteaseHeartbeatTracks(
  userId: string | number,
  cookie: string,
  exclude: Set<string>,
  current: () => boolean,
) {
  // 网易的账号歌单首项是「我喜欢的音乐」，优先识别明确的红心歌单标识。
  const userPlaylists = checkedBody(await call('user_playlist', { uid: userId, limit: 1, offset: 0, cookie }))
  const playlists = asArr(userPlaylists.playlist).map(asObj)
  const liked = playlists.find(playlist => asNum(playlist.specialType) === 5) ?? playlists[0]
  const pid = songId(liked?.id)
  if (!current()) return { tracks: [] }
  if (!pid) return { tracks: [], noLikes: true }
  const detail = checkedBody(await call('playlist_detail', { id: pid, cookie }))
  const playlist = asObj(detail.playlist)
  const ids = asArr(playlist.trackIds ?? playlist.tracks).map(track => songId(asObj(track).id))
    .filter((id): id is string => !!id)
  if (!current()) return { tracks: [] }
  if (!ids.length) return { tracks: [], noLikes: true }
  const freshSeeds = ids.filter(id => !exclude.has(id))
  const seeds = freshSeeds.length ? freshSeeds : ids
  const id = seeds[Math.floor(Math.random() * seeds.length)]
  const result = checkedBody(await call('playmode_intelligence_list', { id, pid, count: HEARTBEAT_BATCH_SIZE, cookie }))
  const tracks = collectSongs(asArr(result.data).map(entry => asObj(entry).songInfo), exclude)
  return { tracks: tracks.slice(0, HEARTBEAT_BATCH_SIZE) }
}

export async function neteaseRoamTracks(cookie: string, exclude: Set<string>, current: () => boolean) {
  const tracks: ReturnType<typeof mapSongRecord>[] = []
  // 私人 FM 有时只回一首，做有界补货；如果已经拿到歌曲，后续失败可继续播放。
  for (let attempt = 0; attempt < ROAM_BATCH_SIZE && tracks.length < ROAM_BATCH_SIZE && current(); attempt++) {
    try {
      const result = checkedBody(await call('personal_fm_mode', { mode: 'DEFAULT', limit: ROAM_BATCH_SIZE, cookie }))
      if (!asArr(result.data).length) break
      tracks.push(...collectSongs(result.data, exclude))
    } catch (err) {
      if (!tracks.length) throw err
      break
    }
  }
  return { tracks: tracks.slice(0, ROAM_BATCH_SIZE) }
}
