import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cases, expression } from './library.mjs'
import { edits } from './edits.mjs'

// Independent interpreter of the restricted patch vocabulary in these fixtures.
function patch(obj, operations) {
  for (const { op, path, value } of operations) {
    const keys = path.slice(1).split('/')
    const key = keys.pop()
    const parent = keys.reduce((x, k) => x[k], obj)
    if (op === 'test') assert.deepEqual(parent[key], value)
    else if (op === 'remove') {
      if (Array.isArray(parent)) parent.splice(Number(key), 1)
      else delete parent[key]
    } else if (op === 'add' && Array.isArray(parent)) {
      parent.splice(key === '-' ? parent.length : Number(key), 0, value)
    } else parent[key] = value
  }
}

test('each generated edit has exactly the intended effect and is reversible', t => {
  const counts = {}
  for (const row of cases) {
    const ref = expression(row)
    const actual = structuredClone(ref)
    for (const edit of edits(ref)) {
      counts[edit.label] = (counts[edit.label] ?? 0) + 1
      patch(actual, edit.operations)
      assert.deepEqual(actual, edit.expected)
      assert.notDeepEqual(actual, ref)
      patch(actual, edit.undo)
      assert.deepEqual(actual, ref)
    }
  }
  t.diagnostic(JSON.stringify(counts))
  assert.equal(counts['remove last rule'], 272)
  assert.equal(counts['prior diabetes'], 1104)
  assert.equal(Object.keys(counts).length, 6)
})
