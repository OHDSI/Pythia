import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { settings, budget, usage, bill, summarize } from './experiment.mjs'

test('a fresh worker cannot reset the request cap', () => {
  assert.throws(() => settings({}))
  const dir = mkdtempSync(join(tmpdir(), 'quota-'))
  const a = budget(dir, 2), b = budget(dir, 2)
  assert.deepEqual([a(), b(), a(), budget(dir, 2)()], [true, true, false, false])
})

test('missing stream usage stays unknown and totals count only the final frame', () => {
  const stream = 'data: {"type":"finish","usage":{"inputTokens":300,"outputTokens":100}}\ndata: [DONE]'
  assert.equal(bill(1, [usage(stream)], [1, 2]).estimatedUsd, 0.0005)
  assert.equal(bill(2, [usage(stream), usage('')], [1, 2]).estimatedUsd, null)
})

test('compare repeated runs per model and treat missing output as unstable', () => {
  const row = { id: 1, outcome: 'passed', definition: 'a', model: 'one' }
  const other = { ...row, model: 'two' }
  const result = summarize([row, row, other, { ...other, outcome: 'failed' }])
  assert.deepEqual(result.map(r => r.reproducibility), [1, 0])
})
