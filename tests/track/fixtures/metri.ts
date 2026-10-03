export { Metri } from '@joycostudio/metri'

/** Observe real browser registrations without relying on Metri's private state. */
export function watchResizeTargets() {
  const registrations = new Map<ResizeObserver, Set<Element>>()
  const { observe, unobserve, disconnect } = ResizeObserver.prototype
  ResizeObserver.prototype.observe = function (target, options) {
    observe.call(this, target, options)
    if (!registrations.has(this)) registrations.set(this, new Set())
    registrations.get(this)!.add(target)
  }
  ResizeObserver.prototype.unobserve = function (target) {
    unobserve.call(this, target)
    registrations.get(this)?.delete(target)
  }
  ResizeObserver.prototype.disconnect = function () {
    disconnect.call(this)
    registrations.delete(this)
  }
  return {
    get targets() {
      return new Set([...registrations.values()].flatMap((targets) => [...targets]))
    },
    restore() {
      Object.assign(ResizeObserver.prototype, { observe, unobserve, disconnect })
    },
  }
}

/** Allow initial ResizeObserver delivery and its follow-up measurement frame. */
export function settleMeasurements(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
}
