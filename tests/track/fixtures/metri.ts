export { Metri } from '@joycostudio/metri'

/** Allow initial ResizeObserver delivery and its follow-up measurement frame. */
export function settleMeasurements(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
}
