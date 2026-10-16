import { isViewportAnchored } from '@joycostudio/metri'
import { findStickyAncestor } from './dynamic-canvas'

export interface Anchoring {
  /** Laid out against the viewport through position: fixed; never moves with page scroll. */
  fixed: boolean
  /** Nearest sticky ancestor-or-self, unless the element is fixed (sticky does not contain fixed descendants). */
  sticky: HTMLElement | null
}

/** Pick one tracking strategy per element; every observation source must agree on it. */
export function resolveAnchoring(el: HTMLElement): Anchoring {
  const fixed = isViewportAnchored(el)
  return { fixed, sticky: fixed ? null : findStickyAncestor(el) }
}
