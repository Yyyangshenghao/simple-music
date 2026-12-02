import { useId } from 'react'

/**
 * 听歌模式封面插画，与应用图标同一套语言：实色形状偏移在磨砂玻璃后（玻璃内重虚化、外沿露出一角），
 * 精确几何细线（心跳的同心环、漫游的轨道），淡颗粒压住数码感。颜色固定，不随主题切换。
 */
const HEART = 'M150 232 L90 172 A42.4 42.4 0 0 1 150 112 A42.4 42.4 0 0 1 210 172 Z'
const GLASS_HEART = 'translate(196 118) scale(.78) translate(-150 -168)'
const SOLID_HEART = 'translate(218 142) scale(.68) translate(-150 -168)'
const STARS: Array<[number, number, number, number]> = [
  [38, 42, 1.1, .5], [92, 26, .8, .35], [64, 118, .9, .3], [268, 232, 1, .3],
  [140, 62, .8, .4], [280, 40, 1.2, .45], [24, 176, .8, .25], [232, 196, .9, .3],
]

function Shared({ id }: { id: (name: string) => string }) {
  return <>
    <linearGradient id={id('rim')} x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stopColor="#fff" stopOpacity=".62" />
      <stop offset=".55" stopColor="#fff" stopOpacity=".07" />
      <stop offset="1" stopColor="#fff" stopOpacity=".26" />
    </linearGradient>
    <linearGradient id={id('sheen')} x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stopColor="#fff" stopOpacity=".07" />
      <stop offset="1" stopColor="#fff" stopOpacity="0" />
    </linearGradient>
    <filter id={id('edge')} x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="2.2" /></filter>
    <filter id={id('lines')} x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="3" /></filter>
    <filter id={id('frost')} x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="11" /></filter>
    <filter id={id('grain')}>
      <feTurbulence type="fractalNoise" baseFrequency=".85" numOctaves={2} stitchTiles="stitch" />
      <feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 .09 0" />
    </filter>
  </>
}

function HeartbeatArt({ id }: { id: (name: string) => string }) {
  const ref = (name: string) => `url(#${id(name)})`
  return <>
    <defs>
      <Shared id={id} />
      <radialGradient id={id('base')} cx="78%" cy="20%" r="95%">
        <stop offset="0" stopColor="#d8646a" />
        <stop offset=".45" stopColor="#7c2534" />
        <stop offset="1" stopColor="#22080f" />
      </radialGradient>
      <linearGradient id={id('solid')} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#ff9a76" />
        <stop offset="1" stopColor="#e8364f" />
      </linearGradient>
      <clipPath id={id('glass')}><path d={HEART} transform={GLASS_HEART} /></clipPath>
      <mask id={id('outside')}>
        <rect width="300" height="300" fill="#fff" />
        <path d={HEART} transform={GLASS_HEART} fill="#000" />
      </mask>
      <g id={id('rings')} fill="none" stroke="#ffe9de">
        <circle cx="196" cy="118" r="78" strokeOpacity=".18" />
        <circle cx="196" cy="118" r="112" strokeOpacity=".12" />
        <circle cx="196" cy="118" r="148" strokeOpacity=".075" />
        <circle cx="196" cy="118" r="186" strokeOpacity=".045" />
      </g>
      <path id={id('shape')} d={HEART} transform={SOLID_HEART} fill={ref('solid')} />
    </defs>
    <rect width="300" height="300" fill={ref('base')} />
    <use href={`#${id('rings')}`} mask={ref('outside')} />
    <circle cx="117" cy="98" r="3" fill="#ffe9de" fillOpacity=".85" />
    <g mask={ref('outside')}><use href={`#${id('shape')}`} filter={ref('edge')} /></g>
    <g clipPath={ref('glass')}>
      <use href={`#${id('rings')}`} filter={ref('lines')} />
      <use href={`#${id('shape')}`} filter={ref('frost')} />
      <rect width="300" height="300" fill={ref('sheen')} />
    </g>
    <path d={HEART} transform={GLASS_HEART} fill="none" stroke={ref('rim')} strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
    <rect width="300" height="300" filter={ref('grain')} style={{ mixBlendMode: 'overlay' }} />
  </>
}

function RoamArt({ id }: { id: (name: string) => string }) {
  const ref = (name: string) => `url(#${id(name)})`
  return <>
    <defs>
      <Shared id={id} />
      <radialGradient id={id('base')} cx="78%" cy="20%" r="95%">
        <stop offset="0" stopColor="#4f8fc2" />
        <stop offset=".45" stopColor="#1b3a5c" />
        <stop offset="1" stopColor="#070f1b" />
      </radialGradient>
      <linearGradient id={id('solid')} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#7cc0ff" />
        <stop offset="1" stopColor="#1f6fe0" />
      </linearGradient>
      <clipPath id={id('glass')}><circle cx="196" cy="114" r="46" /></clipPath>
      <mask id={id('outside')}>
        <rect width="300" height="300" fill="#fff" />
        <circle cx="196" cy="114" r="46" fill="#000" />
      </mask>
      {/* 内圈轨道靠近观者的下半段从玻璃球前面绕过。 */}
      <clipPath id={id('front')}><rect x="0" y="114" width="300" height="186" transform="rotate(-16 196 114)" /></clipPath>
      <g id={id('orbits')} fill="none" stroke="#e8f2ff" transform="rotate(-16 196 114)">
        <ellipse cx="196" cy="114" rx="96" ry="34" strokeOpacity=".22" />
        <ellipse cx="196" cy="114" rx="138" ry="52" strokeOpacity=".13" />
        <ellipse cx="196" cy="114" rx="182" ry="72" strokeOpacity=".075" />
      </g>
      <circle id={id('shape')} cx="218" cy="136" r="36" fill={ref('solid')} />
    </defs>
    <rect width="300" height="300" fill={ref('base')} />
    <g fill="#e8f2ff">
      {STARS.map(([cx, cy, r, opacity]) => <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={r} fillOpacity={opacity} />)}
    </g>
    <use href={`#${id('orbits')}`} mask={ref('outside')} />
    <circle cx="104" cy="142" r="3" fill="#e8f2ff" fillOpacity=".9" />
    <g mask={ref('outside')}><use href={`#${id('shape')}`} filter={ref('edge')} /></g>
    <g clipPath={ref('glass')}>
      <use href={`#${id('orbits')}`} filter={ref('lines')} />
      <use href={`#${id('shape')}`} filter={ref('frost')} />
      <rect width="300" height="300" fill={ref('sheen')} />
    </g>
    <circle cx="196" cy="114" r="46" fill="none" stroke={ref('rim')} strokeWidth="1.6" />
    <g clipPath={ref('front')}>
      <ellipse cx="196" cy="114" rx="96" ry="34" fill="none" stroke="#e8f2ff" strokeOpacity=".5" transform="rotate(-16 196 114)" />
    </g>
    <rect width="300" height="300" filter={ref('grain')} style={{ mixBlendMode: 'overlay' }} />
  </>
}

export function ListeningModeArt({ mode, className }: { mode: 'heartbeat' | 'roam'; className?: string }) {
  // useId 带冒号等字符，放进 url(#…) 前只留字母数字。
  const prefix = `lm${useId().replace(/[^a-zA-Z0-9]/g, '')}`
  const id = (name: string) => `${prefix}-${name}`
  return <svg className={className} viewBox="0 0 300 300" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    {mode === 'heartbeat' ? <HeartbeatArt id={id} /> : <RoamArt id={id} />}
  </svg>
}
