import { defineConfig } from 'vitest/config'
export default defineConfig({
  test: { environment: 'jsdom', include: ['benchmark/*.panel.ts'], testTimeout: 120_000 },
})
