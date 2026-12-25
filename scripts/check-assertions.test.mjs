import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkAssertions } from './check-assertions.mjs'

test('reports silent guards and tautologies without matching comments or ordinary assertions', () => {
  for (const input of [
    'if (found) {\n expect(found.id).toBe(1)\n}',
    'ready && expect(result).toBe(2)',
    'expect(true).toBeTruthy()',
    'expect(value).toEqual(value)',
  ])
    assert.equal(checkAssertions('fixture.ts', input).length, 1, input)
  assert.deepEqual(checkAssertions('fixture.ts', '// expect(true).toBe(true)\nexpect(actual).toBe(2)'), [])
})
