# Phenotype benchmark

From the repository root with Node 24 and Python 3, run
`python3 benchmark/prepare.py` and `node --test benchmark/*.test.mjs`.
Pass an existing clean PhenotypeLibrary checkout as the first argument to
avoid downloading. The ignored cache contains v3.37.0 expressions and a
manifest with content hashes, clinical domains, review status, exit strategy,
temporal depth tags, rule counts and concept counts.

Complexity is a sampling heuristic. Multiple rules, nested temporal criteria,
censoring or over 100 concept items qualify as complex. Other tagged or
single-rule designs are intermediate. All others are simple. Use all statuses
for software fidelity. Only Accepted denotes library acceptance.

## Fidelity

Run `npm ci` and `npx vitest run --config benchmark/vitest.config.mjs`
to pass all definitions through panel approval with a recording host.
With the disposable demo stack and Chromium installed, run
`npx playwright test -c benchmark/playwright.config.ts fidelity` to verify
real ATLAS persistence. Use SAMPLE_SIZE and SEED for a smaller stratified
sample or Playwright --shard=1/8 on isolated stacks. Browser runs reuse
the existing harness's scoped cleanup and URL environment variables.

## Comparisons

Fidelity requires exact round trips. The conservative semantic comparison
also handles renumbered concept sets, reordered Boolean operands and renamed
concepts. It retains inclusion order and flags unfamiliar encodings for
review. A mismatch is evidence to investigate, not proof of clinical error.
Person-days sum inclusive OMOP episode dates. Missing attrition and empty
reference populations have null agreement. Keep aggregate metrics only.

## Clinical mutations

Run `node benchmark/mutations.mjs` to exercise ten families of deliberate
changes. The report measures structural detection, not the fraction of edits
that change an actual patient population. The SQLite test uses a minimal,
isolated OMOP subset for one design derived from #1186. It exercises
364/365/366-day lookback, washout and follow-up independently of Eunomia.
It does not implement a general Circe compiler.

## Edits

The Node tests check the intended edits and inverse operations across the
library. For the actual ATLAS patch implementation use
`SAMPLE_SIZE=1 npx playwright test -c benchmark/playwright.config.ts edits`.
Each edit and its undo are saved in separate scenarios. Remove SAMPLE_SIZE
for the full matrix. Use --grep to focus on a specific change.

## Live tasks

Use disposable demo stacks only. The live suite is disabled without BENCH_MODE.
Use `BENCH_MODE=blind SAMPLE_SIZE=all npx playwright test -c benchmark/playwright.config.ts live --list`
to inspect the planned cases offline. Modes are reuse (1,080 active titles),
retired (23 status checks) and blind (8 existing authored prompts and 120
deduplicated description prompts). The latter are exploratory, derived from
library prose and awaiting independent clinical review. Training exposure is
unknown. Matching titles allow multiple IDs. Rank uses the first search.
Any prohibited tool call disqualifies a blind build.

Before starting an isolated blind stack, export
`COMPOSE_FILE="$PWD/docker-compose.yml:$(node benchmark/blind-stack.mjs)"`.
This mounts a temporary plugin without curated lookup, existing artifacts,
web, subagent and browser tools. Do not reuse an already running normal stack.
Live execution requires model credentials, BENCH_LIVE=yes and the correct
BENCH_MODE. Results use synthetic data and the test harness's owned-cohort
cleanup. A failed or empty reference is inconclusive. Blind cases use
existing case thresholds where available. The defaults are 80% index concept
precision/recall, 95% subject agreement and 90% start and episode agreement.
Reuse requires exact agreement. Additional structural differences on blind
cases are for investigation, since alternate encodings may be equivalent.

## Experiments

Give each model its own fresh stack. Set BAO_AGENT_MODEL_SPEC to the deployed
model before boot and keep the same source, SEED, SAMPLE_SIZE and library
revision for each comparison. Example after preparing the stack:

```sh
BENCH_LIVE=yes BENCH_MODE=reuse BENCH_RUN=pilot BENCH_MAX_REQUESTS=60 \
  BENCH_COMMIT="$(git rev-parse HEAD)" SAMPLE_SIZE=2 SEED=study-1 \
  npx playwright test -c benchmark/playwright.config.ts live --repeat-each=3
```

Export BENCH_INPUT_USD and BENCH_OUTPUT_USD as the model's per-million-token
rates first. The hard limit is on chat POSTs per run/model/mode in the same
filesystem. It cannot bound internal provider requests or dollars. Set a
provider-side spending cap. Use one shared runs directory for resume.
Successful cases are skipped on restart. Missing usage stays unknown, never
free. Estimates exclude caching discounts and internal calls hidden by the
provider. JSON checkpoints contain aggregate measurements, not patient rows.
Reproducibility requires every observed repeat to pass with identical
normalized definition hashes. A single run cannot establish stability.

## CI and dashboard

The Phenotype benchmark workflow checks the library, panel, mutations and
sample browser edits on pull requests. Nightly fidelity uses eight isolated
stacks. The full edit matrix is available via workflow dispatch (32 shards).
Run `node benchmark/dashboard.mjs benchmark/runs [previous/scorecard.json]`
to write Markdown and JSON under benchmark/runs/dashboard. Local runs
should use a fresh runs directory per comparison, preserving the previous
scorecard separately. The report shows per-model and per-group metrics,
including separate prompt sources, clinical domains and library status.
Regressions compare previously passing cases on the same source key, model,
library, mode, case, origin and repetition. Ensure the source dataset and
vocabulary revision are unchanged when comparing results.

The separate Phenotype model comparison workflow is opt-in. Configure
AWS_BEARER_TOKEN_BEDROCK as a repository secret, PHENOTYPE_MAX_REQUESTS as
a positive repository variable and PHENOTYPE_MODELS as a JSON array. Each
object needs an id (full BAO_AGENT_MODEL_SPEC) and numeric input and output
rates in USD per million tokens. Each model and mode gets its own isolated
stack and request limit. For example two models, two modes and a limit of
60 allow up to 240 chat requests per scheduled run. Re-running a GitHub job
uses a fresh filesystem and a new allowance.

Daily runs rotate two cases per mode, Sunday runs ten, and the first
day of each month includes sixteen per mode and retired controls. For full
coverage, dispatch size=all and use explicit shards such as 1/32 through
32/32, keeping the seed fixed. Choose three or five repeats to compare
reproducibility before releases. The dashboard reads the preceding available
branch scorecard, retains up to 100 summary rows and fails on newly regressed
matched cases. Missing live results must never be interpreted as a model pass.
Only aggregate metrics are uploaded by the live workflow. The local test
output can contain detailed traces and should stay on a disposable demo.

## Comparable runs

BENCH_SUITE=core selects up to 30 fixed cases per mode. Extended
(`BENCH_SUITE=extended`) selects up to 150 including the core. These ignore
SAMPLE_SIZE and remain subject to the request cap. Scheduled runs keep one
fixed anchor per mode and rotate the remaining slots. The scorecard retains
the latest result per task across gaps and reports matched attempt counts.
The first run after the task fingerprint change starts a fresh baseline.

### Review queue

Run `node benchmark/clinical-review.mjs > /tmp/packets.jsonl` after preparation.
Compare each draft prompt to the referenced expression, including time anchors,
exclusions and exit rules. Correct ambiguous requirements before signing.
Record two independent decisions in clinical-review.json with reviewer,
rationale, decision (approve or reject) and the printed fingerprint. Regenerate
packets and repeat review after any change. These prompts are pending review.
The 21 candidates exclude 269, superseded by 362 according to its description.
Holdout families are reserved from ordinary blind prompts. The public library
remains available for separate retrieval and deterministic fidelity tests.

### Defect review experiment

Run `node benchmark/reviewer.mjs` once per experiment. Present only individual
entries from benchmark/runs/reviewer/questions.json in fresh reviewer contexts.
Ask for a JSON answer with the same id and path (JSON Pointer to the suspect
field, or null for no defect). Collect an array and run
`node benchmark/reviewer.mjs answers.json` against the matching private key.
The randomized controls measure false alarms relative to the original.
Detection counts any flag, localization requires the exact field. Intent prose
can be incomplete and originals may contain flaws. Inspect errors manually
before interpreting these exploratory results as clinical quality.

For a fixed comparison supply baseline_run in the model workflow or set
RELEASE_SCORECARD to a reference scorecard.json when running dashboard.mjs.
Match the same models, sources, tasks, partitions, shard and repeat counts.
Only the reference run's rows are paired. Missing, duplicate, extra or
inconclusive attempts fail the completeness check. A previously passing attempt that fails
or times out fails the fixed comparison even without rolling history.
The rolling pass regression check still applies. Paired intervals describe observed
cases and do not establish a release quality threshold.

### Agent workflow scoring

The live benchmark checks for an accepted generation of the saved cohort on
the current source and valid completion before the harness runs comparisons.
The harness may still generate a missing cohort to measure population overlap.
That assistance cannot earn a workflow pass. The dashboard counts generations
with no nudges or question answers separately. Retired cases measure repeated
warnings using a text heuristic and require no saved definition.
