import { Vector4, type Object3D, type PerspectiveCamera, type WebGLRenderer } from 'three'
import type { ViewportRect } from '../track/dynamic-canvas'

/** A rectangular window for one object subtree, without modifying shared materials. */
export class ThreeClipping {
  private static readonly hooks = new WeakMap<
    Object3D,
    {
      owners: Set<ThreeClipping>
      restore: () => void
    }
  >()
  private readonly rect = new Vector4()
  private readonly releases = new Map<Object3D, () => void>()

  constructor(
    object: Object3D,
    private readonly renderer: WebGLRenderer,
    private readonly camera: PerspectiveCamera
  ) {
    object.traverse(this.install)
  }

  update(rect: ViewportRect | null, canvas: ViewportRect): void {
    if (!rect) {
      this.rect.set(0, 0, 0, 0)
      return
    }
    const left = Math.max(0, rect.left - canvas.left)
    const bottom = Math.max(0, canvas.height - (rect.top - canvas.top) - rect.height)
    const right = Math.min(canvas.width, rect.left - canvas.left + rect.width)
    const top = Math.min(canvas.height, canvas.height - (rect.top - canvas.top))
    this.rect.set(left, bottom, Math.max(0, right - left), Math.max(0, top - bottom))
  }

  destroy(): void {
    for (const release of this.releases.values()) release()
    this.releases.clear()
  }

  private added = ({ child }: { child: Object3D }): void => {
    child.traverse(this.install)
  }
  private removed = ({ child }: { child: Object3D }): void => {
    child.traverse((object) => {
      this.releases.get(object)?.()
      this.releases.delete(object)
    })
  }

  private install = (object: Object3D): void => {
    if (this.releases.has(object)) return
    // Watch hierarchy changes once, rather than traversing loaded models every frame.
    object.addEventListener('childadded', this.added)
    object.addEventListener('childremoved', this.removed)
    // Groups carry hierarchy listeners; drawable objects share one callback pair.
    const release = 'material' in object ? ThreeClipping.acquire(object, this) : null
    this.releases.set(object, () => {
      object.removeEventListener('childadded', this.added)
      object.removeEventListener('childremoved', this.removed)
      release?.()
    })
  }

  private static acquire(object: Object3D, owner: ThreeClipping): () => void {
    let hooks = this.hooks.get(object)
    if (!hooks) {
      hooks = this.createHooks(object)
      this.hooks.set(object, hooks)
    }
    const { owners, restore } = hooks
    owners.add(owner)
    return () => {
      owners.delete(owner)
      if (owners.size === 0) {
        restore()
        this.hooks.delete(object)
      }
    }
  }

  private static createHooks(object: Object3D) {
    const owners = new Set<ThreeClipping>()
    const before = object.onBeforeRender
    const after = object.onAfterRender
    const saved = new Vector4()
    const scissor = new Vector4()
    let savedTest = false
    let applied = false
    const onBeforeRender: Object3D['onBeforeRender'] = function (
      this: Object3D,
      renderer,
      scene,
      camera,
      geometry,
      material,
      group
    ) {
      before.call(this, renderer, scene, camera, geometry, material, group)
      // DOM windows describe the main canvas, not shadow maps or offscreen passes.
      applied = false
      if (renderer.getRenderTarget() !== null) return
      renderer.getScissor(saved)
      savedTest = renderer.getScissorTest()
      scissor.copy(saved)
      for (const owner of owners) {
        if (renderer !== owner.renderer || camera !== owner.camera) continue
        const rect = owner.rect
        if (savedTest || applied) {
          const left = Math.max(rect.x, scissor.x)
          const bottom = Math.max(rect.y, scissor.y)
          const right = Math.min(rect.x + rect.z, scissor.x + scissor.z)
          const top = Math.min(rect.y + rect.w, scissor.y + scissor.w)
          scissor.set(left, bottom, Math.max(0, right - left), Math.max(0, top - bottom))
        } else {
          scissor.copy(rect)
        }
        applied = true
      }
      if (!applied) return
      renderer.setScissor(scissor)
      renderer.setScissorTest(true)
    }
    const onAfterRender: Object3D['onAfterRender'] = function (
      this: Object3D,
      renderer,
      scene,
      camera,
      geometry,
      material,
      group
    ) {
      if (applied) {
        renderer.setScissor(saved)
        renderer.setScissorTest(savedTest)
        applied = false
      }
      after.call(this, renderer, scene, camera, geometry, material, group)
    }
    object.onBeforeRender = onBeforeRender
    object.onAfterRender = onAfterRender
    return {
      owners,
      restore: () => {
        if (object.onBeforeRender === onBeforeRender) object.onBeforeRender = before
        if (object.onAfterRender === onAfterRender) object.onAfterRender = after
      },
    }
  }
}
