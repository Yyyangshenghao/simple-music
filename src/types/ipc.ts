import type { KaraokeModelId } from './karaoke'
import type { CustomBackgroundMedia, Track, WordLyricLine } from './domain'
export type { ProbeCommand, ProbeHostCommand, ProbeSnapshot, ProbeReport, ProbeControlApi, ProbeHostApi } from './playback-probe'

// IPC 类型契约：渲染层 ↔ 主进程。所有面向主窗口的通道都必须在此声明。
// overlay 窗口的内部通道（见底部 OverlayChannels/OverlayEvents）不属于主契约。

export type PlaybackRequest =
  | { type: 'connect'; storage: Record<string, string> }
  | { type: 'action'; store: string; action: string; args: unknown[]; requestId?: string }
  | { type: 'observe'; visible: boolean; spectrum?: boolean }
  | { type: 'cancel'; requestId: string }

export interface PlaybackHostCommand {
  id: string
  request: PlaybackRequest
}

export interface PlaybackHostReply {
  value?: unknown
  error?: string
}

/** 播放宿主发给 K 歌分离进程的指令；release 由主进程处理（结束分离进程）。 */
export type KaraokeHelperRequest =
  | { type: 'separate'; id: string; model: KaraokeModelId; key: string; src: string }
  | { type: 'cancel'; id: string }
  | { type: 'release' }

/** 分离进程回报给播放宿主的任务事件。 */
export type KaraokeHelperEvent =
  | { type: 'progress'; id: string; phase: 'model' | 'preparing' | 'decoding' | 'separating' | 'saving'; progress: number }
  | { type: 'done'; id: string; url: string }
  | { type: 'error'; id: string; message: string; aborted?: boolean }

export interface DisplayBounds {
  x: number
  y: number
  width: number
  height: number
}

/** 主进程 getWindowState 的完整形态（渲染层 window store 取其子集）。 */
export interface WindowState {
  isMaximized: boolean
  isNativeFullScreen: boolean
  isHtmlFullScreen: boolean
  isWindowFullScreen: boolean
  isFullScreen: boolean
  isMinimized: boolean
  isVisible: boolean
  isFocused: boolean
  isPrimaryDisplay: boolean
  hasDisplayOnLeft: boolean
  hasDisplayOnRight: boolean
  displayBounds: DisplayBounds | null
}

export interface OkResult {
  ok: boolean
  error?: string
  canceled?: boolean
  message?: string
}

/** macOS 上次后台原地替换的结果，启动后取一次即清除；code 为 OK 或替换脚本的失败码 */
export interface LastUpdateInstall {
  ok: boolean
  code: string
  from: string
  to: string
  at: number
}

/** 游戏模式只在当前运行期间生效，不覆盖外观和快捷键偏好。 */
export interface GameModeState {
  enabled: boolean
}

export type WindowCloseBehavior = 'ask' | 'tray' | 'quit'

export interface WindowCloseState {
  behavior: WindowCloseBehavior
  promptId: number | null
}

export interface WindowCloseChoice {
  promptId: number
  action: 'tray' | 'quit' | 'cancel'
  remember: boolean
}

export interface TrayPlaybackState {
  title: string
  artist: string
  playing: boolean
  hasTrack: boolean
  canSkip: boolean
  volume: number
  desktopLyrics: boolean
  /** 右键点击托盘弹出小播放器、左键打开主窗口；关闭时沿用原生菜单。 */
  trayPlayer?: boolean
  /** 以下字段只供托盘小播放器展示，变化时不重建原生菜单。 */
  coverUrl?: string
  /** 封面主色 hex。 */
  accent?: string
  /** 主题色原始取色 hex（设置里的主题色），空串表示单色不染。 */
  inkTint?: string
  /** 文字染色系数：0 不染 / 1 轻染 / 2 明显。 */
  inkTintK?: number
  /** 进度快照（秒），播放中由弹窗按 positionAt 自行推算。 */
  position?: number
  /** 快照时刻（Date.now()）。 */
  positionAt?: number
  /** 播放倍速；按 positionAt 推算进度时必须乘上。 */
  rate?: number
  /** 总时长（秒）。 */
  duration?: number
  /** 刷歌精彩片段区间（秒），没有片段时为 0。 */
  clipStart?: number
  clipEnd?: number
  /** 刷歌已转为听全曲。 */
  clipFull?: boolean
  /** 刷歌换歌途中，进度条暂不接受拖动。 */
  seekLocked?: boolean
  /** 当前曲目可红心（音源支持且已登录）。 */
  likeable?: boolean
  liked?: boolean
  /** 界面风格，小播放器的播放键随之换样式，与播放栏一致。 */
  surfaceStyle?: 'plain' | 'frosted' | 'liquid'
  /** 「滑杆手感」开关，缺省为开启。 */
  sliderMotion?: boolean
  /** 游戏模式状态，由主进程补充给小播放器，渲染层无需上报。 */
  gameMode?: boolean
  /** 灵动岛开关；开启时主进程显示刘海窗口（游戏模式同样显示）。 */
  notch?: boolean
  /** 迷你播放条开关，供托盘菜单与小播放器显示勾选状态。 */
  miniPlayer?: boolean
  /** 刘海外观，拍平成基础类型，托盘状态逐字段比对去重。 */
  notchLyrics?: NotchLyricsPosition
  notchLyricWidth?: number
  notchSpectrum?: boolean
}

/** 收起态刘海里歌词放在哪一侧；off 只是收起态不显示，展开面板仍显示两句。 */
export type NotchLyricsPosition = 'right' | 'left' | 'off'

export interface NotchAppearance {
  lyrics: NotchLyricsPosition
  /** 收起态歌词区宽度（DIP）。 */
  lyricWidth: number
  /** 是否显示跳动的频谱条。 */
  spectrum: boolean
}

/** 灵动岛歌词：只在当前曲目歌词已就绪时带正文，空串表示没有可显示的歌词。 */
export interface NotchLyricsPayload {
  trackKey: string | null
  lineIndex: number
  line: string
  nextLine: string
  /** 本句时长（毫秒），长句在窄翅膀里按进度横向滚动。 */
  lineDurationMs: number
  wordLine?: WordLyricLine
  /** 本句已播放毫秒数快照（含歌词偏移），刘海按收到时刻外推。 */
  clock: { elapsedMs: number; playing: boolean; rate: number }
}

/** 刘海窗口布局：notch 贴合实体刘海，island 为无刘海屏幕顶部的浮岛。 */
export interface NotchLayout {
  mode: 'notch' | 'island'
  /** 刘海模式为实体刘海尺寸；浮岛模式为收起态胶囊尺寸（DIP）。 */
  notchWidth: number
  notchHeight: number
}

/** 登录窗口返回的 cookie 头（由渲染层转发给 server 的 /api/login/cookie）。 */
/** 应用内扫码登录的一次轮询结果；confirmed 时附带与网页登录窗同格式的 Cookie。 */
export interface QrLoginPoll {
  status: 'waiting' | 'scanned' | 'expired' | 'confirmed' | 'failed'
  image?: string
  cookie?: string
  message?: string
}

export interface LoginResult {
  ok: boolean
  cookie?: string
  reused?: boolean
  partial?: boolean
  cancelled?: boolean
  message?: string
  error?: string
}

/** 桌面歌词 payload：已知控制字段 + 渲染层自定义内容字段。 */
export interface LyricsPayload {
  /** 当前曲目与正文行序号，供双行歌词识别连续换句；占位行序号为 -1。 */
  trackKey?: string | null
  lineIndex?: number
  lineMode?: 'single' | 'double'
  /** 跟随主窗口「歌词换句动画」：关闭时双行换句不做上滑滚动。 */
  lineMotion?: boolean
  autoWidth?: boolean
  size?: number
  fontFamily?: string
  fontFamilyCjk?: string
  color?: string
  roma?: string
  nextLine?: string
  wordLine?: WordLyricLine
  wordClock?: { elapsedMs: number; playing: boolean; rate: number }
  backgroundOpacity?: number
  backgroundStyle?: 'dark' | 'frosted'
  /** 主进程创建局部原生背景后的能力标记，非用户偏好。 */
  nativeGlass?: boolean
  enabled?: boolean
  y?: number
  opacity?: number
  clickThrough?: boolean
  /** 主进程计算的锁定悬停解锁提示，非持久设置。 */
  unlockVisible?: boolean
  [key: string]: unknown
}

/** 壁纸 payload：已知控制字段 + 视觉参数。 */
export interface WallpaperPayload {
  enabled?: boolean
  [key: string]: unknown
}

/** 迷你播放条外观：全部由主窗口设置页调节，随 payload 下发给 overlay。 */
export interface MiniPlayerAppearance {
  /** 底板不透明度 0.15–1。 */
  opacity: number
  /** 背景模糊半径 px，0–36。 */
  blur: number
  /** 色调：深色 / 浅色 / 跟随封面主色。 */
  tint: 'dark' | 'light' | 'cover'
  /** 底边细进度条。 */
  showProgress: boolean
  /** 展开态（宽度足够时）显示当前歌词行。 */
  showLyrics: boolean
}

/** 迷你播放条 payload：当前曲目展示字段（enable/disable 走独立通道，不混进这里）。 */
export interface MiniPlayerPayload {
  /** 收藏时使用展示中的曲目快照，避免切歌后误收藏下一首。 */
  track?: Track | null
  trackTitle?: string
  artistName?: string
  coverUrl?: string
  playing?: boolean
  /** 当前播放进度（秒）。 */
  position?: number
  /** 曲目总时长（秒）。 */
  duration?: number
  /** 刷歌精彩片段区间（秒），没有片段时为 0。 */
  clipStart?: number
  clipEnd?: number
  /** 刷歌已转为听全曲。 */
  clipFull?: boolean
  /** 刷歌换歌途中，进度条暂不接受拖动。 */
  seekLocked?: boolean
  /** 音量 0–1。 */
  volume?: number
  /** 当前歌词行，无歌词为空串。 */
  lyricLine?: string
  /** 封面主色 hex，tint='cover' 时用作底色。 */
  accent?: string
  /** 主题色原始取色 hex，空串表示单色不染。 */
  inkTint?: string
  /** 文字染色系数：0 不染 / 1 轻染 / 2 明显。 */
  inkTintK?: number
  appearance?: MiniPlayerAppearance
  /** 界面风格，决定滑条是否用流体玻璃透镜。 */
  surfaceStyle?: 'plain' | 'frosted' | 'liquid'
  /** 「滑杆手感」开关，缺省为开启。 */
  sliderMotion?: boolean
  /** 迷你窗口内返回完整窗口的应用内快捷键；空串表示停用或由全局键处理。 */
  returnShortcut?: string
}

export interface HotkeyBinding {
  action: string
  accelerator: string
}

export interface HotkeyConfiguration {
  bindings: HotkeyBinding[]
  recording: boolean
  settingsAccelerator?: string
}

export interface HotkeyConflict {
  sourceName: string
  sourceIcon: string
  reason: string
}

export interface HotkeyOutcome {
  action: string
  accelerator: string
  ok: boolean
  conflict?: HotkeyConflict
}

export interface HotkeyResult {
  ok: boolean
  results: HotkeyOutcome[]
  menuAccelerators?: string[]
}

export interface ExportPayload {
  defaultName?: string
  text?: string
  data?: unknown
}

export interface FileResult {
  ok: boolean
  filePath?: string
  canceled?: boolean
  error?: string
}

export interface BackgroundImportResult {
  ok: boolean
  media?: CustomBackgroundMedia
  canceled?: boolean
  error?: string
}

export interface ImportResult {
  ok: boolean
  filePath?: string
  text?: string
  canceled?: boolean
  error?: string
}

export interface SystemFontFamily {
  /** 传给 CSS font-family 的稳定字体族名。 */
  family: string
  /** 字体自身或系统提供的简体中文名称。 */
  localizedName?: string
}

/** 字体族里的一个字面：name 是 PostScript 名或全名，可直接写进 CSS local()。 */
export interface SystemFontFace {
  name: string
  weight: number
  italic: boolean
}

export interface SystemFontResult {
  ok: boolean
  fonts: SystemFontFamily[]
  error?: string
}

// ---------- 主窗口契约 ----------
export interface IpcChannels {
  'playback:request': { req: PlaybackRequest; res: unknown }
  'playback:reply': { req: { id: string; result: PlaybackHostReply }; res: void }
  'playback:publish': { req: unknown; res: void }
  'playback:listening-flushed': { req: string; res: void }
  'game-mode:get-state': { req: void; res: GameModeState }
  'game-mode:set-state': { req: GameModeState; res: GameModeState }
  'tray:update-playback': { req: TrayPlaybackState; res: OkResult }
  /** 单向 send：播放运行时向刘海窗口推送频谱。 */
  'notch:spectrum': { req: number[]; res: void }
  /** 单向 send：播放运行时向刘海窗口推送当前歌词与时钟快照。 */
  'notch:lyrics': { req: NotchLyricsPayload; res: void }
  'window:show': { req: void; res: void }
  'window:minimize': { req: void; res: void }
  'window:toggle-fullscreen': { req: void; res: void }
  'window:exit-fullscreen-windowed': { req: void; res: void }
  'window:get-state': { req: void; res: WindowState }
  'window:close': { req: void; res: void }
  'window:get-close-state': { req: void; res: WindowCloseState }
  'window:set-close-behavior': { req: WindowCloseBehavior; res: WindowCloseState }
  'window:resolve-close': { req: WindowCloseChoice; res: WindowCloseState }

  'login:netease-open': { req: void; res: LoginResult }
  'login:netease-clear': { req: void; res: OkResult }
  'login:qq-open': { req: void; res: LoginResult }
  'login:qq-clear': { req: void; res: OkResult }
  'login:netease-qr-start': { req: void; res: QrLoginPoll }
  'login:netease-qr-poll': { req: void; res: QrLoginPoll }
  'login:netease-qr-cancel': { req: void; res: OkResult }

  'lyrics:set-enabled': { req: { enabled: boolean; payload?: LyricsPayload }; res: OkResult }
  'lyrics:update': { req: LyricsPayload; res: OkResult }
  'lyrics:set-lock': { req: { locked: boolean }; res: OkResult }
  'lyrics:move-by': { req: { dx: number; dy: number }; res: OkResult }

  'wallpaper:set-enabled': { req: { enabled: boolean; payload?: WallpaperPayload }; res: OkResult }
  'wallpaper:update': { req: WallpaperPayload; res: OkResult }

  'miniplayer:set-enabled': { req: { enabled: boolean; width?: number }; res: OkResult }
  'miniplayer:update': { req: MiniPlayerPayload; res: OkResult }

  'hotkeys:configure': { req: HotkeyConfiguration; res: HotkeyResult }

  'file:export-json': { req: ExportPayload; res: FileResult }
  'file:import-json': { req: void; res: ImportResult }
  'file:select-directory': { req: { title?: string; defaultPath?: string }; res: FileResult }
  'file:open-directory': { req: { path: string }; res: OkResult }
  'file:reveal-local-track': { req: { id: string }; res: OkResult }
  'background:import': { req: void; res: BackgroundImportResult }
  'background:remove': { req: { id: string }; res: OkResult }

  'system:list-fonts': { req: void; res: SystemFontResult }

  'app:restart': { req: void; res: OkResult }
  'app:install-update': { req: { filePath: string; version?: string }; res: OkResult }
  'app:last-update-install': { req: void; res: LastUpdateInstall | null }
}

export interface IpcEvents {
  'playback:command': PlaybackHostCommand
  'playback:snapshot': unknown
  'playback:flush-listening': string
  'game-mode:state-changed': GameModeState
  'window:state-changed': WindowState
  'window:close-state-changed': WindowCloseState
  'lyrics:lock-state-changed': { locked: boolean }
  'lyrics:size-changed': { size: number }
  'lyrics:enabled-state-changed': { enabled: boolean; requested?: boolean }
  'hotkey:triggered': { action: string; source?: 'menu' }
  'miniplayer:control': { action: string; value?: number }
  /** overlay 侧拖拽改宽后回传，主窗口负责持久化。 */
  'miniplayer:width-changed': { width: number }
  'miniplayer:add-to-playlist': Track
}

// ---------- overlay 窗口内部通道（不属于主契约） ----------
export interface HotBounds {
  left: number
  top: number
  right: number
  bottom: number
}

export interface OverlayChannels {
  'overlay:lyrics-set-dragging': { req: { dragging: boolean }; res: OkResult }
  'overlay:lyrics-set-pointer-capture': { req: { active: boolean }; res: OkResult }
  'overlay:lyrics-set-hot-bounds': { req: HotBounds; res: OkResult }
  'overlay:lyrics-set-control-bounds': { req: HotBounds & { hover?: HotBounds; contentWidth?: number }; res: OkResult }
  'overlay:lyrics-set-lock': { req: { locked: boolean }; res: OkResult }
  'overlay:lyrics-move-by': { req: { dx: number; dy: number }; res: OkResult }
  'overlay:lyrics-resize': { req: { width: number; height: number; anchor?: 'top-left' }; res: OkResult }
  'overlay:lyrics-close': { req: void; res: OkResult }
  'overlay:miniplayer-move-by': { req: { dx: number; dy: number }; res: OkResult }
  'overlay:miniplayer-resize-by': { req: { dx: number }; res: OkResult }
  'overlay:miniplayer-set-popover': { req: { open: boolean }; res: OkResult }
  'overlay:miniplayer-control': { req: { action: string; value?: number }; res: OkResult }
  'overlay:miniplayer-close': { req: void; res: OkResult }
  'overlay:miniplayer-focus-main': { req: void; res: OkResult }
  'overlay:miniplayer-add-to-playlist': { req: Track; res: OkResult }
  'overlay:tray-player-control': { req: { action: string; value?: number }; res: OkResult }
  'overlay:tray-player-open-main': { req: void; res: OkResult }
  'overlay:tray-player-hide': { req: void; res: OkResult }
  'overlay:notch-control': { req: { action: string; value?: number }; res: OkResult }
  'overlay:notch-open-main': { req: void; res: OkResult }
  'overlay:notch-set-hit-bounds': { req: HotBounds | null; res: OkResult }
}

export interface OverlayEvents {
  'overlay:lyrics-state': LyricsPayload
  'overlay:wallpaper-state': WallpaperPayload
  'overlay:miniplayer-state': MiniPlayerPayload
  'overlay:tray-player-state': TrayPlaybackState
  /** 每次弹出时发送，用于重放入场动效。 */
  'overlay:tray-player-shown': { placement: 'below' | 'above' }
  'overlay:notch-state': TrayPlaybackState
  'overlay:notch-layout': NotchLayout
  /** 光标进出刘海热区，由主进程轮询判定。 */
  'overlay:notch-hover': boolean
  /** 0–1 的若干段频谱，约 20fps。 */
  'overlay:notch-spectrum': number[]
  'overlay:notch-lyrics': NotchLyricsPayload
}
