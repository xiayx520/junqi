import { useEffect, useState } from 'react'

// 与样式中的移动端断点保持一致：窄屏或手机横屏都使用移动布局
const MOBILE_QUERY = '(max-width: 900px)'

const matchMobile = () =>
  typeof window !== 'undefined' && window.matchMedia(MOBILE_QUERY).matches

export function useIsMobile(): boolean {
  const [mobile, setMobile] = useState(matchMobile)

  useEffect(() => {
    const media = window.matchMedia(MOBILE_QUERY)
    const update = () => setMobile(media.matches)
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])

  return mobile
}
