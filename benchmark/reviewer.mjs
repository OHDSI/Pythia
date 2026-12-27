import { randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { cases, expression } from './library.mjs'
import { candidates } from './mutations.mjs'
import { holdout, superseded } from './clinical-review.mjs'

function locate(node, target, path = '') {
  if (node === target) return path
  if (!node || typeof node !== 'object') return
  for (const [key, value] of Object.entries(node)) {
    const found = locate(value, target, path + '/' + key.replaceAll('~','~0').replaceAll('/','~1'))
    if (found !== undefined) return found
  }
}

// Sample once per family per definition. Keep the labels outside the prompts.
export function challenge(perFamily = 3) {
  const counts = new Map()
  const questions = [], key = []
  for (const row of cases) {
    if (holdout.has(row.id) || superseded.has(row.id) || ['Withdrawn','Deprecated'].includes(row.status)) continue
    const original = expression(row)
    const seen = new Set()
    for (const [family, target, field, next] of candidates(original)) {
      const count = counts.get(family) ?? 0
      if (seen.has(family) || count >= perFamily) continue
      seen.add(family)
      counts.set(family, count + 1)
      const path = locate(original, target) + '/' + field
      const before = target[field]
      target[field] = next
      const changed = structuredClone(original)
      target[field] = before
      for (const candidate of [original, changed]) {
        const id = randomUUID()
        questions.push({ id, intent: row.description || row.name, candidate })
        key.push({ id, reference: row.id, family, path: candidate === original ? null : path })
      }
    }
    if (counts.size === 10 && [...counts.values()].every(n => n === perFamily)) break
  }
  return { questions: questions.sort((a,b) => a.id.localeCompare(b.id)), key }
}

export function score(key, answers) {
  const byId = new Map(answers.map(a => [a.id, a]))
  if (!key.length || byId.size !== answers.length || answers.length !== key.length) throw Error('Incomplete or duplicate answers')
  const groups = {}
  for (const { id, family, path } of key) {
    const answer = byId.get(id)
    if (!answer || !(answer.path === null || (typeof answer.path === 'string' && answer.path.startsWith('/'))))
      throw Error('Missing or invalid answer')
    const group = groups[family] ??= { detected: 0, missed: 0, falseAlarms: 0, clean: 0, localized: 0 }
    if (path === null) group[answer.path === null ? 'clean' : 'falseAlarms']++
    else {
      group[answer.path === null ? 'missed' : 'detected']++
      if (answer.path === path) group.localized++
    }
  }
  for (const g of Object.values(groups)) {
    g.precision = g.detected + g.falseAlarms ? g.detected / (g.detected + g.falseAlarms) : null
    g.recall = g.detected / (g.detected + g.missed)
  }
  return groups
}

if (import.meta.main) {
  const dir = 'benchmark/runs/reviewer'
  const [file] = process.argv.slice(2)
  const read = path => JSON.parse(readFileSync(path))
  if (file) console.table(score(read(dir + '/key.json'), read(file)))
  else {
    mkdirSync(dir, { recursive: true })
    const { questions, key } = challenge()
    for (const [name, data] of Object.entries({ questions, key }))
      writeFileSync(dir + '/' + name + '.json', JSON.stringify(data))
  }
}
