# portalgl

## 0.1.0

### Minor Changes

- 5c114e3: Bundle Metri 3.1 and automatically initialize, update, and dispose measurement clients, with shared measurements across compatible clients. Consumers can install only `portalgl` and `three` and call `dom.update(time)` without manual Metri setup or cleanup.

  Optional custom clients remain caller-owned, CommonJS compatibility is preserved, and failed setup releases owned resources while preserving caller-owned clients and renderer state.
