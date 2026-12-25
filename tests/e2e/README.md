# Cohort creation e2e

Live end-to-end tests of the conversation with the LLM that builds a cohort.
A researcher asks Pythia for a cohort in the ATLAS UI. The test records the
whole conversation and checks how the agent got there and whether the saved
cohort has the right concepts and the right patients.

The eve evals in `agent/plugin/evals/` can't check this. Proposal tools
(`set_entry_event`, `add_criteria`, `save_cohort`, …) run on the client, and
`eve eval` has no way to answer them, so every eval stops at the first pending
proposal. Only ATLAS's cohort store applies proposals, so this suite runs the
real UI with **auto-approve** on, which accepts each proposal the same way a
click on Accept does.

## What is checked

**The conversation** (`trace.ts`, `checks.ts`). The test records the `/chat`
traffic: tool calls and server results from the response stream, and the
panel's answers to proposals from the next request. On that record it checks:

- there are no stream errors and no failed server tools
- every proposal was accepted and actually applied by ATLAS
- some vocabulary or library lookup happened before the first edit, and the
  steps ran in order: entry event, then save, then generate
- every concept id in a proposal was returned by an earlier tool call, not
  recalled from model memory
- the same edit was never accepted twice
- the saved cohort contains only concepts that appeared in the conversation

**The result**, read from WebAPI. The page can't be trusted here: the editor
shows unsaved cohorts too.

- the cohort was saved and its concepts are real, valid, standard vocabulary
  concepts
- **no library counterpart** (`cohort-creation.e2e.ts`): the concepts behind
  the index event and the ibuprofen criterion must resolve to exactly the
  expected ids on Eunomia, the age limit must be encoded, and generating the
  cohort finds patients
- **against validated phenotypes** (`reference-phenotypes.e2e.ts`): the cohort
  is compared with an OHDSI Phenotype Library definition (fixtures pinned to
  v3.37.0, the tag the agent reads). The comparison covers:
  - recall and precision of the resolved index concepts, and the concepts the
    reference excludes
  - the Jaccard overlap of the patients in both cohorts once each is generated
    on Eunomia, and of their episodes: (person, start date) for entry logic,
    (person, start, end) for the exit strategy
  - the logic of the definition itself (`logic.ts`): one episode per person or
    every event, the exit strategy, washout windows, prior-history exclusions
    and age limits, compared with the reference's

The scenarios range from single-condition index events (sinusitis,
pharyngitis, otitis media, GI hemorrhage) to definitions with real logic,
tagged `@complex`:

| Reference | Exercises |
|---|---|
| #1182 opioid exposure | drug entry event, exit when continuous exposure ends |
| #1186 urinary tract infection | 30-day washout, fixed-duration exit |
| #1197 GI bleeding | condition or procedure entry, 45-day washout, 7-day episodes |
| #1263 COPD | first event, drug entry at age 55 or older, no prior asthma, exit at end of observation |

The logic comparison exists because Eunomia cannot show most of this logic in
the data. Generated without its washout, #1186 yields exactly the same
episodes; #1263 without the asthma exclusion differs by four people, and
with every event instead of the first, or without its age limit, not at all.
Only exit strategies and event limits move the episode overlap. Eunomia also
has no usable lab values (the library's HbA1c ≤ 7% cohort, #976, finds no
one), so measurement-based entry events cannot be tested on it; see
"Limits" below.

Pythia can fetch library phenotypes itself, which would make that comparison
circular. So there are two kinds of library scenario:

- **blind**: the request rules the library out. The test fails if the agent
  adopts a curated definition (`get_reference_phenotype`, `use_concept_set`)
  or saves a concept it found only by searching curated definitions
  (`search_phenotypes`, `search_existing_concept_sets`) and in no vocabulary
  lookup; a search whose results it does not use is noted, not failed. The
  agent's own cohort is scored against the hidden reference.
- **reuse**: the request invites a library phenotype. The agent must fetch one,
  and the saved cohort must match the one it fetched exactly, with person
  Jaccard of at least 0.95.

`checks.selftest.e2e.ts` tests the checks themselves: each one gets a good
input and a bad one. It needs no model, takes about 10 seconds, and runs first.

## Running

```bash
npm ci
npm run e2e:assets            # build the plugin into frontend-assets/
sh scripts/start-stack.sh    # needs AWS_BEARER_TOKEN_BEDROCK in .env
npx playwright install chromium
npm run test:e2e              # all; or: npm run test:e2e -- -g blind
```

Each agent scenario takes several minutes of model time, and there are
eleven; `npm run test:e2e -- --grep @complex` runs only the four complex
references.
The browser fixture tracks IDs returned by successful cohort creation requests on its own page. Other clients’ cohorts stay untouched. The test cohorts and reference cohorts are deleted afterwards unless you set
`PYTHIA_E2E_KEEP=1`. The report has these attachments for each scenario:

- the tool-call list (`tool-calls.txt`)
- the full trace (`trace.json`)
- the transcript
- each saved cohort definition
- annotations with the concept, person, episode and logic scores

## Scorecard

`scorecard-reporter.ts` summarises every run in
`test-results/scorecard.md` and `scorecard.json`: per scenario its result,
attempts, duration and agent metrics, and for the reference phenotypes every
score above. In CI the Markdown is added to the job summary and both files
are in the `cohort-e2e-artifacts` upload. The thresholds describe a correct
cohort; they are not loosened to fit a run.

Environment variables: `PYTHIA_E2E_ATLAS_URL` (default `https://localhost`),
`PYTHIA_E2E_WEBAPI_URL` (default `http://localhost:8080/WebAPI`),
`PYTHIA_E2E_SOURCE_KEY` (default: the first CDM source),
`PYTHIA_E2E_COMPOSE_PROJECT` (default `atlas3-trex`; the person-level check
reads the results table through `docker compose exec`), and `ATLAS_USER` / `ATLAS_PASS` (default `admin` /
`admin`).

Reference scenarios require patient and episode evidence. An unavailable
results database, an explicitly invalid generation, or a reference with no
patients or episodes makes the comparison **inconclusive**. This fails the
test and excludes it from the pass count. The scorecard JSON includes the
reason. A built cohort with no patients against a populated reference scores
zero patient overlap.

CI runs the suite nightly in the `cohort-e2e` job of
`.github/workflows/agent-evals.yml`.

## Limits

- **Dataset.** Eunomia has 2,694 persons, a subset vocabulary and no lab
  values. It cannot reveal washouts or exclusions in the data, and it cannot
  host measurement-based or rarer phenotypes (diabetes, heart failure, atrial
  fibrillation). Pointing `PYTHIA_E2E_SOURCE_KEY` at a larger synthetic CDM
  (e.g. Synthea or SynPUF loaded as another WebAPI source) runs the same suite
  there; the thresholds are calibrated on Eunomia and would need a new
  calibration run.
- **Scope.** Only cohort building has a reference set. Concept-set search,
  characterization, incidence and pathway proposals have no validated
  answers to score against yet.
