import { Object3D, type Mesh, type Texture } from 'three'
import type { DynamicCanvas, ThreeBinding, ThreeProjector, ThreeQuadBinding, ThreeScene } from 'portalgl/three'

// Compile-only checks: the injected adapter defines the public track() types.
export function checkProjectorTypes(
  dc: DynamicCanvas<ThreeProjector>,
  element: HTMLElement,
  object: Object3D
): ThreeBinding {
  // @ts-expect-error Quad tracking accepts depth settings, not arbitrary targets.
  dc.track(element, { invalid: true })
  // @ts-expect-error Projection options must match the chosen adapter.
  dc.track(element, object, { unknownOption: true })
  // @ts-expect-error Depth must be numeric.
  dc.track(element, object, { depth: '4' })
  return dc.track(element, object, { fill: 0.6, depth: 4 })
}

export function checkQuadTypes(
  dc: DynamicCanvas<ThreeProjector>,
  world: ThreeScene,
  element: HTMLElement,
  mesh: Mesh,
  texture: Texture
): ThreeQuadBinding {
  const binding = world.track(element, { depth: 6 })
  const projected: Object3D = binding.quad
  new Object3D().copy(projected, false)
  dc.track(element)
  dc.track(element, { depth: 2 })
  world.track(element)
  // @ts-expect-error Quad projection only accepts depth; fill belongs to object tracking.
  world.track(element, { fill: 0.5 })
  // @ts-expect-error A target is required when passing the third options argument.
  dc.track(element, undefined, { depth: 2 })
  // @ts-expect-error bindQuad always takes a mesh, never a texture.
  binding.bindQuad(texture)
  // @ts-expect-error A transform-only object is not a mesh.
  binding.bindQuad(new Object3D())
  // @ts-expect-error Validity belongs to the projector.
  binding.valid = false
  return binding.bindQuad(mesh)
}
