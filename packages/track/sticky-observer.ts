import type { ViewportRect } from './dynamic-canvas'

/** Shared top-sticky measurement; prediction only influences canvas placement. */
export function observeStickyBounds(
  sticky: HTMLElement,
  options: {
    scrollGetter: () => number
    prediction?: () => number
    onBounds?: (rect: ViewportRect) => void
    onChange?: (pinned: boolean) => void
    onRequest?: (pinned: boolean, anticipating: boolean) => void
  }
) {
  let cssTop = parseFloat(getComputedStyle(sticky).top)
  let lastScroll: number | undefined
  let lastActive: boolean | undefined
  let bounds: DOMRect
  let anticipating = false
  const update = (scrollY = options.scrollGetter(), force = false) => {
    if (force || scrollY !== lastScroll) {
      lastScroll = scrollY
      bounds = sticky.getBoundingClientRect()
      options.onBounds?.(bounds)
    }
    const active = Math.abs(bounds.top - cssTop) < 1
    const delta = options.prediction?.() ?? 0
    const distance = bounds.top - cssTop
    const lead = Math.min(Math.abs(delta), 128) + (anticipating ? 2 : 0)
    anticipating = false
    if (!active && distance * delta > 0 && Math.abs(distance) <= lead && sticky.parentElement) {
      const parent = sticky.parentElement.getBoundingClientRect()
      anticipating = parent.top - delta <= cssTop && parent.bottom - delta >= cssTop + bounds.height
    }
    options.onRequest?.(active, anticipating)
    if (active !== lastActive) {
      lastActive = active
      options.onChange?.(active)
    }
  }
  return {
    update,
    refresh: () => {
      cssTop = parseFloat(getComputedStyle(sticky).top)
      update(options.scrollGetter(), true)
    },
  }
}
