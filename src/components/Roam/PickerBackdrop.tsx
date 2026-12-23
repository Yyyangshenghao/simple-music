import { useEffect, useRef, type RefObject } from 'react'
import { useBackgroundInactive } from '../../hooks/useBackgroundInactive'
import { useLightTheme } from '../../hooks/useLightTheme'
import { useMotion } from '../../hooks/useMotion'
import { api } from '../../lib/api'
import { extractPalette } from '../../lib/extract-color'
import { sizedImage } from '../../lib/image-size'
import { useAmbientStore, type AmbientPalette } from '../../stores/ambient'
import { useBackgroundStore } from '../../stores/background'
import { useSettingsStore } from '../../stores/settings'
import type { ArtistInfo } from '../../types/domain'
import styles from './PickerBackdrop.module.css'

/** 柔光没有细节，小画布放大铺满即可；再小会在放大后露出网格。 */
const WIDTH = 320
const HEIGHT = 200
const FRAME = 1000 / 20

type Rgb = [number, number, number]

function rgb(hex: string): Rgb {
  const value = parseInt(hex.replace('#', ''), 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}

const palettes = new Map<string, Promise<AmbientPalette | null>>()

function avatarPalette(avatar: string): Promise<AmbientPalette | null> {
  let pending = palettes.get(avatar)
  if (!pending) {
    if (palettes.size > 60) palettes.clear()
    pending = new Promise(resolve => {
      const image = new Image()
      image.crossOrigin = 'anonymous'
      image.onload = () => resolve(extractPalette(image))
      image.onerror = () => { palettes.delete(avatar); resolve(null) }
      image.src = api.coverImage(sizedImage(avatar, 152))
    })
    palettes.set(avatar, pending)
  }
  return pending
}

/** 选歌手界面的氛围光：颜色取自最近选中的三位歌手，没选时跟随当前歌曲；缓慢漂移，随镜头轻微错位。 */
export function PickerBackdrop({ selected, camera }: { selected: ArtistInfo[]; camera: RefObject<{ x: number; y: number }> }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const ambient = useAmbientStore(state => state.palette)
  const pauseOnBlur = useBackgroundStore(state => state.pauseOnBlur)
  const drifting = useSettingsStore(state => state.performance.bgFluidMotion)
  const fading = useMotion('pageTransitionMotion')
  const inactive = useBackgroundInactive(pauseOnBlur)
  const light = useLightTheme()
  const target = useRef<Rgb[]>(ambient.map(rgb))
  const current = useRef<Rgb[]>(ambient.map(rgb))
  const time = useRef(0)
  const wake = useRef<() => void>(() => {})
  const avatars = selected.slice(-3).map(artist => artist.avatar).filter(Boolean).reverse()
  const signature = avatars.join('|')

  useEffect(() => {
    let cancelled = false
    void Promise.all(avatars.map(avatarPalette)).then(results => {
      if (cancelled) return
      const found = results.filter((palette): palette is AmbientPalette => !!palette)
      const colors = found.length === 0 ? ambient
        : [found[0][0], found[1]?.[0] ?? found[0][1], found[2]?.[0] ?? found[0][2]]
      target.current = colors.map(rgb)
      wake.current()
    })
    return () => { cancelled = true }
    // avatars 由 signature 代表。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, ambient])

  useEffect(() => {
    // 直接画在不透明底色上：半透明像素放大后会出现色阶。
    const context = canvasRef.current?.getContext('2d', { alpha: false })
    if (!context) return
    const base = getComputedStyle(document.documentElement).getPropertyValue('--sm-bg-base').trim() || (light ? '#fff' : '#000')
    let timer: ReturnType<typeof setTimeout> | undefined
    let last = performance.now()
    const strength = 0.3

    const draw = () => {
      const t = time.current
      const shiftX = -camera.current.x * 0.025
      const shiftY = -camera.current.y * 0.025
      const spots = [
        [0.3 + Math.sin(t * 0.11) * 0.09, 0.3 + Math.cos(t * 0.09) * 0.1, 0.62],
        [0.76 + Math.cos(t * 0.08) * 0.08, 0.36 + Math.sin(t * 0.12) * 0.11, 0.56],
        [0.52 + Math.sin(t * 0.07 + 2) * 0.13, 0.86 + Math.cos(t * 0.1) * 0.07, 0.6],
      ]
      context.fillStyle = base
      context.fillRect(0, 0, WIDTH, HEIGHT)
      spots.forEach(([x, y, reach], index) => {
        const cx = x * WIDTH + shiftX
        const cy = y * HEIGHT + shiftY
        const color = current.current[index].map(Math.round).join(',')
        const glow = context.createRadialGradient(cx, cy, 0, cx, cy, reach * WIDTH)
        glow.addColorStop(0, `rgba(${color},${strength})`)
        // 近似余弦衰减，中心不结块、边缘没有可见的圆。
        for (const [stop, share] of [[0.25, 0.78], [0.5, 0.4], [0.75, 0.12]]) glow.addColorStop(stop, `rgba(${color},${strength * share})`)
        glow.addColorStop(1, `rgba(${color},0)`)
        context.fillStyle = glow
        context.fillRect(0, 0, WIDTH, HEIGHT)
      })
    }

    const step = () => {
      timer = undefined
      const now = performance.now()
      const seconds = Math.min(0.2, (now - last) / 1000)
      last = now
      if (drifting) time.current += seconds
      const ease = fading ? 1 - Math.exp(-seconds / 0.45) : 1
      let changing = false
      current.current = current.current.map((color, index) => color.map((value, channel) => {
        const goal = target.current[index][channel]
        if (Math.abs(goal - value) < 0.6) return goal
        changing = true
        return value + (goal - value) * ease
      }) as Rgb)
      draw()
      if (!inactive && (drifting || changing)) timer = setTimeout(step, FRAME)
    }
    wake.current = () => { if (!timer) { last = performance.now(); step() } }
    wake.current()
    return () => { clearTimeout(timer); wake.current = () => {} }
  }, [camera, drifting, fading, inactive, light])

  return <canvas ref={canvasRef} className={styles.canvas} width={WIDTH} height={HEIGHT} aria-hidden="true" />
}
