import { TypedEmitter } from './emitter'
import { Metri } from '@joycostudio/metri'
import type { Projector } from './projector'
import { TrackedElement } from './tracked-element'
import { ScrollPrediction } from './scroll-prediction'
import { observeStickyBounds } from './sticky-observer'
import { resolveAnchoring } from './anchoring'

export type DynamicCanvasMode = 'absolute' | 'fixed'

export type ViewportBounds = { width: number; height: number }

export type ViewportRect = Readonly<ViewportBounds & { left: number; top: number }>

/** CSS pixels, top-left origin, Y down. Geometry is cached between refreshes. */
export interface CanvasGeometry {
  readonly viewport: ViewportRect
  /** Canvas in viewport coordinates, including vertical overscan. */
  readonly canvas: ViewportRect
  /** Visible viewport in canvas-local coordinates. */
  readonly clip: ViewportRect
}

export interface DynamicCanvasOptions {
  /** Optional custom measurement client; otherwise managed automatically. */
  metri?: Metri
  canvas?: HTMLCanvasElement
  /** Fullscreen measurement ruler; does not establish a nested scroll root. */
  viewportElement?: HTMLElement
  /** Synchronous accessor for the current scroll offset, in CSS pixels. */
  scrollGetter?: () => number
  /**
   * Subscribe to scroll events. Defaults to native window scroll. Detects sticky
   * pin/unpin transitions. Returns an unsubscribe. Adapters wire this to
   * metri (`metri.on('scroll', cb)`), `window.addEventListener('scroll')`,
   * Lenis, etc. The class doesn't care.
   */
  scrollListener?: (cb: () => void) => () => void
  /**
   * Synchronous accessor for the bounds of the current viewport element.
   * Receives whatever the class is currently exposing as `viewportEl`
   * (window by default, or an element passed to `setViewportElement`). Defaults
   * to `getBoundingClientRect`/`innerWidth`-`innerHeight`.
   */
  viewportGetter?: (el: HTMLElement | Window) => ViewportBounds
  /**
   * Subscribe to size changes of the current viewport element. Receives
   * the same element the bounds getter does, plus a callback to invoke on
   * change. Re-subscribed automatically when the viewport element changes.
   * Defaults to `window.addEventListener('resize')`.
   */
  viewportListener?: (el: HTMLElement | Window, cb: () => void) => () => void
  /** Initial mode. Default: "absolute" (the natural "no fixed requests" state). */
  defaultMode?: DynamicCanvasMode
  /** Vertical overscan per edge, as a fraction of viewport height. Default: 0.25. */
  padding?: number
  /** Experimental sticky-entry anticipation: false disables, or finite non-negative frames. Default: 1. */
  predictSticky?: false | number
}

const defaultViewportGetter = (el: HTMLElement | Window): ViewportBounds => {
  if (el === window) {
    return { width: window.innerWidth, height: window.innerHeight }
  }
  const r = (el as HTMLElement).getBoundingClientRect()
  return { width: r.width, height: r.height }
}

const defaultViewportListener = (el: HTMLElement | Window, cb: () => void): (() => void) => {
  if (el !== window) {
    const observer = new ResizeObserver(cb)
    observer.observe(el as HTMLElement)
    return () => observer.disconnect()
  }
  window.addEventListener('resize', cb)
  return () => window.removeEventListener('resize', cb)
}

const defaultScrollListener = (cb: () => void): (() => void) => {
  window.addEventListener('scroll', cb, { passive: true })
  return () => window.removeEventListener('scroll', cb)
}

const ownedStyles = ['position', 'top', 'left', 'transform', 'height'] as const

/**
 * Walk up from `el` and return the nearest ancestor with
 * `computed position === 'sticky'`. Used by `observe()` to pick its detection
 * strategy and by callers that need to ask "is this element sticky-kind?".
 */
export function findStickyAncestor(el: HTMLElement): HTMLElement | null {
  let cur: HTMLElement | null = el
  while (cur && cur !== document.body) {
    if (getComputedStyle(cur).position === 'sticky') return cur
    cur = cur.parentElement
  }
  return null
}

export type DynamicCanvasEvents = {
  /** One scroll sample shared by trackers and canvas positioning before projection. */
  frame: number
  geometry: CanvasGeometry
  destroy: DynamicCanvas
  /** Resolved canvas mode changed. */
  mode: DynamicCanvasMode
  /** Slow state changes, including geometry. Scroll ticks do not emit update. */
  update: DynamicCanvas
}

/**
 * Self-contained controller for a full-bleed `<canvas>` whose positioning
 * context flips between `absolute` (rides the page) and `fixed` (pinned to
 * viewport) at high frequency without going through React.
 *
 * Defaults to native scroll/resize sources. Importing is SSR-safe; construct
 * in a browser. The absolute containing block must start at document (0, 0).
 * Call tickScrollOffset() before rendering in the host's existing frame loop.
 * Geometry uses CSS pixels and is cached until the viewport source refreshes.
 */
export class DynamicCanvas<P extends Projector = Projector> extends TypedEmitter<DynamicCanvasEvents> {
  private readonly metri: Metri
  private readonly ownsMetri: boolean
  private _projector: P | null = null
  private readonly scrollGetter: () => number
  private readonly scrollListener: (cb: () => void) => () => void
  private readonly viewportGetter: (el: HTMLElement | Window) => ViewportBounds
  private readonly viewportListener: (el: HTMLElement | Window, cb: () => void) => () => void
  private readonly requests = new Map<string | object, DynamicCanvasMode>()
  private readonly paddingRequests = new Map<object, number>()
  private readonly observers = new Map<string, () => void>()
  private readonly stickyResizeListeners = new Set<() => void>()
  private readonly stickyFrameListeners = new Set<(scrollY: number) => void>()
  private readonly scrollPrediction = new ScrollPrediction()
  private readonly anticipatedSticky = new Set<string>()
  private predictedScrollDelta = 0
  private _predictSticky: false | number

  private _canvas: HTMLCanvasElement | null = null
  private _viewportElement: HTMLElement | Window
  private offViewportListener: (() => void) | null = null
  private _mode: DynamicCanvasMode
  private _defaultMode: DynamicCanvasMode
  private _padding: number
  private resolvedPadding: number
  private _geometry!: CanvasGeometry
  private _destroyed = false
  private savedStyles: { key: (typeof ownedStyles)[number]; value: string; priority: string }[] = []

  constructor(opts: DynamicCanvasOptions = {}) {
    super()
    if (typeof window === 'undefined') {
      throw new Error('Construct DynamicCanvas in a browser after the DOM mounts.')
    }
    this._viewportElement = opts.viewportElement ?? window
    this.scrollGetter = opts.scrollGetter ?? (() => window.scrollY)
    this.scrollListener = opts.scrollListener ?? defaultScrollListener
    this.viewportGetter = opts.viewportGetter ?? defaultViewportGetter
    this.viewportListener = opts.viewportListener ?? defaultViewportListener

    const initialMode = opts.defaultMode ?? 'absolute'
    this._mode = initialMode
    this._defaultMode = initialMode
    this._padding = opts.padding ?? 0.25
    this.validatePadding(this._padding)
    this.resolvedPadding = this._padding
    this._predictSticky = opts.predictSticky ?? 1
    this.validatePredictSticky(this._predictSticky)

    this.ownsMetri = !opts.metri
    this.metri = opts.metri ?? new Metri()
    try {
      if (this.ownsMetri) this.metri.init()
      this.subscribeViewport()
      this.refresh()
      if (opts.canvas) this.bindCanvas(opts.canvas)
    } catch (error) {
      this.destroy()
      throw error
    }
  }

  private subscribeViewport(): void {
    if (this.offViewportListener) {
      this.offViewportListener()
      this.offViewportListener = null
    }
    this.offViewportListener = this.viewportListener(this._viewportElement, this.refresh)
  }

  /** Refresh viewport geometry and sticky observations after layout changes. */
  refresh = (): void => {
    if (this._destroyed) return
    const { width, height } = this.viewportGetter(this._viewportElement)
    const offset = height * this.padding
    const canvasHeight = height + 2 * offset
    const previous = this._geometry
    const changed =
      !previous ||
      previous.viewport.width !== width ||
      previous.viewport.height !== height ||
      previous.canvas.height !== canvasHeight
    if (changed) {
      this._geometry = {
        viewport: { left: 0, top: 0, width, height },
        canvas: { left: 0, top: -offset, width, height: canvasHeight },
        clip: { left: 0, top: offset, width, height },
      }
    }
    for (const cb of this.stickyResizeListeners) cb()
    if (changed) {
      this.applyHeight()
      this.applyPosition()
      this.emit('geometry', this._geometry)
      this.emit('update', this)
    }
  }

  get geometry(): CanvasGeometry {
    return this._geometry
  }
  get destroyed(): boolean {
    return this._destroyed
  }
  get projector(): P | null {
    return this._projector
  }
  get predictSticky(): false | number {
    return this._predictSticky
  }
  /** True while any unpinned observer is requesting fixed mode in anticipation. */
  get anticipatingSticky(): boolean {
    return this.anticipatedSticky.size > 0
  }

  setPredictSticky(frames: false | number): void {
    this.assertAlive()
    this.validatePredictSticky(frames)
    this._predictSticky = frames
    this.predictedScrollDelta = 0
    for (const evaluate of this.stickyFrameListeners) evaluate(this.scrollGetter())
    this.emit('update', this)
  }

  private validatePredictSticky(frames: false | number): void {
    if (frames !== false && (!Number.isFinite(frames) || frames < 0)) {
      throw new RangeError('Sticky prediction must be false or a finite non-negative number of frames.')
    }
  }

  /** Own one adapter. Replacing or clearing it destroys its existing bindings. */
  setProjector(projector: P | null): this {
    this.assertAlive()
    if (projector?.destroyed) throw new Error('Cannot attach a destroyed projector.')
    if (this._projector === projector) return this
    projector?.attach(this)
    const previous = this._projector
    this._projector = projector
    previous?.destroy()
    return this
  }

  /** Create a DOM tracker and delegate binding to the configured renderer adapter. */
  track(
    element: HTMLElement,
    ...args: Parameters<P['bind']> extends [TrackedElement, ...infer Args] ? Args : never
  ): ReturnType<P['bind']> {
    this.assertAlive()
    const projector = this._projector
    if (!projector || projector.destroyed) throw new Error('Set a live projector before tracking objects.')
    const tracked = new TrackedElement({ dc: this, metri: this.metri, element })
    try {
      return projector.bind(tracked, args[0], args[1]) as ReturnType<P['bind']>
    } catch (error) {
      tracked.destroy()
      throw error
    }
  }

  /** Call before rendering in the application's existing loop. */
  update(time = performance.now()): void {
    if (this._destroyed) return
    this.metri.update()
    this.tickScrollOffset(time)
    this._projector?.update()
  }

  private assertAlive(): void {
    if (this._destroyed) throw new Error('DynamicCanvas has been destroyed.')
  }

  private validatePadding(padding: number): void {
    if (!Number.isFinite(padding) || padding < 0) {
      throw new RangeError('Canvas padding must be finite and non-negative.')
    }
  }

  /** Current canvas element, or null if none has been bound yet. */
  get canvas(): HTMLCanvasElement | null {
    return this._canvas
  }

  /** Currently resolved mode. */
  get mode(): DynamicCanvasMode {
    return this._mode
  }

  /** Fallback mode used when no requests are active. */
  get defaultMode(): DynamicCanvasMode {
    return this._defaultMode
  }

  /** Overscan ratio per edge: canvas height = viewport height * (1 + 2 * padding). */
  get padding(): number {
    return this.resolvedPadding
  }

  /**
   * Element currently treated as "the viewport." Defaults to `window`;
   * override with `setViewportElement`. Exposed primarily as an identifier for
   * downstream consumers (e.g. `TrackedElement` filters metri's `'refresh'`
   * events on this).
   */
  get viewportElement(): HTMLElement | Window {
    return this._viewportElement
  }

  /**
   * Override the fullscreen measurement ruler. Pass null to revert to window.
   * This changes the bounds source, not the scroll root or viewport origin.
   */
  setViewportElement(el: HTMLElement | null): void {
    this.assertAlive()
    const next: HTMLElement | Window = el ?? window
    if (this._viewportElement === next) return
    this._viewportElement = next
    this.subscribeViewport()
    this.refresh()
    this.emit('update', this)
  }

  private getViewportHeight(): number {
    return this._geometry.viewport.height
  }

  /**
   * Bind (or unbind) the canvas DOM element. Pass null on unmount. Idempotent
   * for the same element. The class applies its current mode/padding to the
   * canvas as soon as one is bound.
   */
  bindCanvas(canvas: HTMLCanvasElement | null): void {
    this.assertAlive()
    if (this._canvas === canvas) return
    if (this._canvas) {
      for (const { key, value, priority } of this.savedStyles) {
        this._canvas.style.setProperty(key, value, priority)
      }
    }
    this._canvas = canvas
    this.savedStyles = canvas
      ? ownedStyles.map((key) => ({
          key,
          value: canvas.style.getPropertyValue(key),
          priority: canvas.style.getPropertyPriority(key),
        }))
      : []
    if (canvas) {
      this.applyHeight()
      this.applyPosition()
    }
    this.emit('update', this)
  }

  /**
   * Multi-source mode arbitration. Use a string id or an owner object; pass
   * `null` to clear its request.
   * Priority: any `'fixed'` request → fixed; else any `'absolute'` request →
   * absolute; else `defaultMode`. Both override directions exist so a `fixed`
   * default can be flipped to absolute by an observer, and vice versa.
   */
  requestMode(id: string | object, mode: DynamicCanvasMode | null): void {
    this.assertAlive()
    if (mode === null) this.requests.delete(id)
    else this.requests.set(id, mode)
    this.applyResolvedMode()
  }

  /** Set the fallback mode used when no requests are active. */
  setDefaultMode(mode: DynamicCanvasMode): void {
    this.assertAlive()
    if (this._defaultMode === mode) return
    this._defaultMode = mode
    // applyResolvedMode emits 'update' if it flips mode; otherwise emit ourselves.
    const before = this._mode
    this.applyResolvedMode()
    if (this._mode === before) this.emit('update', this)
  }

  setPadding(p: number): void {
    this.assertAlive()
    this.validatePadding(p)
    if (this._padding === p) return
    this._padding = p
    this.applyResolvedPadding()
  }

  /** Require at least this overscan for an owner; null releases its request. */
  requestPadding(owner: object, padding: number | null): void {
    this.assertAlive()
    if (padding === null) this.paddingRequests.delete(owner)
    else {
      this.validatePadding(padding)
      this.paddingRequests.set(owner, padding)
    }
    this.applyResolvedPadding()
  }

  private applyResolvedPadding(): void {
    let padding = this._padding
    for (const value of this.paddingRequests.values()) padding = Math.max(padding, value)
    if (padding === this.resolvedPadding) return
    this.resolvedPadding = padding
    this.refresh()
    this.emit('update', this)
  }

  /**
   * Observe an element. The class picks the canvas mode and the detection
   * mechanism from the element itself:
   *
   *  - Has a `position: sticky` ancestor (and is not itself fixed) → request `'fixed'` while pinned,
   *    or shortly before entry when predictSticky is enabled; otherwise request
   *    `'absolute'` while the observed element intersects the viewport.
   *  - Is laid out against the viewport through `position: fixed` → request
   *    `'fixed'` while intersecting the viewport, so the canvas never trails it.
   *  - Otherwise → request `'absolute'` while intersecting the viewport.
   *
   * `onChange` fires only on transitions of the active state. `onStickyBounds`
   * shares the sticky ancestor's measured viewport bounds, including unpinned
   * movement when a scroll jump skips its entire pinned interval.
   *
   * Returns an unobserve function. Calling it clears the request and
   * detaches the underlying DOM observer. Calling `observe` again with the
   * same `id` cleanly replaces the previous binding.
   */
  observe(
    id: string,
    el: HTMLElement,
    onChange?: (active: boolean) => void,
    onStickyBounds?: (rect: ViewportRect) => void
  ): () => void {
    this.assertAlive()
    // Replace any prior observation under the same id.
    const prev = this.observers.get(id)
    if (prev) prev()

    const { fixed: anchored, sticky } = resolveAnchoring(el)
    let visible = false
    let fixed = false
    const request = () => this.requestMode(id, fixed || (anchored && visible) ? 'fixed' : visible ? 'absolute' : null)
    const offVisibility = this.observeVisibility(el, (active) => {
      visible = active
      request()
      if (!sticky) onChange?.(active)
    })
    const offSticky = sticky
      ? this.observeSticky(
          id,
          sticky,
          (next) => {
            fixed = next
            request()
          },
          onChange,
          onStickyBounds
        )
      : null
    const dispose = () => {
      offVisibility()
      offSticky?.()
      this.requestMode(id, null)
    }

    this.observers.set(id, dispose)
    return () => {
      const current = this.observers.get(id)
      if (current !== dispose) return // already replaced
      dispose()
      this.observers.delete(id)
    }
  }

  /** Terminal, idempotent cleanup. Restores owned styles; never removes the caller's canvas. */
  destroy(): void {
    if (this._destroyed) return
    this.setProjector(null)
    for (const off of this.observers.values()) off()
    this.observers.clear()
    this.requests.clear()
    this.paddingRequests.clear()
    this.stickyResizeListeners.clear()
    this.stickyFrameListeners.clear()
    this.anticipatedSticky.clear()
    if (this.offViewportListener) {
      this.offViewportListener()
      this.offViewportListener = null
    }
    this.bindCanvas(null)
    this._destroyed = true
    this.emit('destroy', this)
    if (this.ownsMetri) this.metri.dispose()
    this.off('mode')
    this.off('geometry')
    this.off('update')
    this.off('destroy')
    this.off('frame')
  }

  private observeSticky(
    id: string,
    sticky: HTMLElement,
    onRequest: (fixed: boolean) => void,
    onChange?: (active: boolean) => void,
    onStickyBounds?: (rect: ViewportRect) => void
  ): () => void {
    const scrollListener = this.scrollListener

    let requested = false
    const observer = observeStickyBounds(sticky, {
      scrollGetter: this.scrollGetter,
      prediction: () => this.predictedScrollDelta,
      onBounds: onStickyBounds,
      onChange,
      onRequest: (active, anticipating) => {
        const wasAnticipating = this.anticipatedSticky.has(id)
        if (anticipating) this.anticipatedSticky.add(id)
        else this.anticipatedSticky.delete(id)
        if (requested !== (active || anticipating)) {
          requested = active || anticipating
          onRequest(requested)
        }
        if (wasAnticipating !== anticipating) this.emit('update', this)
      },
    })
    const evaluate = observer.update
    evaluate()
    const offScroll = scrollListener(() => evaluate())
    this.stickyFrameListeners.add(evaluate)
    const onResize = observer.refresh
    this.stickyResizeListeners.add(onResize)

    return () => {
      offScroll()
      this.stickyFrameListeners.delete(evaluate)
      this.stickyResizeListeners.delete(onResize)
      const wasAnticipating = this.anticipatedSticky.delete(id)
      if (wasAnticipating) this.emit('update', this)
    }
  }

  private observeVisibility(el: HTMLElement, onChange: (active: boolean) => void): () => void {
    let lastActive: boolean | null = null

    const io = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1]
        if (!entry) return
        const active = entry.isIntersecting
        if (active === lastActive) return
        lastActive = active
        onChange(active)
      },
      { threshold: 0 }
    )
    io.observe(el)

    return () => io.disconnect()
  }

  /**
   * Prepare tracking and commit canvas positioning together before projection.
   * Sticky bounds are sampled only when scroll changes (or on explicit refresh).
   * Call even in fixed mode so unpinning is resolved in this same frame.
   */
  tickScrollOffset(time = performance.now()): void {
    if (this._destroyed) return
    const scrollY = this.scrollGetter()
    this.predictedScrollDelta = this.scrollPrediction.sample(scrollY, time, this._predictSticky || 0)
    for (const evaluate of this.stickyFrameListeners) evaluate(scrollY)
    this.emit('frame', scrollY)
    const c = this._canvas
    if (!c) return
    if (c.style.position !== this._mode) {
      this.applyPosition(scrollY)
      return
    }
    if (this._mode !== 'absolute') return
    const offsetY = scrollY - this.getViewportHeight() * this.padding
    c.style.transform = `translate3d(0px, ${offsetY}px, 0px)`
  }

  private applyResolvedMode(): void {
    let hasFixed = false
    let hasAbsolute = false
    for (const v of this.requests.values()) {
      if (v === 'fixed') hasFixed = true
      else if (v === 'absolute') hasAbsolute = true
    }
    const resolved: DynamicCanvasMode = hasFixed ? 'fixed' : hasAbsolute ? 'absolute' : this._defaultMode
    if (this._mode === resolved) return
    this._mode = resolved
    // CSS must not switch coordinate spaces while the canvas still contains
    // the previous frame's pixels. tickScrollOffset commits before projection.
    this.emit('mode', resolved)
    this.emit('update', this)
  }

  private applyHeight(): void {
    const c = this._canvas
    if (!c) return
    c.style.height = `${this._geometry.canvas.height}px`
  }

  private applyPosition(scrollY = this.scrollGetter()): void {
    const c = this._canvas
    if (!c) return
    if (this._mode === 'fixed') {
      c.style.position = 'fixed'
      c.style.top = `${this._geometry.canvas.top}px`
      c.style.left = '0'
      c.style.transform = 'none'
    } else {
      const offsetY = scrollY - this.getViewportHeight() * this.padding
      c.style.position = 'absolute'
      c.style.top = '0'
      c.style.left = '0'
      c.style.transform = `translate3d(0px, ${offsetY}px, 0px)`
    }
  }
}
