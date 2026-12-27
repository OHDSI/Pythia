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

if (process.argv.includes('--check')) {
  const rows = scenarios.map(() => [])
  for (const line of readFileSync(0, 'utf8').trim().split('\n')) {
    const [id, ...row] = line.split('|')
    rows[Number(id)-1].push(row.join('|'))
  }
  scenarios.forEach(([, expected], i) => assert.deepEqual(rows[i], expected))
  console.log('Verified', scenarios.length, 'synthetic OMOP populations and dates')
} else {
  for (const [expression] of scenarios) console.log(JSON.stringify(expression))
}
