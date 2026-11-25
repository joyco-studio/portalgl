import { expect, test } from '@playwright/test'

test.use({
  launchOptions: { args: ['--enable-unsafe-webgpu', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])] },
  deviceScaleFactor: 2,
})

for (const backend of ['webgpu', 'webgl2'] as const) {
  test(`${backend}: independent views clip, resize, cull, and release their targets`, async ({ page }) => {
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
      const { Metri, settleMeasurements } = await import(metriPath)
      document.body.innerHTML =
        '<div id="root"><div id="a" style="position:absolute;left:100px;top:120px;width:200px;height:120px"></div><div id="b" style="position:absolute;left:420px;top:120px;width:100px;height:120px"></div><div id="c" style="position:absolute;top:1400px;width:100px;height:120px"></div></div>'
      const root = document.querySelector<HTMLElement>('#root')!
      const hosts = ['a', 'b', 'c'].map((id) => document.getElementById(id)!)
      const metri = new Metri()
      metri.init()
      const renderer = new WebGPURenderer({ alpha: true, forceWebGL: backend === 'webgl2' })
      await renderer.init()
      const initialTarget = renderer.getCanvasTarget()
      const device = renderer.backend.device
      const geometry = new PlaneGeometry(10, 10)
      const materials = ['red', 'lime', 'blue'].map((color) => new MeshBasicNodeMaterial({ color }))
      let assetDisposals = 0
      geometry.addEventListener('dispose', () => assetDisposals++)
      const cycles = []
      for (let cycle = 0; cycle < 3; cycle++) {
        hosts[0].style.width = '200px'
        window.scrollTo(0, 0)
        const dom = new ThreeDOM({ renderer, metri, container: root })
        let sceneDraws = 0
        const entries = hosts.map((host, index) => {
          const scene = new Scene()
          scene.onBeforeRender = () => {
            sceneDraws++
          }
          scene.add(new Mesh(geometry, materials[index]))
          const camera = new PerspectiveCamera(50, 1, 0.1, 10)
          camera.position.z = 2
          return dom.addView(host, { scene, camera })
        })
        await settleMeasurements()
        const targets = new Set<ReturnType<typeof renderer.getCanvasTarget>>()
        let targetDisposals = 0
        let resizes = 0
        const setTarget = renderer.setCanvasTarget.bind(renderer)
        renderer.setCanvasTarget = (target: import('three/webgpu').CanvasTarget) => {
          if (target !== initialTarget && !targets.has(target)) {
            targets.add(target)
            target.addEventListener('dispose', () => targetDisposals++)
            target.addEventListener('resize', () => resizes++)
          }
          setTarget(target)
        }
        const draw = async () => {
          dom.advance()
          for (const entry of entries) await renderer.compileAsync(entry.scene, entry.camera)
          dom.render()
          const copy = document.createElement('canvas')
          copy.width = 1000
          copy.height = 800
          const context = copy.getContext('2d')!
          const canvases =
            dom.mode === 'multi-canvas'
              ? entries.filter((entry) => !entry.destroyed).map((entry) => entry.canvas!)
              : [renderer.domElement]
          for (const canvas of canvases) {
            const rect = canvas.getBoundingClientRect()
            context.drawImage(canvas, rect.left, rect.top, rect.width, rect.height)
          }
          return [
            [110, 130],
            [290, 230],
            [430, 150],
            [410, 150],
            [310, 150],
          ].map(([x, y]) => [...context.getImageData(x, y, 1, 1).data])
        }
        const pixels = await draw()
        renderer.setClearColor('magenta', 1)
        const coloredBackground = await draw()
        renderer.setClearColor(0, 0)
        const calls = sceneDraws
        const beforeResize = resizes
        dom.render()
        const visibleDraws = sceneDraws - calls
        const stableSize = beforeResize === resizes
        hosts[0].style.width = '240px'
        entries[0].tracked.refresh()
        await settleMeasurements()
        const resizedPixels = await draw()
        const aspect = entries[0].camera.aspect
        const bufferWidth = entries[0].canvas?.width
        entries[0].tracked.setElement(null)
        const detached = entries[0].tracked.rect === null && !entries[0].canvas?.isConnected
        entries[0].tracked.setElement(hosts[0])
        await settleMeasurements()
        const rebound = !entries[0].canvas || entries[0].canvas.parentElement === hosts[0]
        window.scrollTo(0, 180)
        await settleMeasurements()
        dom.advance()
        dom.render()
        const partialAspect = entries[0].camera.aspect
        const partialTop = entries[0].tracked.rect!.top
        const canvasCount = root.querySelectorAll('canvas').length
        const sameDevice = device === renderer.backend.device
        entries[0].tracked.destroy()
        window.scrollTo(0, 0)
        await settleMeasurements()
        const removedPixels = await draw()
        const releasedByTracker = entries[0].destroyed
        dom.destroy()
        dom.destroy()
        renderer.setCanvasTarget = setTarget
        cycles.push({
          mode: dom.mode,
          pixels,
          coloredBackground,
          resizedPixels,
          removedPixels,
          visibleDraws,
          stableSize,
          aspect,
          bufferWidth,
          detached,
          rebound,
          partialAspect,
          partialTop,
          canvasCount,
          sameDevice,
          releasedByTracker,
          targetDisposals,
          targetCount: targets.size,
          restored: renderer.getCanvasTarget() === initialTarget && entries.every((entry) => entry.camera.aspect === 1),
          canvasesAfter: root.querySelectorAll('canvas').length,
          rulersAfter: document.querySelectorAll('[data-heim-viewport]').length,
          assetDisposals,
        })
      }
      metri.dispose()
      geometry.dispose()
      for (const material of materials) material.dispose()
      renderer.dispose()
      return cycles
    }, backend)
    for (const cycle of result) {
      expect(cycle.mode).toBe(backend === 'webgpu' ? 'multi-canvas' : 'shared-canvas')
      expect(cycle.pixels).toEqual([
        [255, 0, 0, 255],
        [255, 0, 0, 255],
        [0, 255, 0, 255],
        [0, 0, 0, 0],
        [0, 0, 0, 0],
      ])
      expect(cycle.resizedPixels[4]).toEqual([255, 0, 0, 255])
      // Outside the views the page shows through on both backends: the clear color fills each view only.
      expect(cycle.coloredBackground[3]).toEqual([0, 0, 0, 0])
      expect(cycle.removedPixels[0]).toEqual([0, 0, 0, 0])
      expect(cycle.removedPixels[2]).toEqual([0, 255, 0, 255])
      expect(cycle.visibleDraws).toBe(2)
      expect(cycle.stableSize).toBe(true)
      expect(cycle.aspect).toBe(2)
      expect(cycle.partialAspect).toBe(2)
      expect(cycle.partialTop).toBe(-60)
      expect(cycle.canvasCount).toBe(backend === 'webgpu' ? 3 : 1)
      if (backend === 'webgpu') expect(cycle.bufferWidth).toBe(480)
      expect(cycle.detached).toBe(true)
      expect(cycle.rebound).toBe(true)
      expect(cycle.sameDevice).toBe(true)
      expect(cycle.releasedByTracker).toBe(true)
      expect(cycle.targetDisposals).toBe(cycle.targetCount)
      expect(cycle.restored).toBe(true)
      expect(cycle.canvasesAfter).toBe(0)
      expect(cycle.rulersAfter).toBe(0)
      expect(cycle.assetDisposals).toBe(0)
    }
    expect(errors).toEqual([])
  })
}
