import { expect, test } from '@playwright/test'

test.use({
  launchOptions: { args: ['--enable-unsafe-webgpu', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])] },
  deviceScaleFactor: 2,
})

for (const backend of ['webgpu', 'webgl2'] as const) {
  test(`${backend}: views skipped during preparation render when their hosts gain bounds`, async ({ page }) => {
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
      document.body.innerHTML = '<main id="root" style="position:relative;height:800px"></main>'
      const root = document.getElementById('root')!
      const metri = new Metri({ autoUpdate: false })
      metri.initialize()
      const renderer = new WebGPURenderer({ alpha: true, forceWebGL: backend === 'webgl2' })
      await renderer.init()
      const dom = new ThreeDOM({ renderer, metri, container: root })
      const geometry = new PlaneGeometry(10, 10)
      const material = new MeshBasicNodeMaterial({ color: 'red' })
      const draws = [0, 0, 0, 0, 0]
      try {
        const entries = ['visible', 'zero-width', 'zero-height', 'hidden', 'unbound'].map((state, index) => {
          const host = document.createElement('div')
          Object.assign(host.style, {
            position: 'absolute',
            left: `${index * 120}px`,
            top: '20px',
            width: state === 'zero-width' ? '0' : '100px',
            height: state === 'zero-height' ? '0' : '100px',
            display: state === 'hidden' ? 'none' : 'block',
          })
          root.append(host)
          const scene = new Scene()
          scene.add(new Mesh(geometry, material))
          scene.onBeforeRender = () => {
            draws[index]++
          }
          const camera = new PerspectiveCamera(50, 1, 0.1, 100)
          camera.position.z = 5
          const view = dom.addView(host, { scene, camera })
          if (state === 'unbound') view.tracked.setElement(null)
          return { view, host }
        })
        const prepared = await dom.prepare()
        const beforeReveal = [...draws]
        for (const { view, host } of entries) {
          Object.assign(host.style, { width: '100px', height: '100px', display: 'block' })
          if (!view.tracked.el) view.tracked.setElement(host)
          view.tracked.refresh()
        }
        await settleMeasurements()
        metri.update()
        dom.advance()
        dom.render()
        const pixels = entries.map(({ view, host }) => {
          const canvas = view.canvas ?? renderer.domElement
          const copy = document.createElement('canvas')
          copy.width = canvas.width
          copy.height = canvas.height
          const context = copy.getContext('2d')!
          context.drawImage(canvas, 0, 0)
          const bounds = canvas.getBoundingClientRect()
          const rect = host.getBoundingClientRect()
          const x = ((rect.left + rect.width / 2 - bounds.left) * canvas.width) / bounds.width
          const y = ((rect.top + rect.height / 2 - bounds.top) * canvas.height) / bounds.height
          return Array.from(context.getImageData(x, y, 1, 1).data)
        })
        return { prepared, beforeReveal, afterReveal: draws, pixels }
      } finally {
        dom.destroy()
        metri.disposeAll()
        geometry.dispose()
        material.dispose()
        renderer.dispose()
      }
    }, backend)
    expect(result.prepared).toBe(1)
    expect(result.beforeReveal.slice(1)).toEqual([0, 0, 0, 0])
    expect(result.afterReveal.every((draws) => draws > 0)).toBe(true)
    for (const pixel of result.pixels) expect(pixel).toEqual([255, 0, 0, 255])
  })

  test(`${backend}: Warmup awaits view preparation before scene discovery and resume`, async ({ page }) => {
    await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
    const results = await page.evaluate(async (backend) => {
      const threePath = '/tests/track/fixtures/webgpu.ts'
      const { Mesh, MeshBasicNodeMaterial, PerspectiveCamera, PlaneGeometry, Scene, WebGPURenderer } = await import(
        threePath
      )
      const adapterPath = '/tests/track/fixtures/portalgl-three.ts'
      const { ThreeDOM } = await import(adapterPath)
      const warmupPath = '/tests/track/fixtures/warmup.ts'
      const { Warmup } = await import(warmupPath)
      const metriPath = '/tests/track/fixtures/metri.ts'
      const { Metri } = await import(metriPath)
      const results = []
      for (const cancel of [false, true]) {
        document.body.innerHTML = '<div id="host" style="width:200px;height:100px"></div>'
        const metri = new Metri({ autoUpdate: false })
        metri.initialize()
        const renderer = new WebGPURenderer({ alpha: true, forceWebGL: backend === 'webgl2' })
        await renderer.init()
        const dom = new ThreeDOM({ renderer, metri, container: document.body })
        const geometry = new PlaneGeometry(10, 10)
        const material = new MeshBasicNodeMaterial({ color: 'lime' })
        const scene = new Scene()
        scene.add(new Mesh(geometry, material))
        const camera = new PerspectiveCamera(50, 1, 0.1, 100)
        camera.position.z = 5
        dom.addView(document.getElementById('host')!, { scene, camera })
        const shared = new Scene()
        const sharedCamera = new PerspectiveCamera()
        dom.addScene({ scene: shared, camera: sharedCamera })
        const events: string[] = []
        let paused = false
        const pausedDraws: boolean[] = []
        scene.onBeforeRender = () => {
          pausedDraws.push(paused)
        }
        let release!: () => void
        let measuring!: () => void
        const gate = new Promise<void>((resolve) => {
          release = resolve
        })
        const entered = new Promise<void>((resolve) => {
          measuring = resolve
        })
        const measure = metri.measure.bind(metri)
        metri.measure = async (...args: Parameters<typeof metri.measure>) => {
          const result = await measure(...args)
          measuring()
          await gate
          return result
        }
        const warmup = new Warmup({
          pause: () => {
            paused = true
            events.push('pause')
          },
          resume: () => {
            paused = false
            events.push('resume')
          },
          initTexture: (texture) => renderer.initTexture(texture),
          compile: async (scene, camera) => {
            events.push('compile')
            await renderer.compileAsync(scene, camera)
          },
          render: () => {
            events.push('render')
            dom.render()
          },
        } satisfies import('@joycostudio/xyz/three').WarmupDriver)
        warmup.add({
          async warmup() {
            events.push('prepare')
            const count = await dom.prepare()
            events.push(`prepared:${count}`)
          },
        })
        const started = warmup.start(shared, sharedCamera)
        await entered
        if (cancel) warmup.dispose()
        const beforeRelease = [...events]
        release()
        await started
        results.push({ cancel, beforeRelease, events, pausedDraws, aspect: camera.aspect })
        warmup.dispose()
        dom.destroy()
        metri.disposeAll()
        geometry.dispose()
        material.dispose()
        renderer.dispose()
      }
      return results
    }, backend)
    for (const result of results) {
      expect(result.beforeRelease).toEqual(['pause', 'prepare'])
      expect(result.events).toEqual(
        result.cancel
          ? ['pause', 'prepare', 'prepared:1', 'resume']
          : ['pause', 'prepare', 'prepared:1', 'compile', 'render', 'render', 'resume']
      )
      expect(result.pausedDraws.length).toBeGreaterThan(0)
      expect(result.pausedDraws.every(Boolean)).toBe(true)
      expect(result.aspect).toBe(2)
    }
  })

  test(`${backend}: preparation moves first-reveal allocations to startup`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
    const results = await page.evaluate(async (backend) => {
      const threePath = '/tests/track/fixtures/webgpu.ts'
      const { Mesh, MeshBasicNodeMaterial, PerspectiveCamera, PlaneGeometry, Scene, Vector4, WebGPURenderer } =
        await import(threePath)
      const viewsPath = '/tests/track/fixtures/portalgl-three.ts'
      const { ThreeDOM } = await import(viewsPath)
      const metriPath = '/tests/track/fixtures/metri.ts'
      const { Metri, settleMeasurements } = await import(metriPath)
      const results = []
      for (const warm of [false, true]) {
        document.body.innerHTML =
          '<main id="root" style="position:relative;height:4000px"><div id="clip" style="width:0;height:200px;position:absolute"></div></main>'
        window.scrollTo(0, 0)
        const root = document.getElementById('root')!
        const metri = new Metri({ autoUpdate: false })
        metri.initialize()
        const renderer = new WebGPURenderer({ forceWebGL: backend === 'webgl2', alpha: true, antialias: true })
        await renderer.init()
        const dom = new ThreeDOM({ renderer, metri, container: root })
        const geometry = new PlaneGeometry(4, 4)
        const materials: import('three/webgpu').MeshBasicNodeMaterial[] = []
        const entries = Array.from({ length: 5 }, (_, index) => {
          const host = document.createElement('div')
          Object.assign(host.style, {
            position: 'absolute',
            left: '0',
            top: `${index * 800}px`,
            width: index === 4 ? '0' : '200px',
            height: '200px',
          })
          root.append(host)
          const scene = new Scene()
          const material = new MeshBasicNodeMaterial({ color: ['red', 'lime', 'blue', 'yellow', 'white'][index] })
          materials.push(material)
          scene.add(new Mesh(geometry, material))
          const camera = new PerspectiveCamera(50, 1, 0.1, 100)
          camera.position.z = 5
          return dom.addView(host, { scene, camera, clip: index === 3 ? document.getElementById('clip')! : undefined })
        })
        const methods = [
          'createTexture',
          'createAttribute',
          'createIndexAttribute',
          'createProgram',
          'createRenderPipeline',
          'createBindings',
        ] as const
        const counts: Record<string, number> = Object.fromEntries(methods.map((name) => [name, 0]))
        const driver = renderer.backend as unknown as Record<string, (...args: unknown[]) => unknown>
        for (const name of methods) {
          const original = driver[name].bind(driver)
          driver[name] = (...args) => {
            counts[name]++
            return original(...args)
          }
        }
        const target = renderer.getCanvasTarget()
        renderer.setViewport(1, 2, 3, 4)
        renderer.setScissor(5, 6, 7, 8)
        renderer.setScissorTest(true)
        renderer.autoClear = false
        const snapshot = () => ({
          target: renderer.getCanvasTarget() === target,
          viewport: renderer.getViewport(new Vector4()).toArray(),
          scissor: renderer.getScissor(new Vector4()).toArray(),
          scissorTest: renderer.getScissorTest(),
          autoClear: renderer.autoClear,
        })
        const before = snapshot()
        const activationSnapshots: ReturnType<typeof snapshot>[] = []
        for (const entry of entries) entry.once('active', () => activationSnapshots.push(snapshot()))
        const firstCanvas = entries[0].canvas ?? renderer.domElement
        firstCanvas.style.setProperty('visibility', 'visible', 'important')
        const firstVisibilityDuringDraw: string[] = []
        let firstDraws = 0
        const firstDrawsBeforeWarm: number[] = []
        const drawn = new Set()
        const render = renderer.render.bind(renderer)
        renderer.render = (...args: Parameters<import('three/webgpu').WebGPURenderer['render']>) => {
          if (!drawn.has(args[0]) && entries.some((view) => view.scene === args[0])) {
            drawn.add(args[0])
            firstVisibilityDuringDraw.push(firstCanvas.style.visibility)
            firstDrawsBeforeWarm.push(firstDraws)
          }
          if (args[0] === entries[0].scene) firstDraws++
          return render(...args)
        }
        let prepared = 0
        if (warm) prepared = await dom.prepare()
        const preparationActivations = activationSnapshots.slice()
        const activityAfterPrepare = entries.map((entry) => entry.active)
        const restored = snapshot()
        const visibility = [firstCanvas.style.visibility, firstCanvas.style.getPropertyPriority('visibility')]
        await settleMeasurements()
        metri.update()
        dom.advance()
        dom.render()
        const afterStartup = { ...counts }
        const timings = []
        for (const y of [800, 1600, 2400]) {
          window.scrollTo(0, y)
          if (y === 2400) {
            const clip = document.getElementById('clip')!
            Object.assign(clip.style, { top: '2400px', width: '200px' })
            entries[3].clip!.refresh()
          }
          await settleMeasurements()
          metri.update()
          dom.advance()
          const start = performance.now()
          dom.render()
          timings.push(performance.now() - start)
        }
        const revealAllocations = Object.fromEntries(methods.map((name) => [name, counts[name] - afterStartup[name]]))
        const sizes = entries.map((view) => (view.canvas ? [view.canvas.width, view.canvas.height] : null))
        results.push({
          warm,
          prepared,
          preparationActivations,
          activityAfterPrepare,
          firstVisibilityDuringDraw,
          firstDrawsBeforeWarm,
          before,
          restored,
          visibility,
          revealAllocations,
          sizes,
          timings,
        })
        dom.destroy()
        metri.disposeAll()
        geometry.dispose()
        for (const material of materials) material.dispose()
        renderer.dispose()
      }
      return results
    }, backend)
    const [cold, warm] = results
    expect(Object.values(cold.revealAllocations).reduce((sum, value) => sum + value, 0)).toBeGreaterThan(0)
    expect(warm.prepared).toBe(4)
    expect(warm.preparationActivations).toEqual([warm.before, warm.before])
    expect(warm.activityAfterPrepare).toEqual([true, true, false, false, false])
    expect(warm.firstVisibilityDuringDraw).toEqual(['hidden', 'hidden', 'hidden', 'hidden'])
    // The completed view isn't redrawn for each subsequent warm-up draw.
    expect(warm.firstDrawsBeforeWarm).toEqual([0, 1, 1, 1])
    expect(warm.restored).toEqual(warm.before)
    expect(warm.visibility).toEqual(['visible', 'important'])
    expect(Object.values(warm.revealAllocations)).toEqual([0, 0, 0, 0, 0, 0])
    if (backend === 'webgpu') expect(warm.sizes.slice(0, 4)).toEqual(Array(4).fill([400, 400]))
    expect(errors).toEqual([])
    await test
      .info()
      .attach(`${backend}-preparation`, { body: JSON.stringify(results, null, 2), contentType: 'application/json' })
  })

  test(`${backend}: cancellation, failure, and destruction release preparation ownership`, async ({ page }) => {
    await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
    const results = await page.evaluate(async (backend) => {
      const threePath = '/tests/track/fixtures/webgpu.ts'
      const { Mesh, MeshBasicNodeMaterial, PerspectiveCamera, PlaneGeometry, Scene, WebGPURenderer } = await import(
        threePath
      )
      const viewsPath = '/tests/track/fixtures/portalgl-three.ts'
      const { ThreeDOM } = await import(viewsPath)
      const metriPath = '/tests/track/fixtures/metri.ts'
      const { Metri } = await import(metriPath)
      const results = []
      for (const action of ['abort', 'fail', 'destroy']) {
        document.body.innerHTML = '<div id="root"><div id="host" style="width:100px;height:100px"></div></div>'
        const root = document.getElementById('root')!
        const metri = new Metri({ autoUpdate: false })
        metri.initialize()
        const renderer = new WebGPURenderer({ forceWebGL: backend === 'webgl2', alpha: true })
        await renderer.init()
        const dom = new ThreeDOM({ renderer, metri, container: root })
        const geometry = new PlaneGeometry()
        const material = new MeshBasicNodeMaterial()
        const scene = new Scene()
        scene.add(new Mesh(geometry, material))
        const camera = new PerspectiveCamera()
        camera.position.z = 5
        const view = dom.addView(document.getElementById('host')!, { scene, camera })
        const abort = new AbortController()
        let started!: () => void
        let finish!: () => void
        const measuring = new Promise<void>((resolve) => {
          started = resolve
        })
        const gate = new Promise<void>((resolve) => {
          finish = resolve
        })
        const measure = metri.measure.bind(metri)
        metri.measure = async (...args: Parameters<import('@joycostudio/metri').Metri['measure']>) => {
          const result = await measure(...args)
          started()
          await gate
          if (action === 'fail') throw new Error('measurement failed')
          return result
        }
        let draws = 0
        const render = renderer.render.bind(renderer)
        renderer.render = (...args: Parameters<typeof renderer.render>) => {
          draws++
          return render(...args)
        }
        const preparing = dom.prepare({ signal: abort.signal }).catch((error: Error) => error.message)
        await measuring
        const before = draws
        dom.render()
        const suppressed = draws === before
        const concurrent = await dom.prepare().catch((error: Error) => error.message)
        if (action === 'abort') abort.abort()
        if (action === 'destroy') dom.destroy()
        finish()
        const error = await preparing
        const cancelledDraws = draws - before
        metri.measure = measure
        const retry = action === 'destroy' ? null : await dom.prepare()
        dom.destroy()
        results.push({
          action,
          error,
          suppressed,
          concurrent,
          cancelledDraws,
          retry,
          destroyed: view.destroyed,
          canvases: root.querySelectorAll('canvas').length,
          rulers: document.querySelectorAll('[data-heim-viewport]').length,
        })
        metri.disposeAll()
        geometry.dispose()
        material.dispose()
        renderer.dispose()
      }
      return results
    }, backend)
    for (const result of results) {
      expect(typeof result.error).toBe('string')
      expect(result.suppressed).toBe(true)
      expect(result.concurrent).toBe('View preparation is already running.')
      expect(result.cancelledDraws).toBe(0)
      expect(result.retry).toBe(result.action === 'destroy' ? null : 1)
      expect(result.destroyed).toBe(true)
      expect(result.canvases).toBe(0)
      expect(result.rulers).toBe(0)
    }
  })
}
