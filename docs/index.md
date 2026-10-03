---
title: PortalGL
description: DOM-to-WebGL scroll tracking, canvas coordination, and Three.js projection.
---

## Start here

Use HTML layout to position WebGL content while keeping ownership of your scenes,
assets, renderer, and animation loop.

- [Getting started](./getting-started.md)

  Install PortalGL, choose an entrypoint, and understand the frame and cleanup lifecycle.

## `portalgl`

Renderer-independent tracking. Also available from `portalgl/track`.

- **class** [DynamicCanvas](./dom-primitives.md#coordinates-scrolling-and-events)

  Coordinate a full-page canvas, resolve fixed and absolute positioning, and anticipate sticky handoffs.

- **class** [TrackedElement and TrackingContext](./dom-primitives.md#track-an-element-without-threejs)

  Read cached viewport rectangles and sticky state without creating a renderer or canvas.

- **function** [createMetriCanvas](./dom-primitives.md#own-the-rendering-sequence)

  Connect a DynamicCanvas to your Metri measurement and scroll source.

## `portalgl/three`

Three.js integration, plus the renderer-independent tracking API.

- **class** [ThreeDOM](./dom-track.md)

  Register independent DOM views or shared-scene objects with placement, clipping, preparation, and cleanup.

- **class** [ThreeProjector](./dom-primitives.md#own-the-rendering-sequence)

  Project tracked rectangles into object transforms while keeping control of the rendering sequence.

- [Projected quads](./projected-quad.md)

  Attach meshes to reusable DOM-aligned transforms, with explicit binding ownership.

- [Rendering and TSL pipelines](./dom-pipelines.md)

  Compose per-registration effects with sizing, clipping, alpha, and output conversion.
