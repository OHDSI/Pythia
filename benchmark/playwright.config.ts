import { defineConfig } from '@playwright/test'
import config from '../tests/e2e/playwright.config'

export default defineConfig({
  ...config,
  testDir: '.',
  testMatch: /\.benchmark\.ts$/,
  retries: 0,
  outputDir: 'runs/browser',
  reporter: [['list'], ['junit', { outputFile: 'benchmark/runs/browser.xml' }]],
})
