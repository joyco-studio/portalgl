import type { Metri, RefreshEventCallback, Tracking } from '@joycostudio/metri'
import type { DynamicCanvas, DynamicCanvasOptions } from './dynamic-canvas'

/** Connect the core controller to Metri without renderer dependencies. */
export function metriSources(
  metri: Metri
): Pick<DynamicCanvasOptions, 'scrollGetter' | 'scrollListener' | 'viewportGetter' | 'viewportListener'> {
  let viewportTracking: Tracking | null = null
  return {
    scrollGetter: () => metri.scroll.scrollY,
    scrollListener: (cb) => {
      metri.on('scroll', cb)
      return () => metri.off('scroll', cb)
    },
    viewportGetter: (el) =>
      el === window
        ? (metri.windowSize ?? { width: 0, height: 0 })
        : (viewportTracking?.bounds ?? { width: 0, height: 0 }),
    viewportListener: (el, cb) => {
      if (el !== window) {
        const tracking = metri.track(el as HTMLElement, cb)
        viewportTracking = tracking
        return () => {
          tracking.dispose()
          viewportTracking = null
        }
      }
      const handler: RefreshEventCallback = ({ target }) => {
        if (target === el) cb()
      }
      metri.on('refresh', handler)
      return () => {
        metri.off('refresh', handler)
      }
    },
  }
}

export function bindViewportRuler(dc: DynamicCanvas, viewportElement?: HTMLElement): void {
  if (viewportElement) {
    dc.setViewportElement(viewportElement)
    return
  }
  const ruler = document.createElement('div')
  ruler.dataset.heimViewport = ''
  ruler.setAttribute('aria-hidden', 'true')
  ruler.inert = true
  Object.assign(ruler.style, {
    position: 'fixed',
    top: '0',
    left: '0',
    width: '100%',
    height: '100lvh',
    visibility: 'hidden',
    pointerEvents: 'none',
  })
  document.body.append(ruler)
  dc.on('destroy', () => ruler.remove())
  try {
    dc.setViewportElement(ruler)
  } catch (error) {
    dc.destroy()
    throw error
  }
}
