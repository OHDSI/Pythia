import test from 'node:test'
import assert from 'node:assert/strict'
import { approved, fingerprint, protocol } from './clinical-review.mjs'

function fixture() {
  const rows = structuredClone(protocol)
  for (const row of rows) row.reviews = ['one','two'].map(reviewer => ({
    reviewer, rationale: 'Test fixture only', decision: 'approve', fingerprint: fingerprint(row),
  }))
  return rows
}

test('only release independently approved cases within their partition', () => {
  approved(protocol)
  const rows = fixture()
  for (const split of ['holdout','development']) {
    assert.deepEqual(approved(rows, split).map(r => r.id), rows.filter(r => r.split === split).map(r => r.id))
  }
  for (const row of rows) row.reviews[1].decision = 'reject'
  assert.deepEqual(approved(rows), [])
  for (const row of rows) row.reviews.pop()
  assert.deepEqual(approved(rows), [])
})

test('reject leakage, changed references, stale approvals and duplicate reviewers', () => {
  for (const change of [
    r => { r.prompt += ' More criteria.' },
    r => { r.sha256 = 'unknown' },
    r => { r.reviews[1].reviewer = ' ONE ' },
    r => { r.id = 2 },
    r => { r.prompt = 'Use cohort ID 23' },
  ]) {
    const rows = fixture()
    change(rows[0])
    assert.throws(() => approved(rows))
  }
  const rows = fixture()
  rows[1].split = 'holdout'
  assert.throws(() => approved(rows), /Family crosses/)
})

import { cases } from './library.mjs'
import { blindCases, reusable } from './tasks.mjs'

test('all eligible accepted definitions have a packet and holdouts stay out of blind sampling', () => {
  const ids = cases.filter(c => c.status === 'Accepted' && c.id !== 269).map(c => c.id)
  assert.deepEqual(new Set(protocol.map(c => c.id)), new Set(ids))
  assert.ok(!reusable.some(c => c.id === 269))
  const blind = new Set(blindCases([]).map(c => c.id))
  for (const row of protocol.filter(c => c.split === 'holdout')) {
    assert.ok(!blind.has(row.id))
    assert.throws(() => blindCases([{ id: row.id }]), /Ineligible/)
  }
})
