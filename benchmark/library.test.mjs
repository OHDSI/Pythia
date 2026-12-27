import test from 'node:test'
import assert from 'node:assert/strict'
import { cases, expression, sample } from './library.mjs'

test('every pinned definition is readable and classified', () => {
  assert.equal(new Set(cases.map(c => c.id)).size, 1104)
  assert.equal(new Set(cases.flatMap(c => c.domains)).size, 10)
  assert.equal(cases.filter(c => c.rules > 1).length, 137)
  assert.equal(cases.filter(c => c.tags.includes('CensoringCriteria')).length, 21)
  for (const row of cases) assert.equal(expression(row).InclusionRules.length, row.rules)
  assert.throws(() => expression({ ...cases[0], sha256: 'wrong' }), /Corrupt/)
})

test('stratified samples are reproducible independent of input order', () => {
  assert.deepEqual(sample(cases, 32), sample(cases.toReversed(), 32))
  assert.notDeepEqual(sample(cases, 32), sample(cases, 32, 'another day'))
  assert.throws(() => sample(cases, 0))
})

import { selection } from './library.mjs'
test('core is nested in extended and scheduled overlap does not cost extra', () => {
  const core = selection(cases, 1, 'a', 'core')
  const extended = selection(cases, 1, 'b', 'extended')
  assert.equal(extended.length, 150)
  assert.deepEqual(extended.slice(0, 30), core)
  const rotating = new Set()
  for (let i = 0; i < 90; i++) {
    const rows = selection(cases, 2, String(i), 'scheduled')
    assert.equal(rows.length, 2)
    assert.equal(rows[0], core[0])
    assert.notEqual(rows[0], rows[1])
    rotating.add(rows[1].id)
  }
  assert.ok(rotating.size > 60)
})
