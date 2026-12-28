function distribution(values) {
  const sorted = values.filter(Number.isFinite).sort((a,b) => a-b)
  const quantile = p => sorted[Math.ceil(p * sorted.length)-1] ?? null
  return { n: sorted.length, p50: quantile(.5), p95: quantile(.95) }
}

// Paired bootstrap over definitions. Repetitions of one case stay together.
function interval(values) {
  if (values.length < 2) return null
  let state = 7
  const draws = Array.from({ length: 2000 }, () => {
    let sum = 0
    for (let i = 0; i < values.length; i++) {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0
      sum += values[Math.floor(state / 2**32 * values.length)]
    }
    return sum / values.length
  }).sort((a,b) => a-b)
  return [draws[49], draws[1949]]
}

export function statistics(rows, prior, identify) {
  const groups = Map.groupBy(rows, r => JSON.stringify([r.model, r.mode, r.sourceKey]))
  return Array.from(groups, ([name, group]) => {
    const cases = new Map()
    let paired = 0
    const outcomes = {}
    for (const row of group) {
      const key = row.outcome ?? 'missing'
      outcomes[key] = (outcomes[key] ?? 0) + 1
      const old = prior.get(identify(row))
      if (!old || ![old,row].every(r => ['passed','failed','timedOut'].includes(r.outcome))) continue
      if (!cases.has(row.id)) cases.set(row.id, [])
      cases.get(row.id).push(Number(row.outcome === 'passed') - Number(old.outcome === 'passed'))
      paired++
    }
    const mean = xs => xs.reduce((a,b) => a+b, 0) / xs.length
    const deltas = [...cases.values()].map(mean)
    return { name: JSON.parse(name), outcomes, paired, definitions: cases.size,
      delta: paired ? mean(deltas) : null, interval: interval(deltas),
      seconds: distribution(group.map(r => Number.isFinite(r.durationMs) ? r.durationMs/1000 : null)),
      usd: distribution(group.map(r => r.estimatedUsd)) }
  })
}

export function releaseComparison(rows, baseline, identify) {
  const base = new Map(baseline.rows.map(r => [identify(r),r]))
  const ids = new Set(rows.map(identify))
  if (!base.size || base.size !== baseline.rows.length || ids.size !== rows.length)
    throw Error('Empty reference or duplicate attempts')
  const missing = [...base.keys()].filter(k => !ids.has(k)).length
  const extra = [...ids].filter(k => !base.has(k)).length
  const groups = statistics(rows, base, identify)
  const complete = !missing && !extra && groups.reduce((n,g) => n + g.paired, 0) === rows.length
  const regressions = rows.filter(r => base.get(identify(r))?.outcome === 'passed' &&
    ['failed', 'timedOut'].includes(r.outcome)).map(r => ({
      model: r.model, mode: r.mode, sourceKey: r.sourceKey, id: r.id, repetition: r.repetition, outcome: r.outcome,
    }))
  return { missing, extra, complete, groups, regressions }
}
