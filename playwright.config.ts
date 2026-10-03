import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests/track',
  workers: 2,
  use: { browserName: 'chromium', viewport: { width: 1000, height: 800 } },
  webServer: {
    command: 'pnpm exec vite --host 127.0.0.1 --port 3181 --strictPort',
    url: 'http://127.0.0.1:3181/tests/track/fixtures/',
    reuseExistingServer: false,
  },
})
