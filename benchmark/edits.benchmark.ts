import { test, expect } from '../tests/e2e/harness'
import { cases, expression, sample } from './library.mjs'
import { edits } from './edits.mjs'
import { replay, type Step } from './replay'

const size = process.env.SAMPLE_SIZE ?? 'all'
for (const row of size === 'all' ? cases : sample(cases, Number(size), process.env.SEED)) {
  // Register names without retaining thousands of copied expressions.
  for (const label of Array.from(edits(expression(row)), x => x.label)) {
    for (const undo of [false, true]) {
      test(`#${row.id} ${label}${undo ? ' and undo' : ''}`, async ({ page, api, createdCohorts }) => {
        const ref = expression(row)
        const edit = Array.from(edits(ref)).find(x => x.label === label)!
        const steps: Step[] = [['edit_cohort_expression', { operations: edit.operations, summary: label }]]
        if (undo) steps.push(['edit_cohort_expression', { operations: edit.undo, summary: 'Undo ' + label }])
        expect(await replay(page, api, createdCohorts, ref, steps)).toEqual(undo ? ref : edit.expected)
      })
    }
  }
}
