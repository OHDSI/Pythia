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

test('remember the last comparable run across gaps and separate changed tasks', () => {
  const row = { mode:'reuse', model:'A', id:1, run:'a', commit:'c', domains:[], outcome:'passed', taskHash:'v1' }
  const first = report([row], {})
  const skipped = report([{ ...row, id:2 }], {}, first)
  const failed = { ...row, outcome:'failed', run:'b' }
  assert.equal(report([failed], {}, skipped).regressions, 1)
  assert.equal(report([{ ...failed, taskHash:'v2' }], {}, skipped).matched, 0)
})

test('release evidence requires the exact set and clusters repeats by case', () => {
  const row = { mode:'blind', model:'A', id:1, run:'a', commit:'c', domains:[], outcome:'passed',
    durationMs: 250, estimatedUsd: 0.01 }
  const rows = [row, {...row, repetition:1}, {...row, id:2, estimatedUsd:null}]
  const current = rows.map(r => r.id === 1 ? {...r, outcome:'failed'} : r)
  const result = report(current, {}, {}, {rows}).release
  assert.equal(result.complete, true)
  const [g] = result.groups
  assert.equal(g.delta, -.5)
  assert.deepEqual(g.interval, [-1,0])
  assert.equal(g.usd.n, 2)
  assert.equal(g.seconds.p95, .25)
  assert.equal(report(current.slice(1), {}, {}, {rows}).release.missing, 1)
  assert.equal(report([{...row, outcome:'skipped'}], {}, {}, {rows:[row]}).release.complete, false)
  assert.throws(() => report([row,row], {}, {}, {rows}))
})

test('fixed baseline drops are independent of rolling history', () => {
  const row = { mode:'blind', model:'A', id:7, run:'test', commit:'abc', domains:[], outcome:'passed' }
  const failed = report([{...row, outcome:'failed'}], {}, {}, { rows:[row] })
  assert.equal(failed.regressions, 0)
  assert.equal(failed.release.regressions[0].id, 7)
  assert.match(failed.text, /Fixed baseline regressions/)
  assert.deepEqual(report([{...row, outcome:'inconclusive'}], {}, {}, { rows:[row] }).release.regressions, [])
})
