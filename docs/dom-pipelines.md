---
title: Rendering and TSL pipelines
description: Add post-processing to ThreeDOM while keeping ownership of effect graphs, uniforms, history, and resources.
group: Three
---

A custom post-processing pipeline fits directly into `ThreeDOM`. Register it with
its scene and camera, then keep calling `dom.advance()` and `dom.render()` from your
application loop. You define the effects; ThreeDOM handles their destination,
size, clipping, and composition with the other registrations.

Read [DOM tracking](./dom-track.md) first for the distinction between an independent
view and an object in a shared scene.

## The rendering contract

Without `pipeline`, a registration draws its scene with the renderer. With
`pipeline`, that registration invokes the supplied `RenderPipeline.render()`.
The pipeline's graph must actually contain the scene/camera passes you intend to
render: registering a scene does not automatically insert it into the graph.

```ts
const world = dom.addScene({ scene, camera, pipeline })
world.track(element, anchor, { clip: false })

renderer.setAnimationLoop((time) => {
  metri.update()
  // Update camera controls before projection, if used.
  dom.advance(time)
  // Update child-object animation and effect uniforms.
  dom.render()
})
```

`anchor` is already a direct child of `scene`. A view uses the same option:

```ts
const view = dom.addView(element, { scene, camera, pipeline })
```

These are alternatives for one scene/camera/pipeline set. To use both, create
separate sets. Construct pipelines with the **same renderer** supplied to
ThreeDOM. The existing Three `PostProcessing` class also satisfies the
`RenderPipeline` interface; Xyz does not add another wrapper class for it.

Do not call the registered pipeline separately in the same frame. That would
repeat rendering and can advance temporal effects unexpectedly. ThreeDOM keeps
ownership of sizing and render destinations; do not call `renderer.setSize()`
for its registrations.

## Build the graph once

The following factory creates one scene pass, one bloom effect, and one pipeline.
Call it once per registration, after renderer initialization. Change effect
uniform values during animation; do not recreate the graph each frame.

```ts
import { pass, vec4 } from 'three/tsl'
import { bloom } from 'three/addons/tsl/display/BloomNode.js'
import {
  RenderPipeline,
  type PerspectiveCamera,
  type Scene,
  type WebGPURenderer,
} from 'three/webgpu'

export function createBloomPipeline(
  renderer: WebGPURenderer,
  scene: Scene,
  camera: PerspectiveCamera
) {
  const scenePass = pass(scene, camera)
  const color = scenePass.getTextureNode('output')
  const glow = bloom(color, 0.4, 0.2, 0.8)
  const pipeline = new RenderPipeline(renderer)

  // Preserve the scene's alpha. Read the transparency section below.
  pipeline.outputNode = vec4(color.rgb.add(glow.rgb), color.a)

  return {
    pipeline,
    scenePass,
    glow,
    dispose() {
      pipeline.dispose()
      glow.dispose()
      scenePass.dispose()
    },
  }
}
```

For an opaque card, give its scene a background so bloom is visible throughout
the card's viewport. For a transparent overlay, choose the graph's alpha policy
explicitly; simply preserving the scene alpha also preserves its silhouette.

```ts
import { Color } from 'three/webgpu'

cardScene.background = new Color('#101014')
const effects = createBloomPipeline(renderer, cardScene, cardCamera)
const card = dom.addView(cardElement, {
  scene: cardScene,
  camera: cardCamera,
  pipeline: effects.pipeline,
})

// During animation:
effects.glow.strength.value = 0.6

// When this card is removed, after pending preparation settles:
card.destroy()
effects.dispose()
// Dispose scene assets separately, according to their ownership.
```

The returned `dispose()` is application code, not an Xyz lifecycle hook. Three's
pipeline disposal does not recursively dispose every node in an arbitrary graph.
Keep an explicit list of the passes and effects you create.

## What happens during a draw

```flow title="What happens during a draw"
flow TD
    bounds["Measured host or shared canvas"] --> size["Size destination and camera"]
    size --> scenePass["Your scene passes"]
    scenePass --> effects["Your TSL effects"]
    effects --> transform["Pipeline output transform"]
    transform --> image["Intermediate output"]
    image --> crop["Final viewport and clip"]
    crop --> composite["Copy or blend into canvas"]
```

A view's scene passes use the **full host dimensions × capped DPR**. Its clip
window only crops the final output. Shrinking or moving a clip does not shrink
the pass targets or change the camera framing; effects see a stable full-view
image as the window moves.

A shared scene uses the **shared canvas dimensions × DPR**, including vertical
overscan. Its camera aspect follows that larger canvas. Tracked objects are
projected into this coordinate system before the pipeline runs.

For example, a 400 × 300 CSS-pixel view at DPR 2 gives a full-resolution scene
pass an 800 × 600 target. A clip showing only the left half still uses that target.
If a pass has resolution scale `0.5`, its target is 400 × 300 instead. ThreeDOM
preserves your pass resolution scales; it does not set all graph targets to one
hardcoded size.

TSL scene passes read the active canvas's drawing-buffer dimensions, even when
rendering offscreen. ThreeDOM supplies a correctly sized internal canvas target
while the graph runs, then copies its output to the real destination. This keeps
view sizing correct on the shared WebGL2 fallback as well as native WebGPU.

The coordinator reuses its intermediate targets between frames and resizes them
when dimensions or capped DPR change. Pipelines add an output target and a final
copy. While any pipeline is registered, direct layers on the shared canvas also
render into isolated outputs so Three's retained framebuffer cannot overwrite
processed pixels. With no pipelines, the direct rendering path is retained.

## Color conversion and transparency

The final copy preserves the pipeline's already transformed output. It does not
apply a second tone map or output-color conversion. Your renderer's configured
tone mapping and output color space still inform the pipeline's output stage.

For the usual linear effect chain, keep `pipeline.outputColorTransform` enabled.
If an effect needs display-space input, use Three's explicit output node and
turn off the automatic transform:

```ts
import { renderOutput } from 'three/tsl'
import { fxaa } from 'three/addons/tsl/display/FXAANode.js'

pipeline.outputColorTransform = false
pipeline.outputNode = fxaa(renderOutput(scenePass))
pipeline.needsUpdate = true // When changing an already-used graph.
```

The graph above puts color conversion before FXAA. ThreeDOM preserves that order.
Do not add another conversion just because the output is placed inside a DOM view.
See Three's [RenderPipeline](https://threejs.org/docs/pages/RenderPipeline.html)
and [RenderOutputNode](https://threejs.org/docs/pages/RenderOutputNode.html)
contracts, and the studio's [color-space explanation](https://hub.joyco.studio/logs/10-color-spaces-srgb-linear).

For shared overlays, construct the renderer with `alpha: true`, keep scene
backgrounds null, and return meaningful alpha from the final graph. ThreeDOM
blends premultiplied output above earlier layers. An output alpha of `1` covers
earlier content, even where the RGB looks black.

Bloom introduces a deliberate choice: preserving the original scene alpha keeps
its existing silhouette, so glow outside that silhouette will not become visible
merely by adding RGB. If your design needs a halo over the DOM, the final graph
must give those halo pixels matching coverage and premultiplied color. ThreeDOM
does not infer that policy from the effect name. An opaque card avoids that issue
because its background already covers the full view.

Three r185.1 handles transparent output conversion more accurately than r184.
The adapter preserves the installed revision's output behavior instead of
rewriting its shaders or patching a user's graph.

## One graph per registration

A pipeline is a live rendering object. Its scene passes reference specific scenes
and cameras, hold targets, and may maintain previous-frame textures. Sharing the
same instance between independent views can render the wrong scene, reuse a
once-per-frame result, resize shared buffers, and mix temporal history.

ThreeDOM rejects registering the same pipeline instance twice. It also rejects a
pipeline built with a different renderer. A shared node subgraph can still couple
otherwise separate pipelines, so give each registration its own scene passes and
stateful effect nodes. Shared asset textures and intentional common uniforms are
fine.

```flow title="One graph per registration"
flow TD
    recipe["Application effect factory"] --> graphA["Pipeline A"]
    recipe --> graphB["Pipeline B"]
    sceneA["Scene A and camera A"] --> graphA
    sceneB["Scene B and camera B"] --> graphB
    graphA --> viewA["View A and its history"]
    graphB --> viewB["View B and its history"]
```

Reuse the setup function from above:

```ts
const effectsA = createBloomPipeline(renderer, sceneA, cameraA)
const effectsB = createBloomPipeline(renderer, sceneB, cameraB)

dom.addView(elementA, { scene: sceneA, camera: cameraA, pipeline: effectsA.pipeline })
dom.addView(elementB, { scene: sceneB, camera: cameraB, pipeline: effectsB.pipeline })
```

There is no `render: rendererOrPipeline` constructor option and no inherited
pipeline factory. The constructor takes `renderer`; registrations optionally take
`pipeline`. This keeps the renderer/device owner explicit and avoids hidden graph
cloning or rebinding. Omit `pipeline` for a direct draw; `null` is not an opt-out
value in the current types.

If several DOM-anchored objects should share one bloom/depth result, register
**one shared scene** and call `world.track()` for each object. That uses one graph
for one registration. It does not require a separate pipeline for every object.

## Clipping happens at two different stages

| Clip | Stage | Effect on post-processing |
| --- | --- | --- |
| `addView(..., { clip: element })` | After the pipeline | Crops the final image, including bloom or blur |
| `world.track(..., { clip: true })` | Inside scene rendering | Clips geometry; later effects may spread outside that object's window |
| Shared canvas viewport clip | Final presentation | Limits shared output to the current presentation window |

Neither clip changes the full camera framing used for its registration. For an
independent view, pipeline sampling cannot escape the final host/clip rectangle.
For shared objects, use a deliberately authored mask in the effect graph if the
effects themselves must remain inside each object's window.

A pipeline attached to a shared scene processes that scene. It does not process
the already-composited output of all independent views and other scenes. A final
global effect over the entire page would require a separate composition design,
especially because native WebGPU views occupy separate DOM canvases.

## Preparation, animation, and teardown

`await dom.prepare()` uses the same pipeline path for every sized independent
view, including offscreen or clipped views. Shared pipelines run in its final
normal frame. It initializes actual passes and targets rather than guessing
which resources your effect graph will use.

Preparation performs real draws. Temporal effects can advance their history, and
Three-managed time nodes may update; pausing application animation does not freeze
every node inside an effect graph. Reset history through your effect's own API if
its first visible frame needs a clean accumulation state. Fully clipped/offscreen
views also stop receiving ordinary draws; temporal effects must tolerate that
pause and resume.

Pause the application loop while preparing. Keep pipelines and assets alive
until preparation settles. Xyz owns its intermediate targets and disposes those
with the registration; you own the pipeline and every resource your graph creates.

```ts
// Full owner teardown, once preparation has settled:
renderer.setAnimationLoop(null)
dom.destroy()
effectsA.dispose()
effectsB.dispose()
metri.disposeAll()
// Dispose owned scene assets next, then the renderer.
renderer.dispose()
```

If a pipeline throws, ThreeDOM restores the borrowed public renderer state it
manages, including targets, clear policy, tone mapping, color space, pass-related
flags, and XR enablement. Your graph's own history, arbitrary callback mutations,
and application resources remain your responsibility. Preparation rejects so the
owner can retry or dispose rather than silently continue with a partial startup.

## When to use the standalone projector

Use `ThreeDOM` for custom TSL effects that fit one pipeline per registration.
Use [DynamicCanvas and ThreeProjector](./dom-primitives.md#own-the-rendering-sequence)
when the application must sequence its own render targets, cameras, specialized
passes, or a classic `WebGLRenderer` integration. On that lower-level path, your
application handles drawing and any offscreen target sizing/composition itself.
