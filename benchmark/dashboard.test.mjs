import { test } from 'node:test'
import assert from 'node:assert/strict'
import { report } from './dashboard.mjs'

test('only comparable historical passes can regress', () => {
  const old = { mode: 'blind', model: 'A', sourceKey: 'demo', id: 1, run: 'old',
    commit: 'old', domains: ['Measurement'], tier: 'complex', outcome: 'passed' }
  const current = { ...old, run: 'new', commit: 'new', outcome: 'inconclusive' }
  const baseline = report([old], {})
  const next = report([current, { ...current, model: 'B' }], {}, baseline)
  assert.equal(next.regressions, 1)
  assert.equal(next.history.length, 3)
  assert.ok(next.text.includes('Measurement'))
  assert.equal(report([{ ...current, sourceKey: 'different' }], {}, baseline).regressions, 0)
})
