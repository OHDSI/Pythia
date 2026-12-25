import { mergeConfig } from 'vite'
import config from './vite.config.mjs'

// Reuse the worker while giving each test file a fresh JS context.
// A single worker keeps Stryker's per-test hit counters sequential.
export default mergeConfig(config, {
  test: {
    poolMatchGlobs: [['**/*.spec.ts', 'vmThreads']],
    poolOptions: { vmThreads: { singleThread: true, memoryLimit: '1GB' } },
  },
})
