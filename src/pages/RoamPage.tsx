import { useEffect, useMemo, useRef, useState } from 'react'
import { VirtualList } from '../components/ui/VirtualList'
import { AnimatePresence, motion } from 'motion/react'
import { useNavigationStore } from '../stores/navigation'
import { usePlaylistStore } from '../stores/playlist'
import { useSettingsStore } from '../stores/settings'
import { useProviderStore } from '../stores/providers'
import { roamAppPlaylistKey, saveRoamAsAppPlaylist, todayKey, useRoamStore, type RoamPlaylist } from '../stores/roam'
import { useRoamRadioStore } from '../stores/roam-radio'
import { useAppPlaylistsStore } from '../stores/app-playlists'
import { useToastStore } from '../stores/toast'
import { serviceFor } from '../lib/service-registry'
import { providerAccountSession } from '../lib/provider-account-session'
import { PROVIDER_IDS, type ProviderId } from '../providers/types'
import { ArtistPickerOverlay } from '../components/Roam/ArtistPickerOverlay'
import { ArtistLibrarySection } from '../components/Roam/ArtistLibrarySection'
import { RoamRadioPanel } from '../components/Roam/RoamRadioPanel'
import { RoamGuide } from '../components/Roam/RoamGuide'
import { RoamSaveHelp } from '../components/Roam/RoamSaveHelp'
import { TrackRow } from '../components/Explore/TrackRow'
import { Toggle } from '../components/ui/Toggle'
import { GradientText } from '../components/ui/GradientText'
import { SourceBadge } from '../components/ui/SourceBadge'
import { SOURCE_BRAND } from '../lib/source-brand'
import { fadeRise, springGentle, springSnappy, tapScale } from '../lib/motion-presets'
import styles from './RoamPage.module.css'
import pageScroll from '../styles/page-scroll.module.css'
import { BackButton } from '../components/ui/BackButton'
import { useFeedback, usePageTransition } from '../hooks/useMotion'

type SavedPlaylistSlot = 'netease' | 'local'

interface SavedPlaylistCandidate {
  slot: SavedPlaylistSlot
  playlist: RoamPlaylist
}

export function mergeSavedPlaylist(
  saved: SavedPlaylistCandidate[],
  playlist: RoamPlaylist,
  slot: SavedPlaylistSlot
): SavedPlaylistCandidate[] {
  return [...saved.filter((item) => item.slot !== slot), { slot, playlist }]
}

function playlistSources(playlist: RoamPlaylist): ProviderId[] {
  return PROVIDER_IDS.filter((source) => playlist.tracks.some((track) => track.source === source))
}

function playlistIsAvailable(playlist: RoamPlaylist, enabledSources: ProviderId[]): boolean {
  return playlist.tracks.every((track) =>
    !PROVIDER_IDS.includes(track.source as ProviderId) || enabledSources.includes(track.source as ProviderId)
  )
}

export function RoamPage() {
  const pageTransition = usePageTransition()
  const tap = useFeedback('tapFeedbackMotion')
  const scrollRef = useRef<HTMLDivElement>(null)
  const enabledSignature = useProviderStore((state) =>
    PROVIDER_IDS.map((source) => state.byId[source].enabled && state.byId[source].auth === 'authenticated' ? '1' : '0').join('')
  )
  const accountSignature = useProviderStore(() => PROVIDER_IDS.map(providerAccountSession).join(':'))
  const enabledSources = useMemo(
    () => PROVIDER_IDS.filter((_, index) => enabledSignature[index] === '1') as ProviderId[],
    [enabledSignature]
  )
  const playlist = useRoamStore((s) => s.playlist)
  const localPlaylist = useRoamStore((s) => s.localPlaylist)
  const entries = useRoamStore((s) => s.entries)
  const mode = useRoamStore((s) => s.mode)
  const scope = useRoamStore((s) => s.scope)
  const generating = useRoamStore((s) => s.generating)
  const confirmArtists = useRoamStore((s) => s.confirmArtists)
  const setMode = useRoamStore((s) => s.setMode)
  const setScope = useRoamStore((s) => s.setScope)
  const generate = useRoamStore((s) => s.generate)
  const neteaseLoggedIn = useSettingsStore((s) => s.neteaseLoggedIn)
  const loading = useRoamStore((s) => s.loading)
  const error = useRoamStore((s) => s.error)

  const radioArtists = useRoamRadioStore((s) => s.artists)
  const radioRelated = useRoamRadioStore((s) => s.related)
  /** 选歌手是为了直接漫游，还是为了生成固定歌单。 */
  const [picker, setPicker] = useState<'radio' | 'playlist' | null>(null)
  const [drafting, setDrafting] = useState(false)
  const [selectedPlaylist, setOpenedPlaylist] = useState<RoamPlaylist | null>(null)
  const appPlaylists = useAppPlaylistsStore(state => state.items)
  const openedPlaylist = useMemo(() => {
    if (!selectedPlaylist) return null
    const app = appPlaylists.find(item => selectedPlaylist.appPlaylistId ? item.id === selectedPlaylist.appPlaylistId : item.roamKey === roamAppPlaylistKey(selectedPlaylist))
    return app ? { ...selectedPlaylist, appPlaylistId: app.id, tracks: app.tracks } : selectedPlaylist
  }, [selectedPlaylist, appPlaylists])
  const [savedPlaylists, setSavedPlaylists] = useState<SavedPlaylistCandidate[]>(() => {
    const saved = localPlaylist ? mergeSavedPlaylist([], localPlaylist, 'local') : []
    if (!playlist) return saved
    return mergeSavedPlaylist(saved, playlist, playlist === localPlaylist ? 'local' : 'netease')
  })

  const scopeSources = scope === 'all' ? enabledSources : enabledSources.filter((source) => source === scope)
  const hasInactiveEntries = entries.some((entry) =>
    entry.artist.source !== 'local' && !enabledSources.includes(entry.artist.source)
  )
  const availableSavedPlaylists = savedPlaylists.filter(item => !item.playlist.appPlaylistId || appPlaylists.some(app => app.id === item.playlist.appPlaylistId))
    .map(item => {
      const app = appPlaylists.find(app => item.playlist.appPlaylistId ? app.id === item.playlist.appPlaylistId : app.roamKey === roamAppPlaylistKey(item.playlist))
      return app ? { ...item, playlist: { ...item.playlist, appPlaylistId: app.id, tracks: app.tracks } } : item
    })
    .filter(item => playlistIsAvailable(item.playlist, enabledSources))

  // 还没漫游过也没有存档：整页只有选择卡，居中放大作为开始页。
  const starting = radioArtists.length === 0 && entries.length === 0 && availableSavedPlaylists.length === 0

  const totalTracks = entries.reduce((n, e) => n + e.tracks.length, 0)
  const anyLoading = entries.some((e) => e.loading)

  useEffect(() => {
    if (!playlist) return
    const slot = playlist === localPlaylist ? 'local' : 'netease'
    setSavedPlaylists((saved) => mergeSavedPlaylist(saved, playlist, slot))
  }, [localPlaylist, playlist])

  useEffect(() => {
    if (localPlaylist) setSavedPlaylists((saved) => mergeSavedPlaylist(saved, localPlaylist, 'local'))
  }, [localPlaylist])

  useEffect(() => {
    if (scope !== 'all' && !enabledSources.includes(scope)) setScope('all')
    else if (hasInactiveEntries) setScope('all')
    if (openedPlaylist && (!playlistIsAvailable(openedPlaylist, enabledSources)
      || (openedPlaylist.appPlaylistId && !appPlaylists.some(item => item.id === openedPlaylist.appPlaylistId)))) setOpenedPlaylist(null)
  }, [enabledSources, hasInactiveEntries, openedPlaylist, appPlaylists, scope, setScope])

  useEffect(() => {
    useRoamStore.getState().clearSuggestions()
    setPicker(null)
  }, [enabledSignature, accountSignature])

  // 网易云远端存档与本地混合/QQ 存档并列展示，不依赖当前候选范围，也不自动进入结果态。
  useEffect(() => {
    if (!neteaseLoggedIn || !enabledSources.includes('netease')) return
    void useRoamStore.getState().ensureNeteaseHydrated(serviceFor('netease'))
  }, [enabledSources, neteaseLoggedIn, scope])

  function playAt(index: number) {
    if (!openedPlaylist) return
    usePlaylistStore.getState().setQueue(openedPlaylist.tracks, index)
  }

  function handleConfirmArtists(artists: Parameters<typeof confirmArtists>[0]) {
    setPicker(null)
    if (picker === 'radio') {
      useRoamRadioStore.getState().start(artists)
      return
    }
    confirmArtists(artists)
    setDrafting(true)
  }

  function handleRegenerate(savedPlaylist: RoamPlaylist) {
    const nextScope = savedPlaylist.source === 'mixed'
      ? 'all'
      : savedPlaylist.source
    setScope(nextScope)
    setOpenedPlaylist(null)
    setDrafting(true)
    if (nextScope === 'all' ? enabledSources.length > 0 : enabledSources.includes(nextScope)) {
      setPicker('playlist')
    }
  }

  function openPicker(kind: 'radio' | 'playlist') {
    if (!scopeSources.length) {
      const navigation = useNavigationStore.getState()
      navigation.requestSettingsMusic()
      navigation.navigateTo('settings')
      return
    }
    if (kind === 'playlist') setDrafting(true)
    setPicker(kind)
  }

  async function handleGenerate() {
    const previous = useRoamStore.getState().playlist
    await generate()
    const state = useRoamStore.getState()
    const generated = state.playlist
    if (!generated || generated === previous || state.error || state.entries.length > 0) return
    const slot = generated === state.localPlaylist ? 'local' : 'netease'
    setSavedPlaylists((saved) => mergeSavedPlaylist(saved, generated, slot))
    setOpenedPlaylist(generated)
    setDrafting(false)
  }

  function openAppPlaylist(saved: RoamPlaylist) {
    try {
      const id = saveRoamAsAppPlaylist(saved)
      setOpenedPlaylist({ ...saved, appPlaylistId: id })
      useNavigationStore.getState().navigateTo({ type: 'app-playlist', id })
    } catch (error) { useToastStore.getState().show(error instanceof Error ? error.message : '应用歌单保存失败') }
  }

  if (openedPlaylist) {
    return (
      <div ref={scrollRef} className={`${styles.page} ${pageScroll.viewport}`}>
        <BackButton className={styles.back} onClick={() => setOpenedPlaylist(null)} ariaLabel="返回漫游" />
        <div className={`${styles.inner} ${styles.resultInner}`}>
          <motion.div
            className={styles.resultHeader}
            variants={fadeRise}
            initial="hidden"
            animate="visible"
            transition={pageTransition(springGentle)}
          >
            <div>
              <h1 className={styles.title}>
                <GradientText>{openedPlaylist.date === todayKey() ? '今日漫游歌单' : '上次漫游歌单'}</GradientText>
              </h1>
              <p className={styles.subtitle}>
                {openedPlaylist.date === todayKey() ? null : `${openedPlaylist.date} · `}
                {openedPlaylist.artists.length} 位歌手 · {openedPlaylist.tracks.length} 首
              </p>
              <div className={styles.resultSources}>
                {playlistSources(openedPlaylist).map((source) => <SourceBadge key={source} source={source} reveal />)}
                <span>{openedPlaylist.appPlaylistId ? '已保存为应用歌单' : '旧版漫游'}</span>
              </div>
            </div>
            <div className={styles.resultActions}>
              <button className={`${styles.resultBtn} no-drag`} onClick={() => openAppPlaylist(openedPlaylist)}>管理歌单</button>
              <motion.button
                className={`${styles.resultBtn} no-drag`}
                onClick={() => handleRegenerate(openedPlaylist)}
                whileTap={tap(tapScale)}
                transition={springSnappy}
              >
                重新选择
              </motion.button>
            </div>
          </motion.div>
          <motion.div
            className={styles.trackList}
            variants={fadeRise}
            initial="hidden"
            animate="visible"
            transition={pageTransition({ ...springGentle, delay: 0.08 })}
          >
            <VirtualList total={openedPlaylist.tracks.length} rowHeight={56} scrollRef={scrollRef}
              renderRow={i => <TrackRow track={openedPlaylist.tracks[i]} index={i} onPlay={() => playAt(i)} />} />
          </motion.div>
        </div>
      </div>
    )
  }

  return (
    <div className={`${styles.page} ${pageScroll.viewport}`}>
      <div className={styles.inner} data-starting={starting || undefined}>
        <motion.div
          className={styles.roamHero}
          variants={fadeRise}
          initial="hidden"
          animate="visible"
          transition={pageTransition(springGentle)}
        >
          <div className={styles.roamHeroCopy}>
            <h1 className={styles.title}><GradientText>漫游</GradientText></h1>
            {radioArtists.length > 0
              ? <RoamRadioPanel onChange={() => openPicker('radio')} />
              : <RoamGuide />}
          </div>
          <div className={styles.roamHeroActions}>
            <span className={styles.scopeLabel}>候选范围</span>
            <div className={styles.scopePicker} role="radiogroup" aria-label="漫游候选范围">
              <button
                className={`${styles.scopeButton}${scope === 'all' ? ` ${styles.scopeButtonActive}` : ''} no-drag`}
                role="radio"
                aria-checked={scope === 'all'}
                disabled={enabledSources.length === 0}
                onClick={() => setScope('all')}
              >
                全部已启用音源
              </button>
              {enabledSources.map((source) => (
                <button
                  key={source}
                  className={`${styles.scopeButton}${scope === source ? ` ${styles.scopeButtonActive}` : ''} no-drag`}
                  role="radio"
                  aria-checked={scope === source}
                  onClick={() => setScope(source)}
                >
                  <SourceBadge source={source} compact displayMode="always" />
                  <span>{SOURCE_BRAND[source].label}</span>
                </button>
              ))}
            </div>
            <Toggle className={styles.relatedToggle} checked={radioRelated} onChange={(value) => useRoamRadioStore.getState().setRelated(value)} label="带上相近歌手" />
            {radioArtists.length === 0 && (
              <motion.button
                className={`${styles.pickBtn} no-drag`}
                onClick={() => openPicker('radio')}
                whileTap={tap(tapScale)}
                transition={springSnappy}
              >
                {scopeSources.length === 0 ? '打开音源设置' : '选择歌手'}
              </motion.button>
            )}
          </div>
        </motion.div>

        {entries.length === 0 && scopeSources.length > 0 && (
          <div className={styles.playlistEntry}>
            <button className={`${styles.editArtistsBtn} no-drag`} disabled={loading} onClick={() => openPicker('playlist')}>生成固定歌单</button>
            <RoamSaveHelp />
          </div>
        )}

        {!drafting && availableSavedPlaylists.map((saved, index) => {
          const savedPlaylist = saved.playlist
          return (
            <motion.section
              key={saved.slot}
              className={styles.savedPlaylist}
              variants={fadeRise}
              initial="hidden"
              animate="visible"
              transition={pageTransition({ ...springGentle, delay: 0.06 + index * 0.04 })}
            >
              <div className={styles.savedPlaylistCopy}>
                <h2>{savedPlaylist.date === todayKey() ? '今日漫游歌单' : '上次漫游歌单'}</h2>
                <p>
                  {savedPlaylist.date} · {savedPlaylist.artists.length} 位歌手 · {savedPlaylist.tracks.length} 首
                </p>
                <div className={styles.resultSources}>
                  {playlistSources(savedPlaylist).map((source) => <SourceBadge key={source} source={source} reveal />)}
                  <span>{savedPlaylist.appPlaylistId ? '已保存为应用歌单' : '旧版漫游'}</span>
                </div>
              </div>
              <div className={styles.savedPlaylistActions}>
                <button className={`${styles.savedSecondaryBtn} no-drag`} onClick={() => handleRegenerate(savedPlaylist)}>
                  重新生成
                </button>
                <motion.button
                  className={`${styles.savedPrimaryBtn} no-drag`}
                  onClick={() => setOpenedPlaylist(savedPlaylist)}
                  whileTap={tap(tapScale)}
                  transition={springSnappy}
                >
                  继续听
                </motion.button>
              </div>
            </motion.section>
          )
        })}

        {entries.length > 0 && (
          <>
            <div className={styles.entriesHeader}>
              <Toggle checked={mode === 'random'} onChange={(v) => setMode(v ? 'random' : 'hot')} label="随机模式(影响后续新增首数时的选取)" />
              <button className={`${styles.editArtistsBtn} no-drag`} onClick={() => setPicker('playlist')}>
                + 编辑歌手(已选 {entries.length} 位)
              </button>
            </div>

            <div className={styles.library}>
              {entries.map((entry) => (
                <ArtistLibrarySection key={`${entry.artist.source}:${String(entry.artist.id)}`} entry={entry} />
              ))}
            </div>

            {error && <p className={styles.error}>{error}</p>}
            <motion.button
              className={`${styles.generateBtn} no-drag`}
              disabled={totalTracks === 0 || generating || anyLoading}
              onClick={() => { void handleGenerate() }}
              whileTap={tap(tapScale)}
              transition={springSnappy}
            >
              {generating ? '生成中…' : anyLoading ? '曲库加载中…' : `生成漫游歌单(${totalTracks} 首)`}
            </motion.button>
          </>
        )}
      </div>

      <AnimatePresence>
        {picker && (
          <ArtistPickerOverlay
            initialSelected={picker === 'radio' ? radioArtists.filter((artist) => scopeSources.includes(artist.source as ProviderId)) : entries.map((e) => e.artist)}
            sources={scopeSources}
            confirmLabel={picker === 'radio' ? '开始漫游' : '选好了'}
            onConfirm={handleConfirmArtists}
            onClose={() => {
              setPicker(null)
              if (entries.length === 0) setDrafting(false)
            }}
          />
        )}
      </AnimatePresence>
    </div>
  )
}
