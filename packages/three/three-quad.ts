import type { Object3D } from 'three'

/** Internal transform transfer; does not copy children, material, or other mesh state. */
export function copyQuadTransform(target: Object3D, source: Object3D): void {
  target.position.copy(source.position)
  target.quaternion.copy(source.quaternion)
  target.scale.copy(source.scale)
  target.visible = source.visible
  target.updateMatrix()
  target.matrixWorld.copy(source.matrixWorld)
}

export function clearQuad(quad: Object3D): void {
  quad.position.set(0, 0, 0)
  quad.quaternion.identity()
  quad.scale.set(0, 0, 1)
  quad.visible = false
  quad.updateMatrixWorld(true)
}
