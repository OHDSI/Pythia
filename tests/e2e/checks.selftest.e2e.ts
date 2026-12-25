import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { test, expect } from './harness'
import { compareToReference, expectHealthyConversation } from './checks'
import { jaccard } from './results-db'
import { ChatTrace } from './trace'
import type { CohortExpression } from './webapi'

// Tests for the checks, not for Pythia: a check that never fails proves
// nothing, so each one is shown a good and a bad input. Needs no model, only
// WebAPI for the reference comparison. Runs in seconds.

const sse = (...events: object[]) => events.map(e => `data: ${JSON.stringify(e)}`).join('\n') + '\ndata: [DONE]\n'
const call = (id: string, toolName: string, input: object) => ({ type: 'tool-input-available', toolCallId: id, toolName, input })
const out = (id: string, output: unknown) => ({ type: 'tool-output-available', toolCallId: id, output })
const clientResult = (id: string, name: string, input: object, output: object) =>
  ({ type: `tool-${name}`, toolCallId: id, state: 'output-available', input, output })
const accepted = { decision: 'accepted' }
const strict = { soft: false }

// A conversation: server stream first, then the client's answers to the
// proposals as they appear in the next request's history.
function conversation(stream: object[], answers: object[]): ChatTrace {
  const t = new ChatTrace()
  t.ingestStream(sse(...stream))
  t.ingestRequest({ messages: [{ role: 'assistant', parts: answers }] })
  return t
}

const search = [
  call('s1', 'search_concepts', { query: 'gastrointestinal hemorrhage' }),
  out('s1', { results: [{ conceptId: 192671, conceptName: 'Gastrointestinal hemorrhage' }] }),
]
const entry = { conceptId: 192671, conceptName: 'Gastrointestinal hemorrhage', domain: 'Condition', includeDescendants: true }
const savedExpr = {
  ConceptSets: [{ id: 0, name: 'GI', expression: { items: [{ concept: { CONCEPT_ID: 192671 }, includeDescendants: true }] } }],
  PrimaryCriteria: { CriteriaList: [{ ConditionOccurrence: { CodesetId: 0 } }] },
} as unknown as CohortExpression

function good(): ChatTrace {
  return conversation(
    [...search, call('p1', 'set_entry_event', entry), call('p2', 'save_cohort', { name: 'GI' }), call('p3', 'generate_analysis', { analysisType: 'cohort', analysisId: 5 })],
    [clientResult('p1', 'set_entry_event', entry, accepted), clientResult('p2', 'save_cohort', {}, { decision: 'accepted', savedId: 5 }),
      clientResult('p3', 'generate_analysis', {}, accepted)],
  )
}

test.describe('conversation checks', () => {
  test('pass a well-formed build', () => {
    const t = good()
    expect(t.ordered().map(c => c.name)).toEqual(['search_concepts', 'set_entry_event', 'save_cohort', 'generate_analysis'])
    expectHealthyConversation(t, savedExpr, strict)
  })

  const gate = { instruction: 'Step "Add criteria" (add-criteria) must complete before this one. Do that step first.' }
  const window = { priorDays: 365, postDays: 0 }
  test('pass a proposal the plan gate refused and the agent then redid', () => {
    expectHealthyConversation(conversation(
      [...search, call('p1', 'set_entry_event', entry), call('g1', 'set_observation_window', window), call('g2', 'set_observation_window', window), call('p2', 'save_cohort', {})],
      [clientResult('p1', 'set_entry_event', entry, accepted), clientResult('g1', 'set_observation_window', window, gate),
        clientResult('g2', 'set_observation_window', window, accepted), clientResult('p2', 'save_cohort', {}, accepted)],
    ), savedExpr, strict)
  })
  test('fail on a gate-refused proposal that is never applied', () => {
    expect(() => expectHealthyConversation(conversation(
      [...search, call('p1', 'set_entry_event', entry), call('g1', 'set_observation_window', window), call('p2', 'save_cohort', {})],
      [clientResult('p1', 'set_entry_event', entry, accepted), clientResult('g1', 'set_observation_window', window, gate), clientResult('p2', 'save_cohort', {}, accepted)],
    ), savedExpr, strict)).toThrow(/never applied afterwards/)
  })

  const bad: [string, () => ChatTrace, RegExp][] = [
    ['a lookup with no proposals', () => conversation(search, []), /never proposed a change/],
    ['an ungrounded concept id', () => conversation(
      [...search, call('p1', 'set_entry_event', { ...entry, conceptId: 4000001 }), call('p2', 'save_cohort', {})],
      [clientResult('p1', 'set_entry_event', {}, accepted), clientResult('p2', 'save_cohort', {}, accepted)],
    ), /concept ids no tool had returned/],
    ['a rejected expression patch', () => conversation(
      [...search, call('p1', 'edit_cohort_expression', {}), call('p2', 'save_cohort', {})],
      [clientResult('p1', 'edit_cohort_expression', {}, { decision: 'rejected' }), clientResult('p2', 'save_cohort', {}, accepted)],
    ), /not accepted/],
    ['a rejected proposal', () => conversation(
      [...search, call('p1', 'set_entry_event', entry), call('p2', 'save_cohort', {})],
      [clientResult('p1', 'set_entry_event', entry, { decision: 'rejected' }), clientResult('p2', 'save_cohort', {}, accepted)],
    ), /not accepted/],
    ['a proposal ATLAS failed to apply', () => conversation(
      [...search, call('p1', 'set_entry_event', entry), call('p2', 'save_cohort', {})],
      [clientResult('p1', 'set_entry_event', entry, { decision: 'accepted', applied: false, error: 'x' }), clientResult('p2', 'save_cohort', {}, accepted)],
    ), /not accepted or not applied/],
    ['editing before any lookup', () => conversation(
      [call('p1', 'set_entry_event', entry), ...search, call('p2', 'save_cohort', {})],
      [clientResult('p1', 'set_entry_event', entry, accepted), clientResult('p2', 'save_cohort', {}, accepted)],
    ), /no vocabulary\/library lookup/],
    ['saving before the entry event', () => conversation(
      [...search, call('p2', 'save_cohort', {}), call('p1', 'set_entry_event', entry)],
      [clientResult('p1', 'set_entry_event', entry, accepted), clientResult('p2', 'save_cohort', {}, accepted)],
    ), /save_cohort came before/],
    ['the same edit accepted twice', () => conversation(
      [...search, call('p1', 'set_entry_event', entry), call('p9', 'set_entry_event', entry), call('p2', 'save_cohort', {})],
      [clientResult('p1', 'set_entry_event', entry, accepted), clientResult('p9', 'set_entry_event', entry, accepted), clientResult('p2', 'save_cohort', {}, accepted)],
    ), /accepted twice/],
    ['a failing server tool', () => conversation(
      [...search, call('e1', 'search_concepts', { query: 'x' }), { type: 'tool-output-error', toolCallId: 'e1', errorText: 'HTTP 500' },
        call('p1', 'set_entry_event', entry), call('p2', 'save_cohort', {})],
      [clientResult('p1', 'set_entry_event', entry, accepted), clientResult('p2', 'save_cohort', {}, accepted)],
    ), /server tools failed/],
    ['a stream error', () => { const t = good(); t.ingestStream(sse({ type: 'error', errorText: 'An error occurred.' })); return t }, /stream reported errors/],
  ]
  for (const [name, make, message] of bad) {
    test(`fail on ${name}`, () => {
      expect(() => expectHealthyConversation(make(), savedExpr, strict)).toThrow(message)
    })
  }

  test('fail on a saved concept the conversation never surfaced', () => {
    const stray = structuredClone(savedExpr)
    stray.ConceptSets[0].expression.items.push({ concept: { CONCEPT_ID: 4000002 } })
    expect(() => expectHealthyConversation(good(), stray, strict)).toThrow(/never appeared in the conversation/)
  })

  test('read concept ids from tool outputs wrapped as JSON text', () => {
    const t = new ChatTrace()
    t.ingestStream(sse(call('s', 'get_reference_phenotype', { cohortId: 1 }),
      out('s', { content: [{ type: 'text', text: JSON.stringify({ ConceptSets: [{ expression: { items: [{ concept: { CONCEPT_ID: 4283893 } }] } }] }) }] })))
    expect(t.groundedConceptIds().has(4283893)).toBe(true)
  })
})

// The reference comparison against real Eunomia data: a cohort with only
// viral pharyngitis must fail against the library's pharyngitis (which also
// covers streptococcal sore throat), and the reference itself must pass.
test.describe('reference comparison', () => {
  const pharyngitis = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/phenotype-library/327.json', import.meta.url)), 'utf8')) as CohortExpression
  const thresholds = { minRecall: 1, minPrecision: 0.5, minPersonJaccard: 0.8 }

  async function saved(api: import('./webapi').WebApi, expr: CohortExpression) {
    const id = await api.createCohort(`e2e selftest ${Date.now()}`, expr)
    return { id, expr }
  }

  test('pass the reference against itself', async ({ api, sourceKey }) => {
    const built = await saved(api, pharyngitis)
    try {
      await compareToReference(api, sourceKey, built, { id: 327, name: 'Pharyngitis', expr: pharyngitis }, thresholds, strict)
    } finally { await api.deleteCohort(built.id) }
  })

  test('fail a cohort that misses part of the phenotype', async ({ api, sourceKey }) => {
    const narrow = structuredClone(pharyngitis)
    narrow.ConceptSets[0].expression.items = [{ concept: { CONCEPT_ID: 4112343, CONCEPT_NAME: 'Acute viral pharyngitis' }, includeDescendants: true }]
    const built = await saved(api, narrow)
    try {
      await expect(compareToReference(api, sourceKey, built, { id: 327, name: 'Pharyngitis', expr: pharyngitis }, thresholds, strict))
        .rejects.toThrow(/miss reference concepts [\d, ]*\b28060\b/)
    } finally { await api.deleteCohort(built.id) }
  })

  test('fail a cohort that finds different people', async ({ api, sourceKey }) => {
    // Right concepts on paper, but limited to women: recall and precision
    // pass, so only the person-level check can catch it. (An age cut does not
    // work on every source: in SynPUF nearly everyone is over 65.)
    const women = structuredClone(pharyngitis) as any
    women.InclusionRules = [{ name: 'women only', expression: { Type: 'ALL', CriteriaList: [], DemographicCriteriaList: [{ Gender: [{ CONCEPT_ID: 8532, CONCEPT_NAME: 'FEMALE' }] }], Groups: [] } }]
    const built = await saved(api, women)
    try {
      await expect(compareToReference(api, sourceKey, built, { id: 327, name: 'Pharyngitis', expr: pharyngitis }, thresholds, strict))
        .rejects.toThrow(/disagree on who qualifies/)
    } finally { await api.deleteCohort(built.id) }
  })

  // Same concepts, same people, different episodes: the scoring for washouts
  // and exit strategies has to see what person overlap cannot.
  const uti = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/phenotype-library/1186.json', import.meta.url)), 'utf8')) as CohortExpression
  const episodic = { minRecall: 1, minPrecision: 1, minPersonJaccard: 0.95, minStartJaccard: 0.95, minEpisodeJaccard: 0.95 }

  test('empty evidence cannot score as a perfect match', () => {
    expect(() => jaccard(new Set(), new Set())).toThrow(/undefined/)
    expect(jaccard(new Set(), new Set([1]))).toBe(0)
  })

  test('completed invalid generation blocks even a soft comparison', async ({ api, sourceKey }) => {
    const built = await saved(api, pharyngitis)
    try {
      api.generateAndWait = async () => ({ status: 'COMPLETE', personCount: 123, isValid: false })
      await expect(compareToReference(api, sourceKey, built, { id: 327, name: 'Pharyngitis', expr: pharyngitis }, thresholds))
        .rejects.toThrow(/Inconclusive.*Invalid generation/)
    } finally { await api.deleteCohort(built.id) }
  })

  test('reject failed generation before comparing empty patient sets', async ({ api, sourceKey }) => {
    const built = await saved(api, pharyngitis)
    try {
      api.generateAndWait = async () => ({ status: 'FAILED', personCount: null, isValid: false, failMessage: 'synthetic failure' })
      await expect(compareToReference(api, sourceKey, built, { id: 327, name: 'Pharyngitis', expr: pharyngitis }, thresholds, strict))
        .rejects.toThrow(/Generation failed.*synthetic failure/)
    } finally { await api.deleteCohort(built.id) }
  })

  for (const id of [368, 417, 533, 1182, 1186, 1197, 1263, 1285]) {
    test(`pass library phenotype ${id} against itself`, async ({ api, sourceKey }) => {
      const expr = JSON.parse(readFileSync(fileURLToPath(new URL(`./fixtures/phenotype-library/${id}.json`, import.meta.url)), 'utf8')) as CohortExpression
      const built = await saved(api, expr)
      try {
        await compareToReference(api, sourceKey, built, { id, name: `#${id}`, expr }, { ...episodic, matchLogic: true }, strict)
      } finally { await api.deleteCohort(built.id) }
    })
  }

  test('fail a cohort that drops the washout window', async ({ api, sourceKey }) => {
    // On Eunomia no UTI repeats within 30 days, so the generated episodes are
    // identical without the washout: only the logic comparison can see it.
    const noWashout = structuredClone(uti) as any
    noWashout.InclusionRules = []
    const built = await saved(api, noWashout)
    try {
      await expect(compareToReference(api, sourceKey, built, { id: 1186, name: 'UTI', expr: uti }, { ...episodic, matchLogic: true }, strict))
        .rejects.toThrow(/washout: reference requires no earlier index event within 30 days; built has none/)
    } finally { await api.deleteCohort(built.id) }
  })

  test('fail a cohort that drops an exclusion or an age limit', async ({ api, sourceKey }) => {
    const copd = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/phenotype-library/1263.json', import.meta.url)), 'utf8')) as CohortExpression
    const loose = structuredClone(copd) as any
    loose.InclusionRules = []
    for (const c of loose.PrimaryCriteria.CriteriaList) if (c.DrugExposure) delete c.DrugExposure.Age
    const built = await saved(api, loose)
    const lenient = { minRecall: 1, minPrecision: 1, minPersonJaccard: 0.9, matchLogic: true }
    try {
      await expect(compareToReference(api, sourceKey, built, { id: 1263, name: 'COPD', expr: copd }, lenient, strict))
        .rejects.toThrow(/excludes prior .{1,3}Asthma.{1,3} \(any time\); built does not \| age \(DrugExposure\): reference >= 55, built none/)
    } finally { await api.deleteCohort(built.id) }
  })

  test('accept an era-collapse encoding of a continuous-exposure exit', async ({ api, sourceKey }) => {
    // Exposure end plus 30-day era merging describes the same episodes as the
    // opioid reference's 30-day-gap custom era.
    const opioids = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/phenotype-library/1182.json', import.meta.url)), 'utf8')) as CohortExpression
    const collapsed = structuredClone(opioids) as any
    collapsed.EndStrategy = { DateOffset: { DateField: 'EndDate', Offset: 0 } }
    collapsed.CollapseSettings = { CollapseType: 'ERA', EraPad: 30 }
    const built = await saved(api, collapsed)
    try {
      await compareToReference(api, sourceKey, built, { id: 1182, name: 'Opioids', expr: opioids },
        { minRecall: 1, minPrecision: 1, minPersonJaccard: 0.95, matchLogic: true }, strict)
    } finally { await api.deleteCohort(built.id) }
  })

  test('fail a cohort with the wrong exit strategy', async ({ api, sourceKey }) => {
    // Same entries, but episodes run 30 days instead of one.
    const longer = structuredClone(uti) as any
    longer.EndStrategy = { DateOffset: { DateField: 'StartDate', Offset: 30 } }
    const built = await saved(api, longer)
    try {
      await expect(compareToReference(api, sourceKey, built, { id: 1186, name: 'UTI', expr: uti }, episodic, strict))
        .rejects.toThrow(/episodes end on different days/)
    } finally { await api.deleteCohort(built.id) }
  })
})
