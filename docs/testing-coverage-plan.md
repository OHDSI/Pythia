# Pythia testing and coverage plan

Start with the decisions a researcher makes in the panel. A rejected proposal must leave the cohort unchanged, an accepted edit must reach the right cohort exactly once, and a failed save must remain visible. Exercise those paths on every pull request with scripted model responses. Reserve real model calls for a separate evaluation of clinical quality.

## Implemented checks

Use Node 24 at the repository root. CI installs from the lockfile. The panel suite includes the Vue root, plugin bootstrap and all runtime source files. Only declaration files and src/types.ts are excluded.

```sh
npm ci
npm run type-check
npm run test:assertions
npm run test:coverage
npm run build
(cd agent && npm ci && npm test)
```

The agent suite also requires a JDK. CI uses Temurin 21. The panel job publishes coverage/ with HTML, LCOV, JSON and JUnit. The local panel run passed 179 tests across 16 files.

| Measure | Local run | Required in CI |
|---|---:|---:|
| Lines | 6,873 / 6,972 (98.58%) | 92% |
| Statements | 6,873 / 6,972 (98.58%) | 92% |
| Branches | 1,362 / 1,553 (87.70%) | 86% |
| Functions | 241 / 255 (94.50%) | 78% |

On a pull request, `node scripts/coverage-change.mjs BASE_SHA [base-summary.json]` intersects the Git diff with executable LCOV lines. At least 80% must be covered. Once the base revision has the coverage script, CI also installs and tests it in a separate worktree and limits line coverage loss to one percentage point. A base without the script has no comparable report.

### Browser checks

Use the disposable demo database. Build the plugin before starting Compose so the frontend mounts the new assets. Follow the README for initial .env setup. The deterministic suite requires no Bedrock credentials.

```sh
npm run e2e:assets
npx playwright install chromium
docker compose up -d --wait
npm run test:stack
npm run test:e2e -- scripted --repeat-each=10 --retries=0
```

The scripted tests intercept only the chat endpoint. They use the single-condition shape from #327 with Eunomia concept 192671. They verify manual rejection of a window change, successful manual and automatic saves, and matching patient episodes against a separately generated cohort. The self-tests use the original nine reference files unchanged. Strict comparisons require database access and completed generation. Playwright runs serially. Inspect tests/e2e/test-results locally for failure traces. CI publishes JUnit only because traces can contain authenticated traffic.

Live agent runs are separate. See [the evaluation guide](../tests/e2e/README.md). Missing credentials skip live work. The scorecard records model, fixture version, elapsed time, tool activity and overlap. Applied edits use the host result convention that an accepted proposal with applied=false failed. Costs require provider billing data and are unavailable from the current stream.

### Mutation testing

Run `npm run test:mutation` for all four TypeScript targets in stryker.conf.mjs. The nightly and manual workflow applies a single 70% threshold across all targets, with static mutants ignored. Pull requests check instrumentation and run an advisory mutation test on changed target files. Open reports/mutation/mutation.html to inspect survivors. Use `npm run test:mutation -- --incremental` for local follow-up. A test that only executes a line can leave a mutant alive. Add a behavioral assertion for each meaningful survivor.

## Local verification

Two clean installs passed all 179 panel tests with branch coverage of 87.89% and 87.90%. The table above reports the two-worker run. The other three measures were identical. All 24 changed executable lines were covered. The agent suite passed 230 tests with 1,071 assertions. The stack passed 32 tests. Both scripted approval paths also passed ten consecutive runs each without retries.

The first full mutation run scored **71.43%**. Stryker counted 880 killed, 288 surviving and 64 uncovered mutants. Five other mutants removed the null check during asynchronous attachment restoration and caused runtime errors outside the test. Stryker excludes these errors from the score. Even counting them as misses gives 880 / 1,237 (71.14%). The tests detected removal of the duplicate acceptance guard, reversed plan tool comparisons and missing browser tool checks.

| Mutation target | Score |
|---|---:|
| browser-tool-registry.ts | 91.21% |
| chat-session.ts | 62.91% |
| locate-group.ts | 100% |
| plan-state.ts | 88.39% |

Prioritize chat-session.ts in survivor reviews. The 70% threshold applies to all four files together. Local verification leaves three consecutive mainline runs and credentialed model evaluations to observe after integration.

## Original baseline

Compared [Pythia 9cd770f66c](https://github.com/OHDSI/Pythia/tree/9cd770f66c) with [Atlas3 7aed1402dd](https://github.com/OHDSI/Atlas3/tree/7aed1402dd) on their develop branches. Pythia's Compose stack pins the older ATLAS build 394e682. Run compatibility checks against that pin before adopting any newer host behavior.

| Measure | Pythia local run | Atlas3 configured minimum |
|---|---:|---:|
| Lines | 28.99% (2,020 of 6,966) | 92% |
| Statements | 28.99% | 92% |
| Branches | 77.47% | 86% |
| Functions | 63.26% | 78% |

All 102 tests in eight Vitest files passed. The local V8 report includes every runtime TypeScript and Vue file in src, including App.vue and main.ts. It excludes declarations and types.ts. The figures cover the panel only. Atlas3 excludes its bootstrap and root component and uses a different toolchain. Its numbers above are configured thresholds. As Vue files start executing, V8 can discover additional functions and branches, so remeasure before enforcing thresholds.

**Vue accounts for 4,496 of the 4,946 missed lines.** Only CohortExpressionEditCard.vue has measured coverage (89.8%). ChatPanel.vue alone accounts for 1,748 missed lines. TypeScript has 1,879 of 2,329 lines covered. Prioritize the remaining 264 missed lines in chat-session.ts and edge cases in locate-group.ts over adding more happy paths to the already well covered bridge and tool registry.

The 21 Playwright checks in tests/e2e/checks.selftest.e2e.ts also passed against the local WebAPI and Eunomia stack in four minutes. These validate conversation scoring and reference comparison, including deliberate errors in washouts, exclusions, age limits and exit strategies. They do not exercise model generation or manual UI interaction. The live model suite requires credentials and was not run.

## What to adopt from Atlas3

| Atlas3 practice | Pythia implementation |
|---|---|
| [Vitest and jsdom](https://github.com/OHDSI/Atlas3/blob/7aed1402dd/vitest.config.ts) with 456 unit and 214 component spec files | Keep Vitest, Vue Test Utils and jsdom. Add shared mount helpers, a fake ATLAS host and scripted chat streams. Measure source files even when no test imports them. |
| [Assertion checks](https://github.com/OHDSI/Atlas3/blob/7aed1402dd/docs/testing-guide.md) and [Codecov](https://github.com/OHDSI/Atlas3/blob/7aed1402dd/codecov.yml) | Reject optional or tautological assertions. Target 80% changed-line coverage and allow at most a one percentage point project decline. Publish JUnit and LCOV even on failure. |
| [Chromium UI tests](https://github.com/OHDSI/Atlas3/blob/7aed1402dd/.github/workflows/e2e-tests.yml) and [eight-shard phenotype integration](https://github.com/OHDSI/Atlas3/blob/7aed1402dd/.github/workflows/phenotype-integration.yml) | Run a small real ATLAS and Eunomia suite with deterministic streams on pull requests. Expand pinned phenotype fixtures by clinical feature. Keep the existing blind and reuse model scenarios separate. |
| [Stryker](https://github.com/OHDSI/Atlas3/blob/7aed1402dd/.github/workflows/mutation-tests.yml) with advisory pull request checks and six nightly shards | Start with proposal routing and validation. Add supported Vue logic next. Enforce a combined 70% score only after the full run is stable. Shard when runtime warrants it. |

## Original delivery plan

### 1. Make gaps visible in CI

- Pin the V8 provider to the installed Vitest version and commit the lockfile. Add a coverage script and explicit includes in vite.config.mjs. Produce JSON summary, HTML, LCOV and JUnit. Run the existing type check and build alongside coverage in .github/workflows/ci.yml.
- Reproduce the baseline on two clean installs. Record the denominator and exclusions. Start with an advisory report, then set each floor to the reproducible baseline rounded down. Raise each floor as new tests land until the four Atlas3 targets are met.
- Port the Atlas3 assertion check with fixtures for a skipped assertion and an always-true assertion. Require a positive count before iterating over expected proposals. Prove a missing proposal fails the test.
- Add a separate job for the existing ClojureScript agent suite under agent/test using Java, Node, npm ci and npm test from agent/. Keep agent results separate from panel percentages.

### 2. Cover the decisions that change a cohort

| Test group | Required evidence |
|---|---|
| ChatPanel.vue, chat-session.ts and locate-group.ts | Replay split stream frames, two tools in one message, cancellation, retry and a late response after switching cohorts. Assert visible state, tool result, target cohort ID and the exact number of host calls. |
| ProposalGroupCard, PlanCard, AskUserCard and UndoToast | Accept one item, reject another, toggle auto-approve mid-turn and undo. Verify order, pending counts, no retroactive approval, focus restoration and unchanged rejected criteria. |
| Clinical proposal cards | Use a parameterized matrix for entry, inclusion, exclusion, observation window, exit, settings, concept sets and analyses. Check rendered values, units, operator direction, emitted payload and behavior when the host refuses an edit. |
| AttachmentChips, persistence and bootstrap | Test removal, unsupported input, failed parsing, storage loss, reload, unmount and remount. Verify stale proposals and attachments never cross cohort boundaries. |

Start by extending tests/cohort-expression-edit-card.spec.ts as a pattern. Each card needs a meaningful positive and negative assertion. For the first milestone cover the chat panel, group and plan paths. For the second, require every interactive card to have a behavior test and review remaining uncovered lines individually.

### 3. Add a model-free browser gate

1. Build frontend-assets before Compose starts. Wait for WebAPI, trex readiness and successful database initialization. Run tests/e2e/checks.selftest.e2e.ts to validate the scoring code with known good and deliberately damaged cohorts.
2. Reuse tests/e2e/harness.ts and pythia-driver.ts. Intercept only chat traffic with Playwright and replay synthetic server-sent events. Keep real authentication, host tools, cohort storage, vocabulary and generation. Drive manual accept and reject with auto-approve off, then cover the existing automatic flow.
3. Read the saved expression through WebAPI. Assert exact concept IDs, dates and exclusion logic, then compare patient IDs and episodes on Eunomia. Require the comparison to run on the bundled database. Fail if results are unavailable. Test a fabricated concept, duplicate edit and failed generation as negative controls.
4. Keep one worker while the harness identifies cohorts by newest ID. Before sharding, isolate projects or use per-test cohort IDs and cleanup in finally. Require ten consecutive clean runs without retries. Attach traces and sanitized synthetic artifacts on failure.

### 4. Evaluate the agent and test strength separately

Keep the existing scheduled and manual agent-evals workflow. Make missing credentials an explicit skipped result. Track tool grounding, accepted versus applied edits, clinical agreement, patient overlap, latency and cost by model and fixture version. Preserve the nine v3.37.0 reference files and separate blind builds from library reuse. Review discordant patient sets before updating any expected result. Run deterministic fixture checks across all references before paying for broader model runs.

Start mutation testing with chat-session.ts, plan-state.ts, locate-group.ts and browser-tool-registry.ts. Seed a duplicate acceptance, a reversed comparison and a missing tool guard. Require tests to detect each. Review surviving mutants weekly. Calculate the nightly score from combined counts across all expected shards and fail on missing reports. Keep the changed-file check advisory until runtime and variance are known.

**Completion criteria** — A clean pull request needs no model secret. It runs agent tests, panel coverage, assertion checks, and the deterministic browser suite. The four coverage targets hold for three consecutive mainline runs. The full nightly mutation score reaches 70% and model evaluation results are reported independently. Never count a skip as a pass.
