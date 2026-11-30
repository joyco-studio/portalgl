import { expect, test } from '@playwright/test'
import type { ThreeRegistration } from 'portalgl/three'

test.use({
  launchOptions: { args: ['--enable-unsafe-webgpu', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])] },
})

for (const backend of ['webgpu', 'webgl2'] as const) {
  for (const failing of ['view', 'scene', 'both'] as const) {
    test(`${backend}: ${failing} inactive errors do not interrupt coordinator destruction`, async ({ page }) => {
      await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
      const result = await page.evaluate(
        async ({ backend, failing }) => {
          const threePath = '/tests/track/fixtures/webgpu.ts'
          const { Color, Group, PerspectiveCamera, Scene, WebGPURenderer } = await import(threePath)
          const adapterPath = '/tests/track/fixtures/portalgl-three.ts'
          const { ThreeDOM } = await import(adapterPath)
          const metriPath = '/tests/track/fixtures/metri.ts'
          const { Metri, settleMeasurements, watchResizeTargets } = await import(metriPath)
          document.body.innerHTML =
            '<main><div id="a" style="width:100px;height:100px"></div><div id="b" style="width:100px;height:100px"></div></main>'
          const root = document.querySelector('main')!
          const observations = watchResizeTargets()
          const metri = new Metri()
          metri.init()
          const renderer = new WebGPURenderer({ alpha: true, forceWebGL: backend === 'webgl2' })
          await renderer.init()
          const canvas = renderer.domElement
          canvas.style.opacity = '0.5'
          const originalStyle = canvas.getAttribute('style')
          const hostTracking = metri.track(root)
          const hostTargets = observations.targets
          const dom = new ThreeDOM({ renderer, metri, container: root })
          const makeScene = () => {
            const scene = new Scene()
            scene.background = new Color('blue')
            return { scene, camera: new PerspectiveCamera() }
          }
          const viewError = new Error('view callback failed')
          const sceneError = new Error('scene callback failed')
          const first = dom.addView(document.getElementById('a')!, {
            ...makeScene(),
            onInactive: () => {
              if (failing !== 'scene') throw viewError
            },
          })
          const second = dom.addView(document.getElementById('b')!, makeScene())
          const world = dom.addScene({
            ...makeScene(),
            onInactive: () => {
              if (failing !== 'view') throw sceneError
            },
          })
          const other = dom.addScene(makeScene())
          const object = new Group()
          other.scene.add(object)
          const binding = other.track(document.getElementById('b')!, object, { clip: false })
          const handles = [first, second, world, other]
          await settleMeasurements()
          dom.advance()
          dom.render()
          const activeBefore = handles.every((handle) => handle.active)
          const portalTargets = [...observations.targets].filter((target) => !hostTargets.has(target))
          let reported = false
          try {
            dom.destroy()
          } catch (error) {
            reported =
              failing === 'both'
                ? error instanceof AggregateError &&
                  error.errors.length === 2 &&
                  error.errors[0] === viewError &&
                  error.errors[1] === sceneError
                : error === (failing === 'view' ? viewError : sceneError)
          }
          dom.destroy()
          const cleaned =
            handles.every((handle) => handle.destroyed && !handle.active) &&
            dom.views.length === 0 &&
            dom.scenes.length === 0 &&
            dom.registrations.length === 0 &&
            binding.destroyed &&
            dom.sharedCanvas!.destroyed &&
            root.querySelectorAll('canvas').length === 0 &&
            document.querySelectorAll('[data-heim-viewport]').length === 0 &&
            ['a', 'b'].every((id) => document.getElementById(id)!.style.position === '') &&
            !canvas.isConnected &&
            canvas.getAttribute('style') === originalStyle &&
            first.tracked.destroyed &&
            second.tracked.destroyed &&
            binding.tracked.destroyed
          const registrationsReleased =
            portalTargets.length > 0 && portalTargets.every((target) => !observations.targets.has(target))
          const hostAlive =
            [...hostTargets].every((target) => observations.targets.has(target)) &&
            (await hostTracking.refresh()).width > 0
          let reusable = false
          try {
            const replacement = new ThreeDOM({ renderer, metri, container: root })
            reusable = true
            replacement.destroy()
          } catch {
            /* A leaked coordinator still owns the renderer. */
          }
          metri.dispose()
          renderer.dispose()
          observations.restore()
          return { activeBefore, reported, cleaned, reusable, registrationsReleased, hostAlive }
        },
        { backend, failing }
      )
      expect(result).toEqual({
        activeBefore: true,
        reported: true,
        cleaned: true,
        reusable: true,
        registrationsReleased: true,
        hostAlive: true,
      })
    })
  }

  test(`${backend}: activity listeners run after rendering and clean up with their handles`, async ({ page }) => {
    await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
    const result = await page.evaluate(async (backend) => {
      const threePath = '/tests/track/fixtures/webgpu.ts'
      const { Color, PerspectiveCamera, Scene, Vector4, WebGPURenderer } = await import(threePath)
      const adapterPath = '/tests/track/fixtures/portalgl-three.ts'
      const { ThreeDOM } = await import(adapterPath)
      const metriPath = '/tests/track/fixtures/metri.ts'
      const { Metri, settleMeasurements } = await import(metriPath)
      document.body.innerHTML = '<main><div id="host" style="width:100px;height:100px"></div></main>'
      const metri = new Metri()
      metri.init()
      const renderer = new WebGPURenderer({ alpha: true, forceWebGL: backend === 'webgl2' })
      await renderer.init()
      const dom = new ThreeDOM({ renderer, metri, container: document.querySelector('main')! })
      const makeScene = () => ({ scene: new Scene(), camera: new PerspectiveCamera() })
      const host = document.getElementById('host')!
      const events: string[] = []
      // Shared scenes can register first, but views still draw and notify first.
      const world = dom.addScene(makeScene())
      world.scene.background = new Color('blue')
      const view = dom.addView(host, {
        ...makeScene(),
        onActive: () => events.push('view:active'),
        onInactive: () => events.push('view:inactive'),
      })
      let once = 0
      let unsubscribed = 0
      view.once('active', () => once++)
      const off = view.on('active', () => unsubscribed++)
      off()
      world.on('active', () => events.push('scene:active'))
      world.on('inactive', () => events.push('scene:inactive'))
      let restored = true
      let reentrantDraws = 0
      let draws = 0
      const drawOrder: string[] = []
      const render = renderer.render.bind(renderer)
      renderer.render = (...args: Parameters<typeof renderer.render>) => {
        draws++
        if (args[0] === view.scene) drawOrder.push('view')
        if (args[0] === world.scene) drawOrder.push('scene')
        return render(...args)
      }
      await settleMeasurements()
      dom.advance()
      const beforeRender = { view: view.active, scene: world.active, events: events.slice(), draws }
      renderer.setViewport(10, 20, 100, 80)
      const expected = renderer.getViewport(new Vector4()).clone()
      view.once('active', () => {
        restored = renderer.getViewport(new Vector4()).equals(expected)
        const before = draws
        dom.render()
        reentrantDraws = draws - before
        // Removing a queued scene must prevent its pending active notification.
        world.destroy()
      })
      dom.render()
      const firstDrawOrder = drawOrder.slice()
      dom.render()
      view.tracked.setElement(null)
      dom.advance()
      const afterDetach = { active: view.active, events: events.slice() }
      dom.render()
      dom.render()
      view.tracked.setElement(host)
      await settleMeasurements()
      dom.advance()
      dom.render()
      // A transient update must not emit events or change the next draw decision.
      view.tracked.setElement(null)
      dom.advance()
      view.tracked.setElement(host)
      await settleMeasurements()
      const beforeRecheck = draws
      dom.render()
      const rechecked = view.active && draws > beforeRecheck
      view.destroy()
      view.destroy()
      dom.destroy()
      metri.dispose()
      renderer.dispose()
      return {
        events,
        beforeRender,
        afterDetach,
        rechecked,
        firstDrawOrder,
        once,
        unsubscribed,
        restored,
        reentrantDraws,
        active: view.active || world.active,
      }
    }, backend)
    expect(result).toEqual({
      events: ['view:active', 'view:inactive', 'view:active', 'view:inactive'],
      beforeRender: { view: true, scene: false, events: [], draws: 0 },
      afterDetach: { active: false, events: ['view:active'] },
      rechecked: true,
      firstDrawOrder: ['view', 'scene'],
      once: 1,
      unsubscribed: 0,
      restored: true,
      reentrantDraws: 0,
      active: false,
    })
  })

  test(`${backend}: live registration arrays preserve references and follow cleanup`, async ({ page }) => {
    await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
    const result = await page.evaluate(async (backend) => {
      const threePath = '/tests/track/fixtures/webgpu.ts'
      const { Group, PerspectiveCamera, Scene, WebGPURenderer } = await import(threePath)
      const adapterPath = '/tests/track/fixtures/portalgl-three.ts'
      const { ThreeDOM } = await import(adapterPath)
      const metriPath = '/tests/track/fixtures/metri.ts'
      const { Metri } = await import(metriPath)
      document.body.innerHTML = '<main><div id="a"></div><div id="b"></div></main>'
      const metri = new Metri()
      metri.init()
      const renderer = new WebGPURenderer({ alpha: true, forceWebGL: backend === 'webgl2' })
      await renderer.init()
      const dom = new ThreeDOM({ renderer, metri, container: document.querySelector('main')! })
      const makeScene = () => ({ scene: new Scene(), camera: new PerspectiveCamera() })
      const a = document.getElementById('a')!
      const b = document.getElementById('b')!
      const empty = dom.views.length === 0 && dom.scenes.length === 0 && dom.registrations.length === 0
      const views = dom.views
      const scenes = dom.scenes
      const registrations: readonly ThreeRegistration[] = dom.registrations
      const first = dom.addView(a, makeScene())
      const world = dom.addScene(makeScene())
      const bindings = world.bindings
      const second = dom.addView(b, makeScene())
      const other = dom.addScene(makeScene())
      const object = new Group()
      const another = new Group()
      world.scene.add(object, another)
      const binding = world.track(a, object, { clip: false })
      const next = world.track(b, another, { clip: false })
      const snapshot = registrations.slice()
      const stable =
        views === dom.views &&
        scenes === dom.scenes &&
        registrations === dom.registrations &&
        bindings === world.bindings
      const ordered =
        registrations.map((entry) => entry.type).join(',') === 'view,scene,view,scene' &&
        registrations.every((entry, index) => entry.slot === [first, world, second, other][index]) &&
        registrations.every((entry, index) => Object.isFrozen(entry) && entry === dom.registrations[index])
      const identities =
        views[0] === first &&
        views[1] === second &&
        scenes[0] === world &&
        scenes[1] === other &&
        bindings[0] === binding &&
        bindings[1] === next &&
        bindings[0].object === object &&
        bindings[0].tracked.el === a &&
        other.bindings.length === 0
      const nativeArrays = [views, scenes, bindings, registrations].every(Array.isArray)
      binding.tracked.setElement(b)
      const live = bindings[0].tracked.el === b
      binding.tracked.destroy()
      first.tracked.destroy()
      const removed = views.length === 1 && views[0] === second && bindings.length === 1 && bindings[0] === next
      world.destroy()
      const sceneRemoved = scenes.length === 1 && scenes[0] === other && bindings.length === 0
      const replacement = dom.addView(a, makeScene())
      const remaining: readonly ThreeRegistration[] = dom.registrations
      const reordered =
        remaining.length === 3 && remaining.every((entry, index) => entry.slot === [second, other, replacement][index])
      dom.destroy()
      const cleaned =
        views.length === 0 &&
        scenes.length === 0 &&
        registrations.length === 0 &&
        next.destroyed &&
        second.destroyed &&
        replacement.destroyed
      const snapshotsRetained = snapshot.length === 4 && snapshot.every((entry) => entry.slot.destroyed)
      metri.dispose()
      renderer.dispose()
      return {
        empty,
        identities,
        ordered,
        stable,
        nativeArrays,
        live,
        removed,
        sceneRemoved,
        reordered,
        cleaned,
        snapshotsRetained,
      }
    }, backend)
    expect(result).toEqual({
      empty: true,
      identities: true,
      ordered: true,
      stable: true,
      nativeArrays: true,
      live: true,
      removed: true,
      sceneRemoved: true,
      reordered: true,
      cleaned: true,
      snapshotsRetained: true,
    })
  })

  test(`${backend}: nested render calls preserve later passes and recover after errors`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
    const result = await page.evaluate(async (backend) => {
      const threePath = '/tests/track/fixtures/webgpu.ts'
      const { Color, PerspectiveCamera, Scene, WebGPURenderer } = await import(threePath)
      const adapterPath = '/tests/track/fixtures/portalgl-three.ts'
      const { ThreeDOM } = await import(adapterPath)
      const metriPath = '/tests/track/fixtures/metri.ts'
      const { Metri, settleMeasurements } = await import(metriPath)
      document.body.innerHTML =
        '<div id="root"><div id="a" style="width:200px;height:120px"></div><div id="b" style="width:200px;height:120px"></div></div>'
      const metri = new Metri()
      metri.init()
      const renderer = new WebGPURenderer({ alpha: true, forceWebGL: backend === 'webgl2' })
      await renderer.init()
      const dom = new ThreeDOM({ renderer, metri, container: document.getElementById('root')! })
      const makeScene = () => ({ scene: new Scene(), camera: new PerspectiveCamera(50, 1, 0.1, 10) })
      const first = dom.addView(document.getElementById('a')!, makeScene())
      const second = dom.addView(document.getElementById('b')!, makeScene())
      const overlay = dom.addScene(makeScene())
      const last = dom.addScene(makeScene())
      const draws: string[] = []
      let nested = false
      const reenter = () => {
        // Bound recursion so the broken implementation fails assertions, not the stack.
        if (nested) return
        nested = true
        try {
          dom.render()
        } finally {
          nested = false
        }
      }
      first.scene.onBeforeRender = () => {
        draws.push('first')
        if (nested) return
        reenter()
        second.scene.background.set('green')
      }
      overlay.scene.onBeforeRender = () => {
        draws.push('overlay')
        if (nested) return
        reenter()
        last.scene.background.set('green')
      }
      second.scene.onBeforeRender = () => draws.push(`second:${second.scene.background.getHexString()}`)
      last.scene.onBeforeRender = () => draws.push(`last:${last.scene.background.getHexString()}`)
      second.scene.background = new Color('red')
      last.scene.background = new Color('red')
      await settleMeasurements()
      dom.advance()
      dom.render()
      const current = draws.splice(0)
      const beforeRender = first.scene.onBeforeRender
      first.scene.onBeforeRender = () => {
        throw new Error('render interrupted')
      }
      let caught = false
      try {
        dom.render()
      } catch (error) {
        caught = (error as Error).message === 'render interrupted'
      }
      first.scene.onBeforeRender = beforeRender
      second.scene.background.set('red')
      last.scene.background.set('red')
      dom.render()
      const recovered = draws.splice(0)
      dom.destroy()
      metri.dispose()
      renderer.dispose()
      return { current, caught, recovered }
    }, backend)
    expect(result.current).toEqual(['first', 'second:008000', 'overlay', 'last:008000'])
    expect(result.caught).toBe(true)
    expect(result.recovered).toEqual(result.current)
    expect(errors).toEqual([])
  })

  test(`${backend}: frame execution skips released passes and defers new registrations`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
    const result = await page.evaluate(async (backend) => {
      const threePath = '/tests/track/fixtures/webgpu.ts'
      const { Mesh, MeshBasicNodeMaterial, PerspectiveCamera, PlaneGeometry, Scene, WebGPURenderer } = await import(
        threePath
      )
      const adapterPath = '/tests/track/fixtures/portalgl-three.ts'
      const { ThreeDOM } = await import(adapterPath)
      const metriPath = '/tests/track/fixtures/metri.ts'
      const { Metri, settleMeasurements } = await import(metriPath)
      document.body.innerHTML =
        '<div id="root"><div id="a" style="width:200px;height:120px"></div><div id="b" style="width:200px;height:120px"></div></div>'
      const metri = new Metri()
      metri.init()
      const renderer = new WebGPURenderer({ alpha: true, forceWebGL: backend === 'webgl2' })
      await renderer.init()
      const dom = new ThreeDOM({ renderer, metri, container: document.getElementById('root')! })
      const geometry = new PlaneGeometry(10, 10)
      const material = new MeshBasicNodeMaterial({ color: 'blue' })
      const draws: string[] = []
      const makeScene = (name: string) => {
        const scene = new Scene()
        scene.add(new Mesh(geometry, material))
        scene.onBeforeRender = () => {
          draws.push(name)
        }
        const camera = new PerspectiveCamera(50, 1, 0.1, 10)
        camera.position.z = 2
        return { scene, camera }
      }
      const first = dom.addView(document.getElementById('a')!, makeScene('first'))
      const second = dom.addView(document.getElementById('b')!, makeScene('second'))
      const existing = dom.addScene(makeScene('existing'))
      let renders = 0
      const render = renderer.render.bind(renderer)
      renderer.render = (...args: Parameters<typeof renderer.render>) => {
        renders++
        return render(...args)
      }
      await settleMeasurements()
      dom.advance()
      dom.render()
      draws.length = 0
      renders = 0
      first.scene.onBeforeRender = () => {
        draws.push('first')
        second.destroy()
        existing.destroy()
        dom.addScene(makeScene('new'))
        first.scene.onBeforeRender = () => {
          draws.push('first')
        }
      }
      dom.render()
      const current = draws.splice(0)
      const currentRenders = renders
      renders = 0
      dom.render()
      const next = draws.splice(0)
      const nextRenders = renders
      dom.destroy()
      metri.dispose()
      geometry.dispose()
      material.dispose()
      renderer.dispose()
      return { current, next, currentRenders, nextRenders }
    }, backend)
    expect(result.current).toEqual(['first'])
    expect(result.next).toEqual(['first', 'new'])
    // One shared clear, followed by the planned scene draws; on the shared canvas each one is drawn into its
    // own target and then composited.
    expect(result.currentRenders).toBe(backend === 'webgl2' ? 3 : 2)
    expect(result.nextRenders).toBe(backend === 'webgl2' ? 5 : 3)
    expect(errors).toEqual([])
  })

  test(`${backend}: rendering and rejected rebinding preserve caller state`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto('http://127.0.0.1:3181/tests/track/fixtures/')
    const result = await page.evaluate(async (backend) => {
      const threePath = '/tests/track/fixtures/webgpu.ts'
      const { Mesh, MeshBasicNodeMaterial, PerspectiveCamera, PlaneGeometry, Scene, Vector4, WebGPURenderer } =
        await import(threePath)
      const adapterPath = '/tests/track/fixtures/portalgl-three.ts'
      const { ThreeDOM } = await import(adapterPath)
      const metriPath = '/tests/track/fixtures/metri.ts'
      const { Metri, settleMeasurements } = await import(metriPath)
      document.body.innerHTML =
        '<div id="root"><div id="a" style="width:200px;height:120px"></div><div id="b" style="width:200px;height:120px"></div><div id="c" style="width:200px;height:120px"></div></div>'
      const root = document.getElementById('root')!
      const [a, b, c] = ['a', 'b', 'c'].map((id) => document.getElementById(id)!)
      const metri = new Metri()
      metri.init()
      const renderer = new WebGPURenderer({ alpha: true, forceWebGL: backend === 'webgl2' })
      await renderer.init()
      const target = renderer.getCanvasTarget()
      const dom = new ThreeDOM({ renderer, metri, container: root })
      const geometry = new PlaneGeometry(10, 10)
      const material = new MeshBasicNodeMaterial({ color: 'blue' })
      const makeScene = () => {
        const scene = new Scene()
        scene.add(new Mesh(geometry, material))
        const camera = new PerspectiveCamera(50, 1, 0.1, 10)
        camera.position.z = 2
        return { scene, camera }
      }
      const first = dom.addView(a, makeScene())
      const second = dom.addView(b, makeScene())
      await settleMeasurements()
      const originalRect = first.tracked.rect
      const styles = [a.style.position, b.style.position]
      let updates = 0
      const off = first.tracked.on('update', () => updates++)
      let rejected = false
      try {
        first.tracked.setElement(b)
      } catch (error) {
        rejected = (error as Error).message === 'A view already uses this element.'
      }
      const preserved =
        first.tracked.el === a &&
        first.tracked.rect === originalRect &&
        updates === 0 &&
        a.style.position === styles[0] &&
        b.style.position === styles[1] &&
        (!first.canvas || (first.canvas.parentElement === a && second.canvas!.parentElement === b))
      off()
      dom.advance()
      const state = () => ({
        viewport: renderer.getViewport(new Vector4()).toArray(),
        scissor: renderer.getScissor(new Vector4()).toArray(),
        scissorTest: renderer.getScissorTest(),
        clear: [renderer.autoClear, renderer.autoClearColor, renderer.autoClearDepth, renderer.autoClearStencil],
        target: renderer.getCanvasTarget() === target,
      })
      const snapshot = (throws: boolean) => {
        renderer.setViewport(20, 30, 180, 100)
        renderer.setScissor(30, 40, 150, 80)
        renderer.setScissorTest(!throws)
        renderer.autoClear = false
        renderer.autoClearColor = false
        renderer.autoClearDepth = true
        renderer.autoClearStencil = false
        const before = state()
        first.scene.onBeforeRender = () => {
          if (throws) throw new Error('render interrupted')
        }
        // Force shared-target resize during the throwing pass as well.
        dom.sharedCanvas?.setPadding(throws ? 0.1 : 0.25)
        let caught = false
        try {
          dom.render()
        } catch (error) {
          caught = (error as Error).message === 'render interrupted'
        }
        return { before, after: state(), caught }
      }
      const snapshots = [snapshot(false)]
      first.scene.onBeforeRender = () => {}
      // A later application pass must actually render into its own viewport.
      renderer.setViewport(20, 30, 180, 100)
      renderer.setScissor(30, 40, 150, 80)
      renderer.setScissorTest(true)
      renderer.autoClear = renderer.autoClearColor = true
      dom.render()
      const overlay = makeScene()
      await renderer.compileAsync(overlay.scene, overlay.camera)
      renderer.render(overlay.scene, overlay.camera)
      const copy = document.createElement('canvas')
      copy.width = renderer.domElement.width
      copy.height = renderer.domElement.height
      const context = copy.getContext('2d')!
      context.drawImage(renderer.domElement, 0, 0)
      const overlayPixel = [...context.getImageData(100, 70, 1, 1).data]
      snapshots.push(snapshot(true))
      first.tracked.setElement(c)
      const moved = first.tracked.el === c && (!first.canvas || first.canvas.parentElement === c)
      first.destroy()
      const survivor =
        second.tracked.el === b &&
        b.style.position === styles[1] &&
        (!second.canvas || (second.canvas.parentElement === b && b.querySelectorAll('canvas').length === 1))
      const releasedStyles = a.style.position === '' && c.style.position === ''
      second.tracked.setElement(a)
      const reused = second.tracked.el === a && (!second.canvas || second.canvas.parentElement === a)
      dom.destroy()
      metri.dispose()
      geometry.dispose()
      material.dispose()
      renderer.dispose()
      return {
        rejected,
        preserved,
        snapshots,
        overlayPixel,
        moved,
        survivor,
        releasedStyles,
        reused,
        clean: root.querySelectorAll('canvas').length === 0 && [a, b, c].every((el) => el.style.position === ''),
      }
    }, backend)
    expect(result.rejected).toBe(true)
    expect(result.preserved).toBe(true)
    result.snapshots.forEach((snapshot, i) => {
      expect(snapshot.after).toEqual(snapshot.before)
      expect(snapshot.caught).toBe(i === 1)
    })
    expect(result.overlayPixel).toEqual([0, 0, 255, 255])
    expect(result.moved).toBe(true)
    expect(result.survivor).toBe(true)
    expect(result.releasedStyles).toBe(true)
    expect(result.reused).toBe(true)
    expect(result.clean).toBe(true)
    expect(errors).toEqual([])
  })
}
