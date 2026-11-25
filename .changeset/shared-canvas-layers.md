---
'portalgl': minor
---

On the WebGL2 fallback, views on the shared canvas now layer like WebGPU's separate canvases.

- Overlapping views (and shared scenes) blend over each other instead of a later view's transparent pixels erasing the ones under it: each is drawn into its own target and composited premultiplied. This costs memory per view on that path.
- Views stack by the new `order` view option (higher on top), then by their hosts' document order, instead of by registration order.
- `dom.setContainer(element)` moves the shared canvas into another element at the next frame, to paint it in that element's layer. From a container that can't scroll it with the page, PortalGL keeps the canvas fixed to the viewport. The canvas gets `z-index: 1` only if it has none.
- The shared canvas clears to transparent: the renderer's clear color fills each view only, as on WebGPU, instead of the whole fallback canvas.
