import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { settings, budget, usage, bill, summarize } from './experiment.mjs'

test('a fresh worker cannot reset the request cap', () => {
  assert.throws(() => settings({}))
  const dir = mkdtempSync(join(tmpdir(), 'quota-'))
  const a = budget(dir, 2), b = budget(dir, 2)
  assert.deepEqual([a(), b(), a(), budget(dir, 2)()], [true, true, false, false])
})

test('missing stream usage stays unknown and totals count only the final frame', () => {
  const stream = 'data: {"type":"finish","usage":{"inputTokens":300,"outputTokens":100}}\ndata: [DONE]'
  assert.equal(bill(1, [usage(stream)], [1, 2]).estimatedUsd, 0.0005)
  assert.equal(bill(2, [usage(stream), usage('')], [1, 2]).estimatedUsd, null)
})

test('compare repeated runs per model and treat missing output as unstable', () => {
  const row = { id: 1, outcome: 'passed', definition: 'a', model: 'one' }
  const other = { ...row, model: 'two' }
  const result = summarize([row, row, other, { ...other, outcome: 'failed' }])
  assert.deepEqual(result.map(r => r.reproducibility), [1, 0])
})

test('request interception meters calls and resumes completed repetitions without inference', async () => {
  const { instrument } = await import('./experiment.mjs')
  const { writeFileSync } = await import('node:fs')
  const root = mkdtempSync(join(tmpdir(), 'experiment-'))
  const env = { BENCH_RUN: 'test', BAO_AGENT_MODEL_SPEC: 'stub', BENCH_MAX_REQUESTS: '1',
    BENCH_INPUT_USD: '1', BENCH_OUTPUT_USD: '2' }
  const prior = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]))
  Object.assign(process.env, env)
  try {
    let intercept, respond
    const page = {
      route(pattern, fn) {
        assert.match('https://localhost/WebAPI/trex/pythia/chat', pattern)
        intercept = fn
      },
      on(name, fn) { assert.equal(name, 'response'); respond = fn },
    }
    const info = { repeatEachIndex: 0, annotations: [] }
    const row = { mode: 'blind', id: 327 }
    const finish = await instrument(page, info, row, root)
    const request = () => ({ method: () => 'POST' })
    const route = { request, continue: () => 200, fulfill: r => r.status }
    assert.equal(intercept(route), 200)
    respond({ request, url: () => '/pythia/chat', ok: () => true,
      text: async () => 'data: {"type":"finish","usage":{"inputTokens":10,"outputTokens":20}}' })
    await finish()
    assert.deepEqual(row.tokens, [10, 20])
    assert.equal(row.requests, 1)
    writeFileSync(info.annotations[0].description, JSON.stringify({ ...row, outcome: 'passed' }))
    assert.equal(await instrument(page, info, { mode: 'blind', id: 327 }, root), null)
    const next = { mode: 'blind', id: 328 }
    await instrument(page, info, next, root)
    assert.equal(intercept(route), 429)
    assert.equal(next.exhausted, true)
  } finally {
    for (const [k, v] of Object.entries(prior)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
})
