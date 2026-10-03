import { defineConfig } from 'vite'

// Exercise the shipped entrypoints, including external Three.js/Metri resolution.
export default defineConfig({
  optimizeDeps: { entries: ['tests/track/fixtures/*.ts'] },
})
