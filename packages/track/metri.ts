import type { Metri } from '@joycostudio/metri'
import { DynamicCanvas, type DynamicCanvasOptions } from './dynamic-canvas'
import { bindViewportRuler, metriSources } from './metri-adapter'
import type { Projector } from './projector'

export interface MetriCanvasOptions extends Pick<
  DynamicCanvasOptions,
  'canvas' | 'viewportElement' | 'defaultMode' | 'padding' | 'predictSticky'
> {
  /** Already initialized; the caller retains ownership. */
  metri: Metri
}

/** Connect Metri and a fullscreen ruler. Destroy the canvas before disposing Metri. */
export function createMetriCanvas<P extends Projector = Projector>({
  metri,
  viewportElement,
  ...options
}: MetriCanvasOptions): DynamicCanvas<P> {
  const dc = new DynamicCanvas<P>({ ...metriSources(metri), ...options, metri })
  bindViewportRuler(dc, viewportElement)
  return dc
}
