import { statistics, releaseComparison } from './statistics.mjs'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { summarize } from './experiment.mjs'
import { cases, pin } from './library.mjs'

const mean = values => {
  const known = values.filter(Number.isFinite)
  return known.length ? +(known.reduce((sum, x) => sum + x, 0) / known.length).toFixed(4) : null
}
const pct = n => n == null ? '—' : (100 * n).toFixed(1) + '%'
const cell = s => String(s ?? '—').replace(/[|<>\r\n]/g, ' ')
const table = (labels, rows) => [
  '| ' + labels.join(' | ') + ' |',
  '|' + labels.map(() => '---').join('|') + '|',
  ...rows.map(row => '| ' + row.map(cell).join(' | ') + ' |'),
].join('\n')

function strata(rows) {
  const groups = new Map()
  for (const row of rows) {
    for (const tag of [row.tier, row.status, row.origin, ...row.domains]) {
      const k = JSON.stringify([row.model, row.mode, tag])
      if (!groups.has(k)) groups.set(k, [])
      groups.get(k).push(row)
    }
  }
  return Array.from(groups, ([k, group]) => {
    const average = fn => mean(group.map(fn))
    const rates = fn => average(r => fn(r) == null ? null : +fn(r))
    return [...JSON.parse(k), group.length, pct(rates(r => r.outcome === 'passed')),
      pct(rates(r => r.hitAt5)), pct(average(r => r.concepts?.recall)), pct(average(r => r.concepts?.precision)),
      pct(average(r => r.outcomes?.persons.precision)), pct(average(r => r.outcomes?.persons.recall)),
      pct(average(r => r.outcomes?.persons.jaccard)), pct(average(r => r.outcomes?.starts.jaccard)),
      pct(average(r => r.outcomes?.exits.jaccard)), pct(average(r => r.outcomes?.episodes.jaccard)),
      average(r => r.outcomes?.personDays.difference), pct(rates(r => r.outcomes?.attrition.equal)),
      average(r => r.tokens?.[0]), average(r => r.tokens?.[1]), average(r => r.tools), average(r => r.requests), average(r => r.durationMs / 1000)]
  })
}

export const identify = r => JSON.stringify([r.pin, r.sourceKey, r.mode, r.model, r.id, r.repetition, r.origin, r.taskHash])

export function regressions(previous, current) {
  const passed = new Set(previous.filter(r => r.outcome === 'passed').map(identify))
  return current.filter(r => passed.has(identify(r)) && r.outcome !== 'passed')
}

export function report(rows, mutations, previous = {}, baseline) {
  const summary = summarize(rows)
  const history = [...(previous.history ?? []), ...summary].slice(-100)
  const last = new Map((previous.latest ?? previous.rows ?? []).map(r => [identify(r), r]))
  const matched = rows.filter(r => last.has(identify(r))).length
  const release = baseline ? releaseComparison(rows, baseline, identify) : null
  const groups = release?.groups ?? statistics(rows, last, identify)
  const quantiles = d => d.n ? [d.n,d.p50,d.p95].join(' / ') : '—'
  const drops = regressions([...last.values()], rows)
  for (const row of rows) last.set(identify(row), row)
  const latest = [...last.values()]
  const text = [
    '# Pythia phenotype benchmark',
    `Library ${pin.slice(0, 12)} · ${cases.length} definitions · ${new Set(cases.flatMap(c => c.domains)).size} entry domains`,
    '## Structural detection',
    table(['Change', 'Detected', 'Tested', 'Rate'], Object.entries(mutations).map(([k, v]) =>
      [k, v.tested - v.missed.length, v.tested, pct(1 - v.missed.length / v.tested)])),
    release ? '## Fixed release comparison' : '## Rolling comparison',
    release ? `Missing attempts ${release.missing}, extra ${release.extra}, complete ${release.complete}.` : '',
    table(['Model','Mode','Source','Results','Pairs','Cases','Pass Δ','95% interval','Seconds n / p50 / p95','USD n / p50 / p95'],
      groups.map(g => [...g.name, JSON.stringify(g.outcomes), g.paired, g.definitions, pct(g.delta),
        g.interval?.map(pct).join(' to '), quantiles(g.seconds), quantiles(g.usd)])),
    'Pass changes average paired conclusive attempts within each definition. Bootstrap intervals resample definitions and are exploratory. The rolling regression check below remains independent.',
    '## Model history',
    history.length ? table(['Run', 'Revision', 'Source', 'Mode', 'Model', 'Pass', 'Inconclusive', 'Stable', 'Est. USD'],
      history.map(r => [r.run, r.commit.slice(0, 10), r.sourceKey, r.mode, r.model, r.passed + '/' + r.n,
        r.inconclusive, pct(r.reproducibility), r.estimatedUsd?.toFixed(4)])) : 'No model results recorded.',
    ...(release?.regressions.length ? ['## Fixed baseline regressions',
      table(['Model', 'Mode', 'Source', 'Case', 'Repeat', 'Result'], release.regressions.map(r =>
        [r.model, r.mode, r.sourceKey, r.id, r.repetition, r.outcome]))] : []),
    '## Workflow completion',
    table(['Model', 'Mode', 'Source', 'Scored', 'Agent generated', 'Without interventions', 'Nudges', 'Questions'],
      groups.map(g => {
        const scored = rows.filter(r => typeof r.agentGenerated === 'boolean' &&
          JSON.stringify([r.model,r.mode,r.sourceKey]) === JSON.stringify(g.name))
        return [...g.name, scored.length, scored.filter(r => r.agentGenerated).length,
          scored.filter(r => r.autonomous).length, scored.reduce((s,r) => s+r.nudges, 0),
          scored.reduce((s,r) => s+r.questions, 0)]
      })),
    '## Current results by domain, complexity, review status and prompt source',
    rows.length ? table(['Model', 'Mode', 'Group', 'N', 'Pass', 'Hit@5', 'Concept recall', 'Concept precision', 'Patient precision', 'Patient recall', 'Person J',
      'Start J', 'Exit J', 'Episode J', 'Δ days', 'Attrition', 'Input tokens', 'Output tokens', 'Tools', 'Requests', 'Seconds'], strata(rows)) :
      'Deterministic checks only.',
    'J denotes Jaccard agreement. A dash indicates unavailable evidence. Metric averages use observed values. The pass rate includes inconclusive attempts in the denominator.',
    '## Regressions on matching cases',
    `${matched} of ${rows.length} attempts matched a previous result.`,
    drops.length ? table(['Model', 'Mode', 'Case', 'Result'], drops.map(r =>
      [r.model, r.mode, r.id, r.inconclusive ?? r.outcome])) : matched ? 'No observed pass-to-failure transitions.' : 'No comparable baseline.',
  ].join('\n\n')
  return { release, groups, latest, matched, history, rows, mutations, text, regressions: drops.length }
}

if (import.meta.main) {
  const dir = process.argv[2] ?? 'benchmark/runs'
  const read = path => JSON.parse(readFileSync(path, 'utf8'))
  const files = readdirSync(dir, { recursive: true }).filter(path => /[a-f0-9]{64}\.json$/.test(path))
  const rows = files.map(path => read(join(dir, path)))
  const mutationFile = join(dir, 'mutations.json')
  if (process.env.REQUIRE_LIVE_RESULTS === 'yes' && !rows.length) throw Error('No model results received')
  const data = report(rows, existsSync(mutationFile) ? read(mutationFile) : {},
    process.argv[3] ? read(process.argv[3]) : undefined,
    process.env.RELEASE_SCORECARD ? read(process.env.RELEASE_SCORECARD) : undefined)
  const out = join(dir, 'dashboard')
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, 'scorecard.json'), JSON.stringify(data))
  writeFileSync(join(out, 'scorecard.md'), data.text + '\n')
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, data.text + '\n')
  console.log(data.text)
  if (data.release?.complete === false || data.release?.regressions.length || data.regressions || (process.env.BENCH_MODE && !rows.length)) process.exitCode = 1
}
