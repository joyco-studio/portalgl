import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
})

test('cached bounds follow placeholders that move without resizing', async ({ page }) => {
  await page.setContent(
    '<body style="margin:0"><div id="grid" style="display:grid;grid-template-columns:repeat(3,100px);gap:10px;width:320px">' +
      '<div id="first" style="height:100px"></div><div id="second" style="height:100px"></div><div id="third" style="height:100px"></div>' +
      '</div></body>'
  )
  const result = await page.evaluate(async () => {
    const trackPath = '/tests/track/fixtures/track.ts'
    const metriPath = '/tests/track/fixtures/metri.ts'
    const { TrackedElement, createMetriCanvas } = await import(trackPath)
    const { Metri, settleMeasurements } = await import(metriPath)
    const metri = new Metri()
    metri.init()
    const dc = createMetriCanvas({ metri })
    const grid = document.querySelector<HTMLElement>('#grid')!
    const first = document.querySelector<HTMLElement>('#first')!
    const third = document.querySelector<HTMLElement>('#third')!
    const tracked = new TrackedElement({ dc, metri, element: third })
    await settleMeasurements()
    const settle = async () => {
      // Observers deliver after layout; the queued measurement runs in the next batch.
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
      await settleMeasurements()
      metri.update()
      dc.update()
    }
    const sample = () => {
      const live = third.getBoundingClientRect()
      return { tracked: { left: tracked.rect.left, top: tracked.rect.top }, live: { left: live.left, top: live.top } }
    }
    const initial = sample()

    // A sibling spanning two columns pushes the third cell to the next row at the same size.
    first.style.gridColumn = 'span 2'
    await settle()
    const afterSiblingResize = sample()

    // An element inserted before it shifts it along without resizing anything it was watching.
    grid.prepend(Object.assign(document.createElement('div'), { style: 'height:100px' }))
    await settle()
    const afterInsertion = sample()

    // Changing the parent's own size reflows its children.
    first.style.gridColumn = ''
    grid.style.gridTemplateColumns = 'repeat(2,100px)'
    await settle()
    const afterParentChange = sample()

    dc.destroy()
    tracked.destroy()
    metri.dispose()
    return { initial, afterSiblingResize, afterInsertion, afterParentChange }
  })
  expect(result.initial.tracked).toEqual(result.initial.live)
  expect(result.afterSiblingResize.live).not.toEqual(result.initial.live)
  expect(result.afterSiblingResize.tracked).toEqual(result.afterSiblingResize.live)
  expect(result.afterInsertion.tracked).toEqual(result.afterInsertion.live)
  expect(result.afterParentChange.tracked).toEqual(result.afterParentChange.live)
})
