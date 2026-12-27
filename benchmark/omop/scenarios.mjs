import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const inpatient = JSON.parse(readFileSync(new URL('../cache/23.json', import.meta.url)))
const bounded = structuredClone(inpatient)
bounded.PrimaryCriteria.ObservationWindow = { PriorDays: 365, PostDays: 30 }

// Independently specified inclusive dates. Person 5 is outpatient only.
const common = ['2|2024-01-01|2024-01-04', '4|2024-01-01|2024-01-04',
  '6|2024-01-01|2024-01-04', '6|2024-01-11|2024-01-14', '7|2024-01-01|2024-01-06']
const scenarios = [
  [inpatient, ['1|2024-01-01|2024-01-04', ...common, '3|2024-01-01|2024-01-04'].sort()],
  [bounded, common],
]

// Each mutation must be distinguishable on the fixture, with unchanged
// controls to catch accidental differences from ordering or duplicate codes.
const mutations = []
function vary(label, values, change, equivalent = false) {
  for (const value of values) {
    const copy = structuredClone(bounded)
    change(copy, value)
    mutations.push({ label: label + '=' + value, equivalent, index: scenarios.length })
    scenarios.push([copy])
  }
}
vary('prior', [0, 364, 366, 367, 401], (e,v) => e.PrimaryCriteria.ObservationWindow.PriorDays = v)
vary('post', [0, 29, 31, 60, 61], (e,v) => e.PrimaryCriteria.ObservationWindow.PostDays = v)
vary('exit offset', [0, 2, 3, 7, 14, 30, 60], (e,v) => e.EndStrategy.DateOffset.Offset = v)
vary('exit anchor', ['StartDate'], (e,v) => e.EndStrategy.DateOffset.DateField = v)
vary('gap', [7, 8, 14, 30], (e,v) => e.CollapseSettings.EraPad = v)
for (const stage of ['ExpressionLimit']) {
  vary(stage, ['First','Last'], (e,v) => e[stage].Type = v)
}
vary('primary', ['First','Last'], (e,v) => e.PrimaryCriteria.PrimaryCriteriaLimit.Type = v)
const items = e => e.ConceptSets[0].expression.items
vary('descendants', [false], e => items(e)[1].includeDescendants = false)
vary('remove code', [0,1], (e,v) => items(e).splice(v,1))
vary('exclude code', [0,1], (e,v) => items(e)[v].isExcluded = true)
vary('replace code', [0,1], (e,v) => items(e)[v].concept.CONCEPT_ID = 9202)
vary('reorder', [true], e => items(e).reverse(), true)
vary('duplicate', [0,1], (e,v) => items(e).push(items(e)[v]), true)

if (process.argv.includes('--check')) {
  const rows = scenarios.map(() => [])
  for (const line of readFileSync(0, 'utf8').trim().split('\n')) {
    const [id, ...row] = line.split('|')
    rows[Number(id)-1].push(row.join('|'))
  }
  scenarios.slice(0,2).forEach(([, expected], i) => assert.deepEqual(rows[i], expected))
  for (const { label, equivalent, index } of mutations) {
    const check = equivalent ? assert.deepEqual : assert.notDeepEqual
    check(rows[index], common, label)
  }
  console.log('Verified', scenarios.length, 'synthetic OMOP populations and dates')
} else {
  for (const [expression] of scenarios) console.log(JSON.stringify(expression))
}
