// Read the same LCOV line counters as the HTML report. Ignore blank lines,
// declarations and CSS when V8 supplies no executable line there.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const [base, previous] = process.argv.slice(2)
if (!base) throw Error('Specify a base commit')
const diff = execFileSync('git', ['diff', '--no-color', '--unified=0', base, '--', 'src'], {
  encoding: 'utf8',
  maxBuffer: 16 * 1024 * 1024,
})
const changed = new Set()
let file
for (const line of diff.split('\n')) {
  if (line.startsWith('+++ b/')) file = line.slice(6)
  const match = /^@@ -[\d,]+ \+(\d+)(?:,(\d+))? @@/.exec(line)
  if (!match) continue
  for (let i = 0; i < Number(match[2] ?? 1); i++) changed.add(file + ':' + (Number(match[1]) + i))
}
let total = 0
let covered = 0
for (const line of readFileSync('coverage/lcov.info', 'utf8').split('\n')) {
  if (line.startsWith('SF:')) file = line.slice(3)
  const match = /^DA:(\d+),(\d+)/.exec(line)
  if (!match || !changed.has(file + ':' + match[1])) continue
  total++
  if (Number(match[2]) > 0) covered++
  else console.log('Missed', file + ':' + match[1])
}
console.log('Changed executable lines covered', covered, 'of', total)
if (covered < 0.8 * total) throw Error('Changed-line coverage is below 80%')
if (previous) {
  const lines = (path) => JSON.parse(readFileSync(path, 'utf8')).total.lines.pct
  const before = lines(previous)
  const after = lines('coverage/coverage-summary.json')
  console.log('Line coverage before and after', before, after)
  if (after < before - 1) throw Error('Line coverage dropped by more than one percentage point')
}
