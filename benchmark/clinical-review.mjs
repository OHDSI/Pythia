import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { cases, expression, pin } from './library.mjs'

export const protocol = JSON.parse(readFileSync(new URL('./clinical-review.json', import.meta.url)))
// The pinned description explicitly retires 269 in favor of 362 despite its status.
export const superseded = new Set(Object.keys(JSON.parse(readFileSync(
  new URL('../agent/resources/phenotype-library/replacements.json', import.meta.url)
))).map(Number))
export const holdout = new Set(protocol.filter(r => r.split === 'holdout').map(r => r.id))
const digest = data => createHash('sha256').update(JSON.stringify(data)).digest('hex')
const requireText = value => typeof value === 'string' && value.trim().length > 0

// Pin decisions to the exact requirements, expected definition and partition.
export function fingerprint({ id, family, split, prompt, sha256 }) {
  return digest([pin, id, family, split, prompt, sha256])
}

export function approved(rows = protocol, partition = 'holdout') {
  if (!['development', 'holdout'].includes(partition)) throw Error('Unknown partition')
  const families = new Map()
  const ids = new Set()
  const selected = []
  for (const row of rows) {
    const ref = cases.find(c => c.id === row.id)
    if (superseded.has(row.id) || ref?.status !== 'Accepted' || ref.sha256 !== row.sha256) throw Error('Ineligible reference ' + row.id)
    expression(ref)
    if (ids.has(row.id)) throw Error('Duplicate reference')
    ids.add(row.id)
    if (!/^[a-z][a-z0-9-]*$/.test(row.family ?? '') || !['development','holdout'].includes(row.split))
      throw Error('Invalid family or split')
    if (families.has(row.family) && families.get(row.family) !== row.split) throw Error('Family crosses partitions')
    families.set(row.family, row.split)
    if (!requireText(row.prompt) || /https?:|#|\d{5}|concept.?id|cohort.?id|phenotype library/i.test(row.prompt))
      throw Error('Missing or unblinded prompt')
    const reviewers = new Set()
    for (const review of row.reviews) {
      if (!requireText(review.reviewer) || !requireText(review.rationale) ||
          !['approve','reject'].includes(review.decision) || review.fingerprint !== fingerprint(row))
        throw Error('Invalid or stale review')
      const key = review.reviewer.trim().toLowerCase()
      if (reviewers.has(key)) throw Error('Duplicate reviewer')
      reviewers.add(key)
    }
    if (row.split === partition && reviewers.size >= 2 && row.reviews.every(r => r.decision === 'approve')) {
      selected.push({ ...ref, prompt: row.prompt, origin: 'reviewed-' + partition })
    }
  }
  return selected
}

if (import.meta.main) {
  approved()
  for (const row of protocol) {
    const { name, description } = cases.find(c => c.id === row.id)
    console.log(JSON.stringify({ ...row, name, description, fingerprint: fingerprint(row),
      reference: 'benchmark/cache/' + row.id + '.json' }))
  }
}
