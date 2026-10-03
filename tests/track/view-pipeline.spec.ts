import { expect, test } from '@playwright/test'

test.use({
  launchOptions: { args: ['--enable-unsafe-webgpu', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])] },
  deviceScaleFactor: 2,
})

for (const backend of ['webgpu', 'webgl2'] as const) {
  for (const manualOutput of [false, true]) {
    test(`${backend}: pipeline sizing, clipping, preparation and ${manualOutput ? 'manual' : 'automatic'} output transform`, async ({
      page,
    }) => {
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text())
      })
      await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
      const result = await page.evaluate(
        async ({ backend, manualOutput }) => {
          const threePath = '/tests/track/fixtures/webgpu.ts'
          const {
            ACESFilmicToneMapping,
            Color,
            Mesh,
            MeshBasicNodeMaterial,
            PerspectiveCamera,
            PlaneGeometry,
            RenderPipeline,
            Scene,
            WebGPURenderer,
          } = await import(threePath)
          const tslPath = '/tests/track/fixtures/tsl.ts'
          const { bloom, pass, vec4, renderOutput } = await import(tslPath)
          const adapterPath = '/tests/track/fixtures/portalgl-three.ts'
          const { ThreeDOM } = await import(adapterPath)
          const metriPath = '/tests/track/fixtures/metri.ts'
          const { Metri, settleMeasurements } = await import(metriPath)
          document.body.innerHTML =
            '<main style="position:relative;height:3000px"><div id="host" style="position:absolute;left:100px;top:100px;width:200px;height:100px"></div><div id="clip" style="position:absolute;left:160px;top:100px;width:80px;height:100px"></div><div id="other" style="position:absolute;left:400px;top:100px;width:100px;height:100px"></div><div id="hidden" style="position:absolute;top:2000px;width:120px;height:80px"></div></main>'
          const renderer = new WebGPURenderer({ forceWebGL: backend === 'webgl2', alpha: true })
          await renderer.init()
          renderer.toneMapping = ACESFilmicToneMapping
          renderer.setClearColor(0, 0)
          renderer.setDrawingBufferSize(200, 100, 2)
          const scene = new Scene()
          const camera = new PerspectiveCamera(50, 2, 0.1, 100)
          camera.position.z = 5
          const geometry = new PlaneGeometry(20, 20)
          const material = new MeshBasicNodeMaterial({
            color: new Color(0.5, 0.1, 0.2),
            opacity: 0.5,
            transparent: true,
          })
          scene.add(new Mesh(geometry, material))
          const scenePass = pass(scene, camera)
          const color = scenePass.getTextureNode()
          const glow = bloom(color, 0.2, 0.1, 0)
          const effect = vec4(color.rgb.mul(0.5).add(glow.rgb), color.a)
          const pipeline = new RenderPipeline(renderer)
          pipeline.outputColorTransform = !manualOutput
          pipeline.outputNode = manualOutput ? renderOutput(effect) : effect
          let calls = 0
          const render = pipeline.render.bind(pipeline)
          pipeline.render = () => {
            calls++
            render()
          }
          const sample = (canvas: HTMLCanvasElement, x: number, y: number) => {
            const copy = document.createElement('canvas')
            copy.width = canvas.width
            copy.height = canvas.height
            const ctx = copy.getContext('2d')!
            ctx.drawImage(canvas, 0, 0)
            return [...ctx.getImageData(x, y, 1, 1).data]
          }
          pipeline.render()
          const reference = sample(renderer.domElement, 100, 100)
          const metri = new Metri()
          metri.initialize()
          const dom = new ThreeDOM({ renderer, metri, container: document.querySelector('main')! })
          const host = document.getElementById('host')!
          const view = dom.addView(host, {
            scene,
            camera,
            pipeline,
            clip: document.getElementById('clip')!,
            clipPadding: 0,
          })
          const otherScene = new Scene()
          otherScene.background = new Color('lime')
          const other = dom.addView(document.getElementById('other')!, {
            scene: otherScene,
            camera: new PerspectiveCamera(),
          })
          const hiddenCamera = new PerspectiveCamera()
          const hiddenPass = pass(otherScene, hiddenCamera)
          const hiddenPipeline = new RenderPipeline(renderer, hiddenPass)
          dom.addView(document.getElementById('hidden')!, {
            scene: otherScene,
            camera: hiddenCamera,
            pipeline: hiddenPipeline,
          })
          let pipelineDisposed = false
          const dispose = pipeline.dispose.bind(pipeline)
          pipeline.dispose = () => {
            pipelineDisposed = true
            dispose()
          }
          await settleMeasurements()
          const prepared = await dom.prepare()
          const hiddenSize = [hiddenPass.renderTarget.width, hiddenPass.renderTarget.height]
          dom.advance()
          dom.render()
          const pixels = () => {
            const canvas = view.canvas ?? renderer.domElement
            const rect = canvas.getBoundingClientRect()
            const ratio = canvas.width / rect.width
            return [180, 120, 260].map((x) => sample(canvas, (x - rect.left) * ratio, (150 - rect.top) * ratio))
          }
          const initialPixels = pixels()
          const size = [scenePass.renderTarget.width, scenePass.renderTarget.height]
          const otherCanvas = other.canvas ?? renderer.domElement
          const otherRect = otherCanvas.getBoundingClientRect()
          const otherPixel = sample(otherCanvas, (450 - otherRect.left) * 2, (150 - otherRect.top) * 2)
          let allocations = 0
          scenePass.renderTarget.addEventListener('dispose', () => allocations++)
          const beforeCalls = calls
          for (let i = 0; i < 3; i++) dom.render()
          const steady = { allocations, calls: calls - beforeCalls }
          host.style.width = '240px'
          view.tracked.refresh()
          await settleMeasurements()
          dom.advance()
          dom.render()
          const resized = [scenePass.renderTarget.width, scenePass.renderTarget.height, camera.aspect]
          const resizedPixels = pixels()
          const savedTone = renderer.toneMapping
          const savedSpace = renderer.outputColorSpace
          const savedTarget = renderer.getCanvasTarget()
          pipeline.render = () => {
            renderer.toneMapping = 0
            renderer.outputColorSpace = 'srgb-linear'
            renderer.xr.enabled = true
            renderer.opaque = false
            throw new Error('pipeline failure')
          }
          const failures: string[] = []
          const restored: boolean[] = []
          for (const operation of [() => dom.render(), () => dom.prepare()]) {
            try {
              await operation()
            } catch (error) {
              failures.push((error as Error).message)
            }
            restored.push(
              renderer.toneMapping === savedTone &&
                renderer.outputColorSpace === savedSpace &&
                renderer.getCanvasTarget() === savedTarget &&
                renderer.getRenderTarget() === null &&
                renderer.getOutputRenderTarget() === null &&
                !renderer.xr.enabled &&
                renderer.opaque &&
                (!view.canvas || view.canvas.style.visibility !== 'hidden')
            )
          }
          pipeline.render = render
          await dom.prepare()
          dom.render()
          const mode = dom.mode
          dom.destroy()
          const ownership = !pipelineDisposed && view.pipeline === pipeline
          pipeline.render()
          const reusable = sample(renderer.domElement, 100, 100)
          pipeline.dispose()
          hiddenPipeline.dispose()
          glow.dispose()
          scenePass.dispose()
          hiddenPass.dispose()
          material.dispose()
          geometry.dispose()
          metri.disposeAll()
          renderer.dispose()
          return {
            mode,
            reference,
            initialPixels,
            resizedPixels,
            size,
            hiddenSize,
            prepared,
            otherPixel,
            steady,
            resized,
            failures,
            restored,
            ownership,
            reusable,
          }
        },
        { backend, manualOutput }
      )
      expect(result.mode).toBe(backend === 'webgpu' ? 'multi-canvas' : 'shared-canvas')
      expect(result.reference[3]).toBeCloseTo(128, -1)
      for (const pixels of [result.initialPixels, result.resizedPixels]) {
        pixels[0].forEach((value, i) => expect(Math.abs(value - result.reference[i])).toBeLessThanOrEqual(2))
        expect(pixels[1][3]).toBe(0)
        expect(pixels[2][3]).toBe(0)
      }
      expect(result.size).toEqual([400, 200])
      expect(result.hiddenSize).toEqual([240, 160])
      expect(result.prepared).toBe(3)
      expect(result.otherPixel[1]).toBeGreaterThan(220)
      expect(result.steady).toEqual({ allocations: 0, calls: 3 })
      expect(result.resized).toEqual([480, 200, 2.4])
      expect(result.failures).toEqual(['pipeline failure', 'pipeline failure'])
      expect(result.restored).toEqual([true, true])
      expect(result.ownership).toBe(true)
      result.reusable.forEach((value, i) => expect(Math.abs(value - result.reference[i])).toBeLessThanOrEqual(2))
      expect(errors).toEqual([])
    })
  }
}

for (const backend of ['webgpu', 'webgl2'] as const) {
  test(`${backend}: shared pipelines compose with direct views and scenes in registration order`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text())
    })
    await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
    const result = await page.evaluate(async (backend) => {
      const threePath = '/tests/track/fixtures/webgpu.ts'
      const {
        REVISION,
        Color,
        Mesh,
        MeshBasicNodeMaterial,
        PerspectiveCamera,
        PlaneGeometry,
        RenderPipeline,
        Scene,
        WebGPURenderer,
      } = await import(threePath)
      const tslPath = '/tests/track/fixtures/tsl.ts'
      const { pass } = await import(tslPath)
      const adapterPath = '/tests/track/fixtures/portalgl-three.ts'
      const { ThreeDOM } = await import(adapterPath)
      const metriPath = '/tests/track/fixtures/metri.ts'
      const { Metri, settleMeasurements } = await import(metriPath)
      document.body.innerHTML =
        '<main style="position:relative;height:3000px"><div id="host" style="position:absolute;left:100px;top:100px;width:200px;height:100px"></div><div id="green" style="position:absolute;left:100px;top:100px;width:140px;height:100px"></div><div id="blue" style="position:absolute;left:160px;top:100px;width:140px;height:100px"></div></main>'
      const renderer = new WebGPURenderer({ forceWebGL: backend === 'webgl2', alpha: true })
      await renderer.init()
      renderer.setClearColor(0, 0.75) // Overlay layers must clear transparently regardless of this.
      const metri = new Metri()
      metri.initialize()
      const dom = new ThreeDOM({ renderer, metri, container: document.querySelector('main')! })
      const red = new Scene()
      red.background = new Color('red')
      const view = dom.addView(document.getElementById('host')!, { scene: red, camera: new PerspectiveCamera() })
      const geometry = new PlaneGeometry(1, 1)
      const layers = ['green', 'blue'].map((id) => {
        const scene = new Scene()
        const camera = new PerspectiveCamera(50, 1, 0.1, 100)
        const material = new MeshBasicNodeMaterial({
          color: id === 'green' ? 'lime' : 'blue',
          opacity: 0.5,
          transparent: true,
        })
        const object = new Mesh(geometry, material)
        scene.add(object)
        const scenePass = pass(scene, camera)
        const pipeline = new RenderPipeline(renderer, scenePass)
        const world = dom.addScene({ scene, camera, pipeline: id === 'green' ? pipeline : undefined })
        world.track(document.getElementById(id)!, object, { clip: false, fill: 1, depth: 4 })
        return { scene, camera, pipeline, scenePass, world, material }
      })
      let duplicateRejected = false
      let foreignRejected = false
      try {
        dom.addScene({ scene: new Scene(), camera: new PerspectiveCamera(), pipeline: layers[0].pipeline })
      } catch {
        duplicateRejected = true
      }
      const foreign = new WebGPURenderer()
      const foreignPipeline = new RenderPipeline(foreign)
      try {
        dom.addView(document.createElement('div'), {
          scene: red,
          camera: new PerspectiveCamera(),
          pipeline: foreignPipeline,
        })
      } catch {
        foreignRejected = true
      }
      foreignPipeline.dispose()
      await settleMeasurements()
      dom.advance()
      const sample = () => {
        dom.render()
        const copy = document.createElement('canvas')
        copy.width = 1000
        copy.height = 800
        const context = copy.getContext('2d')!
        for (const canvas of [view.canvas, renderer.domElement].filter(Boolean) as HTMLCanvasElement[]) {
          const rect = canvas.getBoundingClientRect()
          context.drawImage(canvas, rect.left, rect.top, rect.width, rect.height)
        }
        return [140, 200, 260, 400].map((x) => [...context.getImageData(x, 150, 1, 1).data])
      }
      const composed = sample()
      const shared = dom.sharedCanvas!.geometry.canvas
      const passSize = [layers[0].scenePass.renderTarget.width, layers[0].scenePass.renderTarget.height]
      // Removing the final pipeline must safely return to direct shared rendering.
      layers[0].world.destroy()
      const removed = sample()
      dom.destroy()
      for (const layer of layers) {
        layer.pipeline.dispose()
        layer.scenePass.dispose()
        layer.material.dispose()
      }
      geometry.dispose()
      metri.disposeAll()
      renderer.dispose()
      return {
        revision: REVISION,
        composed,
        removed,
        passSize,
        expectedSize: [shared.width * 2, shared.height * 2],
        duplicateRejected,
        foreignRejected,
      }
    }, backend)
    // r184 converts premultiplied RGB directly; r185 unpremultiplies first.
    // Preserve each installed Three revision's output instead of patching its graph.
    const channel = result.revision === '184' ? 188 : 128
    const expected = [
      [128, channel, 0, 255],
      [64, channel / 2, channel, 255],
      [128, 0, channel, 255],
      [0, 0, 0, 0],
    ]
    result.composed.forEach((pixel, j) =>
      pixel.forEach((value, i) =>
        expect(Math.abs(value - expected[j][i]), JSON.stringify(result)).toBeLessThanOrEqual(2)
      )
    )
    expect(result.removed[0]).toEqual([255, 0, 0, 255])
    expect(result.removed[3][3]).toBe(0)
    expect(result.passSize).toEqual(result.expectedSize)
    expect(result.duplicateRejected).toBe(true)
    expect(result.foreignRejected).toBe(true)
    expect(errors).toEqual([])
  })
}
