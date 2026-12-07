/**
 * Notices when a placeholder may have moved without resizing.
 *
 * Metri re-measures an element when the element itself resizes, and the whole page when the window does. A
 * placeholder can also move at the same size: a sibling before it grows or shrinks (a grid cell spanning two columns,
 * an accordion opening above it), its parent changes size, or an element is inserted or removed before it. None of
 * those resize the placeholder, so its cached document position goes stale until something else refreshes it.
 *
 * `watchLayoutNeighbours` covers those cases without reading layout: one shared ResizeObserver watches each
 * placeholder's parent and its siblings, and one MutationObserver per parent watches its child list. Either calls back
 * after layout has settled; the caller then queues a fresh Metri measurement (still one batched read on the next
 * frame). ResizeObserver reports every observed box once when observation starts; those initial reports are ignored, so
 * watching costs nothing until something actually changes.
 */

type Listener = () => void

const listenersByBox = new Map<Element, Set<Listener>>()
const boxesSeen = new WeakSet<Element>()
const parentWatches = new Map<Element, { mutations: MutationObserver; listeners: Set<Listener> }>()
let resizeObserver: ResizeObserver | null = null

function sharedResizeObserver(): ResizeObserver {
  resizeObserver ??= new ResizeObserver((entries) => {
    const notified = new Set<Listener>()
    for (const entry of entries) {
      // The first report for a box is its initial size, not a change.
      if (!boxesSeen.has(entry.target)) {
        boxesSeen.add(entry.target)
        continue
      }
      for (const listener of listenersByBox.get(entry.target) ?? []) notified.add(listener)
    }
    for (const listener of notified) listener()
  })
  return resizeObserver
}

function watchBox(box: Element, listener: Listener): void {
  let listeners = listenersByBox.get(box)
  if (!listeners) {
    listeners = new Set()
    listenersByBox.set(box, listeners)
    sharedResizeObserver().observe(box)
  }
  listeners.add(listener)
}

function unwatchBox(box: Element, listener: Listener): void {
  const listeners = listenersByBox.get(box)
  if (!listeners) return
  listeners.delete(listener)
  if (listeners.size) return
  listenersByBox.delete(box)
  boxesSeen.delete(box)
  resizeObserver?.unobserve(box)
}

/**
 * Calls `onMaybeMoved` when `element`'s parent or any of its siblings resizes, or when the parent's children change.
 * Returns a function that stops watching. Does nothing (and returns a no-op) where the observers are unavailable or
 * the element has no parent.
 */
export function watchLayoutNeighbours(element: Element, onMaybeMoved: Listener): () => void {
  const parent = element.parentElement
  if (!parent || typeof ResizeObserver === 'undefined' || typeof MutationObserver === 'undefined') return () => {}

  let watchedBoxes: Element[] = []
  const watchNeighbours = () => {
    for (const box of watchedBoxes) unwatchBox(box, onMaybeMoved)
    watchedBoxes = [parent, ...Array.from(parent.children).filter((child) => child !== element)]
    for (const box of watchedBoxes) watchBox(box, onMaybeMoved)
  }
  watchNeighbours()

  // Inserting or removing a sibling shifts what follows it, and the new sibling needs watching too.
  const onChildrenChanged = () => {
    watchNeighbours()
    onMaybeMoved()
  }
  let parentWatch = parentWatches.get(parent)
  if (!parentWatch) {
    const listeners = new Set<Listener>()
    const mutations = new MutationObserver(() => {
      for (const listener of [...listeners]) listener()
    })
    mutations.observe(parent, { childList: true })
    parentWatch = { mutations, listeners }
    parentWatches.set(parent, parentWatch)
  }
  parentWatch.listeners.add(onChildrenChanged)

  return () => {
    for (const box of watchedBoxes) unwatchBox(box, onMaybeMoved)
    watchedBoxes = []
    const watch = parentWatches.get(parent)
    if (!watch) return
    watch.listeners.delete(onChildrenChanged)
    if (watch.listeners.size) return
    watch.mutations.disconnect()
    parentWatches.delete(parent)
  }
}
