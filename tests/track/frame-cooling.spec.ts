import { expect, test } from '@playwright/test'

test.use({
  launchOptions: { args: ['--enable-unsafe-webgpu', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])] },
})

for (const backend of ['webgpu', 'webgl2'] as const) {
  test(`${backend}: offscreen views stop submitting frames and wake without stale pixels`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
    const result = await page.evaluate(async (backend) => {
      const threePath = '/tests/track/fixtures/webgpu.ts'
      const { Mesh, MeshBasicNodeMaterial, PerspectiveCamera, PlaneGeometry, Scene, WebGPURenderer } = await import(
        threePath
      )
      const adapterPath = '/tests/track/fixtures/portalgl-three.ts'
      const { ThreeDOM } = await import(adapterPath)
      const metriPath = '/tests/track/fixtures/metri.ts'
      const { settleMeasurements } = await import(metriPath)
      document.body.innerHTML = `<div id="root" style="height:2400px">
        <div id="view" style="position:absolute;left:100px;top:100px;width:200px;height:200px"></div>
      </div>`
      const root = document.getElementById('root')!
      const host = document.getElementById('view')!
      const renderer = new WebGPURenderer({ alpha: true, forceWebGL: backend === 'webgl2' })
      await renderer.init()
      const dom = new ThreeDOM({ renderer, container: root })
      const geometry = new PlaneGeometry(10, 10)
      const material = new MeshBasicNodeMaterial({ color: 'red' })
      const scene = new Scene()
      scene.add(new Mesh(geometry, material))
      const camera = new PerspectiveCamera(50, 1, 0.1, 10)
      camera.position.z = 2
      const view = dom.addView(host, { scene, camera })
      await settleMeasurements()
      await renderer.compileAsync(scene, camera)
      let renders = 0
      let clears = 0
      const render = renderer.render.bind(renderer)
      renderer.render = (...args: Parameters<typeof renderer.render>) => {
        renders++
        return render(...args)
      }
      const clear = renderer.clear.bind(renderer)
      renderer.clear = (...args: Parameters<typeof renderer.clear>) => {
        clears++
        return clear(...args)
      }
      const frame = () => {
        dom.advance()
        const before = renders
        dom.render()
        return renders - before
      }
      const pixel = () => {
        const canvas = view.canvas ?? renderer.domElement
        const copy = document.createElement('canvas')
        copy.width = 1000
        copy.height = 800
        const context = copy.getContext('2d')!
        const rect = canvas.getBoundingClientRect()
        context.drawImage(canvas, rect.left, rect.top, rect.width, rect.height)
        return [...context.getImageData(120, 120, 1, 1).data]
      }
      const visible = frame()
      const visiblePixel = pixel()
      window.scrollTo(0, 1200)
      await settleMeasurements()
      const leaving = frame()
      const clearedPixel = view.canvas ? null : pixel()
      const beforeIdleClears = clears
      const idle = []
      for (let i = 0; i < 5; i++) {
        await settleMeasurements()
        idle.push(frame())
      }
      const idleClears = clears - beforeIdleClears
      // The renderer's clear color fills only the views' rectangles, so changing it leaves a cooled canvas clear.
      renderer.setClearColor('lime', 1)
      const backgroundChange = frame()
      const backgroundPixel = view.canvas ? null : pixel()
      const backgroundIdle = frame()
      renderer.setClearColor(0, 0)
      frame()
      dom.sharedCanvas?.setPadding(0.5)
      const resized = frame()
      const resizedIdle = frame()
      // Preparation draws offscreen views too, then must clear and cool again.
      const prepared = await dom.prepare()
      const preparedIdle = frame()
      window.scrollTo(0, 0)
      await settleMeasurements()
      const returning = frame()
      const returningPixel = pixel()
      view.destroy()
      const removed = frame()
      const removedPixel = view.canvas ? null : pixel()
      const removedIdle = frame()
      // A shared scene can draw without any DOM binding, even after cooling.
      const sharedScene = dom.addScene({ scene, camera })
      await settleMeasurements()
      const sharedDraws = [frame(), frame()]
      sharedScene.destroy()
      const sharedRemoved = frame()
      const sharedRemovedIdle = frame()
      const mode = dom.mode
      dom.destroy()
      geometry.dispose()
      material.dispose()
      renderer.dispose()
      return {
        mode,
        visible,
        visiblePixel,
        leaving,
        clearedPixel,
        idle,
        idleClears,
        backgroundChange,
        backgroundPixel,
        backgroundIdle,
        returning,
        returningPixel,
        resized,
        resizedIdle,
        prepared,
        preparedIdle,
        removed,
        removedPixel,
        removedIdle,
        sharedDraws,
        sharedRemoved,
        sharedRemovedIdle,
      }
    }, backend)
    const shared = backend === 'webgl2'
    expect(result.mode).toBe(shared ? 'shared-canvas' : 'multi-canvas')
    // Shared: the canvas's clear, then the view into its own target and its composite onto the canvas.
    expect(result.visible).toBe(shared ? 3 : 1)
    expect(result.visiblePixel).toEqual([255, 0, 0, 255])
    expect(result.leaving).toBe(shared ? 1 : 0)
    if (shared) expect(result.clearedPixel).toEqual([0, 0, 0, 0])
    expect(result.idle).toEqual([0, 0, 0, 0, 0])
    expect(result.idleClears).toBe(0)
    expect(result.backgroundChange).toBe(0)
    if (shared) expect(result.backgroundPixel).toEqual([0, 0, 0, 0])
    expect(result.backgroundIdle).toBe(0)
    expect(result.resized).toBe(shared ? 1 : 0)
    expect(result.resizedIdle).toBe(0)
    expect(result.prepared).toBe(1)
    expect(result.preparedIdle).toBe(0)
    expect(result.returning).toBe(shared ? 3 : 1)
    expect(result.returningPixel).toEqual([255, 0, 0, 255])
    expect(result.removed).toBe(shared ? 1 : 0)
    if (shared) expect(result.removedPixel).toEqual([0, 0, 0, 0])
    expect(result.removedIdle).toBe(0)
    // The clear, then the scene; composited through its own target on the WebGL2 shared canvas.
    expect(result.sharedDraws).toEqual(shared ? [3, 3] : [2, 2])
    expect(result.sharedRemoved).toBe(1)
    expect(result.sharedRemovedIdle).toBe(0)
    expect(errors).toEqual([])
  })
}
