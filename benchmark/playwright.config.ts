import { defineConfig } from '@playwright/test'
import config from '../tests/e2e/playwright.config'

export default defineConfig({
  ...config,
  testDir: '.',
  testMatch: /\.benchmark\.ts$/,
  retries: 0,
  fullyParallel: true, // shard individual cases, retaining one worker per demo stack
  outputDir: 'runs/browser',
  reporter: [['list'], ['./reporter.ts'], ['junit', { outputFile: 'runs/browser.xml' }]],
})
