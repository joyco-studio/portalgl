import { defineConfig } from 'tsup'

export default defineConfig([
  {
    entry: {
      index: 'packages/core/index.ts',
      track: 'packages/track/index.ts',
      three: 'packages/three/index.ts',
    },
    format: ['cjs', 'esm'],
    dts: true,
    // Share tracking class identity across all entrypoints.
    splitting: true,
    sourcemap: true,
    clean: true,
    treeshake: true,
    minify: false,
    external: ['three'],
    // Metri is ESM-only; bundle it to keep our CommonJS entrypoints usable.
    noExternal: ['@joycostudio/metri'],
  },
])
