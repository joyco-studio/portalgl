import { expect, test } from '@playwright/test'

test.use({
  launchOptions: { args: ['--enable-unsafe-webgpu', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])] },
})

for (const backend of ['webgpu', 'webgl2'] as const) {
  test(`${backend}: shared scenes cool, preserve other passes and wake from current content`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
    const result = await page.evaluate(async (backend) => {
      const threePath = '/tests/track/fixtures/webgpu.ts'
      const {
        ClippingGroup,
        Color,
        Mesh,
        MeshBasicNodeMaterial,
        PerspectiveCamera,
        PlaneGeometry,
        RenderPipeline,
        RenderTarget,
        Scene,
        WebGPURenderer,
      } = await import(threePath)
      const adapterPath = '/tests/track/fixtures/portalgl-three.ts'
      const { ThreeDOM } = await import(adapterPath)
      const tslPath = '/tests/track/fixtures/tsl.ts'
      const { vec4 } = await import(tslPath)
      const metriPath = '/tests/track/fixtures/metri.ts'
      const { Metri, settleMeasurements } = await import(metriPath)
      document.body.innerHTML = `<main style="height:3000px">
        <div id="view" style="position:absolute;left:100px;top:100px;width:100px;height:100px"></div>
        <div id="anchor" style="position:absolute;left:200px;top:200px;width:200px;height:200px"></div>
      </main>`
      const metri = new Metri()
      metri.initialize()
      const renderer = new WebGPURenderer({ alpha: true, forceWebGL: backend === 'webgl2' })
      await renderer.init()
      const dom = new ThreeDOM({ renderer, metri, container: document.querySelector('main')! })
      const camera = () => {
        const camera = new PerspectiveCamera(50, 1, 0.1, 100)
        camera.position.z = 5
        return camera
      }
      const geometry = new PlaneGeometry(1, 1)
      const material = new MeshBasicNodeMaterial({ color: 'lime' })
      const mesh = new Mesh(geometry, material)
      const group = new ClippingGroup()
      group.add(mesh)
      const scene = new Scene()
      scene.add(group)
      const world = dom.addScene({ scene, camera: camera() })
      const anchor = document.getElementById('anchor')!
      let binding = world.track(anchor, group, { clip: false })
      const viewScene = new Scene()
      viewScene.background = new Color('red')
      const view = dom.addView(document.getElementById('view')!, { scene: viewScene, camera: camera() })
      await settleMeasurements()
      let sharedDraws = 0
      let viewDraws = 0
      let totalDraws = 0
      let clears = 0
      let meshMatrixUpdates = 0
      const updateMatrixWorld = mesh.updateMatrixWorld.bind(mesh)
      mesh.updateMatrixWorld = (force?: boolean) => {
        meshMatrixUpdates++
        updateMatrixWorld(force)
      }
      const render = renderer.render.bind(renderer)
      renderer.render = (...args: Parameters<typeof renderer.render>) => {
        totalDraws++
        if (args[0] === scene) sharedDraws++
        if (args[0] === viewScene) viewDraws++
        return render(...args)
      }
      const clear = renderer.clear.bind(renderer)
      renderer.clear = (...args: Parameters<typeof renderer.clear>) => {
        clears++
        return clear(...args)
      }
      const pixel = (x: number, y: number) => {
        const copy = document.createElement('canvas')
        copy.width = 1000
        copy.height = 800
        const context = copy.getContext('2d')!
        for (const canvas of [renderer.domElement, ...(!view.destroyed && view.canvas ? [view.canvas] : [])]) {
          const rect = canvas.getBoundingClientRect()
          context.drawImage(canvas, rect.left, rect.top, rect.width, rect.height)
        }
        return [...context.getImageData(x, y, 1, 1).data]
      }
      const frame = () => {
        metri.update()
        dom.advance()
        const before = [sharedDraws, viewDraws, totalDraws, clears]
        dom.render()
        return [sharedDraws, viewDraws, totalDraws, clears].map((value, i) => value - before[i])
      }
      const visible = frame()
      const visibleMatrixUpdates = meshMatrixUpdates
      const green = pixel(250, 250)
      view.tracked.el!.style.top = '1700px'
      view.tracked.refresh()
      window.scrollTo(0, 1600)
      await settleMeasurements()
      const mixed = frame()
      const red = pixel(120, 120)
      const erased = pixel(250, 250)
      view.destroy()
      const leaving = frame()
      const idle = [frame(), frame(), frame()]
      window.scrollTo(0, 0)
      await settleMeasurements()
      const returning = frame()
      const returnedPixel = pixel(250, 250)
      // The host can move a child outside its anchor after dom.advance().
      dom.advance()
      mesh.position.x = 100
      const beforeMutation = sharedDraws
      dom.render()
      const movedOut = sharedDraws - beforeMutation
      mesh.position.x = 0
      const movedBack = frame()
      // An offscreen DOM anchor does not imply offscreen overflowing geometry.
      anchor.style.left = '1200px'
      binding.tracked.refresh()
      await settleMeasurements()
      dom.advance()
      mesh.position.x = -5
      const overflow = frame()
      const overflowPixel = pixel(250, 250)
      // A real clip can rule out even oversized geometry intersecting the camera.
      binding.tracked.setElement(null)
      binding.destroy()
      binding = world.track(anchor, group)
      await settleMeasurements()
      const beforeClipped = meshMatrixUpdates
      const clipped = frame()
      const clippedIdle = frame()
      const clippedMatrixUpdates = meshMatrixUpdates - beforeClipped
      // Reentry must refresh matrices that were left untouched while clipped out.
      anchor.style.left = '200px'
      mesh.position.x = 0
      binding.tracked.refresh()
      await settleMeasurements()
      const clipReentry = frame()
      const clipReentryPixel = pixel(250, 250)
      anchor.style.left = '1200px'
      mesh.position.x = -5
      binding.tracked.refresh()
      await settleMeasurements()
      group.enabled = false
      const disabledClip = frame()
      // A newly added untracked object can wake an otherwise empty scene.
      group.enabled = true
      const untracked = new Mesh(geometry, material)
      scene.add(untracked)
      const added = frame()
      scene.remove(untracked)
      const removed = frame()
      const removedIdle = frame()
      scene.background = new Color('blue')
      const background = frame()
      scene.background = null
      let hookCalls = 0
      scene.onBeforeRender = () => {
        hookCalls++
      }
      const hook = frame()
      scene.onBeforeRender = Scene.prototype.onBeforeRender
      frame()
      const finalIdle = frame()
      // A pipeline can generate pixels with no scene geometry or DOM bindings.
      const pipeline = new RenderPipeline(renderer, vec4(1, 1, 0, 1))
      const effect = dom.addScene({ scene: new Scene(), camera: camera(), pipeline })
      frame()
      const pipelinePixel = pixel(500, 400)
      effect.destroy()
      pipeline.dispose()
      frame()
      // The host keeps rendering to its own target through the same renderer.
      const foreignTarget = new RenderTarget(64, 64)
      renderer.setRenderTarget(foreignTarget)
      const hostFrames = []
      for (let i = 0; i < 3; i++) {
        const idle = frame()
        const restored = renderer.getRenderTarget() === foreignTarget
        renderer.render(viewScene, view.camera)
        const pixels = await renderer.readRenderTargetPixelsAsync(foreignTarget, 32, 32, 1, 1)
        hostFrames.push({ idle, restored, pixel: [...pixels] })
      }
      renderer.setRenderTarget(null)
      foreignTarget.dispose()
      dom.destroy()
      metri.disposeAll()
      renderer.dispose()
      geometry.dispose()
      material.dispose()
      return {
        visible,
        visibleMatrixUpdates,
        green,
        mixed,
        red,
        erased,
        leaving,
        idle,
        returning,
        returnedPixel,
        movedOut,
        movedBack,
        overflow,
        overflowPixel,
        clipped,
        clippedIdle,
        clippedMatrixUpdates,
        clipReentry,
        clipReentryPixel,
        disabledClip,
        added,
        removed,
        removedIdle,
        background,
        hook,
        hookCalls,
        finalIdle,
        pipelinePixel,
        hostFrames,
      }
    }, backend)
    expect(result.visible.slice(0, 2)).toEqual([1, 1])
    expect(result.visibleMatrixUpdates).toBe(1)
    expect(result.green).toEqual([0, 255, 0, 255])
    expect(result.mixed.slice(0, 2)).toEqual([0, 1])
    expect(result.red).toEqual([255, 0, 0, 255])
    expect(result.erased).toEqual([0, 0, 0, 0])
    expect(result.leaving[2]).toBe(backend === 'webgl2' ? 1 : 0)
    expect(result.idle).toEqual(Array.from({ length: 3 }, () => [0, 0, 0, 0]))
    expect(result.returning[0]).toBe(1)
    expect(result.returnedPixel).toEqual([0, 255, 0, 255])
    expect(result.movedOut).toBe(0)
    expect(result.movedBack[0]).toBe(1)
    expect(result.overflow[0]).toBe(1)
    expect(result.overflowPixel).toEqual([0, 255, 0, 255])
    expect(result.clipped[0]).toBe(0)
    expect(result.clippedIdle).toEqual([0, 0, 0, 0])
    expect(result.clippedMatrixUpdates).toBe(0)
    expect(result.clipReentry[0]).toBe(1)
    expect(result.clipReentryPixel).toEqual([0, 255, 0, 255])
    expect(result.disabledClip[0]).toBe(1)
    expect(result.added[0]).toBe(1)
    expect(result.removed[2]).toBe(1)
    expect(result.removedIdle).toEqual([0, 0, 0, 0])
    expect(result.background[0]).toBe(1)
    expect(result.hook[0]).toBe(1)
    expect(result.hookCalls).toBe(1)
    expect(result.finalIdle).toEqual([0, 0, 0, 0])
    expect(result.pipelinePixel).toEqual([255, 255, 0, 255])
    expect(result.hostFrames).toEqual(
      Array.from({ length: 3 }, () => ({
        idle: [0, 0, 0, 0],
        restored: true,
        pixel: [255, 0, 0, 255],
      }))
    )
    expect(errors).toEqual([])
  })
}
