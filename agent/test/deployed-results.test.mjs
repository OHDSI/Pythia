// Run the exact plugin Compose mounts, including generated wrapper imports.
import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'

registerHooks({
  resolve(name, ctx, next) {
    return name === 'eve/tools'
      ? { url: new URL('./eve_tools_stub.mjs', import.meta.url).href, shortCircuit: true }
      : next(name, ctx)
  },
})
const { default: analysis } = await import('../plugin/agent/tools/get_analysis_results.js')
const { default: generation } = await import('../plugin/agent/tools/get_cohort_generation_summary.js')
const run = () => analysis.execute({ analysisId: 12, analysisType: 'characterization', sourceKey: 'A' }, {})

function stub(t, result) {
  t.mock.method(globalThis, 'fetch', async url => {
    const path = new URL(url).pathname
    if (path.endsWith('/result')) return result()
    if (path.endsWith('/source/sources')) return Response.json([{ sourceId: 1, sourceKey: 'A' }])
    if (path.endsWith('/generation')) return Response.json([{ id: 8, sourceKey: 'A', status: 'COMPLETED' }])
    if (path.endsWith('/ir/12/info')) return Response.json([{ executionInfo: { id: { sourceId: 1 }, status: 'COMPLETE' } }])
    if (path.endsWith('/ir/12')) return Response.json({ expression: JSON.stringify({ targetIds: [1,2,3,4], outcomeIds: [5,6,7,8] }) })
    if (path.includes('/report/')) return Response.json({ summary: { totalPersons: 20, cases: 5, timeAtRisk: 15 } })
    if (path.endsWith('/info')) return Response.json([{ id: { sourceId: 1 }, status: 'COMPLETE', personCount: 50, isValid: false }])
    return Response.json([])
  })
}

test('invalid generations, stored prevalence and all incidence pairs', async t => {
  stub(t, () => Response.json([{ cohortId: 20, analysisName: 'Conditions', resultType: 'PREVALENCE',
    covariateId: 1, covariateName: 'Diabetes', count: 90, avg: 0.9 }]))
  assert.match((await generation.execute({ cohortId: 12, sourceKey: 'A' }, {})).error, /invalid/i)
  const cc = await run()
  assert.equal(cc.summary.cohorts[0].analyses.Conditions[0].pct, 90)
  assert.equal(cc.provenance['execution-id'], 8)
  const ir = await analysis.execute({ analysisId: 12, analysisType: 'incidenceRate', sourceKey: 'A' }, {})
  assert.equal(ir.results.length, 16)
})

for (const [name, respond, code] of [
  ['unavailable', () => new Response(null, { status: 503 }), 503],
  ['offline', () => { throw Error('offline') }, 0],
  ['malformed', () => Response.json({}), 200],
]) {
  test(name + ' report cannot support an empty-population claim', async t => {
    stub(t, respond)
    const out = await run()
    assert.equal(out.status, code)
    assert.match(out.error, /unavailable/i)
    assert.equal(out.summary, undefined)
  })
}

test('a successful empty array is a genuine empty report', async t => {
  stub(t, () => Response.json([]))
  assert.equal((await run()).summary['result-rows'], 0)
})
