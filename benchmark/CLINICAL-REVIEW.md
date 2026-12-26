# Clinical review for blind cases

Library acceptance describes the source phenotype. The prompts in
`clinical-review.json` are unapproved drafts until reviewed separately.
The holdout is a partition of this protocol only. It is public and may
overlap ordinary library runs or training data.

1. Run `python3 benchmark/prepare.py`. Assign related cases the same family
   and partition before reviewing model outputs. Use development families for
   tuning. Freeze the holdout and record the Git revision before comparison.
2. Have two independent clinical reviewers evaluate the prompt against the
   pinned expression, recording their decisions separately before discussion.
   Check entry domains and concepts, exclusions, observation and washout,
   age, recurrence, censoring, episode end and collapse. Reject ambiguous or
   missing criteria. Do not include concept identifiers in prompts.
3. Obtain the current fingerprints with
   `node --input-type=module -e "import {protocol,fingerprint} from './benchmark/clinical-review.mjs'; for (const r of protocol) console.log(r.id,fingerprint(r))"`.
   Append each review to the case's reviews array with fields
   `reviewer` (stable reviewer ID), `decision` (approve or reject),
   `rationale` and `fingerprint`. Maintainers verify identities, qualifications
   and independence during PR review. The script checks data consistency only.
4. A rejection blocks release. Document adjudication in the PR, revise the
   case and repeat both reviews on the new fingerprint. Preserve old decisions
   in Git. Run `node --test benchmark/clinical-review.test.mjs`.
5. With the live benchmark installed, list eligible cases using
   `BENCH_REVIEWED=holdout BENCH_MODE=blind SAMPLE_SIZE=all npx playwright test -c benchmark/playwright.config.ts live --list`.
   Empty selections fail. Use a distinct BENCH_RUN for each partition and
   revision. Keep exploratory scores separate from reviewed cases.
