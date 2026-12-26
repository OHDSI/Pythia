import { codesetItems, type CohortExpression, type WebApi } from './webapi'

// What a cohort definition does beyond its index concepts, read from the
// expression itself. On a small dataset like Eunomia most of this logic is
// invisible in the generated cohort (dropping a 30-day washout or an asthma
// exclusion changes nothing there), so scoring the data alone would pass a
// definition that left it out. Comparing the logic catches that on any data.

export type Exit =
  | { kind: 'end of observation' }
  | { kind: 'fixed offset'; from: string; days: number }
  | { kind: 'continuous exposure'; gapDays: number; offsetDays: number }

export interface CohortLogic {
  // At most one episode per person (a First limit at entry, on qualifying
  // events when there are qualifying criteria, or on the final cohort).
  priorDays: number
  postDays: number
  onePerPerson: boolean
  exit: Exit
  // "No earlier index event within N days" rules, in days (Infinity = ever).
  washouts: number[]
  // "No earlier X" rules on concepts other than the index event's.
  exclusions: { concepts: Set<number>; lookbackDays: number; label: string }[]
  // Age condition per entry domain ('*' when it applies to the whole cohort).
  entryAge: Record<string, string>
}

const DAYS_EVER = Number.POSITIVE_INFINITY

function exitOf(expr: CohortExpression): Exit {
  const end = expr.EndStrategy as Record<string, any> | null | undefined
  const eraPad = Number((expr.CollapseSettings as { EraPad?: number } | undefined)?.EraPad ?? 0)
  // Ending each episode at its event's end and merging episodes less than N
  // days apart is the same as a continuous-exposure exit with N-day gaps, the
  // way the opioid reference (#1182) writes it. Count both as one exit.
  if (end?.DateOffset && (end.DateOffset.DateField ?? 'StartDate') === 'EndDate' && eraPad > 0) {
    return { kind: 'continuous exposure', gapDays: eraPad, offsetDays: Number(end.DateOffset.Offset ?? 0) }
  }
  if (end?.DateOffset) return { kind: 'fixed offset', from: end.DateOffset.DateField ?? 'StartDate', days: Number(end.DateOffset.Offset ?? 0) }
  if (end?.CustomEra) return { kind: 'continuous exposure', gapDays: Number(end.CustomEra.GapDays ?? 0), offsetDays: Number(end.CustomEra.Offset ?? 0) }
  return { kind: 'end of observation' }
}

function onePerPerson(expr: CohortExpression): boolean {
  const first = (k: string) => (expr[k] as { Type?: string } | undefined)?.Type === 'First'
  const primary = (expr.PrimaryCriteria as Record<string, any>).PrimaryCriteriaLimit?.Type === 'First'
  const qualifying = first('QualifiedLimit') && !!(expr.AdditionalCriteria as Record<string, any> | null)?.CriteriaList?.length
  return primary || qualifying || first('ExpressionLimit')
}

const OPS: Record<string, string> = { lt: '<', lte: '<=', eq: '=', gt: '>', gte: '>=', neq: '!=' }
const ageText = (a: { Op?: string; Value?: number; Extent?: number } | undefined) =>
  a ? (a.Op === 'bt' ? `${a.Value}-${a.Extent}` : a.Op === '!bt' ? `not ${a.Value}-${a.Extent}` : `${OPS[a.Op ?? ''] ?? a.Op} ${a.Value}`) : undefined

// Criteria that require an earlier record to be absent: exactly 0 or at most
// 0 occurrences, in a window that closes at (or before) the index date, inside
// an ALL group (an ANY group with one member means the same).
function absences(group: Record<string, any> | null | undefined, out: { domain: string; codeset: unknown; lookbackDays: number }[] = []) {
  if (!group) return out
  const list: Record<string, any>[] = group.CriteriaList ?? []
  const conjunctive = group.Type === 'ALL' || list.length + (group.Groups?.length ?? 0) === 1
  if (conjunctive) {
    for (const c of list) {
      const occ = c.Occurrence ?? {}
      const none = Number(occ.Count) === 0 && (occ.Type === 0 || occ.Type === 1)
      const start = c.StartWindow?.Start ?? {}
      const end = c.StartWindow?.End ?? {}
      const before = start.Coeff === -1 && (end.Coeff === -1 || Number(end.Days ?? 0) === 0)
      if (!none || !before) continue
      for (const [domain, body] of Object.entries(c.Criteria ?? {})) {
        out.push({ domain, codeset: (body as Record<string, any>)?.CodesetId, lookbackDays: start.Days === undefined || start.Days === null ? DAYS_EVER : Number(start.Days) })
      }
    }
  }
  for (const g of group.Groups ?? []) absences(g, out)
  return out
}

function ages(group: Record<string, any> | null | undefined, out: string[] = []): string[] {
  if (!group) return out
  for (const d of group.DemographicCriteriaList ?? []) { const t = ageText(d.Age); if (t) out.push(t) }
  for (const g of group.Groups ?? []) ages(g, out)
  return out
}

export async function cohortLogic(api: WebApi, sourceKey: string, expr: CohortExpression, indexConcepts: Set<number>): Promise<CohortLogic> {
  const resolved = new Map<unknown, Set<number>>()
  const concepts = async (codeset: unknown) => {
    if (!resolved.has(codeset)) {
      const items = codesetItems(expr, codeset)
      resolved.set(codeset, new Set(items.length ? await api.resolveConceptSet(sourceKey, { items }) : []))
    }
    return resolved.get(codeset)!
  }

  const groups = [expr.AdditionalCriteria as Record<string, any> | null, ...(expr.InclusionRules ?? []).map(r => r.expression)]
  const washouts: number[] = []
  const exclusions: CohortLogic['exclusions'] = []
  for (const g of groups) {
    for (const a of absences(g)) {
      const cs = await concepts(a.codeset)
      if (!cs.size) continue
      const shared = [...cs].filter(c => indexConcepts.has(c)).length
      if (shared / cs.size >= 0.5) {
        washouts.push(a.lookbackDays)
      } else {
        // The same concepts excluded from several domains (a condition and an
        // observation, say) are one exclusion.
        const same = exclusions.find(x => x.concepts.size === cs.size && [...cs].every(c => x.concepts.has(c)))
        if (same) same.lookbackDays = Math.max(same.lookbackDays, a.lookbackDays)
        else exclusions.push({ concepts: cs, lookbackDays: a.lookbackDays, label: expr.ConceptSets.find(s => s.id === a.codeset)?.name?.trim() ?? `codeset ${a.codeset}` })
      }
    }
  }

  const entryAge: Record<string, string> = {}
  const global = groups.flatMap(g => ages(g))
  if (global.length) entryAge['*'] = [...new Set(global)].sort().join(' & ')
  for (const c of expr.PrimaryCriteria.CriteriaList) {
    for (const [domain, body] of Object.entries(c)) {
      const t = ageText((body as Record<string, any>)?.Age)
      if (t) entryAge[domain] = entryAge[domain] && entryAge[domain] !== t ? `${entryAge[domain]} | ${t}` : t
    }
  }

  const window = (expr.PrimaryCriteria as { ObservationWindow?: { PriorDays?: number; PostDays?: number } })?.ObservationWindow
  return { priorDays: Number(window?.PriorDays ?? 0), postDays: Number(window?.PostDays ?? 0),
    onePerPerson: onePerPerson(expr), exit: exitOf(expr), washouts: [...new Set(washouts)].sort((a, b) => a - b), exclusions, entryAge }
}

const near = (a: number, b: number) => a === b || Math.abs(a - b) <= Math.max(1, 0.1 * Math.max(Math.abs(a), Math.abs(b)))
const days = (d: number) => (d === DAYS_EVER ? 'any time' : `${d} days`)
const exitText = (x: Exit) =>
  x.kind === 'fixed offset' ? `${x.days} days after ${x.from}` : x.kind === 'continuous exposure' ? `continuous exposure, ${x.gapDays}-day gaps and ${x.offsetDays}-day offset` : x.kind

// Every way the built cohort's logic differs from the reference's, in words.
export function compareLogic(built: CohortLogic, ref: CohortLogic): string[] {
  const out: string[] = []
  for (const field of ['priorDays', 'postDays'] as const) {
    if (built[field] !== ref[field]) out.push(`observation ${field}: reference ${ref[field]}, built ${built[field]}`)
  }
  if (built.onePerPerson !== ref.onePerPerson) {
    out.push(ref.onePerPerson ? 'reference keeps one episode per person; built cohort keeps every event' : 'reference keeps every event; built cohort keeps one per person')
  }

  const be = built.exit, re = ref.exit
  const exitMatches = be.kind === re.kind && (
    be.kind === 'end of observation' ||
    (be.kind === 'fixed offset' && re.kind === 'fixed offset' && be.from === re.from && near(be.days, re.days)) ||
    (be.kind === 'continuous exposure' && re.kind === 'continuous exposure' && near(be.gapDays, re.gapDays) && be.offsetDays === re.offsetDays))
  if (!exitMatches) out.push(`exit: reference ends at ${exitText(re)}, built at ${exitText(be)}`)

  for (const w of ref.washouts) {
    if (!built.washouts.some(b => b === w || near(b, w))) out.push(`washout: reference requires no earlier index event within ${days(w)}; built has ${built.washouts.length ? built.washouts.map(days).join(', ') : 'none'}`)
  }
  for (const w of built.washouts) {
    if (!ref.washouts.some(r => r === w || near(r, w))) out.push(`washout: built adds one of ${days(w)} the reference does not have`)
  }

  for (const x of ref.exclusions) {
    const match = built.exclusions.find(b => [...x.concepts].filter(c => b.concepts.has(c)).length / x.concepts.size >= 0.5)
    if (!match) out.push(`exclusion: reference excludes prior "${x.label}" (${days(x.lookbackDays)}); built does not`)
    else if (!(match.lookbackDays === x.lookbackDays || near(match.lookbackDays, x.lookbackDays))) {
      out.push(`exclusion "${x.label}": reference looks back ${days(x.lookbackDays)}, built ${days(match.lookbackDays)}`)
    }
  }
  for (const b of built.exclusions) {
    if (!ref.exclusions.some(x => [...x.concepts].filter(c => b.concepts.has(c)).length / x.concepts.size >= 0.5)) {
      out.push(`exclusion: built excludes prior "${b.label}", the reference does not`)
    }
  }

  const domains = new Set([...Object.keys(ref.entryAge), ...Object.keys(built.entryAge)])
  const ageFor = (l: CohortLogic, d: string) => [l.entryAge['*'], d === '*' ? undefined : l.entryAge[d]].filter(Boolean).join(' & ') || 'none'
  for (const d of domains) {
    if (ageFor(built, d) !== ageFor(ref, d)) out.push(`age (${d === '*' ? 'whole cohort' : d}): reference ${ageFor(ref, d)}, built ${ageFor(built, d)}`)
  }
  return out
}
