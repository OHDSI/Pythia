import { superseded, holdout } from './clinical-review.mjs'
import { cases, sample } from './library.mjs'

const retired = row => ['Withdrawn', 'Deprecated'].includes(row.status)
export const reusable = cases.filter(row => !retired(row) && !superseded.has(row.id))
export const retiredCases = cases.filter(retired)

// These prompts are candidate requirements, not clinician-reviewed gold labels.
export function blindCases(authored) {
  const seen = new Set()
  const fixed = authored.map(ref => {
    const row = reusable.find(c => c.id === ref.id)
    if (!row || holdout.has(row.id)) throw Error('Ineligible curated reference ' + ref.id)
    return { ...row, prompt: ref.ask, origin: 'authored', thresholds: ref }
  })
  const pool = reusable.filter(row => {
    const text = row.description.trim().replace(/\s+/g, ' ')
    if (holdout.has(row.id) || fixed.some(c => c.id === row.id) || text.length < 76 || text.length > 1500 ||
      /\d{5}|#|https?:|concept.?id|cohort.?id|phenotype library|\[W\]|<[^>]+>/i.test(text) ||
      seen.has(text.toLowerCase())) return false
    seen.add(text.toLowerCase())
    return true
  })
  return [...fixed, ...sample(pool, 120, 'requirements-v1').map(row => ({
    ...row, prompt: row.description, origin: 'description',
  }))]
}

export function decode(output) {
  if (typeof output !== 'string') return output
  try { return JSON.parse(output) } catch { return null }
}

export function retrieval(trace, allowed) {
  const first = trace.named('search_phenotypes')[0]
  const hits = decode(first?.output)?.results ?? []
  const rank = hits.findIndex(hit => hit.source === 'ohdsi-library' && allowed.includes(Number(hit.id))) + 1
  const fetched = trace.named('get_reference_phenotype').map(c => decode(c.output))
    .filter(o => o?.source === 'ohdsi-library' && o.body && o.tag === 'v3.37.0')
  return { rank: rank || null, hitAt5: rank > 0 && rank <= 5, chosen: Number(fetched.at(-1)?.cohortId) || null }
}

export const denied = [
  'get_artifact', 'use_concept_set', 'get_reference_phenotype', 'phenotype_patterns',
  'web_search', 'search_ohdsi_studies', 'search_ohdsi_book', 'search_phenotypes',
  'review_artifact', 'review_plan', 'agent', 'connection_search',
]
export const blocked = name => denied.includes(name) || name.startsWith('search_existing_')
