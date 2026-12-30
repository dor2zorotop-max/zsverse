import { useLayoutEffect, useRef } from 'react'

export function useWorkspaceMotion(route: string) {
  const surface = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const node = surface.current
    if (!node?.animate || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const animation = node.animate(
      [{ opacity: 0.72, translate: '0 4px' }, { opacity: 1, translate: 'none' }],
      { duration: 190, easing: 'cubic-bezier(.22, 1, .36, 1)' },
    )
    return () => animation.cancel()
  }, [route])

  return surface
}
