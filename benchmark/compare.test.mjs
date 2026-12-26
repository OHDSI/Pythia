import { test } from 'node:test'
import assert from 'node:assert/strict'
import { differences, outcomes } from './compare.mjs'
import { cases, expression } from './library.mjs'

test('renumbered sets preserve meaning, changed mapping flags do not', () => {
  const ref = expression(cases.find(c => c.id === 327))
  const actual = structuredClone(ref)
  actual.ConceptSets[0].id = 7
  actual.PrimaryCriteria.CriteriaList[0].ConditionOccurrence.CodesetId = 7
  const item = actual.ConceptSets[0].expression.items[0]
  item.concept.CONCEPT_NAME = 'Translated display'
  assert.deepEqual(differences(ref, actual), [])
  item.includeMapped = true
  assert.ok(differences(ref, actual).includes('/PrimaryCriteria/CriteriaList/0/ConditionOccurrence/CodesetId'))
})

test('same patients and index dates can have different follow-up and attrition', () => {
  const report = n => ({ summary: { baseCount: 5, finalCount: n },
    inclusionRuleStats: [{}], treemapData: { children: [{ name: '1', size: n }] } })
  const r = outcomes(new Set(['1|2020-02-28|2020-03-01']), new Set(['1|2020-02-28|2020-02-28']), report(3), report(2))
  assert.equal(r.starts.jaccard, 1)
  assert.equal(r.persons.precision, 1)
  assert.equal(r.exits.jaccard, 0)
  assert.equal(r.episodes.jaccard, 0)
  assert.equal(r.personDays.difference, -2)
  assert.equal(r.attrition.equal, false)
  assert.equal(outcomes(new Set(), new Set()).persons.jaccard, null)
})
