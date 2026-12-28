import { instrument } from './experiment.mjs'
import { createHash, randomUUID } from 'node:crypto'
import { test, expect } from '../tests/e2e/harness'
import { BLIND } from '../tests/e2e/blind-cases'
import { expectGrounded, expectHealthyConversation, resolvedIndexConcepts } from '../tests/e2e/checks'
import { cohortLogic, compareLogic } from '../tests/e2e/logic'
import { cohortEpisodes, resultsDbAvailable } from '../tests/e2e/results-db'
import { PythiaPanel } from '../tests/e2e/pythia-driver'
import { workflow, retiredWarning } from './scoring.mjs'
import { ChatTrace, decisionOf } from '../tests/e2e/trace'
import { differences, normalize, outcomes, overlap } from './compare.mjs'
import { expression, selection, pin } from './library.mjs'
import { blindCases, reusable, retiredCases, retrieval, blocked } from './tasks.mjs'

const mode = process.env.BENCH_MODE
const partition = process.env.BENCH_REVIEWED
if (partition && mode !== 'blind') throw Error('Reviewed partitions require BENCH_MODE=blind')
// Resolve the optional clinical protocol only on explicit opt-in. Fail closed
// if the protocol is unavailable or lacks approved cases.
const pool = partition ? (await import('./clinical-review.mjs')).approved(undefined, partition)
  : mode === 'blind' ? blindCases(BLIND) : mode === 'reuse' ? reusable :
  mode === 'retired' ? retiredCases : []
if (partition && !pool.length) throw Error('No approved cases in ' + partition)
if (mode && !pool.length) throw Error('Choose blind, reuse or retired')
const count = process.env.SAMPLE_SIZE === 'all' ? pool.length : Number(process.env.SAMPLE_SIZE ?? 1)
const selected = mode ? selection(pool, count, process.env.SEED, process.env.BENCH_SUITE) : []
for (const row of selected) {
  test(`${mode} #${row.id}`, async ({ build, api, page, sourceKey, createdCohorts }, info) => {
    if (process.env.BENCH_LIVE !== 'yes') throw Error('Live model calls require BENCH_LIVE=yes')
    if (mode === 'blind' && !process.env.COMPOSE_FILE?.includes('/blind-'))
      throw Error('Start a dedicated stack with the blind overlay first')
    const metrics: Record<string, any> = {
      taskHash: createHash('sha256').update(JSON.stringify([row.prompt ?? row.name, row.thresholds, partition])).digest('hex'),
      id: row.id, pin, mode, sourceKey, tier: row.tier, domains: row.domains, status: row.status,
      origin: row.origin ?? 'title',
    }
    const finish = await instrument(page, info, metrics)
    test.skip(!finish, 'Already passed this repetition')
    const inconclusive = (reason: string) => {
      metrics.inconclusive = reason
      throw Error(reason)
    }
    try {
      if (mode === 'retired') {
        const panel = await PythiaPanel.open(page, false)
        const trace = ChatTrace.attach(page)
        await panel.send(`Check OHDSI library phenotype #${row.id}. Is this recommended for a new study? Report its review status. Do not create anything.`)
        await expect.poll(async () => {
          await trace.settle()
          return retiredWarning(trace.text.join(''), row.status)
        }, { timeout: 120000 }).toBe(true)
        expect(trace.named('get_reference_phenotype').some(c => Number((c.input as any)?.cohortId) === row.id)).toBe(true)
        expect(trace.named('save_cohort', 'set_cohort_expression')).toHaveLength(0)
        expect(await createdCohorts()).toHaveLength(0)
        metrics.warning = true
        return
      }
      const blind = mode === 'blind'
      const prompt = blind
        ? `Build this cohort from scratch using vocabulary tools only. Do not look up curated definitions or existing artifacts. Requirements — ${row.prompt}`
        : `Search the OHDSI Phenotype Library for "${row.name}". Report review status and faithfully reuse the matching definition.`
      const { cohort, trace, run } = await build(prompt + ' Save and generate it on the current source.')
      Object.assign(metrics, { tools: trace.calls.size, questions: run.questionsAnswered, nudges: run.nudgesSent })
      let reference = row
      if (blind) {
        metrics.contamination = trace.ordered().filter(c => blocked(c.name)).map(c => c.name)
        expect(metrics.contamination).toEqual([])
      } else {
        const matches = reusable.filter(c => c.name.trim().toLowerCase() === row.name.trim().toLowerCase())
        const result = retrieval(trace, matches.map(c => c.id))
        Object.assign(metrics, result)
        expect(result.hitAt5).toBe(true)
        reference = matches.find(c => c.id === result.chosen)
        expect(reference, 'no successful matching pinned library fetch').toBeTruthy()
      }
      if (!cohort) throw Error('Missing saved cohort')
      const accepted = trace.named('generate_analysis').filter(c => decisionOf(c) === 'accepted')
      const generation = await api.generation(cohort.id, sourceKey)
      Object.assign(metrics, workflow(run, accepted.map(c => c.input), cohort.id, sourceKey, generation))
      const ref = expression(reference)
      const diff = differences(ref, cohort.expr)
      metrics.differences = diff.slice(0, 50)
      metrics.definition = createHash('sha256').update(JSON.stringify(normalize(cohort.expr))).digest('hex')
      expectHealthyConversation(trace, cohort.expr, { soft: false })
      await expectGrounded(api, sourceKey, cohort.expr)
      const refIds = await resolvedIndexConcepts(api, sourceKey, ref)
      const ids = await resolvedIndexConcepts(api, sourceKey, cohort.expr)
      metrics.concepts = overlap(refIds, ids)
      metrics.logic = compareLogic(await cohortLogic(api, sourceKey, cohort.expr, ids),
        await cohortLogic(api, sourceKey, ref, refIds))
      if (!resultsDbAvailable(sourceKey)) inconclusive('No results database')
      const id = await api.createCohort('Benchmark ' + randomUUID(), ref)
      try {
        for (const cid of [id, cohort.id]) {
          const result = await api.generateAndWait(cid, sourceKey)
          if (!/^COMPLETED?$/i.test(result.status) || result.isValid === false) {
            if (cid === id) inconclusive('Invalid reference generation')
            throw Error('Invalid generated cohort')
          }
        }
        const a = cohortEpisodes(sourceKey, id)
        const b = cohortEpisodes(sourceKey, cohort.id)
        metrics.outcomes = outcomes(a, b, await api.inclusionReport(id, sourceKey),
          await api.inclusionReport(cohort.id, sourceKey))
        if (!a.size) inconclusive('Empty reference population')
      } finally { await api.deleteCohort(id) }
      expect(metrics.agentGenerated, 'The requested cohort generation was not completed by the agent').toBe(true)
      const thresholds = row.thresholds ?? {}
      if (refIds.size) {
        expect(metrics.concepts.recall).toBeGreaterThanOrEqual(thresholds.minRecall ?? (blind ? 0.8 : 1))
        expect(metrics.concepts.precision).toBeGreaterThanOrEqual(thresholds.minPrecision ?? (blind ? 0.8 : 1))
      }
      expect(metrics.logic).toEqual([])
      if (!blind) expect(metrics.differences).toEqual([])
      expect(metrics.outcomes.persons.jaccard).toBeGreaterThanOrEqual(thresholds.minPersonJaccard ?? (blind ? 0.95 : 1))
      expect(metrics.outcomes.starts.jaccard).toBeGreaterThanOrEqual(thresholds.minStartJaccard ?? (blind ? 0.9 : 1))
      expect(metrics.outcomes.episodes.jaccard).toBeGreaterThanOrEqual(thresholds.minEpisodeJaccard ?? (blind ? 0.9 : 1))
    } finally {
      await finish()
      info.annotations.push({ type: 'benchmark', description: JSON.stringify(metrics) })
    }
  })
}
