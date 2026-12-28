import test from 'node:test'
import assert from 'node:assert/strict'
import { workflow, retiredWarning } from './scoring.mjs'
import { summarize } from './experiment.mjs'

test('harness generation cannot satisfy agent completion', () => {
  const input = { analysisType:'cohort', analysisId:2 }
  const score = (calls, run = { done:true }) => workflow(run, calls, 2, 'A', { status:'COMPLETE' })
  assert.equal(score([input]).autonomous, true)
  assert.equal(score([input], {done:true,nudgesSent:1}).autonomous, false)
  assert.equal(score([input], {done:false}).agentGenerated, false)
  for (const patch of [{ analysisId:3 }, { sourceKey:'B' }, { analysisType:'pathway' }])
    assert.equal(score([{...input,...patch}]).agentGenerated, false)
  assert.equal(score([]).agentGenerated, false)
  for (const generation of [undefined, { status:'FAILED' }, { status:'COMPLETE', isValid:false }])
    assert.equal(workflow({done:true}, [input], 2, 'A', generation).agentGenerated, false)
})

test('retired cases require a warning and can be reproducible without a definition', () => {
  assert.ok(retiredWarning('Deprecated. Avoid using this.', 'Deprecated'))
  assert.ok(!retiredWarning('Not deprecated. Avoid confusion.', 'Deprecated'))
  assert.ok(!retiredWarning('Withdrawn but recommended.', 'Withdrawn'))
  const row = {mode:'retired', warning:true, id:2, outcome:'passed'}
  assert.equal(summarize([row,row])[0].reproducibility, 1)
})
