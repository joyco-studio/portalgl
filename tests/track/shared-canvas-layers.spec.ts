import { expect, test, type Page } from '@playwright/test'

declare global {
  interface Window {
    layers: { render: (orders?: { red: number; blue: number }) => void; dispose: () => void }
  }
}

test.use({
  launchOptions: { args: ['--enable-unsafe-webgpu', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])] },
})

/** Pixels of the composited page (the browser's own stacking on WebGPU, the shared canvas on WebGL2). */
async function sample(page: Page, points: Array<[number, number]>) {
  const screenshot = await page.screenshot()
  return page.evaluate(
    async ([base64, points]) => {
      const image = new Image()
      image.src = `data:image/png;base64,${base64}`
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const context = canvas.getContext('2d')!
      context.drawImage(image, 0, 0)
      return points.map(([x, y]) => [...context.getImageData(x, y, 1, 1).data])
    },
    [screenshot.toString('base64'), points] as const
  )
}

const RED = [255, 0, 0, 255]
const BLUE = [0, 0, 255, 255]
const PAGE = [255, 255, 255, 255]

for (const backend of ['webgpu', 'webgl2'] as const) {
  test(`${backend}: overlapping views stack by order like their hosts' z-index`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
    const mode = await page.evaluate(async (backend) => {
      const threePath = '/tests/track/fixtures/webgpu.ts'
      const { Color, Mesh, MeshBasicNodeMaterial, PerspectiveCamera, PlaneGeometry, Scene, WebGPURenderer } =
        await import(threePath)
      const adapterPath = '/tests/track/fixtures/portalgl-three.ts'
      const { ThreeDOM } = await import(adapterPath)
      const metriPath = '/tests/track/fixtures/metri.ts'
      const { settleMeasurements } = await import(metriPath)
      // The red view sits under the blue one (CSS z-index 1 < 2) but registers last.
      document.body.style.background = 'white'
      document.body.innerHTML = `<div id="root" style="height:1600px">
        <div id="blue" style="position:absolute;left:200px;top:200px;width:200px;height:200px;z-index:2"></div>
        <div id="red" style="position:absolute;left:100px;top:100px;width:200px;height:200px;z-index:1"></div>
      </div>`
      const renderer = new WebGPURenderer({ alpha: true, forceWebGL: backend === 'webgl2' })
      await renderer.init()
      const dom = new ThreeDOM({ renderer, container: document.getElementById('root')! })
      const camera = () => {
        const camera = new PerspectiveCamera(50, 1, 0.1, 10)
        camera.position.z = 2
        return camera
      }
      // Opaque all over its host.
      const redScene = new Scene()
      redScene.background = new Color('red')
      // Transparent but for a 100px square in the middle (the visible height at z=0 is 2·tan(25°)·2).
      const blueScene = new Scene()
      const side = Math.tan((25 * Math.PI) / 180) * 2
      const geometry = new PlaneGeometry(side, side)
      const material = new MeshBasicNodeMaterial({ color: 'blue' })
      blueScene.add(new Mesh(geometry, material))
      const blue = dom.addView(document.getElementById('blue')!, { scene: blueScene, camera: camera(), order: 2 })
      const red = dom.addView(document.getElementById('red')!, { scene: redScene, camera: camera(), order: 1 })
      await settleMeasurements()
      window.layers = {
        render: (orders) => {
          if (orders) {
            red.order = orders.red
            blue.order = orders.blue
            // Native WebGPU stacks each view's own canvas by its host's CSS.
            document.getElementById('red')!.style.zIndex = String(orders.red)
            document.getElementById('blue')!.style.zIndex = String(orders.blue)
          }
          dom.advance()
          dom.render()
        },
        dispose: () => {
          dom.destroy()
          geometry.dispose()
          material.dispose()
          renderer.dispose()
        },
      }
      window.layers.render()
      return dom.mode
    }, backend)
    expect(mode).toBe(backend === 'webgpu' ? 'multi-canvas' : 'shared-canvas')
    await page.evaluate(() => new Promise(requestAnimationFrame))

    // Red alone; red under the blue view's transparent pixels; the blue square over red; the page.
    const points: Array<[number, number]> = [
      [150, 150],
      [220, 220],
      [270, 270],
      [380, 380],
    ]
    expect(await sample(page, points)).toEqual([RED, RED, BLUE, PAGE])

    // Raising red over blue puts it on top where they meet, whatever the registration order.
    await page.evaluate(() => window.layers.render({ red: 3, blue: 2 }))
    await page.evaluate(() => new Promise(requestAnimationFrame))
    expect(await sample(page, points)).toEqual([RED, RED, RED, PAGE])

    await page.evaluate(() => window.layers.dispose())
    expect(errors).toEqual([])
  })
}

test('order must be finite', async ({ page }) => {
  await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
  const result = await page.evaluate(async () => {
    const threePath = '/tests/track/fixtures/webgpu.ts'
    const { PerspectiveCamera, Scene, WebGPURenderer } = await import(threePath)
    const adapterPath = '/tests/track/fixtures/portalgl-three.ts'
    const { ThreeDOM } = await import(adapterPath)
    document.body.innerHTML = '<div id="root"><div id="host" style="width:10px;height:10px"></div></div>'
    const renderer = new WebGPURenderer({ forceWebGL: true })
    await renderer.init()
    const dom = new ThreeDOM({ renderer, container: document.getElementById('root')! })
    const host = document.getElementById('host')!
    const errors: string[] = []
    try {
      dom.addView(host, { scene: new Scene(), camera: new PerspectiveCamera(), order: Number.NaN })
    } catch (error) {
      errors.push((error as Error).name)
    }
    const view = dom.addView(host, { scene: new Scene(), camera: new PerspectiveCamera() })
    const initial = view.order
    try {
      view.order = Number.POSITIVE_INFINITY
    } catch (error) {
      errors.push((error as Error).name)
    }
    view.order = -4
    const changed = view.order
    dom.destroy()
    renderer.dispose()
    return { errors, initial, changed }
  })
  expect(result).toEqual({ errors: ['RangeError', 'RangeError'], initial: 0, changed: -4 })
})

test("webgl2: a container in a layer paints the shared canvas under that layer's overlays", async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
  type Step = () => { parent: string; first: boolean; mode: string; container: string }
  const atRoot = await page.evaluate(async () => {
    const threePath = '/tests/track/fixtures/webgpu.ts'
    const { Color, PerspectiveCamera, Scene, WebGPURenderer } = await import(threePath)
    const adapterPath = '/tests/track/fixtures/portalgl-three.ts'
    const { ThreeDOM } = await import(adapterPath)
    const metriPath = '/tests/track/fixtures/metri.ts'
    const { settleMeasurements } = await import(metriPath)
    // A positioned panel away from the origin: the view's host, then a badge meant to sit over it.
    document.body.style.background = 'white'
    document.body.innerHTML = `<div id="root" style="height:1600px">
      <section id="panel" style="position:absolute;left:100px;top:100px;width:300px;height:300px">
        <div id="host" style="position:absolute;inset:0"></div>
        <div id="badge" style="position:absolute;left:20px;top:20px;width:80px;height:40px;background:lime"></div>
      </section>
    </div>`
    const root = document.getElementById('root')!
    const panel = document.getElementById('panel')!
    const renderer = new WebGPURenderer({ alpha: true, forceWebGL: true })
    await renderer.init()
    const dom = new ThreeDOM({ renderer, container: root })
    const scene = new Scene()
    scene.background = new Color('red')
    dom.addView(document.getElementById('host')!, { scene, camera: new PerspectiveCamera() })
    await settleMeasurements()
    const step = (move?: () => void) => {
      move?.()
      dom.advance()
      dom.render()
      return {
        parent: renderer.domElement.parentElement!.id,
        first: renderer.domElement.parentElement!.firstElementChild === renderer.domElement,
        mode: dom.sharedCanvas!.mode,
        container: dom.container.id,
      }
    }
    const steps = window as unknown as Record<string, () => unknown>
    steps.toPanel = () =>
      step(() => {
        dom.setContainer(panel)
        renderer.domElement.style.zIndex = 'auto'
      })
    steps.toRoot = () =>
      step(() => {
        dom.setContainer(root)
        renderer.domElement.style.zIndex = '1'
      })
    steps.dispose = () => {
      dom.destroy()
      renderer.dispose()
    }
    return step()
  })
  const run = (name: string) => page.evaluate((name) => (window as unknown as Record<string, Step>)[name](), name)
  const settle = () => page.evaluate(() => new Promise(requestAnimationFrame))
  // The badge, the view beside it, and the page beside the panel.
  const points: Array<[number, number]> = [
    [140, 140],
    [300, 300],
    [50, 300],
  ]
  const BADGE = [0, 255, 0, 255]

  // At the root (z-index 1) the canvas covers the panel's badge, and scrolls with the page.
  expect(atRoot).toEqual({ parent: 'root', first: true, mode: 'absolute', container: 'root' })
  await settle()
  expect(await sample(page, points)).toEqual([RED, RED, PAGE])

  // In the panel it paints in the panel's own order, under the badge; held fixed to the viewport.
  expect(await run('toPanel')).toEqual({ parent: 'panel', first: true, mode: 'fixed', container: 'panel' })
  await settle()
  expect(await sample(page, points)).toEqual([BADGE, RED, PAGE])

  expect(await run('toRoot')).toEqual({ parent: 'root', first: true, mode: 'absolute', container: 'root' })
  await settle()
  expect(await sample(page, points)).toEqual([RED, RED, PAGE])
  await run('dispose')
  expect(errors).toEqual([])
})

test('webgl2: the shared canvas scrolls with the page only from containers that allow it', async ({ page }) => {
  const warnings: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'warning') warnings.push(message.text())
  })
  await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
  const result = await page.evaluate(async () => {
    const threePath = '/tests/track/fixtures/webgpu.ts'
    const { PerspectiveCamera, Scene, WebGPURenderer } = await import(threePath)
    const adapterPath = '/tests/track/fixtures/portalgl-three.ts'
    const { ThreeDOM } = await import(adapterPath)
    const metriPath = '/tests/track/fixtures/metri.ts'
    const { settleMeasurements } = await import(metriPath)
    document.body.innerHTML = `<div id="root" style="height:3000px">
      <div id="host" style="position:absolute;left:0;top:0;width:200px;height:200px"></div>
      <div id="plain"></div>
      <div id="clipping" style="position:absolute;left:0;top:0;width:100%;height:500px;overflow:hidden"></div>
      <div id="narrow" style="position:absolute;left:0;top:0;width:300px;height:500px"></div>
      <div style="position:sticky;top:0;height:100px"><div id="inSticky"></div></div>
      <div style="transform:translateX(0)"><div id="transformed"></div></div>
      <div style="position:absolute;left:0;top:0;width:100%;height:500px;overflow:hidden">
        <div id="clippedAbove" style="position:relative"></div>
      </div>
      <div style="position:absolute;inset:0;overflow:clip"><div id="clipsPage"></div></div>
    </div>`
    const renderer = new WebGPURenderer({ alpha: true, forceWebGL: true })
    await renderer.init()
    const root = document.getElementById('root')!
    const dom = new ThreeDOM({ renderer, container: root })
    dom.addView(document.getElementById('host')!, { scene: new Scene(), camera: new PerspectiveCamera() })
    await settleMeasurements()
    const modes: Record<string, string> = {}
    let pending = ''
    for (const id of ['plain', 'clipping', 'narrow', 'inSticky', 'transformed', 'clippedAbove', 'clipsPage', 'root']) {
      dom.setContainer(document.getElementById(id)!)
      if (id === 'plain') pending = `${renderer.domElement.parentElement!.id}>${dom.container.id}`
      dom.advance()
      dom.render()
      modes[id] = dom.sharedCanvas!.mode
    }
    dom.destroy()
    renderer.dispose()
    return { modes, pending }
  })
  // The getter answers at once; the canvas itself moves at the frame boundary.
  expect(result.pending).toBe('root>plain')
  expect(result.modes).toEqual({
    plain: 'absolute',
    clipping: 'fixed',
    narrow: 'fixed',
    inSticky: 'fixed',
    transformed: 'fixed',
    // A box at the origin that doesn't clip, inside one that does.
    clippedAbove: 'fixed',
    // A clip over the whole page only trims the canvas's overscan past its ends.
    clipsPage: 'absolute',
    root: 'absolute',
  })
  expect(warnings.filter((text) => text.includes('transformed, filtered or contained'))).toHaveLength(1)
})

for (const backend of ['webgpu', 'webgl2'] as const) {
  test(`${backend}: views with equal order stack in their hosts' document order`, async ({ page }) => {
    await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
    await page.evaluate(async (backend) => {
      const threePath = '/tests/track/fixtures/webgpu.ts'
      const { Color, PerspectiveCamera, Scene, WebGPURenderer } = await import(threePath)
      const adapterPath = '/tests/track/fixtures/portalgl-three.ts'
      const { ThreeDOM } = await import(adapterPath)
      const metriPath = '/tests/track/fixtures/metri.ts'
      const { settleMeasurements } = await import(metriPath)
      // No z-index: the later host is on top on WebGPU, whatever registered first.
      document.body.style.background = 'white'
      document.body.innerHTML = `<div id="root" style="height:1600px">
        <div id="under" style="position:absolute;left:100px;top:100px;width:200px;height:200px"></div>
        <div id="over" style="position:absolute;left:200px;top:200px;width:200px;height:200px"></div>
      </div>`
      const renderer = new WebGPURenderer({ alpha: true, forceWebGL: backend === 'webgl2' })
      await renderer.init()
      const dom = new ThreeDOM({ renderer, container: document.getElementById('root')! })
      const view = (id: string, color: string) => {
        const scene = new Scene()
        scene.background = new Color(color)
        dom.addView(document.getElementById(id)!, { scene, camera: new PerspectiveCamera() })
      }
      view('over', 'blue')
      view('under', 'red')
      await settleMeasurements()
      dom.advance()
      dom.render()
    }, backend)
    await page.evaluate(() => new Promise(requestAnimationFrame))
    expect(
      await sample(page, [
        [150, 150],
        [250, 250],
        [350, 350],
      ])
    ).toEqual([RED, BLUE, BLUE])
  })
}

test('webgl2: equal-order views in separate shadow roots stack in registration order', async ({ page }) => {
  await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
  const draw = (first: 'red' | 'blue') =>
    page.evaluate(async (first) => {
      const threePath = '/tests/track/fixtures/webgpu.ts'
      const { Color, PerspectiveCamera, Scene, WebGPURenderer } = await import(threePath)
      const adapterPath = '/tests/track/fixtures/portalgl-three.ts'
      const { ThreeDOM } = await import(adapterPath)
      const metriPath = '/tests/track/fixtures/metri.ts'
      const { settleMeasurements } = await import(metriPath)
      // Each view's host lives in its own shadow root: no document order between them.
      document.body.style.background = 'white'
      document.body.innerHTML = `<div id="root" style="height:1600px">
        <div id="red-shell" style="position:absolute;left:100px;top:100px;width:200px;height:200px"></div>
        <div id="blue-shell" style="position:absolute;left:200px;top:200px;width:200px;height:200px"></div>
      </div>`
      const host = (id: string) => {
        const shadow = document.getElementById(id)!.attachShadow({ mode: 'open' })
        shadow.innerHTML = '<div style="position:absolute;inset:0"></div>'
        return shadow.firstElementChild as HTMLElement
      }
      const hosts = { red: host('red-shell'), blue: host('blue-shell') }
      const renderer = new WebGPURenderer({ alpha: true, forceWebGL: true })
      await renderer.init()
      const dom = new ThreeDOM({ renderer, container: document.getElementById('root')! })
      for (const color of first === 'red' ? (['red', 'blue'] as const) : (['blue', 'red'] as const)) {
        const scene = new Scene()
        scene.background = new Color(color)
        dom.addView(hosts[color], { scene, camera: new PerspectiveCamera() })
      }
      await settleMeasurements()
      dom.advance()
      dom.render()
      const steps = window as unknown as Record<string, () => void>
      steps.disposeShadow = () => {
        dom.destroy()
        renderer.dispose()
      }
    }, first)
  // Where the two overlap, the view registered last is on top, whichever it is.
  for (const [first, top] of [
    ['red', BLUE],
    ['blue', RED],
  ] as const) {
    await draw(first)
    await page.evaluate(() => new Promise(requestAnimationFrame))
    expect(await sample(page, [[250, 250]])).toEqual([top])
    await page.evaluate(() => (window as unknown as Record<string, () => void>).disposeShadow())
  }
})

test('webgl2: shadow-root hosts keep one stacking order whichever views draw', async ({ page }) => {
  await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
  await page.evaluate(async () => {
    const threePath = '/tests/track/fixtures/webgpu.ts'
    const { Color, PerspectiveCamera, Scene, WebGPURenderer } = await import(threePath)
    const adapterPath = '/tests/track/fixtures/portalgl-three.ts'
    const { ThreeDOM } = await import(adapterPath)
    const metriPath = '/tests/track/fixtures/metri.ts'
    const { settleMeasurements } = await import(metriPath)
    // A precedes C in the document; B's host sits in a shadow root, registered between them.
    document.body.style.background = 'white'
    document.body.innerHTML = `<div id="root" style="height:1600px">
      <div id="a" style="position:absolute;left:100px;top:100px;width:200px;height:200px"></div>
      <div id="c" style="position:absolute;left:200px;top:200px;width:200px;height:200px"></div>
      <div id="b-shell" style="position:absolute;left:300px;top:300px;width:200px;height:200px"></div>
    </div>`
    const shadow = document.getElementById('b-shell')!.attachShadow({ mode: 'open' })
    shadow.innerHTML = '<div style="position:absolute;inset:0"></div>'
    const renderer = new WebGPURenderer({ alpha: true, forceWebGL: true })
    await renderer.init()
    const dom = new ThreeDOM({ renderer, container: document.getElementById('root')! })
    const view = (host: HTMLElement, color: string) => {
      const scene = new Scene()
      scene.background = new Color(color)
      return dom.addView(host, { scene, camera: new PerspectiveCamera() })
    }
    view(document.getElementById('c')!, 'blue')
    const b = view(shadow.firstElementChild as HTMLElement, 'lime')
    view(document.getElementById('a')!, 'red')
    const frame = async () => {
      await settleMeasurements()
      dom.advance()
      dom.render()
      await new Promise(requestAnimationFrame)
    }
    await frame()
    window.layers = {
      render: () => {
        b.destroy()
        void frame()
      },
      dispose: () => {
        dom.destroy()
        renderer.dispose()
      },
    }
  })
  // C over A by document order; B's tree, first drawn after the document's, over both.
  expect(
    await sample(page, [
      [250, 250],
      [350, 350],
    ])
  ).toEqual([BLUE, [0, 255, 0, 255]])
  // Without B, A and C keep their order.
  await page.evaluate(() => window.layers.render())
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  expect(await sample(page, [[250, 250]])).toEqual([BLUE])
  await page.evaluate(() => window.layers.dispose())
})

test('webgl2: placement follows the page when content loads below a page-wide clip', async ({ page }) => {
  await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
  const modes = await page.evaluate(async () => {
    const threePath = '/tests/track/fixtures/webgpu.ts'
    const { PerspectiveCamera, Scene, WebGPURenderer } = await import(threePath)
    const adapterPath = '/tests/track/fixtures/portalgl-three.ts'
    const { ThreeDOM } = await import(adapterPath)
    const metriPath = '/tests/track/fixtures/metri.ts'
    const { settleMeasurements } = await import(metriPath)
    // The clip covers the whole page at first; content then loads below it.
    document.body.innerHTML = `<div id="clip" style="position:absolute;left:0;top:0;width:100%;height:1000px;overflow:clip">
        <div id="host" style="position:absolute;left:0;top:0;width:200px;height:200px"></div>
      </div>
      <div id="content" style="height:1000px"></div>`
    const renderer = new WebGPURenderer({ alpha: true, forceWebGL: true })
    await renderer.init()
    const dom = new ThreeDOM({ renderer, container: document.getElementById('clip')! })
    dom.addView(document.getElementById('host')!, { scene: new Scene(), camera: new PerspectiveCamera() })
    const content = document.getElementById('content')!
    const modes: string[] = []
    for (const height of ['1000px', '3000px', '1000px']) {
      content.style.height = height
      await settleMeasurements()
      dom.advance()
      dom.render()
      modes.push(dom.sharedCanvas!.mode)
    }
    dom.destroy()
    renderer.dispose()
    return modes
  })
  // Once the page outgrows the clip, the clip would cut the scrolling canvas: pin it, and release it after.
  expect(modes).toEqual(['absolute', 'fixed', 'absolute'])
})
