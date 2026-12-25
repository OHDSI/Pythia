import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

const read = file => readFileSync(new URL('./cache/' + file, import.meta.url))
const hash = data => createHash('sha256').update(data).digest('hex')
export const { pin, cases } = JSON.parse(read('manifest.json'))
export function expression(row) {
  const data = read(row.id + '.json')
  if (hash(data) !== row.sha256) throw Error('Corrupt fixture ' + row.id)
  return JSON.parse(data.toString().replace(/^\uFEFF/, ''))
}

// Round-robin through domain, complexity and exit combinations. Seed changes
// the order inside each stratum and across strata without changing membership.
export function sample(rows, count, seed = 'pythia') {
  if (!Number.isInteger(count) || count < 1 || count > rows.length) throw Error('Invalid sample size ' + count)
  const ranked = rows.map(row => [hash(seed + ':' + row.id), row]).sort(([a], [b]) => a.localeCompare(b))
  const seen = new Map()
  return ranked.map(([, row]) => {
    const key = [row.domains.join('+'), row.tier, row.exit].join('/')
    const depth = seen.get(key) ?? 0
    seen.set(key, depth + 1)
    return { row, depth }
  }).sort((a, b) => a.depth - b.depth).slice(0, count).map(x => x.row)
}
