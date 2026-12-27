import { mkdirSync, writeFileSync } from 'node:fs'
import { cases, expression } from './library.mjs'
import { differences } from './compare.mjs'

// One perturbation per applicable family per definition. Restore the original
// after each comparison to avoid copying multi-megabyte designs repeatedly.
export function* candidates(node) {
  if (!node || typeof node !== 'object') return
  if (node.InclusionRules?.length) yield ['drop-rule', node, 'InclusionRules', node.InclusionRules.slice(1)]
  if (node.CensoringCriteria?.length) yield ['drop-censoring', node, 'CensoringCriteria', []]
  if (node.ExpressionLimit) yield ['event-limit', node.ExpressionLimit, 'Type', node.ExpressionLimit.Type === 'First' ? 'All' : 'First']
  if (node.StartWindow?.Start?.Coeff) yield ['reverse-window', node.StartWindow.Start, 'Coeff', -node.StartWindow.Start.Coeff]
  if (node.ObservationWindow) yield ['lookback', node.ObservationWindow, 'PriorDays', node.ObservationWindow.PriorDays === 365 ? 30 : 365]
  if (node.DateOffset) yield ['exit', node.DateOffset, 'Offset', node.DateOffset.Offset + 1]
  if (node.isExcluded) yield ['exclusion', node, 'isExcluded', false]
  if (node.includeDescendants) yield ['descendants', node, 'includeDescendants', false]
  if (node.concept?.CONCEPT_ID) yield ['substitution', node.concept, 'CONCEPT_ID', node.concept.CONCEPT_ID === 192671 ? 4226263 : 192671]
  if (['ALL', 'ANY'].includes(node.Type) &&
      ['CriteriaList', 'Groups', 'DemographicCriteriaList'].reduce((n, k) => n + (node[k]?.length ?? 0), 0) > 1)
    yield ['boolean', node, 'Type', node.Type === 'ALL' ? 'ANY' : 'ALL']
  for (const child of Object.values(node)) yield* candidates(child)
}

export function check(row, compare = differences) {
  const ref = expression(row)
  const edited = structuredClone(ref)
  const families = new Map()
  if (compare(ref, edited).length) throw Error('False positive on ' + row.id)
  for (const [family, target, field, replacement] of candidates(edited)) {
    if (families.has(family)) continue
    const previous = target[field]
    target[field] = replacement
    families.set(family, compare(ref, edited).length > 0)
    target[field] = previous
  }
  return families
}

if (import.meta.main) {
  const totals = {}
  for (const row of cases) {
    for (const [name, detected] of check(row)) {
      const stat = totals[name] ??= { tested: 0, missed: [] }
      stat.tested++
      if (!detected) stat.missed.push(row.id)
    }
  }
  mkdirSync('benchmark/runs', { recursive: true })
  writeFileSync('benchmark/runs/mutations.json', JSON.stringify(totals, null, 2))
  console.table(totals)
  if (Object.keys(totals).length !== 10 || Object.values(totals).some(t => t.missed.length)) process.exitCode = 1
}
