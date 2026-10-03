import { expect, test } from '@playwright/test'

test.use({
  launchOptions: { args: ['--enable-unsafe-webgpu', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])] },
  deviceScaleFactor: 2,
})

for (const backend of ['webgpu', 'webgl2'] as const) {
  test(`${backend}: mixed views and scenes share rendering, clipping, placement and cleanup`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
    const result = await page.evaluate(async (backend) => {
      const threePath = '/tests/track/fixtures/webgpu.ts'
      const { ClippingGroup, Mesh, MeshBasicNodeMaterial, PerspectiveCamera, PlaneGeometry, Scene, WebGPURenderer } =
        await import(threePath)
      const adapterPath = '/tests/track/fixtures/portalgl-three.ts'
      const { ThreeDOM } = await import(adapterPath)
      const metriPath = '/tests/track/fixtures/metri.ts'
      const { Metri, settleMeasurements } = await import(metriPath)
      document.body.innerHTML = `<div id="root" style="height:2200px">
        <div id="view" style="position:absolute;left:100px;top:100px;width:200px;height:200px"></div>
        <div id="object" style="position:absolute;left:200px;top:200px;width:200px;height:200px"></div>
        <div id="upper" style="position:absolute;left:250px;top:250px;width:100px;height:100px"></div>
        <div id="rebind" style="position:absolute;left:450px;top:200px;width:100px;height:100px"></div>
        <div style="position:absolute;top:500px;left:600px;height:1000px;width:100px">
          <div id="sticky" style="position:sticky;top:20px;width:100px;height:100px"></div>
        </div>
      </div>`
      const root = document.getElementById('root')!
      const host = (id: string) => document.getElementById(id)!
      const metri = new Metri()
      metri.initialize()
      const renderer = new WebGPURenderer({ alpha: true, forceWebGL: backend === 'webgl2' })
      await renderer.init()
      const initialTarget = renderer.getCanvasTarget()
      const initialStyle = initialTarget.domElement.getAttribute('style')
      const device = renderer.backend.device
      const geometry = new PlaneGeometry(10, 10)
      const materials = ['red', 'lime', 'blue', 'lime'].map((color) => new MeshBasicNodeMaterial({ color }))
      let assetDisposals = 0
      geometry.addEventListener('dispose', () => assetDisposals++)
      const results = []
      for (let cycle = 0; cycle < 2; cycle++) {
        window.scrollTo(0, 0)
        host('view').style.width = '200px'
        const dom = new ThreeDOM({ renderer, metri, container: root })
        const lazyCanvas = dom.sharedCanvas === null
        let duplicateOwnerRejected = false
        try {
          new ThreeDOM({ renderer, metri, container: root })
        } catch {
          duplicateOwnerRejected = true
        }
        const camera = () => {
          const camera = new PerspectiveCamera(50, 1, 0.1, 100)
          camera.position.z = 2
          return camera
        }
        const cardScene = new Scene()
        cardScene.add(new Mesh(geometry, materials[0]))
        const card = dom.addView(host('view'), { scene: cardScene, camera: camera() })
        const worldScene = new Scene()
        const group = new ClippingGroup()
        group.position.set(1, 2, 3)
        group.scale.setScalar(3)
        group.add(new Mesh(geometry, materials[1]))
        worldScene.add(group)
        const world = dom.addScene({ scene: worldScene, camera: camera() })
        materials[1].customProgramCacheKey = () => group.uuid
        materials[1].needsUpdate = true
        const object = world.track(host('object'), group)
        const topScene = new Scene()
        const topGroup = new ClippingGroup()
        topGroup.add(new Mesh(geometry, materials[2]))
        topScene.add(topGroup)
        const top = dom.addScene({ scene: topScene, camera: camera() })
        // Farther depth must still render above the preceding shared scene.
        materials[2].customProgramCacheKey = () => topGroup.uuid
        materials[2].needsUpdate = true
        const upper = top.track(host('upper'), topGroup, { depth: 8 })
        const stickyGroup = new ClippingGroup()
        stickyGroup.add(new Mesh(geometry, materials[3]))
        // Three r184/r185 cache clipping uniforms with the node program.
        materials[3].customProgramCacheKey = () => stickyGroup.uuid
        materials[3].needsUpdate = true
        worldScene.add(stickyGroup)
        const sticky = world.track(host('sticky'), stickyGroup)
        let reusedCameraRejected = false
        try {
          dom.addScene({ scene: new Scene(), camera: card.camera })
        } catch {
          reusedCameraRejected = true
        }
        await settleMeasurements()
        const sample = async () => {
          metri.update()
          dom.advance()
          for (const entry of [card, world, top]) {
            if (!entry.destroyed) await renderer.compileAsync(entry.scene, entry.camera)
          }
          dom.render()
          const copy = document.createElement('canvas')
          copy.width = 1000
          copy.height = 800
          const context = copy.getContext('2d')!
          const canvases =
            card.canvas && !card.destroyed ? [card.canvas, initialTarget.domElement] : [initialTarget.domElement]
          for (const canvas of canvases) {
            const rect = (canvas as HTMLCanvasElement).getBoundingClientRect()
            context.drawImage(canvas, rect.left, rect.top, rect.width, rect.height)
          }
          return [
            [120, 120],
            [220, 220],
            [270, 270],
            [370, 370],
            [410, 370],
            [470, 220],
            [320, 120],
            [620, 40],
          ].map(([x, y]) => [...context.getImageData(x, y, 1, 1).data])
        }
        const pixels = await sample()
        const canvasCount = root.querySelectorAll('canvas').length
        const pixelRatio = initialTarget.getPixelRatio()
        const stableCanvas = dom.sharedCanvas
        let resizes = 0
        const onResize = () => resizes++
        initialTarget.addEventListener('resize', onResize)
        dom.advance()
        dom.render()
        initialTarget.removeEventListener('resize', onResize)
        host('view').style.width = '240px'
        card.tracked.refresh()
        await settleMeasurements()
        const resized = await sample()
        const resizedAspect = card.camera.aspect
        object.tracked.setElement(host('rebind'))
        await settleMeasurements()
        const rebound = await sample()
        window.scrollTo(0, 540)
        await settleMeasurements()
        const pinned = await sample()
        const stickyState = {
          mode: dom.sharedCanvas!.mode,
          active: sticky.tracked.state.active,
          top: sticky.tracked.rect!.top,
        }
        window.scrollTo(0, 0)
        await settleMeasurements()
        top.destroy()
        const removedTop = await sample()
        object.tracked.destroy()
        const removedBinding = await sample()
        world.destroy()
        const removedWorld = await sample()
        const sameCanvas = stableCanvas === dom.sharedCanvas
        const restoredObjects =
          group.position.toArray().join() === '1,2,3' && group.scale.x === 3 && group.clippingPlanes.length === 0
        let destroyedSceneRejected = false
        try {
          world.track(host('object'), group)
        } catch {
          destroyedSceneRejected = true
        }
        card.destroy()
        const removedAll = await sample()
        dom.destroy()
        dom.destroy()
        results.push({
          lazyCanvas,
          duplicateOwnerRejected,
          reusedCameraRejected,
          pixels,
          resized,
          resizedAspect,
          rebound,
          pinned,
          stickyState,
          removedTop,
          removedBinding,
          removedWorld,
          removedAll,
          sameCanvas,
          restoredObjects,
          destroyedSceneRejected,
          canvasCount,
          pixelRatio,
          resizes,
          assetDisposals,
          upperDestroyed: upper.destroyed,
          bindingDestroyed: object.destroyed,
          camerasRestored: [card, world, top].every((entry) => entry.camera.aspect === 1),
          deviceUnchanged: renderer.backend.device === device,
          targetRestored: renderer.getCanvasTarget() === initialTarget,
          canvasesAfter: root.querySelectorAll('canvas').length,
          rulersAfter: document.querySelectorAll('[data-heim-viewport]').length,
          canvasStyleRestored: initialTarget.domElement.getAttribute('style') === initialStyle,
        })
      }
      metri.disposeAll()
      geometry.dispose()
      for (const material of materials) material.dispose()
      renderer.dispose()
      return results
    }, backend)
    const red = [255, 0, 0, 255]
    const green = [0, 255, 0, 255]
    const blue = [0, 0, 255, 255]
    const clear = [0, 0, 0, 0]
    for (const cycle of result) {
      expect(cycle.lazyCanvas).toBe(backend === 'webgpu')
      expect(cycle.duplicateOwnerRejected).toBe(true)
      expect(cycle.reusedCameraRejected).toBe(true)
      expect(cycle.pixels.slice(0, 7)).toEqual([red, green, blue, green, clear, clear, clear])
      expect(cycle.resized[6]).toEqual(red)
      expect(cycle.resizedAspect).toBe(1.2)
      expect(cycle.rebound[1]).toEqual(red)
      expect(cycle.rebound[5]).toEqual(green)
      expect(cycle.pinned[7]).toEqual(green)
      expect(cycle.stickyState).toEqual({ mode: 'fixed', active: true, top: 20 })
      expect(cycle.removedTop[2]).toEqual(red)
      expect(cycle.removedBinding[5]).toEqual(clear)
      expect(cycle.removedWorld[0]).toEqual(red)
      expect(cycle.removedAll.every((pixel) => pixel.join() === clear.join())).toBe(true)
      expect(cycle.sameCanvas).toBe(true)
      expect(cycle.restoredObjects).toBe(true)
      expect(cycle.destroyedSceneRejected).toBe(true)
      expect(cycle.canvasCount).toBe(backend === 'webgpu' ? 2 : 1)
      expect(cycle.pixelRatio).toBe(2)
      expect(cycle.resizes).toBe(0)
      expect(cycle.assetDisposals).toBe(0)
      expect(cycle.upperDestroyed).toBe(true)
      expect(cycle.bindingDestroyed).toBe(true)
      expect(cycle.camerasRestored).toBe(true)
      expect(cycle.deviceUnchanged).toBe(true)
      expect(cycle.targetRestored).toBe(true)
      expect(cycle.canvasesAfter).toBe(0)
      expect(cycle.rulersAfter).toBe(0)
      expect(cycle.canvasStyleRestored).toBe(true)
    }
    expect(errors).toEqual([])
  })

  for (const operation of ['render', 'prepare'] as const) {
    test(`${backend}: mixed ${operation} restores borrowed state even when a shared pass throws`, async ({ page }) => {
      await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
      const result = await page.evaluate(
        async ({ backend, operation }) => {
          const threePath = '/tests/track/fixtures/webgpu.ts'
          const { CanvasTarget, Color, Group, PerspectiveCamera, RenderTarget, Scene, Vector4, WebGPURenderer } =
            await import(threePath)
          const adapterPath = '/tests/track/fixtures/portalgl-three.ts'
          const { ThreeDOM } = await import(adapterPath)
          const metriPath = '/tests/track/fixtures/metri.ts'
          const { Metri, settleMeasurements } = await import(metriPath)
          const renderer = new WebGPURenderer({ alpha: true, forceWebGL: backend === 'webgl2' })
          await renderer.init()
          const canvas = renderer.domElement
          canvas.style.opacity = '0.8'
          document.body.append(canvas)
          const initialStyle = canvas.getAttribute('style')
          const initialTarget = renderer.getCanvasTarget()
          const metri = new Metri()
          metri.initialize()
          const dom = new ThreeDOM({ renderer, metri, container: document.body })
          const host = document.createElement('div')
          Object.assign(host.style, { width: '100px', height: '100px' })
          document.body.append(host)
          const card = dom.addView(host, { scene: new Scene(), camera: new PerspectiveCamera() })
          const foreignTarget = new CanvasTarget(document.createElement('canvas'))
          renderer.setCanvasTarget(foreignTarget)
          const layer = dom.addScene({ scene: new Scene(), camera: new PerspectiveCamera() })
          const group = new Group()
          layer.scene.add(group)
          layer.track(host, group, { clip: false })
          await settleMeasurements()
          const renderTarget = new RenderTarget(8, 8)
          const outputTarget = new RenderTarget(8, 8)
          renderer.setRenderTarget(renderTarget, 2, 1)
          renderer.setOutputRenderTarget(outputTarget)
          renderer.setClearColor('orange', 0.3)
          renderer.autoClear = false
          renderer.autoClearColor = false
          renderer.autoClearDepth = false
          renderer.autoClearStencil = false
          renderer.setViewport(1, 2, 30, 40)
          renderer.setScissor(2, 3, 20, 30)
          renderer.setScissorTest(true)
          initialTarget.setViewport(new Vector4(3, 4, 50, 60))
          initialTarget.setScissor(new Vector4(4, 5, 40, 50))
          initialTarget.setScissorTest(true)
          const state = () => ({
            canvas: renderer.getCanvasTarget() === foreignTarget,
            renderTarget: renderer.getRenderTarget() === renderTarget,
            outputTarget: renderer.getOutputRenderTarget() === outputTarget,
            cubeFace: renderer.getActiveCubeFace(),
            mipmap: renderer.getActiveMipmapLevel(),
            viewport: renderer.getViewport(new Vector4()).toArray(),
            scissor: renderer.getScissor(new Vector4()).toArray(),
            scissorTest: renderer.getScissorTest(),
            ownedViewport: initialTarget.getViewport(new Vector4()).toArray(),
            ownedScissor: initialTarget.getScissor(new Vector4()).toArray(),
            ownedTest: initialTarget.getScissorTest(),
            color: renderer.getClearColor(new Color()).getHex(),
            alpha: renderer.getClearAlpha(),
            clear: [renderer.autoClear, renderer.autoClearColor, renderer.autoClearDepth, renderer.autoClearStencil],
          })
          const before = state()
          dom.advance()
          const afterUpdate = state()
          const ownedCanvasBound = dom.sharedCanvas!.canvas === canvas
          let draws = 0
          layer.scene.onBeforeRender = () => {
            draws++
          }
          await dom[operation]()
          const afterRender = state()
          layer.scene.onBeforeRender = () => {
            throw new Error('interrupted shared pass')
          }
          let caught = false
          try {
            await dom[operation]()
          } catch (error) {
            caught = (error as Error).message === 'interrupted shared pass'
          }
          const afterThrow = state()
          dom.destroy()
          const restored =
            canvas.parentNode === document.body &&
            canvas.getAttribute('style') === initialStyle &&
            host.style.position === ''
          const handlesDestroyed = card.destroyed && layer.destroyed
          let terminal = false
          try {
            dom.addScene({ scene: new Scene(), camera: new PerspectiveCamera() })
          } catch {
            terminal = true
          }
          renderer.setRenderTarget(null)
          renderer.setOutputRenderTarget(null)
          renderer.setCanvasTarget(initialTarget)
          renderTarget.dispose()
          outputTarget.dispose()
          foreignTarget.dispose()
          metri.disposeAll()
          renderer.dispose()
          return {
            before,
            afterUpdate,
            afterRender,
            afterThrow,
            caught,
            draws,
            ownedCanvasBound,
            restored,
            handlesDestroyed,
            terminal,
          }
        },
        { backend, operation }
      )
      expect(result.afterUpdate).toEqual(result.before)
      expect(result.afterRender).toEqual(result.before)
      expect(result.afterThrow).toEqual(result.before)
      expect(result.caught).toBe(true)
      expect(result.draws).toBe(1)
      expect(result.ownedCanvasBound).toBe(true)
      expect(result.restored).toBe(true)
      expect(result.handlesDestroyed).toBe(true)
      expect(result.terminal).toBe(true)
    })
  }
}
