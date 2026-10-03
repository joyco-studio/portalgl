# Tracking regression suite

Extracted from `joyco-studio/xyz` at `684e302c39dc8095cad2d429db9d19486f026067`.
Originally ported from `joyco-studio/gl-sync`, including its ownership, clipping,
and preparation regressions. Browser fixtures import the built PortalGL
entrypoints; they do not alias those imports to source. Three.js resolves as an
external peer. PortalGL bundles its Metri dependency; the host fixture imports a
separate copy to exercise automatic runtime sharing.

Playwright starts a local Node server that bundles the fixtures with esbuild in
memory. Shared chunks preserve dependency identity across fixture imports. The
existing `.ts` fixture URLs serve compiled JavaScript; no files are written.

```sh
pnpm exec playwright install chromium
pnpm test:track
```

Tests cover native WebGPU local canvases, forced WebGL2 shared views, classic
WebGLRenderer projection, rendered pixels, sticky transitions and prediction,
geometry caching, resize/DPR, rejected rebinding, state restoration, view preparation/clipping, async Warmup composition, TSL pipeline sizing and output transforms, mixed transparent
post-processing layers, artistic frame callback ordering/timing/ownership, and teardown.
CI runs the tracking and WebGL subset with `playwright test --grep-invert webgpu`.
Run `pnpm test:track` on a GPU host for the full native WebGPU suite.
Native WebGPU checks require a working adapter; on macOS they use ANGLE Metal.
An unavailable WebGPU backend fails the native-path assertions rather than
silently counting fallback coverage as WebGPU coverage.

The original project's app/Inspector tests stay in gl-sync. For consumer
validation, install a `pnpm pack` tarball into a copy of that revision, replace
its runtime imports as described in the DOM tracking guide, then run its
typecheck, browser suite, and production build. Keep Three.js r184 in that app;
PortalGL's suite uses r185.1.

Only the Warmup interoperability fixture imports xyz. Warmup remains owned by xyz;
PortalGL's runtime and other fixtures have no dependency on it.
