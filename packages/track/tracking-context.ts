import { Metri, type RefreshEventCallback } from '@joycostudio/metri'
import { TypedEmitter } from './emitter'
import type { ViewportRect } from './dynamic-canvas'
import { resolveAnchoring } from './anchoring'
import { observeStickyBounds } from './sticky-observer'

/** The lifecycle a tracker needs; no canvas, projection, or render scheduling. */
export interface TrackingSource {
  readonly destroyed: boolean
  on(event: 'frame', listener: (scrollY: number) => void): () => void
  on(event: 'geometry' | 'destroy', listener: () => void): () => void
  observe(
    id: string,
    el: HTMLElement,
    onChange?: (active: boolean) => void,
    onStickyBounds?: (rect: ViewportRect) => void
  ): () => void
}

/** Standalone tracking for local canvases. Measurements are managed automatically; the frame loop remains caller-owned. */
export class TrackingContext
  extends TypedEmitter<{ frame: number; geometry: void; destroy: void }>
  implements TrackingSource
{
  private readonly observers = new Map<string, () => void>()
  private readonly sticky = new Map<
    HTMLElement,
    {
      observer: ReturnType<typeof observeStickyBounds>
      listeners: Set<{ onChange?: (active: boolean) => void; onBounds?: (rect: ViewportRect) => void }>
    }
  >()
  private readonly visible = new Map<Element, { listeners: Set<(active: boolean) => void>; active?: boolean }>()
  private readonly intersection: IntersectionObserver
  private _destroyed = false

  private readonly metri: Metri
  private readonly ownsMetri: boolean

  constructor(metri?: Metri) {
    super()
    this.ownsMetri = !metri
    this.metri = metri ?? new Metri()
    this.intersection = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const observation = this.visible.get(entry.target)
        if (!observation || observation.active === entry.isIntersecting) continue
        observation.active = entry.isIntersecting
        for (const cb of observation.listeners) cb(entry.isIntersecting)
      }
    })
    try {
      if (this.ownsMetri) this.metri.init()
      this.metri.on('scroll', this.update)
      this.metri.on('refresh', this.onRefresh)
    } catch (error) {
      this.destroy()
      throw error
    }
  }

  get destroyed(): boolean {
    return this._destroyed
  }

  private onRefresh: RefreshEventCallback = ({ target }) => {
    if (target === window) this.refresh()
  }

  refresh(): void {
    if (this._destroyed) return
    for (const { observer } of this.sticky.values()) observer.refresh()
    this.emit('geometry', undefined)
  }

  update = (): void => {
    if (this._destroyed) return
    this.metri.update()
    const scrollY = this.metri.scroll.scrollY
    for (const { observer } of this.sticky.values()) observer.update(scrollY)
    this.emit('frame', scrollY)
  }

  observe(
    id: string,
    el: HTMLElement,
    onChange?: (active: boolean) => void,
    onStickyBounds?: (rect: ViewportRect) => void
  ): () => void {
    if (this._destroyed) throw new Error('TrackingContext has been destroyed.')
    this.observers.get(id)?.()
    const ancestor = resolveAnchoring(el).sticky
    let release: () => void
    if (ancestor) {
      let entry = this.sticky.get(ancestor)
      if (!entry) {
        const listeners = new Set<{ onChange?: (active: boolean) => void; onBounds?: (rect: ViewportRect) => void }>()
        const observer = observeStickyBounds(ancestor, {
          scrollGetter: () => this.metri.scroll.scrollY,
          onBounds: (rect) => {
            for (const cb of listeners) cb.onBounds?.(rect)
          },
          // Deliver state on every sample so new subscribers receive initial pinning.
          onRequest: (active) => {
            for (const cb of listeners) cb.onChange?.(active)
          },
        })
        entry = { observer, listeners }
        this.sticky.set(ancestor, entry)
      }
      let previous: boolean | undefined
      const listener = {
        onBounds: onStickyBounds,
        onChange: (active: boolean) => {
          if (active !== previous) {
            previous = active
            onChange?.(active)
          }
        },
      }
      entry.listeners.add(listener)
      entry.observer.refresh()
      release = () => {
        entry.listeners.delete(listener)
        if (!entry.listeners.size) this.sticky.delete(ancestor)
      }
    } else {
      let observation = this.visible.get(el)
      if (!observation) {
        observation = { listeners: new Set() }
        this.visible.set(el, observation)
        this.intersection.observe(el)
      }
      const { listeners, active } = observation
      const listener = onChange ?? (() => {})
      listeners.add(listener)
      if (active !== undefined) listener(active)
      release = () => {
        listeners.delete(listener)
        if (!listeners.size) {
          this.intersection.unobserve(el)
          this.visible.delete(el)
        }
      }
    }
    const dispose = () => {
      if (this.observers.get(id) !== dispose) return
      release()
      this.observers.delete(id)
    }
    this.observers.set(id, dispose)
    return dispose
  }

  destroy(): void {
    if (this._destroyed) return
    this._destroyed = true
    this.emit('destroy', undefined)
    for (const off of this.observers.values()) off()
    this.intersection.disconnect()
    this.metri.off('scroll', this.update)
    this.metri.off('refresh', this.onRefresh)
    if (this.ownsMetri) this.metri.dispose()
    this.off('frame')
    this.off('geometry')
    this.off('destroy')
  }
}
