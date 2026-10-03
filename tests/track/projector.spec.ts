import { expect, test } from '@playwright/test'
import type { DynamicCanvas, Projector } from 'portalgl/track'

test('core accepts a non-Three projector and owns its update and replacement lifecycle', async ({ page }) => {
  const requests: string[] = []
  page.on('request', (request) => requests.push(request.url()))
  await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
  const result = await page.evaluate(async () => {
    const path = '/tests/track/fixtures/track.ts'
    const { DynamicCanvas } = await import(path)
    const canvas = document.createElement('canvas')
    const dc = new DynamicCanvas({ canvas, scrollGetter: () => 300 })
    const calls: string[] = []
    const adapter = (name: string): Projector => ({
      destroyed: false,
      attach(controller: DynamicCanvas) {
        calls.push(`${name}:attach:${controller === dc}`)
      },
      bind() {
        throw new Error('Unused by this geometry-only adapter.')
      },
      update() {
        calls.push(`${name}:update:${canvas.style.transform}`)
      },
      destroy() {
        calls.push(`${name}:destroy`)
        Object.assign(this, { destroyed: true })
      },
    })
    const first = adapter('first')
    const second = adapter('second')
    const chainable = dc.setProjector(first) === dc
    dc.setProjector(first)
    dc.update()
    const invalid = adapter('invalid')
    invalid.attach = () => {
      throw new Error('Invalid configuration')
    }
    let rejected = false
    try {
      dc.setProjector(invalid)
    } catch {
      rejected = true
    }
    const retainedAfterFailure = dc.projector === first && !first.destroyed
    dc.setProjector(second)
    dc.update()
    dc.setProjector(null)
    dc.update()
    const third = adapter('third')
    dc.setProjector(third)
    dc.destroy()
    dc.destroy()
    dc.update()
    return { calls, chainable, rejected, retainedAfterFailure, cleared: dc.projector === null }
  })
  expect(result).toEqual({
    chainable: true,
    rejected: true,
    retainedAfterFailure: true,
    cleared: true,
    calls: [
      'first:attach:true',
      'first:update:translate3d(0px, 100px, 0px)',
      'second:attach:true',
      'first:destroy',
      'second:update:translate3d(0px, 100px, 0px)',
      'second:destroy',
      'third:attach:true',
      'third:destroy',
    ],
  })
  expect(requests.some((url) => /three|react|fiber/.test(url))).toBe(false)
})

test('replacing Three projectors restores objects and renderer state and rejects sharing', async ({ page }) => {
  await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
  const result = await page.evaluate(async () => {
    const threePath = '/tests/track/fixtures/three.ts'
    const metriPath = '/tests/track/fixtures/metri.ts'
    const adapterPath = '/tests/track/fixtures/portalgl-three.ts'
    const factoryPath = '/tests/track/fixtures/track.ts'
    const { Group, PerspectiveCamera, WebGLRenderer, Vector4 } = await import(threePath)
    const { Metri } = await import(metriPath)
    const { ThreeProjector } = await import(adapterPath)
    const { createMetriCanvas } = await import(factoryPath)
    const metri = new Metri({ debug: true })
    metri.initialize()
    const renderer = new WebGLRenderer()
    renderer.setScissor(1, 2, 30, 40)
    renderer.setScissorTest(true)
    const camera = new PerspectiveCamera()
    const dc = createMetriCanvas({ metri })
    const other = createMetriCanvas({ metri })
    const first = new ThreeProjector({ renderer, camera })
    const second = new ThreeProjector({ renderer, camera })
    const element = document.createElement('div')
    element.style.cssText = 'width:100px;height:100px'
    document.body.append(element)
    const object = new Group()
    object.position.set(1, 2, 3)
    const rejected: boolean[] = []
    const attempt = (run: () => void) => {
      try {
        run()
        rejected.push(false)
      } catch {
        rejected.push(true)
      }
    }
    attempt(() => dc.track(element, object))
    dc.setProjector(first)
    attempt(() => other.setProjector(first))
    const binding = dc.track(element, object)
    dc.requestMode('test', 'fixed')
    dc.update()
    dc.setProjector(second)
    const restored = {
      position: object.position.toArray(),
      binding: binding.destroyed,
      tracker: binding.tracked.destroyed,
      first: first.destroyed,
    }
    const nextBinding = dc.track(element, object)
    dc.update()
    attempt(() => dc.setProjector(first))
    const retained = dc.projector === second
    dc.setProjector(null)
    const released = nextBinding.destroyed && nextBinding.tracked.destroyed && second.destroyed
    const scissor = renderer.getScissor(new Vector4()).toArray()
    const scissorTest = renderer.getScissorTest()
    attempt(() => dc.track(element, object))
    dc.destroy()
    other.destroy()
    const tracked = metri.debugSnapshot().trackedElementCount
    metri.disposeAll()
    renderer.dispose()
    renderer.forceContextLoss()
    return { rejected, restored, retained, released, scissor, scissorTest, tracked }
  })
  expect(result).toEqual({
    rejected: [true, true, true, true],
    restored: { position: [1, 2, 3], binding: true, tracker: true, first: true },
    retained: true,
    released: true,
    scissor: [1, 2, 30, 40],
    scissorTest: true,
    tracked: 0,
  })
})
