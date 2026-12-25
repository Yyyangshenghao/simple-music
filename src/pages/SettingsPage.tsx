import { ExploreModuleSettings } from '../components/Settings/ExploreModuleSettings'
import { GradientText } from '../components/ui/GradientText'
import { TopMenuSettings } from '../components/Settings/TopMenuSettings'
import { startTransition, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { useMotion } from '../hooks/useMotion'
import { api } from '../lib/api'
import { logoutMusicProvider } from '../lib/provider-logout'
import { CONTENT_GUTTER_DEFAULT, CONTENT_GUTTER_MIN, CONTENT_GUTTER_MAX, CONTROL_MOTION_KEYS, CROSSFADE_DEFAULT, CROSSFADE_MAX, CROSSFADE_MIN, PERFORMANCE_PRESETS, controlMotionFlags, useSettingsStore, type PerformancePreset } from '../stores/settings'
import { DEFAULT_MINI_PLAYER_APPEARANCE, MINI_PLAYER_LYRICS_WIDTH } from '../lib/mini-player-config'
import { useToastStore } from '../stores/toast'
import { supportsInAppUpdate, useUpdateStore } from '../stores/update'
import { springSnappy, tapScale } from '../lib/motion-presets'
import { InfoButton } from '../components/ui/InfoButton'
import { Switch } from '../components/ui/Switch'
import { SettingSlider } from '../components/ui/SettingSlider'
import { SourceBadge } from '../components/ui/SourceBadge'
import { rankStrength, useListReorder } from '../components/ui/useListReorder'
import list from '../components/ui/OrderList.module.css'
import { LyricOriginIcon } from '../components/Lyrics/LyricOriginIcon'
import { SourceName } from '../components/ui/SourceName'
import { SystemFontPicker } from '../components/ui/SystemFontPicker'
import { AppleMusicAccountInfo, AppleMusicRegionSetting, AppleMusicSettings } from '../components/Settings/AppleMusicSettings'
import { ProviderSettingItem, ProviderSettingsButton } from '../components/Settings/ProviderSettingsButton'
import { AccountButton } from '../components/Settings/AccountButton'
import { AppleMusicIcon, BilibiliLogo, KugouLogo, NeteaseLogo, QQMusicLogo, QishuiLogo } from '../components/ui/brand-logos'
import { ShortcutSettings } from '../components/Settings/ShortcutSettings'
import { ProxySettings } from '../components/Settings/ProxySettings'
import { DesktopLyricsSettings } from '../components/Settings/DesktopLyricsSettings'
import { AmllLyricsSettings } from '../components/Settings/AmllLyricsSettings'
import { PlaybackLogicHelp } from '../components/Settings/PlaybackLogicHelp'
import { ThemeModePicker } from '../components/Settings/ThemeModePicker'
import { WallpaperEnginePicker } from '../components/Settings/WallpaperEnginePicker'
import { SettingsSearch } from '../components/Settings/SettingsSearch'
import { KaraokeModelSettings } from '../components/Settings/KaraokeModelSettings'
import { SettingsSegmented } from '../components/Settings/SettingsSegmented'
import { Button } from '@astryxdesign/core/Button'
import { listProviders } from '../providers/registry'
import { useProviderStore } from '../stores/providers'
import { useAppleMusicConnection } from '../stores/apple-music-connection'
import { useNavigationStore } from '../stores/navigation'
import { useVisualStore } from '../stores/visual'
import { useGameModeStore } from '../stores/game-mode'
import { useWindowCloseStore } from '../stores/window-close'
import { useTaskCenterStore } from '../stores/task-center'
import { useOfflineCacheStore } from '../stores/offline-cache'
import {
  DEFAULT_BACKGROUND,
  MEDIA_BLUR_MAX,
  MEDIA_DIM_MAX,
  WALLPAPER_SCENE_FPS,
  WALLPAPER_SCENE_QUALITIES,
  solidBackgroundsFor,
  useBackgroundStore,
  type WallpaperSceneSettings
} from '../stores/background'
import { useLightTheme } from '../hooks/useLightTheme'
import { useAmbientStore } from '../stores/ambient'
import { ACCENT_PRESETS, accentTokensFor } from '../lib/theme-tone'
import { isFallbackOnlyProvider, isGuestLoginProvider, type ProviderId } from '../providers/types'
import { useQrLoginDialog } from '../components/Settings/QrLoginDialog'
import type { AppBackgroundKind, PerformanceFlags, WallpaperSelection } from '../types/domain'
import type { MiniPlayerAppearance, NotchLyricsPosition, SystemFontFamily } from '../types/ipc'
import { DEFAULT_NOTCH_APPEARANCE, NOTCH_PANEL } from '../lib/notch-layout'
import { version as appVersion } from '../../package.json'
import { EffectPreview, type PreviewEffect } from '../components/Settings/EffectPreview'
import styles from './SettingsPage.module.css'
import pageScroll from '../styles/page-scroll.module.css'

type AudioQuality = 'standard' | 'higher' | 'exhigh' | 'lossless' | 'max'
const SETTINGS_TABS = [
  { id: 'music', label: '音源与播放', items: [
    { id: 'accounts', label: '音源与账户' }, { id: 'playback', label: '播放偏好' },
    { id: 'karaoke-models', label: 'K 歌模型' },
  ] },
  { id: 'visual', label: '界面与窗口', items: [
    { id: 'window-close', label: '关闭窗口' },
    { id: 'appearance', label: '主题与布局' }, { id: 'top-menu', label: '顶部菜单' }, { id: 'background', label: '应用背景' },
    { id: 'interface-font', label: '界面字体' },
    { id: 'mini-player', label: '迷你播放条' }, { id: 'motion', label: '动效' },
    { id: 'game', label: '游戏模式' },
  ] },
  { id: 'lyrics', label: '歌词与特效', items: [
    { id: 'desktop-lyrics', label: '桌面歌词' }, { id: 'lyrics-display', label: '歌词显示' },
    { id: 'lyrics-source', label: '歌词来源' },
  ] },
  { id: 'cache', label: '缓存与下载', items: [
    { id: 'downloads', label: '歌曲下载' }, { id: 'player-cache', label: '播放缓存' },
  ] },
  { id: 'network', label: '网络与代理', items: [
    { id: 'proxy', label: '代理' },
  ] },
  { id: 'shortcuts', label: '快捷键', items: [] },
  { id: 'about', label: '关于应用', items: [] },
] as const
type SettingsTab = (typeof SETTINGS_TABS)[number]['id']

/** 分支导航几何（参考 React Bits BranchedMenu）：子项行高、分支区宽度、主干横坐标与圆角半径。 */
const BRANCH_ROW = 32
const BRANCH_INDENT = 26
const BRANCH_TRUNK = 7
const BRANCH_RADIUS = 8
const branchY = (k: number) => k * BRANCH_ROW + BRANCH_ROW / 2
const branchEnd = BRANCH_INDENT - 6
const branchLength = (k: number) => branchY(k) - BRANCH_RADIUS + (Math.PI * BRANCH_RADIUS) / 2 + (branchEnd - BRANCH_TRUNK - BRANCH_RADIUS)
const branchArc = `A ${BRANCH_RADIUS} ${BRANCH_RADIUS} 0 0 0 ${BRANCH_TRUNK + BRANCH_RADIUS}`

/** 子项分支线：灰色主干与弧形分支常显，当前子项从主干顶端描出一条强调色通路。 */
function BranchLines({ items, active }: { items: readonly { id: string }[]; active: string }) {
  const height = items.length * BRANCH_ROW
  return (
    <svg className={styles.branchLines} width={BRANCH_INDENT} height={height} aria-hidden="true">
      <path className={styles.branchBase} d={`M ${BRANCH_TRUNK} 0 V ${branchY(items.length - 1) - BRANCH_RADIUS}`} />
      {items.map((item, k) => (
        <path key={item.id} className={styles.branchBase}
          d={`M ${BRANCH_TRUNK} ${branchY(k) - BRANCH_RADIUS} ${branchArc} ${branchY(k)} H ${branchEnd}`} />
      ))}
      {items.map((item, k) => (
        <path key={item.id} className={styles.branchReach}
          d={`M ${BRANCH_TRUNK} 0 V ${branchY(k) - BRANCH_RADIUS} ${branchArc} ${branchY(k)} H ${branchEnd}`}
          style={{ strokeDasharray: branchLength(k), strokeDashoffset: item.id === active ? 0 : branchLength(k) }} />
      ))}
    </svg>
  )
}

function SectionHeading({ section }: { section: (typeof SETTINGS_TABS)[number] }) {
  return (
    <div className={styles.sectionHeading}>
      <h2 id={`settings-heading-${section.id}`}>{section.label}</h2>
    </div>
  )
}

/** 字节数格式化为可读体积(MB/GB)。 */
function formatCacheSize(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`
  return `${Math.round(bytes / 1024 ** 2)} MB`
}

const CACHE_LIMIT_PRESETS_GB = [1, 2, 5, 10]

interface AudioCacheConfigInfo {
  dir: string
  limitBytes: number
  defaultDir: string
}

interface AudioCacheStatsInfo {
  bytes: number
  files: number
  temporaryBytes: number
  temporaryFiles: number
  unmanagedBytes: number
  unmanagedFiles: number
}

function enabledLabel(enabled: boolean): string {
  return enabled ? '停用' : '启用'
}

function WindowCloseSettings() {
  const behavior = useWindowCloseStore((s) => s.behavior)
  const initialized = useWindowCloseStore((s) => s.initialized)
  const pending = useWindowCloseStore((s) => s.pending)
  const error = useWindowCloseStore((s) => s.error)
  const configure = useWindowCloseStore((s) => s.configure)
  const refresh = useWindowCloseStore((s) => s.refresh)

  return (
    <section id="settings-detail-window-close" className={styles.group}>
      <h3 className={styles.groupTitle}>关闭窗口</h3>
      <p className={styles.groupHint}>选择点击关闭按钮时的行为。最小化到托盘会继续播放，退出应用会停止播放。</p>
      <div data-setting-row className={styles.row}>
        <span className={styles.rowLabel}>关闭时</span>
        <SettingsSegmented label="关闭窗口方式" value={initialized ? behavior : null} disabled={!initialized || pending}
          options={[{ value: 'ask', label: '每次询问' }, { value: 'tray', label: '最小化到托盘' }, { value: 'quit', label: '退出应用' }] as const}
          onChange={(value) => void configure(value)} />
      </div>
      {!initialized && !error && <p className={styles.groupHint} role="status">正在读取关闭方式…</p>}
      {error && <div data-setting-row className={styles.row}>
        <span className={styles.rowLabel} role="alert">{error}</span>
        <Button label="重新读取" variant="secondary" size="sm" className="no-drag" isDisabled={pending} onClick={() => void refresh()} />
      </div>}
    </section>
  )
}

function providerLabel(source: ProviderId): string {
  return listProviders().find((provider) => provider.descriptor.id === source)?.descriptor.label ?? source
}

function systemDefaultFonts(platform: string | undefined): { western: string; cjk: string } {
  if (platform === 'win32') return { western: 'Segoe UI', cjk: '微软雅黑（Microsoft YaHei）' }
  if (platform === 'linux') return { western: 'Noto Sans', cjk: 'Noto Sans CJK SC（思源黑体）' }
  return { western: 'SF Pro', cjk: '苹方（PingFang SC）' }
}

/** 播放顺序只列参与播放的平台；在“音源与账户”关闭或退出的平台自动隐藏，重新启用后排到末尾。 */
function PlaybackOrderEditor({
  order,
  emptyMessage,
  onChange,
}: {
  order: ProviderId[]
  emptyMessage: string
  onChange: (order: ProviderId[]) => void
}) {
  const listRef = useRef<HTMLOListElement>(null)
  const still = !useMotion('dragMotion')
  // 拖动手感与播放队列一致：整行可拖，松手回落后再提交新顺序。
  const { rowProps, ghost } = useListReorder({
    listRef, total: order.length, orderKey: order.join(), reducedMotion: still,
    onMove: (from, to) => {
      const next = [...order]
      next.splice(to, 0, ...next.splice(from, 1))
      onChange(next)
    },
  })

  if (order.length === 0) return <div className={styles.playbackOrderEmpty}>{emptyMessage}</div>

  return (
    <ol ref={listRef} className={list.list} data-compact data-ranked={order.length > 1 || undefined} aria-label="播放顺序">
      {order.map((source, index) => (
        <li key={source} data-setting-row {...rowProps(index, rankStrength(index, order.length))} className={list.row} data-draggable={order.length > 1 || undefined}>
          <span className={list.rank} aria-label={`第 ${index + 1} 位`}><span className={list.dot} /></span>
          <LyricOriginIcon origin={source} />
          <div className={list.name}><strong data-setting-label>{providerLabel(source)}</strong></div>
        </li>
      ))}
      {ghost}
    </ol>
  )
}

/** 通用滑杆行:label + 胶囊滑条（数值可点开输入，双击滑条恢复默认）。 */
function SliderRow({ label, min, max, step, value, defaultValue, format, scale, unit, onChange, disabled }: {
  label: string
  min: number
  max: number
  step: number
  value: number
  defaultValue: number
  format: (v: number) => string
  /** 输入换算：显示值 = 值 × scale（百分比传 100）。 */
  scale?: number
  unit?: string
  onChange: (v: number) => void
  disabled?: boolean
}) {
  return (
    <div data-setting-row className={styles.row}>
      <span className={styles.rowLabel}>{label}</span>
      <SettingSlider value={value} min={min} max={max} step={step} defaultValue={defaultValue} format={format}
        scale={scale} unit={unit} ariaLabel={label} disabled={disabled} onChange={onChange} />
    </div>
  )
}

/** 直接绑定设置 store 的滑杆行：拖动时只重绘这一行，不带动整个设置页。 */
function StoreSliderRow({ select, ...rest }: Omit<Parameters<typeof SliderRow>[0], 'value'> & {
  select: (state: ReturnType<typeof useSettingsStore.getState>) => number
}) {
  return <SliderRow {...rest} value={useSettingsStore(select)} />
}

function FontPairSetting({
  label,
  idPrefix,
  westernValue,
  cjkValue,
  fonts,
  loading,
  westernDefaultLabel,
  cjkDefaultLabel,
  onWesternChange,
  onCjkChange
}: {
  label: string
  idPrefix: string
  westernValue: string
  cjkValue: string
  fonts: SystemFontFamily[]
  loading: boolean
  westernDefaultLabel: string
  cjkDefaultLabel: string
  onWesternChange(value: string): void
  onCjkChange(value: string): void
}) {
  return (
    <div data-setting-row data-setting-label={`${label}字体`} className={`${styles.row} ${styles.fontPairRow}`}>
      <span className={styles.rowLabel}>{label}</span>
      <div className={styles.fontPair}>
        <div className={styles.fontSlot}>
          <label className={styles.fontSlotLabel} htmlFor={`${idPrefix}-western`}>西文</label>
          <SystemFontPicker
            id={`${idPrefix}-western`}
            value={westernValue}
            fonts={fonts}
            loading={loading}
            defaultLabel={westernDefaultLabel}
            ariaLabel={`${label}西文字体`}
            onChange={onWesternChange}
          />
        </div>
        <div className={styles.fontSlot}>
          <label className={styles.fontSlotLabel} htmlFor={`${idPrefix}-cjk`}>中文</label>
          <SystemFontPicker
            id={`${idPrefix}-cjk`}
            value={cjkValue}
            fonts={fonts}
            loading={loading}
            defaultLabel={cjkDefaultLabel}
            ariaLabel={`${label}中文字体`}
            onChange={onCjkChange}
          />
        </div>
      </div>
    </div>
  )
}

const NOTCH_LYRICS_POSITIONS: { value: NotchLyricsPosition; label: string }[] = [
  { value: 'right', label: '右侧' },
  { value: 'left', label: '左侧' },
  { value: 'off', label: '不显示' }
]

const MINI_PLAYER_TINTS: { value: MiniPlayerAppearance['tint']; label: string }[] = [
  { value: 'cover', label: '跟随封面' },
  { value: 'dark', label: '深色' },
  { value: 'light', label: '浅色' }
]

const PERFORMANCE_PRESET_LABELS: Record<PerformancePreset, string> = {
  standard: '标准',
  simple: '简单模式',
  minimal: '极简模式',
}

type EffectItem = { key: PreviewEffect; label: string; hint: string }

const MOTION_EFFECTS: EffectItem[] = [
  { key: 'pageTransitionMotion', label: '页面转场', hint: '切换页面、弹出菜单与面板、列表滚动入场和封面飞行时的过渡；关闭后直接切换。' },
  { key: 'smoothScrollMotion', label: '平滑滚动', hint: '点击设置目录、切换歌手页标签、翻动卡片栏等页面跳转时平滑滚过去；关闭后直接跳到目标位置。歌词跟随在「歌词换句动画」里。' },
  { key: 'textRevealMotion', label: '文字逐字显现', hint: '简介和帮助说明逐字淡入；关闭后使用普通文本，减少文字节点' },
  { key: 'cardTiltEffect', label: '卡片倾斜', hint: '歌单与推荐卡片随鼠标轻微倾斜；关闭后保留按钮与卡片的基本悬停、按压反馈。' },
  { key: 'cardSpotlightEffect', label: '卡片跟手光斑', hint: '光斑沿卡片表面跟随鼠标，可独立于倾斜启用' },
  { key: 'gradientTextMotion', label: '标题流光', hint: '页面标题的渐变流动与呼吸' },
  { key: 'audioGlowEffect', label: '音频辉光', hint: '播放栏辉光随低频呼吸，关闭可减少持续渲染' },
  { key: 'edgeFadeEffect', label: '边缘渐隐', hint: '页面内容滚到顶栏和播放栏时逐渐淡出；关闭后在边缘直接截止，可降低内存与显卡占用。不随动效预设改变。' },
]

const CONTROL_EFFECTS: EffectItem[] = [
  { key: 'tapFeedbackMotion', label: '按压回弹', hint: '按钮和卡片按下时轻微缩小，松开回弹；关闭后按下没有缩放。' },
  { key: 'hoverLiftMotion', label: '悬停浮起', hint: '卡片悬停上浮、播放栏封面放大、播放控件图标轻移；关闭后悬停只改颜色。' },
  { key: 'toggleMotion', label: '开关与选项', hint: '开关滑块拉伸回弹、分段选择的果冻底块、主题图标切换、勾选框与平台切换面板。' },
  { key: 'indicatorMotion', label: '标签指示条', hint: '顶栏、我的库标签和设置目录的指示条滑到新位置；关闭后直接跳到位。' },
  { key: 'sliderMotion', label: '滑杆手感', hint: '进度、音量等滑杆拖动时的拉伸、倾斜和数值气泡过渡。' },
  { key: 'dragMotion', label: '拖拽手感', hint: '队列拖动时的倾斜、抬起与碎纸删除，探索卡片堆的甩动，歌词来源排序的位移。' },
  { key: 'iconMotion', label: '图标小动画', hint: '红心爆开、播放模式图标变形、切歌三角推进、返回按钮、均衡器跳动、提示气泡弹出和搜索框展开。' },
  { key: 'queueSplitMotion', label: '队列动效', hint: '任务入口在头像旁轻移显现，完成时勾选确认；关闭后保留淡入淡出与搜索框的平滑让位。' },
  { key: 'popoverSproutMotion', label: '浮层长出', hint: '伴奏面板从麦克风按钮外的圆向上展开，关闭时收回到按钮；关闭后面板直接出现和消失。' },
]

/** 控件动效：批量开关只一次性设置八项，不压制子项；细节里逐项调整。 */
function ControlMotionGroup() {
  const performance = useSettingsStore((s) => s.performance)
  const setPerformance = useSettingsStore((s) => s.setPerformance)
  const [open, setOpen] = useState(false)
  const enabledCount = CONTROL_MOTION_KEYS.filter(key => performance[key]).length
  const enabled = enabledCount > 0
  const partial = enabled && enabledCount < CONTROL_MOTION_KEYS.length
  return (
    <div className={styles.controlGroup}>
      <div data-setting-row className={styles.row}>
        <span className={styles.rowLabel}>
          控件动效
          {partial && <small id="settings-control-motion-status" className={styles.effectReason}>已开启 {enabledCount}/{CONTROL_MOTION_KEYS.length} 项</small>}
        </span>
        <div className={styles.rowControls}>
          <button type="button" className={`${styles.detailToggle} no-drag`} aria-expanded={open} aria-controls="settings-control-motion-detail" onClick={() => setOpen(value => !value)}>
            细节
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
          </button>
          <InfoButton label="控件动效" text="按压、悬停、开关、指示条、滑杆、拖拽、图标与浮层长出的手感动画。这里可一次性全开或全关，展开细节可逐项调整，各项互不影响。" />
          <Switch checked={enabled} onChange={(value) => setPerformance(controlMotionFlags(value))} aria-label="控件动效" aria-describedby={partial ? 'settings-control-motion-status' : undefined} />
        </div>
      </div>
      <div id="settings-control-motion-detail" className={styles.controlDetail} data-expanded={open} aria-hidden={!open} {...(open ? {} : { inert: true })}>
        <div className={styles.controlDetailInner}>
          <div className={styles.effectGrid}>
            {CONTROL_EFFECTS.map(effect => <EffectSwitchRow key={effect.key} effect={effect} />)}
          </div>
        </div>
      </div>
    </div>
  )
}

const LYRICS_EFFECTS: EffectItem[] = [
  { key: 'lyricsWordMotion', label: '歌词逐字高亮', hint: '普通歌词按字点亮；关闭后按整行点亮并停止逐字动画' },
  { key: 'lyricsLineMotion', label: '歌词换句动画', hint: '换句时发生的一切：歌词列表滚到新的一行、当前行亮起与其它行淡化、立体歌词与桌面歌词的换行滚动、歌词样式切换过渡；关闭后直接换句。' },
]

const BACKGROUND_EFFECTS: EffectItem[] = [
  { key: 'bgFluidMotion', label: '流体背景', hint: '让氛围背景缓慢流动；关闭后使用静态渐变' },
  { key: 'bgPointerMotion', label: '背景鼠标跟随', hint: '让流体随鼠标移动，需要先开启流体背景' },
]

/** 单项动效开关：只管自己的效果；仅在背景类型或节能档使其无从生效时禁用并说明原因。 */
function EffectSwitchRow({ effect: { key, label, hint } }: { effect: EffectItem }) {
  const performance = useSettingsStore((s) => s.performance)
  const setPerformance = useSettingsStore((s) => s.setPerformance)
  const eco = useVisualStore((s) => s.performanceMode === 'eco')
  const backgroundKind = useBackgroundStore((s) => s.kind)
  const background = key === 'bgFluidMotion' || key === 'bgPointerMotion'
  const reason = background && backgroundKind !== 'fluid' ? '仅流体背景生效'
      : eco && (background || key === 'audioGlowEffect') ? '已随节能档暂停'
        : key === 'bgPointerMotion' && !performance.bgFluidMotion ? '开启流体背景后生效' : ''
  return (
    <div data-setting-row className={styles.row}>
      <span className={styles.rowLabel}>
        {label}
        {reason && <small className={styles.effectReason}>{reason}</small>}
      </span>
      <div className={styles.rowControls}>
        <InfoButton label={label} text={hint} preview={<EffectPreview effect={key} />} />
        <Switch checked={performance[key]} disabled={Boolean(reason)} onChange={(v) => setPerformance({ [key]: v })} aria-label={label} />
      </div>
    </div>
  )
}

const BACKGROUND_KINDS: { value: AppBackgroundKind; label: string }[] = [
  { value: 'fluid', label: '流体' }, { value: 'image', label: '图片' },
  { value: 'video', label: '视频' }, { value: 'wallpaper', label: '壁纸' },
  { value: 'solid', label: '纯色' },
]

function backgroundImportError(code = ''): string {
  if (code === 'UNSUPPORTED_FILE') return '不支持这个文件格式'
  if (code === 'FILE_MISSING') return '找不到对应的文件'
  return '导入背景失败，请重试'
}

function wallpaperHint(type: WallpaperSelection['type']): string {
  if (type === 'video') return '视频壁纸会持续占用 GPU；窗口隐藏或节能档时暂停，失焦是否暂停取决于上面的开关。'
  if (type === 'web') return '网页壁纸在隔离页面中运行，声音已静音；节能档与失焦暂停都不会影响它。'
  if (type === 'scene') return '场景壁纸在隔离页面中用 WebGL 渲染，壁纸脚本接触不到应用数据；窗口隐藏或节能档时停在最后一帧，失焦是否停帧取决于上面的开关。渲染选项只作用于场景型壁纸。'
  return '应用型壁纸是独立程序，不能嵌入应用，只能显示封面图。'
}

/** 背景的开关行：关闭时仍保留说明，避免用户以为设置丢了。 */
function BackgroundSwitchRow({ label, hint, checked, disabled, reason, onChange }: {
  label: string
  hint: string
  checked: boolean
  disabled?: boolean
  reason?: string
  onChange: (value: boolean) => void
}) {
  return (
    <div data-setting-row className={styles.row}>
      <span className={styles.rowLabel}>
        {label}
        {reason && <small className={styles.effectReason}>{reason}</small>}
      </span>
      <div className={styles.rowControls}>
        <InfoButton label={label} text={hint} />
        <Switch checked={checked} disabled={disabled} onChange={onChange} aria-label={label} />
      </div>
    </div>
  )
}

/** 应用背景：类型标签只切换编辑视图，图片/视频导入成功后才替换当前背景。 */
function BackgroundSettings() {
  const background = useBackgroundStore()
  const { update, setMedia, clearMedia, setWallpaper } = background
  const [view, setView] = useState<AppBackgroundKind>(background.kind)
  const [importing, setImporting] = useState(false)
  // 壁纸库按需展开：读取目录与预览图都很贵，不能每次进设置页都挂载。
  const [wallpaperPickerOpen, setWallpaperPickerOpen] = useState(false)
  const idPrefix = useId()
  const light = useLightTheme()
  const solids = solidBackgroundsFor(light)
  const solidActive = background.solid === 'custom' || solids.some(item => item.id === background.solid) ? background.solid : 'theme'
  const canImport = !!window.desktop?.importBackground
  const media = view === 'image' ? background.image : view === 'video' ? background.video : null

  function selectView(kind: AppBackgroundKind): void {
    setView(kind)
    if (kind !== 'wallpaper') setWallpaperPickerOpen(false)
    if (kind === 'fluid' || kind === 'solid' || background[kind]) update({ kind })
  }
  async function importMedia(): Promise<void> {
    const picker = window.desktop?.importBackground
    if (!picker || importing) return
    setImporting(true)
    try {
      const result = await picker()
      if (result.ok && result.media) {
        setMedia(result.media)
        setView(result.media.kind)
      } else if (!result.canceled) {
        useToastStore.getState().show(backgroundImportError(result.error))
      }
    } finally {
      setImporting(false)
    }
  }
  const wallpaperScene = background.wallpaperScene
  function updateScene(patch: Partial<WallpaperSceneSettings>): void {
    update({ wallpaperScene: { ...wallpaperScene, ...patch } })
  }

  return (
    <section id="settings-detail-background" className={styles.group}>
      <h3 className={styles.groupTitle}>
        应用背景
        <InfoButton label="应用背景" text="图片和视频会复制到应用数据目录，原文件移动或删除不影响；视频支持 mp4、webm、mov。壁纸直接从 Steam 的 Wallpaper Engine 订阅目录读取，不复制文件，视频、网页与场景型能作为背景播放（场景型在隔离页面渲染，可调帧率、画质与脚本），应用型只显示封面。画面过亮或过暗时会自动压暗或提亮，滑杆在此基础上再加强。打开立体歌词时背景会暂时隐藏。" />
      </h3>
      <div data-setting-row className={styles.row}>
        <span className={styles.rowLabel}>背景类型</span>
        <SettingsSegmented label="背景类型" value={view} options={BACKGROUND_KINDS} onChange={selectView} />
      </div>

      {(view === 'fluid' || view === 'video' || view === 'wallpaper') && <BackgroundSwitchRow
        label="失焦时暂停"
        hint="窗口失去焦点后暂停背景动画；关闭后切到其他窗口时仍继续播放，适合把窗口放在副屏或只被部分遮挡时查看。最小化或隐藏窗口时始终暂停。流体、视频与场景壁纸都受此开关控制；网页型壁纸由页面自行运行，暂不受控。"
        checked={background.pauseOnBlur}
        onChange={(pauseOnBlur) => update({ pauseOnBlur })}
      />}

      {view === 'fluid' && <>
        <div data-setting-row className={styles.row}>
          <span className={styles.rowLabel}>
            流体配色
            <InfoButton label="流体配色" text="跟随封面时切歌按封面主色变化；自定义配色只改变背景，界面强调色仍跟随封面。" />
          </span>
          <SettingsSegmented label="流体配色" value={background.fluidPalette}
            options={[{ value: 'cover', label: '跟随封面' }, { value: 'custom', label: '自定义' }] as const}
            onChange={(fluidPalette) => update({ fluidPalette })} />
        </div>
        {background.fluidPalette === 'custom' && <div data-setting-row className={styles.row}>
          <span className={styles.rowLabel}>主色 / 副色 / 点缀</span>
          <div className={styles.backgroundColors}>
            {background.fluidColors.map((color, index) => <input
              key={index}
              type="color"
              className={`${styles.colorInput} no-drag`}
              value={color}
              aria-label={['流体主色', '流体副色', '流体点缀色'][index]}
              onChange={(event) => {
                const next = [...background.fluidColors] as typeof background.fluidColors
                next[index] = event.target.value
                update({ fluidColors: next })
              }}
            />)}
          </div>
        </div>}
        {BACKGROUND_EFFECTS.map(effect => <EffectSwitchRow key={effect.key} effect={effect} />)}
      </>}

      {(view === 'image' || view === 'video') && <>
        <div data-setting-row className={styles.row}>
          <span className={`${styles.rowLabel} ${styles.backgroundFile}`} title={media?.name ?? (view === 'image' ? '支持 jpg、png、webp、gif、avif' : '支持 mp4、webm、mov')}>
            {media ? media.name : view === 'image' ? '尚未选择图片' : '尚未选择视频'}
          </span>
          {media && <Button label="移除" variant="secondary" size="sm" className="no-drag" onClick={() => clearMedia(view)} />}
          <Button label={media ? '更换' : view === 'image' ? '选择图片' : '选择视频'} variant="secondary" size="sm" className="no-drag" isLoading={importing}
            isDisabled={!canImport || importing} onClick={() => void importMedia()} />
        </div>
        {media && <>
          <SliderRow label="模糊" min={0} max={MEDIA_BLUR_MAX} step={1} value={background.mediaBlur} defaultValue={DEFAULT_BACKGROUND.mediaBlur}
            format={(v) => `${v} px`} unit="px" onChange={(v) => update({ mediaBlur: v })} />
          <SliderRow label={light ? '额外提亮' : '额外压暗'} min={0} max={MEDIA_DIM_MAX} step={0.05} value={background.mediaDim} defaultValue={DEFAULT_BACKGROUND.mediaDim}
            format={(v) => `${Math.round(v * 100)}%`} scale={100} unit="%" onChange={(v) => update({ mediaDim: v })} />
          {view === 'video' && <p className={styles.groupHint}>视频背景会持续占用 GPU；窗口隐藏或节能档时暂停，失焦是否暂停取决于上面的开关。</p>}
        </>}
      </>}

      {view === 'wallpaper' && <>
        <div data-setting-row className={styles.row}>
          <span className={`${styles.rowLabel} ${styles.backgroundFile}`} title={background.wallpaper?.title ?? '从 Steam 订阅的 Wallpaper Engine 壁纸中选择'}>
            {background.wallpaper ? background.wallpaper.title : '尚未选择壁纸'}
          </span>
          {background.wallpaper && <Button label="移除" variant="secondary" size="sm" className="no-drag" onClick={() => setWallpaper(null)} />}
          <Button label={wallpaperPickerOpen ? '收起' : background.wallpaper ? '更换壁纸' : '选择壁纸'} variant="secondary" size="sm" className="no-drag"
            aria-expanded={wallpaperPickerOpen} onClick={() => setWallpaperPickerOpen(value => !value)} />
        </div>
        {wallpaperPickerOpen && <WallpaperEnginePicker selected={background.wallpaper} />}
        {background.wallpaper && <>
          <SliderRow label="模糊" min={0} max={MEDIA_BLUR_MAX} step={1} value={background.mediaBlur} defaultValue={DEFAULT_BACKGROUND.mediaBlur}
            format={(v) => `${v} px`} unit="px" onChange={(v) => update({ mediaBlur: v })} />
          <SliderRow label={light ? '额外提亮' : '额外压暗'} min={0} max={MEDIA_DIM_MAX} step={0.05} value={background.mediaDim} defaultValue={DEFAULT_BACKGROUND.mediaDim}
            format={(v) => `${Math.round(v * 100)}%`} scale={100} unit="%" onChange={(v) => update({ mediaDim: v })} />
          {background.wallpaper.type === 'scene' && <>
            <div data-setting-row className={styles.row}>
              <span className={styles.rowLabel}>
                帧率
                <InfoButton label="场景壁纸帧率" text="限制场景壁纸的渲染帧率。24 帧更省电，30 帧足够顺滑，60 帧适合带视差或快速动画的壁纸；窗口隐藏或节能档时停帧，失焦是否停帧取决于「失焦时暂停」。" />
              </span>
              <SettingsSegmented label="场景壁纸帧率" value={wallpaperScene.fps}
                options={WALLPAPER_SCENE_FPS.map((fps) => ({ value: fps, label: String(fps) }))}
                onChange={(fps) => updateScene({ fps })} />
            </div>
            <div data-setting-row className={styles.row}>
              <span className={styles.rowLabel}>
                画质
                <InfoButton label="场景壁纸画质" text="流畅：降低内部渲染分辨率，并减少粒子与后处理；均衡：默认档，按实测帧率自动降级；精细：提高渲染分辨率并开抗锯齿，更吃显存。" />
              </span>
              <SettingsSegmented label="场景壁纸画质" value={wallpaperScene.quality} options={WALLPAPER_SCENE_QUALITIES}
                onChange={(quality) => updateScene({ quality })} />
            </div>
            <BackgroundSwitchRow
              label="场景脚本"
              hint="执行壁纸自带的 SceneScript，用于时钟、文字、音频响应与交互效果。关闭后停在初始参数，遇到脚本报错或占用过高时可以关。"
              checked={wallpaperScene.scripts}
              onChange={(scripts) => updateScene({ scripts })}
            />
            <BackgroundSwitchRow
              label="跟随音乐"
              hint="把当前歌曲的频谱传给壁纸；着色器与场景脚本都可以消费，只有音频响应型壁纸会变化。"
              checked={wallpaperScene.audio}
              onChange={(audio) => updateScene({ audio })}
            />
            <BackgroundSwitchRow
              label="响应鼠标"
              hint="把鼠标位置传给壁纸，用于视差与点击效果。背景在界面下方，本身收不到指针事件。"
              checked={wallpaperScene.pointer}
              onChange={(pointer) => updateScene({ pointer })}
            />
          </>}
          <p className={styles.groupHint}>{wallpaperHint(background.wallpaper.type)}</p>
        </>}
      </>}

      {view === 'solid' && <><div data-setting-row className={styles.row}>
        <span className={styles.rowLabel}>
          底色
          <InfoButton label="底色" text={`${light ? '浅色主题只列出浅色底' : '深色主题只列出深色底'}，切换主题后不匹配的底色回到主题底色。自定义颜色按所选显示。`} />
        </span>
        <div className={styles.backgroundColors} role="group" aria-label="底色">
          {solids.map(item => <button
            key={item.id}
            type="button"
            className={`${styles.backgroundSwatch} no-drag`}
            style={{ background: item.css }}
            aria-pressed={solidActive === item.id}
            aria-label={item.label}
            title={item.label}
            onClick={() => update({ solid: item.id })}
          />)}
          <label className={`${styles.backgroundSwatch} ${styles.backgroundCustom} no-drag`} htmlFor={`${idPrefix}-solid`} title="自定义" data-active={background.solid === 'custom'} style={{ background: background.solidColor }}>
            <input id={`${idPrefix}-solid`} type="color" value={background.solidColor} aria-label="自定义底色" onChange={(event) => update({ solid: 'custom', solidColor: event.target.value })} />
          </label>
        </div>
      </div>
</>}
    </section>
  )
}

/** 主题色：单色沿用黑白，其余按当前主题自动调亮/调暗，保证文字与按钮对比度。 */
function AccentPicker() {
  const mode = useSettingsStore((s) => s.accentMode)
  const custom = useSettingsStore((s) => s.accentCustom)
  const setAccent = useSettingsStore((s) => s.setAccent)
  const textTint = useSettingsStore((s) => s.textTint)
  const setTextTint = useSettingsStore((s) => s.setTextTint)
  const coverColor = useAmbientStore((s) => s.palette[0])
  const light = useLightTheme()
  const idPrefix = useId()
  const swatch = (color: string) => accentTokensFor(color, light)?.accent ?? color
  return <>
    <div data-setting-row className={styles.row}>
      <span className={styles.rowLabel}>
        主题色
        <InfoButton label="主题色" text={`作用于按钮、开关、选中状态与文字，并给面板与弹窗染上一层淡色。${mode === 'cover' ? '随当前歌曲封面变化。' : ''}`} />
      </span>
      <div className={styles.backgroundColors} role="group" aria-label="主题色">
        <button type="button" className={`${styles.backgroundSwatch} ${styles.accentMono} no-drag`} aria-pressed={mode === 'mono'} aria-label="单色" title="单色" onClick={() => setAccent('mono')} />
        <button type="button" className={`${styles.backgroundSwatch} ${styles.accentCover} no-drag`} style={{ '--accent-cover': swatch(coverColor) } as CSSProperties}
          aria-pressed={mode === 'cover'} aria-label="跟随封面" title="跟随封面" onClick={() => setAccent('cover')} />
        {ACCENT_PRESETS.map(item => <button
          key={item.id}
          type="button"
          className={`${styles.backgroundSwatch} no-drag`}
          style={{ background: swatch(item.color) }}
          aria-pressed={mode === item.id}
          aria-label={item.label}
          title={item.label}
          onClick={() => setAccent(item.id)}
        />)}
        <label className={`${styles.backgroundSwatch} ${styles.backgroundCustom} no-drag`} htmlFor={`${idPrefix}-accent`} title="自定义" data-active={mode === 'custom'} style={{ background: swatch(custom) }}>
          <input id={`${idPrefix}-accent`} type="color" value={custom} aria-label="自定义主题色" onChange={(event) => setAccent('custom', event.target.value)} />
        </label>
      </div>
    </div>
    <div data-setting-row className={styles.row}>
      <span className={styles.rowLabel}>
        文字染色
        <InfoButton label="文字染色" text={mode === 'mono' ? '选择主题色后可用。' : '让文字带上主题色：正文只染一点，次要文字多一些；正在播放的歌名和选中项直接用主题色。'} />
      </span>
      <SettingsSegmented label="文字染色" value={textTint} onChange={setTextTint} disabled={mode === 'mono'}
        options={[{ value: 'off', label: '不染' }, { value: 'soft', label: '轻染' }, { value: 'strong', label: '明显' }] as const} />
    </div>
  </>
}

/** 当前开关组合与某预设完全一致时返回该预设 id,否则返回 null(自定义组合,不高亮任何预设)。 */
function matchPerformancePreset(flags: PerformanceFlags): PerformancePreset | null {
  for (const id of Object.keys(PERFORMANCE_PRESETS) as PerformancePreset[]) {
    const preset = PERFORMANCE_PRESETS[id]
    if ((Object.keys(preset) as (keyof typeof preset)[]).every((k) => preset[k] === flags[k])) return id
  }
  return null
}

/** 本次运行内记住设置页滚动位置，切到别的页面再回来时回到原处。 */
let savedSettingsScrollTop = 0
/** 分批挂载的最后一批：其后整页齐全。 */
const SETTINGS_FULL_STAGE = 6

/** 子菜单跳转落定后给目标卡片挂一次描边提示；连续点击时重启动画。 */
function markLanded(page: HTMLElement, node: HTMLElement, waitForScroll: boolean): void {
  const mark = () => {
    node.removeAttribute('data-settings-landed')
    void node.offsetWidth
    node.setAttribute('data-settings-landed', '')
    const card = node.matches('section') ? node : node.querySelector('section')
    const clear = (event: AnimationEvent) => {
      if (event.target !== card) return
      card?.removeEventListener('animationend', clear)
      node.removeAttribute('data-settings-landed')
    }
    card?.addEventListener('animationend', clear)
  }
  if (!waitForScroll) { mark(); return }
  const timeout = setTimeout(done, 900)
  function done() {
    clearTimeout(timeout)
    page.removeEventListener('scrollend', done)
    mark()
  }
  page.addEventListener('scrollend', done, { once: true })
}

export function SettingsPage() {
  const smoothScroll = useMotion('smoothScrollMotion')
  const indicatorMotion = useMotion('indicatorMotion')
  // Windows 与 Linux 都是无边框自绘窗口 + 托盘，共用"关闭窗口"的三种行为；macOS 跟随系统习惯。
  const hasWindowCloseSettings = window.desktop?.platform === 'win32' || window.desktop?.platform === 'linux'
  const settingsTabs = useMemo(() => SETTINGS_TABS.map(section => ({
    ...section,
    items: section.items.filter(item => item.id !== 'window-close' || hasWindowCloseSettings)
  })), [hasWindowCloseSettings])
  const pageRef = useRef<HTMLDivElement>(null)
  const selectedDetailRef = useRef<string | null>(null)
  const [activeSection, setActiveSection] = useState<SettingsTab>('music')
  const [activeDetail, setActiveDetail] = useState('accounts')
  const [expandedSection, setExpandedSection] = useState<SettingsTab | null>('music')
  const tabBarRef = useRef<HTMLDivElement>(null)
  const navMarkerRef = useRef<HTMLSpanElement>(null)
  const tabRefs = useRef<Partial<Record<SettingsTab, HTMLButtonElement | null>>>({})
  const activeSectionRef = useRef<SettingsTab>('music')
  const settingsMusicRequest = useNavigationStore((s) => s.settingsMusicRequest)
  const settingsCacheRequest = useNavigationStore((s) => s.settingsCacheRequest)
  const settingsKaraokeRequest = useNavigationStore((s) => s.settingsKaraokeRequest)
  const settingsLyricsRequest = useNavigationStore((s) => s.settingsLyricsRequest)
  // 设置页很长，一次挂完整页会在一帧里渲染两千多个节点（还有分段控件、玻璃贴图的初始化），进场必然掉帧。
  // 从顶部进入时首帧只挂首屏，其余按从上到下的顺序分批，每批等上一批绘制完再以过渡优先级挂上，
  // 内容只在视口下方增长，不会顶动已显示的部分。要恢复滚动位置或带跳转请求进入时整页一起挂，免得落点跳动。
  const [mountStage, setMountStage] = useState(() => {
    // 没有帧循环（服务端渲染）时无从补挂，整页直出。
    if (typeof requestAnimationFrame === 'undefined') return SETTINGS_FULL_STAGE
    const nav = useNavigationStore.getState()
    const full = savedSettingsScrollTop > 0
      || !!(nav.settingsMusicRequest || nav.settingsLyricsRequest || nav.settingsCacheRequest || nav.settingsKaraokeRequest)
      || (nav.lastAction === 'pop' && nav.future[0] === 'release-history')
    return full ? SETTINGS_FULL_STAGE : 0
  })
  const mountStageRef = useRef(mountStage)
  mountStageRef.current = mountStage
  useEffect(() => {
    if (mountStage >= SETTINGS_FULL_STAGE) return
    let timer: ReturnType<typeof setTimeout> | undefined
    // rAF 后再排一个宏任务：等这一帧真正画出去，下一批不和它挤在同一帧。
    const frame = requestAnimationFrame(() => {
      timer = setTimeout(() => startTransition(() => setMountStage(stage => Math.max(stage, mountStage + 1))), 0)
    })
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(timer)
    }
  }, [mountStage])
  const mountAll = useCallback(() => {
    if (mountStageRef.current < SETTINGS_FULL_STAGE) setMountStage(SETTINGS_FULL_STAGE)
  }, [])
  /** 目标还没挂上时先整页补挂，挂好后再跳。 */
  const pendingScrollRef = useRef<{ section: SettingsTab, detail?: string } | null>(null)
  /** 刚挂载的这一轮为 true：带着跳转请求进入时直接落位，不从顶部或旧位置滚过去。 */
  const enteringRef = useRef(true)
  const stopFollowRef = useRef<(() => void) | null>(null)
  // 在首帧绘制前恢复；字体、缓存信息等异步内容撑开高度前不够滚时，等内容长高再补一次，用户先动则放弃。
  // 带着跳转请求进入时不恢复，免得与跳转抢滚动位置。
  useLayoutEffect(() => {
    const page = pageRef.current
    const target = savedSettingsScrollTop
    const nav = useNavigationStore.getState()
    if (nav.settingsMusicRequest || nav.settingsLyricsRequest || nav.settingsCacheRequest || nav.settingsKaraokeRequest) return
    if (!page || target <= 0) return
    page.scrollTop = target
    if (page.scrollTop >= target - 1) return
    const content = page.firstElementChild
    const stop = () => {
      observer.disconnect()
      clearTimeout(timeout)
      page.removeEventListener('wheel', stop)
      page.removeEventListener('pointerdown', stop)
    }
    const observer = new ResizeObserver(() => {
      page.scrollTop = target
      if (page.scrollTop >= target - 1) stop()
    })
    if (content) observer.observe(content)
    const timeout = setTimeout(stop, 1500)
    page.addEventListener('wheel', stop, { passive: true })
    page.addEventListener('pointerdown', stop)
    return stop
  }, [])

  useEffect(() => {
    const page = pageRef.current
    if (!page) return
    const updateActiveDetail = () => {
      if (selectedDetailRef.current) return
      const pageTop = page.getBoundingClientRect().top
      let current = settingsTabs[0]
      for (const section of settingsTabs) {
        const node = document.getElementById(`settings-section-${section.id}`)
        if (!node) continue
        const offset = parseFloat(getComputedStyle(node).scrollMarginTop) || 0
        if (node.getBoundingClientRect().top <= pageTop + offset + 28) current = section
      }
      // 分批挂载中页面还没长全，滚到「底部」不代表到了最后一个分区。
      if (mountStageRef.current >= SETTINGS_FULL_STAGE && page.scrollTop + page.clientHeight >= page.scrollHeight - 2) current = settingsTabs[settingsTabs.length - 1]
      if (activeSectionRef.current !== current.id) {
        activeSectionRef.current = current.id
        setActiveSection(current.id)
        setExpandedSection(current.items.length ? current.id : null)
      }
      let detail: string = current.items[0]?.id ?? ''
      for (const item of current.items) {
        const node = document.getElementById(`settings-detail-${item.id}`)
        if (!node) continue
        const offset = parseFloat(getComputedStyle(node).scrollMarginTop) || 0
        if (node.getBoundingClientRect().top <= pageTop + offset + 28) detail = item.id
      }
      setActiveDetail(detail)
    }
    // 滚动事件可能一帧多次，量位置会强制布局，合并到每帧一次。
    let scrollFrame = 0
    const scheduleActiveDetail = () => {
      if (scrollFrame) return
      scrollFrame = requestAnimationFrame(() => {
        scrollFrame = 0
        updateActiveDetail()
      })
    }
    const resumeScrollTracking = () => {
      selectedDetailRef.current = null
      updateActiveDetail()
    }
    const handlePointerDown = (event: PointerEvent) => {
      if (event.target === page) resumeScrollTracking()
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) resumeScrollTracking()
    }
    const rememberScroll = () => { savedSettingsScrollTop = page.scrollTop }
    page.addEventListener('scroll', rememberScroll, { passive: true })
    page.addEventListener('scroll', scheduleActiveDetail, { passive: true })
    page.addEventListener('wheel', resumeScrollTracking, { passive: true })
    page.addEventListener('touchstart', resumeScrollTracking, { passive: true })
    page.addEventListener('keydown', handleKeyDown)
    page.addEventListener('pointerdown', handlePointerDown)
    updateActiveDetail()
    return () => {
      cancelAnimationFrame(scrollFrame)
      page.removeEventListener('scroll', rememberScroll)
      page.removeEventListener('scroll', scheduleActiveDetail)
      page.removeEventListener('wheel', resumeScrollTracking)
      page.removeEventListener('touchstart', resumeScrollTracking)
      page.removeEventListener('keydown', handleKeyDown)
      page.removeEventListener('pointerdown', handlePointerDown)
    }
  }, [settingsTabs])

  // 左侧导轨标记滑到当前分类；子菜单展开收起改变高度时无过渡地跟随。
  useLayoutEffect(() => {
    const marker = navMarkerRef.current
    const bar = tabBarRef.current
    if (!marker || !bar) return
    const place = (glide: boolean) => {
      const tab = tabRefs.current[activeSection]
      if (!tab) return
      if (!glide) marker.style.transition = 'none'
      marker.style.top = `${tab.offsetTop + (tab.offsetHeight - marker.offsetHeight) / 2}px`
      if (!glide) {
        void marker.offsetHeight
        marker.style.transition = ''
      }
    }
    place(true)
    let first = true
    const observer = new ResizeObserver(() => {
      if (first) { first = false; return }
      place(false)
    })
    observer.observe(bar)
    return () => observer.disconnect()
  }, [activeSection])

  const scrollToSection = useCallback((section: SettingsTab, detail?: string): void => {
    const page = pageRef.current
    const node = document.getElementById(detail ? `settings-detail-${detail}` : `settings-section-${section}`)
    if (page && !node && mountStageRef.current < SETTINGS_FULL_STAGE) {
      pendingScrollRef.current = { section, detail }
      setMountStage(SETTINGS_FULL_STAGE)
      return
    }
    if (!page || !node) return
    selectedDetailRef.current = detail ?? section
    activeSectionRef.current = section
    setActiveSection(section)
    setExpandedSection(settingsTabs.find(item => item.id === section)!.items.length ? section : null)
    setActiveDetail(detail ?? settingsTabs.find(item => item.id === section)!.items[0]?.id ?? '')
    // 按布局偏移量算落点：分区入场动画的 translateY 会让 getBoundingClientRect 偏下几像素。
    const targetTop = () => {
      const margin = parseFloat(getComputedStyle(node).scrollMarginTop) || 0
      let offset = 0
      let el: HTMLElement | null = node
      while (el && el !== page) {
        offset += el.offsetTop
        el = el.offsetParent as HTMLElement | null
      }
      if (el !== page) offset = node.getBoundingClientRect().top - page.getBoundingClientRect().top + page.scrollTop
      return offset - margin
    }
    const behavior = smoothScroll && !enteringRef.current ? 'smooth' : 'instant'
    const top = targetTop()
    page.scrollTo({ top, behavior })
    if (detail) markLanded(page, node, Math.abs(page.scrollTop - top) > 1 && behavior === 'smooth')
    // 字体列表、缓存信息等异步内容会在目标上方撑开或收起，落点随之校正；用户先动或超时则放弃。
    stopFollowRef.current?.()
    const content = page.firstElementChild
    if (!content) return
    let lastTop = top
    const observer = new ResizeObserver(() => {
      const next = targetTop()
      if (Math.abs(next - lastTop) < 1) return
      lastTop = next
      page.scrollTo({ top: next, behavior })
    })
    const stop = () => {
      observer.disconnect()
      clearTimeout(timeout)
      page.removeEventListener('wheel', stop)
      page.removeEventListener('pointerdown', stop)
      page.removeEventListener('keydown', stop)
      if (stopFollowRef.current === stop) stopFollowRef.current = null
    }
    observer.observe(content)
    const timeout = setTimeout(stop, 1500)
    page.addEventListener('wheel', stop, { passive: true })
    page.addEventListener('pointerdown', stop)
    page.addEventListener('keydown', stop)
    stopFollowRef.current = stop
  }, [smoothScroll, settingsTabs])
  useEffect(() => () => stopFollowRef.current?.(), [])
  useLayoutEffect(() => {
    const pending = pendingScrollRef.current
    if (!pending || mountStage < SETTINGS_FULL_STAGE) return
    pendingScrollRef.current = null
    scrollToSection(pending.section, pending.detail)
  }, [mountStage, scrollToSection])
  useEffect(() => {
    const navigation = useNavigationStore.getState()
    if (navigation.lastAction === 'pop' && navigation.future[0] === 'release-history') scrollToSection('about')
  }, [scrollToSection])
  useEffect(() => {
    if (settingsMusicRequest === 0) return
    scrollToSection('music')
    useNavigationStore.getState().consumeSettingsMusicRequest(settingsMusicRequest)
  }, [settingsMusicRequest, scrollToSection])
  useEffect(() => {
    if (settingsLyricsRequest === 0) return
    scrollToSection('lyrics', 'lyrics-source')
    useNavigationStore.getState().consumeSettingsLyricsRequest(settingsLyricsRequest)
  }, [settingsLyricsRequest, scrollToSection])
  useEffect(() => {
    if (settingsKaraokeRequest === 0) return
    scrollToSection('music', 'karaoke-models')
    useNavigationStore.getState().consumeSettingsKaraokeRequest(settingsKaraokeRequest)
  }, [settingsKaraokeRequest, scrollToSection])
  useEffect(() => {
    if (!settingsCacheRequest) return
    scrollToSection('cache', 'player-cache')
    useNavigationStore.getState().consumeSettingsCacheRequest(settingsCacheRequest)
  }, [settingsCacheRequest, scrollToSection])
  // 须排在各跳转请求之后：挂载这一轮的跳转直接落位，之后的跳转按动效设置平滑滚动。
  useEffect(() => { enteringRef.current = false }, [])
  const themeMode = useSettingsStore((s) => s.themeMode)
  const setThemeMode = useSettingsStore((s) => s.setThemeMode)
  const setContentGutter = useSettingsStore((s) => s.setContentGutter)
  const contentLayout = useSettingsStore((s) => s.contentLayout)
  const setContentLayout = useSettingsStore((s) => s.setContentLayout)
  const surfaceStyle = useSettingsStore((s) => s.surfaceStyle)
  const setSurfaceStyle = useSettingsStore((s) => s.setSurfaceStyle)
  const fontFamily = useSettingsStore((s) => s.fontFamily)
  const setFontFamily = useSettingsStore((s) => s.setFontFamily)
  const fontFamilyCjk = useSettingsStore((s) => s.fontFamilyCjk)
  const setFontFamilyCjk = useSettingsStore((s) => s.setFontFamilyCjk)
  const lyricsFontFamily = useSettingsStore((s) => s.lyricsFontFamily)
  const setLyricsFontFamily = useSettingsStore((s) => s.setLyricsFontFamily)
  const lyricsInstrumentalHint = useSettingsStore((s) => s.lyricsInstrumentalHint)
  const setLyricsInstrumentalHint = useSettingsStore((s) => s.setLyricsInstrumentalHint)
  const lyricsActiveGlow = useSettingsStore((s) => s.lyricsActiveGlow)
  const setLyricsActiveGlow = useSettingsStore((s) => s.setLyricsActiveGlow)
  const lyricsFontFamilyCjk = useSettingsStore((s) => s.lyricsFontFamilyCjk)
  const setLyricsFontFamilyCjk = useSettingsStore((s) => s.setLyricsFontFamilyCjk)
  const desktopLyricsFont = useVisualStore((s) => s.fx.desktopLyricsFontFamily)
  const desktopLyricsFontCjk = useVisualStore((s) => s.fx.desktopLyricsFontFamilyCjk)
  const updateFx = useVisualStore((s) => s.updateFx)
  const [systemFonts, setSystemFonts] = useState<SystemFontFamily[]>([])
  const [fontsLoading, setFontsLoading] = useState(true)
  const [fontsError, setFontsError] = useState(false)
  const defaultFonts = systemDefaultFonts(window.desktop?.platform)
  const inheritedWesternFont = fontFamily || defaultFonts.western
  const inheritedCjkFont = fontFamilyCjk || defaultFonts.cjk

  async function loadSystemFonts(): Promise<void> {
    setFontsLoading(true)
    setFontsError(false)
    try {
      const result = await window.desktop.listSystemFonts()
      setSystemFonts(result.fonts)
      setFontsError(!result.ok)
    } catch {
      setSystemFonts([])
      setFontsError(true)
    } finally {
      setFontsLoading(false)
    }
  }

  useEffect(() => {
    void loadSystemFonts()
    // 字体列表只在进入设置页时读取一次，失败时可手动重试。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const audioQuality = useSettingsStore((s) => s.audioQuality)
  const setAudioQuality = useSettingsStore((s) => s.setAudioQuality)
  const unlikeConfirmation = useSettingsStore((s) => s.unlikeConfirmation)
  const trackTransition = useSettingsStore((s) => s.trackTransition)
  const setTrackTransition = useSettingsStore((s) => s.setTrackTransition)
  const setCrossfadeSeconds = useSettingsStore((s) => s.setCrossfadeSeconds)
  const setUnlikeConfirmation = useSettingsStore((s) => s.setUnlikeConfirmation)
  const bilibiliAlbumCover = useSettingsStore((s) => s.bilibiliAlbumCover)
  const setBilibiliAlbumCover = useSettingsStore((s) => s.setBilibiliAlbumCover)
  const providerState = useProviderStore((s) => s.byId)
  const playbackOrder = useProviderStore((s) => s.playbackOrder)
  const preferOriginSource = useProviderStore((s) => s.preferOriginSource)
  const multiSourceFallback = useProviderStore((s) => s.multiSourceFallback)
  const sourceBadgeMode = useProviderStore((s) => s.sourceBadgeMode)
  const appleRestoring = useAppleMusicConnection((s) => !!s.account?.restoring)
  const appleWaiting = useAppleMusicConnection((s) => s.phase === 'waiting')
  const appleRegionSelectable = useAppleMusicConnection((s) => s.account?.loginMode === 'web')
  const [loginBusy, setLoginBusy] = useState<ProviderId | null>(null)
  const changeProviderAccount = async (source: 'netease' | 'qq' | 'kugou' | 'qishui', connected: boolean): Promise<void> => {
    if (loginBusy !== null) return
    if (!connected) {
      // 登录统一走应用内扫码；网页登录窗作为浮层里的备用入口。
      useQrLoginDialog.getState().show(source)
      return
    }
    setLoginBusy(source)
    try {
      await logoutMusicProvider(source)
    } catch {
      useToastStore.getState().show('退出登录失败，请重试')
    } finally {
      setLoginBusy(null)
    }
  }
  const setProviderEnabled = useProviderStore((s) => s.setEnabled)
  const setPlaybackOrder = useProviderStore((s) => s.setPlaybackOrder)
  const setPreferOriginSource = useProviderStore((s) => s.setPreferOriginSource)
  const setMultiSourceFallback = useProviderStore((s) => s.setMultiSourceFallback)
  const setSourceBadgeMode = useProviderStore((s) => s.setSourceBadgeMode)
  const participatingPlaybackOrder = playbackOrder.filter((source) => (
    source !== 'apple' && providerState[source].enabled && (providerState[source].auth === 'authenticated' || isFallbackOnlyProvider(source)) && providerState[source].playbackAvailable !== false
  ))
  const playbackAuthPending = playbackOrder.some((source) => (
    source !== 'apple' && providerState[source].enabled && providerState[source].auth === 'unknown'
  ))
  const visiblePlaybackOrder = playbackAuthPending ? [] : participatingPlaybackOrder
  const performance = useSettingsStore((s) => s.performance)
  const setPerformance = useSettingsStore((s) => s.setPerformance)
  const applyPerformancePreset = useSettingsStore((s) => s.applyPerformancePreset)
  const activePerformancePreset = matchPerformancePreset(performance)
  const eco = useVisualStore((s) => s.performanceMode === 'eco')

  const [audioCache, setAudioCache] = useState<AudioCacheStatsInfo | null>(null)
  const downloadDir = useOfflineCacheStore((state) => state.downloadDir)
  const [cacheConfig, setCacheConfig] = useState<AudioCacheConfigInfo | null>(null)
  const [clearingCache, setClearingCache] = useState(false)
  async function refreshCacheInfo(): Promise<void> {
    try {
      const [stats, config] = await Promise.all([
        api.get<AudioCacheStatsInfo>('/api/audio-cache/stats'),
        api.get<AudioCacheConfigInfo>('/api/audio-cache/config'),
      ])
      setAudioCache(stats)
      setCacheConfig(config)
    } catch {
      /* server 未就绪时保持占位 */
    }
  }
  useEffect(() => {
    void refreshCacheInfo()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  async function handleClearAudioCache(): Promise<void> {
    setClearingCache(true)
    try {
      await api.post('/api/audio-cache/clear', { scope: 'cache' }, undefined, { timeoutMs: 120_000 })
      useOfflineCacheStore.getState().invalidate()
      await refreshCacheInfo()
      useToastStore.getState().show('缓存已清理，已下载的歌曲不受影响')
    } catch {
      useToastStore.getState().show('清理失败：缓存正在播放或下载中')
    } finally {
      setClearingCache(false)
    }
  }
  async function postCacheConfig(patch: { dir?: string; limitBytes?: number }): Promise<void> {
    try {
      // 旧版离线音乐迁移完成前，服务端会等迁移结束再换目录。
      await api.post('/api/audio-cache/config', patch, undefined, { timeoutMs: 10 * 60 * 1000 })
      useOfflineCacheStore.getState().invalidate()
    } catch (error) {
      useToastStore.getState().show(error instanceof Error && error.message === 'HTTP 409'
        ? '有歌曲正在下载或还没转存到下载目录，请稍后再更改缓存位置'
        : '缓存设置失败：目录无效、不可写或正在使用')
    }
    await refreshCacheInfo()
  }
  async function handlePickCacheDir(): Promise<void> {
    const picker = window.desktop?.selectDirectory
    if (!picker) return
    const r = await picker({ title: '选择缓存文件夹', defaultPath: cacheConfig?.dir })
    if (!r.ok || !r.filePath) return
    await postCacheConfig({ dir: r.filePath })
  }
  const backgroundKind = useBackgroundStore((s) => s.kind)
  // 只取页面自己用到的字段；滑条的数值由 StoreSliderRow 订阅，否则每拖一格整页重渲染。
  const miniPlayerTint = useSettingsStore((s) => s.miniPlayerAppearance.tint)
  const miniPlayerProgress = useSettingsStore((s) => s.miniPlayerAppearance.showProgress)
  const miniPlayerLyrics = useSettingsStore((s) => s.miniPlayerAppearance.showLyrics)
  const setMiniPlayerAppearance = useSettingsStore((s) => s.setMiniPlayerAppearance)
  const trayPlayerEnabled = useSettingsStore((s) => s.trayPlayerEnabled)
  const setTrayPlayerEnabled = useSettingsStore((s) => s.setTrayPlayerEnabled)
  const notchEnabled = useSettingsStore((s) => s.notchEnabled)
  const setNotchEnabled = useSettingsStore((s) => s.setNotchEnabled)
  const notchLyrics = useSettingsStore((s) => s.notchAppearance.lyrics)
  const notchSpectrum = useSettingsStore((s) => s.notchAppearance.spectrum)
  const setNotchAppearance = useSettingsStore((s) => s.setNotchAppearance)

  const updateInfo = useUpdateStore((s) => s.info)
  const checking = useUpdateStore((s) => s.checking)
  const downloading = useUpdateStore((s) => s.downloading)
  const job = useUpdateStore((s) => s.job)
  const checkForUpdate = useUpdateStore((s) => s.checkForUpdate)
  const startDownload = useUpdateStore((s) => s.startDownload)
  const installing = useUpdateStore((s) => s.installing)
  const installUpdate = useUpdateStore((s) => s.installUpdate)

  const currentVersion = updateInfo?.currentVersion || appVersion
  const ready = job?.status === 'ready'
  const updateStatusText = checking
    ? '检查中…'
    : updateInfo?.updateAvailable
      ? `发现新版本 v${updateInfo.release.version}`
      : updateInfo
        ? '已是最新版本'
        : '尚未检查'

  return (
    <div className={`${styles.page} ${pageScroll.viewport}`} ref={pageRef} data-astryx-theme="neutral">
      <div className={styles.shell}>
        <header className={styles.hero}>
          <h1 className={styles.title}><GradientText>设置</GradientText></h1>
        </header>
        <div className={styles.settingsLayout} data-reduced-motion={!indicatorMotion}>
          {/* 搜索按页面 DOM 收集条目：一聚焦就把剩余分区挂齐。 */}
          <aside className={styles.drawer} onFocusCapture={mountAll}>
          <SettingsSearch pageRef={pageRef} onNavigate={(section, detail) => scrollToSection(section as SettingsTab, detail)} />
          <nav id="settings-navigation" className={styles.navigation} aria-label="设置导航">
            <div className={styles.tabBar} ref={tabBarRef}>
              <span ref={navMarkerRef} className={styles.navMarker} aria-hidden="true" />
              {settingsTabs.map(({ id, label, items }) => (
                <div key={id} className={styles.navCategory}>
                  <motion.button
                    ref={(el) => { tabRefs.current[id] = el }}
                    type="button"
                    aria-current={activeSection === id ? 'page' : undefined}
                    aria-expanded={items.length ? expandedSection === id : undefined}
                    aria-controls={items.length ? `settings-section-${id} settings-subnav-${id}` : `settings-section-${id}`}
                    className={`${styles.tab} no-drag ${activeSection === id ? styles.tabActive : ''}`}
                    onClick={(event) => {
                      if (activeSection !== id || items.length === 0) scrollToSection(id)
                      else setExpandedSection(value => value === id ? null : id)
                      if (event.detail > 0) event.currentTarget.blur()
                    }}
                    whileTap={tapScale}
                    transition={springSnappy}
                  >{label}</motion.button>
                  {items.length > 0 && <div id={`settings-subnav-${id}`} className={styles.subNav} data-expanded={expandedSection === id}
                    aria-hidden={expandedSection !== id} {...(expandedSection !== id ? { inert: true } : {})}>
                    <div className={styles.subNavInner} aria-label={`${label}分组`}>
                    <BranchLines items={items} active={activeSection === id ? activeDetail : ''} />
                    {items.map(item => <button key={item.id} type="button"
                      aria-current={activeDetail === item.id ? 'location' : undefined}
                      aria-controls={`settings-detail-${item.id}`}
                      className={`${styles.subTab} no-drag`}
                      onClick={() => scrollToSection(id, item.id)}>{item.label}</button>)}
                    </div>
                  </div>}
                </div>
              ))}
            </div>
            <div className={styles.compactSubNav} data-expanded={expandedSection === activeSection} aria-hidden={expandedSection !== activeSection}
              {...(expandedSection !== activeSection ? { inert: true } : {})}>
              <div className={styles.compactSubNavInner} aria-label="当前分类分组">
              {settingsTabs.find(section => section.id === activeSection)!.items.map(item => <button
                key={item.id} type="button" className={styles.subTab}
                aria-current={activeDetail === item.id ? 'location' : undefined}
                aria-controls={`settings-detail-${item.id}`}
                onClick={() => scrollToSection(activeSection, item.id)}>{item.label}</button>)}
              </div>
            </div>
          </nav>
          </aside>
          <div className={styles.settingsContent}>
            <section id="settings-section-music" className={styles.settingsSection} aria-labelledby="settings-heading-music">
              <SectionHeading section={SETTINGS_TABS[0]} />
              <div className={`${styles.settingsGrid} ${styles.musicGrid}`}>
                <section id="settings-detail-accounts" className={styles.group}>
                  <h3 className={styles.groupTitle}>
                    音源与账户
                    <InfoButton label="音源与账户" text="登录并启用后，平台才会参与浏览和联网播放。停用或退出登录后不再向它获取歌曲，但已有本地缓存仍可播放。来源标识只控制角标显示，不改变播放平台。" />
                  </h3>
                  <div data-setting-row className={styles.row}>
                    <span className={styles.rowLabel}>
                      来源标识
                      <span className={styles.rowHint}>
                        {sourceBadgeMode === 'dynamic' ? '悬停或聚焦时显示' : sourceBadgeMode === 'hidden' ? '隐藏内容中的来源角标' : '始终显示'}
                      </span>
                    </span>
                    <SettingsSegmented label="来源标识" value={sourceBadgeMode} onChange={setSourceBadgeMode}
                      options={[{ value: 'always', label: '常显' }, { value: 'dynamic', label: '动态' }, { value: 'hidden', label: '隐藏' }] as const} />
                  </div>
                  {listProviders().map((provider) => {
                    const source = provider.descriptor.id
                    const runtime = providerState[source]
                    // 哔哩哔哩无需登录，只显示启用开关。
                    const accountless = source === 'bilibili'
                    const connected = runtime.auth === 'authenticated' || isFallbackOnlyProvider(source)
                    const busy = loginBusy === source
                    const active = connected && runtime.enabled && runtime.playbackAvailable !== false
                    // 酷狗和汽水的游客会话始终可用；账号按钮只看是否登录了账号。
                    const guestLogin = isGuestLoginProvider(source)
                    const accountIn = guestLogin ? !!runtime.accountLinked : connected
                    const accountLabel = isFallbackOnlyProvider(source)
                      ? runtime.playbackAvailable === false ? runtime.lastError || '当前不可播放' : '游客模式，搜索并播放音乐视频的音频'
                      : guestLogin && !accountIn ? '游客模式，会员歌曲仅试听'
                      : source === 'apple' && appleRestoring ? '恢复登录中'
                      : source === 'apple' && appleWaiting && !connected ? '等待授权'
                      : connected
                        ? runtime.playbackAvailable === false ? runtime.lastError || '当前不可播放'
                          : source === 'apple' ? '已连接'
                          : source === 'qishui' ? `${runtime.profile?.nickname || '已登录'} · 会员歌曲仅试听`
                          : runtime.profile?.nickname || '已登录'
                        : runtime.auth === 'unknown' ? '正在核实账号状态' : runtime.auth === 'expired' ? '登录已失效' : '未登录'
                    const Logo = source === 'netease' ? NeteaseLogo : source === 'qq' ? QQMusicLogo : source === 'kugou' ? KugouLogo : source === 'qishui' ? QishuiLogo : source === 'bilibili' ? BilibiliLogo : AppleMusicIcon
                    return (
                      <div data-setting-row className={styles.providerRow} key={source}>
                        <span className={styles.providerMark} aria-hidden="true"><Logo /></span>
                        <div className={styles.providerAccount}>
                          <div className={styles.providerName}>
                            <strong data-setting-label><SourceName source={source} /></strong>
                            {source === 'apple' && <AppleMusicAccountInfo />}
                            {source === 'qishui' && <InfoButton label="汽水音乐会员歌曲" text="汽水的会员歌曲整曲经过加密，本应用不解密，即使登录了会员账号也只能播放试听片段。想听完整版，可启用哔哩哔哩音源并保持「播放失败后自动换源」开启，播放时会先找同曲的完整音频，找不到再播试听；也可到汽水音乐官方 App 收听。" />}
                          </div>
                          <small title={`${accountLabel}${connected ? active ? ' · 已启用' : ' · 未启用' : ''}`}>
                            <span className={styles.providerStatus} data-connected={connected} data-active={active} aria-hidden="true" />
                            <span className={styles.providerAccountName}>{accountLabel}</span>
                          </small>
                        </div>
                        <div className={styles.providerActions}>
                          <ProviderSettingsButton label={`${provider.descriptor.label}设置`} disabled={!active || busy}>
                            <ExploreModuleSettings source={source} />
                            {source === 'bilibili' && <ProviderSettingItem label="显示专辑封面" hint="用网易云或 QQ 音乐里同一首歌的专辑封面代替视频封面；没找到时仍显示视频封面。">
                              <Switch checked={bilibiliAlbumCover} onChange={setBilibiliAlbumCover} aria-label="哔哩哔哩显示专辑封面" />
                            </ProviderSettingItem>}
                            {source === 'apple' && appleRegionSelectable && <AppleMusicRegionSetting />}
                          </ProviderSettingsButton>
                          <Switch
                            checked={active}
                            disabled={!connected || runtime.playbackAvailable === false || busy}
                            onChange={(enabled) => setProviderEnabled(source, enabled)}
                            aria-label={`${enabledLabel(active)}${provider.descriptor.label}`}
                          />
                          {source === 'apple' ? <AppleMusicSettings /> : accountless ? (
                            // 无账号平台占位，保持开关与其他平台同一位置。
                            <span aria-hidden="true" style={{ visibility: 'hidden', display: 'inline-flex' }}>
                              <AccountButton label="" disabled onClick={() => {}} />
                            </span>
                          ) : <AccountButton
                            label={`${busy ? accountIn ? '退出中' : '登录中' : accountIn ? '退出登录' : runtime.auth === 'expired' ? '重新登录' : '登录'}${provider.descriptor.label}`}
                            exit={accountIn}
                            busy={busy}
                            disabled={loginBusy !== null}
                            onClick={() => void changeProviderAccount(source, accountIn)}
                          />}
                        </div>
                      </div>
                    )
                  })}
                </section>
                {mountStage >= 1 && <section id="settings-detail-playback" className={styles.group}>
                  <div className={`${styles.groupTitle} ${styles.playbackCardHeader}`}>
                    <h3>播放偏好</h3>
                    <div className={styles.playbackHeadingActions}>
                      <span className={styles.playbackProviderCount}>
                        {playbackAuthPending ? '正在核实' : `${participatingPlaybackOrder.length} 个平台`}
                      </span>
                      <PlaybackLogicHelp
                        providerLabels={visiblePlaybackOrder.map(providerLabel)}
                        preferOriginSource={preferOriginSource}
                        multiSourceFallback={multiSourceFallback}
                        authPending={playbackAuthPending}
                      />
                    </div>
                  </div>
                  <div className={styles.playbackStrategyRow}>
                    <div className={styles.playbackStrategy}>
                      {visiblePlaybackOrder.length > 1 ? (
                        <div data-setting-row className={styles.playbackModeBlock}>
                          <span data-setting-label className={styles.playbackFieldLabel}>
                            没有缓存时的起播方式
                            <InfoButton
                              label="起播方式"
                              text={preferOriginSource
                                ? '需要联网且未指定本次优先时，先尝试已启用的歌曲所属平台，再按下方顺序补位。'
                                : '需要联网且未指定本次优先时，从下方第一个平台开始。'}
                            />
                          </span>
                          <div className={styles.playbackModeControl} role="radiogroup" aria-label="起播方式">
                            <motion.button
                              type="button"
                              role="radio"
                              aria-checked={preferOriginSource}
                              tabIndex={preferOriginSource ? 0 : -1}
                              className={`${styles.playbackModeButton} no-drag ${preferOriginSource ? styles.playbackModeButtonActive : ''}`}
                              onClick={() => setPreferOriginSource(true)}
                              onKeyDown={(event) => {
                                if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
                                event.preventDefault()
                                const keepCurrent = event.key === 'Home'
                                setPreferOriginSource(keepCurrent)
                                if (!keepCurrent) {
                                  ;(event.currentTarget.nextElementSibling as HTMLElement | null)?.focus()
                                }
                              }}
                              whileTap={tapScale}
                              transition={springSnappy}
                            >
                              跟随歌曲来源
                            </motion.button>
                            <motion.button
                              type="button"
                              role="radio"
                              aria-checked={!preferOriginSource}
                              tabIndex={!preferOriginSource ? 0 : -1}
                              className={`${styles.playbackModeButton} no-drag ${!preferOriginSource ? styles.playbackModeButtonActive : ''}`}
                              onClick={() => setPreferOriginSource(false)}
                              onKeyDown={(event) => {
                                if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
                                event.preventDefault()
                                const keepCurrent = event.key === 'End'
                                setPreferOriginSource(!keepCurrent)
                                if (!keepCurrent) {
                                  ;(event.currentTarget.previousElementSibling as HTMLElement | null)?.focus()
                                }
                              }}
                              whileTap={tapScale}
                              transition={springSnappy}
                            >
                              固定播放顺序
                            </motion.button>
                          </div>
                          <p className={styles.playbackModeExplanation}>
                            {preferOriginSource
                              ? '先用歌曲原平台，下方顺序用于补位。'
                              : '先用排名第一的平台，与歌曲来源无关。'}
                          </p>
                        </div>
                      ) : visiblePlaybackOrder.length === 1 ? (
                        <div className={styles.playbackSingleProviderHint}>当前只有一个已启用平台，无需设置接力方式。</div>
                      ) : null}

                      <div data-setting-row className={styles.playbackOrderBlock}>
                        <div className={styles.playbackOrderHeading}>
                          <span data-setting-label>
                            {visiblePlaybackOrder.length <= 1
                              ? '当前音源'
                              : preferOriginSource ? '跨平台补位顺序' : '固定播放顺序'}
                          </span>
                        </div>
                        <PlaybackOrderEditor
                          order={visiblePlaybackOrder}
                          emptyMessage={playbackAuthPending ? '正在核实平台账号状态…' : '先在“音源与账户”中启用一个平台'}
                          onChange={setPlaybackOrder}
                        />
                      </div>

                      {visiblePlaybackOrder.length > 1 && <div data-setting-row className={styles.playbackFallbackRow}>
                        <div>
                          <strong data-setting-label>播放失败后自动换源</strong>
                          <small>
                            {multiSourceFallback
                              ? '当前平台失败后，按排序尝试其他平台。'
                              : '当前平台仍无法播放就停止。'}
                          </small>
                        </div>
                        <Switch
                          checked={multiSourceFallback}
                          onChange={setMultiSourceFallback}
                          aria-label="播放失败后自动换源"
                        />
                      </div>}

                      <p className={styles.playbackSingleProviderHint}>已有缓存优先播放 · 新设置下次起播生效</p>
                    </div>
                  </div>
                  <div data-setting-row className={styles.row}>
                    <span className={styles.rowLabel}>音质偏好</span>
                    <SettingsSegmented<typeof audioQuality> label="音质偏好" value={audioQuality} onChange={setAudioQuality} options={[
                      { value: 'standard', label: '标准' }, { value: 'higher', label: '高品质' }, { value: 'exhigh', label: '极高' },
                      { value: 'lossless', label: '无损' },
                      { value: 'max', label: '最高', title: '按每首歌实际可得的最高音质播放(母带/Hi-Res/无损…逐级回退)' },
                    ]} />
                  </div>
                  <div data-setting-row className={styles.row}>
                    <span className={styles.rowLabel}>
                      歌曲衔接
                      <InfoButton label="歌曲衔接" text="自然播完时提前缓冲下一首。无缝：上一首结束立即接上，没有空档；交叉淡化：结尾与下一首开头重叠渐变，同一张专辑的相邻曲只无缝接上。手动切歌、单曲循环和刷歌不受影响。" />
                    </span>
                    <SettingsSegmented label="歌曲衔接" value={trackTransition} onChange={setTrackTransition}
                      options={[{ value: 'off', label: '关闭' }, { value: 'gapless', label: '无缝' }, { value: 'crossfade', label: '交叉淡化' }] as const} />
                  </div>
                  <StoreSliderRow
                    label="淡化时长"
                    min={CROSSFADE_MIN} max={CROSSFADE_MAX} step={1}
                    select={(s) => s.crossfadeSeconds} defaultValue={CROSSFADE_DEFAULT} format={(v) => `${v} 秒`} unit="秒"
                    disabled={trackTransition !== 'crossfade'}
                    onChange={setCrossfadeSeconds}
                  />
                  <div data-setting-row className={styles.row}>
                    <span className={styles.rowLabel}>取消红心前确认</span>
                    <Switch checked={unlikeConfirmation} onChange={setUnlikeConfirmation} aria-label="取消红心前确认" />
                  </div>
                </section>}
                {mountStage >= 2 && <KaraokeModelSettings />}
              </div>
            </section>
            {mountStage >= 3 && <section id="settings-section-visual" className={styles.settingsSection} aria-labelledby="settings-heading-visual">
              <SectionHeading section={SETTINGS_TABS[1]} />
              <div className={`${styles.settingsGrid} ${styles.visualGrid}`}>
                <div className={styles.visualColumn}>
                  {hasWindowCloseSettings && <WindowCloseSettings />}
                  <section id="settings-detail-appearance" className={styles.group}>
                    <h3 className={styles.groupTitle}>主题与布局</h3>
                    <div data-setting-row className={styles.row}>
                      <span className={styles.rowLabel}>主题模式</span>
                      <ThemeModePicker value={themeMode} onChange={setThemeMode} />
                    </div>
                    <AccentPicker />
                    <div data-setting-row className={styles.row}>
                      <span className={styles.rowLabel}>
                        页面布局
                        <InfoButton label="页面布局" text="内容延展会移除栏目外框，让音乐内容铺开。" />
                      </span>
                      <SettingsSegmented label="页面布局" value={contentLayout} onChange={setContentLayout}
                        options={[{ value: 'framed', label: '保留边框' }, { value: 'full', label: '内容延展' }] as const} />
                    </div>
                    {contentLayout === 'full' && <StoreSliderRow
                      label="左右留白"
                      min={CONTENT_GUTTER_MIN} max={CONTENT_GUTTER_MAX} step={1}
                      select={(s) => s.contentGutter} defaultValue={CONTENT_GUTTER_DEFAULT} format={(v) => `${v} px`} unit="px"
                      onChange={setContentGutter}
                    />}
                    <div data-setting-row className={styles.row}>
                      <span className={styles.rowLabel}>
                        界面风格
                        <InfoButton label="界面风格" text="面板、菜单和弹窗一起切换。简单使用实底、不模糊，最省性能。" />
                      </span>
                      <SettingsSegmented label="界面风格" value={surfaceStyle} onChange={setSurfaceStyle}
                        options={[{ value: 'plain', label: '简单' }, { value: 'frosted', label: '毛玻璃' }, { value: 'liquid', label: '流体玻璃' }] as const} />
                    </div>
                  </section>

                  <section id="settings-detail-top-menu" className={`${styles.group} ${styles.topMenuGroup}`}>
                    <TopMenuSettings headingClassName={styles.groupTitle} />
                  </section>

                  <BackgroundSettings />

                  <section id="settings-detail-interface-font" className={styles.group}>
                    <h3 className={styles.groupTitle}>
                      界面字体
                      <InfoButton label="界面字体" text={`西文优先显示，中文字符使用中文回退字体。系统默认：${defaultFonts.western} / ${defaultFonts.cjk}`} />
                    </h3>
                    <div className={styles.fontGuide} hidden={!fontsLoading && !fontsError}>
                      <span role="status" aria-live="polite">
                        {fontsLoading ? '正在读取系统字体…' : fontsError ? '读取失败' : ''}
                      </span>
                      {fontsError && (
                        <Button label="重试" variant="secondary" size="sm" className="no-drag" onClick={() => void loadSystemFonts()} />
                      )}
                    </div>
                    <FontPairSetting
                      label="界面"
                      idPrefix="settings-interface-font"
                      westernValue={fontFamily}
                      cjkValue={fontFamilyCjk}
                      fonts={systemFonts}
                      loading={fontsLoading}
                      westernDefaultLabel={`默认：${defaultFonts.western}`}
                      cjkDefaultLabel={`默认：${defaultFonts.cjk}`}
                      onWesternChange={setFontFamily}
                      onCjkChange={setFontFamilyCjk}
                    />
                  </section>
                  <section id="settings-detail-mini-player" className={`${styles.group} ${styles.miniPlayerGroup}`}>
                    <h3 className={styles.groupTitle}>
                      迷你播放条
                      <InfoButton label="迷你播放条" text={`开关在播放栏右侧。悬浮条可拖动、拖右边缘可调宽度；加宽到 ${MINI_PLAYER_LYRICS_WIDTH}px 以上会显示当前歌词。`} />
                    </h3>
                    <StoreSliderRow
                      label="底板不透明度"
                      min={0.15}
                      max={1}
                      step={0.01}
                      select={(s) => s.miniPlayerAppearance.opacity}
                      defaultValue={DEFAULT_MINI_PLAYER_APPEARANCE.opacity}
                      format={(v) => `${Math.round(v * 100)}%`}
                      scale={100}
                      unit="%"
                      onChange={(v) => setMiniPlayerAppearance({ opacity: v })}
                    />
                    <StoreSliderRow
                      label="背景模糊"
                      min={0}
                      max={36}
                      step={1}
                      select={(s) => s.miniPlayerAppearance.blur}
                      defaultValue={DEFAULT_MINI_PLAYER_APPEARANCE.blur}
                      format={(v) => `${Math.round(v)}px`}
                      unit="px"
                      onChange={(v) => setMiniPlayerAppearance({ blur: v })}
                    />
                    <div data-setting-row className={styles.row}>
                      <span className={styles.rowLabel}>色调</span>
                      <SettingsSegmented label="迷你播放条色调" value={miniPlayerTint} options={MINI_PLAYER_TINTS}
                        onChange={(tint) => setMiniPlayerAppearance({ tint })} />
                    </div>
                    <div data-setting-row className={styles.row}>
                      <span className={styles.rowLabel}>显示底边进度条</span>
                      <Switch
                        checked={miniPlayerProgress}
                        onChange={(v) => setMiniPlayerAppearance({ showProgress: v })}
                        aria-label="显示底边进度条"
                      />
                    </div>
                    <div data-setting-row className={styles.row}>
                      <span className={styles.rowLabel}>加宽后显示歌词</span>
                      <Switch
                        checked={miniPlayerLyrics}
                        onChange={(v) => setMiniPlayerAppearance({ showLyrics: v })}
                        aria-label="加宽后显示歌词"
                      />
                    </div>
                    <BackgroundSwitchRow
                      label="托盘小播放器"
                      hint="右键点击托盘图标弹出带封面的播放控件，左键直接打开主窗口。关闭后恢复原生托盘菜单。"
                      checked={trayPlayerEnabled}
                      onChange={setTrayPlayerEnabled}
                    />
                    <BackgroundSwitchRow
                      label="灵动岛"
                      hint="在刘海两侧显示封面、歌词与频谱，悬停展开播放控制。没有刘海的屏幕在顶部居中显示。"
                      checked={notchEnabled}
                      onChange={setNotchEnabled}
                    />
                    {/* 灵动岛外观：开关关闭时禁用但保留位置，避免切换时布局跳动。 */}
                    <div data-setting-row className={styles.row}>
                      <span className={styles.rowLabel}>灵动岛歌词</span>
                      <SettingsSegmented label="灵动岛歌词位置" value={notchLyrics} options={NOTCH_LYRICS_POSITIONS}
                        disabled={!notchEnabled} onChange={(lyrics) => setNotchAppearance({ lyrics })} />
                    </div>
                    <StoreSliderRow
                      label="灵动岛歌词宽度"
                      min={NOTCH_PANEL.lyricWidthMin}
                      max={NOTCH_PANEL.lyricWidthMax}
                      step={4}
                      select={(s) => s.notchAppearance.lyricWidth}
                      defaultValue={DEFAULT_NOTCH_APPEARANCE.lyricWidth}
                      format={(v) => `${Math.round(v)}px`}
                      unit="px"
                      disabled={!notchEnabled || notchLyrics === 'off'}
                      onChange={(v) => setNotchAppearance({ lyricWidth: v })}
                    />
                    <div data-setting-row className={styles.row}>
                      <span className={styles.rowLabel}>灵动岛频谱</span>
                      <Switch checked={notchSpectrum} disabled={!notchEnabled}
                        onChange={(spectrum) => setNotchAppearance({ spectrum })} aria-label="灵动岛频谱" />
                    </div>
                  </section>
                </div>
                <div className={styles.visualColumn}>
                  <section id="settings-detail-motion" className={styles.group}>
                    <h3 className={styles.groupTitle}>
                      动效
                      <InfoButton label="动效预设" text="标准保留完整动效；简单模式静止背景、直接显示说明；极简模式关闭全部动效，包括歌词显示里的两项。预设只是一次性批量设置各项，之后每项独立调整，不会互相压制；界面风格不受影响。" />
                    </h3>
                    <div className={styles.effectPresetOptions}>
                      <SettingsSegmented<PerformancePreset | 'custom'> label="动效预设" fill className={styles.effectPresetControl}
                        value={activePerformancePreset ?? 'custom'}
                        onChange={(id) => { if (id !== 'custom') applyPerformancePreset(id) }}
                        options={[
                          ...(Object.keys(PERFORMANCE_PRESET_LABELS) as PerformancePreset[]).map((id) => ({ value: id, label: PERFORMANCE_PRESET_LABELS[id] })),
                          { value: 'custom', label: '自定义', passive: true, title: '单独调整开关后，组合不再对应预设，改动仍会保存' },
                        ]} />
                    </div>
                    {eco && <p className={styles.groupHint}>当前为节能档，背景流体与音频辉光暂不生效；原设置已保留。</p>}
                    <div className={styles.effectGrid}>
                      {MOTION_EFFECTS.map(effect => <EffectSwitchRow key={effect.key} effect={effect} />)}
                    </div>
                    <ControlMotionGroup />
                  </section>
                  <section id="settings-detail-game" className={styles.group}>
                    <div className={`${styles.groupTitle} ${styles.groupTitleBare}`}>
                      <h3>
                        游戏模式
                        <InfoButton label="游戏模式" text="收起主窗口、壁纸与迷你条，音乐继续播放。可通过托盘或已启用的全局快捷键控制，从托盘退出并恢复。" />
                      </h3>
                      <Button label="进入游戏模式" variant="secondary" size="sm" className="no-drag" onClick={() => void useGameModeStore.getState().configure({ enabled: true })} />
                    </div>
                  </section>
                </div>
              </div>
            </section>}
            {mountStage >= 4 && <section id="settings-section-lyrics" className={styles.settingsSection} aria-labelledby="settings-heading-lyrics">
              <SectionHeading section={SETTINGS_TABS[2]} />
              <div className={styles.lyricsPage}>
                <div id="settings-detail-desktop-lyrics" className={styles.detailSection}><DesktopLyricsSettings /></div>
                <section id="settings-detail-lyrics-display" className={styles.group}>
                  <h3 className={styles.groupTitle}>
                    歌词显示
                    <InfoButton label="歌词显示" text="桌面和普通歌词可分别选中文与西文字体；留空时跟随对应的界面字体。" />
                  </h3>
                  {LYRICS_EFFECTS.map(effect => <EffectSwitchRow key={effect.key} effect={effect} />)}
                  <BackgroundSwitchRow
                    label="纯音乐提示"
                    hint="没有歌词的纯音乐在歌词页显示「纯音乐，请欣赏」；关闭后歌词区留空，仍可从播放栏「更多」里选择歌词。"
                    checked={lyricsInstrumentalHint}
                    onChange={setLyricsInstrumentalHint}
                  />
                  <BackgroundSwitchRow
                    label="当前句光晕"
                    hint="普通歌词正在唱的一句带一圈柔和外发光；关闭后只保留纯色字面。"
                    checked={lyricsActiveGlow}
                    onChange={setLyricsActiveGlow}
                  />
                  <div className={styles.fontGuide} hidden={!fontsLoading && !fontsError}>
                    <span role="status" aria-live="polite">
                      {fontsLoading ? '正在读取系统字体…' : fontsError ? '读取失败' : ''}
                    </span>
                    {fontsError && (
                      <Button label="重试" variant="secondary" size="sm" className="no-drag" onClick={() => void loadSystemFonts()} />
                    )}
                  </div>
                  <FontPairSetting
                    label="桌面歌词"
                    idPrefix="settings-desktop-lyrics-font"
                    westernValue={desktopLyricsFont}
                    cjkValue={desktopLyricsFontCjk}
                    fonts={systemFonts}
                    loading={fontsLoading}
                    westernDefaultLabel={`跟随界面：${inheritedWesternFont}`}
                    cjkDefaultLabel={`跟随界面：${inheritedCjkFont}`}
                    onWesternChange={(value) => updateFx({ desktopLyricsFontFamily: value })}
                    onCjkChange={(value) => updateFx({ desktopLyricsFontFamilyCjk: value })}
                  />
                  <FontPairSetting
                    label="普通歌词"
                    idPrefix="settings-lyrics-font"
                    westernValue={lyricsFontFamily}
                    cjkValue={lyricsFontFamilyCjk}
                    fonts={systemFonts}
                    loading={fontsLoading}
                    westernDefaultLabel={`跟随界面：${inheritedWesternFont}`}
                    cjkDefaultLabel={`跟随界面：${inheritedCjkFont}`}
                    onWesternChange={setLyricsFontFamily}
                    onCjkChange={setLyricsFontFamilyCjk}
                  />

                </section>
                <div id="settings-detail-lyrics-source" className={styles.detailSection}><AmllLyricsSettings /></div>

              </div>
            </section>}
            {mountStage >= 5 && <section id="settings-section-cache" className={styles.settingsSection} aria-labelledby="settings-heading-cache">
              <SectionHeading section={SETTINGS_TABS[3]} />
              <div className={`${styles.settingsGrid} ${styles.storageGrid}`}>
                <section id="settings-detail-downloads" className={`${styles.group} ${styles.storageShared}`}>
                  <h3 className={styles.groupTitle}>
                    歌曲下载
                    <InfoButton label="歌曲下载" text="下载的歌曲保存为下载目录中的文件，列在“我的库 → 已下载”。更改目录只影响之后的下载，已有文件保留。" />
                  </h3>
                  <div data-setting-row className={`${styles.row} ${styles.pathRow}`}>
                    <span className={styles.rowLabel}>下载目录</span>
                    <span className={`${styles.rowValue} ${styles.pathValue}`} title={downloadDir}>{downloadDir || '在下载队列中选择'}</span>
                    <Button label="管理下载" variant="secondary" size="sm" className="no-drag" onClick={() => useTaskCenterStore.getState().show('download')} />
                  </div>
                </section>
                <section id="settings-detail-player-cache" className={`${styles.group} ${styles.storageShared}`}>
                  <h3 className={styles.groupTitle}>
                    播放缓存
                    <InfoButton label="播放缓存" text="播放时自动保存音频，下次起播更快、断网也可能直接播放；满了会自动清理较久未用的部分。清理或更改位置不影响已下载的歌曲。" />
                  </h3>
                  <div data-setting-row className={styles.row}>
                    <span className={styles.rowLabel}>已用空间</span>
                    <span className={styles.rowValue}>{audioCache ? formatCacheSize(audioCache.bytes) : '—'}</span>
                    <Button label="清理缓存" variant="secondary" size="sm" className="no-drag" isLoading={clearingCache}
                      isDisabled={clearingCache || !(audioCache?.temporaryFiles || audioCache?.unmanagedFiles)} onClick={() => void handleClearAudioCache()} />
                  </div>
                  <div data-setting-row className={styles.row}>
                    <span className={styles.rowLabel}>空间上限</span>
                    <SettingsSegmented label="缓存空间上限" value={cacheConfig ? cacheConfig.limitBytes / 1024 ** 3 : null}
                      options={CACHE_LIMIT_PRESETS_GB.map((gb) => ({ value: gb, label: `${gb} GB` }))}
                      onChange={(gb) => void postCacheConfig({ limitBytes: gb * 1024 ** 3 })} />
                  </div>
                  <div data-setting-row className={`${styles.row} ${styles.pathRow}`}>
                    <span className={styles.rowLabel}>缓存位置</span>
                    <span className={`${styles.rowValue} ${styles.pathValue}`} title={cacheConfig?.dir}>
                      {cacheConfig?.dir ?? '—'}
                    </span>
                    {!!window.desktop?.selectDirectory && (
                      <Button label="更改" variant="secondary" size="sm" className="no-drag" isDisabled={!cacheConfig} onClick={() => void handlePickCacheDir()} />
                    )}
                    {cacheConfig && cacheConfig.dir !== cacheConfig.defaultDir && (
                      <Button label="恢复默认" variant="ghost" size="sm" className="no-drag" onClick={() => void postCacheConfig({ dir: '' })} />
                    )}
                  </div>
                </section>
              </div>
            </section>}
            {mountStage >= SETTINGS_FULL_STAGE && <>
            <section id="settings-section-network" className={styles.settingsSection} aria-labelledby="settings-heading-network">
              <SectionHeading section={SETTINGS_TABS[4]} />
              <div className={`${styles.settingsGrid} ${styles.storageGrid}`}>
                <ProxySettings />
              </div>
            </section>
            <section id="settings-section-shortcuts" className={styles.settingsSection} aria-labelledby="settings-heading-shortcuts">
              <SectionHeading section={SETTINGS_TABS[5]} />
              <ShortcutSettings />
            </section>
            <section id="settings-section-about" className={styles.settingsSection} aria-labelledby="settings-heading-about">
              <SectionHeading section={SETTINGS_TABS[6]} />
              <div className={styles.settingsGrid}>
                <section className={styles.group}>
                  <h3 className={styles.groupTitle}>版本与更新</h3>
                  <div data-setting-row className={styles.row}>
                    <span className={styles.rowLabel}>Simple Music</span>
                    <span className={styles.rowValue}>v{currentVersion}</span>
                  </div>
                  <div data-setting-row className={styles.row}>
                    <span className={styles.rowLabel}>{updateStatusText}</span>
                    <span className={styles.rowActions}>
                    {updateInfo?.updateAvailable && (
                      <Button label="更新内容" variant="ghost" size="sm" className="no-drag" onClick={() => useUpdateStore.getState().openNotes('preview')} />
                    )}
                    {ready ? (
                      <Button label="重启并安装" variant="primary" size="sm" className="no-drag" isLoading={installing} isDisabled={installing} onClick={() => void installUpdate()} />
                    ) : downloading ? (
                      <span className={styles.rowValue}>{job?.progress ?? 0}%</span>
                    ) : updateInfo?.updateAvailable ? (
                      supportsInAppUpdate() ? (
                        <Button label="下载更新" variant="primary" size="sm" className="no-drag" onClick={() => void startDownload()} />
                      ) : (
                        <Button label="前往下载" variant="primary" size="sm" className="no-drag" href={updateInfo.release.htmlUrl} target="_blank" rel="noopener noreferrer" />
                      )
                    ) : (
                      <Button label="检查更新" variant="primary" size="sm" className="no-drag" isLoading={checking} isDisabled={checking} onClick={() => void checkForUpdate()} />
                    )}
                    </span>
                  </div>
                  <div data-setting-row className={styles.row}>
                    <span className={styles.rowLabel}>更新日志</span>
                    <Button label="查看" variant="ghost" size="sm" className="no-drag" aria-label="查看更新日志" onClick={() => useNavigationStore.getState().navigateTo('release-history')} />
                  </div>
                  <div data-setting-row className={styles.row}>
                    <span className={styles.rowLabel}>开源项目</span>
                    <a
                      className={`${styles.aboutLink} no-drag`}
                      href="https://github.com/Yyyangshenghao/simple-music"
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label="在浏览器中打开 GitHub 项目主页"
                      title="GitHub 项目主页"
                    >
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 0 0-.94-2.61c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 20 4.77 5.07 5.07 0 0 0 19.91 1S18.73.65 16 2.48a13.38 13.38 0 0 0-7 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77a5.44 5.44 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 0 0 9 18.13V22" />
                      </svg>
                    </a>
                  </div>
                </section>
              </div>
            </section>
            </>}
          </div>
        </div>
      </div>
    </div>
  )
}
