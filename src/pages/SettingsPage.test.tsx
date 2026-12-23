import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSettingsStore, CONTROL_MOTION_KEYS, controlMotionFlags } from '../stores/settings'
import { useVisualStore } from '../stores/visual'
import { useUpdateStore } from '../stores/update'
import { useProviderStore } from '../stores/providers'
import { useWindowCloseStore } from '../stores/window-close'
import { DEFAULT_WALLPAPER_SCENE, useBackgroundStore } from '../stores/background'
import { version } from '../../package.json'
import { SettingsPage } from './SettingsPage'

vi.mock('../stores/window-close', async (importOriginal) => {
  const original = await importOriginal<typeof import('../stores/window-close')>()
  const store = original.useWindowCloseStore
  return { ...original, useWindowCloseStore: Object.assign(
    (selector: (state: ReturnType<typeof store.getState>) => unknown) => selector(store.getState()),
    store
  ) }
})

vi.mock('../stores/background', async (importOriginal) => {
  const original = await importOriginal<typeof import('../stores/background')>()
  const store = original.useBackgroundStore
  return { ...original, useBackgroundStore: Object.assign(
    (selector?: (state: ReturnType<typeof store.getState>) => unknown) => selector ? selector(store.getState()) : store.getState(),
    store
  ) }
})
vi.mock('../stores/settings', async (importOriginal) => {
  const original = await importOriginal<typeof import('../stores/settings')>()
  const store = original.useSettingsStore
  return { ...original, useSettingsStore: Object.assign(
    (selector: (state: ReturnType<typeof store.getState>) => unknown) => selector(store.getState()),
    store
  ) }
})
vi.mock('../stores/visual', async (importOriginal) => {
  const original = await importOriginal<typeof import('../stores/visual')>()
  const store = original.useVisualStore
  return { ...original, useVisualStore: Object.assign(
    (selector: (state: ReturnType<typeof store.getState>) => unknown) => selector(store.getState()),
    store
  ) }
})
vi.mock('../components/ui/SystemFontPicker', () => ({
  SystemFontPicker: (props: { value: string; ariaLabel: string }) => <button aria-label={props.ariaLabel}>{props.value || '跟随界面'}</button>
}))
vi.mock('../stores/update', async (importOriginal) => {
  const original = await importOriginal<typeof import('../stores/update')>()
  const store = original.useUpdateStore
  return { ...original, useUpdateStore: Object.assign(
    (selector: (state: ReturnType<typeof store.getState>) => unknown) => selector(store.getState()),
    store
  ) }
})
vi.mock('../stores/providers', async (importOriginal) => {
  const original = await importOriginal<typeof import('../stores/providers')>()
  const store = original.useProviderStore
  return { ...original, useProviderStore: Object.assign(
    (selector: (state: ReturnType<typeof store.getState>) => unknown) => selector(store.getState()),
    store
  ) }
})
vi.mock('../components/Settings/DesktopLyricsSettings', () => ({ DesktopLyricsSettings: () => <section>桌面歌词显示设置</section> }))
vi.mock('../components/Settings/AppleMusicSettings', () => ({ AppleMusicSettings: () => null, AppleMusicAccountInfo: () => null, AppleMusicRegionSelect: () => null }))
vi.mock('../components/Settings/ShortcutSettings', () => ({ ShortcutSettings: () => null }))
// 说明里的示意只在悬停时挂载，静态渲染时直接展开，校验每个开关接对了示意。
vi.mock('../components/ui/InfoButton', () => ({
  InfoButton: ({ label, text, preview }: { label: string; text: string; preview?: React.ReactNode }) => (
    <span data-settings-info><button type="button" aria-label={`${label}说明`}>i</button><span role="tooltip">{preview}{text}</span></span>
  ),
}))

const initialSettings = useSettingsStore.getState()
const initialVisual = useVisualStore.getState()
const initialUpdate = useUpdateStore.getState()
const initialProviders = useProviderStore.getState()
const initialWindowClose = useWindowCloseStore.getState()
const initialBackground = useBackgroundStore.getState()

beforeEach(() => {
  vi.stubGlobal('window', { desktop: { platform: 'darwin' }, addEventListener: vi.fn(), removeEventListener: vi.fn() })
  useVisualStore.setState((state) => ({ fx: { ...state.fx, desktopLyricsFontFamily: 'Helvetica Neue', desktopLyricsFontFamilyCjk: 'Songti SC' } }))
})
afterEach(() => {
  useSettingsStore.setState(initialSettings, true)
  useVisualStore.setState(initialVisual, true)
  useUpdateStore.setState(initialUpdate, true)
  useProviderStore.setState(initialProviders, true)
  useWindowCloseStore.setState(initialWindowClose, true)
  useBackgroundStore.setState(initialBackground, true)
  vi.unstubAllGlobals()
})

describe('音源账户入口', () => {
  it('所有音源都有齿轮，只有已启用且可用的音源可以设置', () => {
    useProviderStore.setState({ byId: {
      netease: { enabled: true, auth: 'authenticated' },
      qq: { enabled: false, auth: 'authenticated' },
      apple: { enabled: true, auth: 'authenticated', playbackAvailable: false },
      kugou: { enabled: true, auth: 'authenticated' },
      qishui: { enabled: false, auth: 'anonymous' },
      bilibili: { enabled: true, auth: 'anonymous' },
    } })
    const html = renderToStaticMarkup(<SettingsPage />)
    for (const label of ['网易云设置', '酷狗音乐设置', '哔哩哔哩设置']) expect(html).toMatch(new RegExp(`<button(?![^>]*disabled)[^>]*aria-label="${label}"`))
    for (const label of ['QQ音乐设置', 'Apple Music设置', '汽水音乐设置']) expect(html).toMatch(new RegExp(`<button[^>]*disabled[^>]*aria-label="${label}"`))
  })

  it('已登录账户提供退出入口，停用后仍可退出；未登录账户提供登录入口', () => {
    useProviderStore.setState({ byId: {
      netease: { enabled: true, auth: 'authenticated', profile: { nickname: '云音乐用户', avatar: '' } },
      qq: { enabled: false, auth: 'authenticated', profile: { nickname: 'QQ用户', avatar: '' } },
      apple: { enabled: false, auth: 'anonymous' }, qishui: { enabled: false, auth: 'anonymous' }, kugou: { enabled: false, auth: 'authenticated' }, bilibili: { enabled: false, auth: 'anonymous' },
    } })
    const html = renderToStaticMarkup(<SettingsPage />)
    expect(html).toMatch(/<button(?![^>]*disabled)[^>]*aria-label="退出登录网易云"/)
    expect(html).toMatch(/<button(?![^>]*disabled)[^>]*aria-label="退出登录QQ音乐"/)
    expect(html).toContain('云音乐用户')
    expect(html).toContain('QQ用户')
    expect(html).toContain('aria-label="停用网易云"')
    expect(html).toContain('aria-label="启用QQ音乐"')
    useProviderStore.getState().setAccountState('qq', 'anonymous')
    const loggedOut = renderToStaticMarkup(<SettingsPage />)
    expect(loggedOut).toContain('aria-label="登录QQ音乐"')
    expect(loggedOut).not.toContain('aria-label="退出登录QQ音乐"')
    expect(loggedOut).not.toContain('QQ用户')
  })
})

describe('播放顺序中的参与平台', () => {
  it('播放不可用的平台不出现在起播规则和排序列表中', () => {
    useProviderStore.setState({
      playbackOrder: ['netease', 'qq'], preferOriginSource: false,
      byId: {
        netease: { enabled: true, auth: 'authenticated', playbackAvailable: false },
        qq: { enabled: true, auth: 'authenticated', playbackAvailable: true },
        apple: { enabled: false, auth: 'anonymous' }, qishui: { enabled: false, auth: 'anonymous' }, kugou: { enabled: false, auth: 'authenticated' }, bilibili: { enabled: false, auth: 'anonymous' },
      },
    })
    const html = renderToStaticMarkup(<SettingsPage />)
    const currentRule = html.slice(html.indexOf('你的联网设置'), html.indexOf('两种方式'))
    expect(currentRule).toContain('QQ音乐')
    expect(currentRule).not.toContain('网易云')
    expect(html).not.toContain('拖动网易云调整顺序')
    expect(html).not.toContain('role="radiogroup" aria-label="起播方式"')
  })
})

describe('缓存与下载的清理边界', () => {
  it('缓存区域不提供同时删除下载歌曲的清空入口', () => {
    const html = renderToStaticMarkup(<SettingsPage />)
    const storage = html.slice(html.indexOf('<section id="settings-section-cache"'), html.indexOf('<section id="settings-section-shortcuts"'))
    expect(storage).not.toContain('清空全部')
    expect(storage).toContain('清理缓存')
    // 只有「下载」与「缓存」两个概念，不再出现离线音乐、自动缓存或按类型删除
    expect(storage).not.toContain('离线音乐')
    expect(storage).not.toContain('自动缓存')
    expect(storage).not.toContain('删除未识别文件')
    expect(storage).toContain('管理下载')
    expect(storage).toContain('更改目录只影响之后的下载，已有文件保留')
    expect(storage).toContain('清理或更改位置不影响已下载的歌曲')
  })
})

describe('关于应用的更新日志', () => {
  it('未检查更新时使用应用版本，只显示日志按钮而不铺开版本记录', () => {
    useUpdateStore.setState({ info: null, checking: false })
    const html = renderToStaticMarkup(<SettingsPage />)
    const about = html.slice(html.indexOf('<section id="settings-section-about"'))
    expect(about).toContain(`v${version}`)
    expect(about).toContain('尚未检查')
    expect(about).toContain('检查更新')
    expect(about).toContain('更新日志')
    expect(about).toMatch(/<button[^>]*aria-label="查看更新日志"[^>]*>(?:<[^>]*>)*查看</)
    expect(about).not.toContain('<details')
    expect(about).not.toContain('v2.0.0')
  })

  it.each([true, false])('检查更新状态为 %s 时日志入口保持可用', (checking) => {
    useUpdateStore.setState({ checking, info: {
      configured: true, preview: false, updateAvailable: true,
      currentVersion: version, latestVersion: '2.3.1',
      release: { tagName: 'v2.3.1', version: '2.3.1', name: 'Simple Music', htmlUrl: '', downloadUrl: '', summary: '', notes: [] },
    } })
    const html = renderToStaticMarkup(<SettingsPage />)
    const about = html.slice(html.indexOf('<section id="settings-section-about"'))
    expect(about).toContain(checking ? '检查中…' : '发现新版本 v2.3.1')
    expect(about).toContain('下载更新')
    expect(about).toMatch(/<button[^>]*aria-label="查看更新日志"[^>]*>(?:<[^>]*>)*查看</)
    expect(about).not.toContain('<details')
  })

  it('Linux 不提供应用内安装，改为打开 Release 页手动下载', () => {
    window.desktop.platform = 'linux'
    useUpdateStore.setState({ checking: false, info: {
      configured: true, preview: false, updateAvailable: true,
      currentVersion: version, latestVersion: '2.7.0',
      release: {
        tagName: 'v2.7.0', version: '2.7.0', name: 'Simple Music', summary: '', notes: [],
        htmlUrl: 'https://github.com/Yyyangshenghao/simple-music/releases/tag/v2.7.0', downloadUrl: '',
      },
    } })
    const html = renderToStaticMarkup(<SettingsPage />)
    const about = html.slice(html.indexOf('<section id="settings-section-about"'))
    expect(about).toContain('发现新版本 v2.7.0')
    expect(about).not.toContain('下载更新')
    expect(about).toMatch(/<a[^>]*href="https:\/\/github\.com\/Yyyangshenghao\/simple-music\/releases\/tag\/v2\.7\.0"[^>]*>(?:<[^>]*>)*前往下载</)
  })
})

function lyricsMarkup(): string {
  const html = renderToStaticMarkup(<SettingsPage />)
  return html.slice(html.indexOf('<section id="settings-section-lyrics"'), html.indexOf('<section id="settings-section-cache"'))
}

function visualMarkup(): string {
  const html = renderToStaticMarkup(<SettingsPage />)
  return html.slice(html.indexOf('<section id="settings-section-visual"'), html.indexOf('<section id="settings-section-lyrics"'))
}

describe('Windows/Linux 关闭方式设置', () => {
  it.each(['win32', 'linux', 'darwin'])('%s 的关闭窗口目录与实际分组一致', (platform) => {
    window.desktop.platform = platform as typeof window.desktop.platform
    const html = renderToStaticMarkup(<SettingsPage />)
    const navigation = html.slice(html.indexOf('<nav id="settings-navigation"'), html.indexOf('</nav>'))
    const target = 'settings-detail-window-close'
    if (platform === 'win32' || platform === 'linux') {
      expect(navigation).toMatch(new RegExp(`<button[^>]*aria-controls="${target}"[^>]*>关闭窗口</button>`))
      expect(html.match(new RegExp(`id="${target}"`, 'g'))).toHaveLength(1)
      expect(navigation.indexOf(`aria-controls="${target}"`)).toBeLessThan(navigation.indexOf('aria-controls="settings-detail-appearance"'))
    } else {
      expect(navigation).not.toContain(`aria-controls="${target}"`)
      expect(html).not.toContain(`id="${target}"`)
    }
  })

  it('macOS 不展示关闭方式，Windows/Linux 加载完成后展示当前选择', () => {
    expect(visualMarkup()).not.toContain('关闭窗口方式')
    for (const platform of ['win32', 'linux'] as const) {
      window.desktop.platform = platform
      useWindowCloseStore.setState({ behavior: 'tray', initialized: true })
      const html = visualMarkup()
      expect(html).toContain('关闭窗口方式')
      expect(html).toMatch(/<button[^>]*aria-checked="true"[^>]*>(?:<[^>]*>)*最小化到托盘</)
      expect(html).toContain('每次询问')
      expect(html).toContain('退出应用')
    }
  })

  it('读取未完成和保存期间禁用选项，读取失败提供重试', () => {
    window.desktop.platform = 'win32'
    expect(visualMarkup()).toContain('正在读取关闭方式…')
    expect(visualMarkup()).toMatch(/<button[^>]*aria-disabled="true"[^>]*>(?:<[^>]*>)*每次询问</)
    useWindowCloseStore.setState({ initialized: true, pending: true })
    expect(visualMarkup()).toMatch(/<button[^>]*aria-disabled="true"[^>]*>(?:<[^>]*>)*每次询问</)
    useWindowCloseStore.setState({ pending: false, error: '无法读取关闭方式，请重试。' })
    expect(visualMarkup()).toContain('重新读取')
  })
})

function effectSwitch(html: string, label: string): string {
  const button = html.match(new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`))?.[0]
  expect(button).toBeDefined()
  return button!
}

describe('动效设置的实际生效状态', () => {
  it('没有总开关；四项界面动效全关时，其它开关仍可独立切换且不显示暂停原因', () => {
    useSettingsStore.getState().setPerformance({ pageTransitionMotion: false, ...controlMotionFlags(false), smoothScrollMotion: false, lyricsLineMotion: false })
    const html = renderToStaticMarkup(<SettingsPage />)
    expect(html).not.toContain('减少动态效果')
    for (const label of ['页面转场', '控件动效', '平滑滚动', '歌词换句动画']) {
      expect(effectSwitch(html, label)).toContain('aria-checked="false"')
      expect(effectSwitch(html, label)).not.toContain('disabled=')
    }
    for (const label of ['文字逐字显现', '歌词逐字高亮', '流体背景', '卡片倾斜', '音频辉光']) {
      expect(effectSwitch(html, label)).not.toContain('disabled=')
      expect(effectSwitch(html, label)).toContain('aria-checked="true"')
    }
    expect(html).not.toContain('已随减少动态效果暂停')
    expect(html).not.toContain('已随系统暂停')
  })
  it('控件动效总开关在任一子项开启时亮起，部分开启时提示数量，全关时关闭', () => {
    const items = ['按压回弹', '悬停浮起', '开关与选项', '标签指示条', '滑杆手感', '拖拽手感', '图标小动画']
    let html = visualMarkup()
    const detail = html.slice(html.indexOf('id="settings-control-motion-detail"'))
    for (const label of items) expect(effectSwitch(detail, label)).toContain('aria-checked="true"')
    for (const key of CONTROL_MOTION_KEYS) expect(detail).toContain(`data-effect="${key}"`)
    expect(effectSwitch(html, '控件动效')).toContain('role="switch"')
    expect(effectSwitch(html, '控件动效')).toContain('aria-checked="true"')
    expect(effectSwitch(html, '控件动效')).not.toContain('aria-describedby=')
    useSettingsStore.getState().setPerformance({ dragMotion: false, iconMotion: false })
    html = visualMarkup()
    expect(effectSwitch(html, '控件动效')).toContain('aria-checked="true"')
    expect(effectSwitch(html, '控件动效')).toContain('aria-describedby="settings-control-motion-status"')
    expect(html).toContain('已开启 7/9 项')
    expect(effectSwitch(html, '按压回弹')).not.toContain('disabled=')
    useSettingsStore.getState().setPerformance(controlMotionFlags(true))
    expect(visualMarkup()).not.toContain('已开启')
    useSettingsStore.getState().setPerformance({ ...controlMotionFlags(false), toggleMotion: true })
    html = visualMarkup()
    expect(effectSwitch(html, '控件动效')).toContain('aria-checked="true"')
    expect(html).toContain('已开启 1/9 项')
    useSettingsStore.getState().setPerformance(controlMotionFlags(false))
    html = visualMarkup()
    expect(effectSwitch(html, '控件动效')).toContain('aria-checked="false"')
    expect(effectSwitch(html, '控件动效')).not.toContain('aria-describedby=')
    expect(html).not.toContain('已开启')
  })
  it('动效合为一张卡片，背景流动开关归应用背景，界面风格归主题', () => {
    const html = visualMarkup()
    for (const title of ['可读性', '背景氛围', '交互反馈', '播放视觉', '单项动效']) {
      expect(html).not.toMatch(new RegExp(`<h3[^>]*>${title}`))
    }
    const motion = html.slice(html.indexOf('id="settings-detail-motion"'), html.indexOf('id="settings-detail-game"'))
    for (const label of ['页面转场', '控件动效', '平滑滚动', '文字逐字显现', '卡片倾斜', '卡片跟手光斑', '标题流光', '音频辉光']) expect(effectSwitch(motion, label)).toBeDefined()
    expect(motion).not.toContain('aria-label="歌词逐字高亮"')
    const lyricsDisplay = lyricsMarkup()
    expect(effectSwitch(lyricsDisplay.slice(lyricsDisplay.indexOf('id="settings-detail-lyrics-display"')), '歌词逐字高亮')).toBeDefined()
    expect(lyricsDisplay).toContain('data-effect="lyricsWordMotion"')
    expect(effectSwitch(lyricsDisplay, '歌词换句动画')).toBeDefined()
    expect(lyricsDisplay).toContain('data-effect="lyricsLineMotion"')
    const background = html.slice(html.indexOf('id="settings-detail-background"'), html.indexOf('id="settings-detail-interface-font"'))
    expect(effectSwitch(background, '流体背景')).toBeDefined()
    expect(effectSwitch(background, '背景鼠标跟随')).toBeDefined()
    for (const effect of ['pageTransitionMotion', 'smoothScrollMotion', 'textRevealMotion', 'cardTiltEffect', 'cardSpotlightEffect', 'gradientTextMotion', 'audioGlowEffect']) {
      expect(motion).toContain(`data-effect="${effect}"`)
    }
    for (const effect of ['bgFluidMotion', 'bgPointerMotion']) expect(background).toContain(`data-effect="${effect}"`)
    const appearance = html.slice(html.indexOf('id="settings-detail-appearance"'), html.indexOf('id="settings-detail-background"'))
    expect(appearance).toContain('aria-label="界面风格"')
    expect(appearance).not.toContain('减少透明度')
    expect(html).not.toContain('点击火花')
    expect(html).toContain('保留按钮与卡片的基本悬停、按压反馈。')
    expect(html.indexOf('游戏模式')).toBeGreaterThan(html.indexOf('音频辉光'))
  })

  it('边缘渐隐放在动效分组内，不受动效预设影响，也不改变预设匹配', () => {
    useSettingsStore.getState().setPerformance({ edgeFadeEffect: false })
    useSettingsStore.getState().applyPerformancePreset('standard')
    const html = visualMarkup()
    expect(useSettingsStore.getState().performance.edgeFadeEffect).toBe(false)
    expect(html).toMatch(/<button[^>]*aria-checked="true"[^>]*>(?:<[^>]*>)*标准</)
    const motion = html.slice(html.indexOf('id="settings-detail-motion"'), html.indexOf('id="settings-detail-game"'))
    expect(effectSwitch(motion, '边缘渐隐')).toContain('aria-checked="false"')
    expect(motion).toContain('data-effect="edgeFadeEffect"')
    useSettingsStore.getState().setPerformance({ edgeFadeEffect: true })
  })

  it('关闭流体背景只暂停鼠标跟随，保留跟随偏好供重新开启时恢复', () => {
    useSettingsStore.setState((state) => ({ performance: { ...state.performance, bgFluidMotion: false, bgPointerMotion: true } }))
    const html = visualMarkup()
    expect(effectSwitch(html, '背景鼠标跟随')).toContain('disabled=""')
    expect(effectSwitch(html, '背景鼠标跟随')).toContain('aria-checked="true"')
    expect(html).toContain('开启流体背景后生效')
    useSettingsStore.setState((state) => ({ performance: { ...state.performance, bgFluidMotion: true } }))
    expect(effectSwitch(visualMarkup(), '背景鼠标跟随')).not.toContain('disabled=')
    expect(useSettingsStore.getState().performance.bgPointerMotion).toBe(true)
  })

  it('界面风格不改变装饰预设匹配，也不暂停流体背景', () => {
    useSettingsStore.getState().applyPerformancePreset('standard')
    useSettingsStore.setState((state) => ({ surfaceStyle: 'plain', performance: { ...state.performance, bgFluidMotion: true } }))
    const html = visualMarkup()
    expect(html).toMatch(/<button[^>]*aria-checked="true"[^>]*>(?:<[^>]*>)*标准</)
    expect(effectSwitch(html, '流体背景')).not.toContain('disabled=')
    useSettingsStore.setState({ surfaceStyle: 'frosted' })
  })

  it('节能档禁用背景流体和音频辉光，但不影响卡片开关', () => {
    useVisualStore.setState({ performanceMode: 'eco' })
    const html = visualMarkup()
    expect(effectSwitch(html, '流体背景')).toContain('disabled=""')
    expect(effectSwitch(html, '背景鼠标跟随')).toContain('disabled=""')
    expect(effectSwitch(html, '卡片跟手光斑')).not.toContain('disabled=')
    expect(effectSwitch(html, '音频辉光')).toContain('disabled=""')
    expect(effectSwitch(html, '卡片倾斜')).not.toContain('disabled=')
    expect(html).toContain('当前为节能档，背景流体与音频辉光暂不生效；原设置已保留。')
  })

  it('预设展示选择状态、各档范围与独立的 3D 歌词说明', () => {
    const html = visualMarkup()
    expect(html).toMatch(/<button[^>]*aria-checked="true"[^>]*>(?:<[^>]*>)*标准</)
    expect(html).toMatch(/<button[^>]*aria-checked="false"[^>]*>(?:<[^>]*>)*简单模式</)
    expect(html).toContain('极简模式关闭全部动效，包括歌词显示里的两项')
    expect(html).toContain('不会互相压制')
    expect(html).toContain('界面风格不受影响')
  })
})

describe('场景壁纸渲染设置', () => {
  it('只在选中场景壁纸时显示，帧率/画质/脚本状态与控制一致', () => {
    useBackgroundStore.setState({
      kind: 'wallpaper',
      wallpaper: { id: '123456', title: '月球', type: 'scene', hasPreview: true },
      wallpaperScene: { ...DEFAULT_WALLPAPER_SCENE, fps: 60, quality: 'detailed', scripts: false, audio: true, pointer: false },
    })
    const html = renderToStaticMarkup(<SettingsPage />)
    // 壁纸库默认折叠，进入设置页不读取目录、不渲染预览网格。
    expect(html).toContain('更换壁纸')
    expect(html).not.toContain('aria-label="搜索壁纸"')
    expect(html).not.toContain('/api/wallpaper-engine/preview')
    expect(html).toContain('aria-label="场景壁纸帧率"')
    expect(html).toContain('aria-label="场景壁纸画质"')
    expect(html).toContain('aria-label="场景脚本"')
    // 着色器也能消费频谱，关掉脚本不应连累「跟随音乐」。
    const musicSwitch = effectSwitch(html, '跟随音乐')
    expect(musicSwitch).not.toContain('disabled=')
    expect(musicSwitch).toContain('aria-checked="true"')
    expect(html).not.toContain('关闭场景脚本后不生效')
    expect(html).toMatch(/<button[^>]*aria-checked="true"[^>]*>(?:<[^>]*>)*60</)
    expect(html).toMatch(/<button[^>]*aria-checked="true"[^>]*>(?:<[^>]*>)*精细</)

    useBackgroundStore.setState({
      kind: 'wallpaper',
      wallpaper: { id: '123456', title: '视频', type: 'video', hasPreview: true },
    })
    const video = renderToStaticMarkup(<SettingsPage />)
    expect(video).not.toContain('aria-label="场景壁纸帧率"')
    expect(video).toContain('视频壁纸会持续占用 GPU')
  })

  it('未选择壁纸时在移除按钮的位置提供选择入口，不提前挂载壁纸库', () => {
    useBackgroundStore.setState({ kind: 'wallpaper', wallpaper: null })
    const html = renderToStaticMarkup(<SettingsPage />)
    expect(html).toContain('选择壁纸')
    expect(html).not.toContain('aria-label="搜索壁纸"')
    expect(html).not.toContain('重新扫描')
  })
})

describe('背景失焦暂停', () => {
  it('流体、视频与壁纸视图提供开关，默认开启且跟随存档', () => {
    let html = renderToStaticMarkup(<SettingsPage />)
    expect(effectSwitch(html, '失焦时暂停')).toContain('aria-checked="true"')

    useBackgroundStore.getState().update({ pauseOnBlur: false })
    html = renderToStaticMarkup(<SettingsPage />)
    expect(effectSwitch(html, '失焦时暂停')).toContain('aria-checked="false"')

    useBackgroundStore.setState({ kind: 'image', image: { id: 'a.png', kind: 'image', name: 'a.png' } })
    expect(renderToStaticMarkup(<SettingsPage />)).not.toContain('aria-label="失焦时暂停"')
  })
})

describe('歌词设置分组', () => {
  it('粒光参数和专用字体统一放在歌词页，设置页不再重复展示', () => {
    const html = lyricsMarkup()
    for (const label of ['粒光设置', '粒光选项', '同屏歌词', '歌词行间距', '粒光歌词中文字体', '启用立体歌词']) {
      expect(html).not.toContain(label)
    }
  })

  it('桌面和普通歌词字体保留在独立卡片', () => {
    const html = lyricsMarkup()
    const [beforeDetails] = html.split('<fieldset')
    expect(beforeDetails).toContain('aria-label="桌面歌词西文字体"')
    expect(beforeDetails).toContain('aria-label="桌面歌词中文字体"')
    expect(beforeDetails).toContain('aria-label="普通歌词西文字体"')
    expect(beforeDetails).not.toContain('粒光歌词中文字体')
    expect(beforeDetails).toContain('Helvetica Neue')
    expect(beforeDetails).toContain('Songti SC')
    const fontCard = beforeDetails.slice(beforeDetails.indexOf('歌词显示'), beforeDetails.indexOf('</section>', beforeDetails.indexOf('歌词显示')))
    expect(fontCard).not.toContain('disabled=""')
    expect(fontCard).not.toContain('aria-expanded=')
  })


})


describe('设置分类导航', () => {
  it('全部分类连续展示，原分类按钮负责收放二级目录', () => {
    const html = renderToStaticMarkup(<SettingsPage />)
    const sections = [...html.matchAll(/<section id="settings-section-([^"]+)"([^>]*)>/g)]
    expect(sections).toHaveLength(7)
    expect(sections.map(section => section[1])).toEqual(['music', 'visual', 'lyrics', 'cache', 'network', 'shortcuts', 'about'])
    expect(sections.find(section => section[1] === 'music')![2]).not.toContain('hidden=')
    expect(sections.some(section => section[2].includes('hidden='))).toBe(false)
    expect(html).not.toContain('收起设置目录')
    expect(html).not.toContain('展开设置目录')
    expect(html).toMatch(/aria-current="page"[^>]*aria-expanded="true"/)
    expect(html).toMatch(/aria-current="page"[^>]*aria-controls="settings-section-music settings-subnav-music"/)
  })

  it('网络与代理分组提供模式、地址、Apple 出口与常驻检测结果', () => {
    const html = renderToStaticMarkup(<SettingsPage />)
    expect(html).toContain('id="settings-section-network"')
    expect(html).toContain('aria-label="代理模式"')
    expect(html).toContain('aria-label="Apple Music 代理"')
    expect(html).toContain('跟随系统')
    expect(html).toContain('跟随默认')
    // 地址行常驻：非自定义模式只禁用不消失，切换模式不改变布局高度
    expect(html).toMatch(/<input[^>]*aria-label="代理地址"[^>]*disabled/)
    expect(html).toMatch(/<input[^>]*aria-label="Apple Music 代理地址"[^>]*disabled/)
    expect(html).toMatch(/<button[^>]*aria-disabled="true"[^>]*>(?:<[^>]*>)*自动检测/)
    // 跟随系统也能检测：按钮可用；未改动时保存禁用
    expect(html).toMatch(/<button(?![^>]*disabled)[^>]*>(?:<[^>]*>)*检测连接/)
    expect(html).toMatch(/<button[^>]*aria-disabled="true"[^>]*>(?:<[^>]*>)*保存/)
    expect(html).toContain('aria-label="连接检测结果"')
    for (const label of ['线路', '网易云音乐', 'QQ 音乐', 'Apple Music']) expect(html).toContain(label)
    // TUN 下应用绕不开代理：标题栏提供代理软件规则引导
    expect(html).toContain('代理软件规则')
    expect(html).toContain('- DOMAIN-SUFFIX,apple.com,DIRECT')
  })

  it('二级入口都指向唯一分组，原有账户和缓存边界保留', () => {
    const html = renderToStaticMarkup(<SettingsPage />)
    for (const id of ['accounts', 'playback', 'appearance', 'background', 'interface-font', 'mini-player', 'motion', 'game',
      'desktop-lyrics', 'lyrics-display', 'lyrics-source', 'downloads', 'player-cache']) {
      expect(html.match(new RegExp(`id="settings-detail-${id}"`, 'g'))).toHaveLength(1)
    }
    expect(html).toContain('aria-controls="settings-detail-accounts"')
    expect(html).toContain('清理或更改位置不影响已下载的歌曲')
    expect(html).not.toContain('粒光设置')
    expect(html).not.toContain('社区模组')
  })
})
