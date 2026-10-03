import {
  BoxGeometry,
  Color,
  Group,
  LOD,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  Scene,
  Sprite,
  WebGLCoordinateSystem,
  WebGPUCoordinateSystem,
} from 'three'
import { describe, expect, it } from 'vitest'
import { ThreeProjector } from '../three-projector'
import type { ThreeRenderer } from '../three-projection'

describe('shared scene visibility', () => {
  for (const coordinateSystem of [WebGLCoordinateSystem, WebGPUCoordinateSystem]) {
    it(`uses current geometry and camera transforms (${coordinateSystem})`, () => {
      const camera = new PerspectiveCamera(50, 1, 0.1, 100)
      camera.coordinateSystem = coordinateSystem
      camera.updateProjectionMatrix()
      camera.position.z = 5
      const projector = new ThreeProjector({ renderer: {} as ThreeRenderer, camera })
      const scene = new Scene()
      const parent = new Group()
      const mesh = new Mesh(new BoxGeometry(), new MeshBasicMaterial())
      parent.add(mesh)
      scene.add(parent)
      expect(projector.hasVisibleContent(scene)).toBe(true)
      parent.position.x = 100
      expect(projector.hasVisibleContent(scene)).toBe(false)
      expect(mesh.visible).toBe(true)
      camera.position.x = 100
      expect(projector.hasVisibleContent(scene)).toBe(true)
      // The parent layer does not restrict its children's camera layers.
      parent.layers.set(1)
      expect(projector.hasVisibleContent(scene)).toBe(true)
      mesh.layers.set(1)
      expect(projector.hasVisibleContent(scene)).toBe(false)
      camera.layers.enable(1)
      expect(projector.hasVisibleContent(scene)).toBe(true)
      parent.visible = false
      expect(projector.hasVisibleContent(scene)).toBe(false)
      parent.visible = true
      parent.remove(mesh)
      expect(projector.hasVisibleContent(scene)).toBe(false)
      parent.add(mesh)
      expect(projector.hasVisibleContent(scene)).toBe(true)
      mesh.geometry.dispose()
      mesh.material.dispose()
      projector.destroy()
    })
  }

  it('keeps unknown contributions and explicit frustum opt-outs eligible', () => {
    const camera = new PerspectiveCamera(50, 1, 0.1, 100)
    camera.position.z = 5
    const projector = new ThreeProjector({ renderer: {} as ThreeRenderer, camera })
    const scene = new Scene()
    expect(projector.hasVisibleContent(scene)).toBe(false)
    scene.background = new Color('red')
    expect(projector.hasVisibleContent(scene)).toBe(true)
    scene.background = null
    scene.onBeforeRender = () => {}
    expect(projector.hasVisibleContent(scene)).toBe(true)
    scene.onBeforeRender = Scene.prototype.onBeforeRender
    scene.onAfterRender = () => {}
    expect(projector.hasVisibleContent(scene)).toBe(true)
    scene.onAfterRender = Scene.prototype.onAfterRender
    const lod = new LOD()
    scene.add(lod)
    expect(projector.hasVisibleContent(scene)).toBe(true)
    scene.remove(lod)
    const sprite = new Sprite()
    sprite.position.x = 100
    scene.add(sprite)
    expect(projector.hasVisibleContent(scene)).toBe(true)
    scene.remove(sprite)
    sprite.material.dispose()
    const mesh = new Mesh(new BoxGeometry(), new MeshBasicMaterial())
    mesh.position.x = 100
    mesh.frustumCulled = false
    scene.add(mesh)
    expect(projector.hasVisibleContent(scene)).toBe(true)
    mesh.frustumCulled = true
    expect(projector.hasVisibleContent(scene)).toBe(false)
    mesh.geometry.dispose()
    mesh.material.dispose()
    projector.destroy()
  })
})
