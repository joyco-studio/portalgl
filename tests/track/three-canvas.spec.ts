import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
})

test('track/update coordinate projection, sizing, missing bounds, and binding release', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const controllerPath = '/tests/track/fixtures/portalgl-three.ts'
    const metriPath = '/tests/track/fixtures/metri.ts'
    const threePath = '/tests/track/fixtures/three.ts'
    const { ThreeProjector } = await import(controllerPath)
    const metriCanvasPath = '/tests/track/fixtures/track.ts'
    const { createMetriCanvas } = await import(metriCanvasPath)
    const { Metri, settleMeasurements } = await import(metriPath)
    const { Group, PerspectiveCamera, Scene, WebGLRenderer, Vector2, Vector4 } = await import(threePath)
    const metri = new Metri()
    metri.initialize()
    const renderer = new WebGLRenderer()
    document.body.append(renderer.domElement)
    const camera = new PerspectiveCamera(50, 1, 0.1, 100)
    camera.position.z = 5
    const dc = createMetriCanvas({ metri })
    const projector = new ThreeProjector({ renderer, camera })
    dc.setProjector(projector)
    const element = document.createElement('div')
    element.style.cssText = 'position:absolute;left:200px;top:100px;width:300px;height:200px'
    document.body.append(element)
    const scene = new Scene()
    const group = new Group()
    group.position.set(1, 2, 3)
    group.scale.setScalar(2)
    group.visible = false
    scene.add(group)
    const binding = dc.track(element, group, { fill: 0.6, depth: 4 })
    const quad = binding.quad
    dc.update()
    const pending = { rect: binding.tracked.rect, visible: group.visible, quadValid: binding.valid }
    await settleMeasurements()
    dc.update()
    const ndc = group.position.clone().project(camera)
    const snapshot = quad.clone()
    const quadProjected = { aspect: quad.scale.x / quad.scale.y, height: quad.scale.y, scale: group.scale.y }
    const projected = {
      x: ((ndc.x + 1) / 2) * dc.geometry.canvas.width,
      y: ((1 - ndc.y) / 2) * dc.geometry.canvas.height + dc.geometry.canvas.top,
      visible: group.visible,
      footprint: (group.scale.x / ((2 * 4) / camera.projectionMatrix.elements[0])) * dc.geometry.canvas.width,
    }
    dc.requestMode('test', 'fixed')
    dc.setPadding(0.5)
    dc.update()
    const resized = {
      size: renderer.getSize(new Vector2()).toArray(),
      aspect: camera.aspect,
      clip: renderer.getScissor(new Vector4()).toArray(),
      clipping: renderer.getScissorTest(),
    }
    element.style.width = '450px'
    binding.tracked.refresh()
    metri.update()
    dc.update()
    const quadResized = {
      stable: binding.quad === quad,
      aspect: quad.scale.x / quad.scale.y,
      snapshotAspect: snapshot.scale.x / snapshot.scale.y,
    }
    binding.tracked.setElement(null)
    dc.update()
    const hidden = !group.visible
    const quadHidden = { valid: binding.valid, width: quad.scale.x, height: quad.scale.y }
    binding.tracked.setElement(element)
    await settleMeasurements()
    dc.update()
    const rebound = group.visible
    const quadRebound = binding.valid
    binding.destroy()
    binding.destroy()
    group.position.x = 99
    dc.update() // An unregistered object must no longer be mutated.
    const released = {
      position: group.position.toArray(),
      scale: group.scale.toArray(),
      visible: group.visible,
      parent: group.parent === scene,
      destroyed: binding.destroyed,
      trackerDestroyed: binding.tracked.destroyed,
      size: projector.size,
      quadValid: binding.valid,
      quadWidth: quad.scale.x,
      snapshotValid: snapshot.visible,
    }
    dc.destroy()
    metri.disposeAll()
    renderer.dispose()
    renderer.forceContextLoss()
    return {
      pending,
      projected,
      resized,
      hidden,
      rebound,
      released,
      quadProjected,
      quadResized,
      quadHidden,
      quadRebound,
    }
  })
  expect(result.pending).toEqual({ rect: null, visible: false, quadValid: false })
  expect(result.quadProjected.aspect).toBeCloseTo(1.5)
  expect(result.quadProjected.scale).toBeCloseTo(result.quadProjected.height * 0.6)
  expect(result.quadResized.stable).toBe(true)
  expect(result.quadResized.aspect).toBeCloseTo(2.25)
  expect(result.quadResized.snapshotAspect).toBeCloseTo(1.5)
  expect(result.quadHidden).toEqual({ valid: false, width: 0, height: 0 })
  expect(result.quadRebound).toBe(true)
  expect(result.projected.x).toBeCloseTo(350, 6)
  expect(result.projected.y).toBeCloseTo(200, 6)
  expect(result.projected.footprint).toBeCloseTo(120, 6)
  expect(result.projected.visible).toBe(true)
  expect(result.resized).toEqual({ size: [1000, 1600], aspect: 0.625, clip: [0, 400, 1000, 800], clipping: true })
  expect(result.hidden).toBe(true)
  expect(result.rebound).toBe(true)
  expect(result.released).toEqual({
    position: [99, 2, 3],
    scale: [2, 2, 2],
    visible: false,
    parent: true,
    destroyed: true,
    trackerDestroyed: true,
    size: 0,
    quadValid: false,
    quadWidth: 0,
    snapshotValid: true,
  })
})

test('controller cleanup releases bindings, rejects invalid registrations, and preserves borrowed resources', async ({
  page,
}) => {
  const result = await page.evaluate(async () => {
    const controllerPath = '/tests/track/fixtures/portalgl-three.ts'
    const metriPath = '/tests/track/fixtures/metri.ts'
    const threePath = '/tests/track/fixtures/three.ts'
    const { ThreeProjector } = await import(controllerPath)
    const metriCanvasPath = '/tests/track/fixtures/track.ts'
    const { createMetriCanvas } = await import(metriCanvasPath)
    const { Metri } = await import(metriPath)
    const { BoxGeometry, MeshBasicMaterial, Mesh, PerspectiveCamera, Scene, WebGLRenderer, Vector4 } = await import(
      threePath
    )
    const metri = new Metri({ debug: true })
    metri.initialize()
    const renderer = new WebGLRenderer()
    document.body.append(renderer.domElement)
    renderer.setScissor(1, 2, 30, 40)
    renderer.setScissorTest(true)
    const camera = new PerspectiveCamera()
    const dc = createMetriCanvas({ metri })
    const projector = new ThreeProjector({ renderer, camera })
    dc.setProjector(projector)
    const scene = new Scene()
    const geometry = new BoxGeometry()
    const material = new MeshBasicMaterial()
    const mesh = new Mesh(geometry, material)
    const second = new Mesh(geometry, material)
    scene.add(mesh, second)
    let gpuDisposals = 0
    geometry.addEventListener('dispose', () => gpuDisposals++)
    material.addEventListener('dispose', () => gpuDisposals++)
    const element = document.createElement('div')
    element.style.cssText = 'width:100px;height:100px'
    document.body.append(element)
    const binding = dc.track(element, mesh)
    const secondBinding = dc.track(element, second)
    const rejected = []
    for (const attempt of [
      () => dc.track(element, mesh),
      () => dc.track(element, new Mesh(), { depth: 0 }),
      () => dc.track(element, new Mesh(), { fill: -1 }),
    ]) {
      try {
        attempt()
        rejected.push(false)
      } catch {
        rejected.push(true)
      }
    }
    const registrations = projector.size
    const bindings = projector.bindings
    const identities = bindings === projector.bindings && bindings[0] === binding && bindings[1] === secondBinding
    // Direct tracker destruction is an exposed escape hatch; it must unregister too.
    secondBinding.tracked.destroy()
    const direct = {
      destroyed: secondBinding.destroyed,
      size: projector.size,
      remaining: bindings.length === 1 && bindings[0] === binding,
    }
    dc.update()
    dc.destroy()
    dc.destroy()
    dc.update()
    try {
      dc.track(element, mesh)
      rejected.push(false)
    } catch {
      rejected.push(true)
    }
    const cleanup = {
      destroyed: dc.destroyed,
      projectorDestroyed: projector.destroyed,
      size: projector.size,
      bindings: bindings.length,
      bindingDestroyed: binding.destroyed,
      trackerDestroyed: binding.tracked.destroyed,
      rulers: document.querySelectorAll('[data-heim-viewport]').length,
      canvasRetained: renderer.domElement.isConnected,
      sceneObjectsRetained: mesh.parent === scene && second.parent === scene,
      gpuDisposals,
      contextLost: renderer.getContext().isContextLost(),
      scissor: renderer.getScissor(new Vector4()).toArray(),
      scissorTest: renderer.getScissorTest(),
      trackedElements: metri.debugSnapshot().trackedElementCount,
    }
    // Metri remains usable after controller teardown.
    const tracking = metri.track(element)
    const reusableMetri = (await tracking.refresh()).width === 100
    tracking.dispose()
    metri.disposeAll()
    geometry.dispose()
    material.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
    return { rejected, registrations, identities, direct, cleanup, reusableMetri }
  })
  expect(result.rejected).toEqual([true, true, true, true])
  expect(result.registrations).toBe(2)
  expect(result.identities).toBe(true)
  expect(result.direct).toEqual({ destroyed: true, size: 1, remaining: true })
  expect(result.cleanup).toEqual({
    destroyed: true,
    projectorDestroyed: true,
    size: 0,
    bindings: 0,
    bindingDestroyed: true,
    trackerDestroyed: true,
    rulers: 0,
    canvasRetained: true,
    sceneObjectsRetained: true,
    gpuDisposals: 0,
    contextLost: false,
    scissor: [1, 2, 30, 40],
    scissorTest: true,
    trackedElements: 0,
  })
  expect(result.reusableMetri).toBe(true)
})
