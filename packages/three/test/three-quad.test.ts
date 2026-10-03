import { describe, expect, it } from 'vitest'
import { Group, Object3D, PerspectiveCamera, Vector3 } from 'three'
import { projectTrackedObject } from '../three-projection'
import type { CanvasGeometry } from '../../track/dynamic-canvas'

const geometry: CanvasGeometry = {
  viewport: { left: 30, top: 50, width: 1000, height: 800 },
  canvas: { left: 30, top: -150, width: 1000, height: 1200 },
  clip: { left: 0, top: 200, width: 1000, height: 800 },
}
const rect = { left: 200, top: 100, width: 300, height: 200 }

describe('projected Object3D quad', () => {
  it('projects all four corners onto the DOM rectangle across depth, zoom, and an off-center frustum', () => {
    const camera = new PerspectiveCamera(50, 1000 / 1200, 0.1, 100)
    const rig = new Group()
    rig.position.set(2, 1, 5)
    rig.rotation.set(0.1, 0.2, 0.3)
    rig.add(camera)
    camera.rotation.y = 0.15
    const quad = new Object3D()

    for (const zoom of [0.8, 1.5]) {
      camera.zoom = zoom
      camera.filmOffset = 7
      camera.updateProjectionMatrix()
      for (const depth of [2, 4, 8]) {
        expect(projectTrackedObject(quad, rect, camera, geometry, { depth }, quad)).toBe(true)
        expect(quad.scale.x / quad.scale.y).toBeCloseTo(1.5)
        for (const x of [-0.5, 0.5]) {
          for (const y of [-0.5, 0.5]) {
            const point = new Vector3(x, y, 0).applyMatrix4(quad.matrixWorld).project(camera)
            expect(geometry.canvas.left + ((point.x + 1) / 2) * geometry.canvas.width).toBeCloseTo(
              rect.left + (x + 0.5) * rect.width,
              6
            )
            expect(geometry.canvas.top + ((1 - point.y) / 2) * geometry.canvas.height).toBeCloseTo(
              rect.top + (0.5 - y) * rect.height,
              6
            )
          }
        }
      }
    }
  })

  it('keeps native copies and clones independent of later scroll, resize, and invalidation', () => {
    const camera = new PerspectiveCamera(50, 1000 / 1200)
    const quad = new Object3D()
    projectTrackedObject(quad, rect, camera, geometry, {}, quad)
    const center = quad.position
    const quaternion = quad.quaternion
    const snapshot = new Object3D().copy(quad, false)
    const cloned = quad.clone(false)
    expect(cloned.matrixWorld.equals(quad.matrixWorld)).toBe(true)
    const original = snapshot.position.clone()
    projectTrackedObject(quad, { ...rect, top: -100, width: 600 }, camera, geometry, {}, quad)
    expect(quad.position).toBe(center)
    expect(quad.quaternion).toBe(quaternion)
    expect(quad.scale.x / quad.scale.y).toBeCloseTo(3)
    expect(snapshot.scale.x / snapshot.scale.y).toBeCloseTo(1.5)
    expect(snapshot.position).not.toBe(quad.position)
    expect(snapshot.quaternion).not.toBe(quad.quaternion)
    expect(snapshot.position.equals(original)).toBe(true)
    expect(snapshot.position.equals(quad.position)).toBe(false)
    projectTrackedObject(quad, null, camera, geometry, {}, quad)
    expect(snapshot.visible).toBe(true)
  })

  it('clears unavailable bounds and hides consumers without leaving usable stale dimensions', () => {
    const camera = new PerspectiveCamera()
    const quad = new Object3D()
    for (const missing of [null, { ...rect, width: 0 }, { ...rect, height: 0 }]) {
      projectTrackedObject(quad, rect, camera, geometry, {}, quad)
      expect(projectTrackedObject(quad, missing, camera, geometry, {}, quad)).toBe(false)
      expect(quad.visible).toBe(false)
      expect(quad.scale.x).toBe(0)
      expect(quad.scale.y).toBe(0)
    }
    expect(
      projectTrackedObject(quad, rect, camera, { ...geometry, canvas: { ...geometry.canvas, height: 0 } }, {}, quad)
    ).toBe(false)
    projectTrackedObject(quad, rect, camera, geometry, {}, quad)
    expect(quad.visible).toBe(true)
    for (const depth of [0, -1, NaN, Infinity]) {
      expect(() => projectTrackedObject(quad, rect, camera, geometry, { depth }, quad)).toThrow(RangeError)
    }
  })

  it('exposes the full quad while preserving uniform fill and application rotation', () => {
    const camera = new PerspectiveCamera(50, 1000 / 1200)
    const group = new Group()
    group.rotation.set(0.3, 0.4, 0.5)
    const rotation = group.quaternion.clone()
    const quad = new Object3D()
    for (const fill of [0, 0.6, 2]) {
      expect(projectTrackedObject(group, rect, camera, geometry, { fill }, quad)).toBe(true)
      expect(group.position.equals(quad.position)).toBe(true)
      expect(group.quaternion.equals(rotation)).toBe(true)
      expect(group.scale.x).toBeCloseTo(quad.scale.y * fill)
      expect(group.scale.y).toBe(group.scale.x)
      expect(group.scale.z).toBe(group.scale.x)
      expect(quad.scale.x / quad.scale.y).toBeCloseTo(1.5)
    }
    expect(projectTrackedObject(group, null, camera, geometry, {}, quad)).toBe(false)
    expect(quad.visible).toBe(false)
  })
})
