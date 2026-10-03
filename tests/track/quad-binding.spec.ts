import { expect, test } from '@playwright/test'

test.use({
  launchOptions: { args: ['--enable-unsafe-webgpu', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])] },
})

for (const backend of ['classic', 'webgpu', 'webgl2'] as const) {
  test(`${backend}: bound quad meshes follow projection and release without owning resources`, async ({ page }) => {
    await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    const result = await page.evaluate(async (backend) => {
      const threePath = backend === 'classic' ? '/tests/track/fixtures/three.ts' : '/tests/track/fixtures/webgpu.ts'
      const T = await import(threePath)
      const adapterPath = '/tests/track/fixtures/portalgl-three.ts'
      const { ThreeDOM, ThreeProjector, createMetriCanvas } = await import(adapterPath)
      const metriPath = '/tests/track/fixtures/metri.ts'
      const { Metri, settleMeasurements } = await import(metriPath)
      document.body.innerHTML =
        '<main style="height:3000px"><div id="target" style="position:absolute;left:100px;top:100px;width:300px;height:200px"></div></main>'
      const element = document.getElementById('target')!
      const metri = new Metri({ autoUpdate: false })
      metri.initialize()
      const renderer =
        backend === 'classic'
          ? new T.WebGLRenderer({ alpha: true })
          : new T.WebGPURenderer({ alpha: true, forceWebGL: backend === 'webgl2' })
      if (backend !== 'classic') await renderer.init()
      const native = backend !== 'classic' && 'isWebGPUBackend' in renderer.backend
      const scene = new T.Scene()
      const camera = new T.PerspectiveCamera(50, 1, 0.1, 100)
      const geometry = new T.PlaneGeometry(1, 1)
      const material =
        backend === 'classic'
          ? new T.MeshBasicMaterial({ color: 'lime' })
          : new T.MeshBasicNodeMaterial({ color: 'lime' })
      const mesh = new T.Mesh(geometry, material)
      mesh.position.set(3, 2, 1)
      mesh.rotation.set(0.2, 0.3, 0.4)
      mesh.scale.set(2, 3, 4)
      mesh.visible = false
      mesh.name = 'consumer image'
      mesh.userData = { app: true }
      // Bind even a caller-managed matrix: synchronization must update the local matrix.
      mesh.matrixAutoUpdate = false
      mesh.matrixWorldAutoUpdate = false
      mesh.updateMatrix()
      const original = {
        position: mesh.position.toArray(),
        quaternion: mesh.quaternion.toArray(),
        scale: mesh.scale.toArray(),
        visible: mesh.visible,
        matrix: mesh.matrix.toArray(),
        worldMatrix: mesh.matrixWorld.toArray(),
      }
      scene.add(mesh)
      let disposed = 0
      geometry.addEventListener('dispose', () => disposed++)
      material.addEventListener('dispose', () => disposed++)
      let frameReady = false
      let checkedFrame = false
      const onFrame = () => {
        if (!frameReady) return
        checkedFrame =
          binding.valid &&
          mesh.position.equals(binding.quad.position) &&
          mesh.scale.equals(binding.quad.scale) &&
          mesh.quaternion.equals(binding.quad.quaternion) &&
          mesh.matrixWorld.equals(binding.quad.matrixWorld)
      }
      const dc = backend === 'classic' ? createMetriCanvas({ metri }) : null
      if (dc) {
        document.body.append(renderer.domElement)
        dc.setProjector(new ThreeProjector({ renderer, camera }))
      }
      const dom = dc ? null : new ThreeDOM({ renderer, metri, container: document.querySelector('main')! })
      const world = dom?.addScene({ scene, camera, onFrame })
      const track = (...args: unknown[]) => (world ?? dc).track(element, ...args)
      const binding = track({ depth: 6 })
      const quad = binding.quad
      const handle = binding.bindQuad(mesh)
      const pending = !binding.valid && !mesh.visible && quad.parent === null && binding.object === quad
      const update = () => {
        metri.update()
        if (dc) {
          dc.update()
          onFrame()
          renderer.render(scene, camera)
        } else dom.update()
      }
      await settleMeasurements()
      frameReady = true
      update()
      const frameCorrect = checkedFrame
      const copy = document.createElement('canvas')
      copy.width = 1000
      copy.height = 800
      const ctx = copy.getContext('2d')!
      const canvas = renderer.domElement
      const bounds = canvas.getBoundingClientRect()
      ctx.drawImage(canvas, bounds.left, bounds.top, bounds.width, bounds.height)
      const pixel = [...ctx.getImageData(200, 180, 1, 1).data]
      const snapshot = quad.clone(false)
      const rejects = (fn: () => void) => {
        try {
          fn()
          return false
        } catch {
          return true
        }
      }
      const duplicate = rejects(() => binding.bindQuad(mesh))
      const objectConflict = rejects(() => track(mesh, { clip: false }))
      const invalidMesh = rejects(() => binding.bindQuad(new T.Group()))
      let wrongParent = true
      let prepareGuard = true
      if (world) {
        const group = new T.Group()
        const nested = new T.Mesh(geometry, material)
        scene.add(group)
        group.add(nested)
        wrongParent = rejects(() => binding.bindQuad(nested))
        // Preparation can await measurement; adding managed targets must be rejected until it settles.
        dom.addView(element, { scene: new T.Scene(), camera: new T.PerspectiveCamera() })
        const pendingMesh = new T.Mesh(geometry, material)
        scene.add(pendingMesh)
        const preparation = dom.prepare()
        try {
          binding.bindQuad(pendingMesh)
          prepareGuard = false
        } catch (error) {
          prepareGuard = error instanceof Error && error.message.includes('prepare()')
        }
        await preparation
        binding.bindQuad(pendingMesh).destroy()
        scene.remove(pendingMesh)
        scene.remove(group)
      }
      element.style.width = '450px'
      binding.tracked.refresh()
      update()
      const resized = mesh.scale.x / mesh.scale.y
      const stable = binding.quad === quad
      window.scrollTo(0, 50)
      await settleMeasurements()
      update()
      const scrolled = !snapshot.position.equals(quad.position)
      binding.tracked.setElement(null)
      update()
      const hidden = !binding.valid && !mesh.visible && quad.scale.x === 0 && quad.scale.y === 0
      binding.tracked.setElement(element)
      await settleMeasurements()
      update()
      const rebound = binding.valid && mesh.visible
      handle.destroy()
      handle.destroy()
      update()
      const restored = {
        position: mesh.position.toArray(),
        quaternion: mesh.quaternion.toArray(),
        scale: mesh.scale.toArray(),
        visible: mesh.visible,
        matrix: mesh.matrix.toArray(),
        worldMatrix: mesh.matrixWorld.toArray(),
      }
      const sameResources =
        mesh.geometry === geometry &&
        mesh.material === material &&
        mesh.parent === scene &&
        mesh.name === 'consumer image' &&
        mesh.userData.app &&
        !mesh.matrixAutoUpdate &&
        !mesh.matrixWorldAutoUpdate
      const replacement = binding.bindQuad(mesh)
      const sibling = new T.Mesh(geometry, material)
      scene.add(sibling)
      const siblingBinding = binding.bindQuad(sibling)
      binding.tracked.destroy()
      const released =
        siblingBinding.destroyed &&
        replacement.destroyed &&
        binding.destroyed &&
        !binding.valid &&
        !quad.visible &&
        quad.scale.x === 0 &&
        quad.scale.y === 0 &&
        quad.parent === null
      const afterDestroy = rejects(() => binding.bindQuad(mesh))
      const next = track()
      const last = next.bindQuad(mesh)
      const beforeDisposal = disposed
      if (dc) dc.destroy()
      else dom.destroy()
      const cascade = last.destroyed && next.destroyed
      metri.disposeAll()
      geometry.dispose()
      material.dispose()
      renderer.dispose()
      if (backend === 'classic') renderer.forceContextLoss()
      return {
        pending,
        native,
        prepareGuard,
        frameCorrect,
        pixel,
        quadType: quad.type,
        duplicate,
        objectConflict,
        invalidMesh,
        wrongParent,
        resized,
        stable,
        scrolled,
        hidden,
        rebound,
        original,
        restored,
        sameResources,
        released,
        afterDestroy,
        beforeDisposal,
        cascade,
        snapshotAspect: snapshot.scale.x / snapshot.scale.y,
      }
    }, backend)
    expect(result.pending).toBe(true)
    expect(result.native).toBe(backend === 'webgpu')
    expect(result.prepareGuard).toBe(true)
    expect(result.frameCorrect).toBe(true)
    expect(result.pixel).toEqual([0, 255, 0, 255])
    expect(result.quadType).toBe('Object3D')
    expect(result.duplicate && result.objectConflict && result.invalidMesh && result.wrongParent).toBe(true)
    expect(result.resized).toBeCloseTo(2.25)
    expect(result.snapshotAspect).toBeCloseTo(1.5)
    expect(result.stable && result.scrolled && result.hidden && result.rebound).toBe(true)
    expect(result.restored).toEqual(result.original)
    expect(result.sameResources && result.released && result.afterDestroy && result.cascade).toBe(true)
    expect(result.beforeDisposal).toBe(0)
    expect(errors).toEqual([])
  })
}
