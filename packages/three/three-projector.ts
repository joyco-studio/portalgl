import { Frustum, Matrix4, Object3D, Scene, Vector4, type Mesh, type PerspectiveCamera } from 'three'
import type { ClippingGroup } from 'three/webgpu'
import type { CanvasGeometry, DynamicCanvas, ViewportRect } from '../track/dynamic-canvas'
import type { TrackedElement } from '../track/tracked-element'
import type { Projector, ProjectionBinding } from '../track/projector'
import {
  projectTrackedObject,
  resizeThreeCanvas,
  type ThreeRenderer,
  type TrackOptions,
  type QuadTrackOptions,
} from './three-projection'
import { ThreeClipping } from './three-clipping'
import { ThreeClippingPlanes } from './three-clipping-planes'
import { clearQuad, copyQuadTransform } from './three-quad'

export type ThreeTrackArgs = [object: Object3D, options?: TrackOptions] | [options?: QuadTrackOptions]

/** A borrowed unit-plane mesh whose transforms follow a tracking binding. */
export interface ThreeQuadBinding {
  readonly mesh: Mesh
  readonly destroyed: boolean
  /** Restore transforms and visibility. Does not remove the mesh or dispose resources. */
  destroy(): void
}

export interface ThreeProjectorOptions {
  renderer: ThreeRenderer
  camera: PerspectiveCamera
}

export interface ThreeBinding extends ProjectionBinding {
  readonly tracked: TrackedElement
  /** The supplied object, or the internal quad when tracking without an object. */
  readonly object: Object3D
  /** Stable live full rectangle, updated during projection before onFrame; independent of fill/clip. */
  readonly quad: Object3D
  /** Projection bounds are available; this is not an on-screen visibility test. */
  readonly valid: boolean
  /** Manage a consumer-owned centered unit XY mesh under an untransformed scene root. */
  bindQuad(mesh: Mesh): ThreeQuadBinding
  readonly options: Readonly<Required<TrackOptions>>
  readonly destroyed: boolean
  /** Release tracking and restore position, scale, and visibility. Never disposes GPU resources. */
  destroy(): void
}

/** Owns projection bindings and renderer synchronization, never the render loop or GPU resources. */
export class ThreeProjector implements Projector {
  readonly renderer: ThreeRenderer
  readonly camera: PerspectiveCamera
  private dc: DynamicCanvas | null = null
  private readonly bindingEntries = new Map<Object3D, ThreeBinding>()
  private readonly bindingList: ThreeBinding[] = []
  private readonly quadBindings = new Map<Mesh, { source: ThreeBinding; handle: ThreeQuadBinding }>()
  private readonly clips = new Map<Object3D, ThreeClipping | ThreeClippingPlanes>()
  private readonly frustum = new Frustum()
  private readonly projection = new Matrix4()
  private initialScissor: Vector4 | null = null
  private initialScissorTest = false
  private _destroyed = false

  constructor({ renderer, camera }: ThreeProjectorOptions) {
    this.renderer = renderer
    this.camera = camera
  }

  /** Called by DynamicCanvas.setProjector(). Each projector belongs to one controller. */
  attach(dc: DynamicCanvas, { bindCanvas = true }: { bindCanvas?: boolean } = {}): void {
    if (this._destroyed || dc.destroyed) throw new Error('Cannot attach a destroyed projector or canvas.')
    if (this.dc === dc) return
    if (this.dc) throw new Error('This projector is already attached to another canvas.')
    if (bindCanvas) dc.bindCanvas(this.renderer.domElement)
    this.dc = dc
  }

  /** Stable live array of bindings in registration order; readonly is enforced by TypeScript only. */
  get bindings(): readonly ThreeBinding[] {
    return this.bindingList
  }

  get size(): number {
    return this.bindingEntries.size
  }
  get destroyed(): boolean {
    return this._destroyed
  }

  /** Transfers this tracker's lifetime to the binding. One binding per object. */
  bind(tracked: TrackedElement, ...args: ThreeTrackArgs): ThreeBinding {
    if (this._destroyed) throw new Error('ThreeProjector has been destroyed.')
    if (!this.dc || this.dc.destroyed) throw new Error('Attach the projector to a live DynamicCanvas before binding.')
    if (tracked.destroyed) throw new Error('Cannot bind a destroyed tracker.')
    const quad = new Object3D()
    clearQuad(quad)
    const supplied = args[0] && 'isObject3D' in args[0] ? args[0] : null
    const object = supplied ?? quad
    const settings = args[0] && 'isObject3D' in args[0] ? args[1] : args[0]
    const { fill = 1, depth = 4, clip = !!supplied }: TrackOptions = settings ?? {}
    if (this.bindingEntries.has(object) || this.quadBindings.has(object as Mesh))
      throw new Error('This object is already bound. Destroy its binding before tracking it again.')
    if (!Number.isFinite(depth) || depth <= 0 || !Number.isFinite(fill) || fill < 0) {
      throw new RangeError('Track depth must be positive and fill must be non-negative, both finite.')
    }
    const position = object.position.clone()
    const scale = object.scale.clone()
    const visible = object.visible
    if (supplied && clip)
      this.clips.set(
        object,
        'isWebGPURenderer' in this.renderer
          ? new ThreeClippingPlanes(object, this.camera)
          : new ThreeClipping(object, this.renderer, this.camera)
      )
    let destroyed = false
    const binding: ThreeBinding = {
      tracked,
      object,
      quad,
      get valid() {
        return !destroyed && quad.visible
      },
      bindQuad: (mesh) => {
        if (destroyed) throw new Error('Cannot bind a quad to a destroyed binding.')
        if (!mesh?.isMesh) throw new TypeError('bindQuad requires a Mesh with centered unit XY geometry.')
        if (this.bindingEntries.has(mesh) || this.quadBindings.has(mesh))
          throw new Error('This object is already bound. Destroy its binding before tracking it again.')
        const original = new Object3D()
        copyQuadTransform(original, mesh)
        const matrix = mesh.matrix.clone()
        let released = false
        const handle: ThreeQuadBinding = {
          mesh,
          get destroyed() {
            return released
          },
          destroy: () => {
            if (released) return
            released = true
            this.quadBindings.delete(mesh)
            copyQuadTransform(mesh, original)
            mesh.matrix.copy(matrix)
          },
        }
        this.quadBindings.set(mesh, { source: binding, handle })
        copyQuadTransform(mesh, quad)
        return handle
      },
      options: Object.freeze({ fill, depth, clip }),
      get destroyed() {
        return destroyed
      },
      destroy: () => {
        if (destroyed) return
        destroyed = true
        for (const { source, handle } of this.quadBindings.values()) {
          if (source === binding) handle.destroy()
        }
        this.bindingEntries.delete(object)
        this.bindingList.splice(this.bindingList.indexOf(binding), 1)
        this.clips.get(object)?.destroy()
        this.clips.delete(object)
        offTracked()
        tracked.destroy()
        object.position.copy(position)
        object.scale.copy(scale)
        object.visible = visible
        clearQuad(quad)
      },
    }
    // Direct destruction through binding.tracked must release the projection too.
    const offTracked = tracked.on('update', () => {
      if (tracked.destroyed) binding.destroy()
    })
    this.bindingEntries.set(object, binding)
    this.bindingList.push(binding)
    return binding
  }

  /** Call once before the application's renderer.render(). All rectangle reads are cached. */
  update(): void {
    if (this._destroyed || !this.dc || this.dc.destroyed) return
    // Capture only when taking over renderer state, after the previous adapter's cleanup.
    if (!this.initialScissor) {
      this.initialScissor = this.renderer.getScissor(new Vector4())
      this.initialScissorTest = this.renderer.getScissorTest()
    }
    resizeThreeCanvas(this.renderer, this.camera, this.dc.geometry)
    const { canvas, clip } = this.dc.geometry
    this.renderer.setScissorTest(this.dc.mode === 'fixed')
    if (this.dc.mode === 'fixed') {
      const top = 'isWebGPURenderer' in this.renderer ? clip.top : canvas.height - clip.top - clip.height
      this.renderer.setScissor(clip.left, top, clip.width, clip.height)
    }
    this.updateProjection(this.dc.geometry)
  }

  /** Geometry-only update for a coordinator that owns camera sizing and renderer state. */
  updateProjection(geometry: CanvasGeometry): void {
    if (this._destroyed) return
    for (const { tracked, object, options, quad } of this.bindingEntries.values()) {
      object.visible = projectTrackedObject(object, tracked.rect, this.camera, geometry, options, quad)
      this.clips.get(object)?.update(tracked.rect, geometry.canvas)
    }
    for (const [mesh, { source }] of this.quadBindings) copyQuadTransform(mesh, source.quad)
  }

  /** Conservative pass eligibility, derived after application animation; never hides objects. */
  hasVisibleContent(scene: Scene, area?: ViewportRect): boolean {
    // Custom scene hooks retain their normal renderer-managed update path.
    if (
      scene.onBeforeRender !== Scene.prototype.onBeforeRender ||
      scene.onAfterRender !== Scene.prototype.onAfterRender
    )
      return true
    // Cached clipping can reject whole subtrees before any world-matrix traversal.
    const background = scene.background || scene.backgroundNode
    if (!background && !this.intersects(scene, area)) return false
    if (scene.matrixWorldAutoUpdate) scene.updateMatrixWorld()
    if (background) return true
    if (this.camera.parent === null && this.camera.matrixWorldAutoUpdate) this.camera.updateMatrixWorld()
    this.projection.identity()
    if (area) {
      // Crop only the culling projection to the requested viewport area. The camera
      // still projects onto the full canvas, including any separately allocated padding.
      const canvas = this.dc!.geometry.canvas
      this.projection
        .makeScale(canvas.width / area.width, canvas.height / area.height, 1)
        .setPosition(
          (canvas.width - 2 * (area.left - canvas.left) - area.width) / area.width,
          (2 * (area.top - canvas.top) + area.height - canvas.height) / area.height,
          0
        )
    }
    this.projection.multiply(this.camera.projectionMatrix).multiply(this.camera.matrixWorldInverse)
    this.frustum.setFromProjectionMatrix(this.projection, this.camera.coordinateSystem, this.camera.reversedDepth)
    return this.intersects(scene, area, this.frustum)
  }

  private intersects(object: Object3D, area?: ViewportRect, frustum?: Frustum): boolean {
    if (!object.visible) return false
    const binding = this.bindingEntries.get(object)
    const group = object as ClippingGroup
    if (binding?.options.clip && group.enabled && !group.clipIntersection && object.layers.test(this.camera.layers)) {
      const rect = binding.tracked.rect
      const bounds = area ?? this.dc!.geometry.canvas
      if (
        !rect ||
        rect.width <= 0 ||
        rect.height <= 0 ||
        rect.left >= bounds.left + bounds.width ||
        rect.top >= bounds.top + bounds.height ||
        rect.left + rect.width <= bounds.left ||
        rect.top + rect.height <= bounds.top
      )
        return false
    }
    // LOD/bundles can select or retain content during rendering. Unknown drawables
    // stay eligible; ordinary meshes use Three's own bounding-sphere contract.
    if ('isLOD' in object || 'isBundleGroup' in object) return true
    if (object.layers.test(this.camera.layers) && 'material' in object) {
      const mesh = object as Mesh
      if (!frustum || !mesh.isMesh || !mesh.frustumCulled || frustum.intersectsObject(mesh)) return true
    }
    for (const child of object.children) {
      if (this.intersects(child, area, frustum)) return true
    }
    return false
  }

  destroy(): void {
    if (this._destroyed) return
    this._destroyed = true
    for (const binding of this.bindingEntries.values()) binding.destroy()
    if (this.initialScissor) {
      this.renderer.setScissor(this.initialScissor)
      this.renderer.setScissorTest(this.initialScissorTest)
    }
    this.dc = null
  }
}
