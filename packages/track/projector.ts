import type { DynamicCanvas } from './dynamic-canvas'
import type { TrackedElement } from './tracked-element'

export interface ProjectionBinding {
  readonly tracked: TrackedElement
  readonly destroyed: boolean
  destroy(): void
}

/** Renderer adapter. Attachment transfers its lifetime to one DynamicCanvas. */
export interface Projector {
  readonly destroyed: boolean
  /** Validate before mutating; reject attachment to another controller. */
  attach(dc: DynamicCanvas): void
  /** Implementations specialize the target/options types and own successful bindings. */
  bind(tracked: TrackedElement, object?: unknown, options?: unknown): ProjectionBinding
  update(): void
  /** Terminal, idempotent cleanup of bindings and adapter state, not GPU resources. */
  destroy(): void
}
