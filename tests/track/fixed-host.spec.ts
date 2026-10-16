import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
})

test('fixed hosts keep viewport bounds and pin the shared canvas after scrolling', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const trackPath = '/tests/track/fixtures/track.ts'
    const { TrackedElement, createMetriCanvas } = await import(trackPath)
    const metriPath = '/tests/track/fixtures/metri.ts'
    const { Metri, settleMeasurements } = await import(metriPath)
    document.body.innerHTML = `<main style="height:4000px">
      <div id="fixed" style="position:fixed;top:112px;left:40px;width:200px;height:120px"></div>
      <div style="position:absolute;top:900px;transform:translateX(0)">
        <div id="contained" style="position:fixed;top:300px;left:40px;width:200px;height:120px"></div>
      </div>
      <div id="ordinary" style="position:absolute;top:1300px;left:300px;width:200px;height:120px"></div>
    </main>`
    const metri = new Metri()
    metri.init()
    const dc = createMetriCanvas({ metri })
    const ids = ['fixed', 'contained', 'ordinary'] as const
    const elements = Object.fromEntries(ids.map((id) => [id, document.getElementById(id)!]))
    const tracked = Object.fromEntries(ids.map((id) => [id, new TrackedElement({ dc, metri, element: elements[id] })]))
    await settleMeasurements()
    const settle = () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    const sample = () => {
      dc.tickScrollOffset()
      return {
        mode: dc.mode,
        rows: ids.map((id) => ({
          id,
          real: Math.round(elements[id].getBoundingClientRect().top),
          tracked: tracked[id].rect && Math.round(tracked[id].rect.top),
        })),
      }
    }
    const samples = []
    for (const y of [0, 1200, 3000, 0]) {
      window.scrollTo(0, y)
      await settle()
      samples.push({ y, ...sample() })
    }
    // Without a visible fixed host, the canvas returns to riding the page.
    tracked.fixed.destroy()
    elements.fixed.style.display = 'none'
    await settle()
    const released = sample().mode
    for (const id of ids) tracked[id].destroy()
    dc.destroy()
    return { samples, released }
  })
  for (const { y, rows } of result.samples) {
    for (const row of rows) expect(row.tracked, `${row.id} at scroll ${y}`).toBe(row.real)
  }
  expect(result.samples.map(({ mode }) => mode)).toEqual(['fixed', 'fixed', 'fixed', 'fixed'])
  expect(result.released).toBe('absolute')
})

test('webgl2: a view on a fixed host keeps drawing after scrolling', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const result = await page.evaluate(async () => {
    const threePath = '/tests/track/fixtures/webgpu.ts'
    const { Mesh, MeshBasicNodeMaterial, PerspectiveCamera, PlaneGeometry, Scene, WebGPURenderer } = await import(
      threePath
    )
    const adapterPath = '/tests/track/fixtures/portalgl-three.ts'
    const { ThreeDOM } = await import(adapterPath)
    const metriPath = '/tests/track/fixtures/metri.ts'
    const { Metri, settleMeasurements } = await import(metriPath)
    document.body.innerHTML = `<main id="root" style="height:4000px">
      <div id="host" style="position:fixed;top:112px;left:40px;width:300px;height:240px"></div>
    </main>`
    const metri = new Metri()
    metri.init()
    const renderer = new WebGPURenderer({ alpha: true, forceWebGL: true })
    await renderer.init()
    const dom = new ThreeDOM({ renderer, metri, container: document.getElementById('root')! })
    const scene = new Scene()
    scene.add(new Mesh(new PlaneGeometry(1, 1), new MeshBasicNodeMaterial({ color: 'red' })))
    let draws = 0
    scene.onBeforeRender = () => {
      draws++
    }
    const camera = new PerspectiveCamera(50, 1, 0.1, 10)
    camera.position.z = 3
    const host = document.getElementById('host')!
    const view = dom.addView(host, { scene, camera })
    await settleMeasurements()
    const settle = () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    const samples = []
    for (const y of [0, 1200, 3000]) {
      window.scrollTo(0, y)
      await settle()
      draws = 0
      dom.advance()
      dom.render()
      samples.push({
        y,
        active: view.active,
        drew: draws > 0,
        real: Math.round(host.getBoundingClientRect().top),
        tracked: Math.round(view.tracked.rect!.top),
      })
    }
    dom.destroy()
    renderer.dispose()
    return samples
  })
  expect(errors).toEqual([])
  expect(result).toEqual([0, 1200, 3000].map((y) => ({ y, active: true, drew: true, real: 112, tracked: 112 })))
})
