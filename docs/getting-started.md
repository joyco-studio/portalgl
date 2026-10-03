---
title: Getting started
description: Install PortalGL and connect DOM tracking to your existing render loop.
---

## Install

```sh
pnpm add portalgl @joycostudio/metri@latest three
```

PortalGL accepts Metri `>=3.0.0` and Three.js `>=0.184.0`. The regression suite
uses Metri 3.0.0 and Three.js r185.1. Both are external optional peers: use Metri
for element tracking and install Three.js when using the Three.js integration.
A standalone `DynamicCanvas` can use native browser scroll and resize sources.

## Entrypoints

| Import | Contains |
| --- | --- |
| `portalgl` | `DynamicCanvas`, `TrackedElement`, `TrackingContext`, `createMetriCanvas`, `findStickyAncestor`, tracking types, projector contracts, and `VERSION` |
| `portalgl/track` | The renderer-independent tracking API, without `VERSION` |
| `portalgl/three` | `ThreeDOM`, `ThreeProjector`, their binding and registration types, projection helpers, and the tracking API |

The core entrypoints do not load Three.js or React. ESM and CommonJS builds
include TypeScript declarations. Imports are safe during server rendering;
construct browser controllers after the DOM mounts. Within each module format,
all entrypoints share the same tracking classes.

## Choose the integration

| What you need | Start with |
| --- | --- |
| Cached rectangles and sticky state | [TrackingContext and TrackedElement](./dom-primitives.md#track-an-element-without-threejs) |
| An independent scene inside a DOM element | [ThreeDOM.addView](./dom-track.md#a-complete-independent-view) |
| Multiple DOM-aligned objects in a shared scene | [ThreeDOM](./dom-track.md) and its `addScene().track()` API |
| Your own renderer or rendering sequence | [DynamicCanvas and ThreeProjector](./dom-primitives.md#own-the-rendering-sequence) |
| Per-view or shared-scene post-processing | [Render pipelines](./dom-pipelines.md) |

## One application-owned loop

Initialize Metri and the renderer before creating ThreeDOM. With your existing
`element`, `scene`, and `camera`, register a view:

```ts
import { ThreeDOM } from 'portalgl/three'

const dom = new ThreeDOM({ renderer, metri, container: document.body })
const view = dom.addView(element, { scene, camera })
await dom.prepare()

renderer.setAnimationLoop((time) => {
  metri.update()
  dom.update(time)
})
```

`dom.update(time)` synchronizes tracking, runs eligible frame callbacks, and draws
the composition. Use `advance(time)` followed by `render()` when your application
needs work between those phases. Timestamps are milliseconds; registration frame
callbacks receive a delta in seconds.

The [complete independent-view example](./dom-track.md#a-complete-independent-view)
includes layout, initialization, assets, preparation, animation, and disposal.

## Ownership and cleanup

Stop the frame loop before destroying its resources:

```ts
renderer.setAnimationLoop(null)
view.destroy() // Optional when immediately destroying the whole coordinator.
dom.destroy()
metri.disposeAll()
renderer.dispose()
```

PortalGL releases its trackers, listeners, internal targets, and owned canvases,
and restores borrowed state. The application retains ownership of Metri, the
renderer, scenes, cameras, geometries, materials, textures, and pipelines. Dispose
those resources when their application owner is finished with them.

## Supported layouts

The current contract supports vertical page scrolling, top-pinned sticky elements,
perspective cameras, and non-overlapping rectangular views. A shared canvas's
containing block must start at document origin.

Nested scroll roots, arbitrary transformed hosts, CSS masks and border-radius
clipping, overlapping view stacking, and runtime GPU device-loss recovery are
outside this contract. Browser compositor scrolling can run ahead of JavaScript;
sticky prediction reduces handoff lag but cannot guarantee exact synchronization
during main-thread stalls.
