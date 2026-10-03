import { Metri } from '@joycostudio/metri'
import { DynamicCanvas, type DynamicCanvasOptions } from './dynamic-canvas'
import { bindViewportRuler, metriSources } from './metri-adapter'
import type { Projector } from './projector'

export interface MetriCanvasOptions extends Pick<
  DynamicCanvasOptions,
  'canvas' | 'viewportElement' | 'defaultMode' | 'padding' | 'predictSticky'
> {
  /** Optional initialized custom client; the caller retains ownership. */
  metri?: Metri
}

/** Manage measurements and a fullscreen ruler, releasing both on canvas destruction. */
export function createMetriCanvas<P extends Projector = Projector>({
  metri,
  viewportElement,
  ...options
}: MetriCanvasOptions = {}): DynamicCanvas<P> {
  const ownsMetri = !metri
  metri ??= new Metri()
  if (ownsMetri) metri.init()
  let dc: DynamicCanvas<P>
  try {
    dc = new DynamicCanvas<P>({ ...metriSources(metri), ...options, metri })
  } catch (error) {
    if (ownsMetri) metri.dispose()
    throw error
  }
  if (ownsMetri) dc.on('destroy', () => metri.dispose())
  bindViewportRuler(dc, viewportElement)
  return dc
}
