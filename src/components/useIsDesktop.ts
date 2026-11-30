import { useEffect, useState } from 'react'

const QUERY = '(min-width: 768px)'

function matches(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(QUERY).matches
}

/** True at Tailwind's `md` breakpoint and up. False where matchMedia is missing (jsdom). */
export function useIsDesktop(): boolean {
  const [desktop, setDesktop] = useState(matches)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia(QUERY)
    const onChange = () => setDesktop(mq.matches)
    onChange()
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  return desktop
}
