import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'

const digest = obj => createHash('sha256').update(JSON.stringify(obj)).digest('hex')
const sorted = values => values.map(v => [JSON.stringify(v), v]).sort(([a], [b]) =>
  a < b ? -1 : a > b ? 1 : 0).map(([, v]) => v)

// Preserve inclusion order (attrition), temporal bounds, flags and unknown fields.
// Resolve local codeset numbering by content before comparing criteria.
function canonical(value, sets, key = '') {
  if (Array.isArray(value)) {
    const children = value.map(x => canonical(x, sets))
    return ['items', 'CriteriaList', 'Groups', 'DemographicCriteriaList'].includes(key)
      ? sorted(children) : children
  }
  if (!value || typeof value !== 'object') {
    if (/codesetId$/i.test(key) && sets.has(value)) return sets.get(value)
    return value
  }
  if (key === 'concept' && Number.isInteger(value.CONCEPT_ID)) return value.CONCEPT_ID
  return Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k], sets, k)]))
}

export function normalize(expr) {
  const { ConceptSets, InclusionRules = [], ...rest } = expr
  const sets = new Map()
  for (const { id, expression } of ConceptSets) {
    if (sets.has(id)) throw Error('Ambiguous concept set ID ' + id)
    const items = expression.items.map(item => ({
      includeDescendants: false, includeMapped: false, isExcluded: false, ...item,
    }))
    sets.set(id, digest(canonical({ ...expression, items }, new Map())))
  }
  return {
    ...canonical(rest, sets),
    InclusionRules: InclusionRules.map(({ name, description, ...rule }) => canonical(rule, sets)),
    ConceptSets: [...sets.values()].sort(),
  }
}

export function differences(reference, actual) {
  const paths = []
  function visit(a, b, path) {
    if (Object.is(a, b)) return
    if (a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)) {
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) visit(a[key], b[key], path + '/' + key)
    } else paths.push(path)
  }
  visit(normalize(reference), normalize(actual), '')
  return paths
}

export function overlap(ref, built) {
  let both = 0
  for (const value of ref) if (built.has(value)) both++
  return {
    reference: ref.size, built: built.size,
    precision: built.size ? both / built.size : null,
    recall: ref.size ? both / ref.size : null,
    jaccard: ref.size ? both / (ref.size + built.size - both) : null,
  }
}

function summarize(episodes) {
  const persons = new Set(), starts = new Set(), exits = new Set()
  let days = 0
  for (const row of episodes) {
    const [id, start, end] = row.split('|')
    const span = (Date.parse(end) - Date.parse(start)) / 86400000
    if (!id || !Number.isInteger(span) || span < 0) throw Error('Invalid episode dates')
    persons.add(id)
    starts.add(id + '|' + start)
    exits.add(id + '|' + end)
    days += span + 1
  }
  return { persons, starts, exits, days }
}

export function attrition(report) {
  if (!report?.summary || !Array.isArray(report.inclusionRuleStats)) return null
  let tree = report.treemapData
  if (typeof tree === 'string') {
    try { tree = JSON.parse(tree) } catch { return null }
  }
  const leaves = []
  function walk(node) {
    if (node?.children?.length) node.children.forEach(walk)
    else if (/^[01]+$/.test(node?.name) && Number.isFinite(node.size)) leaves.push(node)
  }
  walk(tree)
  if (report.inclusionRuleStats.length && !leaves.length) return null
  const counts = report.inclusionRuleStats.map((_, i) => leaves.reduce((n, leaf) =>
    n + (leaf.name.startsWith('1'.repeat(i + 1)) ? leaf.size : 0), 0))
  const all = [report.summary.baseCount, ...counts, report.summary.finalCount]
  return all.every(Number.isFinite) ? all : null
}

export function outcomes(ref, built, referenceReport, builtReport) {
  const a = summarize(ref), b = summarize(built)
  const ar = attrition(referenceReport), br = attrition(builtReport)
  return {
    persons: overlap(a.persons, b.persons), starts: overlap(a.starts, b.starts),
    exits: overlap(a.exits, b.exits), episodes: overlap(ref, built),
    personDays: { reference: a.days, built: b.days, difference: b.days - a.days },
    attrition: { reference: ar, built: br, equal: ar && br ? isDeepStrictEqual(ar, br) : null },
  }
}
