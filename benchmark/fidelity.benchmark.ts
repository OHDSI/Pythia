import { differences } from './compare.mjs'
import { test, expect } from '../tests/e2e/harness'
import { cases, expression, sample } from './library.mjs'
import { replay } from './replay'

const size = process.env.SAMPLE_SIZE ?? 'all'
for (const row of size === 'all' ? cases : sample(cases, Number(size), process.env.SEED)) {
  test(`save #${row.id} [${row.tier}] ${row.domains.join('/')}`, async ({ page, api, createdCohorts }) => {
    const reference = expression(row)
    const saved = await replay(page, api, createdCohorts, reference)
    expect(differences(reference, saved)).toEqual([])
    expect(saved).toEqual(reference)
  })
}
