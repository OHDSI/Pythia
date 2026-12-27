import { test, expect } from '../tests/e2e/harness'
import { scenarios } from './parity.mjs'
import { readFileSync } from 'node:fs'
import { replay, type Step } from './replay'

const expected = JSON.parse(readFileSync(new URL('./parity.json', import.meta.url), 'utf8'))
for (const [label, operations] of Object.entries(scenarios)) {
  test('browser and headless draft parity ' + label, async ({ page, api, createdCohorts }) => {
    const steps = operations.map(({ name, args }) => [name, args] as Step)
    expect(await replay(page, api, createdCohorts, null, steps)).toEqual({
      ...expected[label],
      // WebAPI adds the supported CDM range when saving a new definition.
      cdmVersionRange: '>=5.0.0',
    })
  })
}
