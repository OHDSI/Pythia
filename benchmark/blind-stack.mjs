import { cpSync, readdirSync, writeFileSync, mkdtempSync } from 'node:fs'
import { resolve } from 'node:path'
import { blocked } from './tasks.mjs'

// Overlay only a disposable benchmark stack. Avoid modifying the developer's
// plugin or the normal deployment image. Keep the registered vocabulary tools.
const root = mkdtempSync(resolve('benchmark/cache/blind-'))
const plugin = root + '/plugin'
cpSync('agent/plugin', plugin, {
  recursive: true,
  filter: path => {
    const file = path.split('/').at(-1)
    return !['dynamic-tools.ts', 'subagents', 'phenotype-library'].includes(file) &&
      !(file.endsWith('.js') && blocked(file.slice(0, -3)))
  },
})
const tools = readdirSync(plugin + '/agent/tools')
if (!tools.includes('search_concepts.js') || tools.includes('get_reference_phenotype.js')) throw Error('Invalid blind plugin')
const file = root + '/compose.json'
writeFileSync(file, JSON.stringify({ services: { 'atlas3-webapi': {
  volumes: [plugin + ':/usr/src/plugins-dev/pythia:ro'],
} } }))
console.log(file)
