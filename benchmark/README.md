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
