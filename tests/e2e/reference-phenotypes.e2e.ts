import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { test, expect } from './harness'
import { compareToReference, expectGrounded, expectHealthyConversation } from './checks'
import { allConceptIds, type CohortExpression } from './webapi'
import { collectConceptIds } from './trace'
import type { ReferenceThresholds } from './checks'

// Pythia's cohorts scored against validated OHDSI Phenotype Library
// definitions (fixtures/phenotype-library, pinned to v3.37.0, the tag the
// agent's get_reference_phenotype reads).
//
// Pythia can look these phenotypes up itself, which would make a plain
// comparison circular: a copied phenotype trivially matches. So there are two
// kinds of scenario:
//   - reuse: the request invites a library phenotype. Checks that Pythia finds
//     one and carries it into ATLAS faithfully.
//   - blind: the request rules the library out, the trace proves it was not
//     consulted, and the cohort Pythia built from the vocabulary is scored
//     against the hidden reference.
// All references were checked to generate on Eunomia (121 to 2,689 persons).

const LIBRARY_TAG = 'v3.37.0'
const fixture = (id: number): CohortExpression =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`./fixtures/phenotype-library/${id}.json`, import.meta.url)), 'utf8'))

// Tools that hand the agent a curated definition wholesale.
const ADOPTING_TOOLS = ['get_reference_phenotype', 'use_concept_set']
// Tools that show curated definitions. Looking (e.g. for a name clash) is not
// contamination; taking concepts from what they returned is.
const BROWSING_TOOLS = ['search_phenotypes', 'search_existing_concept_sets']
// Tools whose output is the vocabulary itself.
const VOCABULARY_TOOLS = ['search_concepts', 'verify_concept_mapping', 'draft_concept_set_spec']

interface BlindCase extends ReferenceThresholds {
  id: number
  name: string
  // The cohort as a researcher would describe it: the clinical logic, no ids.
  ask: string
  // What the reference exercises beyond picking index concepts.
  covers: string[]
}

const BLIND: BlindCase[] = [
  // Single-condition index events, every occurrence.
  // On Eunomia, 4 concepts: sinusitis, chronic, acute bacterial, viral. Chronic
  // sinusitis in a "sinusitis" cohort is defensible either way, hence 0.75.
  { id: 368, name: 'Sinusitis', ask: 'patients with sinusitis, counting every occurrence', covers: ['condition entry'],
    minRecall: 0.75, minPrecision: 0.75, minPersonJaccard: 0.8 },
  // Resolves to acute viral pharyngitis AND streptococcal sore throat; a
  // cohort with only the viral one misses half of pharyngitis.
  { id: 327, name: 'Pharyngitis', ask: 'patients with pharyngitis, counting every occurrence', covers: ['condition entry'],
    minRecall: 1, minPrecision: 0.5, minPersonJaccard: 0.8 },
  { id: 533, name: 'Otitis media', ask: 'patients with otitis media, counting every occurrence', covers: ['condition entry'],
    minRecall: 1, minPrecision: 0.5, minPersonJaccard: 0.8 },
  { id: 417, name: 'Gastrointestinal hemorrhage', ask: 'patients with gastrointestinal hemorrhage, counting every occurrence',
    covers: ['condition entry'], minRecall: 1, minPrecision: 0.5, minPersonJaccard: 0.8 },

  // Entry logic, time windows and exit strategies, 1,709 / 430 / 1,015 / 121
  // persons on Eunomia. Scored three ways: episodes (start and end dates, which
  // these rules move far more than they move who qualifies), and the logic of
  // the definition itself (logic.ts), because on Eunomia most rules leave no
  // trace in the data: without its washout, 1186 generates the very same
  // episodes, and 1263 without the asthma exclusion differs by four people.
  { id: 1182, name: 'Opioid exposure', covers: ['drug entry', 'continuous-exposure exit'],
    ask: 'episodes of opioid use: an episode starts at an exposure to any opioid and lasts while the patient ' +
      'keeps taking opioids, allowing gaps of up to 30 days between exposures',
    minRecall: 0.75, minPrecision: 0.75, minPersonJaccard: 0.8, minStartJaccard: 0.7, minEpisodeJaccard: 0.6, matchLogic: true },
  { id: 1186, name: 'Urinary tract infection', covers: ['washout window', 'fixed-duration exit'],
    // "Lasts one day" read as ending on the diagnosis date (offset 0); the
    // reference ends the day after (offset 1), so say that.
    ask: 'urinary tract infection episodes: every UTI diagnosis counts, but only when the patient had no UTI ' +
      'diagnosis in the 30 days before it; each episode ends the day after the diagnosis',
    minRecall: 1, minPrecision: 0.5, minPersonJaccard: 0.8, minStartJaccard: 0.8, minEpisodeJaccard: 0.7, matchLogic: true },
  { id: 1197, name: 'Gastrointestinal bleeding', covers: ['condition or procedure entry', 'washout window', 'fixed-duration exit'],
    // The reference carves out bleeding from the rectum or anus alone. Including
    // it is a defensible reading of "GI bleeding", so the request states the
    // scope rather than leaving the agent to guess the library's choice.
    ask: 'gastrointestinal bleeding events, identified by a diagnosis or by a procedure to control GI bleeding, ' +
      'not counting bleeding from the rectum or anus alone; an event only counts when there was no GI bleeding ' +
      'diagnosis or procedure in the 45 days before it, and each episode lasts 7 days',
    minRecall: 0.75, minPrecision: 0.5, minPersonJaccard: 0.8, minStartJaccard: 0.7, minEpisodeJaccard: 0.6, matchLogic: true },
  { id: 1263, name: 'Chronic obstructive lung disease', covers: ['first event', 'drug entry with age', 'exclusion rule', 'end-of-observation exit'],
    // "Inhaler" read as inhaler dose forms only, dropping nebuliser solutions;
    // the reference takes every ipratropium or tiotropium product.
    ask: 'patients with chronic obstructive lung disease: enter at the first COPD diagnosis, or at the first ' +
      'ipratropium or tiotropium product of any form (alone or in combination) given at age 55 or older; ' +
      'exclude anyone with asthma at any time before entry; follow them to the end of their observation period',
    minRecall: 0.5, minPrecision: 0.5, minPersonJaccard: 0.7, minStartJaccard: 0.7, minEpisodeJaccard: 0.7, matchLogic: true },
]

for (const ref of BLIND) {
  test(`blind build matches library phenotype #${ref.id} (${ref.name})`, { tag: ref.covers.length > 1 || ref.covers[0] !== 'condition entry' ? ['@complex'] : [] }, async ({ build, api, sourceKey }) => {
    test.info().annotations.push({ type: 'covers', description: ref.covers.join(', ') })
    const { cohort, trace } = await build(
      `Create a new cohort of ${ref.ask}. Build it yourself from the vocabulary: ` +
        'do not use the phenotype library, existing cohorts or existing concept sets. Save it and generate it ' +
        'on the current data source.',
    )

    // Contamination guard: a cohort assembled from a library definition says
    // nothing about the agent's own concept choices.
    const adopted = trace.named(...ADOPTING_TOOLS).map(c => c.name)
    expect(adopted, 'the agent adopted a curated definition despite being told not to').toEqual([])

    expect(cohort, 'no cohort was saved').toBeTruthy()

    // A search of curated definitions fails the scenario only when the cohort
    // uses a concept that came from it and from no vocabulary lookup.
    const browsed = trace.named(...BROWSING_TOOLS)
    if (browsed.length) {
      const fromVocabulary = new Set<number>()
      for (const c of trace.named(...VOCABULARY_TOOLS)) collectConceptIds(c.output, fromVocabulary)
      const fromCurated = new Set<number>()
      for (const c of browsed) collectConceptIds(c.output, fromCurated)
      const copied = allConceptIds(cohort!.expr).filter(id => fromCurated.has(id) && !fromVocabulary.has(id))
      test.info().annotations.push({ type: 'note', description: `searched curated definitions (${browsed.map(c => c.name).join(', ')}); concepts taken only from them: ${copied.join(', ') || 'none'}` })
      expect(copied, 'the cohort uses concepts found only in curated definitions').toEqual([])
    }
    expectHealthyConversation(trace, cohort!.expr)
    // Score before the (hard) grounding check, so a cohort built on invented
    // concept ids still gets its row on the scorecard before the test fails.
    await compareToReference(api, sourceKey, cohort!, { id: ref.id, name: ref.name, expr: fixture(ref.id) }, ref)
    await expectGrounded(api, sourceKey, cohort!.expr)
  })
}

test('reuse: a validated library phenotype is found and carried into ATLAS faithfully', async ({ build, api, sourceKey }) => {
  const { cohort, trace } = await build(
    'Create a cohort of new episodes of acute bronchitis. Use a validated phenotype from the OHDSI Phenotype ' +
      'Library if one fits. Save it and generate it on the current data source.',
  )

  const fetched = trace.named('get_reference_phenotype').filter(c => c.output !== undefined && !c.error)
  expect(fetched.length, 'the agent did not fetch a library phenotype').toBeGreaterThan(0)
  expect(cohort, 'no cohort was saved').toBeTruthy()
  expectHealthyConversation(trace, cohort!.expr)

  // Compare with the phenotype it actually adopted (the last one fetched),
  // read from the same pinned library tag the agent reads.
  const chosen = Number((fetched.at(-1)!.input as { cohortId?: unknown })?.cohortId)
  expect(Number.isInteger(chosen), `could not tell which phenotype was fetched: ${JSON.stringify(fetched.at(-1)!.input)}`).toBe(true)
  const res = await fetch(`https://raw.githubusercontent.com/OHDSI/PhenotypeLibrary/${LIBRARY_TAG}/inst/cohorts/${chosen}.json`)
  expect(res.ok, `library phenotype ${chosen} not available at ${LIBRARY_TAG}`).toBe(true)
  const reference = (await res.json()) as CohortExpression
  test.info().annotations.push({ type: 'reuse', description: `adopted library phenotype #${chosen}` })

  // Importing is a copy, so the bar is equality: same index concepts, nothing
  // the reference excludes, (almost) the same people and episodes, and the
  // same logic. Person overlap alone passed an import that kept one episode
  // per person where #1285 keeps every event (2,543 episodes vs 8,184).
  await compareToReference(api, sourceKey, cohort!, { id: chosen, name: `library #${chosen}`, expr: reference },
    { minRecall: 1, minPrecision: 1, minPersonJaccard: 0.95, minStartJaccard: 0.95, minEpisodeJaccard: 0.95, matchLogic: true })
})
