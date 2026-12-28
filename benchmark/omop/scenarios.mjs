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

// Synthetic domains use independent timelines and no library patient data.
const day = n => '2024-01-' + String(n).padStart(2, '0')
const people = Array.from({ length: 10 }, (_, i) => i + 1)
function family(label, domain, configure, expected) {
  for (const k of people) {
    const e = structuredClone(inpatient)
    const code = { ConditionOccurrence: 100001, DrugExposure: 100002, Measurement: 100003 }[domain]
    e.ConceptSets[0].expression.items = [{ concept: { CONCEPT_ID: code }, includeDescendants: false, isExcluded: false, includeMapped: false }]
    const criterion = { CodesetId: 4 }
    e.PrimaryCriteria.CriteriaList = [{ [domain]: criterion }]
    e.EndStrategy.DateOffset.Offset = 0
    configure(e, criterion, k)
    const rows = people.flatMap(n => expected(n, k).map(([s, t]) => [100+n, day(s), day(t)].join('|')))
    scenarios.push([e, rows, label + '=' + k])
  }
}
const condition = 'ConditionOccurrence'
const drug = 'DrugExposure'
const lab = 'Measurement'
for (const [domain, length] of [[condition, 0], [drug, 2]]) {
  family(domain + ' observed history', domain, (e, _, k) => {
    e.PrimaryCriteria.ObservationWindow.PriorDays = k + 1
  }, (n, k) => [...(n > k ? [[n, n+length]] : []), [n+10, n+10+length]])
  family(domain + ' first episode follow-up', domain, (e, _, k) => {
    e.PrimaryCriteria.PrimaryCriteriaLimit.Type = 'First'
    e.EndStrategy.DateOffset.Offset = k
  }, (n, k) => [[n, n+length+k]])
  family(domain + ' final episode', domain, (e, _, k) => {
    e.ExpressionLimit.Type = 'Last'
    e.EndStrategy.DateOffset = { DateField: 'StartDate', Offset: k }
  }, (n, k) => [[n+10, n+10+k]])
}
for (const [op, matches] of [['gt', (v,k) => v > k], ['lte', (v,k) => v <= k]]) {
  family('lab threshold ' + op, lab, (_, c, k) => {
    c.ValueAsNumber = { Op: op, Value: k + 5 }
  }, (n, k) => [n, n+10].filter(v => matches(v, k+5)).map(v => [v,v+1]))
}
family('lab unit and threshold', lab, (_, c, k) => {
  c.Unit = [{ CONCEPT_ID: 8840 }]
  c.ValueAsNumber = { Op: 'gte', Value: k }
}, (n, k) => n >= k ? [[n,n+1]] : [])
family('repeat lab after observation', lab, (e, _, k) => {
  e.PrimaryCriteria.ObservationWindow.PriorDays = 10+k
}, (n, k) => n >= k ? [[n+10,n+11]] : [])

if (process.argv.includes('--check')) {
  const rows = scenarios.map(() => [])
  for (const line of readFileSync(0, 'utf8').trim().split('\n')) {
    const [id, ...row] = line.split('|')
    rows[Number(id)-1].push(row.join('|'))
  }
  scenarios.forEach(([, expected, label], i) => { if (expected) assert.deepEqual(rows[i], expected, label) })
  for (const { label, equivalent, index } of mutations) {
    const check = equivalent ? assert.deepEqual : assert.notDeepEqual
    check(rows[index], common, label)
  }
  console.log('Verified', scenarios.length, 'synthetic OMOP populations and dates')
} else {
  for (const [expression] of scenarios) console.log(JSON.stringify(expression))
}
