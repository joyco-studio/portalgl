import { TypedEmitter } from '../track/emitter'

/** Render-eligibility transitions emitted after renderer state is restored; callbacks receive no arguments. */
export type ThreeActivityEvents = {
  /** The registration became eligible to render. */
  active: void
  /** The registration became ineligible, or was destroyed after being notified active. */
  inactive: void
}

/** Shared activity state and on/once/off subscriptions for view and shared-scene handles. */
export interface ThreeActivity extends Pick<TypedEmitter<ThreeActivityEvents>, 'on' | 'once' | 'off'> {
  /**
   * Render eligibility, including scrollMargin. Initially false. Views refresh during
   * advance() and render(); shared scenes during render(). Events follow rendering.
   */
  readonly active: boolean
}

/** Internal state shared by view and scene handles; notifications follow renderer restoration. */
export class RegistrationActivity extends TypedEmitter<ThreeActivityEvents> {
  active = false
  private notified = false
  private destroyed = false

  get changed(): boolean {
    return !this.destroyed && this.active !== this.notified
  }

  notify(): void {
    if (!this.changed) return
    this.notified = this.active
    this.emit(this.active ? 'active' : 'inactive', undefined)
  }

  destroy(): void {
    if (this.destroyed) return
    this.active = false
    try {
      this.notify()
    } finally {
      this.destroyed = true
      this.off('active')
      this.off('inactive')
    }
  }
}
