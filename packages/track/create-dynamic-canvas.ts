import { Metri } from '@joycostudio/metri'
import { DynamicCanvas, type DynamicCanvasOptions } from './dynamic-canvas'
import { bindViewportRuler, metriSources } from './metri-adapter'
import type { Projector } from './projector'

export interface CreateDynamicCanvasOptions extends Pick<
  DynamicCanvasOptions,
  'canvas' | 'viewportElement' | 'defaultMode' | 'padding' | 'predictSticky'
> {
  /** Optional initialized custom client; the caller retains ownership. */
  metri?: Metri
}

/** Manage measurements and a fullscreen ruler, releasing both on canvas destruction. */
export function createDynamicCanvas<P extends Projector = Projector>({
  metri,
  viewportElement,
  ...options
}: CreateDynamicCanvasOptions = {}): DynamicCanvas<P> {
  const ownsMetri = !metri
  metri ??= new Metri()
  let dc: DynamicCanvas<P> | undefined
  try {
    if (ownsMetri) metri.init()
    dc = new DynamicCanvas<P>({ ...metriSources(metri), ...options, metri })
    bindViewportRuler(dc, viewportElement)
  } catch (error) {
    dc?.destroy()
    if (ownsMetri) metri.dispose()
    throw error
  }
  if (ownsMetri) dc.on('destroy', () => metri.dispose())
  return dc
}
