import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const key = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')

export function settings(env) {
  const model = env.BAO_AGENT_MODEL_SPEC || env.BAO_AGENT_MODEL
  const run = env.BENCH_RUN
  const max = Number(env.BENCH_MAX_REQUESTS)
  if (!model || !run || !Number.isSafeInteger(max) || max < 1 || max > 100000)
    throw Error('Specify model, BENCH_RUN and BENCH_MAX_REQUESTS (1–100000)')
  const prices = [env.BENCH_INPUT_USD, env.BENCH_OUTPUT_USD].map(Number)
  if (prices.some(n => !Number.isFinite(n) || n < 0)) throw Error('Set both USD rates per million tokens')
  return { model, run, max, prices, commit: env.GITHUB_SHA ?? env.BENCH_COMMIT ?? 'local',
    seed: env.SEED ?? 'pythia' }
}

// Reserve before forwarding. Exclusive files count interrupted requests too,
// across workers and retries sharing one run directory.
export function budget(dir, limit) {
  mkdirSync(dir, { recursive: true })
  let next = 0
  return () => {
    while (next < limit) {
      try {
        writeFileSync(join(dir, String(next++)), '', { flag: 'wx' })
        return true
      } catch (error) {
        if (error.code !== 'EEXIST') throw error
      }
    }
    return false
  }
}

export function usage(sse) {
  let result = null
  for (const line of sse.split('\n')) {
    if (!line.startsWith('data:')) continue
    try {
      const chunk = JSON.parse(line.slice(5))
      if (chunk.type !== 'finish') continue
      const u = chunk.totalUsage ?? chunk.usage ?? chunk.messageMetadata?.usage
      if ([u?.inputTokens, u?.outputTokens].every(n => Number.isSafeInteger(n) && n >= 0))
        result = [u.inputTokens, u.outputTokens]
    } catch { /* [DONE] and unparseable frames carry no reliable totals */ }
  }
  return result
}

export function bill(count, samples, prices) {
  if (!count || samples.length !== count || samples.some(s => !s))
    return { requests: count, tokens: null, estimatedUsd: null }
  const totals = prices.map((_, i) => samples.reduce((sum, s) => sum + s[i], 0))
  return { requests: count, tokens: totals, estimatedUsd: totals.reduce((usd, n, i) => usd + n * prices[i] / 1e6, 0) }
}

export async function instrument(page, info, metrics, root = 'benchmark/runs') {
  const config = settings(process.env)
  const dir = join(root, key([config.run, config.model, metrics.mode]))
  const reserve = budget(join(dir, 'requests'), config.max)
  Object.assign(metrics, config, { repetition: info.repeatEachIndex })
  const checkpoint = join(dir, key(metrics) + '.json')
  if (existsSync(checkpoint)) {
    const previous = JSON.parse(readFileSync(checkpoint, 'utf8'))
    if (previous.outcome === 'passed') return null
  }
  const chat = /\/pythia\/chat(?:\?|$)/
  let requests = 0
  const samples = []
  await page.route(chat, route => {
    if (route.request().method() !== 'POST') return route.continue()
    if (!reserve()) {
      metrics.exhausted = true
      return route.fulfill({ status: 429, body: 'Benchmark request limit reached' })
    }
    requests++
    return route.continue()
  })
  page.on('response', res => {
    if (chat.test(res.url()) && res.request().method() === 'POST' && res.ok())
      samples.push(res.text().then(usage, () => null))
  })
  return async () => {
    Object.assign(metrics, bill(requests, await Promise.all(samples), config.prices))
    info.annotations.push({ type: 'checkpoint', description: checkpoint })
  }
}

export function summarize(rows) {
  const groups = Map.groupBy(rows, r => JSON.stringify([r.pin, r.sourceKey, r.mode, r.model, r.commit, r.run]))
  return Array.from(groups.values(), group => {
    const { pin, sourceKey, mode, model, commit, run } = group[0]
    const repeated = [...Map.groupBy(group, r => r.id).values()].filter(g => g.length > 1)
    const stable = repeated.filter(g => mode === 'retired'
      ? g.every(x => x.warning === true && x.outcome === 'passed')
      : g.every(x => x.definition && x.outcome === 'passed') &&
      new Set(g.map(x => x.definition)).size === 1)
    const passed = group.filter(r => r.outcome === 'passed').length
    return { pin, sourceKey, mode, model, commit, run, n: group.length, passed,
      rate: passed / group.length, repeated: repeated.length,
      reproducibility: repeated.length ? stable.length / repeated.length : null,
      inconclusive: group.filter(r => r.outcome === 'inconclusive').length,
      estimatedUsd: group.every(r => Number.isFinite(r.estimatedUsd))
        ? group.reduce((s, r) => s + r.estimatedUsd, 0) : null }
  })
}
