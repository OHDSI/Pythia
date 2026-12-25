import test from 'node:test'
import assert from 'node:assert/strict'
import { blindCases, reusable, retiredCases, retrieval, blocked } from './tasks.mjs'

test('retired definitions are negative controls, never ordinary retrieval targets', () => {
  assert.equal(reusable.length, 1081)
  assert.equal(retiredCases.length, 23)
  const rows = blindCases([])
  assert.equal(new Set(rows.map(r => r.id)).size, 120)
  assert.ok(rows.every(r => !/\d{5}/.test(r.prompt)))
  assert.ok(blocked('search_existing_cohorts') && blocked('get_reference_phenotype'))
  assert.equal(blocked('search_concepts'), false)
})

test('rank counts distractors, requires OHDSI source and a successful pinned fetch', () => {
  const trace = { named(name) {
    return name === 'search_phenotypes' ? [{ output: JSON.stringify({ results: [
      { source: 'hdruk', id: 7 }, { source: 'ohdsi-library', id: 7 },
    ] }) }] : [{ output: { source: 'ohdsi-library', cohortId: 7, body: {}, tag: 'v3.37.0' } }]
  } }
  assert.deepEqual(retrieval(trace, [7, 8]), { rank: 2, hitAt5: true, chosen: 7 })
  assert.equal(retrieval(trace, [9]).hitAt5, false)
})
