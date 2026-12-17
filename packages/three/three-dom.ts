import { Metri, type Tracking } from '@joycostudio/metri'
import {
  CanvasTarget,
  Color,
  PerspectiveCamera,
  type RenderPipeline,
  Scene,
  Vector2,
  Vector4,
  type WebGPURenderer,
} from 'three/webgpu'
import { createDynamicCanvas } from '../track/create-dynamic-canvas'
import type { DynamicCanvas, ViewportBounds } from '../track/dynamic-canvas'
import { TrackingContext } from '../track/tracking-context'
import { TrackedElement } from '../track/tracked-element'
import { ThreeProjector, type ThreeBinding, type ThreeTrackArgs } from './three-projector'
import { ThreeDOMOutput } from './three-dom-output'
import { RegistrationActivity, type ThreeActivity } from './three-activity'

/** Timing for a synchronous artistic tick. The object is reused; copy values to retain them. */
export interface ThreeFrameInfo {
  /** Absolute timestamp supplied to {@link ThreeDOM.update}, in milliseconds. */
  readonly time: number
  /** Seconds since this callback's last tick, clamped to [0, 0.1]; zero on first tick or reactivation. */
  readonly delta: number
}

/** Independent DOM view returned by {@link ThreeDOM.addView}; owns tracking, not scene assets. */
export interface ThreeView extends ThreeActivity {
  /** Host tracker; use setElement() to rebind or temporarily detach the view. */
  readonly tracked: TrackedElement
  /** Independent clipping window, or null for the full host rectangle. */
  readonly clip: TrackedElement | null
  /** Per-edge fraction of clip dimensions; finite and non-negative. The padded clip is clamped to the host. */
  clipPadding: number
  /**
   * Early-render margin above and below the viewport, as a fraction of viewport height.
   * `0.15` adds 15% on each side; `0` renders only while intersecting the viewport.
   * Changes take effect on the next advance/render. Must be finite and non-negative.
   * Preserves horizontal culling and explicit clipping. Larger margins increase GPU work
   * and automatically expand the shared WebGL canvas to fit the largest view margin.
   * Eligible views request absolute canvas positioning; fixed requests still win.
   * While fixed, scrolling content needs a new render to appear at its new position.
   * @default 0.15
   * @example
   * view.scrollMargin = 0.5 // Start rendering half a viewport before entry.
   */
  scrollMargin: number
  /**
   * Where this view stacks among the others on the WebGL2 fallback's shared canvas: higher draws
   * on top; equal values follow the hosts' document order, as the page stacks WebGPU's canvases
   * when no z-index separates them (hosts in separate shadow roots stack by tree, in the order
   * their trees first drew). Set it when your hosts' z-index disagrees with document order.
   * It never interleaves with the DOM (one canvas sits at one place in the page; see
   * {@link ThreeDOM.setContainer}) and native WebGPU, where each view has its own canvas inside
   * its host, ignores it. Finite; changes take effect on the next render.
   * @default 0
   */
  order: number
  /** Caller-owned scene drawn inside the host. May be shared by views using distinct cameras. */
  readonly scene: Scene
  /** Registration's camera; its aspect follows the host and is restored on destruction. */
  readonly camera: PerspectiveCamera
  /** Caller-owned effect graph, rendered by this coordinator. */
  readonly pipeline: RenderPipeline | undefined
  /** Present only on the native WebGPU path. */
  readonly canvas: HTMLCanvasElement | null
  /** Whether destroy() has been called, directly or through the coordinator. */
  readonly destroyed: boolean
  /**
   * Remove tracking, callbacks, and the local canvas, and restore camera/host state.
   * Safe to call repeatedly. Scene assets and the pipeline remain caller-owned.
   * Emits inactive if previously notified active; listener errors propagate after cleanup.
   */
  destroy(): void
}

/** Scene, camera, effects, and callbacks shared by view and shared-scene registrations. */
export interface ThreeSceneOptions {
  /** Caller-owned scene; addScene() permits only one shared registration per scene. */
  scene: Scene
  /** Caller-owned perspective camera; must be unique across this coordinator's registrations. */
  camera: PerspectiveCamera
  /** Same renderer; a separate pipeline/pass graph per registration. Remains caller-owned. */
  pipeline?: RenderPipeline
  /**
   * Early-render margin above and below the viewport, as a fraction of its height.
   * Defaults to `0.15` for both scenes and views; `0` uses the visible viewport.
   * Must be finite and non-negative. Does not expand horizontal visibility or explicit clips.
   * Can be changed later through the registration's `scrollMargin` property.
   * Margins can enlarge the shared canvas; canvas padding never enlarges this margin.
   */
  scrollMargin?: number
  /** Subscribe to the active transition, including scrollMargin. Same as handle.on('active', callback). */
  onActive?: () => void
  /** Subscribe to the inactive transition. Same as handle.on('inactive', callback). */
  onInactive?: () => void
  /**
   * Synchronous artistic tick invoked by {@link ThreeDOM.update}, after placement and before any draws.
   * Only one registration per Scene may own a callback. It ticks when any view
   * of that scene is active, or unconditionally while a shared-scene registration exists.
   * Removed with its owning registration. Never invoked by advance(), render(), or prepare().
   * The timing object is reused; copy its values to retain them. A thrown error skips
   * remaining ticks and drawing, resets tick clocks, and propagates to update()'s caller.
   */
  onFrame?: (frame: ThreeFrameInfo) => void
}

/** Options for an independent DOM view, including an optional clipping element. */
export interface ThreeViewOptions extends ThreeSceneOptions {
  /** Intersect with this element's rectangle without changing the camera or target size. */
  clip?: HTMLElement
  /** Override the coordinator's clip padding; finite and non-negative. Zero means exact clipping. */
  clipPadding?: number
  /** Stacking among views on the WebGL2 shared canvas; higher draws on top. See {@link ThreeView.order}. Default: 0. */
  order?: number
}

/** Shared-canvas registration returned by {@link ThreeDOM.addScene}, with DOM-to-object bindings. */
export interface ThreeScene extends ThreeActivity {
  /** Stable live array of bindings in registration order; readonly is enforced by TypeScript only. */
  readonly bindings: readonly ThreeBinding[]
  /** Viewport margin per vertical edge; finite and non-negative, default 0.15. See {@link ThreeSceneOptions.scrollMargin}. */
  scrollMargin: number
  /** Caller-owned scene drawn on the shared canvas, above independent views. */
  readonly scene: Scene
  /** Registration's camera; its aspect follows the shared canvas and is restored on destruction. */
  readonly camera: PerspectiveCamera
  /** Caller-owned effect graph, rendered by this coordinator. */
  readonly pipeline: RenderPipeline | undefined
  /** Whether destroy() has been called, directly or through the coordinator. */
  readonly destroyed: boolean
  /**
   * Track a projected quad, or bind a direct child of this scene.
   * For a supplied object, projection owns its position, scale, and visibility;
   * animate a descendant instead. Use ClippingGroup or opt out with clip:false.
   * @param element - DOM placeholder whose cached bounds position the object.
   * @param args - Optional depth settings, or an object and its fill/depth/clipping settings.
   * @returns A binding whose destroy() releases tracking and restores the object's state.
   * @throws If the registration is destroyed, preparation is running, or the binding is invalid.
   */
  track(element: HTMLElement, ...args: ThreeTrackArgs): ThreeBinding
  /**
   * Release bindings and callbacks and restore borrowed camera/object state.
   * Safe to call repeatedly. Scene assets and the pipeline remain caller-owned.
   * Emits inactive if previously notified active; listener errors propagate after cleanup.
   */
  destroy(): void
}

/** A view or shared scene with its original handle; narrow by type for kind-specific fields. */
export type ThreeRegistration =
  | { readonly type: 'view'; readonly slot: ThreeView }
  | { readonly type: 'scene'; readonly slot: ThreeScene }

const owners = new WeakSet<WebGPURenderer>()

interface ViewPass {
  view: ThreeView
  activity: RegistrationActivity
  target: CanvasTarget | null
  needsClear: boolean
  viewport: Vector4
  scissor: Vector4
  /** Rank of the host's tree (document or shadow root) on the shared canvas; set before each sort. */
  treeRank: number
}

interface ScenePass {
  scene: ThreeScene
  projector: ThreeProjector
  activity: RegistrationActivity
}

interface FrameTick {
  owner: ThreeView | ThreeScene
  callback: NonNullable<ThreeSceneOptions['onFrame']>
  info: { time: number; delta: number }
  previousTime: number | null
  eligible: boolean
}

/** Caller-owned resources and rendering limits for {@link ThreeDOM}. */
export interface ThreeDOMOptions {
  /** Initialized renderer; Inspector's backend override must run before init(). */
  renderer: WebGPURenderer
  /** Optional custom measurement client; otherwise PortalGL manages one automatically. */
  metri?: Metri
  /** Element the shared canvas goes in, as its first child; see {@link ThreeDOM.setContainer}. */
  container: HTMLElement
  /** Maximum device pixel ratio; positive and finite. Default: 2. */
  maxPixelRatio?: number
  /** Default per-edge view clip padding. Finite and non-negative; default: 0.25. */
  clipPadding?: number
}

function checkedClipPadding(value: number): number {
  if (!Number.isFinite(value) || value < 0) throw new RangeError('Clip padding must be finite and non-negative.')
  return value
}

/** Styles that make a box contain fixed descendants too (as Metri's viewport anchoring reads them). */
function containsFixed(style: CSSStyleDeclaration): boolean {
  const set = (value: string | undefined) => !!value && value !== 'none' && value !== 'normal'
  return (
    set(style.transform) ||
    set(style.translate) ||
    set(style.rotate) ||
    set(style.scale) ||
    set(style.perspective) ||
    set(style.filter) ||
    set(style.backdropFilter) ||
    /paint|layout|strict|content/.test(style.contain) ||
    /transform|translate|rotate|scale|perspective|filter/.test(style.willChange) ||
    set(style.containerType) ||
    style.contentVisibility === 'auto'
  )
}

/**
 * How the shared canvas can follow the page from `container`, where it is placed from its
 * containing block. 'absolute': that block is the document, or a box at the document's origin
 * that scrolls with it and spans the viewport's width, with nothing from it up clipping inside the
 * page, so the canvas can scroll with the page. 'fixed': anywhere else it stays fixed to the viewport. 'unsupported': a transformed,
 * filtered or contained ancestor places even a fixed canvas from its own box.
 */
function canvasPlacement(container: HTMLElement, watch: HTMLElement[] = []): 'absolute' | 'fixed' | 'unsupported' {
  let block: HTMLElement | null = null
  // A sticky or fixed box anywhere above moves against the document, carrying its descendants.
  let pinned = false
  // Overflow on the containing box or any box above it clips the canvas as it translates with the page
  // (not <body>: its overflow goes to the viewport).
  const clips: HTMLElement[] = []
  for (let element: HTMLElement | null = container; element; element = element.parentElement) {
    if (element === document.documentElement) break
    const style = getComputedStyle(element)
    if (style.display === 'contents') continue
    if (containsFixed(style)) return 'unsupported'
    if (style.position === 'sticky' || style.position === 'fixed') pinned = true
    if (!block && style.position !== 'static') block = element
    if (block && element !== document.body && (style.overflowX !== 'visible' || style.overflowY !== 'visible'))
      clips.push(element)
  }
  if (pinned) return 'fixed'
  if (!block) return 'absolute'
  // From here the answer depends on sizes: the page's, the clipping boxes' and the block's.
  watch.push(document.documentElement, block, ...clips)
  // A clip covering the whole page (the usual guard against the oversized canvas lengthening it) only
  // trims the canvas's overscan past the page's ends; a smaller one cuts the canvas inside the page.
  if (!clips.every(coversPage)) return 'fixed'
  const rect = block.getBoundingClientRect()
  const left = rect.left + block.clientLeft + window.scrollX
  const top = rect.top + block.clientTop + window.scrollY
  const atOrigin = Math.abs(left) < 0.5 && Math.abs(top) < 0.5
  return atOrigin && block.clientWidth >= document.documentElement.clientWidth ? 'absolute' : 'fixed'
}

/** Whether a box covers the whole scrollable page: from the document's origin to its full width and height. */
function coversPage(box: HTMLElement): boolean {
  const rect = box.getBoundingClientRect()
  const page = document.documentElement
  return (
    rect.left + window.scrollX <= 0.5 &&
    rect.top + window.scrollY <= 0.5 &&
    rect.right + window.scrollX >= page.clientWidth - 0.5 &&
    rect.bottom + window.scrollY >= page.scrollHeight - 0.5
  )
}

/**
 * Shared-canvas draw order: by order, then by the hosts' trees, then by document order within a tree.
 * Separate trees (shadow roots) have no document order between them, so each tree keeps the rank it
 * got when one of its hosts first drew: one total order, whichever views draw this frame.
 */
function byStacking(a: ViewPass, b: ViewPass): number {
  const order = a.view.order - b.view.order || a.treeRank - b.treeRank
  if (order) return order
  const first = a.view.tracked.el
  const second = b.view.tracked.el
  if (!first || !second || first === second) return 0
  return first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1
}

function checkedOrder(value: number): number {
  if (!Number.isFinite(value)) throw new RangeError('Order must be finite.')
  return value
}

function checkedScrollMargin(value: number): number {
  if (!Number.isFinite(value) || value < 0) throw new RangeError('Scroll margin must be finite and non-negative.')
  return value
}

// Three calls this after its automatic matrix-update stage, before object callbacks
// and nested renders. Restore immediately so those renders keep normal semantics.
function restoreAutomaticMatrices(this: Scene): void {
  this.matrixWorldAutoUpdate = true
  this.onBeforeRender = Scene.prototype.onBeforeRender
}

/**
 * Coordinates independent DOM views and shared scenes through one renderer and application loop.
 * Call update() for placement, registered animation, and rendering in one step, or use
 * advance(), application animation, then render(). Scheduling and resource disposal remain caller-owned.
 */
export class ThreeDOM {
  /** Native WebGPU uses per-view canvases; the WebGL2 backend uses one shared canvas. */
  readonly mode: 'multi-canvas' | 'shared-canvas'
  private _sharedCanvas: DynamicCanvas | null = null
  private _container: HTMLElement
  /** A container set since the last frame boundary, applied by advance(). */
  private pendingContainer: HTMLElement | null = null
  /** This coordinator's own mode request on the shared canvas, for its container. */
  private readonly containerRequest = {}
  private offContainerRefresh: (() => void) | null = null
  /** Boxes whose size decides the placement, tracked to place the canvas again when one resizes. */
  private readonly placementWatch = new Map<HTMLElement, { tracking: Tracking; width: number; height: number }>()
  private warnedContainer: HTMLElement | null = null
  private readonly tracking: TrackingContext | null = null
  private readonly renderer: WebGPURenderer
  private readonly metri: Metri
  private readonly ownsMetri: boolean
  private readonly initialTarget: CanvasTarget
  private readonly initialParent: Node | null
  private readonly initialSibling: ChildNode | null
  private readonly initialStyle: string | null
  private readonly initialViewport = new Vector4()
  private readonly initialScissor = new Vector4()
  private readonly initialScissorTest: boolean
  private readonly initialSize = new Vector2()
  private readonly initialPixelRatio: number
  private readonly maxPixelRatio: number
  private readonly defaultClipPadding: number
  private readonly registrationEntries = new Map<ThreeRegistration, ViewPass | ScenePass>()
  private readonly registrationList: ThreeRegistration[] = []
  private readonly viewList: ThreeView[] = []
  private readonly sceneList: ThreeScene[] = []
  private readonly viewPasses: ViewPass[] = []
  private readonly treeRanks = new WeakMap<Node, number>()
  private nextTreeRank = 0
  private readonly scenePasses: ScenePass[] = []
  private readonly clearPasses: ViewPass[] = []
  private readonly activityChanges: RegistrationActivity[] = []
  private readonly frameCallbacks = new Map<Scene, FrameTick>()
  private readonly frameTicks: FrameTick[] = []
  private framing = false
  private readonly pipelines = new Set<RenderPipeline>()
  private readonly outputs = new Map<ThreeView | ThreeScene, ThreeDOMOutput>()
  private preparing = false
  private rendering = false
  private readonly pendingViews = new Set<ThreeView>()
  private readonly pendingReleases: Array<() => void> = []
  private readonly clearColor = new Color()
  private readonly size = new Vector2()
  private readonly renderViewport = new Vector4()
  private readonly renderScissor = new Vector4()
  private readonly renderArea = { left: 0, top: 0, width: 0, height: 0 }
  private readonly clearScene = new Scene()
  private readonly clearCamera = new PerspectiveCamera()
  private sharedNeedsClear = true
  private destroyed = false

  /**
   * Borrow an initialized renderer and manage measurements without starting an animation loop.
   * Only one live coordinator may own a renderer; destroy it before creating a replacement.
   * @param options - Renderer, canvas container, and rendering limits.
   * @throws {Error} If the renderer is uninitialized or already has a live coordinator.
   * @throws {RangeError} If maxPixelRatio is not positive and finite, or clipPadding is negative or non-finite.
   */
  constructor({ renderer, metri, container, maxPixelRatio = 2, clipPadding = 0.25 }: ThreeDOMOptions) {
    if (!renderer.hasInitialized()) throw new Error('Await renderer.init() before creating ThreeDOM.')
    if (!Number.isFinite(maxPixelRatio) || maxPixelRatio <= 0)
      throw new RangeError('maxPixelRatio must be positive and finite.')
    if (owners.has(renderer)) throw new Error('This renderer already has a live ThreeDOM coordinator.')
    this.defaultClipPadding = checkedClipPadding(clipPadding)
    this.clearScene.name = 'Shared canvas clear'
    this._container = container
    this.renderer = renderer
    this.ownsMetri = !metri
    this.metri = metri ?? new Metri()
    this.maxPixelRatio = maxPixelRatio
    this.mode = 'isWebGPUBackend' in renderer.backend ? 'multi-canvas' : 'shared-canvas'
    this.initialTarget = renderer.getCanvasTarget()
    const canvas = renderer.domElement
    this.initialParent = canvas.parentNode
    this.initialSibling = canvas.nextSibling
    this.initialStyle = canvas.getAttribute('style')
    this.initialScissorTest = renderer.getScissorTest()
    renderer.getViewport(this.initialViewport)
    renderer.getScissor(this.initialScissor)
    renderer.getSize(this.initialSize)
    this.initialPixelRatio = renderer.getPixelRatio()
    try {
      if (this.ownsMetri) this.metri.init()
      this.tracking = this.mode === 'multi-canvas' ? new TrackingContext(this.metri) : null
      if (this.mode === 'shared-canvas') this.ensureSharedCanvas()
      owners.add(renderer)
    } catch (error) {
      this.destroy()
      throw error
    }
  }

  /**
   * Register an independent scene and camera inside one DOM element, such as a product card.
   * The host's content box defines the viewport and camera aspect; use a borderless,
   * padding-free host. Each registration needs its own camera.
   *
   * Normal rendering skips views outside the viewport plus `scrollMargin` (default: 0.15
   * viewport heights above/below), or with an empty clip. `clip` optionally restricts
   * the visible region without changing camera framing.
   *
   * If multiple DOM elements should position objects in one shared 3D world, use
   * {@link ThreeDOM.addScene | addScene} and its returned `track()` method instead.
   *
   * Registration does not start a render loop; call `update()` or `advance()` / `render()` from yours.
   * Call the returned view's `destroy()` to unregister; scene assets remain caller-owned.
   * @param element - Borderless, padding-free host not already owned by another view in this coordinator.
   * @param options - Scene, distinct camera, optional effects, clipping, and callbacks.
   * @returns The view handle, including its host tracker and activity state.
   * @throws If destroyed, preparing, or a host, camera, pipeline, or animation-owner constraint is violated.
   * @throws {RangeError} If clipPadding or scrollMargin is negative or non-finite, or order is non-finite.
   * @example
   * const view = dom.addView(cardElement, { scene, camera, scrollMargin: 0.15 })
   * @see {@link ThreeDOM.addScene}
   */
  addView(
    element: HTMLElement,
    {
      scene,
      camera,
      pipeline,
      clip: clipElement,
      clipPadding = this.defaultClipPadding,
      scrollMargin = 0.15,
      order = 0,
      onActive,
      onInactive,
      onFrame,
    }: ThreeViewOptions
  ): ThreeView {
    this.assertCameraAvailable(camera)
    this.assertPipelineAvailable(pipeline)
    this.assertFrameAvailable(scene, onFrame)
    clipPadding = checkedClipPadding(clipPadding)
    scrollMargin = checkedScrollMargin(scrollMargin)
    order = checkedOrder(order)
    const tracked: TrackedElement = new TrackedElement({
      source: this.tracking ?? this.sharedCanvas!,
      metri: this.metri,
      validateElement: (next) => {
        for (const view of this.views) {
          if (view.tracked !== tracked && view.tracked.el === next) throw new Error('A view already uses this element.')
        }
      },
    })
    tracked.setElement(element)
    const clip = clipElement
      ? new TrackedElement({ source: this.tracking ?? this.sharedCanvas!, metri: this.metri, element: clipElement })
      : null
    const canvas = this.tracking ? document.createElement('canvas') : null
    const target = canvas ? new CanvasTarget(canvas) : null
    let host: HTMLElement | null = null
    let position = ''
    let priority = ''
    let positionChanged = false
    const setHost = (next: HTMLElement | null) => {
      if (!canvas || host === next) return
      if (host && positionChanged) host.style.setProperty('position', position, priority)
      canvas.remove()
      host = next
      if (!host) return
      position = host.style.getPropertyValue('position')
      priority = host.style.getPropertyPriority('position')
      positionChanged = getComputedStyle(host).position === 'static'
      if (positionChanged) host.style.position = 'relative'
      host.append(canvas)
    }
    const aspect = camera.aspect
    if (canvas) {
      Object.assign(canvas.style, {
        position: 'absolute',
        inset: '0',
        width: '100%',
        height: '100%',
        display: 'block',
        pointerEvents: 'none',
      })
      canvas.setAttribute('aria-hidden', 'true')
      setHost(element)
    }
    let destroyed = false
    const activity = new RegistrationActivity()
    if (onActive) activity.on('active', onActive)
    if (onInactive) activity.on('inactive', onInactive)
    const view: ThreeView = {
      get active() {
        return activity.active
      },
      on: activity.on.bind(activity),
      once: activity.once.bind(activity),
      off: activity.off.bind(activity),
      tracked,
      clip,
      get clipPadding() {
        return clipPadding
      },
      set clipPadding(value) {
        clipPadding = checkedClipPadding(value)
      },
      get scrollMargin() {
        return scrollMargin
      },
      set scrollMargin(value) {
        scrollMargin = checkedScrollMargin(value)
      },
      get order() {
        return order
      },
      set order(value) {
        order = checkedOrder(value)
      },
      scene,
      camera,
      pipeline,
      canvas,
      get destroyed() {
        return destroyed
      },
      destroy: () => {
        if (destroyed) return
        destroyed = true
        offTracked()
        this.unregister(registration)
        this.pendingViews.delete(view)
        tracked.destroy()
        clip?.destroy()
        setHost(null)
        if (pipeline) this.pipelines.delete(pipeline)
        this.release(() => {
          this.outputs.get(view)?.dispose()
          this.outputs.delete(view)
          if (target && this.renderer.getCanvasTarget() === target) this.renderer.setCanvasTarget(this.initialTarget)
          target?.dispose()
          camera.aspect = aspect
          camera.updateProjectionMatrix()
        })
        activity.destroy()
      },
    }
    const offTracked = tracked.on('update', () => {
      if (tracked.destroyed) view.destroy()
      else setHost(tracked.el)
    })
    if (pipeline) this.pipelines.add(pipeline)
    const registration = Object.freeze({ type: 'view' as const, slot: view })
    this.register(
      registration,
      {
        view,
        activity,
        target,
        needsClear: false,
        viewport: new Vector4(),
        scissor: new Vector4(),
        treeRank: 0,
      },
      onFrame
    )
    return view
  }

  /** Stable live array of views in registration order; readonly is enforced by TypeScript only. */
  get views(): readonly ThreeView[] {
    return this.viewList
  }

  /** Stable live array of shared scenes in registration order; readonly is enforced by TypeScript only. */
  get scenes(): readonly ThreeScene[] {
    return this.sceneList
  }

  /** Stable live array in combined registration order, not draw order; readonly is TypeScript-only. */
  get registrations(): readonly ThreeRegistration[] {
    return this.registrationList
  }

  /** Keep the public array projections in sync with the authoritative registry. */
  private register(
    registration: ThreeRegistration,
    pass: ViewPass | ScenePass,
    onFrame?: ThreeSceneOptions['onFrame']
  ): void {
    this.registrationEntries.set(registration, pass)
    this.registrationList.push(registration)
    if (registration.type === 'view') this.viewList.push(registration.slot)
    else this.sceneList.push(registration.slot)
    if (onFrame) {
      this.frameCallbacks.set(registration.slot.scene, {
        owner: registration.slot,
        callback: onFrame,
        info: { time: 0, delta: 0 },
        previousTime: null,
        eligible: false,
      })
    }
  }

  private unregister(registration: ThreeRegistration): void {
    if (this.frameCallbacks.get(registration.slot.scene)?.owner === registration.slot) {
      this.frameCallbacks.delete(registration.slot.scene)
    }
    this.registrationEntries.delete(registration)
    this.registrationList.splice(this.registrationList.indexOf(registration), 1)
    if (registration.type === 'view') this.viewList.splice(this.viewList.indexOf(registration.slot), 1)
    else this.sceneList.splice(this.sceneList.indexOf(registration.slot), 1)
  }

  /** Null until a shared canvas is needed on native WebGPU. Do not attach another projector. */
  get sharedCanvas(): DynamicCanvas | null {
    return this._sharedCanvas
  }

  /** Element the shared canvas goes in, as its first child. See {@link ThreeDOM.setContainer}. */
  get container(): HTMLElement {
    return this.pendingContainer ?? this._container
  }

  /**
   * Move the shared canvas into another element, as its first child: the WebGL2 fallback's one
   * canvas for every view, and native WebGPU's for shared scenes (check `mode` to move only the
   * fallback's). Its place in the page decides which layers it paints over and under, so put it in
   * the layer its views belong to, such as a section with its own z-index or a modal. From a
   * container that can't scroll it with the page (positioned away from the document's origin,
   * sticky or fixed, clipped by a box smaller than the page, or narrower than the viewport) PortalGL keeps it fixed to the
   * viewport, so it follows the scroll on the next frame. PortalGL gives the canvas `z-index: 1`
   * only if it has none when created; style `renderer.domElement` to change it. The move lands at
   * the next frame boundary (`advance()` or `update()`), together with the canvas's new position.
   * @param element - The new container; a transformed, filtered or contained ancestor isn't supported.
   * @throws If the coordinator has been destroyed.
   * @example
   * if (dom.mode === 'shared-canvas') dom.setContainer(document.querySelector('#hero')!)
   */
  setContainer(element: HTMLElement): void {
    if (this.destroyed) throw new Error('ThreeDOM has been destroyed.')
    if (!this._sharedCanvas) {
      this._container = element
      return
    }
    this.pendingContainer = element === this._container ? null : element
  }

  /** Apply a container set since the last frame boundary. */
  private moveSharedCanvas(): void {
    const element = this.pendingContainer
    if (!element || !this._sharedCanvas) return
    this.pendingContainer = null
    this._container = element
    const canvas = this.initialTarget.domElement as HTMLCanvasElement
    if (element.firstChild !== canvas) element.prepend(canvas)
    this.placeSharedCanvas()
    this.sharedNeedsClear = true
  }

  private ensureSharedCanvas(): DynamicCanvas {
    if (!this._sharedCanvas) {
      const canvas = this.initialTarget.domElement as HTMLCanvasElement
      const shared = createDynamicCanvas({ metri: this.metri, canvas })
      this._sharedCanvas = shared
      Object.assign(canvas.style, { width: '100%', display: 'block', pointerEvents: 'none' })
      if (!canvas.style.zIndex) canvas.style.zIndex = '1'
      this._container.prepend(canvas)
      this.placeSharedCanvas()
      // A viewport resize can change what the container allows (padding changes can't).
      let { width, height } = shared.geometry.viewport
      this.offContainerRefresh = shared.on('geometry', ({ viewport }) => {
        if (viewport.width === width && viewport.height === height) return
        ;({ width, height } = viewport)
        this.placeSharedCanvas()
      })
    }
    return this._sharedCanvas
  }

  /** Scroll the shared canvas with the page only where its container allows it. */
  private placeSharedCanvas(): void {
    const watch: HTMLElement[] = []
    const placement = canvasPlacement(this._container, watch)
    this.watchPlacement(watch)
    if (placement === 'unsupported' && this.warnedContainer !== this._container) {
      this.warnedContainer = this._container
      console.warn(
        'PortalGL: the shared canvas container has a transformed, filtered or contained ancestor, which places it from that box. Move it with setContainer().'
      )
    }
    this._sharedCanvas?.requestMode(this.containerRequest, placement === 'absolute' ? null : 'fixed')
  }

  /**
   * Track the boxes a placement read, so content loading below a page-wide clip (or anything else
   * resizing them) places the canvas again. Resize observers deliver these: no per-frame layout reads.
   */
  private watchPlacement(elements: readonly HTMLElement[]): void {
    for (const [element, watched] of this.placementWatch) {
      if (elements.includes(element)) continue
      watched.tracking.dispose()
      this.placementWatch.delete(element)
    }
    for (const element of elements) {
      if (this.placementWatch.has(element)) continue
      // Sizes as this placement saw them (layout is fresh), so the first delivery only counts if it differs.
      const { width, height } = element.getBoundingClientRect()
      const watched = { tracking: null as unknown as Tracking, width, height }
      watched.tracking = this.metri.track(element, (bounds) => {
        if (Math.abs(bounds.width - watched.width) < 0.5 && Math.abs(bounds.height - watched.height) < 0.5) return
        watched.width = bounds.width
        watched.height = bounds.height
        if (!this.destroyed) this.placeSharedCanvas()
      })
      this.placementWatch.set(element, watched)
    }
  }

  private assertCameraAvailable(camera: PerspectiveCamera): void {
    if (this.destroyed) throw new Error('ThreeDOM has been destroyed.')
    if (this.preparing) throw new Error('Await prepare() before adding views or shared scenes.')
    for (const { slot } of this.registrationEntries.keys()) {
      if (slot.camera === camera) throw new Error('Each view or shared scene needs its own camera.')
    }
  }

  /**
   * Register a scene and camera on the shared canvas for a common 3D world or page overlay.
   * Use the returned `track(element, object)` to position multiple scene objects from DOM
   * elements. Tracked objects must be direct children of the scene; for per-object clipping,
   * use a ClippingGroup, or pass `clip: false` to track without clipping.
   *
   * Shared scenes skip rendering when none of their content can reach the viewport plus
   * `scrollMargin` (default: 0.15). Backgrounds, pipelines and custom scene hooks stay eligible.
   * Scenes render above views, in registration order, with independent depth.
   * If you need a scene framed inside one DOM element with automatic visibility culling,
   * use {@link ThreeDOM.addView | addView} instead.
   *
   * Each registration needs its own camera; native WebGPU requires an `alpha: true` renderer.
   * Registration does not start a render loop; call `update()` or `advance()` / `render()` from yours.
   * Call the returned handle's `destroy()` to unregister; scene assets remain caller-owned.
   * @param options - Scene, distinct camera, optional effects, visibility margin, and callbacks.
   * @returns The shared-scene handle used to bind DOM elements to scene objects.
   * @throws If destroyed, preparing, or a scene, camera, pipeline, animation-owner, or renderer-alpha constraint is violated.
   * @throws {RangeError} If scrollMargin is negative or non-finite.
   * @example
   * scene.add(mesh)
   * const shared = dom.addScene({ scene, camera })
   * shared.track(element, mesh, { clip: false })
   * @see {@link ThreeDOM.addView}
   */
  addScene({
    scene,
    camera,
    pipeline,
    scrollMargin = 0.15,
    onActive,
    onInactive,
    onFrame,
  }: ThreeSceneOptions): ThreeScene {
    scrollMargin = checkedScrollMargin(scrollMargin)
    this.assertCameraAvailable(camera)
    this.assertPipelineAvailable(pipeline)
    this.assertFrameAvailable(scene, onFrame)
    for (const entry of this.scenes) {
      if (entry.scene === scene) throw new Error('This shared scene is already registered.')
    }
    if (this.mode === 'multi-canvas' && !this.renderer.alpha)
      throw new Error('Shared scenes on native WebGPU require a renderer with alpha:true.')
    const shared = this.ensureSharedCanvas()
    const projector = new ThreeProjector({ renderer: this.renderer, camera })
    // Bind the owned canvas explicitly: the application may have another target active.
    projector.attach(shared, { bindCanvas: false })
    const aspect = camera.aspect
    let destroyed = false
    const activity = new RegistrationActivity()
    if (onActive) activity.on('active', onActive)
    if (onInactive) activity.on('inactive', onInactive)
    const entry: ThreeScene = {
      get active() {
        return activity.active
      },
      on: activity.on.bind(activity),
      once: activity.once.bind(activity),
      off: activity.off.bind(activity),
      get bindings() {
        return projector.bindings
      },
      get scrollMargin() {
        return scrollMargin
      },
      set scrollMargin(value) {
        scrollMargin = checkedScrollMargin(value)
      },
      scene,
      camera,
      pipeline,
      get destroyed() {
        return destroyed
      },
      track: (element, ...args) => {
        if (destroyed) throw new Error('This shared scene has been destroyed.')
        if (this.preparing) throw new Error('Await prepare() before adding bindings.')
        if (args[0] && 'isObject3D' in args[0] && args[0].parent !== scene)
          throw new Error('Tracked objects must be direct children of their shared scene.')
        const tracked = new TrackedElement({ source: shared, metri: this.metri, element })
        try {
          const binding = projector.bind(tracked, ...args)
          const bindQuad = binding.bindQuad
          binding.bindQuad = (mesh) => {
            if (this.preparing) throw new Error('Await prepare() before adding bindings.')
            if (mesh.parent !== scene) throw new Error('Quad meshes must be direct children of their shared scene.')
            return bindQuad(mesh)
          }
          return binding
        } catch (error) {
          tracked.destroy()
          throw error
        }
      },
      destroy: () => {
        if (destroyed) return
        destroyed = true
        this.unregister(registration)
        this.sharedNeedsClear = true
        if (pipeline) this.pipelines.delete(pipeline)
        this.release(() => {
          this.outputs.get(entry)?.dispose()
          this.outputs.delete(entry)
          projector.destroy()
          camera.aspect = aspect
          camera.updateProjectionMatrix()
        })
        activity.destroy()
      },
    }
    if (pipeline) this.pipelines.add(pipeline)
    const registration = Object.freeze({ type: 'scene' as const, slot: entry })
    this.register(registration, { scene: entry, projector, activity }, onFrame)
    this.sharedNeedsClear = true
    return entry
  }

  /**
   * Update placement, run artistic ticks in owner registration order, then render.
   * All ticks finish before any draw. The application owns scheduling and hidden-tab policy.
   * Nested calls and calls during preparation/rendering or after destruction are ignored. A tick error
   * aborts the frame before drawing and resets tick clocks; the next frame may retry.
   * Rendering and activity-listener errors propagate without resetting completed tick clocks.
   * Do not also call render() for this frame: update() already draws.
   * @param time - Finite absolute timestamp in milliseconds, not a delta; defaults to performance.now().
   * @throws {RangeError} If time is non-finite and the call is not ignored.
   * @example
   * renderer.setAnimationLoop((time) => {
   *   dom.update(time)
   * })
   * @see {@link ThreeDOM.advance} for manual animation between placement and rendering.
   */
  update(time = performance.now()): void {
    if (this.destroyed || this.preparing || this.rendering || this.framing) return
    if (!Number.isFinite(time)) throw new RangeError('Frame time must be finite milliseconds.')
    this.framing = true
    try {
      this.advance(time)
      for (const tick of this.frameCallbacks.values()) tick.eligible = false
      for (const { type, slot } of this.registrationEntries.keys()) {
        const tick = this.frameCallbacks.get(slot.scene)
        if (tick && (type === 'scene' || slot.active)) tick.eligible = true
      }
      // Snapshot eligibility and timing before callbacks can change other registrations.
      for (const tick of this.frameCallbacks.values()) {
        if (!tick.eligible) {
          tick.previousTime = null
          continue
        }
        tick.info.time = time
        tick.info.delta = tick.previousTime === null ? 0 : Math.min(0.1, Math.max(0, time - tick.previousTime) / 1000)
        tick.previousTime = time
        this.frameTicks.push(tick)
      }
      for (const tick of this.frameTicks) {
        if (this.destroyed) break
        if (!tick.owner.destroyed) tick.callback(tick.info)
      }
    } catch (error) {
      for (const tick of this.frameCallbacks.values()) tick.previousTime = null
      throw error
    } finally {
      this.frameTicks.length = 0
      this.framing = false
    }
    // Drawing and activity notification errors must not reset completed tick clocks.
    this.render()
  }

  private assertFrameAvailable(scene: Scene, onFrame: ThreeSceneOptions['onFrame']): void {
    if (onFrame && this.frameCallbacks.has(scene)) {
      throw new Error('This scene already has an onFrame owner. Register its animation only once.')
    }
  }

  /**
   * Synchronize tracking, canvas placement, shared-object projection, and DOM-view activity.
   * Call before application animation, then render() to draw the updated scene.
   * Never invokes onFrame, renders, emits activity transitions, or schedules another frame.
   * Activity refresh is suppressed during preparation/rendering; calls after destruction are ignored.
   * @param time - Absolute timestamp in milliseconds, not a delta; defaults to performance.now().
   * Used by the shared canvas for scroll prediction.
   * @example
   * dom.advance(time)
   * mesh.rotation.y = time * 0.001
   * dom.render()
   * @see {@link ThreeDOM.update} to run registered onFrame callbacks and render in one call.
   */
  advance(time = performance.now()): void {
    if (this.destroyed) return
    this.metri.update()
    this.syncCanvasPadding()
    this.moveSharedCanvas()
    this.tracking?.update()
    this.sharedCanvas?.update(time)
    if (this.sharedCanvas) {
      const { width, height } = this.sharedCanvas.geometry.canvas
      for (const pass of this.registrationEntries.values()) {
        if (!('scene' in pass)) continue
        const { scene: entry, projector } = pass
        if (width > 0 && height > 0 && entry.camera.aspect !== width / height) {
          entry.camera.aspect = width / height
          entry.camera.updateProjectionMatrix()
        }
        projector.updateProjection(this.sharedCanvas.geometry)
      }
    }
    // Preparation and render callbacks must not change the activity of an in-progress frame.
    if (!this.preparing && !this.rendering) {
      this.resolvePasses(this.sharedCanvas?.geometry.viewport ?? this.metri.windowSize, false)
    }
  }

  /** Apply margins at a frame boundary so render callbacks cannot move a planned canvas. */
  private syncCanvasPadding(): boolean {
    const shared = this.sharedCanvas
    if (!shared) return false
    let margin = 0
    for (const { type, slot } of this.registrationEntries.keys()) {
      if (type === 'scene' || this.mode === 'shared-canvas') margin = Math.max(margin, slot.scrollMargin)
    }
    const previous = shared.padding
    shared.requestPadding(this, margin)
    return shared.padding !== previous
  }

  /**
   * Draw every sized view in one batch, including offscreen/clipped views.
   * Awaits measurements, then initializes resources through direct rendering
   * without compilation awaits or yields between views. Call before the loop;
   * keep assets and the renderer alive until this settles.
   * Returns the number prepared; unbound/zero-size hosts are skipped. Run again
   * after adding assets/views or changing layout/DPR. Existing visibility is kept.
   * Only independent views are prepared/count toward the result; shared scenes
   * participate in the final normal frame, not exhaustive resource discovery.
   * Never invokes onFrame. Pause the application loop until the promise settles.
   * Cancellation is checked while awaiting measurements and between draws; it does not undo completed draws.
   * After a failed batch, retry preparation or destroy the affected views before resuming.
   * @param options - Optional cancellation settings.
   * @param options.signal - Abort signal; cancellation rejects with its reason.
   * @returns The number of independent views prepared, excluding unbound or zero-size hosts.
   * @throws Rejects if destroyed, already preparing, or called from onFrame; also rejects on
   * cancellation, destruction during preparation, measurement/render failures, or activity-listener errors.
   */
  async prepare({ signal }: { signal?: AbortSignal } = {}): Promise<number> {
    if (this.destroyed) throw new Error('ThreeDOM has been destroyed.')
    if (this.framing) throw new Error('Cannot prepare views during an artistic tick.')
    if (this.preparing) throw new Error('View preparation is already running.')
    signal?.throwIfAborted()
    this.preparing = true
    for (const view of this.views) this.pendingViews.add(view)
    const renderer = this.renderer
    const previousTarget = renderer.getCanvasTarget()
    const previousRenderTarget = renderer.getRenderTarget()
    const previousOutputTarget = renderer.getOutputRenderTarget()
    const previousCubeFace = renderer.getActiveCubeFace()
    const previousMipmapLevel = renderer.getActiveMipmapLevel()
    const clearColor = renderer.getClearColor(new Color())
    const clearAlpha = renderer.getClearAlpha()
    const viewport = this.initialTarget.getViewport(new Vector4())
    const scissor = this.initialTarget.getScissor(new Vector4())
    const scissorTest = this.initialTarget.getScissorTest()
    const clear = [renderer.autoClear, renderer.autoClearColor, renderer.autoClearDepth, renderer.autoClearStencil]
    const canvases = this.views.flatMap((view) => (view.canvas ? [view.canvas] : []))
    if (this.sharedCanvas) canvases.push(this.initialTarget.domElement as HTMLCanvasElement)
    const visibility = canvases.map((canvas) => ({
      canvas,
      value: canvas.style.getPropertyValue('visibility'),
      priority: canvas.style.getPropertyPriority('visibility'),
    }))
    const check = () => {
      signal?.throwIfAborted()
      if (this.destroyed) throw new DOMException('View preparation was destroyed.', 'AbortError')
    }
    let prepared = 0
    try {
      for (const canvas of canvases) canvas.style.setProperty('visibility', 'hidden', 'important')
      // Flush one batch even with Metri's autoUpdate disabled. Include the shared
      // viewport ruler so preparation also works immediately after registration.
      const elements = this.views.flatMap((view) =>
        [view.tracked.el, view.clip?.el].filter((el): el is HTMLElement => !!el)
      )
      const measured = this.metri.measure([window, this.sharedCanvas?.viewportElement ?? window, ...elements], {
        signal,
      })
      this.metri.update()
      await measured
      check()
      this.advance()
      const pixelRatio = Math.min(window.devicePixelRatio, this.maxPixelRatio)
      renderer.setRenderTarget(null)
      renderer.setOutputRenderTarget(null)
      renderer.autoClear = renderer.autoClearColor = renderer.autoClearDepth = renderer.autoClearStencil = true
      if (this.sharedCanvas) {
        const { width, height } = this.sharedCanvas.geometry.canvas
        this.resize(this.initialTarget, width, height, pixelRatio)
      }
      for (const entry of this.registrationEntries.values()) {
        if (!('view' in entry)) continue
        const { view, target } = entry
        check()
        const rect = view.tracked.rect
        if (!rect || rect.width <= 0 || rect.height <= 0) continue
        renderer.setCanvasTarget(target ?? this.initialTarget)
        if (target) this.resize(target, rect.width, rect.height, pixelRatio)
        view.camera.aspect = rect.width / rect.height
        view.camera.updateProjectionMatrix()
        renderer.setViewport(0, 0, rect.width, rect.height)
        renderer.setScissorTest(false)
        // Match Three.js's multiple-canvas example: direct draws initialize
        // programs, buffers, bindings, presentation, and the output-color pass.
        this.draw(view, rect.width, rect.height, pixelRatio, false)
        entry.needsClear = true
        this.pendingViews.delete(view)
        prepared++
      }
      check()
      // Restore clipping and reconstruct the shared canvas once, after the full
      // batch. All canvases become visible together before returning to the browser.
      this.advance()
      this.renderFrame()
      // Skipped hosts can acquire bounds later and enter the normal render loop.
      this.pendingViews.clear()
    } finally {
      this.initialTarget.setViewport(viewport)
      this.initialTarget.setScissor(scissor)
      this.initialTarget.setScissorTest(scissorTest)
      ;[renderer.autoClear, renderer.autoClearColor, renderer.autoClearDepth, renderer.autoClearStencil] = clear
      renderer.setClearColor(clearColor, clearAlpha)
      renderer.setCanvasTarget(previousTarget)
      renderer.setRenderTarget(previousRenderTarget, previousCubeFace, previousMipmapLevel)
      renderer.setOutputRenderTarget(previousOutputTarget)
      // The caller should release the views on failure, or retry preparation.
      for (const { canvas, value, priority } of visibility) canvas.style.setProperty('visibility', value, priority)
      this.preparing = false
      for (const release of this.pendingReleases.splice(0)) release()
    }
    this.notifyActivity()
    return prepared
  }

  /**
   * Render views within their visibility margins and potentially visible shared scenes, preserving renderer state.
   * Rechecks eligibility and emits activity transitions after restoring renderer state.
   * Never invokes onFrame. For manual animation, call advance() before changing scene state, then render().
   * Calls during preparation, onFrame, rendering, or after destruction are ignored.
   * @throws Propagates drawing or activity-listener errors to the caller.
   * @see {@link ThreeDOM.update} for the complete placement, animation, and rendering cycle.
   */
  render(): void {
    if (this.preparing || this.rendering || this.framing) return
    this.rendering = true
    try {
      this.renderFrame()
      this.notifyActivity()
    } finally {
      this.rendering = false
    }
  }

  /** One visibility policy for both DOM rectangles and shared-scene frustums. */
  private resolveRenderArea(viewport: ViewportBounds, scrollMargin: number) {
    const margin = viewport.height * scrollMargin
    this.renderArea.top = -margin
    this.renderArea.width = viewport.width
    this.renderArea.height = viewport.height + margin * 2
    return this.renderArea
  }

  /** Evaluate view activity from cached bounds; optionally prepare the passes for rendering. */
  private resolvePasses(viewport: ViewportBounds | undefined, prepare = true): void {
    if (prepare) this.viewPasses.length = this.scenePasses.length = this.clearPasses.length = 0
    const shared = this.sharedCanvas
    for (const entry of this.registrationEntries.values()) {
      if (!('view' in entry)) {
        // Snapshot now; evaluate shared-scene transforms immediately before drawing.
        if (prepare) this.scenePasses.push(entry)
        continue
      }
      const { view, target } = entry
      entry.activity.active = false
      if (!viewport?.width || !viewport.height) continue
      if (this.pendingViews.has(view)) continue
      const rect = view.tracked.rect
      if (!rect || rect.width <= 0 || rect.height <= 0) continue
      if ((prepare || this.framing) && view.camera.aspect !== rect.width / rect.height) {
        view.camera.aspect = rect.width / rect.height
        view.camera.updateProjectionMatrix()
      }
      const clip = view.clip ? view.clip.rect : rect
      const padding = view.clip && clip && clip.width > 0 && clip.height > 0 ? view.clipPadding : 0
      const paddingX = (clip?.width ?? 0) * padding
      const paddingY = (clip?.height ?? 0) * padding
      const left = Math.max(rect.left, clip ? clip.left - paddingX : rect.left)
      const top = Math.max(rect.top, clip ? clip.top - paddingY : rect.top)
      const right = Math.min(rect.left + rect.width, clip ? clip.left + clip.width + paddingX : rect.left)
      const bottom = Math.min(rect.top + rect.height, clip ? clip.top + clip.height + paddingY : rect.top)
      const empty = right <= left || bottom <= top
      if (empty) {
        if (prepare && target && entry.needsClear) this.clearPasses.push(entry)
        continue
      }
      // A sticky tracker's `active` means pinned, not visible. Cull by bounds.
      const area = this.resolveRenderArea(viewport, view.scrollMargin)
      if (left >= area.width || top >= area.top + area.height || right <= area.left || bottom <= area.top) continue
      if (target) {
        if (prepare) {
          entry.viewport.set(0, 0, rect.width, rect.height)
          entry.scissor.set(left - rect.left, top - rect.top, right - left, bottom - top)
        }
      } else if (shared) {
        const { canvas } = shared.geometry
        const x = rect.left - canvas.left
        const y = rect.top - canvas.top
        const clipLeft = Math.max(0, left - canvas.left)
        const clipTop = Math.max(0, top - canvas.top)
        const clipRight = Math.min(canvas.width, right - canvas.left)
        const clipBottom = Math.min(canvas.height, bottom - canvas.top)
        if (clipRight <= clipLeft || clipBottom <= clipTop) continue
        // Keep the complete viewport: clipping must not rescale a partially visible view.
        if (prepare) {
          entry.viewport.set(x, y, rect.width, rect.height)
          entry.scissor.set(clipLeft, clipTop, clipRight - clipLeft, clipBottom - clipTop)
        }
      }
      entry.activity.active = true
      if (prepare) this.viewPasses.push(entry)
    }
    // One canvas draws its views one over another, as the page stacks WebGPU's canvases.
    if (prepare && this.mode === 'shared-canvas') {
      for (const pass of this.viewPasses) pass.treeRank = this.treeRank(pass.view.tracked.el)
      this.viewPasses.sort(byStacking)
    }
  }

  /** A tree's stacking rank: the order its hosts first drew in, so hosts in one tree stay together. */
  private treeRank(host: HTMLElement | null): number {
    if (!host) return Number.MAX_SAFE_INTEGER
    const tree = host.getRootNode()
    let rank = this.treeRanks.get(tree)
    if (rank === undefined) this.treeRanks.set(tree, (rank = this.nextTreeRank++))
    return rank
  }

  private renderFrame(): void {
    if (this.destroyed) return
    if (this.syncCanvasPadding()) this.advance()
    const renderer = this.renderer
    const previousTarget = renderer.getCanvasTarget()
    const previousRenderTarget = renderer.getRenderTarget()
    const previousOutputTarget = renderer.getOutputRenderTarget()
    const previousCubeFace = renderer.getActiveCubeFace()
    const previousMipmapLevel = renderer.getActiveMipmapLevel()
    renderer.getClearColor(this.clearColor)
    const clearAlpha = renderer.getClearAlpha()
    const autoClear = renderer.autoClear
    const autoClearColor = renderer.autoClearColor
    const autoClearDepth = renderer.autoClearDepth
    const autoClearStencil = renderer.autoClearStencil
    const pixelRatio = Math.min(window.devicePixelRatio, this.maxPixelRatio)
    const shared = this.sharedCanvas
    const viewport = shared?.geometry.viewport ?? this.metri.windowSize
    if (!viewport?.width || !viewport.height) {
      for (const { activity } of this.registrationEntries.values()) activity.active = false
      return
    }
    this.resolvePasses(viewport)
    if (shared && this.mode === 'shared-canvas') {
      const previousMode = shared.mode
      // Prepared overscan must scroll with the DOM. Pinned requests still win.
      shared.requestMode(this, this.viewPasses.length ? 'absolute' : null)
      if (shared.mode !== previousMode) shared.tickScrollOffset()
    }
    const hasSharedViews = this.mode === 'shared-canvas' && this.viewPasses.length > 0
    const scissorTest = this.initialTarget.getScissorTest()
    if (shared) {
      this.initialTarget.getViewport(this.renderViewport)
      this.initialTarget.getScissor(this.renderScissor)
    }
    try {
      renderer.setRenderTarget(null)
      renderer.setOutputRenderTarget(null)
      renderer.autoClear = renderer.autoClearColor = renderer.autoClearDepth = renderer.autoClearStencil = true
      if (shared) {
        renderer.setCanvasTarget(this.initialTarget)
        const { width, height } = shared.geometry.canvas
        this.resize(this.initialTarget, width, height, pixelRatio)
        if (hasSharedViews || this.sharedNeedsClear) {
          renderer.setScissorTest(false)
          renderer.setViewport(0, 0, width, height)
          // Render applies WebGL's scissor before clearing; manual clear() can leave stale pixels.
          // Transparent, like the page around WebGPU's canvases: each view's own target takes the
          // renderer's clear color, so it fills that view's rectangle only.
          renderer.setClearColor(0, 0)
          renderer.render(this.clearScene, this.clearCamera)
          renderer.setClearColor(this.clearColor, clearAlpha)
          this.sharedNeedsClear = false
        }
      }
      for (const entry of this.clearPasses) {
        if (entry.view.destroyed) continue
        this.clearTarget(entry.target!)
        entry.needsClear = false
      }
      for (const entry of this.viewPasses) {
        const { view, target, viewport, scissor } = entry
        if (view.destroyed) continue
        renderer.setCanvasTarget(target ?? this.initialTarget)
        if (target) {
          this.resize(target, viewport.z, viewport.w, pixelRatio)
          // Clear retained pixels outside the new clipping window.
          if (view.clip) this.clearTarget(target)
        }
        renderer.setViewport(viewport)
        renderer.setScissor(scissor)
        renderer.setScissorTest(!target || !!view.clip)
        this.draw(view, viewport.z, viewport.w, pixelRatio, false)
        entry.needsClear = true
      }
      if (shared && this.scenePasses.length) {
        renderer.setCanvasTarget(this.initialTarget)
        const { canvas, clip } = shared.geometry
        renderer.setViewport(0, 0, canvas.width, canvas.height)
        renderer.setScissor(clip.left, clip.top, clip.width, clip.height)
        renderer.setScissorTest(shared.mode === 'fixed')
        renderer.autoClearColor = false
        for (const entry of this.scenePasses) {
          if (!entry.scene.destroyed) this.drawSharedScene(entry, canvas.width, canvas.height, pixelRatio)
        }
      }
    } finally {
      this.viewPasses.length = this.scenePasses.length = this.clearPasses.length = 0
      if (shared) {
        this.initialTarget.setViewport(this.renderViewport)
        this.initialTarget.setScissor(this.renderScissor)
        this.initialTarget.setScissorTest(scissorTest)
      }
      renderer.autoClear = autoClear
      renderer.autoClearColor = autoClearColor
      renderer.autoClearDepth = autoClearDepth
      renderer.autoClearStencil = autoClearStencil
      renderer.setClearColor(this.clearColor, clearAlpha)
      renderer.setCanvasTarget(previousTarget)
      renderer.setRenderTarget(previousRenderTarget, previousCubeFace, previousMipmapLevel)
      renderer.setOutputRenderTarget(previousOutputTarget)
    }
  }

  private notifyActivity(): void {
    // Snapshot before callbacks can register or destroy other handles.
    // Preserve view-before-scene notification order independently of registration order.
    for (const entry of this.registrationEntries.values()) {
      if ('view' in entry && entry.activity.changed) this.activityChanges.push(entry.activity)
    }
    for (const entry of this.registrationEntries.values()) {
      if ('scene' in entry && entry.activity.changed) this.activityChanges.push(entry.activity)
    }
    const rendering = this.rendering
    this.rendering = true
    try {
      for (const activity of this.activityChanges) activity.notify()
    } finally {
      this.activityChanges.length = 0
      this.rendering = rendering
    }
  }

  private assertPipelineAvailable(pipeline: RenderPipeline | undefined): void {
    if (!pipeline) return
    if (pipeline.renderer !== this.renderer) throw new Error('The pipeline must use the ThreeDOM renderer.')
    if (this.pipelines.has(pipeline)) throw new Error('Each registration needs its own pipeline and scene passes.')
  }

  /** Keep visibility and rendering adjacent so earlier passes cannot stale the matrices. */
  private drawSharedScene(pass: ScenePass, width: number, height: number, pixelRatio: number): void {
    const { scene: entry, projector, activity } = pass
    const { scene } = entry
    const prepare =
      !entry.pipeline &&
      !this.renderer.xr.isPresenting &&
      scene.onBeforeRender === Scene.prototype.onBeforeRender &&
      scene.onAfterRender === Scene.prototype.onAfterRender
    activity.active =
      !prepare ||
      projector.hasVisibleContent(
        scene,
        this.resolveRenderArea(this.sharedCanvas!.geometry.viewport, entry.scrollMargin)
      )
    if (!activity.active) return
    if (prepare && scene.matrixWorldAutoUpdate) {
      scene.matrixWorldAutoUpdate = false
      scene.onBeforeRender = restoreAutomaticMatrices
    }
    try {
      this.draw(entry, width, height, pixelRatio, true)
    } finally {
      // Also restore if rendering fails before Three invokes the one-shot hook.
      if (scene.onBeforeRender === restoreAutomaticMatrices) restoreAutomaticMatrices.call(scene)
    }
  }

  private draw(
    entry: ThreeView | ThreeScene,
    width: number,
    height: number,
    pixelRatio: number,
    overlay: boolean
  ): void {
    if (this.renderer.getCanvasTarget() === this.initialTarget) this.sharedNeedsClear = true
    // On the shared canvas every registration is flattened separately and composited
    // over what is already there, in draw order: drawn directly, a view's clear and
    // Three's output pass would replace the pixels of the registrations under it.
    // With a canvas per view (native WebGPU), shared scenes are flattened once any
    // pipeline is registered: Three's retained linear framebuffer would otherwise
    // overwrite pipeline pixels or apply tone mapping to them a second time.
    const shared = this.mode === 'shared-canvas'
    const isolate = entry.pipeline || shared || (this.pipelines.size > 0 && overlay)
    if (!isolate) {
      this.renderer.render(entry.scene, entry.camera)
      return
    }
    let output = this.outputs.get(entry)
    if (!output) {
      output = new ThreeDOMOutput(overlay, overlay || shared)
      this.outputs.set(entry, output)
    }
    output.render(this.renderer, entry.scene, entry.camera, entry.pipeline, width, height, pixelRatio)
  }

  private clearTarget(target: CanvasTarget): void {
    const renderer = this.renderer
    const alpha = renderer.getClearAlpha()
    renderer.setCanvasTarget(target)
    renderer.setScissorTest(false)
    try {
      renderer.setClearAlpha(0)
      renderer.clear()
    } finally {
      renderer.setClearAlpha(alpha)
    }
  }

  private resize(target: CanvasTarget, width: number, height: number, pixelRatio: number): void {
    target.getSize(this.size)
    if (this.size.x !== width || this.size.y !== height || target.getPixelRatio() !== pixelRatio) {
      target.setDrawingBufferSize(width, height, pixelRatio)
      if (target === this.initialTarget) this.sharedNeedsClear = true
    }
  }

  private release(cleanup: () => void): void {
    if (this.preparing) this.pendingReleases.push(cleanup)
    else cleanup()
  }

  /**
   * Unregister all views/scenes, remove tracking and callbacks, and restore borrowed canvas/camera state.
   * Disposes coordinator-owned targets and effects; the renderer, any supplied Metri client, scene assets, and registered
   * pipelines remain caller-owned. Stop the application's loop before disposal.
   * Safe to call repeatedly. Resource releases during prepare() are deferred until that operation settles.
   * Activity-listener failures do not prevent cleanup of the remaining registrations.
   * @throws The original cleanup error, or AggregateError if multiple registrations fail cleanup.
   */
  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    const errors: unknown[] = []
    // User activity callbacks must not prevent the remaining owners from releasing.
    for (const entry of [...this.views, ...this.scenes]) {
      try {
        entry.destroy()
      } catch (error) {
        errors.push(error)
      }
    }
    this.release(() => owners.delete(this.renderer))
    this.tracking?.destroy()
    this.offContainerRefresh?.()
    this.watchPlacement([])
    this.sharedCanvas?.destroy()
    if (this.ownsMetri) this.release(() => this.metri.dispose())
    if (this.sharedCanvas)
      this.release(() => {
        const canvas = this.initialTarget.domElement as HTMLCanvasElement
        if (this.initialStyle === null) canvas.removeAttribute('style')
        else canvas.setAttribute('style', this.initialStyle)
        if (this.initialParent)
          this.initialParent.insertBefore(
            canvas,
            this.initialSibling?.parentNode === this.initialParent ? this.initialSibling : null
          )
        else canvas.remove()
        this.initialTarget.setDrawingBufferSize(this.initialSize.x, this.initialSize.y, this.initialPixelRatio)
        this.initialTarget.setViewport(this.initialViewport)
        this.initialTarget.setScissor(this.initialScissor)
        this.initialTarget.setScissorTest(this.initialScissorTest)
      })
    if (errors.length === 1) throw errors[0]
    if (errors.length > 1) throw new AggregateError(errors, 'Multiple errors occurred during ThreeDOM destruction')
  }
}
