import { expect, test } from '@playwright/test'
import { Group, PerspectiveCamera, Vector3 } from 'three'
import { DynamicCanvas, type CanvasGeometry } from 'portalgl/track'
import { projectTrackedObject } from 'portalgl/three'

test('core imports without a DOM and explains browser-only construction', () => {
  expect(() => new DynamicCanvas()).toThrow('Construct DynamicCanvas in a browser')
})

test('projection preserves screen center and footprint across padding, depth, and camera zoom', () => {
  for (const padding of [0, 0.25, 0.5]) {
    const geometry: CanvasGeometry = {
      viewport: { left: 0, top: 0, width: 1000, height: 800 },
      canvas: { left: 0, top: -800 * padding, width: 1000, height: 800 * (1 + 2 * padding) },
      clip: { left: 0, top: 800 * padding, width: 1000, height: 800 },
    }
    const camera = new PerspectiveCamera(50, 1000 / geometry.canvas.height, 0.1, 100)
    camera.position.set(2, 1, 5)
    camera.rotation.set(0.1, 0.2, 0)
    camera.zoom = 1.5
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    const rect = { left: 200, top: 100, width: 300, height: 200 }
    for (const depth of [2, 4, 8]) {
      const group = new Group()
      expect(projectTrackedObject(group, rect, camera, geometry, { depth, fill: 0.6 })).toBe(true)
      const projected = group.position.clone().project(camera)
      expect(((projected.x + 1) / 2) * 1000).toBeCloseTo(350, 6)
      expect(((1 - projected.y) / 2) * geometry.canvas.height + geometry.canvas.top).toBeCloseTo(200, 6)
      // Measure a camera-aligned unit footprint after the returned uniform scale.
      const right = new Vector3(1, 0, 0).applyQuaternion(camera.quaternion)
      const edge = group.position
        .clone()
        .addScaledVector(right, group.scale.x / 2)
        .project(camera)
      expect((edge.x - projected.x) * 1000).toBeCloseTo(120, 6)
    }
    expect(projectTrackedObject(new Group(), null, camera, geometry)).toBe(false)
    expect(() => projectTrackedObject(new Group(), rect, camera, geometry, { depth: 0 })).toThrow()
  }
})

test.beforeEach(async ({ page }) => {
  await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
})

test('geometry is cached during frames; resize events, arbitration, and style ownership work', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const path = '/tests/track/fixtures/track.ts'
    const { DynamicCanvas } = await import(path)
    const canvas = document.createElement('canvas')
    canvas.style.cssText = 'position:relative;height:20px;transform:rotate(2deg);color:red'
    document.body.append(canvas)
    let reads = 0
    let height = 800
    const dc = new DynamicCanvas({
      canvas,
      scrollGetter: () => 100,
      viewportGetter: () => {
        reads++
        return { width: 1000, height }
      },
    })
    const initial = dc.geometry
    for (let i = 0; i < 100; i++) dc.tickScrollOffset()
    const frameReads = reads
    const transform = canvas.style.transform
    let geometryEvents = 0
    let updates = 0
    dc.on('geometry', () => geometryEvents++)
    dc.on('update', () => updates++)
    height = 600
    window.dispatchEvent(new Event('resize'))
    const resized = dc.geometry
    const afterResize = { geometryEvents, updates }
    dc.setDefaultMode('fixed')
    dc.requestMode('normal', 'absolute')
    const absolute = dc.mode
    dc.requestMode('sticky', 'fixed')
    const fixed = dc.mode
    dc.requestMode('sticky', null)
    const released = dc.mode
    dc.requestMode('normal', null)
    const fallback = dc.mode
    canvas.style.color = 'blue'
    dc.destroy()
    dc.destroy()
    dc.tickScrollOffset()
    return {
      initial,
      frameReads,
      transform,
      resized,
      afterResize,
      modes: [absolute, fixed, released, fallback],
      restored: {
        position: canvas.style.position,
        height: canvas.style.height,
        transform: canvas.style.transform,
        color: canvas.style.color,
      },
      canvas: dc.canvas,
      destroyed: dc.destroyed,
    }
  })
  expect(result.initial.canvas).toEqual({ left: 0, top: -200, width: 1000, height: 1200 })
  expect(result.frameReads).toBe(1)
  expect(result.transform).toBe('translate3d(0px, -100px, 0px)')
  expect(result.resized.canvas.height).toBe(900)
  expect(result.resized.clip).toEqual({ left: 0, top: 150, width: 1000, height: 600 })
  expect(result.afterResize).toEqual({ geometryEvents: 1, updates: 1 })
  expect(result.modes).toEqual(['absolute', 'fixed', 'absolute', 'fixed'])
  expect(result.restored).toEqual({ position: 'relative', height: '20px', transform: 'rotate(2deg)', color: 'blue' })
  expect(result.canvas).toBeNull()
  expect(result.destroyed).toBe(true)
})

test('padding requests compose with the baseline and release without idle geometry reads', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const path = '/tests/track/fixtures/track.ts'
    const { DynamicCanvas } = await import(path)
    let reads = 0
    const dc = new DynamicCanvas({
      viewportGetter: () => {
        reads++
        return { width: 1000, height: 800 }
      },
    })
    const first = {}
    const second = {}
    dc.requestPadding(first, 0.5)
    dc.requestPadding(second, 0.75)
    const largest = dc.geometry.canvas.height
    const before = reads
    dc.requestPadding(second, 0.75)
    dc.tickScrollOffset()
    const idleReads = reads - before
    dc.setPadding(0.1)
    dc.requestPadding(second, null)
    const remaining = dc.padding
    let rejected = false
    try {
      dc.requestPadding(first, NaN)
    } catch {
      rejected = true
    }
    const preserved = dc.padding
    dc.requestPadding(first, null)
    const baseline = dc.padding
    dc.destroy()
    return { largest, idleReads, remaining, rejected, preserved, baseline }
  })
  expect(result).toEqual({ largest: 2000, idleReads: 0, remaining: 0.5, rejected: true, preserved: 0.5, baseline: 0.1 })
})

test('native element resize observation and default scroll source work without adapters', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const path = '/tests/track/fixtures/track.ts'
    const { DynamicCanvas } = await import(path)
    document.body.style.height = '3000px'
    const ruler = document.createElement('div')
    ruler.style.cssText = 'position:fixed;top:0;width:100%;height:800px;visibility:hidden'
    document.body.append(ruler)
    const dc = new DynamicCanvas({ viewportElement: ruler })
    const resized = new Promise((resolve) => dc.on('geometry', resolve))
    ruler.style.height = '400px'
    await resized
    const geometry = dc.geometry
    const sticky = document.createElement('div')
    sticky.style.cssText = 'position:sticky;top:0;height:100px'
    document.body.append(sticky)
    const states: boolean[] = []
    const off = dc.observe('native-sticky', sticky, (active: boolean) => states.push(active))
    const mode = dc.mode
    off()
    dc.destroy()
    return { geometry, mode, states }
  })
  expect(result.geometry.canvas.height).toBe(600)
  expect(result.mode).toBe('fixed')
  expect(result.states).toEqual([true])
})

test('pinned-at-mount state, layout refresh, bounds events, and teardown stay coherent', async ({ page }) => {
  await page.setContent(
    '<body style="margin:0;position:relative;height:3000px;padding-top:400px"><section style="height:1200px"><div id="sticky" style="position:sticky;top:80px"><div id="target" style="width:300px;height:200px"></div></div></section></body>'
  )
  await page.evaluate(() => window.scrollTo(0, 600))
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(600)
  const result = await page.evaluate(async () => {
    const corePath = '/tests/track/fixtures/track.ts'
    const adapterPath = '/tests/track/fixtures/track.ts'
    const metriPath = '/tests/track/fixtures/metri.ts'
    const { TrackedElement } = await import(corePath)
    const { createMetriCanvas } = await import(adapterPath)
    const { Metri, settleMeasurements } = await import(metriPath)
    const metri = new Metri()
    metri.initialize()
    const dc = createMetriCanvas({ metri })
    const target = document.querySelector<HTMLElement>('#target')!
    const tracked = new TrackedElement({ dc, metri, element: target })
    await settleMeasurements()
    const mounted = {
      pinned: tracked.state.pinned,
      active: tracked.state.active,
      top: tracked.rect.top,
      sameElement: tracked.state.el === target,
      mode: dc.mode,
    }
    let boundsEvents = 0
    tracked.on('bounds', () => boundsEvents++)
    target.style.width = '420px'
    tracked.refresh()
    metri.update()
    const width = tracked.rect.width
    document.querySelector<HTMLElement>('#sticky')!.style.position = 'static'
    tracked.refresh()
    metri.update()
    const afterRefresh = { pinned: tracked.state.pinned, stickyKind: tracked.state.stickyKind }
    dc.destroy() // Also tears down registered trackers; shared Metri remains usable.
    const destroyed = {
      element: tracked.el,
      rect: tracked.rect,
      stateElement: tracked.state.el,
      destroyed: tracked.destroyed,
    }
    const rulers = document.querySelectorAll('[data-heim-viewport]').length
    tracked.destroy()
    metri.disposeAll()
    return { mounted, width, boundsEvents, afterRefresh, destroyed, rulers }
  })
  expect(result.mounted).toEqual({ pinned: true, active: true, top: 80, sameElement: true, mode: 'fixed' })
  expect(result.width).toBe(420)
  expect(result.boundsEvents).toBeGreaterThan(0)
  expect(result.afterRefresh).toEqual({ pinned: false, stickyKind: false })
  expect(result.destroyed).toEqual({ element: null, rect: null, stateElement: null, destroyed: true })
  expect(result.rulers).toBe(0)
})

test('cached bounds follow scrolling, sticky unpinning, and element rebinding', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const corePath = '/tests/track/fixtures/track.ts'
    const adapterPath = '/tests/track/fixtures/track.ts'
    const metriPath = '/tests/track/fixtures/metri.ts'
    const { TrackedElement } = await import(corePath)
    const { createMetriCanvas } = await import(adapterPath)
    const { Metri, settleMeasurements } = await import(metriPath)
    document.body.innerHTML =
      '<div id="normal" style="height:200px;width:300px;margin-top:200px"></div><section style="height:1000px"><div id="sticky" style="position:sticky;top:80px;height:200px;width:300px"></div></section><div style="height:2000px"></div>'
    const metri = new Metri()
    metri.initialize()
    const dc = createMetriCanvas({ metri })
    const normal = document.querySelector<HTMLElement>('#normal')!
    const sticky = document.querySelector<HTMLElement>('#sticky')!
    const tracker = new TrackedElement({ dc, metri, element: normal })
    const pin = new TrackedElement({ dc, metri, element: sticky })
    const settle = () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    await settle()
    let updates = 0
    let boundsEvents = 0
    tracker.on('update', () => updates++)
    tracker.on('bounds', () => boundsEvents++)
    window.scrollTo(0, 50)
    await settle()
    const scrolling = { top: tracker.rect.top, actual: normal.getBoundingClientRect().top, updates, boundsEvents }
    window.scrollTo(0, 500)
    await settle()
    const pinned = { pinned: pin.state.pinned, top: pin.rect.top, actual: sticky.getBoundingClientRect().top }
    window.scrollTo(0, 1400)
    await settle()
    const unpinned = { pinned: pin.state.pinned, top: pin.rect.top, actual: sticky.getBoundingClientRect().top }
    tracker.setElement(null)
    const detached = { el: tracker.el, rect: tracker.rect }
    tracker.setElement(normal)
    await settleMeasurements()
    const rebound = tracker.rect.top === normal.getBoundingClientRect().top
    dc.destroy()
    metri.disposeAll()
    return { scrolling, pinned, unpinned, detached, rebound }
  })
  expect(result.scrolling.top).toBe(result.scrolling.actual)
  expect(result.scrolling.updates).toBe(0)
  expect(result.scrolling.boundsEvents).toBeGreaterThan(0)
  expect(result.pinned).toEqual({ pinned: true, top: 80, actual: 80 })
  expect(result.unpinned.pinned).toBe(false)
  expect(result.unpinned.top).toBe(result.unpinned.actual)
  expect(result.detached).toEqual({ el: null, rect: null })
  expect(result.rebound).toBe(true)
})

test('Three.js sizing and clipping use CSS pixels independently of DPR', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const corePath = '/tests/track/fixtures/track.ts'
    const adapterPath = '/tests/track/fixtures/portalgl-three.ts'
    const threePath = '/tests/track/fixtures/three.ts'
    const { DynamicCanvas } = await import(corePath)
    const { resizeThreeCanvas, syncThreeCanvas } = await import(adapterPath)
    const { WebGLRenderer, PerspectiveCamera, Vector2, Vector4 } = await import(threePath)
    const renderer = new WebGLRenderer()
    renderer.setPixelRatio(2)
    document.body.append(renderer.domElement)
    const dc = new DynamicCanvas({ canvas: renderer.domElement, defaultMode: 'fixed' })
    const camera = new PerspectiveCamera()
    resizeThreeCanvas(renderer, camera, dc.geometry)
    syncThreeCanvas(renderer, dc)
    const before = {
      buffer: renderer.getDrawingBufferSize(new Vector2()).toArray(),
      scissor: renderer.getScissor(new Vector4()).toArray(),
      height: renderer.domElement.style.height,
      aspect: camera.aspect,
    }
    dc.setPadding(0.5)
    resizeThreeCanvas(renderer, camera, dc.geometry)
    syncThreeCanvas(renderer, dc)
    const after = { scissor: renderer.getScissor(new Vector4()).toArray(), height: renderer.domElement.style.height }
    dc.setDefaultMode('absolute')
    syncThreeCanvas(renderer, dc)
    const scissorTest = renderer.getScissorTest()
    dc.destroy()
    renderer.dispose()
    renderer.forceContextLoss()
    return { before, after, scissorTest }
  })
  expect(result.before).toEqual({
    buffer: [2000, 2400],
    scissor: [0, 200, 1000, 800],
    height: '1200px',
    aspect: 1000 / 1200,
  })
  expect(result.after).toEqual({ scissor: [0, 400, 1000, 800], height: '1600px' })
  expect(result.scissorTest).toBe(false)
})
