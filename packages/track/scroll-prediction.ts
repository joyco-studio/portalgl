/** Short-lived scroll extrapolation, sampled once per render frame. */
export class ScrollPrediction {
  private previousY: number | undefined
  private previousTime: number | undefined
  private lastMovement = -Infinity
  private velocity = 0
  private frameMs = 1000 / 60

  sample(scrollY: number, time: number, frames: number): number {
    const elapsed = this.previousTime === undefined ? 0 : time - this.previousTime
    const distance = this.previousY === undefined ? 0 : scrollY - this.previousY
    this.previousY = scrollY
    this.previousTime = time
    // Do not extrapolate across suspension, a long stall, or a different clock.
    if (elapsed <= 0 || elapsed > 100) {
      this.velocity = 0
      return 0
    }
    if (elapsed <= 40) this.frameMs += (elapsed - this.frameMs) * 0.25
    if (distance !== 0) {
      const velocity = distance / elapsed
      // Reverse immediately; smoothing must never preserve the old direction.
      this.velocity = Math.sign(velocity) === Math.sign(this.velocity) ? (this.velocity + velocity) / 2 : velocity
      this.lastMovement = time
    } else if (time - this.lastMovement >= Math.min(2 * this.frameMs, 32)) {
      this.velocity = 0
    }
    return this.velocity * Math.min(this.frameMs * frames, 32)
  }
}
