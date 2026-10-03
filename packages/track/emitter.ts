import { TinyEmitter } from 'tiny-emitter'

/**
 * Thin typed wrapper around `tiny-emitter`. Subclasses pin an event-map type
 * (`{ eventName: payloadType }`) so `on`/`emit` are fully typed. `on()` returns
 * an unsubscribe so call sites don't need to keep a handle to the listener.
 *
 * ```ts
 * interface MyEvents { foo: number; bar: string }
 * class Thing extends TypedEmitter<MyEvents> {
 *   doStuff() { this.emit("foo", 42) }
 * }
 * ```
 */
export class TypedEmitter<EventMap extends Record<string, unknown>> {
  private readonly emitter = new TinyEmitter()

  on<K extends keyof EventMap & string>(event: K, listener: (payload: EventMap[K]) => void): () => void {
    this.emitter.on(event, listener as (...args: unknown[]) => void)
    return () => this.off(event, listener)
  }

  once<K extends keyof EventMap & string>(event: K, listener: (payload: EventMap[K]) => void): void {
    this.emitter.once(event, listener as (...args: unknown[]) => void)
  }

  off<K extends keyof EventMap & string>(event: K, listener?: (payload: EventMap[K]) => void): void {
    this.emitter.off(event, listener as ((...args: unknown[]) => void) | undefined)
  }

  protected emit<K extends keyof EventMap & string>(event: K, payload: EventMap[K]): void {
    this.emitter.emit(event, payload)
  }
}
