import type { Warmup } from '@joycostudio/xyz/three'
import type {
  ThreeDOM,
  ThreeView,
  ThreeViewOptions,
  ThreeSceneOptions,
  ThreeScene,
  ThreeBinding,
  ThreeProjector,
  ThreeRegistration,
  ThreeFrameInfo,
} from 'portalgl/three'

export function checkRegistrationTypes(dom: ThreeDOM, world: ThreeScene, projector: ThreeProjector): void {
  const views: readonly ThreeView[] = dom.views
  const scenes: readonly ThreeScene[] = dom.scenes
  const bindings: readonly ThreeBinding[] = world.bindings
  const projected: readonly ThreeBinding[] = projector.bindings
  const registrations: readonly ThreeRegistration[] = dom.registrations
  for (const registration of registrations) {
    const active: boolean = registration.slot.active
    void active
    if (registration.type === 'view') {
      const view: ThreeView = registration.slot
      void view.tracked.el
      // @ts-expect-error A view does not expose shared-scene bindings.
      void registration.slot.bindings
    } else {
      const scene: ThreeScene = registration.slot
      void scene.bindings
      // @ts-expect-error A shared scene does not have a view's DOM tracker.
      void registration.slot.tracked
    }
    // @ts-expect-error The wrapper preserves the handle's kind.
    registration.type = 'view'
    // @ts-expect-error The wrapper preserves the original handle.
    registration.slot = world
  }
  // @ts-expect-error Registrations are read-only live arrays.
  registrations.pop()
  // @ts-expect-error The coordinator owns the registry.
  dom.registrations = []
  // @ts-expect-error Registrations must be added through addView().
  views.push(views[0])
  // @ts-expect-error Registrations must be removed through destroy().
  scenes.pop()
  // @ts-expect-error Bindings must be removed through destroy().
  bindings.splice(0, 1)
  // @ts-expect-error Projector bindings are read-only too.
  projected.length = 0
  // @ts-expect-error The coordinator owns the registry.
  dom.views = []
  // @ts-expect-error The coordinator owns the registry.
  dom.scenes = []
  // @ts-expect-error The scene owns its bindings.
  world.bindings = []
  // @ts-expect-error The projector owns its bindings.
  projector.bindings = []
}

export function checkActivityTypes(view: ThreeView, world: ThreeScene): void {
  for (const handle of [view, world]) {
    const active: boolean = handle.active
    const off: () => void = handle.on('active', () => {})
    handle.once('inactive', () => {})
    handle.off('active')
    off()
    void active
    // @ts-expect-error Eligibility is owned by the coordinator.
    handle.active = true
    // @ts-expect-error Activity notifications have no payload.
    handle.on('active', (value: boolean) => void value)
    // @ts-expect-error Only activity transition events are exposed.
    handle.on('bounds', () => {})
  }
}

// Compile view registration and async warmup through the built public API.
export function checkViewTypes(
  dom: ThreeDOM,
  warmup: Warmup,
  element: HTMLElement,
  options: ThreeViewOptions
): ThreeView {
  const view: ThreeView = dom.addView(element, {
    ...options,
    clip: element,
    clipPadding: 0,
    scrollMargin: 0.5,
    onActive: () => {},
    onInactive: () => {},
    onFrame: (frame) => {
      const info: ThreeFrameInfo = frame
      const time: number = info.time
      const delta: number = info.delta
      void time
      void delta
      // @ts-expect-error Frame timing is supplied by the coordinator.
      info.delta = 1
    },
  })
  dom.update(1000)
  dom.update()
  // @ts-expect-error Frame timestamps are numeric milliseconds.
  dom.update('1000')
  view.clip?.setElement(null)
  view.clipPadding = 0.25
  view.scrollMargin = 0.25
  warmup.add({
    async warmup() {
      await dom.prepare()
    },
  })
  warmup.add({
    async warmup() {
      await dom.prepare()
      return () => view.destroy()
    },
  })
  // @ts-expect-error A preparation count is not a cleanup function.
  warmup.add({ warmup: () => dom.prepare() })
  // @ts-expect-error A view clipping window must be a DOM element, not a boolean.
  dom.addView(element, { ...options, clip: false })
  // @ts-expect-error Scroll margin is a viewport-height fraction, not a CSS string.
  dom.addView(element, { ...options, scrollMargin: '25vh' })
  return view
}

export function checkPipelineTypes(dom: ThreeDOM, element: HTMLElement, options: ThreeSceneOptions): ThreeScene {
  const scene = dom.addScene({
    ...options,
    onActive: () => {},
    onInactive: () => {},
    onFrame: ({ delta }) => {
      options.scene.rotation.y += delta
    },
  })
  const view = dom.addView(element, options)
  const pipeline: import('three/webgpu').RenderPipeline | undefined = view.pipeline ?? scene.pipeline
  // PostProcessing extends RenderPipeline and is accepted structurally.
  const acceptPostProcessing = (pipeline: import('three/webgpu').PostProcessing) =>
    dom.addScene({ ...options, pipeline })
  void pipeline
  void acceptPostProcessing
  return scene
}
