import { expect, test } from '@playwright/test'
import { ScrollPrediction } from '../../packages/track/scroll-prediction'

test('scroll prediction expires on stops, reverses immediately, and ignores long stalls', () => {
  const prediction = new ScrollPrediction()
  expect(prediction.sample(0, 0, 1)).toBe(0)
  expect(prediction.sample(20, 16, 1)).toBeGreaterThan(19)
  expect(prediction.sample(20, 24, 1)).toBeGreaterThan(0)
  expect(prediction.sample(20, 64, 1)).toBe(0)
  expect(prediction.sample(40, 80, 1)).toBeGreaterThan(0)
  expect(prediction.sample(30, 96, 1)).toBeLessThan(0)
  expect(prediction.sample(900, 1000, 1)).toBe(0)
  expect(prediction.sample(910, 1016, 0)).toBe(0)
})

test('lookahead changes canvas mode without predicting tracker bounds or pinned state', async ({ page }) => {
  await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
  const results = await page.evaluate(async () => {
    const corePath = '/tests/track/fixtures/track.ts'
    const adapterPath = '/tests/track/fixtures/portalgl-three.ts'
    const metriPath = '/tests/track/fixtures/metri.ts'
    const threePath = '/tests/track/fixtures/three.ts'
    const { DynamicCanvas } = await import(corePath)
    const { ThreeProjector } = await import(adapterPath)
    const { Metri, settleMeasurements } = await import(metriPath)
    const { Group, PerspectiveCamera, WebGLRenderer } = await import(threePath)
    document.body.innerHTML =
      '<div style="height:400px"></div><section style="height:1000px"><div id="sticky" style="position:sticky;top:80px;width:300px;height:200px"></div></section><div style="height:2000px"></div>'
    const element = document.querySelector<HTMLElement>('#sticky')!
    const renderer = new WebGLRenderer()
    document.body.append(renderer.domElement)
    const camera = new PerspectiveCamera()
    camera.position.z = 5
    const results = []
    for (const frames of [undefined, false, 0, 0.5, 1, 2, 3]) {
      window.scrollTo(0, 280)
      const metri = new Metri()
      metri.initialize()
      const dc = new DynamicCanvas({ metri, predictSticky: frames })
      dc.setProjector(new ThreeProjector({ renderer, camera }))
      const object = new Group()
      const { tracked } = dc.track(element, object)
      await settleMeasurements()
      dc.update(0)
      window.scrollTo(0, 300)
      dc.update(16)
      const ndc = object.position.clone().project(camera)
      const center = ((1 - ndc.y) / 2) * dc.geometry.canvas.height + dc.geometry.canvas.top
      results.push({
        frames: dc.predictSticky,
        mode: dc.mode,
        anticipating: dc.anticipatingSticky,
        pinned: tracked.state.pinned,
        top: tracked.rect.top,
        center,
        actual: element.getBoundingClientRect().top + 100,
      })
      dc.destroy()
      metri.disposeAll()
    }
    renderer.dispose()
    renderer.forceContextLoss()
    return results
  })
  expect(results.map(({ frames }) => frames)).toEqual([1, false, 0, 0.5, 1, 2, 3])
  expect(results.map(({ mode }) => mode)).toEqual([
    'fixed',
    'absolute',
    'absolute',
    'absolute',
    'fixed',
    'fixed',
    'fixed',
  ])
  expect(results.map(({ anticipating }) => anticipating)).toEqual([true, false, false, false, true, true, true])
  for (const result of results) {
    expect(result.pinned).toBe(false)
    expect(result.top).toBe(100)
    expect(result.center).toBeCloseTo(result.actual, 5)
  }
})

test('anticipation handles stopping, reversing, entry from below, disabling, and range overshoot', async ({ page }) => {
  await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
  const result = await page.evaluate(async () => {
    const path = '/tests/track/fixtures/track.ts'
    const { DynamicCanvas } = await import(path)
    document.body.innerHTML =
      '<div style="height:400px"></div><section style="height:1000px"><div id="sticky" style="position:sticky;top:80px;width:300px;height:200px"></div></section><div style="height:2000px"></div>'
    const element = document.querySelector<HTMLElement>('#sticky')!
    window.scrollTo(0, 280)
    const dc = new DynamicCanvas({ predictSticky: 1 })
    let active = false
    const off = dc.observe('sticky', element, (next: boolean) => {
      active = next
    })
    const sample = (y: number, time: number) => {
      window.scrollTo(0, y)
      dc.update(time)
      return { mode: dc.mode, anticipating: dc.anticipatingSticky, active }
    }
    dc.update(0)
    const approaching = sample(300, 16)
    const stopped = sample(300, 64)
    const reversed = sample(280, 80)
    const approachingAgain = sample(310, 96)
    const pinned = sample(330, 112)
    const pastEnd = sample(1140, 128)
    const fromBelow = sample(1130, 144)
    dc.setPredictSticky(false)
    const disabled = { mode: dc.mode, anticipating: dc.anticipatingSticky, active }
    dc.setPredictSticky(1)
    const pinnedAgain = sample(1100, 160)
    document.querySelector<HTMLElement>('section')!.style.height = '205px'
    sample(280, 5000) // Reset velocity after a gap; the new pinned range is only 5px long.
    const overshoot = sample(310, 5016)
    const rejected = []
    for (const value of [-1, Infinity, NaN]) {
      try {
        dc.setPredictSticky(value)
        rejected.push(false)
      } catch {
        rejected.push(true)
      }
    }
    dc.setPredictSticky(3)
    const frames = dc.predictSticky
    off()
    dc.destroy()
    return {
      approaching,
      stopped,
      reversed,
      approachingAgain,
      pinned,
      pastEnd,
      fromBelow,
      disabled,
      pinnedAgain,
      overshoot,
      rejected,
      frames,
    }
  })
  const preparing = { mode: 'fixed', anticipating: true, active: false }
  const scrolling = { mode: 'absolute', anticipating: false, active: false }
  const pinned = { mode: 'fixed', anticipating: false, active: true }
  expect(result).toEqual({
    approaching: preparing,
    stopped: scrolling,
    reversed: scrolling,
    approachingAgain: preparing,
    pinned,
    pastEnd: scrolling,
    fromBelow: preparing,
    disabled: scrolling,
    pinnedAgain: pinned,
    overshoot: scrolling,
    rejected: [true, true, true],
    frames: 3,
  })
})
