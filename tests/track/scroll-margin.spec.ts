import { expect, test } from '@playwright/test'

test.use({
  launchOptions: { args: ['--enable-unsafe-webgpu', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])] },
  deviceScaleFactor: 2,
})

for (const backend of ['webgpu', 'webgl2'] as const) {
  for (const height of [600, 800]) {
    test(`${backend}: viewport margins retain pixels before scroll re-entry at ${height}px`, async ({ page }) => {
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      await page.setViewportSize({ width: 1000, height })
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
        const h = window.innerHeight
        document.body.innerHTML = `<main id="root" style="height:4000px">
          <div id="host" style="position:absolute;left:100px;top:${1.25 * h}px;width:200px;height:${0.1 * h}px"></div>
          <div id="clip" style="position:absolute;left:150px;top:${1.25 * h}px;width:100px;height:${0.1 * h}px"></div>
          <div id="other" style="position:absolute;left:400px;top:${1.25 * h}px;width:200px;height:${0.1 * h}px"></div>
        </main>`
        const metri = new Metri()
        metri.initialize()
        const renderer = new WebGPURenderer({ alpha: true, forceWebGL: backend === 'webgl2' })
        await renderer.init()
        const dom = new ThreeDOM({ renderer, metri, container: document.getElementById('root')! })
        dom.sharedCanvas?.setDefaultMode('fixed')
        const geometry = new PlaneGeometry(20, 20)
        const material = new MeshBasicNodeMaterial({ color: 'red' })
        const draws = [0, 0]
        const makeScene = (index: number) => {
          const scene = new Scene()
          scene.add(new Mesh(geometry, material))
          scene.onBeforeRender = () => {
            draws[index]++
          }
          const camera = new PerspectiveCamera(50, 1, 0.1, 10)
          camera.position.z = 2
          return { scene, camera }
        }
        const view = dom.addView(document.getElementById('host')!, {
          ...makeScene(0),
          clip: document.getElementById('clip')!,
          clipPadding: 0,
        })
        const other = dom.addView(document.getElementById('other')!, { ...makeScene(1), scrollMargin: 0 })
        await settleMeasurements()
        for (const entry of [view, other]) await renderer.compileAsync(entry.scene, entry.camera)
        const frame = () => {
          dom.advance()
          const active = [view.active, other.active]
          draws.fill(0)
          dom.render()
          if (active.some((value, index) => value !== draws[index] > 0)) {
            throw new Error('Activity after update must match render eligibility for this frame.')
          }
          return [...draws]
        }
        // Read the retained buffer at viewport coordinates, including overscan.
        const pixel = (x: number, y: number) => {
          const canvas = view.canvas ?? renderer.domElement
          const rect = canvas.getBoundingClientRect()
          const copy = document.createElement('canvas')
          copy.width = canvas.width
          copy.height = canvas.height
          const context = copy.getContext('2d')!
          context.drawImage(canvas, 0, 0)
          return [
            ...context.getImageData(
              Math.floor(((x - rect.left) * canvas.width) / rect.width),
              Math.floor(((y - rect.top) * canvas.height) / rect.height),
              1,
              1
            ).data,
          ]
        }
        const defaultMargin = view.scrollMargin
        const boundary = frame()
        const boundaryMode = dom.sharedCanvas?.mode
        view.scrollMargin = 0.5
        const below = frame()
        const marginMode = dom.sharedCanvas?.mode
        // Scroll without updating or rendering: the margin must already contain pixels.
        window.scrollTo(0, h * 0.5)
        const fastDown = pixel(160, h * 0.75 + 20)
        const clippedDown = pixel(120, h * 0.75 + 20)
        window.scrollTo(0, h * 2)
        await settleMeasurements()
        const outside = frame()
        const idle = frame()
        const outsideMode = dom.sharedCanvas?.mode
        window.scrollTo(0, h * 1.625)
        await settleMeasurements()
        const above = frame()
        window.scrollTo(0, h * 1.25)
        const fastUp = pixel(160, 20)
        const clippedUp = pixel(120, 20)

        // A fully clipped view must stay culled even with a large scroll margin.
        view.clip!.setElement(null)
        const clipped = frame()
        const clippedMode = dom.sharedCanvas?.mode
        view.clip!.setElement(document.getElementById('clip')!)
        window.scrollTo(0, 0)
        await settleMeasurements()
        dom.sharedCanvas?.requestMode('test', 'fixed')
        const fixed = frame()
        const fixedPixel = pixel(160, h * 1.25 + 20)
        const fixedMode = dom.sharedCanvas?.mode
        window.scrollTo(0, h * 0.5)
        const fixedBeforeRender = pixel(160, h * 0.75 + 20)
        await settleMeasurements()
        frame()
        const fixedAfterRender = pixel(160, h * 0.75 + 20)
        dom.sharedCanvas?.requestMode('test', null)
        window.scrollTo(0, 0)
        await settleMeasurements()

        let rejected = 0
        for (const value of [-1, NaN, Infinity]) {
          try {
            view.scrollMargin = value
          } catch {
            rejected++
          }
          try {
            dom.addView(document.getElementById('host')!, { ...makeScene(0), scrollMargin: value })
          } catch {
            rejected++
          }
        }
        const unchangedMargin = view.scrollMargin
        const padding = []
        let removedMode
        if (dom.sharedCanvas) {
          dom.sharedCanvas.setPadding(0.1)
          padding.push(dom.sharedCanvas.padding)
          view.scrollMargin = 0.75
          frame()
          padding.push(dom.sharedCanvas.padding)
          view.destroy()
          frame()
          padding.push(dom.sharedCanvas.padding)
          removedMode = dom.sharedCanvas.mode
        }
        const mode = dom.mode
        dom.destroy()
        metri.disposeAll()
        geometry.dispose()
        material.dispose()
        renderer.dispose()
        return {
          mode,
          defaultMargin,
          boundary,
          boundaryMode,
          marginMode,
          outsideMode,
          clippedMode,
          below,
          fastDown,
          clippedDown,
          outside,
          idle,
          above,
          fastUp,
          clippedUp,
          clipped,
          fixed,
          fixedPixel,
          fixedMode,
          fixedBeforeRender,
          fixedAfterRender,
          removedMode,
          rejected,
          unchangedMargin,
          padding,
        }
      }, backend)
      expect(result.mode).toBe(backend === 'webgpu' ? 'multi-canvas' : 'shared-canvas')
      expect(result.defaultMargin).toBe(0.15)
      expect(result.boundary).toEqual([0, 0])
      expect(result.below).toEqual([1, 0])
      expect(result.outside).toEqual([0, 0])
      expect(result.idle).toEqual([0, 0])
      expect(result.above).toEqual([1, 0])
      expect(result.fastDown).toEqual([255, 0, 0, 255])
      expect(result.fastUp).toEqual([255, 0, 0, 255])
      expect(result.clippedDown).toEqual([0, 0, 0, 0])
      expect(result.clippedUp).toEqual([0, 0, 0, 0])
      expect(result.clipped[0]).toBe(0)
      expect(result.fixed).toEqual([1, 0])
      expect(result.fixedPixel).toEqual([255, 0, 0, 255])
      expect(result.fixedAfterRender).toEqual([255, 0, 0, 255])
      expect(result.fixedBeforeRender).toEqual(backend === 'webgl2' ? [0, 0, 0, 0] : [255, 0, 0, 255])
      if (backend === 'webgl2') {
        expect(result.boundaryMode).toBe('fixed')
        expect(result.marginMode).toBe('absolute')
        expect(result.outsideMode).toBe('fixed')
        expect(result.clippedMode).toBe('fixed')
        expect(result.fixedMode).toBe('fixed')
        expect(result.removedMode).toBe('fixed')
      }
      expect(result.rejected).toBe(6)
      expect(result.unchangedMargin).toBe(0.5)
      expect(result.padding).toEqual(backend === 'webgl2' ? [0.5, 0.75, 0.1] : [])
      expect(errors).toEqual([])
    })
  }
}
