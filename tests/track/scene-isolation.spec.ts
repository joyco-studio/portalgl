import { expect, test } from '@playwright/test'

test.use({
  launchOptions: { args: ['--enable-unsafe-webgpu', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])] },
})

for (const backend of ['webgpu', 'webgl2'] as const) {
  for (const isolated of [false, true]) {
    test(`${backend}: shared scenes leave sibling and host scenes intact (${isolated ? 'isolated' : 'direct'})`, async ({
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
            Group,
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
          const renderer = new WebGPURenderer({ alpha: true, forceWebGL: backend === 'webgl2' })
          await renderer.init()
          const camera = () => {
            const value = new PerspectiveCamera(50, 1, 0.1, 100)
            value.position.z = 5
            return value
          }
          const geometry = new PlaneGeometry(1, 1)
          const green = new MeshBasicNodeMaterial({ color: 'lime' })
          const blue = new MeshBasicNodeMaterial({ color: 'blue' })
          const host = new Scene()
          const parent = new Group()
          const hostMesh = new Mesh(geometry, green)
          parent.add(hostMesh)
          host.add(parent)
          const hostCamera = camera()
          const target = new RenderTarget(32, 32)
          let beforeCalls = 0
          let afterCalls = 0
          const before = () => beforeCalls++
          const after = () => afterCalls++
          host.onBeforeRender = before
          host.onAfterRender = after
          renderer.setRenderTarget(target)
          renderer.setClearColor('black', 1)

          // References come from the host alone, before ThreeDOM even exists.
          const renderHost = async (x: number, manual: boolean) => {
            host.matrixWorldAutoUpdate = !manual
            parent.position.x = x
            hostMesh.position.x = 0.125
            if (manual) {
              host.updateMatrixWorld(true)
              // A caller may intentionally keep matrices different from transforms.
              parent.position.x = 100
            }
            const previousBefore = beforeCalls
            const previousAfter = afterCalls
            renderer.render(host, hostCamera)
            return {
              pixels: Array.from(await renderer.readRenderTargetPixelsAsync(target, 0, 0, 32, 32)),
              worldX: hostMesh.matrixWorld.elements[12],
              auto: host.matrixWorldAutoUpdate,
              hooks: host.onBeforeRender === before && host.onAfterRender === after,
              before: beforeCalls - previousBefore,
              after: afterCalls - previousAfter,
            }
          }
          const automaticReference = await renderHost(-0.75, false)
          const manualReference = await renderHost(0.75, true)

          const metri = new Metri()
          metri.initialize()
          const dom = new ThreeDOM({ renderer, metri, container: document.querySelector('main')! })
          const first = new Scene()
          const firstMesh = new Mesh(geometry, green)
          firstMesh.position.x = -1
          first.add(firstMesh)
          const second = new Scene()
          const secondMesh = new Mesh(geometry, blue)
          secondMesh.position.x = 100
          second.add(secondMesh)
          const viewScene = new Scene()
          viewScene.background = new Color('red')
          const view = dom.addView(document.getElementById('view')!, { scene: viewScene, camera: camera() })
          dom.addScene({ scene: first, camera: camera() })
          dom.addScene({ scene: second, camera: camera() })
          const pipeline = isolated ? new RenderPipeline(renderer, vec4(0, 0, 0, 0)) : undefined
          if (pipeline)
            dom.addView(document.getElementById('hidden')!, { scene: new Scene(), camera: camera(), pipeline })
          const scenes = [first, second, viewScene, host]
          const hooks = scenes.map((scene) => scene.onBeforeRender)
          const state = () => ({
            automatic: scenes.map((scene) => scene.matrixWorldAutoUpdate),
            hooks: scenes.map((scene, index) => scene.onBeforeRender === hooks[index]),
            hostAfter: host.onAfterRender === after,
            hostCamera: hostCamera.matrixWorldAutoUpdate,
          })
          const callbackStates: ReturnType<typeof state>[] = []
          let fail = false
          firstMesh.onBeforeRender = () => {
            callbackStates.push(state())
            if (fail) throw new Error('first shared scene failed')
            // A sibling's visibility must use changes made by this earlier pass.
            secondMesh.position.x = 1
          }
          secondMesh.onBeforeRender = () => callbackStates.push(state())
          await settleMeasurements()
          const frame = () => {
            metri.update()
            dom.advance()
            let error: string | undefined
            try {
              dom.render()
            } catch (caught) {
              error = (caught as Error).message
            }
            return { error, ...state(), target: renderer.getRenderTarget() === target }
          }
          const sample = (x: number, y: number) => {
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
          const hostFrames: {
            automatic: Awaited<ReturnType<typeof renderHost>>
            manual: Awaited<ReturnType<typeof renderHost>>
          }[] = []
          const checkHost = async () => {
            hostFrames.push({ automatic: await renderHost(-0.75, false), manual: await renderHost(0.75, true) })
          }
          const visible = frame()
          const visiblePixels = [sample(330, 400), sample(670, 400), sample(50, 50)]
          const siblingWorldX = secondMesh.matrixWorld.elements[12]
          await checkHost()

          fail = true
          const failed = frame()
          await checkHost()
          fail = false
          // Move both siblings out of view: the host must still render normally.
          firstMesh.position.x = secondMesh.position.x = 100
          view.destroy()
          const cooling = frame()
          const idle = frame()
          const cooledPixel = sample(330, 400)
          await checkHost()
          firstMesh.position.x = -1
          const resumed = frame()
          const resumedPixels = [sample(330, 400), sample(670, 400)]
          await checkHost()
          dom.destroy()
          const destroyed = state()
          await checkHost()

          renderer.setRenderTarget(null)
          pipeline?.dispose()
          metri.disposeAll()
          geometry.dispose()
          green.dispose()
          blue.dispose()
          target.dispose()
          renderer.dispose()
          return {
            automaticReference,
            manualReference,
            hostFrames,
            visible,
            visiblePixels,
            siblingWorldX,
            failed,
            cooling,
            idle,
            cooledPixel,
            resumed,
            resumedPixels,
            destroyed,
            callbackStates,
          }
        },
        { backend, isolated }
      )
      const state = {
        automatic: [true, true, true, false],
        hooks: [true, true, true, true],
        hostAfter: true,
        hostCamera: true,
      }
      const frame = { ...state, target: true, error: undefined }
      expect(result.visible).toEqual(frame)
      expect(result.visiblePixels).toEqual([
        [0, 255, 0, 255],
        [0, 0, 255, 255],
        [255, 0, 0, 255],
      ])
      expect(result.siblingWorldX).toBe(1)
      expect(result.failed).toEqual({ ...frame, error: 'first shared scene failed' })
      expect(result.cooling).toEqual(frame)
      expect(result.idle).toEqual(frame)
      expect(result.cooledPixel).toEqual([0, 0, 0, 0])
      expect(result.resumed).toEqual(frame)
      expect(result.resumedPixels).toEqual([
        [0, 255, 0, 255],
        [0, 0, 255, 255],
      ])
      expect(result.destroyed).toEqual(state)
      expect(result.callbackStates).toHaveLength(5)
      for (const callback of result.callbackStates) expect(callback).toEqual(state)
      expect(result.automaticReference).toMatchObject({ worldX: -0.625, auto: true, hooks: true, before: 1, after: 1 })
      expect(result.manualReference).toMatchObject({ worldX: 0.875, auto: false, hooks: true, before: 1, after: 1 })
      // The reference frames must contain geometry at different positions.
      expect(result.automaticReference.pixels).not.toEqual(result.manualReference.pixels)
      expect(result.automaticReference.pixels.some((value, index) => index % 4 === 1 && value === 255)).toBe(true)
      for (const host of result.hostFrames) {
        expect(host.automatic).toEqual(result.automaticReference)
        expect(host.manual).toEqual(result.manualReference)
      }
      expect(errors).toEqual([])
    })
  }
}
