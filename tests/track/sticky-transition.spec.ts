import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
})

test('visible unpinned sticky content overrides a fixed fallback in both scroll directions', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const path = '/tests/track/fixtures/track.ts'
    const { DynamicCanvas } = await import(path)
    document.body.innerHTML =
      '<div id="ordinary" style="height:150px;width:300px"></div><div style="height:1050px"></div><section style="height:1000px"><div id="sticky" style="position:sticky;top:80px;height:200px;width:300px"></div></section><div style="height:2000px"></div>'
    const canvas = document.createElement('canvas')
    document.body.append(canvas)
    const dc = new DynamicCanvas({ canvas, defaultMode: 'fixed', predictSticky: false })
    const ordinary = dc.observe('ordinary', document.getElementById('ordinary')!)
    let active = false
    const sticky = dc.observe('sticky', document.getElementById('sticky')!, (next: boolean) => {
      active = next
    })
    const settle = () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    const samples = []
    for (const y of [0, 300, 600, 1300, 2050, 2300, 2050, 1300, 600]) {
      window.scrollTo(0, y)
      await settle()
      dc.update()
      samples.push({ y, mode: dc.mode, style: canvas.style.position, active })
    }
    // A pinned request still wins over a visible, scrolling sticky view.
    dc.requestMode('other-pinned-view', 'fixed')
    const priority = dc.mode
    dc.requestMode('other-pinned-view', null)
    const released = dc.mode
    sticky()
    ordinary()
    const fallback = dc.mode
    dc.destroy()
    return { samples, priority, released, fallback }
  })
  const modes = ['absolute', 'fixed', 'absolute', 'fixed', 'absolute', 'fixed', 'absolute', 'fixed', 'absolute']
  expect(result.samples.map(({ mode }) => mode)).toEqual(modes)
  expect(result.samples.map(({ style }) => style)).toEqual(modes)
  expect(result.samples.map(({ active }) => active)).toEqual([
    false,
    false,
    false,
    true,
    false,
    false,
    false,
    true,
    false,
  ])
  expect(result.priority).toBe('fixed')
  expect(result.released).toBe('absolute')
  expect(result.fallback).toBe('fixed')
})

test('large scroll jumps across the entire sticky range keep bounds aligned in both directions', async ({ page }) => {
  const samples = await page.evaluate(async () => {
    const corePath = '/tests/track/fixtures/track.ts'
    const adapterPath = '/tests/track/fixtures/track.ts'
    const metriPath = '/tests/track/fixtures/metri.ts'
    const { TrackedElement } = await import(corePath)
    const { createMetriCanvas } = await import(adapterPath)
    const { Metri } = await import(metriPath)
    document.body.innerHTML =
      '<div style="height:400px"></div><section style="height:300px"><div id="sticky" style="position:sticky;top:80px;padding-top:20px"><div id="target" style="width:300px;height:180px"></div></div></section><div style="height:2000px"></div>'
    const metri = new Metri()
    metri.initialize()
    const dc = createMetriCanvas({ metri })
    const element = document.querySelector<HTMLElement>('#target')!
    const tracked = new TrackedElement({ dc, metri, element })
    const settle = () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    await settle()
    const results = []
    // Both endpoints are unpinned. No intermediate scroll event reports "pinned".
    for (const y of [800, 0, 380, 800, 380, 0]) {
      window.scrollTo(0, y)
      await settle()
      dc.update()
      results.push({ y, top: tracked.rect.top, actual: element.getBoundingClientRect().top })
    }
    dc.destroy()
    metri.disposeAll()
    return results
  })
  for (const sample of samples) expect(sample.top, `scrollY=${sample.y}`).toBeCloseTo(sample.actual, 5)
})

test('sticky CSS handoff waits for projection and frame sampling handles delayed scroll events', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const corePath = '/tests/track/fixtures/track.ts'
    const adapterPath = '/tests/track/fixtures/portalgl-three.ts'
    const metriPath = '/tests/track/fixtures/metri.ts'
    const threePath = '/tests/track/fixtures/three.ts'
    const { DynamicCanvas } = await import(corePath)
    const { ThreeProjector } = await import(adapterPath)
    const { Metri, settleMeasurements } = await import(metriPath)
    const { Group, PerspectiveCamera, WebGLRenderer } = await import(threePath)
    document.body.innerHTML =
      '<div id="normal" style="position:absolute;top:50px;width:50px;height:50px"></div><div style="height:400px"></div><section style="height:1000px"><div id="sticky" style="position:sticky;top:80px;height:200px;width:300px"></div></section><div style="height:2000px"></div>'
    const metri = new Metri()
    metri.initialize()
    const renderer = new WebGLRenderer()
    document.body.append(renderer.domElement)
    const camera = new PerspectiveCamera()
    camera.position.z = 5
    const dc = new DynamicCanvas({ metri })
    dc.setProjector(new ThreeProjector({ renderer, camera }))
    const element = document.querySelector<HTMLElement>('#sticky')!
    const object = new Group()
    const { tracked } = dc.track(element, object)
    const normal = document.querySelector<HTMLElement>('#normal')!
    const normalBinding = dc.track(normal, new Group())
    await settleMeasurements()
    dc.update()
    let stickyReads = 0
    let normalReads = 0
    const stickyRect = element.getBoundingClientRect.bind(element)
    const normalRect = normal.getBoundingClientRect.bind(normal)
    element.getBoundingClientRect = () => {
      stickyReads++
      return stickyRect()
    }
    normal.getBoundingClientRect = () => {
      normalReads++
      return normalRect()
    }
    window.scrollTo(0, 600)
    window.dispatchEvent(new Event('scroll'))
    const beforeFrame = renderer.domElement.style.position
    dc.update()
    const pinned = {
      mode: dc.mode,
      style: renderer.domElement.style.position,
      pinned: tracked.state.pinned,
      top: tracked.rect.top,
    }
    // Scroll changes synchronously, but its native event has not fired yet.
    window.scrollTo(0, 1400)
    dc.update()
    const projected = object.position.clone().project(camera)
    const center = ((1 - projected.y) / 2) * dc.geometry.canvas.height + dc.geometry.canvas.top
    const afterFrame = {
      mode: dc.mode,
      style: renderer.domElement.style.position,
      pinned: tracked.state.pinned,
      top: tracked.rect.top,
      actual: stickyRect().top,
      center,
      actualCenter: stickyRect().top + 100,
      normalTop: normalBinding.tracked.rect.top,
      normalActual: normalRect().top,
    }
    for (let i = 0; i < 100; i++) dc.update()
    const reads = { sticky: stickyReads, normal: normalReads }
    dc.destroy()
    metri.disposeAll()
    renderer.dispose()
    renderer.forceContextLoss()
    return { beforeFrame, pinned, afterFrame, reads }
  })
  expect(result.beforeFrame).toBe('absolute')
  expect(result.pinned).toEqual({ mode: 'fixed', style: 'fixed', pinned: true, top: 80 })
  expect(result.afterFrame.mode).toBe('absolute')
  expect(result.afterFrame.style).toBe('absolute')
  expect(result.afterFrame.pinned).toBe(false)
  expect(result.afterFrame.top).toBeCloseTo(result.afterFrame.actual, 5)
  expect(result.afterFrame.center).toBeCloseTo(result.afterFrame.actualCenter, 5)
  expect(result.afterFrame.normalTop).toBeCloseTo(result.afterFrame.normalActual, 5)
  expect(result.reads).toEqual({ sticky: 2, normal: 0 })
})
