---
title: Projected quads
description: Bind a consumer-owned mesh to a DOM rectangle and reuse its projected Object3D transform.
group: Three
exports: [ThreeBinding, ThreeQuadBinding]
---

Track a DOM rectangle and hand the library a unit-plane mesh. The normal update
loop keeps its position, orientation, size, and visibility in sync. You retain
ownership of the mesh, geometry, material, texture, and any image cropping.

## Bind a mesh

```ts
import { Mesh, MeshBasicNodeMaterial, PlaneGeometry } from 'three/webgpu'

// dom, scene, camera, element, and texture are application-owned.
const geometry = new PlaneGeometry(1, 1)
const material = new MeshBasicNodeMaterial({ map: texture })
const mesh = new Mesh(geometry, material)
scene.add(mesh)

const world = dom.addScene({ scene, camera })
const binding = world.track(element, { depth: 4 })
const quadBinding = binding.bindQuad(mesh)

// In the existing loop. No separate per-frame mesh synchronization is needed.
metri.update()
dom.update(time)
```

`bindQuad()` accepts a `Mesh` with centered unit XY geometry, including a subdivided
unit plane for custom shaders. Add it directly to the registered scene, and keep
the scene root untransformed and the camera unscaled. The library manages position,
quaternion, scale, visibility, and the corresponding matrices. It leaves scene
membership, children, material, texture, UVs, and GPU-resource disposal to you.
It does not install clipping on the mesh; shader deformations can extend outside
the rectangle. A mesh can have only one binding within a projector at a time.

A binding can manage multiple meshes; each `bindQuad()` call returns its own
`ThreeQuadBinding`. Destroying one handle releases only that mesh. A newly bound
mesh immediately receives the latest projection, or is hidden if none is available.

For a general 3D object, the existing `world.track(element, object, options)` form
still uses uniform `fill` scaling and optional clipping. It exposes the same
`quad` and `bindQuad()` APIs. A quad mesh must be a sibling of that object, not its
child; the quad already contains world-space dimensions. Object `fill` and clipping
settings do not affect the full rectangle or separately bound quad meshes.

## Read the projected transform

`binding.quad` is a stable, unparented **Three.js `Object3D`**. It is a transform
reference, with no geometry or material, and is never added to the scene.
The projector updates it in place before `ThreeDOM` calls `onFrame`.

```ts
if (binding.valid) {
  const { position, quaternion, scale } = binding.quad
  // position: world-space center
  // quaternion: world-space camera orientation
  // scale: (world-space width, world-space height, 1)
  const aspect = scale.x / scale.y
}
```

`valid` means nonzero projection bounds are available, not that the element is
on screen. Before measurement, with missing/zero bounds, and after destruction,
`valid` is false and bound meshes are hidden. The internal quad resets to position
zero, identity orientation, scale `(0, 0, 1)`, and `visible: false`. Check validity
before dividing its dimensions. With the normal coordinated camera aspect, their
ratio matches the DOM rectangle; a custom mismatched projection can change it.

Treat the internal quad as read-only. Do not parent it, add children, or change its
transforms, visibility, or matrix-update settings. Its `visible` flag mirrors
projection validity; use `binding.valid` for application checks. `binding.object`
is the supplied general 3D object, or the same internal quad when no object was supplied.

## Copy a snapshot

Use Three.js's existing methods. They copy values, not subscriptions or rendering
resources. The projector keeps both quad matrices current for matrix consumers too.

```ts
import { Object3D } from 'three'

const snapshot = new Object3D() // Allocate once.
snapshot.copy(binding.quad, false) // Capture into the existing object.

// Or allocate a separate snapshot:
const another = binding.quad.clone(false)
```

The snapshots have independent vectors and matrices and do not follow later layout
changes. There is no custom quad class, geometry factory, or per-frame apply method.
If you need custom geometry, read the quad's dimensions and construct it yourself.

## Cleanup

```ts
quadBinding.destroy() // Restore this mesh's original transforms and visibility.
binding.destroy() // Release tracking and any remaining bound quad meshes.

// The consumer still owns the scene objects and resources:
scene.remove(mesh)
geometry.dispose()
material.dispose()
// Dispose texture only when all its consumers are finished with it.
```

Cleanup is idempotent. Destroying the tracker, scene registration, projector, or
coordinator also releases the corresponding quad bindings. Neither binding destroy
method removes meshes from the scene or disposes GPU resources. Stop the application
loop before destroying the coordinator or renderer.

## Reference

| API                                        | Meaning                                                       |
| ------------------------------------------ | ------------------------------------------------------------- |
| `world.track(element, options?)`           | Track a quad; `QuadTrackOptions` accepts `depth`, default `4` |
| `world.track(element, object, options?)`   | Existing uniform object projection with `TrackOptions`        |
| `binding.quad: Object3D`                   | Stable, library-managed projected transform                   |
| `binding.valid: boolean`                   | Bounds are available; false after destruction                 |
| `binding.bindQuad(mesh): ThreeQuadBinding` | Automatically synchronize a consumer-owned unit-plane mesh    |
| `quadBinding.mesh`                         | The supplied mesh                                             |
| `quadBinding.destroyed`                    | Whether that mesh binding has been released                   |
| `quadBinding.destroy()`                    | Restore this mesh and stop managing it                        |
| `binding.destroy()`                        | Release tracking and all attached meshes                      |

The same forms work on `createMetriCanvas<ThreeProjector>().track()` and
`ThreeProjector.bind(tracked, ...)`. The low-level projector expects unparented
meshes or direct children of an untransformed scene; ThreeDOM checks membership
in its registered scene when binding. The application owns subsequent parenting.
Custom integrations can pass an unparented `Object3D` as the optional sixth argument
of `projectTrackedObject(object, rect, camera, canvasGeometry, options, quad)` to
receive the projected rectangle. Passing the quad as both `object` and `quad`
projects only the full rectangle. The helper returns validity and installs no bindings.
