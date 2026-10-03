---
title: Tracking primitives
description: Use cached DOM bounds, manage a shared canvas, or project objects while retaining control of rendering.
---

`ThreeDOM` combines several smaller interfaces. Use these directly when you only
need measurements, need a classic `WebGLRenderer`, or already manage your own
canvas and draw order. A TSL pipeline by itself does not require this lower-level
path: [ThreeDOM accepts pipelines](./dom-pipelines.md) on views and shared scenes.

## Track an element without Three.js

Use `TrackingContext` when you want DOM bounds and sticky state without creating
a shared canvas or a renderer. This can drive shader uniforms, an existing
renderer, or other imperative application logic.

```ts
import { Metri } from '@joycostudio/metri'
import { TrackedElement, TrackingContext } from 'portalgl/track'

export function watchElement(element: HTMLElement) {
  const metri = new Metri({ autoUpdate: false })
  metri.initialize()
  const source = new TrackingContext(metri)
  const tracked = new TrackedElement({ source, metri, element })

  const offBounds = tracked.on('bounds', (rect) => {
    if (rect) console.log(rect.left, rect.top, rect.width, rect.height)
  })

  return {
    tracked,
    update() {
      metri.update()
      source.update()
    },
    destroy() {
      offBounds()
      tracked.destroy()
      source.destroy()
      metri.disposeAll()
    },
  }
}
```

Call the returned `update()` from your existing loop. This helper creates no
loop of its own. In a larger application, share the application's initialized
Metri instance and tracking source instead of constructing one per element;
only dispose them when their application owner ends.

```flow title="Track an element without Three.js"
flow TD
    dom["DOM layout and scroll"] --> metri["Metri cache"]
    metri --> source["TrackingContext frame sample"]
    source --> tracked["TrackedElement"]
    tracked --> rect["Viewport rectangle"]
    tracked --> state["Sticky and active state"]
    rect --> app["Application logic"]
    state --> app
```

### TrackedElement reference

| Member | Meaning |
| --- | --- |
| `rect` | Cached viewport-space `{ left, top, width, height }`, or `null` before measurement/after detachment |
| `el` | Bound element, or `null` |
| `state.el` | Same current element reference |
| `state.stickyKind` | The element itself or an ancestor participates in sticky tracking |
| `state.pinned` | The sticky ancestor is currently pinned |
| `state.active` | Visible for ordinary elements; pinned for sticky elements |
| `setElement(element \| null)` | Bind, rebind, or detach without destroying the tracker |
| `refresh()` | Rediscover sticky ancestry and queue a fresh bounds measurement; returns `void` |
| `on('bounds', callback)` | Rectangle changes, including scroll and unbinding; returns an unsubscribe |
| `on('update', callback)` | Slow state changes; callback receives the tracker; returns an unsubscribe |
| `destroy()` | Terminal, idempotent release; does not dispose Metri |

Construct with `{ source, metri, element? }`. An optional `id` identifies its
observation; use distinct IDs for independently observed trackers. Advanced owners
can supply `validateElement(next)` to reject a rebind before the old binding is
released. ThreeDOM uses this to prevent two views from claiming the same host.

Read `rect` in a continuous loop without creating a React state update per frame.
Use events to invalidate demand rendering or update infrequent UI. A changed
`active` value is not enough to determine visibility for a sticky element: an
unpinned sticky element may still be on screen.

### Measurement timing

Initial rectangles arrive asynchronously. A non-null DOM reference does not mean
its first measurement is available yet. Metri batches ordinary element bounds;
sticky tracking may read ancestor geometry to detect pinning and maintain the
cached descendant offset. Do not assume the entire sticky path is layout-read-free.

With `autoUpdate: false`, flush `metri.update()` in the application loop. A CSS
move that does not resize an element may need `tracked.refresh()`. That method
queues work; it does not return the refreshed rectangle or a promise. Awaitable
`Tracking.refresh()` belongs to Metri's own handle API, which is distinct from
Xyz's `TrackedElement`.

`TrackingContext.update()` samples scroll for all its trackers.
`TrackingContext.refresh()` refreshes sticky observations and signals geometry
changes. Destroying the source also releases bound trackers through its destroy
event; it leaves your Metri instance alive.

## Own the rendering sequence

Run this after the DOM exists, using your existing `renderer`, perspective
`camera`, and a unit-size `group` directly under an untransformed scene root.
Both `WebGLRenderer` and `WebGPURenderer` are supported. For `WebGPURenderer`,
await `renderer.init()` before attaching the projector, use a `ClippingGroup`
from `three/webgpu` as the tracked root, and use node materials for its meshes
(the demo uses `MeshStandardNodeMaterial`). `clip: false` also accepts ordinary
groups. Load Inspector before initialization if its engine settings should apply.

Three.js r184 and r185 can share a clipping uniform buffer between groups with matching
node programs. Give materials in different clipped groups distinct, stable
`customProgramCacheKey` values; append each group's UUID to its material's original key. Share materials within a clipping group, not across independent DOM
windows. This workaround is created once, without per-frame material invalidation.

```ts
import { Metri } from '@joycostudio/metri'
import { createMetriCanvas, ThreeProjector } from 'portalgl/three'

const metri = new Metri({ autoUpdate: false })
metri.initialize()

const dc = createMetriCanvas<ThreeProjector>({ metri, padding: 0.25 })
const projector = new ThreeProjector({ renderer, camera })
dc.setProjector(projector)
const binding = dc.track(document.querySelector<HTMLElement>('#hero')!, group, {
  fill: 0.6,
  depth: 4,
})

// The application keeps ownership of the render loop and scene.
renderer.setAnimationLoop((time) => {
  metri.update()
  dc.update(time)
  renderer.render(scene, camera)
})

// Optional: release one association. The mesh remains in your scene.
binding.destroy()

// When the canvas is no longer needed:
renderer.setAnimationLoop(null)
dc.destroy() // Releases all remaining bindings and its owned viewport ruler.
metri.disposeAll()
// Dispose your own renderer, geometry, materials, and textures separately.
```

The canvas should have `width: 100%; display: block; pointer-events: none` and an
appropriate stacking order. Place it in a containing block whose origin is the
document's top-left; the demo uses a full-page wrapper. Give
the tracked HTML element a real height or aspect ratio.

## Controller and projector responsibilities

```flow title="Controller and projector responsibilities"
flow TD
    metri["Metri sources"] --> canvas["DynamicCanvas"]
    canvas --> placement["Canvas CSS and geometry"]
    canvas --> tracker["TrackedElement"]
    tracker --> projector["ThreeProjector"]
    placement --> projector
    projector --> objects["Object transforms and clipping"]
    objects --> application["Application rendering sequence"]
```



There is one `DynamicCanvas` class, with an optional injected `Projector`.
`createMetriCanvas<ThreeProjector>({ metri })` returns that core class with Metri
scroll/resize sources and a fullscreen ruler. You can also construct
`new DynamicCanvas<ThreeProjector>({ metri })` directly to use native window
scroll/resize. The type parameter keeps `track()` targets, options, and returned
bindings typed for the chosen adapter; it does not create a subclass.

`dc.setProjector(new ThreeProjector({ renderer, camera }))` attaches the adapter
and binds `renderer.domElement`. Core never imports Three.js. The renderer-specific
implementation lives in `portalgl/three`; another renderer can implement the same
`Projector` interface (`attach`, `bind`, `update`, `destroy`, and `destroyed`).
`attach()` must reject invalid attachment before mutating state. A projector belongs
to one controller; canvas ownership includes destroying the attached projector.

Setting the same live projector again is a no-op. Replacing it, or calling
`dc.setProjector(null)`, destroys the old projector and releases its bindings.
The canvas remains bound so DOM synchronization continues without a projector.
Existing bindings are not migrated; register objects on the replacement adapter.

`dc.track(element, object, options)` creates a `TrackedElement` and registers it
with the projector. It returns a binding with `tracked`, `object`, `options`,
`destroyed`, and `destroy()`. Use `binding.tracked.rect`, `.state`, `.refresh()`,
or `.on(...)` when you need access to DOM tracking directly.

`dc.update()` synchronizes canvas position, renderer size, camera aspect, clipping,
and every bound object's position, uniform scale, and visibility. It does not
schedule frames or render the scene. Update camera controls before calling it.
Mode requests update `dc.mode` immediately; their CSS positioning change is
committed by `dc.update()` (or `dc.tickScrollOffset()` for low-level integrations)
immediately before projection. Call it in fixed mode too, so unpinning is checked.
The projector hides objects with missing/zero-size bounds; its visibility does
not depend on the tracker's `active` flag, since unpinned sticky content still
needs rendering. Hide child meshes when you want independent visibility control.

Each binding also clips its object and descendants to the tracked element's
rectangle by default, so the element acts as a window even when content moves
or grows beyond it. Use `dc.track(element, group, { clip: false })` to allow
overflow. With `WebGLRenderer`, clipping uses per-draw scissors on the existing canvas, intersects
the canvas viewport clip, and restores renderer state after each draw. Shared
materials are not modified. Children added or removed through Three.js's scene
graph methods automatically acquire or release clipping.
Overlapping clipping windows intersect; releasing a binding removes only its
window, regardless of the order in which bindings are destroyed.

This is an axis-aligned rectangular clip of the element's measured bounds;
CSS border radius, clip paths, and ancestor overflow masks are not included.
The WebGLRenderer scissor path applies to direct rendering with the projector's camera into the main canvas,
not offscreen/postprocessing passes or shadow maps. Set object render callbacks
before tracking; the binding chains them and restores them on release.
The low-level `projectTrackedObject()` helper only projects transforms and does
not install clipping.

`WebGPURenderer` uses four world-space planes on the tracked `ClippingGroup`,
derived from the projector camera and DOM rectangle. This also works on its
WebGL2 backend, preserves nested clipping, and needs no material or draw-callback
patches. The root must have `clipIntersection: false`; use a child group for
custom intersection clipping. The binding restores the root's previous planes
and enabled state on release. These planes also affect offscreen passes and
other cameras rendering that group; they describe the projector camera's view.
Shadow clipping follows the group's `clipShadows` setting (false by default).

A binding owns its tracker and restores the object's original position, scale,
and visibility on destroy. It never removes the object from the scene or disposes
its resources. Bindings are unique per object within a projector; release the
existing binding before reusing its object. Options are fixed at registration.
Destroying `binding.tracked` directly also releases its projection binding.

Advanced integrations can call `projector.bind(tracked, object, options)` after
attachment, which transfers the supplied tracker's
lifetime to that binding. The low-level projection functions are still exported
for custom integrations. Both the projector and canvas have terminal, idempotent
`destroy()` methods; subsequent `update()` calls are no-ops. New registrations
are rejected after destruction. The renderer, camera, scene, and Metri instance
remain caller-owned. Projector cleanup restores the renderer's scissor state from before its first update.

## Coordinates, scrolling, and events

- **Geometry:** `dc.geometry` is a stable snapshot until dimensions or padding
  change. `viewport` and `canvas` are viewport-space rectangles; `clip` is the
  visible viewport in canvas-local coordinates. All use CSS pixels, top-left
  origin, and Y pointing down. The Three.js adapter converts the clip to
  `WebGLRenderer`'s bottom-left origin; `WebGPURenderer` uses top-left coordinates
  on both backends. DPR remains a renderer setting owned by the application.
- **Modes:** any `fixed` request wins, followed by any `absolute` request, then
  `defaultMode`. `dc.requestMode(id, null)` releases a request. Sticky ancestors
  request fixed while pinned (or shortly before entry with prediction enabled);
  visible unpinned sticky elements and ordinary visible elements request absolute.
  This also applies when `defaultMode` is `fixed`: the fallback takes over only
  when no element requests a mode. Sticky `active`/`pinned` state still reports
  pinning, not visibility.
  Sticky tracking reuses the ancestor bounds read for pin detection, plus a
  cached descendant offset, so jumps across the entire pinned interval remain
  aligned. The frame update checks a changed scroll sample before writing canvas
  styles; unchanged samples reuse the last measurement. Ordinary elements use
  Metri's cached document bounds with that same frame scroll sample.
- **Sticky prediction (experimental):** `predictSticky` defaults to `1` frame.
  Set it to `false` to disable, or any finite non-negative number of frames (`0` also disables), and use
  `dc.setPredictSticky(frames)` at runtime. Prediction extrapolates recent
  scroll velocity using observed frame timing, with a 32 ms horizon cap and a
  128 CSS-pixel approach limit. It anticipates entry from either direction,
  clears stale velocity after a short stop or long stall, and uses a 2 px
  retention margin to reduce threshold flicker. Pass the animation-loop
  timestamp to `dc.update(time)`; it otherwise uses `performance.now()`.
  `dc.anticipatingSticky` reports speculative requests, independently of actual
  tracker `pinned`/`active` state. Bounds and object projection are never
  extrapolated, and exit from the pinned range is not predicted early.
  The range guard reads the direct parent's bounds near predicted entry and
  assumes that parent is the sticky containing block; use prediction disabled
  for more complex containing-block layouts. This is a timing heuristic for
  a single canvas, not a guarantee of visually exact compositor synchronization.
- **Measurement:** `createMetriCanvas` creates an inert `100lvh` ruler and removes
  it on destroy. Pass `viewportElement` to borrow your own fullscreen ruler.
  Ruler geometry and tracked bounds arrive asynchronously; viewport dimensions
  start at zero and `tracked.rect` starts as `null`. The projector hides objects
  until bounds are ready. With `autoUpdate: false`, call `metri.update()` before
  `dc.update()` in the application's render loop. Initial ResizeObserver delivery
  also runs independently of that loop.
  No hardcoded element ID is required. `new DynamicCanvas({ canvas })` instead
  defaults to native window scroll and `innerWidth`/`innerHeight`.
- **Events:** `dc.on('geometry', callback)` handles sizing changes;
  `dc.on('mode', callback)` handles mode changes. `update` handles slow state.
  `tracked.on('bounds', callback)` handles rect changes, including scroll and
  unbinding. Every `on()` returns an unsubscribe function. Continuous renderers
  read `tracked.rect` directly; demand renderers can invalidate on these events.
  `frame` supplies the controller's scroll sample before canvas positioning and
  projection; it is separate from the slow `update` event.
- **Refresh:** call `tracked.refresh()` after CSS or layout changes that move an
  element without resizing it, or change its sticky ancestry. This queues a
  bounds refresh for Metri's next update; it does not synchronously measure.
  Metri v3 registrations return handles: use `tracking.bounds` for cached reads,
  `await tracking.refresh()` for a fresh measurement, and `tracking.dispose()`
  to release ownership. In manual mode, keep the render loop running while
  awaiting refreshes. Ruler resize notifications update viewport geometry
  automatically. With native adapters, `dc.refresh()` reads the viewport directly.
- **Ownership:** initialize the injected Metri instance before creating the
  adapter/trackers. They only release their own registrations. Destroying the
  controller also destroys its bound trackers, restores the canvas inline styles
  it owned, and removes its own ruler. It does not remove your canvas or dispose
  your renderer, scene, assets, or Metri. Destroy is terminal and idempotent;
  create fresh instances when remounting. `bindCanvas(null)` and
  `tracked.setElement(null)` detach while retaining a reusable live instance.
- **Scope:** fullscreen canvas, vertical page scrolling, top-pinned CSS sticky,
  and perspective cameras. A custom ruler does not add nested scroll-container
  support. Projection assumes a unit-size footprint and an untransformed object
  parent. Sticky descendants must keep a stable offset within their sticky
  ancestor between layout refreshes. Camera zoom is supported. Native compositor
  scrolling can still run ahead of JavaScript; coordinating frame updates does
  not guarantee zero visual lag under main-thread stalls. Virtual scrolling must use the same scroll
  source in Metri and the canvas; `createMetriCanvas` wires that automatically.

## DynamicCanvas reference

`createMetriCanvas({ metri, ...options })` constructs a `DynamicCanvas` with Metri
scroll/resize sources and an owned fullscreen ruler. `new DynamicCanvas(options)`
uses native sources unless you supply replacements. Its `metri` option enables
tracking but does not by itself replace all native scroll/resize sources; the
factory is the normal choice when sharing Metri with a custom scroller.

| Option | Default / contract |
| --- | --- |
| `canvas` | Optional borrowed DOM canvas; may be bound later |
| `viewportElement` | Optional fullscreen measurement ruler; not a nested scroll root |
| `defaultMode` | `absolute` |
| `padding` | `0.25` viewport heights per vertical edge; finite and non-negative |
| `predictSticky` | `1` anticipated frame; `false` or `0` disables |
| `metri` | Required for `track()`; initialize before use |
| `scrollGetter`, `scrollListener` | Native window source unless injected; listener returns its unsubscribe |
| `viewportGetter`, `viewportListener` | Native dimensions/observation unless injected |

The Metri factory accepts `metri`, `canvas`, `viewportElement`, `defaultMode`,
`padding`, and `predictSticky`. The four custom source functions belong to the
`DynamicCanvas` constructor. When using virtual scrolling, ensure Metri and the
canvas read the same scroll source; otherwise tracker bounds and canvas placement
will disagree.

| Member | Contract |
| --- | --- |
| `geometry` | Cached `viewport`, `canvas`, and `clip` rectangles in CSS pixels |
| `canvas`, `viewportElement` | Current presentation canvas and measurement source |
| `mode`, `defaultMode`, `padding` | Readonly resolved settings; change via methods |
| `predictSticky`, `anticipatingSticky` | Prediction setting and whether any request is speculative |
| `bindCanvas(canvas \| null)` | Bind/rebind/detach a presentation canvas; restore previous owned styles |
| `setViewportElement(element \| null)` | Replace the ruler; `null` selects `window` |
| `setDefaultMode(mode)` | Set fallback when there are no active requests |
| `requestMode(id, mode \| null)` | Add/update/remove an independent positioning request |
| `setPadding(fraction)` | Set the baseline shared vertical overscan |
| `requestPadding(owner, fraction \| null)` | Require minimum overscan for an object owner, or release its request; effective `padding` is the maximum of the baseline and all requests |
| `setPredictSticky(false \| frames)` | Adjust experimental entry prediction |
| `refresh()` | Refresh viewport geometry and notify observers |
| `setProjector(projector \| null)` | Attach or replace the owned projector; destroys the previous one |
| `track(element, target, options?)` | Create an owned tracker and delegate binding to the projector |
| `update(time?)` | Synchronize placement and call the projector; does not draw |
| `tickScrollOffset(time?)` | Synchronize scroll placement for lower-level integrations |
| `destroy()` | Release controller-owned state, projector, tracking, and observers |

Do not manually request fixed mode merely to match an element's current sticky
state; observation already contributes that request. `requestMode()` is for an
additional independent owner. Release your request with the same ID and `null`.

## ThreeProjector and custom adapters

`new ThreeProjector({ renderer, camera })` accepts a classic `WebGLRenderer` or
`WebGPURenderer` and a perspective camera. Attach it with `dc.setProjector()`.
Bindings also expose a library-managed `quad: Object3D` and `valid`. Use
`dc.track(element, { depth: 4 }).bindQuad(mesh)` to fit a consumer-owned unit plane
automatically; see [projected quads](./projected-quad.md) for ownership and native
Three.js snapshot copying.

The projector exposes `renderer`, `camera`, `size`, `bindings`, `destroyed`, `bind()`,
`update()`, `updateProjection(geometry)`, and `destroy()`.

`bindings` returns a stable live array, typed as `readonly`, in registration order, containing
the original `ThreeBinding` handles. Saved references reflect additions and
removals automatically. Each handle exposes its `object`, `tracked` DOM
element/bounds, and resolved `options`. Remove a binding through its `destroy()`
method. Read-only protection is enforced by TypeScript only; JavaScript callers
must not mutate the array directly. Use `[...projector.bindings]` for an explicit
snapshot, including when destroying bindings during iteration so that removals
do not shift the indexes of the array being iterated.

`update()` synchronizes renderer size/scissor and projects bindings.
`updateProjection()` only maps objects into supplied geometry; ThreeDOM uses this
when it already owns render sizing and targets. Neither method draws a scene.

The exported low-level helpers are useful only when building an adapter:

| Helper | What it does |
| --- | --- |
| `projectTrackedObject(object, rect, camera, geometry, options?)` | Sets position/uniform scale; returns `false` for missing or zero-size geometry; installs no clip and does not set visibility |
| `resizeThreeCanvas(renderer, camera, geometry)` | Synchronizes drawing-buffer CSS dimensions and camera aspect without overwriting canvas CSS |
| `syncThreeCanvas(renderer, dc)` | Synchronizes scroll placement and the shared viewport scissor; does not project or render |
| `findStickyAncestor(element)` | Finds the nearest sticky element, including the element itself |

Keep the application's DPR setting explicit on the standalone path; ThreeDOM's
`maxPixelRatio` option does not apply to an independent projector.

A non-Three renderer can implement the exported `Projector` / `ProjectionBinding`
contracts and use `DynamicCanvas` from `portalgl/track`. Core does not import Three.js.
The adapter must establish clear ownership of the tracker passed to `bind()`,
restore borrowed state on destruction, and reject invalid attachment before
mutating its previous owner. See [the interface source](https://github.com/joyco-studio/portalgl/blob/main/packages/track/projector.ts)
for the structural contract.
