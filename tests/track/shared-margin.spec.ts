import { expect, test } from '@playwright/test'

test.use({
  launchOptions: { args: ['--enable-unsafe-webgpu', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])] },
  deviceScaleFactor: 2,
})

for (const backend of ['webgpu', 'webgl2'] as const) {
  for (const mode of ['fixed', 'absolute'] as const) {
    test(`${backend}: ${mode} shared scenes use their own viewport margin`, async ({ page }) => {
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
      const result = await page.evaluate(
        async ({ backend, mode }) => {
          const threePath = '/tests/track/fixtures/webgpu.ts'
          const {
            ClippingGroup,
            Group,
            Mesh,
            MeshBasicNodeMaterial,
            PerspectiveCamera,
            PlaneGeometry,
            Scene,
            WebGPURenderer,
          } = await import(threePath)
          const adapterPath = '/tests/track/fixtures/portalgl-three.ts'
          const { ThreeDOM } = await import(adapterPath)
          const metriPath = '/tests/track/fixtures/metri.ts'
          const { Metri, settleMeasurements } = await import(metriPath)
          document.body.innerHTML = `<main style="height:3000px">
          <div id="anchor" style="position:absolute;left:200px;top:850px;width:40px;height:40px"></div>
          <div id="view" style="position:absolute;left:300px;top:850px;width:40px;height:40px"></div>
        </main>`
          const metri = new Metri()
          metri.initialize()
          const renderer = new WebGPURenderer({ alpha: true, forceWebGL: backend === 'webgl2' })
          await renderer.init()
          const dom = new ThreeDOM({ renderer, metri, container: document.querySelector('main')! })
          const camera = () => {
            const value = new PerspectiveCamera(50, 1, 0.1, 100)
            value.position.z = 5
            value.coordinateSystem = renderer.coordinateSystem
            value.updateProjectionMatrix()
            return value
          }
          const geometry = new PlaneGeometry(1, 1)
          const material = new MeshBasicNodeMaterial({ color: 'lime' })
          const scene = new Scene()
          const group = new Group()
          group.add(new Mesh(geometry, material))
          scene.add(group)
          const transitions: boolean[][] = [[], [], []]
          const world = dom.addScene({
            scene,
            camera: camera(),
            onActive: () => transitions[0].push(true),
            onInactive: () => transitions[0].push(false),
          })
          const anchor = document.getElementById('anchor')!
          const binding = world.track(anchor, group, { clip: false })
          const viewScene = new Scene()
          viewScene.add(new Mesh(geometry, material))
          const view = dom.addView(document.getElementById('view')!, {
            scene: viewScene,
            camera: camera(),
            scrollMargin: 0,
          })
          const clippedScene = new Scene()
          const clippedGroup = new ClippingGroup()
          clippedGroup.add(new Mesh(geometry, material))
          clippedScene.add(clippedGroup)
          const clipped = dom.addScene({ scene: clippedScene, camera: camera(), scrollMargin: 0 })
          clipped.track(anchor, clippedGroup)
          const handles = [world, view, clipped]
          const initialActivity = handles.map((handle) => handle.active)
          handles.forEach((handle, index) => {
            if (index === 0) return // The scene uses creation callbacks; other handles use on().
            handle.on('active', () => transitions[index].push(handle.active))
            handle.on('inactive', () => transitions[index].push(handle.active))
          })
          const activityFrames: boolean[][] = []
          const drawFrames: boolean[][] = []
          let clippedMatrices = 0
          const update = clippedScene.updateMatrixWorld.bind(clippedScene)
          clippedScene.updateMatrixWorld = (force?: boolean) => {
            clippedMatrices++
            update(force)
          }
          dom.sharedCanvas!.requestMode('test', mode)
          await settleMeasurements()
          let draws = [0, 0, 0]
          const render = renderer.render.bind(renderer)
          renderer.render = (...args: Parameters<typeof renderer.render>) => {
            const index = [scene, viewScene, clippedScene].indexOf(args[0])
            if (index >= 0) draws[index]++
            return render(...args)
          }
          let camerasPreserved = true
          const frame = () => {
            metri.update()
            dom.advance()
            const projection = world.camera.projectionMatrix.clone()
            const inverse = world.camera.projectionMatrixInverse.clone()
            draws = [0, 0, 0]
            dom.render()
            activityFrames.push(handles.map((handle) => handle.active))
            drawFrames.push(draws.map((count) => count > 0))
            camerasPreserved &&=
              projection.equals(world.camera.projectionMatrix) && inverse.equals(world.camera.projectionMatrixInverse)
            return [...draws]
          }
          const sample = () => {
            const canvas = renderer.domElement
            const rect = canvas.getBoundingClientRect()
            const copy = document.createElement('canvas')
            copy.width = 1000
            copy.height = 800
            const context = copy.getContext('2d')!
            context.drawImage(canvas, rect.left, rect.top, rect.width, rect.height)
            return [...context.getImageData(220, 770, 1, 1).data]
          }
          const defaultMargin = world.scrollMargin
          const defaultFrame = frame()
          world.scrollMargin = 0
          const outside = frame()
          const preflightMatrices = clippedMatrices
          const raised = dom.addScene({ scene: new Scene(), camera: camera(), scrollMargin: 0.75 })
          const siblingPadding = frame()
          const enlargedPadding = dom.sharedCanvas!.padding
          raised.destroy()
          const restoredPaddingFrame = frame()
          const restoredPadding = dom.sharedCanvas!.padding
          world.scrollMargin = view.scrollMargin = 0.15
          const withinMargin = frame()
          window.scrollTo(0, 100)
          const preparedPixel = sample()
          window.scrollTo(0, 0)
          await settleMeasurements()
          world.scrollMargin = view.scrollMargin = 0
          const strictAgain = frame()
          window.scrollTo(0, 100)
          await settleMeasurements()
          const reentered = frame()
          const pixel = sample()
          window.scrollTo(0, 0)
          await settleMeasurements()
          const left = frame()
          const idle = frame()
          anchor.style.top = '-100px'
          document.getElementById('view')!.style.top = '-100px'
          binding.tracked.refresh()
          view.tracked.refresh()
          await settleMeasurements()
          const above = frame()
          world.scrollMargin = view.scrollMargin = 0.15
          const aboveMargin = frame()
          let rejected = 0
          for (const value of [-1, NaN, Infinity]) {
            try {
              world.scrollMargin = value
            } catch {
              rejected++
            }
            try {
              dom.addScene({ scene: new Scene(), camera: camera(), scrollMargin: value })
            } catch {
              rejected++
            }
          }
          const unchangedMargin = world.scrollMargin
          dom.destroy()
          const finalActivity = handles.map((handle) => handle.active)
          metri.disposeAll()
          geometry.dispose()
          material.dispose()
          renderer.dispose()
          return {
            initialActivity,
            finalActivity,
            transitions,
            activityFrames,
            drawFrames,
            defaultMargin,
            defaultFrame,
            outside,
            preflightMatrices,
            siblingPadding,
            enlargedPadding,
            restoredPaddingFrame,
            restoredPadding,
            withinMargin,
            preparedPixel,
            strictAgain,
            reentered,
            pixel,
            left,
            idle,
            above,
            aboveMargin,
            camerasPreserved,
            rejected,
            unchangedMargin,
          }
        },
        { backend, mode }
      )
      expect(result.outside).toEqual([0, 0, 0])
      expect(result.initialActivity).toEqual([false, false, false])
      expect(result.finalActivity).toEqual([false, false, false])
      expect(result.activityFrames).toEqual(result.drawFrames)
      expect(result.transitions).toEqual([
        [true, false, true, false, true, false, true, false],
        [true, false, true, false, true, false],
        [true, false],
      ])
      expect(result.defaultMargin).toBe(0.15)
      expect(result.defaultFrame).toEqual([1, 0, 0])
      expect(result.preflightMatrices).toBe(0)
      expect(result.siblingPadding).toEqual([0, 0, 0])
      expect(result.enlargedPadding).toBe(0.75)
      expect(result.restoredPaddingFrame).toEqual([0, 0, 0])
      expect(result.restoredPadding).toBe(0.25)
      expect(result.withinMargin).toEqual([1, 1, 0])
      expect(result.preparedPixel).toEqual(mode === 'absolute' ? [0, 255, 0, 255] : [0, 0, 0, 0])
      expect(result.strictAgain).toEqual([0, 0, 0])
      expect(result.reentered).toEqual([1, 1, 1])
      expect(result.pixel).toEqual([0, 255, 0, 255])
      expect(result.left).toEqual([0, 0, 0])
      expect(result.idle).toEqual([0, 0, 0])
      expect(result.above).toEqual([0, 0, 0])
      expect(result.aboveMargin).toEqual([1, 1, 0])
      expect(result.camerasPreserved).toBe(true)
      expect(result.rejected).toBe(6)
      expect(result.unchangedMargin).toBe(0.15)
      expect(errors).toEqual([])
    })
  }
}
