import { Object3D, PerspectiveCamera, Vector2, type WebGLRenderer } from 'three'
import type { WebGPURenderer } from 'three/webgpu'
import type { CanvasGeometry, DynamicCanvas, ViewportRect } from '../track/dynamic-canvas'
import { clearQuad } from './three-quad'

export type ThreeRenderer = WebGLRenderer | WebGPURenderer

export interface QuadTrackOptions {
  /** Positive camera-local depth. */
  depth?: number
}

export interface TrackOptions extends QuadTrackOptions {
  /** Fraction of the placeholder's smaller dimension for a unit-size object. */
  fill?: number
  /** ThreeProjector clips the object subtree to the tracked rectangle. Default: true. */
  clip?: boolean
}

const scratchQuad = new Object3D()
const rendererSize = new Vector2()

/**
 * Project a cached DOM rect onto a perspective camera plane. Owns position and
 * uniform scale of a group directly under an untransformed scene root.
 * Returns false for missing/zero bounds, allowing the caller to hide the group.
 * An optional unparented quad receives the full camera-facing rectangle, independent
 * of fill: position is its center and scale is (width, height, 1). Its matrices
 * and visibility are updated too. Passing the same object as quad skips uniform sizing.
 */
export function projectTrackedObject(
  object: Object3D,
  rect: ViewportRect | null,
  camera: PerspectiveCamera,
  geometry: CanvasGeometry,
  { fill = 1, depth = 4 }: TrackOptions = {},
  quad: Object3D = scratchQuad
): boolean {
  const canvas = geometry.canvas
  if (!rect || rect.width <= 0 || rect.height <= 0 || canvas.width <= 0 || canvas.height <= 0) {
    clearQuad(quad)
    return false
  }
  if (!Number.isFinite(depth) || depth <= 0 || !Number.isFinite(fill) || fill < 0) {
    throw new RangeError('Track depth must be positive and fill must be non-negative, both finite.')
  }
  const ndcX = ((rect.left + rect.width / 2 - canvas.left) / canvas.width) * 2 - 1
  const ndcY = 1 - ((rect.top + rect.height / 2 - canvas.top) / canvas.height) * 2
  const projection = camera.projectionMatrix.elements
  quad.position.set(
    ((ndcX + projection[8]) * depth) / projection[0],
    ((ndcY + projection[9]) * depth) / projection[5],
    -depth
  )
  camera.localToWorld(quad.position)
  camera.getWorldQuaternion(quad.quaternion)
  quad.scale.set(
    (rect.width / canvas.width) * ((2 * depth) / projection[0]),
    (rect.height / canvas.height) * ((2 * depth) / projection[5]),
    1
  )
  quad.visible = true
  quad.updateMatrixWorld(true)
  if (object !== quad) {
    object.position.copy(quad.position)
    // Preserve smaller-DOM-dimension sizing, including custom camera aspects.
    object.scale.setScalar(quad.scale.x * Math.min(1, rect.height / rect.width) * fill)
  }
  return true
}

/** Resize the drawing buffer and perspective camera without overwriting controller-owned CSS. */
export function resizeThreeCanvas(renderer: ThreeRenderer, camera: PerspectiveCamera, geometry: CanvasGeometry): void {
  const { width, height } = geometry.canvas
  if (width <= 0 || height <= 0) return
  renderer.getSize(rendererSize)
  if (rendererSize.x !== width || rendererSize.y !== height) renderer.setSize(width, height, false)
  if (camera.aspect !== width / height) {
    camera.aspect = width / height
    camera.updateProjectionMatrix()
  }
}

/** Run before projection/render in the host loop. Does not schedule or render a frame. */
export function syncThreeCanvas(renderer: ThreeRenderer, dc: DynamicCanvas): void {
  dc.tickScrollOffset()
  const { canvas, clip } = dc.geometry
  renderer.setScissorTest(dc.mode === 'fixed')
  if (dc.mode === 'fixed') {
    const top = 'isWebGPURenderer' in renderer ? clip.top : canvas.height - clip.top - clip.height
    renderer.setScissor(clip.left, top, clip.width, clip.height)
  }
}
