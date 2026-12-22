import type { Transition, Variants } from 'motion/react'

/** 快速回弹弹簧：按钮按压、小控件。 */
export const springSnappy: Transition = { type: 'spring', stiffness: 480, damping: 30, mass: 0.7 }

/** springGentle 的原始参数（供 useSpring 等需要 SpringOptions 的 API 使用）。 */
export const gentleSpringValues = { stiffness: 220, damping: 26, mass: 1 }

/** 柔和弹簧：卡片上浮、面板入场。 */
export const springGentle: Transition = { type: 'spring', ...gentleSpringValues }

/** Q 弹弹簧：低阻尼、带明显过冲回弹,用于「从无到有蹦出来」的诞生类动画(如画布相似歌手节点弹出)。 */
export const springBouncy: Transition = { type: 'spring', stiffness: 420, damping: 15, mass: 0.9 }

/** 弹簧勾选（参考 React Bits Spring Check）：填充和勾线共用进度，过冲时边框轻微鼓起。 */
export const springCheckTransition: Transition = { type: 'spring', visualDuration: 0.2, bounce: 0.55 }
export const springCheckSwell = 0.35

/** 按压反馈（配 whileTap）。 */
export const tapScale = { scale: 0.94 }

/** 页面往返短转场，避免缩放与栏目入场叠加。 */
export const pageTransition: Transition = { duration: 0.18, ease: 'easeOut' }

/** 图标切换快速淡入淡出（AnimatePresence 内的小图标 crossfade，如播放/暂停、音量档位）。 */
export const iconSwap: Transition = { duration: 0.1, ease: 'easeOut' }

/** 普通歌词页淡入淡出，背景在淡入完成后才可停帧。 */
export const LYRICS_PANEL_FADE_MS = 420

/** 桌面双行歌词顺序换句：整行向上滚动，使用浏览器原生动画。 */
export const desktopLyricsScrollTiming: KeyframeAnimationOptions = { duration: 320, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }

/** 横排松手停靠：有限惯性后平顺减速，避免弹回。 */
export const railSettleTiming = { duration: 320, ease: (progress: number) => 1 - Math.pow(1 - progress, 4) }

/** 入场：淡入上移（配 initial="hidden" animate="visible"）。 */
export const fadeRise: Variants = {
  hidden: { opacity: 0, y: 14 },
  visible: { opacity: 1, y: 0 }
}

/** 专辑封面连续移动并放大，使用高阻尼避免落位后弹跳。 */
export const albumCoverTransition: Transition = { type: 'spring', stiffness: 170, damping: 28, mass: 1 }

/** 返回列表时封面快速收回，避免弹簧收尾拖慢返回反馈。 */
export const coverReturnTransition: Transition = { type: 'tween', duration: 0.24, ease: [0.22, 1, 0.36, 1] }

/** 流体玻璃分段指示器：低阻尼带少量过冲，落位时像液滴撞停后回弹。 */
export const liquidPillSpring = { stiffness: 380, damping: 22, mass: 0.8 }

/** 流体拖拽指示器的两条边：前沿紧跟指针、后沿用 liquidPillSpring 追上，移动中先拉长再收拢。 */
export const liquidDragLead = { stiffness: 620, damping: 38, mass: 0.6 }

/** 流体玻璃指示器浮起成透镜 / 落回的弹簧。 */
export const liquidLiftSpring = { stiffness: 520, damping: 30, mass: 0.6 }

/** 透镜局部牵拉：握持时的轻微不对称，以及达到最大形变的指针偏移（px）。 */
export const liquidLensGrip = { x: 0.35, y: 0.2, travel: 40 }

/** 红心点亮心跳：先收缩成小点、再过冲回弹（参考 React Bits PulseHeart）；times 中段即收缩最低点。 */
export const heartBeatTransition = { duration: 0.56, times: [0, 0.4, 1], ease: ['easeOut', 'backOut'] } satisfies Transition

/** 心跳收缩到最低点时的缩放；填充在此刻切换，粒子由此迸出。 */
export const heartBeatMinScale = 0.3

/** 红心粒子迸散：从心跳最低点起外扩并淡出。 */
export const heartBurstTransition: Transition = {
  duration: 0.42,
  delay: heartBeatTransition.duration * heartBeatTransition.times[1],
  ease: 'easeOut'
}

/** 尾迹滑块（参考 React Bits WakeSlider）：填充头追随数值的临界阻尼弹簧，约 0.3s 落位。 */
export const wakeHeadSpring = { stiffness: 946, damping: 61.5, mass: 1 }

/** 尾迹滑块：对填充头速度再做一次平滑，波峰随拖动快慢起落而不抖。 */
export const wakeSpeedSpring = { stiffness: 400, damping: 50, mass: 1 }

/** 队列拖动排序（参考 React Bits Shredder）：浮起卡片向指针指数逼近的速率（1/秒），越大越跟手。 */
export const queueDragFollow = 30

/** 队列拖动：浮起时放大倍率与最大倾斜角（度），倾斜随横向速度变化。 */
export const queueDragLift = { scale: 1.03, maxTilt: 6 }

/** 队列碎纸：纸条依次落下并淡出，相邻纸条错开 stagger 秒。 */
export const queueShredStrip = { duration: 0.62, stagger: 0.035, ease: [0.4, 0, 1, 1] } as const

/** 悬停提示首次出现（参考 React Bits WarmTooltip）：由略小、略糊上浮弹出。 */
export const tooltipPop = { duration: 0.16, ease: [0.23, 1, 0.32, 1], scale: 0.94, blur: 4, rise: 4 } as const

/** 悬停提示已出现时移到相邻按钮：气泡滑过去并伸缩宽度，文字按移动方向错位淡换。 */
export const tooltipGlide: Transition = { type: 'spring', duration: 0.32, bounce: 0.1 }
export const tooltipSwap: Transition = { duration: 0.14, ease: [0.23, 1, 0.32, 1] }

/** 队列重排补间（FLIP）：设为下一首、移除后各行从原位滑到新位置。 */
export const queueRowFlipTiming: KeyframeAnimationOptions = { duration: 280, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }

/** 队列移除：该行向左滑出并淡出，结束后其余行再补位。 */
/** 浮层长出与收回：圆从按钮中心鼓起再展开成面板，收回时反向并缩回中心 */
export const popoverSprout = {
  grow: { duration: 420, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
  retract: { duration: 300, easing: 'cubic-bezier(0.4, 0, 1, 1)' },
} satisfies Record<string, KeyframeAnimationOptions>

/**
 * 歌词设置齿轮：点开时齿轮逆时针拧开、浮层绕齿轮旋入；收起时反向拧紧。
 * 齿轮转角与时长须与 LyricsPanel.module.css 的 .railPopAnchor 齿轮规则一致（8 齿，90° 为两齿）。
 */
export const gearPopoverTwist = {
  open: { duration: 0.28, ease: [0.22, 1, 0.36, 1] },
  close: { duration: 0.2, ease: [0.4, 0, 1, 1] },
  turn: 18,
  scale: 0.35,
} as const

/** 任务面板从入口展开；退场更快，快速重开时可从当前形态反向。 */
export const taskPopoverMotion = {
  enter: { duration: 0.28, ease: [0.16, 1, 0.3, 1] },
  exit: { duration: 0.18, ease: [0.4, 0, 1, 1] },
  row: { duration: 0.2, ease: [0.22, 1, 0.36, 1] },
} satisfies Record<string, Transition>

/** 队列入口只做短距离侧移；过阻尼让搜索框平稳让位，不回弹越界。 */
export const taskEntrySpring = { stiffness: 340, damping: 36, mass: 0.9 }

export const queueRowRemoveTiming: KeyframeAnimationOptions = { duration: 180, easing: 'cubic-bezier(0.4, 0, 1, 1)' }

/** 设为下一首：落位后整行氛围色闪一下。 */
export const queueRowFlashTiming: KeyframeAnimationOptions = { duration: 900, easing: 'ease-out' }

/** 流体玻璃滑条：按住时圆钮鼓成宽透镜的弹簧（参照 bilalgursen/liquid-glass 的 press：ω=16、ζ=0.6）。 */
export const sliderLensSpring = { stiffness: 256, damping: 19.2, mass: 1 }
/** 透镜横移拉伸：达到 speed（px/s）时拉到最长，纵向同步压扁。 */
export const sliderLensStretch = { max: 0.22, speed: 900 }

/** 挤压开关（参考 React Bits SquishSwitch）：滑块切换的弹簧，略带过冲。 */
export const switchSlideSpring = { stiffness: 170, damping: 21.5, mass: 0.9, restDelta: 0.001, restSpeed: 0.01 }

/** 挤压开关：对滑块速度做平滑，横移越快越拉长压扁。 */
export const switchFlowSpring = { stiffness: 320, damping: 40, mass: 0.6 }

/** 挤压开关：悬停 / 按住时滑块微鼓的弹簧与幅度。 */
export const switchSwellSpring = { stiffness: 520, damping: 34, mass: 0.6 }
/** lens：流体玻璃风格下按住时滑块鼓成透镜的放大倍数（参照 iOS 26 开关）。 */
export const switchSwell = { hover: 1.06, press: 0.92, lens: 1.5 }

/** 拖拽数值框（参考 React Bits ScrubField）：拖出范围松手后弹回边界。 */
export const scrubFieldReturn: Transition = { type: 'spring', duration: 0.3, bounce: 0 }

/**
 * 果冻单选（参考 React Bits JellyRadio）：选中项鼓起、把两侧邻居挤开，未选项微缩。
 * swell 选中放大比例，barge 额外挤开像素，shrink 未选缩小比例，stagger 每隔一项的延迟毫秒，
 * stiffness 基础刚度，bounce 回弹量，jelly 横纵向错拍的程度。
 */
export const jellyRadio = { swell: 0.16, barge: 5, shrink: 0.04, jelly: 1, bounce: 0.25, stagger: 22, stiffness: 580 }

/** Glide Select：浮层从触发器一角展开，高亮随后在选项之间滑动。 */
export const glideSelectMotion = {
  open: 180,
  close: 120,
  glide: 220,
  ease: 'cubic-bezier(0.23, 1, 0.32, 1)'
} as const

/** 流体玻璃下拉：浮层从触发器的外框长成面板、收回时缩进触发器；grow 为略带过冲的弹簧采样。 */
export const glassSelectMotion = {
  open: 240,
  close: 140,
  grow: 'linear(0, 0.048, 0.159, 0.3, 0.446, 0.582, 0.7, 0.797, 0.873, 0.93, 0.97, 0.997, 1.013, 1.022, 1.025, 1.025, 1.023, 1.019, 1.015, 1.012, 1)'
} as const

/** 流体玻璃菜单与面板：从触发按钮的外框长成面板、收回时缩回按钮；面板比下拉大，过冲收小。 */
export const glassPanelMotion = {
  open: 240,
  close: 140,
  grow: 'linear(0, 0.047, 0.156, 0.291, 0.43, 0.559, 0.672, 0.765, 0.838, 0.895, 0.936, 0.966, 0.986, 0.998, 1.006, 1.01, 1.011, 1.011, 1.01, 1.008, 1)',
  shrink: 'cubic-bezier(0.4, 0, 0.2, 1)',
  /** 触发点小于此边长（如右键光标）时按此大小起步。 */
  seed: 24
} as const

/** 流体玻璃选中块：横移途中拉长压扁、落位轻微回弹；slide 供不走 Motion 的分段控件使用。 */
export const glassSegmentMotion = {
  duration: 260,
  slide: 'linear(0, 0.048, 0.16, 0.3, 0.444, 0.578, 0.694, 0.79, 0.865, 0.921, 0.961, 0.988, 1.005, 1.015, 1.019, 1.02, 1.019, 1.016, 1.014, 1.011, 1)',
  scaleX: [1, 1.14, 0.98, 1],
  scaleY: [1, 0.88, 1.03, 1],
  times: [0, 0.3, 0.7, 1]
}

/** 滑条透镜浮起与缩回的 CSS 曲线（与 sliderLensSpring 同参数采样），交给合成器播放。 */
export const sliderLensRise = { duration: 340, ease: 'linear(0, 0.033, 0.118, 0.234, 0.366, 0.501, 0.63, 0.746, 0.846, 0.927, 0.991, 1.037, 1.068, 1.086, 1.094, 1.094, 1.088, 1.078, 1.066, 1.053, 1)' } as const
