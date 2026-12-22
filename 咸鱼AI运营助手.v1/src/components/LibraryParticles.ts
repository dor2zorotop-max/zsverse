import { mountImageDustDisintegration } from '../byunie/image-dust-disintegration/ImageDustDisintegrationEngine.js'

export function playImageMotion(image: HTMLImageElement, parent?: HTMLElement) {
  if (!window.ResizeObserver || !window.IntersectionObserver || !window.CanvasRenderingContext2D ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
  const box = image.getBoundingClientRect()
  if (!box.width || !box.height || box.bottom < 0 || box.top > window.innerHeight) return
  const origin = parent?.getBoundingClientRect()
  const layer = document.createElement('div')
  layer.inert = true
  Object.assign(layer.style, {
    position: parent ? 'absolute' : 'fixed',
    top: box.top - (origin?.top ?? 0) + 'px',
    left: box.left - (origin?.left ?? 0) + 'px',
    width: box.width + 'px', height: box.height + 'px', overflow: 'hidden',
    pointerEvents: 'none', zIndex: parent ? '3' : '20000',
  })
  let controller: ReturnType<typeof mountImageDustDisintegration> | undefined
  const cleanup = () => {
    clearTimeout(timer)
    controller?.destroy()
    controller = undefined
    layer.remove()
  }
  // Only guard image decoding. A background tab can pause the animation indefinitely.
  const timer = window.setTimeout(cleanup, 12000)
  try {
    let src = image.currentSrc || image.src
    if (!parent) {
      const snapshot = document.createElement('canvas')
      snapshot.width = Math.ceil(box.width)
      snapshot.height = Math.ceil(box.height)
      snapshot.getContext('2d')!.drawImage(image, 0, 0, snapshot.width, snapshot.height)
      src = snapshot.toDataURL()
    }
    const container = parent ?? document.body
    container.append(layer)
    layer.dataset.imageMotion = parent ? 'reveal' : 'dust'
    controller = mountImageDustDisintegration(layer, {
      src, height: box.height, dissolve: !parent,
      onPhaseChange(phase) {
        clearTimeout(timer)
        if (phase === 'ready' || phase === 'gone') queueMicrotask(cleanup)
      },
    })
    return cleanup
  } catch {
    cleanup()
  }
}

export function dissolveLibraryImage(id: string) {
  const find = (attribute: string) => Array.from(document.querySelectorAll('[' + attribute + ']'))
    .find(element => element.getAttribute(attribute) === id)?.querySelector('img')
  const image = find('data-library-preview') ?? find('data-library-image')
  if (image?.naturalWidth) playImageMotion(image)
}
