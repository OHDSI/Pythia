import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import type { FullResult, Reporter, TestCase, TestResult } from '@playwright/test/reporter'
import type { ReferenceScore } from './checks'

// Publishes the agent scenarios' results as a scorecard: one row per scenario
// with its outcome and, for the reference phenotypes, the concept, person,
// episode and logic scores. Writes test-results/scorecard.{json,md}; under
// GitHub Actions the Markdown also goes to the job summary. The self-tests
// are left out: they test the checks, not the agent.

interface Row {
  title: string
  file: string
  outcome: string
  attempts: number
  minutes: number
  covers?: string
  score?: ReferenceScore
  metrics?: string
  failures: string[]
}

const OUT = resolve(dirname(new URL(import.meta.url).pathname), 'test-results')

const pct = (x: number | undefined) => (x === undefined ? '–' : x.toFixed(2))
const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ')

export default class ScorecardReporter implements Reporter {
  private rows = new Map<string, Row>()

  onTestEnd(test: TestCase, result: TestResult) {
    const file = test.location.file.split('/').pop() ?? ''
    if (file.includes('selftest') || file.includes('scripted')) return
    const notes = (type: string) => result.annotations.filter(a => a.type === type).map(a => a.description ?? '')
    const raw = notes('score').at(-1)
    const score: ReferenceScore | undefined = raw ? JSON.parse(raw) : undefined
    // A retry replaces the earlier attempt: the row shows the final one.
    this.rows.set(test.id, {
      title: test.title,
      file,
      outcome: score?.inconclusive ? 'inconclusive' : test.outcome() === 'flaky' ? 'flaky' : result.status,
      attempts: result.retry + 1,
      minutes: result.duration / 60_000,
      covers: notes('covers').at(-1),
      score,
      metrics: notes('metrics').at(-1),
      failures: result.errors.map(e => (e.message ?? '').replace(/\u001b\[[0-9;]*m/g, '').split('\n')[0]).filter(Boolean),
    })
  }

  onEnd(result: FullResult) {
    const rows = [...this.rows.values()]
    if (!rows.length) return
    const passed = rows.filter(r => r.outcome === 'passed' || r.outcome === 'flaky').length
    const card = {
      phenotypeLibrary: 'v3.37.0',
      generatedAt: new Date().toISOString(),
      status: result.status,
      source: process.env.PYTHIA_E2E_SOURCE_KEY ?? 'default CDM source',
      model: process.env.BAO_AGENT_MODEL_SPEC ?? process.env.BAO_AGENT_MODEL ?? 'stack default',
      commit: process.env.GITHUB_SHA ?? process.env.PYTHIA_E2E_COMMIT,
      inconclusive: rows.filter(r => r.outcome === 'inconclusive').length,
      passed,
      total: rows.length,
      scenarios: rows,
    }

    const scored = rows.filter(r => r.score)
    const md = [
      `## Pythia cohort scorecard`,
      ``,
      `${passed}/${rows.length} scenarios passed · ${card.inconclusive} inconclusive · source ${card.source} · fixtures ${card.phenotypeLibrary} · model ${card.model}${card.commit ? ` · ${card.commit.slice(0, 7)}` : ''}`,
      ``,
      ...(scored.length ? [
        `### Against OHDSI Phenotype Library references`,
        ``,
        `| Scenario | Result | Covers | Concept recall | Precision | Person J | Start J | Episode J | Logic |`,
        `|---|---|---|---|---|---|---|---|---|`,
        ...scored.map(r => {
          const s = r.score!
          const logic = s.logicDifferences.length ? cell(s.logicDifferences.join('; ')) : 'matches'
          return `| ${cell(r.title.replace(/^blind build matches library phenotype /, 'blind '))} | ${r.outcome} | ${cell(r.covers ?? '')} | ${pct(s.recall)} | ${pct(s.precision)} | ${pct(s.persons?.jaccard)} | ${pct(s.starts)} | ${pct(s.episodes)} | ${logic} |`
        }),
        ``,
      ] : []),
      `### All scenarios`,
      ``,
      `| Scenario | Result | Attempts | Minutes | Agent | First failure |`,
      `|---|---|---|---|---|---|`,
      ...rows.map(r => `| ${cell(r.title)} | ${r.outcome} | ${r.attempts} | ${r.minutes.toFixed(1)} | ${cell(r.metrics ?? '')} | ${cell(r.failures[0] ?? '')} |`),
      ``,
      `J = Jaccard overlap with the reference generated on the same data. Start J compares (person, start date), Episode J adds the end date. Logic lists where the definition's event limit, exit, washouts, exclusions or age limits differ from the reference.`,
      ``,
    ].join('\n')

    mkdirSync(OUT, { recursive: true })
    writeFileSync(resolve(OUT, 'scorecard.json'), JSON.stringify(card, null, 2))
    writeFileSync(resolve(OUT, 'scorecard.md'), md)
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md)
  }
}
