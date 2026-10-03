import { expect, test } from '@playwright/test'

test.use({
  launchOptions: { args: ['--enable-unsafe-webgpu', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])] },
})

for (const backend of ['webgpu', 'webgl2'] as const) {
  for (const isolated of [false, true]) {
    test(`${backend}: prepared scene matrices preserve host rendering (${isolated ? 'isolated' : 'direct'})`, async ({
      page,
    }) => {
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
      const result = await page.evaluate(
        async ({ backend, isolated }) => {
          const threePath = '/tests/track/fixtures/webgpu.ts'
          const {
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
          const metriPath = '/tests/track/fixtures/metri.ts'
          const { Metri, settleMeasurements } = await import(metriPath)
          const tslPath = '/tests/track/fixtures/tsl.ts'
          const { vec4 } = await import(tslPath)
          document.body.innerHTML = `<main style="height:5000px">
          <div id="view" style="width:100px;height:100px"></div>
          <div id="hidden" style="position:absolute;top:4000px;width:100px;height:100px"></div>
        </main>`
          const metri = new Metri()
          metri.initialize()
          const renderer = new WebGPURenderer({ alpha: true, forceWebGL: backend === 'webgl2' })
          await renderer.init()
          const dom = new ThreeDOM({ renderer, metri, container: document.querySelector('main')! })
          const camera = new PerspectiveCamera(50, 1, 0.1, 100)
          camera.position.z = 5
          const geometry = new PlaneGeometry(1, 1)
          const material = new MeshBasicNodeMaterial({ color: 'lime' })
          const mesh = new Mesh(geometry, material)
          mesh.position.x = 100
          const scene = new Scene()
          scene.add(mesh)
          const originalHook = scene.onBeforeRender
          const earlier = new Scene()
          earlier.background = new Color('red')
          let desiredX = 0
          // An earlier pass changes visibility after the registration snapshot.
          earlier.onBeforeRender = () => {
            mesh.position.x = desiredX
          }
          dom.addView(document.getElementById('view')!, { scene: earlier, camera: new PerspectiveCamera() })
          dom.addScene({ scene, camera })
          const pipeline = isolated ? new RenderPipeline(renderer, vec4(0, 0, 0, 0)) : undefined
          if (pipeline)
            dom.addView(document.getElementById('hidden')!, {
              scene: new Scene(),
              camera: new PerspectiveCamera(),
              pipeline,
            })
          await settleMeasurements()
          let matrices = 0
          const update = scene.updateMatrixWorld.bind(scene)
          scene.updateMatrixWorld = (force?: boolean) => {
            matrices++
            update(force)
          }
          let draws = 0
          let failBefore = false
          let borrowedAtFailure = false
          const render = renderer.render.bind(renderer)
          renderer.render = (...args: Parameters<typeof renderer.render>) => {
            if (args[0] === scene) {
              if (failBefore) {
                borrowedAtFailure = !scene.matrixWorldAutoUpdate
                throw new Error('before scene hook')
              }
              draws++
            }
            return render(...args)
          }
          const state = () => ({ auto: scene.matrixWorldAutoUpdate, hook: scene.onBeforeRender === originalHook })
          const frame = () => {
            matrices = draws = 0
            metri.update()
            dom.advance()
            let error: string | undefined
            try {
              dom.render()
            } catch (caught) {
              error = (caught as Error).message
            }
            return { matrices, draws, error, ...state() }
          }
          const pixel = () => {
            const copy = document.createElement('canvas')
            copy.width = 1000
            copy.height = 800
            const context = copy.getContext('2d')!
            const canvas = renderer.domElement
            const rect = canvas.getBoundingClientRect()
            context.drawImage(canvas, rect.left, rect.top, rect.width, rect.height)
            return [...context.getImageData(500, 400, 1, 1).data]
          }
          const entering = frame()
          const green = pixel()
          desiredX = 100
          const leaving = frame()
          const clear = pixel()
          desiredX = 0
          const returning = frame()
          const returnedPixel = pixel()

          const hostScene = new Scene()
          const hostMesh = new Mesh(geometry, material)
          hostScene.add(hostMesh)
          const hostCamera = new PerspectiveCamera(50, 1, 0.1, 100)
          hostCamera.position.z = 5
          const hostTarget = new RenderTarget(64, 64)
          let nested = false
          const callbackStates: ReturnType<typeof state>[] = []
          mesh.onBeforeRender = () => {
            callbackStates.push(state())
            if (nested) return
            nested = true
            const target = renderer.getRenderTarget()
            const output = renderer.getOutputRenderTarget()
            try {
              renderer.setRenderTarget(hostTarget)
              renderer.setOutputRenderTarget(null)
              hostMesh.position.x = 0.25
              renderer.render(hostScene, hostCamera)
              // Even a nested host render of this same scene gets normal updates.
              renderer.render(scene, camera)
            } finally {
              renderer.setRenderTarget(target)
              renderer.setOutputRenderTarget(output)
              nested = false
            }
          }
          const nestedFrame = frame()
          const hostState = { auto: hostScene.matrixWorldAutoUpdate, worldX: hostMesh.matrixWorld.elements[12] }
          mesh.onBeforeRender = () => {
            throw new Error('object hook')
          }
          const afterHookFailure = frame()
          mesh.onBeforeRender = () => {}
          failBefore = true
          const beforeHookFailure = frame()
          failBefore = false
          const recovered = frame()

          // Caller-managed matrices remain caller-managed, including after our draw.
          scene.matrixWorldAutoUpdate = false
          const manual = frame()
          scene.matrixWorldAutoUpdate = true
          matrices = 0
          renderer.setRenderTarget(hostTarget)
          renderer.render(scene, camera)
          const subsequentHostMatrices = matrices
          renderer.setRenderTarget(null)
          hostTarget.dispose()
          dom.destroy()
          pipeline?.dispose()
          metri.disposeAll()
          geometry.dispose()
          material.dispose()
          renderer.dispose()
          return {
            entering,
            green,
            leaving,
            clear,
            returning,
            returnedPixel,
            nestedFrame,
            callbackStates,
            hostState,
            afterHookFailure,
            beforeHookFailure,
            borrowedAtFailure,
            recovered,
            manual,
            subsequentHostMatrices,
          }
        },
        { backend, isolated }
      )
      const drawn = { matrices: 1, draws: 1, error: undefined, auto: true, hook: true }
      expect(result.entering).toEqual(drawn)
      expect(result.green).toEqual([0, 255, 0, 255])
      expect(result.leaving).toEqual({ ...drawn, draws: 0 })
      expect(result.clear).toEqual([0, 0, 0, 0])
      expect(result.returning).toEqual(drawn)
      expect(result.returnedPixel).toEqual([0, 255, 0, 255])
      expect(result.nestedFrame).toEqual({ ...drawn, matrices: 2, draws: 2 })
      expect(result.callbackStates).toEqual([
        { auto: true, hook: true },
        { auto: true, hook: true },
      ])
      expect(result.hostState).toEqual({ auto: true, worldX: 0.25 })
      expect(result.afterHookFailure).toEqual({ ...drawn, error: 'object hook' })
      expect(result.beforeHookFailure).toEqual({ ...drawn, draws: 0, error: 'before scene hook' })
      expect(result.borrowedAtFailure).toBe(true)
      expect(result.recovered).toEqual(drawn)
      expect(result.manual).toEqual({ ...drawn, matrices: 0, auto: false })
      expect(result.subsequentHostMatrices).toBe(1)
      expect(errors).toEqual([])
    })
  }
}
