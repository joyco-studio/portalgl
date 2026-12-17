# portalgl

## 0.3.0

### Minor Changes

- e4e5b21: Rename `createMetriCanvas` to `createDynamicCanvas`, and `MetriCanvasOptions` to `CreateDynamicCanvasOptions`. The factory and its options are unchanged; update imports from `portalgl/track` or `portalgl/three`.

## 0.2.1

### Patch Changes

- 3644ea5: Ship the license, and point npm at the repository and portalgl.com.

## 0.2.0

### Minor Changes

- b8ebc2d: On the WebGL2 fallback, views on the shared canvas now layer like WebGPU's separate canvases.
  - Overlapping views (and shared scenes) blend over each other instead of a later view's transparent pixels erasing the ones under it: each is drawn into its own target and composited premultiplied. This costs memory per view on that path.
  - Views stack by the new `order` view option (higher on top), then by their hosts' document order, instead of by registration order.
  - `dom.setContainer(element)` moves the shared canvas into another element at the next frame, to paint it in that element's layer. From a container that can't scroll it with the page, PortalGL keeps the canvas fixed to the viewport. The canvas gets `z-index: 1` only if it has none.
  - The shared canvas clears to transparent: the renderer's clear color fills each view only, as on WebGPU, instead of the whole fallback canvas.

## 0.1.1

### Patch Changes

- dedb7ac: Support `position: fixed` hosts. Their views no longer freeze after scrolling: PortalGL used to derive their screen position as "document top − scroll", decided they had scrolled away, and culled them. Fixed hosts now keep their viewport rectangle, skip per-scroll recomputation, and pin the shared canvas while visible. Requires `@joycostudio/metri@^3.1.1`.

## 0.1.0

### Minor Changes

- 5c114e3: Bundle Metri 3.1 and automatically initialize, update, and dispose measurement clients, with shared measurements across compatible clients. Consumers can install only `portalgl` and `three` and call `dom.update(time)` without manual Metri setup or cleanup.

  Optional custom clients remain caller-owned, CommonJS compatibility is preserved, and failed setup releases owned resources while preserving caller-owned clients and renderer state.
