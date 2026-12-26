import { useEffect, useState } from 'react'
import { probeCover, recoveredCover } from '../lib/cover-probe'

/** CSS 背景图没有失败事件：旁路探测同一地址，失败时换成备用地址。 */
export function useWorkingCover(src: string): string {
  const [working, setWorking] = useState({ src, url: recoveredCover(src) })
  useEffect(() => {
    if (src) return probeCover(src, url => setWorking({ src, url }))
  }, [src])
  return working.src === src ? working.url : recoveredCover(src)
}
