import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

export interface NotchGeometry {
  /** 刘海宽度（DIP）。 */
  width: number
  /** 刘海高度，等于主屏安全区顶边（DIP）。 */
  height: number
}

let objc: ReturnType<typeof bindObjc> | null | undefined

function bindObjc() {
  const koffi = require('koffi') as typeof import('koffi')
  const lib = koffi.load('/usr/lib/libobjc.A.dylib')
  const NSRect = koffi.struct('SimpleMusicNSRect', { x: 'double', y: 'double', width: 'double', height: 'double' })
  const NSEdgeInsets = koffi.struct('SimpleMusicNSEdgeInsets', { top: 'double', left: 'double', bottom: 'double', right: 'double' })
  return {
    getClass: lib.func('objc_getClass', 'void *', ['str']),
    selector: lib.func('sel_registerName', 'void *', ['str']),
    object: lib.func('objc_msgSend', 'void *', ['void *', 'void *']),
    responds: lib.func('objc_msgSend', 'bool', ['void *', 'void *', 'void *']),
    rect: lib.func('objc_msgSend', NSRect, ['void *', 'void *']),
    insets: lib.func('objc_msgSend', NSEdgeInsets, ['void *', 'void *'])
  }
}

/**
 * 读取主屏（菜单栏所在屏）的刘海尺寸；无刘海或无法读取时返回 null。
 * 只支持 Apple 芯片：带刘海的 Mac 都是 arm64，x64 的结构体返回需要 _stret 变体，不处理。
 */
export function readMacNotch(): NotchGeometry | null {
  if (process.platform !== 'darwin' || process.arch !== 'arm64') return null
  // 绑定失败后不再重试（null），避免每次显示器变化都重复报错。
  if (objc === null) return null
  try {
    objc ??= bindObjc()
    const sel = objc.selector
    const screens = objc.object(objc.getClass('NSScreen'), sel('screens'))
    const screen = screens && objc.object(screens, sel('firstObject'))
    if (!screen) return null
    const respondsTo = sel('respondsToSelector:')
    if (!objc.responds(screen, respondsTo, sel('safeAreaInsets'))
      || !objc.responds(screen, respondsTo, sel('auxiliaryTopLeftArea'))) return null
    const top = objc.insets(screen, sel('safeAreaInsets')) as { top: number }
    if (!(top.top > 0)) return null
    const frame = objc.rect(screen, sel('frame')) as { width: number }
    const left = objc.rect(screen, sel('auxiliaryTopLeftArea')) as { width: number }
    const right = objc.rect(screen, sel('auxiliaryTopRightArea')) as { width: number }
    const width = frame.width - left.width - right.width
    if (!(width > 40 && width < 600)) return null
    return { width: Math.round(width), height: Math.round(top.top) }
  } catch (error) {
    objc = null
    console.warn('[notch] 无法读取刘海尺寸', error)
    return null
  }
}
