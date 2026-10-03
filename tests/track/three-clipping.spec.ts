import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
})

test('overlapping bindings release clipping independently in either binding and teardown order', async ({ page }) => {
  const results = await page.evaluate(async () => {
    const corePath = '/tests/track/fixtures/track.ts'
    const adapterPath = '/tests/track/fixtures/portalgl-three.ts'
    const metriPath = '/tests/track/fixtures/metri.ts'
    const threePath = '/tests/track/fixtures/three.ts'
    const { DynamicCanvas } = await import(corePath)
    const { ThreeProjector } = await import(adapterPath)
    const { Metri, settleMeasurements } = await import(metriPath)
    const { Group, Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry, Scene, Vector4, WebGLRenderer } =
      await import(threePath)
    document.body.innerHTML =
      '<div id="a" style="position:absolute;left:200px;top:200px;width:200px;height:100px"></div><div id="b" style="position:absolute;left:300px;top:200px;width:200px;height:100px"></div>'
    const metri = new Metri()
    metri.initialize()
    const renderer = new WebGLRenderer({ alpha: true })
    document.body.append(renderer.domElement)
    const camera = new PerspectiveCamera()
    camera.position.z = 5
    const geometry = new PlaneGeometry()
    const material = new MeshBasicMaterial({ color: 'red' })
    const results = []
    for (const ancestorFirst of [true, false])
      for (const destroyAncestorFirst of [true, false]) {
        const dc = new DynamicCanvas({ metri, padding: 0 })
        dc.setProjector(new ThreeProjector({ renderer, camera }))
        const scene = new Scene()
        const group = new Group()
        const mesh = new Mesh(geometry, material)
        group.add(mesh)
        scene.add(group)
        const before = mesh.onBeforeRender
        const after = mesh.onAfterRender
        const bindAncestor = () => dc.track(document.querySelector('#a'), group)
        const bindDescendant = () => dc.track(document.querySelector('#b'), mesh)
        const bindings = ancestorFirst ? [bindAncestor(), bindDescendant()] : [bindDescendant(), bindAncestor()]
        const ancestor = bindings[ancestorFirst ? 0 : 1]
        const descendant = bindings[ancestorFirst ? 1 : 0]
        let scissorRestored = true
        const draw = () => {
          dc.update()
          // Isolate clipping from nested projection: cover the viewport with one plane.
          group.position.set(0, 0, 0)
          group.scale.setScalar(1)
          mesh.position.set(0, 0, 0)
          mesh.scale.setScalar(20)
          const scissor = renderer.getScissor(new Vector4())
          const scissorTest = renderer.getScissorTest()
          renderer.render(scene, camera)
          scissorRestored &&=
            scissor.equals(renderer.getScissor(new Vector4())) && scissorTest === renderer.getScissorTest()
          const gl = renderer.getContext()
          const bytes = new Uint8Array(4)
          return [250, 350, 450].map((x) => {
            gl.readPixels(x, 549, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, bytes)
            return bytes[3]
          })
        }
        await settleMeasurements()
        const both = draw()
        scene.add(mesh)
        const reparented = draw()
        group.add(mesh)
        const returned = draw()
        const first = destroyAncestorFirst ? ancestor : descendant
        const last = destroyAncestorFirst ? descendant : ancestor
        first.destroy()
        const survivor = draw()
        last.destroy()
        const released = draw()
        const callbacksRestored = mesh.onBeforeRender === before && mesh.onAfterRender === after
        // Reacquiring a released mesh must not pick up an old wrapper.
        const rebound = bindDescendant()
        await settleMeasurements()
        const reacquired = draw()
        rebound.destroy()
        const rereleased = draw()
        results.push({
          ancestorFirst,
          destroyAncestorFirst,
          both,
          reparented,
          returned,
          survivor,
          released,
          callbacksRestored,
          reacquired,
          rereleased,
          scissorRestored,
        })
        dc.destroy()
      }
    metri.disposeAll()
    geometry.dispose()
    material.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
    return results
  })
  for (const result of results) {
    expect(result.both).toEqual([0, 255, 0])
    expect(result.reparented).toEqual([0, 255, 255])
    expect(result.returned).toEqual([0, 255, 0])
    expect(result.survivor, JSON.stringify(result)).toEqual(result.destroyAncestorFirst ? [0, 255, 255] : [255, 255, 0])
    expect(result.released).toEqual([255, 255, 255])
    expect(result.callbacksRestored).toBe(true)
    expect(result.reacquired).toEqual([0, 255, 255])
    expect(result.rereleased).toEqual([255, 255, 255])
    expect(result.scissorRestored).toBe(true)
  }
})

test('tracked windows clip pixels independently across DPR, padding, mode, scroll, and resize', async ({ page }) => {
  const results = await page.evaluate(async () => {
    const corePath = '/tests/track/fixtures/track.ts'
    const adapterPath = '/tests/track/fixtures/portalgl-three.ts'
    const metriPath = '/tests/track/fixtures/metri.ts'
    const threePath = '/tests/track/fixtures/three.ts'
    const { createMetriCanvas } = await import(corePath)
    const { ThreeProjector, projectTrackedObject } = await import(adapterPath)
    const { Metri, settleMeasurements } = await import(metriPath)
    const { Group, Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry, Scene, Vector4, WebGLRenderer } =
      await import(threePath)
    document.body.innerHTML =
      '<div style="height:2400px"><div id="a" style="position:absolute;left:200px;top:240px;width:120px;height:100px"></div><div id="b" style="position:absolute;left:400px;top:240px;width:120px;height:100px"></div></div>'
    const metri = new Metri()
    metri.initialize()
    const renderer = new WebGLRenderer({ alpha: true })
    document.body.append(renderer.domElement)
    const camera = new PerspectiveCamera(50, 1, 0.1, 100)
    camera.position.z = 5
    const viewport = document.createElement('div')
    viewport.style.cssText = 'position:fixed;width:1000px;height:800px;pointer-events:none'
    document.body.append(viewport)
    const dc = createMetriCanvas({ metri, viewportElement: viewport })
    dc.setProjector(new ThreeProjector({ renderer, camera }))
    const scene = new Scene()
    const geometry = new PlaneGeometry()
    const material = new MeshBasicMaterial({ color: 'red', transparent: true, opacity: 0.5 })
    const group = new Group()
    group.add(new Mesh(geometry, material))
    const second = new Mesh(geometry, material)
    const untracked = new Mesh(geometry, material)
    untracked.renderOrder = 10 // Draw after both clipped bindings.
    scene.add(group, second, untracked)
    const a = document.querySelector<HTMLElement>('#a')!
    const binding = dc.track(a, group, { fill: 3 })
    dc.track(document.querySelector('#b'), second, { fill: 3 })
    const settle = () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    await settle()
    const gl = renderer.getContext()
    const pixel = (x: number, y: number) => {
      const ratio = renderer.getPixelRatio()
      const bytes = new Uint8Array(4)
      gl.readPixels(
        Math.floor(x * ratio),
        Math.floor((dc.geometry.canvas.height - (y - dc.geometry.canvas.top)) * ratio) - 1,
        1,
        1,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        bytes
      )
      return bytes[3]
    }
    const results = []
    for (const dpr of [1, 2])
      for (const mode of ['absolute', 'fixed'])
        for (const padding of [0.25, 0.5]) {
          renderer.setPixelRatio(dpr)
          dc.requestMode('test', mode)
          dc.setPadding(padding)
          for (const scroll of [0, 200, 280]) {
            window.scrollTo(0, scroll)
            await settle()
            dc.update()
            projectTrackedObject(untracked, { left: 700, top: 40, width: 80, height: 80 }, camera, dc.geometry)
            const scissor = renderer.getScissor(new Vector4()).toArray()
            const scissorTest = renderer.getScissorTest()
            renderer.render(scene, camera)
            const top = binding.tracked.rect.top
            const y = Math.max(10, top + 50)
            results.push({
              dpr,
              mode,
              padding,
              scroll,
              top,
              actualTop: a.getBoundingClientRect().top,
              inside: [pixel(250, y), pixel(450, y)],
              outside: [pixel(190, y), pixel(330, y), pixel(390, y), pixel(530, y), pixel(250, top + 110)],
              untracked: pixel(740, 80),
              restored:
                JSON.stringify(scissor) === JSON.stringify(renderer.getScissor(new Vector4()).toArray()) &&
                scissorTest === renderer.getScissorTest(),
            })
          }
        }
    // Reuse the same binding after a layout and viewport resize.
    window.scrollTo(0, 0)
    await settle()
    viewport.style.width = '800px'
    viewport.style.height = '600px'
    a.style.width = '60px'
    binding.tracked.refresh()
    await settleMeasurements()
    dc.refresh()
    dc.update()
    renderer.render(scene, camera)
    const resized = { inside: pixel(230, 290), outside: pixel(270, 290) }
    dc.destroy()
    metri.disposeAll()
    geometry.dispose()
    material.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
    return { results, resized }
  })
  for (const result of results.results) {
    for (const alpha of result.inside) expect(alpha, JSON.stringify(result)).toBeCloseTo(128, -1)
    expect(result.outside, JSON.stringify(result)).toEqual([0, 0, 0, 0, 0])
    expect(result.untracked).toBeCloseTo(128, -1)
    expect(result.restored).toBe(true)
  }
  expect(results.resized.inside).toBeCloseTo(128, -1)
  expect(results.resized.outside).toBe(0)
})

test('clipping follows dynamic children, supports opt-out, and restores callbacks on release', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const corePath = '/tests/track/fixtures/track.ts'
    const adapterPath = '/tests/track/fixtures/portalgl-three.ts'
    const metriPath = '/tests/track/fixtures/metri.ts'
    const threePath = '/tests/track/fixtures/three.ts'
    const { DynamicCanvas } = await import(corePath)
    const { ThreeProjector } = await import(adapterPath)
    const { Metri, settleMeasurements } = await import(metriPath)
    const { Group, Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry, Scene, WebGLRenderer } = await import(
      threePath
    )
    document.body.innerHTML =
      '<div id="target" style="position:absolute;left:200px;top:200px;width:100px;height:100px"></div>'
    const metri = new Metri()
    metri.initialize()
    const renderer = new WebGLRenderer({ alpha: true })
    document.body.append(renderer.domElement)
    const camera = new PerspectiveCamera()
    camera.position.z = 5
    const dc = new DynamicCanvas({ metri, padding: 0 })
    dc.setProjector(new ThreeProjector({ renderer, camera }))
    const scene = new Scene()
    const root = new Group()
    scene.add(root)
    const target = document.querySelector('#target')
    let binding = dc.track(target, root, { fill: 3 })
    const geometry = new PlaneGeometry()
    // Multiple material groups exercise restoration between consecutive draws of one object.
    geometry.clearGroups()
    geometry.addGroup(0, 3, 0)
    geometry.addGroup(3, 3, 1)
    const material = new MeshBasicMaterial({ color: 'red' })
    const mesh = new Mesh(geometry, [material, material])
    let beforeCalls = 0
    let afterCalls = 0
    let callbackThis = true
    const before = function (this: typeof mesh) {
      beforeCalls++
      callbackThis &&= this === mesh
    }
    const after = function (this: typeof mesh) {
      afterCalls++
      callbackThis &&= this === mesh
    }
    mesh.onBeforeRender = before
    mesh.onAfterRender = after
    const nested = new Group()
    root.add(nested)
    nested.add(mesh) // Loaded after binding, even after adding an initially empty group.
    const drawOutside = () => {
      dc.update()
      renderer.render(scene, camera)
      const gl = renderer.getContext()
      const bytes = new Uint8Array(4)
      gl.readPixels(170, 549, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, bytes)
      return bytes[3]
    }
    await settleMeasurements()
    const clipped = drawOutside()
    nested.remove(mesh)
    const removedRestored = mesh.onBeforeRender === before && mesh.onAfterRender === after
    nested.add(mesh)
    const readded = drawOutside()
    binding.destroy()
    const releasedRestored = mesh.onBeforeRender === before && mesh.onAfterRender === after
    binding = dc.track(target, root, { fill: 3, clip: false })
    await settleMeasurements()
    const overflow = drawOutside()
    binding.tracked.setElement(null)
    const missing = drawOutside()
    binding.tracked.setElement(target)
    await settleMeasurements()
    const rebound = drawOutside()
    binding.destroy()
    binding = dc.track(target, root, { fill: 3 })
    await settleMeasurements()
    const clippedAgain = drawOutside()
    dc.destroy()
    const destroyedRestored = mesh.onBeforeRender === before && mesh.onAfterRender === after
    metri.disposeAll()
    geometry.dispose()
    material.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
    return {
      clipped,
      readded,
      overflow,
      missing,
      rebound,
      clippedAgain,
      removedRestored,
      releasedRestored,
      destroyedRestored,
      beforeCalls,
      afterCalls,
      callbackThis,
    }
  })
  expect(result).toEqual({
    clipped: 0,
    readded: 0,
    overflow: 255,
    missing: 0,
    rebound: 255,
    clippedAgain: 0,
    removedRestored: true,
    releasedRestored: true,
    destroyedRestored: true,
    beforeCalls: 10,
    afterCalls: 10,
    callbackThis: true,
  })
})
