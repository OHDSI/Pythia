import { test, expect } from '../tests/e2e/harness'
import { scenarios, persistedForm } from './parity.mjs'
import { readFileSync } from 'node:fs'
import { replay, type Step } from './replay'

const expected = JSON.parse(readFileSync(new URL('./parity.json', import.meta.url), 'utf8'))
for (const [label, operations] of Object.entries(scenarios)) {
  test('browser and headless draft parity ' + label, async ({ page, api, createdCohorts }) => {
    const steps = operations.map(({ name, args }) => [name, args] as Step)
    expect(await replay(page, api, createdCohorts, null, steps)).toEqual(persistedForm(expected[label]))
  })
}
