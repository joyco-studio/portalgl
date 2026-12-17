import { expect, test } from '@playwright/test'

for (const borrowed of [false, true]) {
  for (const failure of ['viewport', 'canvas', 'observer', 'ruler'] as const) {
    test(`${failure} setup failure releases resources with ${borrowed ? 'a borrowed' : 'an owned'} client`, async ({
      page,
    }) => {
      await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
      const result = await page.evaluate(
        async ({ borrowed, failure }) => {
          const hostPath = '/tests/track/fixtures/metri.ts'
          const portalPath = '/tests/track/fixtures/track.ts'
          const { Metri, watchResizeTargets } = await import(hostPath)
          const { DynamicCanvas, TrackingContext, createDynamicCanvas } = await import(portalPath)
          const observations = watchResizeTargets()
          const initialChildren = document.documentElement.children.length
          const metri = borrowed ? new Metri() : undefined
          metri?.init()
          const hostTracking = metri?.track(document.body)
          const hostTargets = observations.targets
          const canvas = document.createElement('canvas')
          canvas.style.cssText = 'position:relative;height:12px'
          const style = canvas.getAttribute('style')
          const expected = new Error('setup failed')
          let subscriptions = 0
          let reported = false
          const originalObserver = window.IntersectionObserver
          const originalAppend = document.body.append
          try {
            if (failure === 'observer') {
              window.IntersectionObserver = new Proxy(originalObserver, {
                construct() {
                  throw expected
                },
              })
              new TrackingContext(metri)
            } else if (failure === 'ruler') {
              document.body.append = () => {
                throw expected
              }
              createDynamicCanvas({ metri, canvas })
            } else {
              new DynamicCanvas({
                metri,
                canvas,
                viewportListener: () => {
                  subscriptions++
                  return () => {
                    subscriptions--
                  }
                },
                viewportGetter: () => {
                  if (failure === 'viewport') throw expected
                  return { width: 100, height: 100 }
                },
                scrollGetter: () => {
                  throw expected
                },
              })
            }
          } catch (error) {
            reported = error === expected
          } finally {
            window.IntersectionObserver = originalObserver
            document.body.append = originalAppend
          }
          const registrationsRestored =
            observations.targets.size === hostTargets.size &&
            [...hostTargets].every((target) => observations.targets.has(target))
          const hostAlive = !hostTracking || (await hostTracking.refresh()).width > 0
          metri?.dispose()
          const released =
            observations.targets.size === 0 && document.documentElement.children.length === initialChildren
          observations.restore()
          return {
            reported,
            subscriptions,
            registrationsRestored,
            hostAlive,
            released,
            styleRestored: canvas.getAttribute('style') === style,
          }
        },
        { borrowed, failure }
      )
      expect(result).toEqual({
        reported: true,
        subscriptions: 0,
        registrationsRestored: true,
        hostAlive: true,
        released: true,
        styleRestored: true,
      })
    })
  }
}

test.use({
  launchOptions: { args: ['--enable-unsafe-webgpu', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])] },
})

for (const backend of ['webgpu', 'webgl2'] as const) {
  for (const borrowed of [false, true]) {
    test(`${backend}: failed ThreeDOM setup restores the renderer with ${borrowed ? 'a borrowed' : 'an owned'} client`, async ({
      page,
    }) => {
      await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
      const result = await page.evaluate(
        async ({ backend, borrowed }) => {
          const hostPath = '/tests/track/fixtures/metri.ts'
          const portalPath = '/tests/track/fixtures/portalgl-three.ts'
          const threePath = '/tests/track/fixtures/webgpu.ts'
          const { Metri, watchResizeTargets } = await import(hostPath)
          const { ThreeDOM } = await import(portalPath)
          const { WebGPURenderer } = await import(threePath)
          const renderer = new WebGPURenderer({ forceWebGL: backend === 'webgl2' })
          await renderer.init()
          const observations = watchResizeTargets()
          const initialChildren = document.documentElement.children.length
          const metri = borrowed ? new Metri() : undefined
          metri?.init()
          const hostTracking = metri?.track(document.body)
          const hostTargets = observations.targets
          const canvas = renderer.domElement
          canvas.style.cssText = 'opacity:0.5'
          document.body.append(canvas)
          const next = document.createElement('div')
          document.body.append(next)
          const style = canvas.getAttribute('style')
          const expected = new Error('setup failed')
          const originalObserver = window.IntersectionObserver
          const originalPrepend = document.body.prepend
          let reported = false
          try {
            if (backend === 'webgpu') {
              window.IntersectionObserver = new Proxy(originalObserver, {
                construct() {
                  throw expected
                },
              })
            } else {
              document.body.prepend = () => {
                throw expected
              }
            }
            new ThreeDOM({ renderer, metri, container: document.body })
          } catch (error) {
            reported = error === expected
          } finally {
            window.IntersectionObserver = originalObserver
            document.body.prepend = originalPrepend
          }
          const restored = canvas.getAttribute('style') === style && canvas.nextSibling === next
          const registrationsRestored =
            observations.targets.size === hostTargets.size &&
            [...hostTargets].every((target) => observations.targets.has(target))
          const hostAlive = !hostTracking || (await hostTracking.refresh()).width > 0
          const replacement = new ThreeDOM({ renderer, metri, container: document.body })
          replacement.destroy()
          metri?.dispose()
          const released =
            observations.targets.size === 0 &&
            document.documentElement.children.length === initialChildren &&
            document.querySelectorAll('[data-heim-viewport]').length === 0
          observations.restore()
          renderer.dispose()
          return { reported, restored, registrationsRestored, hostAlive, released }
        },
        { backend, borrowed }
      )
      expect(result).toEqual({
        reported: true,
        restored: true,
        registrationsRestored: true,
        hostAlive: true,
        released: true,
      })
    })
  }
}
