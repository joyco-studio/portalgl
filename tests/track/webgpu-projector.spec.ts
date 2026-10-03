import { expect, test } from '@playwright/test'

test.use({
  launchOptions: { args: ['--enable-unsafe-webgpu', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])] },
})

for (const backend of ['webgpu', 'webgl2'] as const) {
  test.describe(backend, () => {
    test('projects, clips, resizes, and restores groups', async ({ page }) => {
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
      const result = await page.evaluate(async (backend) => {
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
        const corePath = '/tests/track/fixtures/track.ts'
        const adapterPath = '/tests/track/fixtures/portalgl-three.ts'
        const metriPath = '/tests/track/fixtures/metri.ts'
        const { DynamicCanvas } = await import(corePath)
        const { ThreeProjector } = await import(adapterPath)
        const { Metri, settleMeasurements } = await import(metriPath)
        const renderer = new WebGPURenderer({ alpha: true, forceWebGL: backend === 'webgl2' })
        await renderer.init()
        const actualBackend = renderer.backend.isWebGPUBackend ? 'webgpu' : 'webgl2'
        const metri = new Metri()
        metri.initialize()
        document.body.innerHTML =
          '<div id="target" style="position:absolute;left:200px;top:100px;width:100px;height:100px"></div>'
        document.body.append(renderer.domElement)
        const dc = new DynamicCanvas({ metri, padding: 0 })
        const camera = new PerspectiveCamera()
        camera.position.z = 5
        dc.setProjector(new ThreeProjector({ renderer, camera }))
        const scene = new Scene()
        const group = new ClippingGroup()
        const originalPlanes = group.clippingPlanes
        const geometry = new PlaneGeometry()
        const material = new MeshBasicNodeMaterial({ color: 'red' })
        group.add(new Mesh(geometry, material))
        scene.add(group)
        const element = document.querySelector<HTMLElement>('#target')!
        let binding = dc.track(element, group, { fill: 3 })
        await settleMeasurements()
        const copy = document.createElement('canvas')
        const context = copy.getContext('2d')!
        const draw = async () => {
          dc.update()
          await renderer.compileAsync(scene, camera)
          renderer.render(scene, camera)
          copy.width = renderer.domElement.width
          copy.height = renderer.domElement.height
          context.drawImage(renderer.domElement, 0, 0)
          return [
            [190, 150],
            [250, 150],
            [350, 150],
            [250, 50],
            [250, 250],
          ].map(([x, y]) => context.getImageData(x, y, 1, 1).data[3])
        }
        const clipped = await draw()
        camera.position.set(1, 0.5, 5)
        camera.lookAt(0, 0, 0)
        camera.zoom = 1.5
        camera.updateProjectionMatrix()
        const movedCamera = await draw()
        element.style.width = '200px'
        binding.tracked.refresh()
        await settleMeasurements()
        const resized = await draw()
        binding.destroy()
        const restored = group.clippingPlanes === originalPlanes && group.enabled
        binding = dc.track(element, group, { fill: 3, clip: false })
        await settleMeasurements()
        const overflow = await draw()
        binding.destroy()
        let rejected = false
        try {
          dc.track(element, new Group())
        } catch {
          rejected = true
        }
        dc.destroy()
        metri.disposeAll()
        material.dispose()
        geometry.dispose()
        renderer.dispose()
        return { actualBackend, clipped, movedCamera, resized, restored, overflow, rejected }
      }, backend)
      expect(result.actualBackend).toBe(backend)
      expect(result.clipped).toEqual([0, 255, 0, 0, 0])
      expect(result.movedCamera).toEqual([0, 255, 0, 0, 0])
      expect(result.resized).toEqual([0, 255, 255, 0, 0])
      expect(result.overflow).toEqual([255, 255, 255, 255, 255])
      expect(result.restored).toBe(true)
      expect(result.rejected).toBe(true)
      expect(errors).toEqual([])
    })
  })
}
