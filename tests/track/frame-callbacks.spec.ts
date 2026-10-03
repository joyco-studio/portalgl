import { expect, test } from '@playwright/test'
import type { ThreeFrameInfo } from 'portalgl/three'

test.use({
  launchOptions: { args: ['--enable-unsafe-webgpu', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])] },
})

for (const backend of ['webgpu', 'webgl2'] as const) {
  for (const failure of ['render', 'activity'] as const) {
    test(`${backend}: completed tick clocks survive ${failure} errors`, async ({ page }) => {
      await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
      const result = await page.evaluate(
        async ({ backend, failure }) => {
          const threePath = '/tests/track/fixtures/webgpu.ts'
          const { PerspectiveCamera, Scene, WebGPURenderer } = await import(threePath)
          const adapterPath = '/tests/track/fixtures/portalgl-three.ts'
          const { ThreeDOM } = await import(adapterPath)
          const metriPath = '/tests/track/fixtures/metri.ts'
          const { Metri, settleMeasurements } = await import(metriPath)
          document.body.innerHTML =
            '<main><div style="width:100px;height:100px"></div><div style="width:100px;height:100px"></div></main>'
          const metri = new Metri()
          metri.initialize()
          const renderer = new WebGPURenderer({ alpha: true, forceWebGL: backend === 'webgl2' })
          await renderer.init()
          const dom = new ThreeDOM({ renderer, metri, container: document.querySelector('main')! })
          const error = new Error(`${failure} failed`)
          const deltas: number[][] = [[], []]
          let failing = true
          const views = [...document.querySelectorAll('main > div')].map((element, index) =>
            dom.addView(element as HTMLElement, {
              scene: new Scene(),
              camera: new PerspectiveCamera(),
              onFrame: ({ delta }: ThreeFrameInfo) => deltas[index].push(delta),
              onActive: () => {
                if (failing && failure === 'activity') throw error
              },
            })
          )
          const render = renderer.render.bind(renderer)
          renderer.render = (...args: Parameters<typeof renderer.render>) => {
            if (failing && failure === 'render' && args[0] === views[0].scene) throw error
            return render(...args)
          }
          await settleMeasurements()
          let reported = false
          try {
            dom.update(1000)
          } catch (caught) {
            reported = caught === error
          }
          failing = false
          dom.update(1016)
          dom.destroy()
          metri.disposeAll()
          renderer.dispose()
          return { reported, deltas }
        },
        { backend, failure }
      )
      expect(result).toEqual({
        reported: true,
        deltas: [
          [0, 0.016],
          [0, 0.016],
        ],
      })
    })
  }

  test(`${backend}: artistic ticks follow placement, share one scene clock, and precede drawing`, async ({ page }) => {
    await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
    const result = await page.evaluate(async (backend) => {
      const threePath = '/tests/track/fixtures/webgpu.ts'
      const { Color, PerspectiveCamera, Scene, WebGPURenderer } = await import(threePath)
      const adapterPath = '/tests/track/fixtures/portalgl-three.ts'
      const { ThreeDOM } = await import(adapterPath)
      const metriPath = '/tests/track/fixtures/metri.ts'
      const { Metri, settleMeasurements } = await import(metriPath)
      document.body.innerHTML = `<main style="height:3000px">
        <div id="owner" style="position:absolute;top:2000px;width:160px;height:80px"></div>
        <div id="mirror" style="width:160px;height:80px"></div>
        <div id="other" style="width:160px;height:80px"></div>
      </main>`
      const metri = new Metri()
      metri.initialize()
      const renderer = new WebGPURenderer({ alpha: true, forceWebGL: backend === 'webgl2' })
      await renderer.init()
      const dom = new ThreeDOM({ renderer, metri, container: document.querySelector('main')! })
      const scene = new Scene()
      scene.background = new Color('red')
      const samples: Array<{ time: number; delta: number; active: boolean; aspect: number; width: number }> = []
      const order: string[] = []
      const owner = dom.addView(document.getElementById('owner')!, {
        scene,
        camera: new PerspectiveCamera(),
        onFrame: ({ time, delta }: ThreeFrameInfo) => {
          order.push('tick:owner')
          samples.push({
            time,
            delta,
            active: owner.active,
            aspect: owner.camera.aspect,
            width: owner.tracked.rect!.width,
          })
          scene.background.set('blue')
          // Nested update and render calls cannot draw before the remaining ticks.
          dom.update(time)
          dom.render()
        },
      })
      const mirrorHost = document.getElementById('mirror')!
      const mirror = dom.addView(mirrorHost, { scene, camera: new PerspectiveCamera() })
      const otherScene = new Scene()
      dom.addView(document.getElementById('other')!, {
        scene: otherScene,
        camera: new PerspectiveCamera(),
        onFrame: () => order.push('tick:other'),
      })
      let duplicateRejected = false
      try {
        dom.addScene({ scene, camera: new PerspectiveCamera(), onFrame: () => {} })
      } catch (error) {
        duplicateRejected = error instanceof Error && error.message.includes('onFrame owner')
      }
      const render = renderer.render.bind(renderer)
      renderer.render = (...args: Parameters<typeof renderer.render>) => {
        if (args[0] === scene) order.push('draw:mirror')
        if (args[0] === otherScene) order.push('draw:other')
        return render(...args)
      }
      await settleMeasurements()
      dom.update(1000)
      const firstOrder = order.slice()
      const canvas = mirror.canvas ?? renderer.domElement
      const bounds = canvas.getBoundingClientRect()
      const copy = document.createElement('canvas')
      copy.width = 1000
      copy.height = 800
      const context = copy.getContext('2d')!
      context.drawImage(canvas, bounds.left, bounds.top, bounds.width, bounds.height)
      const pixel = [...context.getImageData(20, 20, 1, 1).data]
      dom.update(1016)
      mirror.tracked.setElement(null)
      dom.update(1032)
      mirror.tracked.setElement(mirrorHost)
      await settleMeasurements()
      dom.update(5000)
      dom.update(9000)
      dom.update(8990)
      let invalidRejected = false
      try {
        dom.update(NaN)
      } catch (error) {
        invalidRejected = error instanceof RangeError
      }
      dom.advance(10000)
      dom.render()
      await dom.prepare()
      const afterManualAndPrepare = samples.length
      owner.destroy()
      dom.update(10016)
      const afterDestroy = samples.length
      const replacementDeltas: number[] = []
      dom.addView(document.getElementById('owner')!, {
        scene,
        camera: new PerspectiveCamera(),
        onFrame: ({ delta }: ThreeFrameInfo) => replacementDeltas.push(delta),
      })
      dom.update(10032)
      const mode = dom.mode
      dom.destroy()
      dom.update(10048)
      metri.disposeAll()
      renderer.dispose()
      return {
        mode,
        samples,
        firstOrder,
        pixel,
        duplicateRejected,
        invalidRejected,
        afterManualAndPrepare,
        afterDestroy,
        replacementDeltas,
      }
    }, backend)
    expect(result.mode).toBe(backend === 'webgpu' ? 'multi-canvas' : 'shared-canvas')
    expect(result.firstOrder).toEqual(['tick:owner', 'tick:other', 'draw:mirror', 'draw:other'])
    expect(result.pixel).toEqual([0, 0, 255, 255])
    expect(result.samples).toEqual([
      { time: 1000, delta: 0, active: false, aspect: 2, width: 160 },
      { time: 1016, delta: 0.016, active: false, aspect: 2, width: 160 },
      { time: 5000, delta: 0, active: false, aspect: 2, width: 160 },
      { time: 9000, delta: 0.1, active: false, aspect: 2, width: 160 },
      { time: 8990, delta: 0, active: false, aspect: 2, width: 160 },
    ])
    expect(result.duplicateRejected).toBe(true)
    expect(result.invalidRejected).toBe(true)
    expect(result.afterManualAndPrepare).toBe(5)
    expect(result.afterDestroy).toBe(5)
    expect(result.replacementDeltas).toEqual([0])
  })

  test(`${backend}: shared scenes tick while culled and render their updated transforms`, async ({ page }) => {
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
      document.body.innerHTML = '<main></main>'
      const metri = new Metri()
      metri.initialize()
      const renderer = new WebGPURenderer({ alpha: true, forceWebGL: backend === 'webgl2' })
      await renderer.init()
      const dom = new ThreeDOM({ renderer, metri, container: document.querySelector('main')! })
      const scene = new Scene()
      const geometry = new PlaneGeometry(1, 1)
      const material = new MeshBasicNodeMaterial({ color: 'lime' })
      const mesh = new Mesh(geometry, material)
      mesh.position.x = 1000
      scene.add(mesh)
      const camera = new PerspectiveCamera(50, 1, 0.1, 100)
      camera.position.z = 5
      const events: string[] = []
      const world = dom.addScene({
        scene,
        camera,
        onFrame: ({ time }: ThreeFrameInfo) => {
          events.push(`tick:${world.active}`)
          if (time >= 1016) mesh.position.x = 0
        },
        onActive: () => events.push('active'),
      })
      const render = renderer.render.bind(renderer)
      renderer.render = (...args: Parameters<typeof renderer.render>) => {
        if (args[0] === scene) events.push(`draw:${mesh.matrixWorld.elements[12]}`)
        return render(...args)
      }
      await settleMeasurements()
      dom.update(1000)
      const inactive = !world.active
      dom.update(1016)
      const active = world.active
      dom.destroy()
      metri.disposeAll()
      geometry.dispose()
      material.dispose()
      renderer.dispose()
      return { events, inactive, active }
    }, backend)
    expect(result).toEqual({ events: ['tick:false', 'tick:false', 'draw:0', 'active'], inactive: true, active: true })
  })

  test(`${backend}: callback mutations, errors, and teardown cannot leak ticks or nest frames`, async ({ page }) => {
    await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
    const result = await page.evaluate(async (backend) => {
      const threePath = '/tests/track/fixtures/webgpu.ts'
      const { PerspectiveCamera, Scene, WebGPURenderer } = await import(threePath)
      const adapterPath = '/tests/track/fixtures/portalgl-three.ts'
      const { ThreeDOM } = await import(adapterPath)
      const metriPath = '/tests/track/fixtures/metri.ts'
      const { Metri, settleMeasurements } = await import(metriPath)
      document.body.innerHTML = '<main><div id="host" style="width:100px;height:100px"></div></main>'
      const metri = new Metri()
      metri.initialize()
      const renderer = new WebGPURenderer({ alpha: true, forceWebGL: backend === 'webgl2' })
      await renderer.init()
      const dom = new ThreeDOM({ renderer, metri, container: document.querySelector('main')! })
      const makeScene = () => ({ scene: new Scene(), camera: new PerspectiveCamera() })
      const events: string[] = []
      let action = 'fail'
      let added = false
      let prepareRejected = Promise.resolve(false)
      dom.addScene({
        ...makeScene(),
        onFrame: ({ delta }: ThreeFrameInfo) => {
          events.push(`tick:first:${delta}`)
          if (action === 'fail') throw new Error('artistic tick failed')
          if (action === 'destroy') {
            dom.destroy()
            return
          }
          second.destroy()
          dom.update(100000)
          dom.render()
          if (!added) {
            added = true
            prepareRejected = dom.prepare().then(
              () => false,
              () => true
            )
            dom.addScene({ ...makeScene(), onFrame: () => events.push('tick:added') })
          }
        },
      })
      const second = dom.addScene({ ...makeScene(), onFrame: () => events.push('tick:second') })
      const view = dom.addView(document.getElementById('host')!, {
        ...makeScene(),
        onActive: () => {
          events.push('active')
          dom.update(100000)
        },
      })
      const render = renderer.render.bind(renderer)
      renderer.render = (...args: Parameters<typeof renderer.render>) => {
        if (args[0] === view.scene) events.push('draw')
        return render(...args)
      }
      await settleMeasurements()
      let reported = false
      try {
        dom.update(1000)
      } catch (error) {
        reported = error instanceof Error && error.message === 'artistic tick failed'
      }
      action = 'run'
      dom.update(1016)
      dom.update(1032)
      action = 'destroy'
      dom.update(1048)
      dom.update(1064)
      const empty = dom.registrations.length === 0
      metri.disposeAll()
      renderer.dispose()
      return { events, reported, empty, prepareRejected: await prepareRejected }
    }, backend)
    expect(result).toEqual({
      events: [
        'tick:first:0',
        'tick:first:0',
        'draw',
        'active',
        'tick:first:0.016',
        'tick:added',
        'draw',
        'tick:first:0.016',
      ],
      reported: true,
      empty: true,
      prepareRejected: true,
    })
  })
}
