# PortalGL

DOM-to-WebGL scroll tracking, canvas coordination, and Three.js projection.
PortalGL owns the tracking engine extracted from `@joycostudio/xyz`: cached
DOM rectangles, sticky state and prediction, fixed/absolute canvas positioning,
object projection, clipping, and independent or shared Three.js views.

```sh
pnpm add portalgl @joycostudio/metri@latest three
```

| Import | API |
| --- | --- |
| `portalgl` | `DynamicCanvas`, `TrackedElement`, `TrackingContext`, `createMetriCanvas`, projector contracts, and `VERSION` |
| `portalgl/track` | The same tracking API, without `VERSION` |
| `portalgl/three` | `ThreeDOM`, `ThreeProjector`, projection helpers, and the tracking API |

ESM and CommonJS builds include TypeScript declarations. All entrypoints are safe
to import during SSR; create controllers after the DOM mounts. Tracking classes
share identity across entrypoints within each module format. The core does not
load Three.js or React. Metri and Three.js are external optional peers: install
Metri for element tracking and Three.js for `portalgl/three`.

## Usage

With an initialized Metri instance and WebGPURenderer, register a DOM view and
advance it from your existing frame loop:

```ts
import { ThreeDOM } from 'portalgl/three'

const dom = new ThreeDOM({ renderer, metri, container: document.body })
const view = dom.addView(element, { scene, camera })
await dom.prepare()

renderer.setAnimationLoop((time) => {
  metri.update()
  dom.update(time)
})

// On teardown, stop the loop before releasing controllers and caller-owned assets.
renderer.setAnimationLoop(null)
view.destroy()
dom.destroy()
metri.disposeAll()
renderer.dispose()
```

The application owns its frame loop, Metri, renderer, scenes, cameras, assets, and
pipelines. PortalGL releases its tracking, canvases, and internal targets on
`destroy()` and restores borrowed state. See the full example and contracts:

- [DOM tracking and ThreeDOM](docs/dom-track.md)
- [Tracking primitives and custom renderer integration](docs/dom-primitives.md)
- [Render pipelines](docs/dom-pipelines.md)
- [Projected quads](docs/projected-quad.md)

The current layout contract supports vertical page scrolling, top-pinned sticky
elements, perspective cameras, and rectangular views. Shared canvases must start
at document origin. Nested scroll roots, arbitrary transformed hosts, CSS masks,
and runtime GPU device-loss recovery are outside that contract.

## Migrate from xyz

Change tracking imports while retaining the same API names and lifecycle:

```ts
// Before
import { TrackedElement } from '@joycostudio/xyz/track'
import { ThreeDOM, ThreeProjector } from '@joycostudio/xyz/three'

// After
import { TrackedElement } from 'portalgl'
import { ThreeDOM, ThreeProjector } from 'portalgl/three'
```

Move all tracking imports together so controllers and projectors share the same
implementation. `portalgl/track` is also available for a direct path replacement.
`Warmup`, state primitives, and debug tools remain in xyz. For example, keep
`import { Warmup } from '@joycostudio/xyz/three'` alongside PortalGL imports.
PortalGL has no runtime dependency on xyz; its development dependency exercises
Warmup interoperability in the regression suite. Removing tracking exports from
xyz is a separate follow-up.

## Development

```sh
pnpm install
pnpm dev             # library watcher + Next.js docs at http://localhost:3000
pnpm docs:build      # production build of the library and docs
pnpm typecheck       # source, built declarations, and consumer type contracts
pnpm test            # unit tests
pnpm exec playwright install chromium
pnpm test:track      # real-browser regression suite against built exports
```

The engine and regression coverage were extracted from xyz commit
`684e302c39dc8095cad2d429db9d19486f026067` without changing tracking behavior.
See [test coverage and GPU requirements](tests/track/README.md).

The Next.js/Fumadocs app lives in `apps/docs` and reads the Markdown in `docs/`
directly, so the website and packaged reference share one source. `pnpm docs` is
an alias for `pnpm dev`; use `pnpm dev:workspace` for the library watcher alone.

Releases use the [automatic Changesets PR flow](.changeset/README.md).
