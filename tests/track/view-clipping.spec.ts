import { expect, test } from '@playwright/test'

declare global {
  interface Window {
    cleanupClippingTest: () => { clipDestroyed: boolean; canvases: number; disposals: number }
  }
}

test.use({
  launchOptions: { args: ['--enable-unsafe-webgpu', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])] },
  deviceScaleFactor: 2,
})

for (const backend of ['webgpu', 'webgl2'] as const) {
  test(`${backend}: a scrolling window clips a pinned view without resizing or disposing it`, async ({ page }) => {
    // Repeated DPR-2 pixel readbacks take longer on CI's software renderer.
    test.slow()
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text())
    })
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
        '<main id="root" style="position:relative;height:4000px;background:#111"><div id="clip" style="position:absolute;top:0;left:150px;width:200px;height:600px"></div><div id="hero" style="position:sticky;top:0;margin-left:100px;width:400px;height:600px"></div><div id="other" style="position:sticky;top:20px;margin-left:700px;width:100px;height:100px"></div></main>'
      const root = document.getElementById('root')!
      const hero = document.getElementById('hero')!
      const clip = document.getElementById('clip')!
      const metri = new Metri()
      metri.init()
      const renderer = new WebGPURenderer({ forceWebGL: backend === 'webgl2', alpha: true })
      await renderer.init()
      renderer.setClearAlpha(0.25)
      const dom = new ThreeDOM({ renderer, metri, container: root, clipPadding: 0.1 })
      const geometry = new PlaneGeometry(20, 20)
      const material = new MeshBasicNodeMaterial({ color: 'lime' })
      const scene = new Scene()
      scene.add(new Mesh(geometry, material))
      const camera = new PerspectiveCamera(50, 1, 0.1, 100)
      camera.position.z = 5
      const view = dom.addView(hero, { scene, camera, clip, clipPadding: 0 })
      const overridePadding = view.clipPadding
      const otherScene = new Scene()
      otherScene.add(new Mesh(geometry, material))
      const otherCamera = new PerspectiveCamera(50, 1, 0.1, 100)
      otherCamera.position.z = 5
      const other = dom.addView(document.getElementById('other')!, { scene: otherScene, camera: otherCamera })
      let draws = 0
      let otherDraws = 0
      let disposals = 0
      let resizes = 0
      let clipReads = 0
      let clears = 0
      const clear = renderer.clear.bind(renderer)
      renderer.clear = (...args: Parameters<typeof renderer.clear>) => {
        clears++
        clear(...args)
      }
      scene.onBeforeRender = () => draws++
      otherScene.onBeforeRender = () => otherDraws++
      geometry.addEventListener('dispose', () => disposals++)
      material.addEventListener('dispose', () => disposals++)
      const targets = new Set<ReturnType<typeof renderer.getCanvasTarget>>()
      const setTarget = renderer.setCanvasTarget.bind(renderer)
      renderer.setCanvasTarget = (target: import('three/webgpu').CanvasTarget) => {
        if (!targets.has(target)) {
          targets.add(target)
          target.addEventListener('dispose', () => disposals++)
          target.addEventListener('resize', () => resizes++)
        }
        setTarget(target)
      }
      await settleMeasurements()
      dom.advance()
      await renderer.compileAsync(scene, camera)
      await renderer.compileAsync(otherScene, otherCamera)
      dom.render()
      const initialResizes = resizes
      const read = clip.getBoundingClientRect.bind(clip)
      clip.getBoundingClientRect = () => {
        clipReads++
        return read()
      }
      const samples = []
      for (let cycle = 0; cycle < 4; cycle++) {
        scene.background = cycle % 2 === 0 ? material.color : null
        for (const y of [0, 300, 600, 1200, 300, 0]) {
          window.scrollTo(0, y)
          await settleMeasurements()
          dom.advance()
          const before = draws
          const otherBefore = otherDraws
          const clearsBefore = clears
          dom.render()
          const copy = document.createElement('canvas')
          copy.width = 1000
          copy.height = 800
          const context = copy.getContext('2d')!
          const canvas = view.canvas ?? renderer.domElement
          const rect = canvas.getBoundingClientRect()
          context.drawImage(canvas, rect.left, rect.top, rect.width, rect.height)
          samples.push({
            y,
            draws: draws - before,
            otherDraws: otherDraws - otherBefore,
            clears: clears - clearsBefore,
            clearAlpha: renderer.getClearAlpha(),
            aspect: camera.aspect,
            height: view.tracked.rect!.height,
            inset: view.canvas?.style.clipPath,
            // Raw readback must show transparent clipped pixels on both backends.
            pixels: [
              [160, 100],
              [120, 100],
              [360, 100],
              [160, 400],
              [720, 30],
            ].map(([x, y]) => [...context.getImageData(x, y, 1, 1).data]),
          })
        }
      }
      // Preparation draws hidden scenes too; its final frame must erase those pixels.
      window.scrollTo(0, 600)
      await settleMeasurements()
      await dom.prepare()
      const hiddenCopy = document.createElement('canvas')
      hiddenCopy.width = 1000
      hiddenCopy.height = 800
      const hiddenContext = hiddenCopy.getContext('2d')!
      const hiddenCanvas = view.canvas ?? renderer.domElement
      const hiddenRect = hiddenCanvas.getBoundingClientRect()
      hiddenContext.drawImage(hiddenCanvas, hiddenRect.left, hiddenRect.top, hiddenRect.width, hiddenRect.height)
      const preparedAlpha = hiddenContext.getImageData(160, 100, 1, 1).data[3]
      const readsBefore = clipReads
      const clearsBefore = clears
      for (let frame = 0; frame < 20; frame++) {
        dom.advance()
        dom.render()
      }
      const scrolling = {
        disposals,
        resizes: resizes - initialResizes,
        steadyReads: clipReads - readsBefore,
        hiddenClears: clears - clearsBefore,
      }
      window.scrollTo(0, 0)
      hero.style.width = '500px'
      clip.style.width = '250px'
      view.tracked.refresh()
      view.clip!.refresh()
      await settleMeasurements()
      dom.advance()
      dom.render()
      const resized = { aspect: camera.aspect, clipWidth: view.clip!.rect!.width, width: view.canvas?.width }
      view.clip!.setElement(null)
      const before = draws
      dom.render()
      const detached = { draws: draws - before, inset: view.canvas?.style.clipPath }
      view.clip!.setElement(clip)
      await settleMeasurements()
      dom.advance()
      const beforeRebind = draws
      dom.render()
      const rebound = draws - beforeRebind
      const paddingSamples = []
      const paddingResizes = resizes
      for (const [padding, y] of [
        [0, 300],
        [0.25, 300],
        [0.25, 720],
        [0.25, 750],
        [4, 300],
      ]) {
        view.clipPadding = padding
        window.scrollTo(0, y)
        await settleMeasurements()
        dom.advance()
        const before = draws
        dom.render()
        const copy = document.createElement('canvas')
        copy.width = 1000
        copy.height = 800
        const context = copy.getContext('2d')!
        const canvas = view.canvas ?? renderer.domElement
        const rect = canvas.getBoundingClientRect()
        context.drawImage(canvas, rect.left, rect.top, rect.width, rect.height)
        paddingSamples.push({
          padding,
          y,
          draws: draws - before,
          aspect: camera.aspect,
          alpha: [
            [120, 100],
            [430, 100],
            [160, 320],
            [160, 10],
            [90, 100],
            [610, 100],
            [455, 100],
            [465, 100],
            [160, 440],
            [160, 460],
          ].map(([x, y]) => context.getImageData(x, y, 1, 1).data[3]),
        })
      }
      const paddingResizeCount = resizes - paddingResizes
      const rejectedPadding = [-1, Infinity, NaN].map((padding) => {
        try {
          view.clipPadding = padding
          return false
        } catch {
          return true
        }
      })
      view.clip!.setElement(null)
      const beforeMissing = draws
      dom.render()
      const missingPaddedDraws = draws - beforeMissing
      view.clipPadding = 0
      view.clip!.setElement(clip)
      // Leave the fixture rendering a partial window for a compositor screenshot.
      window.scrollTo(0, 300)
      await settleMeasurements()
      dom.advance()
      dom.render()
      window.cleanupClippingTest = () => {
        dom.destroy()
        const cleanup = {
          clipDestroyed: view.clip!.destroyed,
          canvases: root.querySelectorAll('canvas').length,
          disposals,
        }
        metri.dispose()
        geometry.dispose()
        material.dispose()
        renderer.dispose()
        return cleanup
      }
      return {
        mode: dom.mode,
        inheritedPadding: other.clipPadding,
        overridePadding,
        samples,
        scrolling,
        preparedAlpha,
        resized,
        detached,
        rebound,
        paddingSamples,
        paddingResizeCount,
        rejectedPadding,
        missingPaddedDraws,
        otherAlive: !other.destroyed,
      }
    }, backend)
    expect(result.mode).toBe(backend === 'webgpu' ? 'multi-canvas' : 'shared-canvas')
    expect(result.inheritedPadding).toBe(0.1)
    expect(result.overridePadding).toBe(0)
    expect(result.scrolling.disposals).toBe(0)
    expect(result.scrolling.resizes).toBe(0)
    expect(result.scrolling.steadyReads).toBe(0)
    expect(result.scrolling.hiddenClears).toBe(0)
    // The renderer's clear color fills each view only, so outside them the page shows on both backends.
    expect(result.preparedAlpha).toBe(0)
    for (const sample of result.samples) {
      expect(sample.draws, `hero at scroll ${sample.y}`).toBe(sample.y < 600 ? 1 : 0)
      expect(sample.otherDraws).toBe(1)
      expect(sample.aspect).toBeCloseTo(400 / 600)
      expect(sample.height).toBe(600)
      expect(sample.clearAlpha).toBe(0.25)
      expect(sample.clears).toBe(backend === 'webgpu' && sample.y !== 1200 ? 1 : 0)
      if (backend === 'webgpu') expect(sample.inset).toBe('')
      const clearedAlpha = 0
      expect(sample.pixels[0][3]).toBe(sample.y < 600 ? 255 : clearedAlpha)
      expect(sample.pixels[1][3]).toBe(clearedAlpha)
      expect(sample.pixels[2][3]).toBe(clearedAlpha)
      expect(sample.pixels[3][3]).toBe(sample.y === 0 ? 255 : clearedAlpha)
      if (backend === 'webgl2' && sample.y >= 600) expect(sample.pixels[4][1]).toBeGreaterThan(240)
    }
    expect(result.resized.aspect).toBeCloseTo(500 / 600)
    expect(result.resized.clipWidth).toBe(250)
    if (backend === 'webgpu') expect(result.resized.width).toBe(1000)
    expect(result.detached.draws).toBe(0)
    if (backend === 'webgpu') expect(result.detached.inset).toBe('')
    expect(result.rebound).toBe(1)
    expect(result.otherAlive).toBe(true)
    expect(result.paddingResizeCount).toBe(0)
    expect(result.rejectedPadding).toEqual([true, true, true])
    expect(result.missingPaddedDraws).toBe(0)
    const emptyAlpha = 0
    expect(result.paddingSamples.map((sample) => sample.draws)).toEqual([1, 1, 1, 0, 1])
    expect(result.paddingSamples[0].alpha.slice(0, 3)).toEqual([emptyAlpha, emptyAlpha, emptyAlpha])
    expect(result.paddingSamples[1].alpha.slice(0, 3)).toEqual([255, 255, 255])
    // A 250 × 600 clip expands by 62.5px horizontally and 150px vertically.
    expect(result.paddingSamples[1].alpha.slice(6)).toEqual([255, emptyAlpha, 255, emptyAlpha])
    expect(result.paddingSamples[2].alpha[3]).toBe(255)
    expect(result.paddingSamples[3].alpha[3]).toBe(emptyAlpha)
    for (const sample of result.paddingSamples) {
      expect(sample.aspect).toBeCloseTo(500 / 600)
      expect(sample.alpha.slice(4, 6)).toEqual([emptyAlpha, emptyAlpha])
    }

    const screenshot = await page.screenshot({ path: `test-results/hero-clip-${backend}.png` })
    const pixels = await page.evaluate(async (base64) => {
      const image = new Image()
      image.src = `data:image/png;base64,${base64}`
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = 1000
      canvas.height = 800
      const context = canvas.getContext('2d')!
      context.drawImage(image, 0, 0, 1000, 800)
      return [
        [160, 100],
        [120, 100],
        [410, 100],
        [160, 400],
      ].map(([x, y]) => [...context.getImageData(x, y, 1, 1).data])
    }, screenshot.toString('base64'))
    expect(pixels[0][1]).toBeGreaterThan(240)
    for (const pixel of pixels.slice(1)) expect(pixel[1]).toBeLessThan(100)
    expect(await page.evaluate(() => window.cleanupClippingTest())).toEqual({
      clipDestroyed: true,
      canvases: 0,
      // Each view's own canvas target on WebGPU; each view's output sizing target on the shared canvas.
      disposals: 2,
    })
    expect(errors).toEqual([])
  })
}
