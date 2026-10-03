import { Plane, type Object3D, type PerspectiveCamera } from 'three'
import type { ClippingGroup } from 'three/webgpu'
import type { ViewportRect } from '../track/dynamic-canvas'

/** Camera-frustum planes provide DOM windows on either WebGPURenderer backend. */
export class ThreeClippingPlanes {
  private readonly group: ClippingGroup
  private readonly planes = Array.from({ length: 4 }, () => new Plane())
  private readonly previousPlanes: Plane[]
  private readonly previousEnabled: boolean

  constructor(
    object: Object3D,
    private readonly camera: PerspectiveCamera
  ) {
    if (!(object as ClippingGroup).isClippingGroup || (object as ClippingGroup).clipIntersection) {
      throw new TypeError(
        'WebGPURenderer clipping requires a ClippingGroup with clipIntersection=false. Use clip:false to allow overflow.'
      )
    }
    this.group = object as ClippingGroup
    this.previousPlanes = this.group.clippingPlanes
    this.previousEnabled = this.group.enabled
    this.group.clippingPlanes = [...(this.previousEnabled ? this.previousPlanes : []), ...this.planes]
    this.group.enabled = true
  }

  update(rect: ViewportRect | null, canvas: ViewportRect): void {
    if (!rect || canvas.width <= 0 || canvas.height <= 0) return
    const left = ((rect.left - canvas.left) / canvas.width) * 2 - 1
    const right = ((rect.left + rect.width - canvas.left) / canvas.width) * 2 - 1
    const top = 1 - ((rect.top - canvas.top) / canvas.height) * 2
    const bottom = 1 - ((rect.top + rect.height - canvas.top) / canvas.height) * 2
    const p = this.camera.projectionMatrix.elements
    // Each plane passes through the camera; the retained half-spaces form the DOM rectangle.
    this.planes[0].normal.set(p[0], 0, left + p[8])
    this.planes[1].normal.set(-p[0], 0, -right - p[8])
    this.planes[2].normal.set(0, p[5], bottom + p[9])
    this.planes[3].normal.set(0, -p[5], -top - p[9])
    this.camera.updateWorldMatrix(true, false)
    for (const plane of this.planes) {
      plane.constant = 0
      plane.normalize().applyMatrix4(this.camera.matrixWorld)
    }
  }

  destroy(): void {
    this.group.clippingPlanes = this.previousPlanes
    this.group.enabled = this.previousEnabled
  }
}
