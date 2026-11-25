import { texture } from 'three/tsl'
import {
  CanvasTarget,
  Color,
  ColorManagement,
  CustomBlending,
  HalfFloatType,
  NoBlending,
  NodeMaterial,
  NoToneMapping,
  OneFactor,
  OneMinusSrcAlphaFactor,
  QuadMesh,
  RenderTarget,
  type PerspectiveCamera,
  type RenderPipeline,
  type Scene,
  type WebGPURenderer,
} from 'three/webgpu'

/** A registration's output, already transformed by its renderer/pipeline for display. */
export class ThreeDOMOutput {
  // PassNode reads the active canvas size, even when rendering into a RenderTarget.
  // Resize this detached target before activating it: never resize the shared canvas
  // or notify its backend while preparing a view's intermediate buffers.
  private readonly sizing = new CanvasTarget(document.createElement('canvas'))
  private readonly output = new RenderTarget(1, 1, { type: HalfFloatType })
  private readonly material = new NodeMaterial()
  private readonly quad = new QuadMesh(this.material)
  private readonly clearColor = new Color()
  private width = 0
  private height = 0
  private pixelRatio = 0

  /**
   * @param overlay - A shared scene: always cleared to transparent, whatever the renderer's clear color.
   * @param composite - Blend over the destination (premultiplied) instead of replacing its pixels.
   */
  constructor(
    private readonly overlay: boolean,
    composite = overlay
  ) {
    this.material.depthTest = false
    this.material.depthWrite = false
    // Preserve premultiplied display-space pixels verbatim, including graphs that
    // deliberately call renderOutput before their final effect (e.g. FXAA).
    this.material.fragmentNode = texture(this.output.texture)
    this.material.blending = composite ? CustomBlending : NoBlending
    this.material.transparent = composite
    this.material.blendSrc = this.material.blendSrcAlpha = OneFactor
    this.material.blendDst = this.material.blendDstAlpha = OneMinusSrcAlphaFactor
  }

  render(
    renderer: WebGPURenderer,
    scene: Scene,
    camera: PerspectiveCamera,
    pipeline: RenderPipeline | undefined,
    width: number,
    height: number,
    pixelRatio: number
  ): void {
    if (width !== this.width || height !== this.height || pixelRatio !== this.pixelRatio) {
      this.sizing.setDrawingBufferSize(width, height, pixelRatio)
      this.output.setSize(Math.max(1, Math.floor(width * pixelRatio)), Math.max(1, Math.floor(height * pixelRatio)))
      this.width = width
      this.height = height
      this.pixelRatio = pixelRatio
    }
    const canvas = renderer.getCanvasTarget()
    const target = renderer.getRenderTarget()
    const output = renderer.getOutputRenderTarget()
    const cubeFace = renderer.getActiveCubeFace()
    const mipmap = renderer.getActiveMipmapLevel()
    const toneMapping = renderer.toneMapping
    const exposure = renderer.toneMappingExposure
    const colorSpace = renderer.outputColorSpace
    const xr = renderer.xr.enabled
    const mrt = renderer.getMRT()
    const context = renderer.contextNode
    const renderObject = renderer.getRenderObjectFunction()
    const opaque = renderer.opaque
    const transparent = renderer.transparent
    const clear = [renderer.autoClear, renderer.autoClearColor, renderer.autoClearDepth, renderer.autoClearStencil]
    const alpha = renderer.getClearAlpha()
    renderer.getClearColor(this.clearColor)
    try {
      // Direct layers keep the renderer's antialiasing policy. Pipeline scene
      // passes choose their own samples; their final fullscreen output needs none.
      this.output.samples = pipeline ? 0 : renderer.samples
      renderer.setCanvasTarget(this.sizing)
      renderer.setRenderTarget(this.output)
      renderer.setOutputRenderTarget(this.output)
      renderer.setMRT(null)
      renderer.autoClear = renderer.autoClearColor = renderer.autoClearDepth = renderer.autoClearStencil = true
      if (this.overlay) renderer.setClearColor(0, 0)
      if (pipeline) pipeline.render()
      else renderer.render(scene, camera)

      renderer.setCanvasTarget(canvas)
      // Effects may call setScissorTest(false). Switching CanvasTargets restores
      // the logical flag only; explicitly reapply it to the WebGL backend too.
      renderer.setScissorTest(canvas.getScissorTest())
      renderer.setRenderTarget(target, cubeFace, mipmap)
      renderer.setOutputRenderTarget(output)
      renderer.setClearColor(this.clearColor, alpha)
      // Each layer has already applied its output transform. Copy/blend it once
      // into the destination viewport/scissor without another conversion.
      renderer.toneMapping = NoToneMapping
      renderer.outputColorSpace = ColorManagement.workingColorSpace
      renderer.autoClear = false
      renderer.opaque = renderer.transparent = true
      this.quad.render(renderer)
    } finally {
      renderer.setCanvasTarget(canvas)
      renderer.setScissorTest(canvas.getScissorTest())
      renderer.setRenderTarget(target, cubeFace, mipmap)
      renderer.setOutputRenderTarget(output)
      renderer.setMRT(mrt)
      renderer.contextNode = context
      renderer.setRenderObjectFunction(renderObject)
      renderer.opaque = opaque
      renderer.transparent = transparent
      renderer.toneMapping = toneMapping
      renderer.toneMappingExposure = exposure
      renderer.outputColorSpace = colorSpace
      renderer.xr.enabled = xr
      renderer.setClearColor(this.clearColor, alpha)
      ;[renderer.autoClear, renderer.autoClearColor, renderer.autoClearDepth, renderer.autoClearStencil] = clear
    }
  }

  dispose(): void {
    this.sizing.dispose()
    this.output.dispose()
    this.material.dispose()
  }
}
