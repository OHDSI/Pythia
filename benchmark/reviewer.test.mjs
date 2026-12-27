import test from 'node:test'
import assert from 'node:assert/strict'
import { challenge, score } from './reviewer.mjs'

test('independent reviewer answers distinguish controls, missed faults and localization', () => {
  const { questions, key } = challenge()
  assert.equal(key.length, 60)
  assert.ok(questions.every(q => !('path' in q || 'family' in q)))
  const answers = key.map(({ id, path }) => ({ id, path })).reverse()
  const perfect = Object.values(score(key, answers))
  assert.equal(perfect.length, 10)
  assert.ok(perfect.every(g => g.precision === 1 && g.recall === 1 && g.localized === 3))
  answers[0].path = null
  answers[1].path = '/unexpected'
  const result = score(key, answers)[key.at(-1).family]
  assert.equal(result.missed, 1)
  assert.equal(result.falseAlarms, 1)
  assert.throws(() => score(key, answers.slice(1)))
  answers[0] = answers[1]
  assert.throws(() => score(key, answers))
})
