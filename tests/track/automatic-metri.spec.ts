import { expect, test } from '@playwright/test'

for (const hostFirst of [true, false]) {
  test(`automatic measurements share host reads and survive independent cleanup (host first: ${hostFirst})`, async ({
    page,
  }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
    const result = await page.evaluate(async (hostFirst) => {
      const hostPath = '/tests/track/fixtures/metri.ts'
      const portalPath = '/tests/track/fixtures/track.ts'
      const { Metri, settleMeasurements } = await import(hostPath)
      const { TrackingContext, TrackedElement, createDynamicCanvas, DynamicCanvas } = await import(portalPath)
      const initialRootChildren = document.documentElement.children.length
      const element = document.createElement('div')
      element.style.cssText = 'width:100px;height:80px'
      document.body.append(element)
      const host = new Metri()
      if (hostFirst) host.init()
      const source = new TrackingContext()
      const tracked = new TrackedElement({ source, element })
      const unbound = new TrackedElement({ source })
      const detached = new TrackedElement({ source, element })
      detached.setElement(null)
      let rejected = false
      try {
        new TrackedElement({
          source,
          element,
          validateElement: () => {
            throw new Error('Invalid host')
          },
        })
      } catch {
        rejected = true
      }
      if (!hostFirst) host.init()
      const hostTracking = host.track(element)
      await settleMeasurements()
      const initial = tracked.rect?.width

      let reads = 0
      const getRect = element.getBoundingClientRect.bind(element)
      element.getBoundingClientRect = () => {
        reads++
        return getRect()
      }
      tracked.refresh()
      const pending = hostTracking.refresh()
      source.update()
      await pending
      const sharedReads = reads

      // The factory and direct constructor both support track() without an injected client.
      const canvases = [createDynamicCanvas(), new DynamicCanvas()]
      const bindings: import('portalgl/track').TrackedElement[] = []
      for (const canvas of canvases) {
        canvas.setProjector({
          destroyed: false,
          attach() {},
          bind(binding: import('portalgl/track').TrackedElement) {
            bindings.push(binding)
            return binding
          },
          update() {},
          destroy() {},
        })
        canvas.track(element)
        canvas.update()
      }
      await settleMeasurements()
      const canvasWidths = bindings.map((binding) => binding.rect?.width)
      for (const canvas of canvases) canvas.destroy()
      const canvasTrackersReleased = bindings.every((binding) => binding.destroyed)
      const rulers = document.querySelectorAll('[data-heim-viewport]').length

      // Disposing a host client must not stop PortalGL measurements.
      host.dispose()
      element.style.width = '140px'
      tracked.refresh()
      source.update()
      await settleMeasurements()
      const afterHostDisposal = tracked.rect?.width

      // Disposing PortalGL must not stop a host's tracking lifetime either.
      host.init()
      const surviving = host.track(element)
      source.destroy()
      source.destroy()
      element.style.width = '160px'
      const afterPortalDisposal = (await surviving.refresh()).width
      surviving.dispose()
      host.dispose()
      return {
        initial,
        sharedReads,
        canvasWidths,
        canvasTrackersReleased,
        rulers,
        afterHostDisposal,
        afterPortalDisposal,
        trackerReleased: tracked.destroyed,
        unboundReleased: unbound.destroyed && detached.destroyed,
        rejected,
        probesReleased: document.documentElement.children.length === initialRootChildren,
      }
    }, hostFirst)
    expect(result).toEqual({
      initial: 100,
      sharedReads: 1,
      canvasWidths: [100, 100],
      canvasTrackersReleased: true,
      rulers: 0,
      afterHostDisposal: 140,
      afterPortalDisposal: 160,
      trackerReleased: true,
      unboundReleased: true,
      rejected: true,
      probesReleased: true,
    })
    expect(errors).toEqual([])
  })
}
