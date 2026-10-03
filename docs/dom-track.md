---
title: DOM tracking
description: Put independent Three.js views and shared-scene objects into a DOM layout, with one renderer and one application-owned loop.
group: Three
kind: class
exports: [ThreeDOM, ThreeView, ThreeScene, ThreeBinding]
---

`ThreeDOM` connects HTML layout to Three.js rendering. A product card can contain
its own scene and camera. A page can also place several objects from one shared
scene over different HTML elements. Both approaches can run together on the same
renderer, using your existing assets, animation loop, and TSL effects.

The DOM decides **where content belongs**. Your scenes decide **what it looks
like**. ThreeDOM measures and places that content, selects the appropriate canvas
strategy, and draws the registered layers when you call `render()`.

[gl-sync](https://glsync.joyco.studio/) demonstrates the original tracking engine.
This guide uses its extracted PortalGL API.

## Choose what an element represents

The most useful distinction is between a **view** and an **object binding**.

| You want | Use | What follows the DOM element |
| --- | --- | --- |
| A model preview or independent 3D card | `dom.addView(element, { scene, camera })` | A complete scene's viewport; its camera aspect follows the element |
| Several objects that share a camera, lighting, depth, and effects | `dom.addScene({ scene, camera }).track(element, object)` | An object's position and uniform scale within the shared scene |
| Cached bounds or sticky state without rendering | `TrackingContext` and `TrackedElement` | A rectangle and tracking state |
| DOM projection within an application-owned rendering sequence | `createMetriCanvas()` and `ThreeProjector` | Canvas placement and scene-object transforms |

A view does not move its scene objects to match the page. It moves and sizes the
window through which that scene is rendered. A binding leaves the shared camera
in charge and moves an object to the position corresponding to its DOM anchor.

```flow title="Choose what an element represents"
flow TD
    element["DOM element"] --> choice{"What does it anchor?"}
    choice -->|"A whole scene"| view["ThreeDOM.addView"]
    choice -->|"An object"| shared["ThreeDOM.addScene"]
    shared --> binding["ThreeScene.track"]
    view --> viewport["Size and place viewport"]
    binding --> object["Position and scale object"]
    viewport --> frame["ThreeDOM.render"]
    object --> frame
```

Use one shared scene when objects must interact. Two separate scenes are layers:
they do not share depth, lighting, shadows, or a post-processing history even if
they use the same renderer.

## The pieces and their responsibilities

| Interface | Responsibility |
| --- | --- |
| `Metri` | Cache measurements and provide a common scroll source |
| `TrackedElement` | Expose an element's cached viewport rectangle and sticky state |
| `TrackingContext` | Coordinate tracking without requiring a canvas |
| `DynamicCanvas` | Position a shared canvas and resolve its fixed/absolute mode |
| `ThreeProjector` | Map DOM rectangles to object transforms and clipping |
| `ThreeDOM` | Coordinate those pieces, cameras, targets, and layer rendering |
| `RenderPipeline` | Run your scene passes and TSL effect graph for one registration |

You create the scenes, cameras, renderer, assets, and frame loop. ThreeDOM creates
the tracking and rendering infrastructure it needs; you do not separately attach
a projector to its canvas.

```flow title="The pieces and their responsibilities"
flow TD
    app["Application"] --> assets["Scenes, cameras, assets"]
    app --> loop["One frame loop"]
    app --> dom["ThreeDOM"]
    metri["Metri"] --> tracks["TrackedElement bounds"]
    dom --> tracks
    dom --> placement["Canvas placement"]
    tracks --> projection["Object projection"]
    assets --> drawing["Scene or pipeline draw"]
    loop --> dom
    projection --> drawing
    placement --> drawing
    drawing --> output["Clipped canvas output"]
```

## Install and import

```sh
pnpm add portalgl @joycostudio/metri@latest three
```

The package requires Three `>=0.184.0`, with no upper version bound. Examples use the WebGPU renderer
and node materials from `three/webgpu`; that renderer can also select its WebGL2
fallback. A classic `WebGLRenderer` uses the [standalone projector](./dom-primitives.md#own-the-rendering-sequence).
Metri v3 is required for tracking; its registration handles differ from v2.

| Import | Use it for |
| --- | --- |
| `portalgl/three` | ThreeDOM, ThreeProjector, and all tracking primitives |
| `portalgl/track` | Renderer-independent tracking; does not load Three.js or React |

The tracking exports are the same implementations in both entry points. Three.js
and Metri remain external peers so your application shares its own instances and
GPU resources. Imports are SSR-safe; construct DOM controllers after mounting.

## A complete independent view

Give the view an explicit, borderless, padding-free size. Keep the shared canvas's
containing block at document origin, even if development currently uses native
WebGPU: the same setup must also work on the WebGL2 fallback.

```html
<main id="page">
  <div id="card-view" aria-hidden="true"></div>
  <p>A model preview can sit beside ordinary accessible HTML.</p>
</main>
```

```css
body { margin: 0; }
#page { position: relative; min-height: 100vh; }
#card-view { width: 320px; max-width: 100%; height: 240px; }
```

Run this after the DOM exists. It creates a view, prepares its first draw, starts
one loop, and returns a cleanup function to the page owner.

```ts
import { Metri } from '@joycostudio/metri'
import { ThreeDOM } from 'portalgl/three'
import {
  BoxGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  PerspectiveCamera,
  Scene,
  WebGPURenderer,
} from 'three/webgpu'

export async function mountCard(container: HTMLElement, element: HTMLElement) {
  const metri = new Metri({ autoUpdate: false })
  metri.initialize()

  const renderer = new WebGPURenderer({ alpha: true, antialias: true })
  await renderer.init()
  renderer.setClearColor(0, 0)

  const scene = new Scene()
  const camera = new PerspectiveCamera(45, 1, 0.1, 100)
  camera.position.z = 3
  const geometry = new BoxGeometry(1, 1, 1)
  const material = new MeshBasicNodeMaterial({ color: '#5274ff' })
  const cube = new Mesh(geometry, material)
  scene.add(cube)

  const dom = new ThreeDOM({ renderer, metri, container, maxPixelRatio: 2 })
  dom.addView(element, {
    scene,
    camera,
    onFrame: ({ delta }) => {
      cube.rotation.y += delta * 0.5
    },
  })

  function dispose() {
    renderer.setAnimationLoop(null)
    dom.destroy()
    metri.disposeAll()
    geometry.dispose()
    material.dispose()
    renderer.dispose()
  }

  try {
    await dom.prepare()
  } catch (error) {
    dispose()
    throw error
  }

  renderer.setAnimationLoop((time) => {
    metri.update()
    dom.update(time)
  })

  return dispose
}
```

The renderer is initialized before constructing ThreeDOM. ThreeDOM supplies the
view's canvas and camera aspect; application code does not call `setSize()` or
`renderer.render()` for this registration. `prepare()` is optional, but moves
initial target and draw setup ahead of first presentation.

## Registered artistic ticks

Register `onFrame` with `addView()` or `addScene()` to keep animation with the
scene that owns it. Call `dom.update(time)` from your existing loop. XYZ refreshes
tracking, placement, DOM-view camera aspect, and view activity, runs the registered
callbacks, then renders. **All callbacks finish before any registration draws.**
Callbacks are synchronous and run in their owners' registration order.

```ts
const view = dom.addView(element, {
  scene,
  camera,
  onFrame: ({ time, delta }) => {
    cube.rotation.y += delta * 0.5
    // time is also available for animation tied to the application's clock.
    material.opacity = 0.75 + Math.sin(time * 0.001) * 0.25
  },
})

renderer.setAnimationLoop((time) => {
  metri.update() // Flush queued measurements when autoUpdate:false.
  // Update scroll inputs and camera controls before placement.
  dom.update(time)
})

// Removes the callback with its owner; scene assets remain application-owned.
view.destroy()
```

```seq title="Registered artistic ticks"
sequence
    participant app ["Application loop"]
    participant dom ["ThreeDOM"]
    participant artist ["Registered onFrame callbacks"]
    participant draw ["Renderer or pipeline"]
    app->>dom: update(time)
    dom->>dom: refresh tracking, placement and view activity
    dom->>artist: run eligible ticks in owner registration order
    artist->>artist: animate scene content and uniforms
    dom->>dom: recheck final render eligibility
    dom->>draw: render views, then shared scenes
    dom->>dom: restore renderer state and notify activity
```

### Eligibility and shared animation ownership

Each Three.js `Scene` may have **one** `onFrame` owner within a coordinator.
Registering a second callback for the same scene throws before acquiring tracking
or canvas resources. Different scenes may each register their own callback.

For independent views, that callback runs when **any view of its scene** is
active, including rendering margins and clip padding. The callback owner can be
offscreen while another view of the same scene is visible. This keeps one simulation
running once for multiple cameras without making a visible mirror depend on the
owner view's visibility:

```ts
dom.addView(primaryElement, { scene, camera: primaryCamera, onFrame: animateScene })
dom.addView(mirrorElement, { scene, camera: mirrorCamera })
```

If that scene has an `addScene()` registration, its callback runs every `update()`
call, even when the scene was culled in the previous render. Shared-scene culling
depends on the transforms produced by the callback; gating the tick on the previous
`active` value could prevent offscreen content from ever returning. Do not add that
gate yourself inside a shared-scene callback.

Destroying the callback's owner removes it even if other registrations still use
the scene. Ownership is not transferred automatically; a new registration can
then supply `onFrame`. Callbacks are fixed at registration time. Use mutable
application state inside the callback for pause controls or changing behavior.

### Timing

The exported `ThreeFrameInfo` contains readonly `time` and `delta`:

| Field | Contract |
| --- | --- |
| `time` | The finite timestamp passed to `update()`, in milliseconds; defaults to `performance.now()` |
| `delta` | Seconds since this callback's preceding tick, clamped to `[0, 0.1]` |

`delta` is zero on a callback's first tick and on its first tick after an `update()`
skipped it for inactivity. A long gap between calls is capped at 100 ms, including
when the host suspends the whole loop. Backward timestamps produce zero delta and
establish a new baseline. Each non-nested `update()` call is a frame, even if its
timestamp equals the previous one.

Use `delta` for animation that pauses while inactive, and `time` for animation
that intentionally follows the absolute application clock. The timing object is
reused per callback; copy its numeric values if you need to retain a snapshot.
XYZ does not schedule frames or inspect `document.hidden`; hidden-tab and strict
viewport interaction policies remain with the host.

### Frame mutations and errors

Eligibility and callback order are snapshotted after placement. Destroyed owners
are skipped, including owners removed by an earlier callback. Callbacks added
during a tick first run on the next `update()`; their registrations can already
participate in the current render. Rendering rechecks clipping, margins, and
scene state after all ticks.

Nested `update()` calls are ignored, as are `update()` calls during preparation or
rendering. Calling `render()` inside a tick is also ignored; `prepare()` inside a
tick rejects. If a tick throws, the remaining ticks and drawing are skipped, the
error propagates, and tick clocks reset. Already-applied application mutations
are not rolled back. The next frame can run normally. Errors during rendering or
activity notification propagate without resetting clocks for ticks that already
completed. Destroying the coordinator during a tick stops remaining callbacks and drawing.

Keep placement inputs such as scroll and camera controls before `update()`. Animate
children of DOM-projected roots in `onFrame`; the projector owns each root's
placement. Application work independent of XYZ can run on either side.

## Manual frame orchestration

Each frame measures, updates placement, then draws. Put camera-control updates
before projection, and animate children of tracked roots after projection.

```ts
renderer.setAnimationLoop((time) => {
  metri.update()       // Flush queued measurements with autoUpdate:false.
  // Update camera controls here, if used.
  dom.advance(time)    // Update bounds, canvas placement, and shared bindings.
  // Animate scene content and effect uniforms here.
  dom.render()        // Draw registered views, then shared scenes.
})
```

```seq title="One loop, three phases"
sequence
    participant app ["Application"]
    participant metri ["Metri"]
    participant dom ["ThreeDOM"]
    participant draw ["Renderer or pipeline"]
    app->>metri: update queued measurements
    app->>app: update camera controls
    app->>dom: advance(time)
    dom->>dom: track, position canvas, project objects
    app->>app: animate content and uniforms
    app->>dom: render()
    dom->>draw: render views, then shared scenes
    dom->>dom: restore borrowed renderer state
```

`advance()` does not render or create an animation loop. `render()` does not replace
`advance()`. Keeping them separate lets your animation consume the current bounds
and lets your effects see the updated scene in the same frame. `advance()`,
`render()`, and `prepare()` never invoke registered artistic ticks. Use either
this manual flow or `update()` for a given frame; calling both draws twice.

Inside `render()`, ThreeDOM first resolves visibility, viewports, and clipping
from cached bounds, then clears and executes the resulting passes. The shared
canvas is cleared at one point before drawing. Pass records are reused between
frames. Register new content and change layout before `render()`; registrations
added by rendering callbacks participate in the next frame. Destroyed
registrations are skipped even if they were already included in the frame.

### Offscreen frame cooling

Independent views are culled against their clipping window and canvas bounds.
Native WebGPU skips offscreen local canvases. The WebGL2 shared canvas clears
once after its last visible view disappears, then skips rendering until a view
returns, its buffer size/DPR changes, or the renderer's clear color/alpha changes.
This happens automatically inside `render()`, including after removing the last
view. Each view starts rendering within its `scrollMargin` above or below the
viewport. Local canvases and absolute shared canvases carry these prepared pixels
onscreen with the DOM as it scrolls.

```ts
const view = dom.addView(element, { scene, camera, scrollMargin: 0.5 })
view.scrollMargin = 0.15 // Change the margin without re-registering the view.
```

`scrollMargin` is a finite, non-negative fraction of the viewport height on each
vertical edge: `0.15` (the default) is 120px above and below an 800px viewport;
`0` renders only when the clipped view intersects the viewport. It works on both
backends and in fixed and absolute shared-canvas modes. Horizontal culling is
unchanged. The DOM clip window and camera framing stay intact; `clipPadding`
still controls how far drawing can extend beyond the explicit clip element.

WebGL2 automatically allocates enough vertical canvas overscan for the largest
registered view margin, respecting any larger canvas `padding`. Reducing a margin
or removing a view releases that requirement on the next advance/render. This
uses more buffer memory and draws nearby offscreen views. Native WebGPU renders
into each view's existing local canvas.

When a WebGL2 view becomes eligible to render, including inside its margin,
ThreeDOM requests `absolute` canvas positioning before drawing. This overrides
a `fixed` fallback without waiting for the view to enter the viewport. When no
view is eligible, ThreeDOM releases that request on the next render.

Pinned views, sticky prediction, and explicit `fixed` requests retain priority.
While the shared canvas is fixed, offscreen views still render within their
margins, but their pixels do **not** move with the scrolling DOM: another render
is needed to reposition them. One shared canvas cannot keep pinned and scrolling
content aligned simultaneously between renders. In absolute mode, overscan
covers scrolling within the prepared area; a jump beyond it still needs a frame.

Shared scenes registered with `addScene()` also cool automatically when none of
their content can reach the viewport plus their own `scrollMargin`. Shared scenes
and views both default to `scrollMargin: 0.15`. Both use the
same viewport-area calculation in fixed and absolute modes. Canvas padding and
other registrations' margins never expand a scene's visibility area.

```ts
const world = dom.addScene({ scene, camera }) // Prepare content within a 15% margin.
world.scrollMargin = 0 // Opt into strict viewport visibility.
```

An absolute canvas can carry prepared margin pixels onscreen during scrolling;
a fixed canvas still needs another render after scrolling. A margin of zero
requires another render when previously offscreen content enters the viewport.
The shared canvas grows to accommodate shared-scene margins on both backends,
plus view margins on WebGL2; reducing margins or removing registrations releases
those requirements on the next advance/render.

Pass selection
first checks cached clipping windows, pruning entire offscreen subtrees. If this
rules out all content, it skips world-matrix updates and frustum construction too.
Otherwise it uses current scene/camera transforms and Three.js bounding-sphere
tests, including untracked meshes. A scratch projection restricts the culling
frustum to the registration's render area without changing the render camera. With `clip: false`, geometry may remain visible
beyond its DOM anchor and still needs the geometry check. No objects
are hidden by this check, so offscreen shadow casters remain available whenever
the scene renders.

This check is conservative: backgrounds (including `backgroundNode`), pipelines,
custom scene `onBeforeRender`/`onAfterRender` hooks, XR, LODs, bundles and unsupported
drawable types keep their passes eligible. Mesh bounds must remain valid, following
Three.js's normal frustum-culling contract; `frustumCulled = false` also prevents
rejection by mesh bounds. Conservative bounds may keep a scene rendering
slightly beyond the screen edge.

Tracking and projection continue while a scene is offscreen. Visibility is derived
immediately before each shared scene is drawn, so earlier passes can change its
transforms without leaving a stale visibility decision. Scrolling, camera changes,
child transforms and scene additions can restore rendering without a wake API.
When the last eligible pass disappears, the shared target clears once. Other
eligible views and scenes continue rendering in their usual order.

For a direct shared scene without custom scene hooks, the matrix traversal used
by the visibility check is reused for that draw. The coordinator temporarily
disables `scene.matrixWorldAutoUpdate` and installs a one-shot `onBeforeRender`
hook that restores automatic updates immediately after Three.js's matrix-update
stage. Object callbacks and nested host renders therefore see the original
behavior. A `finally` block also restores it if rendering fails before the hook.
Scenes with automatic updates already disabled retain their caller-managed
matrices. Pipelines, XR, custom scene hooks, and independent views keep their
normal renderer-managed updates.

The coordinator preserves borrowed renderer state and never changes the host's
animation loop. The host may keep rendering to its own targets with the same
renderer. Painting independently into the coordinator's canvas still requires an
explicit compositing order: renderer-state restoration does not restore cleared
pixels.

Cooling skips GPU rendering and canvas presentation; it does not stop the
application's ticker. Chrome's Rendering FPS overlay measures presented frames,
not `requestAnimationFrame` callbacks. Three.js r185's `WebGPURenderer` also runs
an internal animation loop on both backends, even with no application callback.
Use a Performance recording to distinguish callback activity from GPU rendering.

### Why does advance accept time?

`time` is an **absolute timestamp in milliseconds**, such as the one supplied by
`setAnimationLoop` or `requestAnimationFrame`. It is optional and defaults to
`performance.now()`; it is not an animation delta or a required simulation clock.

The shared canvas uses elapsed time between samples to estimate scroll velocity
for experimental sticky-entry prediction. Local-canvas tracking does not need
that timestamp. Passing your loop's timestamp keeps the shared placement logic on
the same clock as the rest of the frame. Bounds themselves are never predicted.
See [sticky prediction](./dom-primitives.md#coordinates-scrolling-and-events).

## Independent DOM views

```ts
const view = dom.addView(element, { scene, camera })
```

A `ThreeView` owns the association between one host element and one scene/camera
pair. Its camera aspect follows the **full host width divided by height**, even
when the view is partly outside the viewport or clipped. Scene contents keep their
local coordinates; different views can have different cameras and animation.

On native WebGPU, ThreeDOM appends a local canvas to the host. The canvas fills
the host and ignores pointer events. A static host temporarily becomes
`position: relative`; its previous inline position is restored when released.
On WebGL2, the view occupies a viewport within the shared canvas instead.

A view with no measured rectangle or non-positive size is skipped. Its clipped
bounds are culled against the viewport expanded vertically by `scrollMargin`.
Scrolling alone does not resize view targets.
Size changes and capped device-pixel-ratio changes do.

### Read bounds, rebind, and remove

```ts
const rect = view.tracked.rect // null until a measurement is available
if (rect) console.log(rect.width, rect.height)

view.tracked.setElement(nextElement) // Moves the native canvas too.
view.tracked.refresh()               // After a layout/sticky-ancestry change.
view.tracked.setElement(null)         // Detach while keeping the view reusable.
view.destroy()                       // Terminal: release this registration.
```

Rebinding to another view's occupied host throws before changing the current
binding. `destroy()` is idempotent. It restores borrowed host/camera state and
releases Xyz-owned resources; it does not dispose scene assets or your pipeline.

`tracked.state.active` means visible for ordinary elements and **pinned** for
sticky elements. It is not a universal visibility flag. Use rectangle intersection
for custom culling, or let ThreeDOM do it.

## Mix views and shared scenes

A `ThreeScene` is a registration handle for a shared scene. Its `track()` method
returns a `ThreeBinding`, connecting one direct child of that scene to a DOM
anchor. Add the object to the scene before tracking it.

This example continues with an initialized `dom`. The unit-size root establishes
the projected footprint; animation happens on its child mesh.

```ts
import {
  BoxGeometry,
  Group,
  Mesh,
  MeshBasicNodeMaterial,
  PerspectiveCamera,
  Scene,
} from 'three/webgpu'

const worldScene = new Scene()
const worldCamera = new PerspectiveCamera(45, 1, 0.1, 100)
const anchor = new Group()
const geometry = new BoxGeometry(1, 1, 1)
const material = new MeshBasicNodeMaterial({ color: '#ffb357' })
const mesh = new Mesh(geometry, material)
anchor.add(mesh)
worldScene.add(anchor)

const world = dom.addScene({ scene: worldScene, camera: worldCamera })
const binding = world.track(objectElement, anchor, {
  depth: 4,
  fill: 0.6,
  clip: false,
})

// In the existing loop, after dom.advance(time):
mesh.rotation.y = time * 0.0005
// The existing dom.render() draws this scene too.
```

`depth: 4` places the anchor on a plane four world units in front of the camera,
in camera-local coordinates. `fill: 0.6` gives a unit-size object a projected size
of 60% of the anchor element's **smaller dimension**. It is a uniform scale, not a
stretch to both width and height. Normalize arbitrary models in a child group
if their authored footprint is not one unit.

ThreeDOM owns a bound root's position, scale, and visibility. Animate a descendant
to avoid overwriting those projected transforms. Keep the scene root
untransformed. Each view or shared scene needs its own perspective camera.

Each binding also exposes a live `quad`, an unparented Three.js `Object3D` whose
position, quaternion, and scale describe the full projected rectangle, independent
of `fill`. Use `world.track(element, { depth: 4 })` to track only this rectangle,
then `binding.bindQuad(mesh)` to automatically fit a consumer-owned unit-plane mesh.
Check `binding.valid` before reading its dimensions; see the
[projected quad documentation](./projected-quad.md).

Several `world.track()` calls share the scene's camera, lighting, depth, and
pipeline. Separate `addScene()` registrations get separate depth and effect
passes. They may use the same geometry and texture assets, but remain separate
composition layers.

### Shared-object clipping

Object bindings default to `clip: true`. With `WebGPURenderer` on either backend,
use a `ClippingGroup` as the tracked root. Ordinary groups are accepted with
`clip: false`, as above. The planes clip the object's subtree during scene
rendering; post-processing can subsequently spread outside that footprint.

```ts
import { ClippingGroup } from 'three/webgpu'

const anchor = new ClippingGroup()
anchor.add(mesh)
scene.add(anchor)

// Give materials in different clipped groups distinct stable cache keys on r184/r185.
const originalKey = material.customProgramCacheKey.bind(material)
material.customProgramCacheKey = () => `${originalKey()}:${anchor.uuid}`

const binding = world.track(element, anchor, { depth: 4, fill: 1 })
```

Here `scene` is the same scene registered as `world`, and `material` belongs to
this clipped subtree. Configure the key before first use; share materials within
one clipped group, not between independently clipped groups. Geometry and textures
can still be shared. This avoids a Three r184/r185 clipping-uniform cache collision.
Keep the tracked group's `clipIntersection` false; use a child group for a custom
intersection. The [primitive reference](./dom-primitives.md) explains the clipping
implementation and classic WebGL limitations.

## View clipping

A view's optional `clip` is a **second DOM element**, independent of its host.
The host controls framing and target size; the clip element controls the final
visible window. This is useful for a sticky hero whose visible window scrolls
away while the hero remains pinned.

```ts
const view = dom.addView(heroElement, {
  scene,
  camera,
  clip: scrollingWindowElement,
  clipPadding: 0,
})

view.clipPadding = 0.1
view.clip?.setElement(nextWindowElement)
view.clip?.refresh()
```

```flow title="View clipping"
flow TD
    host["Host rectangle"] --> camera["Camera aspect and target size"]
    camera --> pixels["Scene or pipeline output"]
    clip["Clip rectangle"] --> padding["Expand by clipPadding"]
    padding --> intersect["Intersect with host"]
    pixels --> scissor["Final output scissor"]
    intersect --> scissor
    scissor --> visible["Visible pixels"]
```

The final window is the expanded clip rectangle intersected with the full host.
It never enlarges or reframes the view. `clipPadding` is a fraction of the clip's
width and height **per edge**, not pixels. For a 200 × 100 clip:

| Padding | Expansion | Window before intersecting the host |
| --- | --- | --- |
| `0` | None | 200 × 100 |
| `0.25` | 50px left/right, 25px top/bottom | 300 × 150 |
| `0.5` | 100px left/right, 50px top/bottom | 400 × 200 |

The coordinator default is `0.25`. A registration can override it, and its handle
can change the value at runtime. Values must be finite and non-negative.

If an assigned clip is unbound, unmeasured, or has an empty intersection, the
view is not drawn. Previously visible clipped pixels are cleared. Rebinding
`view.clip` restores that same clipping tracker. Omitting `clip` at registration
creates no clip tracker (`view.clip === null`); it cannot later be added by
assigning to the handle.

A view's `clip: HTMLElement` and an object's `clip: boolean` are different APIs.
View clipping crops the final output, including effects. Object clipping cuts
geometry within a shared scene. Canvas `padding` is different again: it adds
vertical overscan around the shared canvas to support scrolling. `scrollMargin`
controls when an individual view or shared scene renders as it approaches the
viewport; it does not expand explicit clipping windows.

## How rendering differs by backend

The backend is chosen by the initialized `WebGPURenderer`; ThreeDOM inspects it
and chooses a canvas strategy. It does not create another renderer or animation
loop. Load Inspector's backend override before `renderer.init()` if your app uses it.

| | Native WebGPU | WebGL2 fallback |
| --- | --- | --- |
| `dom.mode` | `multi-canvas` | `shared-canvas` |
| Independent views | One local canvas per view | Viewport/scissor on one shared canvas |
| Shared scenes | Transparent overlay on the original canvas | Layers on that same shared canvas |
| GPU resource owner | The supplied renderer/device | The supplied renderer/context |
| `dom.sharedCanvas` | `null` until the first shared scene | Available immediately |

```flow title="How rendering differs by backend"
flow TD
    renderer["Initialized WebGPURenderer"] --> backend{"Actual backend"}
    backend -->|"WebGPU"| local["Local view canvases"]
    backend -->|"WebGL2"| shared["One shared canvas"]
    local --> overlay["Shared-scene overlay when needed"]
    shared --> layers["Views then shared scenes"]
```

Views render first, followed by shared scenes in registration order. Each shared
scene begins with fresh depth/stencil. Keep scene backgrounds null and preserve
pipeline alpha for transparent overlays. An opaque background covers earlier
content. A separate shared scene cannot depth-test against an earlier scene.

Native shared scenes require `alpha: true`. Their overlay uses `z-index: 1` by
default; keep view hosts below it in a compatible stacking context. The shared
canvas remains allocated after its last scene is removed, until `dom.destroy()`.
Subsequent rendering clears stale content.

The shared controller starts in `absolute` mode. Active sticky requests can move
it to `fixed`; call `advance()` in either mode. Its default vertical overscan is
25% of the viewport height per edge. `dom.sharedCanvas?.setPadding(0.5)` adjusts
that baseline overscan. The effective padding is at least the largest shared-scene
`scrollMargin`, plus view margins on WebGL2. This buffer capacity does not change
any registration's visibility margin. Do not attach another projector or canvas controller to it.

## Use a TSL post-processing pipeline

Register the pipeline alongside its scene and camera:

```ts
const world = dom.addScene({ scene, camera, pipeline })
// Or use a separate scene/camera/pipeline for a view:
const view = dom.addView(element, { scene: cardScene, camera: cardCamera, pipeline: cardPipeline })
```

The application still calls `dom.render()` once. ThreeDOM invokes the registered
pipeline instead of the direct scene draw, sizes its destination, and composes
the output. You do not need the standalone projector just because you have
post-processing.

There is no coordinator-level pipeline default or factory API. Each registration
owns its association with a caller-owned pipeline. Use your own creation function
to build the same effect setup for several registrations; each needs separate
scene passes and temporal history. See the [pipeline guide](./dom-pipelines.md) for
bloom, output color, alpha, resolution, and cleanup examples.

## Prepare views

`await dom.prepare()` initializes the actual rendering path of every sized
independent view, including offscreen views and those hidden by a clip window.
It draws each scene or pipeline while canvas presentation is temporarily hidden,
then reconstructs the normal visible composition and restores visibility together.

```ts
// Load assets, initialize the renderer, and register views first.
const prepared = await dom.prepare()
console.log(`${prepared} independent views prepared`)
// Start the application's frame loop afterward.
```

This does not download assets, expose invisible scene objects, or enumerate every
possible material variant. Missing and zero-size hosts are skipped. The result
counts independent views; eligible shared scenes render in the final normal frame. `prepare()` preserves existing
canvas visibility styles, so a canvas hidden by the app stays hidden.

Pause your application loop during preparation. ThreeDOM suppresses `dom.render()`
while preparing, but it cannot pause other direct renderer calls or your own
scene mutations. Do not add views, scenes, or bindings until it settles. Calls to
`prepare()` cannot overlap. Retry after failure or rerun after adding assets or
changing layout, once the previous operation has settled.

### Cancellation and teardown

```ts
const controller = new AbortController()
const preparing = dom.prepare({ signal: controller.signal })

// If the page is removed before preparation completes:
controller.abort()
try {
  await preparing
} catch (error) {
  if (!(error instanceof DOMException && error.name === 'AbortError')) throw error
} finally {
  dom.destroy()
  // Now release caller-owned pipelines, scene assets, Metri, and renderer.
}
```

Cancellation is checked around measurement and between draws; it cannot preempt a
synchronous draw or already submitted GPU work. Destroying during preparation
removes registrations and defers affected resource disposal until preparation
unwinds. Keep the renderer and caller-owned assets alive until the promise settles.
An application failure restores borrowed rendering/presentation state and rejects
the promise; release the owner or retry preparation before resuming normal drawing.

## Ownership and cleanup

| Owner | Releases |
| --- | --- |
| `view.destroy()` | View trackers, local canvas/target, intermediate output, host positioning, borrowed camera aspect |
| `binding.destroy()` | Its tracker and clipping, restoring the object's position, scale, and visibility |
| `world.destroy()` | All its bindings, intermediate output, and borrowed camera aspect |
| `dom.destroy()` | All registrations, shared placement, owned rulers/subscriptions, and original canvas placement/style/size |
| Application | Metri, renderer, pipelines, graph passes, geometries, materials, textures, controls, and its loop |

Removing a binding leaves the object in its scene. Removing a view or world does
not dispose reusable GPU assets. Sharing an asset across registrations means its
application owner must keep it alive until the last consumer is finished.

Stop the loop first. If preparation is pending, abort and await it. Destroy the
coordinator next, then dispose resources you own. Destroyed coordinators and
registrations are terminal; create new ones when remounting. In React, construct
inside an effect and use an asynchronous owner that handles unmount during setup;
never construct controllers in render. Strict Mode replay must create fresh owners.

During `render()`, the coordinator restores borrowed canvas/render/output targets,
viewport/scissor state, and clear policy. The pipeline path also restores the
public renderer state used by its passes. This does not undo arbitrary mutations
inside your own callbacks or repair application-owned effect history after errors.

## Activity events

Views and shared-scene registration handles expose `active`, `on()`, `once()`,
and `off()`:

```ts
const view = dom.addView(element, { scene, camera })
const stopListening = view.on('active', () => startAnimation())
view.on('inactive', () => pauseAnimation())

// The same events are available on handles returned by addScene().
const isEligible = view.active
stopListening()
```

You can also pass `onActive` and `onInactive` when creating a view or shared scene:

```ts
const view = dom.addView(element, {
  scene,
  camera,
  onActive: () => startAnimation(),
  onInactive: () => pauseAnimation(),
})
```

These callbacks subscribe to the same events as `on()`, with identical timing and
cleanup. They receive no arguments. To remove one early, pass the original
callback to `view.off('active', callback)` or `view.off('inactive', callback)`.

`active` means eligible to render, including `scrollMargin` and the existing
clipping/culling rules. It starts `false`. For DOM views, `advance()` refreshes
`active` from the current tracked bounds so application animation can read it
before rendering. `render()` rechecks eligibility, including changes made after
`advance()`. Shared-scene activity is still evaluated during `render()`, using
the latest scene transforms.

```ts
dom.advance(time)
if (!document.hidden && view.active) tickSimulation()
dom.render()
```

This retains rendering margins and clip padding; a strict viewport-only
interaction gate remains application-owned. Rebinding elements or changing
margins after `advance()` requires another advance before reading current activity.
Updates during preparation or render callbacks do not refresh activity.

Events remain tied to rendered frames: `advance()` does not emit them, and
transient activity changes between renders do not produce transitions.
Events fire only when render eligibility differs from the last notified state,
after the normal frame restores the caller's renderer state.
Subscribing does not replay the current state; read
`active` when attaching to an existing registration. Callback changes participate
in subsequent frames. Nested `render()` calls are ignored.

Offscreen preparation draws do not activate views; `prepare()`'s final normal
frame evaluates activity. Shared scenes with backgrounds, pipelines, custom
render hooks, or other conservative culling exceptions may stay active
offscreen. This state is separate from `tracked.state.active`, which describes
visibility or sticky pinning.

Destroying a handle resets `active`, emits `inactive` synchronously if an active
transition was previously notified, and removes its activity listeners. Keep
calling the coordinator's `advance()` and `render()` so inactive registrations
can become active again; use these events to pause registration-specific work,
not the coordinator itself.

If an inactive listener throws during `dom.destroy()`, the coordinator finishes
destroying the remaining registrations and its owned resources before rethrowing.
A single failure preserves the original error; multiple failures produce an
`AggregateError`.

## Inspect registrations

`dom.registrations` combines views and shared scenes in the order they were
registered, including interleaved `addView()` and `addScene()` calls. Each entry
is a minimal `ThreeRegistration` wrapper:

```ts
type ThreeRegistration =
  | { readonly type: 'view'; readonly slot: ThreeView }
  | { readonly type: 'scene'; readonly slot: ThreeScene }

const active = dom.registrations.filter(({ slot }) => slot.active)

for (const entry of active) {
  if (entry.type === 'view') {
    console.log(entry.slot.tracked.el) // ThreeView
  } else {
    console.log(entry.slot.bindings) // ThreeScene
  }
}
```

Wrappers are frozen and retain their identity across reads. Their `slot` fields
reference the original live objects, so scene, camera, DOM, activity, and binding references
remain available. Destroying a registration removes it immediately from subsequent
reads; a replacement is appended. Registration order is independent of draw order
(views still render before shared scenes).

`dom.views`, `dom.scenes`, and `world.bindings` expose the current registration
handles in registration order. `ThreeProjector.bindings` provides the same access
when using the lower-level projector directly.

```ts
const view = dom.views.find((view) => view.tracked.el === element)
const world = dom.scenes.find((world) => world.scene === scene)
const binding = world?.bindings.find((binding) => binding.object === object)

// These are the original handles, including DOM bounds and Three.js references.
const bounds = binding?.tracked.rect
```

Each property returns the same live array, typed as `readonly`, on every access. Saved
references reflect additions and removals automatically, including after
destruction. Array access such as `.length`, `[0]`, `.find()`, and `.filter()` is
supported. Offscreen registrations are included: these lists describe registered
content, not the passes drawn in a frame. Use
`addView()`, `addScene()`, `track()`, and the handles' `destroy()` methods to change
registrations. Read-only protection is enforced by TypeScript only. These are
ordinary arrays at runtime; JavaScript callers must not mutate them directly,
because doing so would put the public lists out of sync with the registry.

Normal array iteration rules apply. Destroying a handle removes it from the live
array immediately, which can shift later indexes. To destroy several handles
during iteration, explicitly copy the list first:

```ts
for (const view of [...dom.views]) view.destroy()
```

Results from `.filter()`, `.map()`, `.slice()`, or
`[...dom.registrations]` are ordinary array snapshots; their handle references
remain live.

### How the registration lists stay current

The coordinator owns one internal registry pairing each registration wrapper with
its rendering state. A central registration/removal path updates that registry
and its three array projections in place. `dom.registrations` contains every
wrapper, while `dom.views` and `dom.scenes` contain the corresponding handles by
type. Their contents match these expressions:

```ts
// Current contents of dom.views, copied into an ordinary array:
dom.registrations.filter((entry) => entry.type === 'view').map((entry) => entry.slot)

// Current contents of dom.scenes, copied into an ordinary array:
dom.registrations.filter((entry) => entry.type === 'scene').map((entry) => entry.slot)
```

The getters return the maintained arrays directly, without allocating snapshots
or using proxies. The registry remains authoritative; the arrays are indexes of
its contents. The render loop reads the internal registry directly and still
draws views before shared scenes. Projector bindings follow the same pattern:
the binding map owns membership, and additions/removals update its array in place.

All three getters reference the same original handles:

```ts
const views = dom.views
const view = dom.addView(element, { scene, camera })
const snapshot = views.slice()
const entry = dom.registrations.find(({ slot }) => slot === view)

console.log(views.includes(view)) // true
console.log(entry?.slot === view) // true
console.log(dom.views === views) // true: the array reference is stable

view.destroy()

console.log(views.includes(view)) // false: the saved reference reflects removal
console.log(snapshot.includes(view)) // true: the explicit copy keeps its contents
console.log(view.destroyed) // true: the handle remains live
console.log(dom.registrations.some(({ slot }) => slot === view)) // false
```

## API reference

### ThreeDOMOptions

| Option | Contract |
| --- | --- |
| `renderer` | Initialized `WebGPURenderer`; one live coordinator per renderer |
| `metri` | Initialized Metri v3 instance; caller-owned |
| `container` | Element for the shared canvas; containing block starts at document `(0, 0)` |
| `maxPixelRatio` | Positive finite cap; default `2` |
| `clipPadding` | Finite non-negative default for view clipping; default `0.25` |

### Registrations and methods

| Member | Contract |
| --- | --- |
| `addView(element, options): ThreeView` | Requires `scene` and a distinct `camera`; optional `pipeline`, DOM `clip`, `clipPadding`, `scrollMargin`, `onActive`, `onInactive`, and `onFrame` |
| `addScene(options): ThreeScene` | Requires `scene` and a distinct `camera`; optional `pipeline`, `scrollMargin` (default `0.15`), `onActive`, `onInactive`, and `onFrame`; duplicate shared scenes rejected |
| `update(time?): void` | Update placement and view activity, invoke eligible artistic ticks, then render; finite timestamp in milliseconds, default `performance.now()` |
| `advance(time?): void` | Synchronize tracking, placement, and DOM-view activity; timestamp in milliseconds, default `performance.now()` |
| `render(): void` | Render the current composition; no-op while preparing or after destruction |
| `prepare({ signal? }?): Promise<number>` | Prepare sized independent views and present the normal frame |
| `mode` | Readonly backend strategy: `multi-canvas` or `shared-canvas` |
| `sharedCanvas` | Readonly `DynamicCanvas` handle, or `null` before native shared scenes exist |
| `views` | Stable readonly live array of `ThreeView` handles in registration order |
| `scenes` | Stable readonly live array of `ThreeScene` handles in registration order |
| `registrations` | Stable readonly live array of `ThreeRegistration` wrappers in combined registration order; `type` narrows `slot` to `ThreeView` or `ThreeScene` |
| `destroy(): void` | Idempotent terminal cleanup of coordinator-owned resources |

### Registration handles

Both `ThreeView` and `ThreeScene` also expose readonly `active` and the typed
`on('active' | 'inactive', listener)`, `once()`, and `off()` emitter methods.
`on()` returns an unsubscribe function; transition events have no payload.
These methods delegate to an internal `RegistrationActivity` instance extending
the existing `TypedEmitter<ThreeActivityEvents>`. The `onActive` and `onInactive`
creation options subscribe through the same emitter.

| Handle | Members |
| --- | --- |
| `ThreeView` | `tracked`, `clip`, mutable `clipPadding` and `scrollMargin`, `scene`, `camera`, `pipeline`, native `canvas` or `null`, `destroyed`, `destroy()` |
| `ThreeScene` | mutable `scrollMargin`, `scene`, `camera`, `pipeline`, stable readonly live array `bindings`, `track(element, options?)` or `track(element, object, options?)`, `destroyed`, `destroy()` |
| `ThreeBinding` | `tracked`, `object`, `quad: Object3D`, `valid`, `bindQuad(mesh)`, readonly resolved `options`, `destroyed`, `destroy()` |
| `ThreeQuadBinding` | `mesh`, `destroyed`, `destroy()` |

Quad-only tracking accepts `QuadTrackOptions` with `depth: 4` by default.
For a supplied object, `TrackOptions` defaults to `{ depth: 4, fill: 1, clip: true }`. Depth must be
positive and finite; fill must be finite and non-negative. Options are fixed at
binding creation. Destroy and recreate a binding to change them. View scene,
camera, pipeline, and the existence of a clip tracker are also registration-time
choices. Update scene contents, uniforms, tracked elements, `clipPadding`, and `scrollMargin`
through their own interfaces.

`onFrame` is a registration option, not an activity event. Its callback receives
`ThreeFrameInfo` and is released with the registration that owns it.

## Troubleshooting and scope

| Symptom | Check |
| --- | --- |
| Nothing appears | Renderer initialized; host non-zero; measurements delivered; `advance()` followed by `render()`; visible objects in camera range |
| A bound object moves back after animation | Animate a child; projection owns the tracked root's transform |
| A sticky object disappears when unpinned | Do not treat `state.active` as universal visibility |
| Clipping unexpectedly leaves a margin | Default view `clipPadding` is `0.25`; use `0` |
| A shared layer hides earlier content | Check scene background, renderer alpha, pipeline alpha, and DOM stacking |
| Two clipped objects interfere | Give their separate materials stable group-specific program cache keys |
| A CSS-only move is not reflected | Call `tracked.refresh()` and let the next Metri update measure it |
| Another view repeats the first pipeline's scene | Use a separate pipeline and scene-pass graph per registration |
| First appearance still compiles/uploads | Load assets first; call `dom.prepare()` for sized views before starting the loop |

The supported layout is fullscreen canvas coordination, vertical page scrolling,
top-pinned sticky elements, perspective cameras, and non-overlapping rectangular
views. The shared canvas must start at document origin. Arbitrary transformed
hosts, CSS masks/border-radius clipping, nested scroll roots, overlapping view
stacking, and runtime GPU device-loss recovery are outside this contract. Native
DOM canvas clipping may do more, but it is not portable to the shared fallback.

Browser compositor scrolling can still run ahead of JavaScript under load.
Sticky prediction reduces some handoff lag; it cannot guarantee perfect sync
under main-thread stalls. The [studio scroll-sync notes](https://hub.joyco.studio/logs/08-webgl-scroll-sync)
explain that limit. The [tracking primitives](./dom-primitives.md) document custom
scroll sources and measurement timing in detail.

## Integrate into an existing Three.js scene

If you own a specialized rendering sequence or use classic `WebGLRenderer`, use
[DynamicCanvas and ThreeProjector](./dom-primitives.md#own-the-rendering-sequence).
This path synchronizes canvas/object placement and leaves drawing to you.

## Controller and projector responsibilities

See the [primitive reference](./dom-primitives.md#controller-and-projector-responsibilities)
for projector attachment, replacement, custom adapters, and tracker ownership.

## Core contracts

See [coordinates, scrolling, and events](./dom-primitives.md#coordinates-scrolling-and-events)
for CSS-pixel geometry, overscan, mode arbitration, sticky prediction, and refresh.
