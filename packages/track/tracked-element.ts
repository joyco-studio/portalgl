import { Metri, type Tracking } from '@joycostudio/metri'
import { TypedEmitter } from './emitter'
import type { DynamicCanvas, ViewportRect } from './dynamic-canvas'
import { resolveAnchoring } from './anchoring'
import { watchLayoutNeighbours } from './layout-watch'
import type { TrackingSource } from './tracking-context'
export type { ViewportRect } from './dynamic-canvas'

export interface TrackedElementState {
  el: HTMLElement | null
  /** Visible for ordinary elements; pinned for sticky elements. Not a culling flag. */
  active: boolean
  stickyKind: boolean
  pinned: boolean
}

export interface TrackedElementOptions {
  id?: string
  element?: HTMLElement
  /** Canvas-independent source for new consumers. */
  source?: TrackingSource
  /** Existing shared-canvas integration. */
  dc?: DynamicCanvas
  metri?: Metri
  /** Reject a new host before releasing the current binding or emitting changes. */
  validateElement?: (element: HTMLElement) => void
}

export type TrackedElementEvents = {
  /** Slow state changed (element, active, stickyKind, pinned). */
  update: TrackedElement
  /** Cached viewport rectangle changed, including scroll and unbinding. */
  bounds: ViewportRect | null
}

let nextId = 0

/** DOM tracker with imperative bounds, independent of React and Three.js. */
export class TrackedElement extends TypedEmitter<TrackedElementEvents> {
  private readonly id: string
  private readonly source: TrackingSource
  private readonly metri: Metri
  private readonly ownsMetri: boolean
  private readonly validateElement?: (element: HTMLElement) => void
  private _rect: ViewportRect | null = null
  private _state: TrackedElementState = { el: null, active: false, stickyKind: false, pinned: false }
  private _destroyed = false
  private tracking: Tracking | null = null
  private offObserve: (() => void) | null = null
  private offGeometry: (() => void) | null = null
  private offDestroy: (() => void) | null = null
  private offFrame: (() => void) | null = null
  private offLayout: (() => void) | null = null
  private scrollAttached = false
  private sticky: HTMLElement | null = null
  /** position: fixed host; Metri caches it in viewport space, so scroll never moves it. */
  private fixed = false
  private stickyOffset = { left: 0, top: 0 }
  private lastScroll: number | undefined

  constructor({ id, element, source, dc, metri, validateElement }: TrackedElementOptions) {
    super()
    this.id = id ?? `heim-${++nextId}`
    if (!source && !dc) throw new Error('Provide a tracking source.')
    this.source = source ?? dc!
    this.ownsMetri = !metri
    this.metri = metri ?? new Metri()
    this.validateElement = validateElement
    this.offDestroy = this.source.on('destroy', () => this.destroy())
    try {
      this.assertAlive()
      if (this.ownsMetri) this.metri.init()
      if (element) this.setElement(element)
    } catch (error) {
      this.destroy()
      throw error
    }
  }

  get rect(): ViewportRect | null {
    return this._rect
  }
  get el(): HTMLElement | null {
    return this._state.el
  }
  get state(): TrackedElementState {
    return this._state
  }
  get destroyed(): boolean {
    return this._destroyed
  }

  /** Bind/rebind a placeholder; null detaches without destroying this tracker. */
  setElement(el: HTMLElement | null): void {
    this.assertAlive()
    if (el === this.el) return
    if (el) this.validateElement?.(el)
    this.detach()
    this.setState({ el, active: false, stickyKind: false, pinned: false })
    if (!el) return
    this.tracking = this.metri.track(el, this.handleRefresh)
    this.offGeometry = this.source.on('geometry', this.handleGeometry)
    this.offFrame = this.source.on('frame', (scrollY) => {
      if (!this.sticky && !this.fixed && scrollY !== this.lastScroll) this.recompute(scrollY)
    })
    // A neighbour's resize or insertion can move this element without resizing it, which Metri doesn't observe.
    this.offLayout = watchLayoutNeighbours(el, this.measure)
    this.refresh()
  }

  /** Rediscover sticky ancestry and queue bounds for Metri's next measurement batch. */
  refresh(): void {
    this.assertAlive()
    const el = this.el
    if (!el) return
    this.offObserve?.()
    this.offObserve = null
    // Initialize before observe(): sticky detection invokes its callback synchronously.
    const anchoring = resolveAnchoring(el)
    this.fixed = anchoring.fixed
    this.sticky = anchoring.sticky
    this.setState({ el, active: false, pinned: false, stickyKind: !!this.sticky })
    this.setScrollAttached(!this.sticky && !this.fixed)
    this.measure()
    this.offObserve = this.source.observe(
      this.id,
      el,
      (active) => {
        const pinned = this._state.stickyKind && active
        this.setState({ ...this._state, active, pinned })
        if (!this.sticky) this.measure()
      },
      this.updateStickyBounds
    )
  }

  /** Terminal and idempotent. Releases owned measurements; a supplied Metri client remains caller-owned. */
  destroy(): void {
    if (this._destroyed) return
    this.detach()
    this.offDestroy?.()
    this.offDestroy = null
    this._destroyed = true
    this.setState({ el: null, active: false, stickyKind: false, pinned: false })
    if (this.ownsMetri) this.metri.dispose()
    this.off('update')
    this.off('bounds')
  }

  private assertAlive(): void {
    if (this._destroyed || this.source.destroyed)
      throw new Error('TrackedElement or its tracking source has been destroyed.')
  }

  private setState(next: TrackedElementState): void {
    this._state = next
    this.emit('update', this)
  }

  private setRect(rect: ViewportRect | null): void {
    const previous = this._rect
    if (
      previous === rect ||
      (previous &&
        rect &&
        previous.left === rect.left &&
        previous.top === rect.top &&
        previous.width === rect.width &&
        previous.height === rect.height)
    )
      return
    this._rect = rect
    this.emit('bounds', rect)
  }

  private measure = (): void => {
    void this.tracking?.refresh().catch((error) => {
      if (error.name !== 'AbortError') throw error
    })
  }

  /** Breakpoints can change positioning; rediscover only when the tracking strategy changes. */
  private handleGeometry = (): void => {
    const el = this.el
    if (!el) return
    const { fixed, sticky } = resolveAnchoring(el)
    if (fixed !== this.fixed || sticky !== this.sticky) this.refresh()
    else this.measure()
  }

  private recompute = (scrollY = this.metri.scroll.scrollY): void => {
    this.lastScroll = scrollY
    const doc = this.tracking?.bounds
    // Metri reports fixed hosts' document bounds against its own live scroll; undo exactly that offset.
    const offset = this.fixed ? this.metri.scroll : { scrollX: 0, scrollY }
    this.setRect(
      doc
        ? {
            left: doc.left - offset.scrollX,
            top: doc.top - offset.scrollY,
            width: doc.width,
            height: doc.height,
          }
        : null
    )
  }

  private handleRefresh = (): void => {
    this.recompute()
    if (this.sticky && this._rect) {
      const ancestor = this.sticky.getBoundingClientRect()
      this.stickyOffset = { left: this._rect.left - ancestor.left, top: this._rect.top - ancestor.top }
    }
  }

  /** Reuse the ancestor read from sticky detection; descendants keep a cached local offset. */
  private updateStickyBounds = (ancestor: ViewportRect): void => {
    if (!this._rect) return
    this.setRect({
      left: ancestor.left + this.stickyOffset.left,
      top: ancestor.top + this.stickyOffset.top,
      width: this._rect.width,
      height: this._rect.height,
    })
  }

  private handleScroll = (): void => {
    this.recompute()
  }

  private setScrollAttached(attached: boolean): void {
    if (this.scrollAttached === attached) return
    this.scrollAttached = attached
    if (attached) this.metri.on('scroll', this.handleScroll)
    else this.metri.off('scroll', this.handleScroll)
  }

  private detach(): void {
    this.offObserve?.()
    this.offObserve = null
    this.offGeometry?.()
    this.offGeometry = null
    this.offFrame?.()
    this.offFrame = null
    this.offLayout?.()
    this.offLayout = null
    this.setScrollAttached(false)
    this.tracking?.dispose()
    this.tracking = null
    this.sticky = null
    this.fixed = false
    this.lastScroll = undefined
    this.setRect(null)
  }
}
