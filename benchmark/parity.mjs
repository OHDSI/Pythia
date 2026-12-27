const condition = { domain: 'Condition', conceptId: 201826, conceptName: 'Diabetes' }
const entry = { name: 'set_entry_event', args: condition }
const window = { name: 'set_observation_window', args: { priorDays: 365, postDays: 30 } }
const rule = { name: 'add_inclusion_rule', args: { name: 'prior dx', logicType: 'ALL', events: [condition] } }
export const scenarios = {
  entry: [entry],
  correction: [entry, window, { name: window.name, args: { priorDays: 90, postDays: 0 } }],
  inclusion: [entry, window, rule],
}

// Model the saved form explicitly. ATLAS fills rule defaults, omits a
// null (unbounded) start, and records the supported CDM range on save.
export function persistedForm(expression) {
  const copy = structuredClone(expression)
  copy.cdmVersionRange = '>=5.0.0'
  for (const { expression: group } of copy.InclusionRules) {
    group.Groups ??= []
    group.DemographicCriteriaList ??= []
    for (const criterion of group.CriteriaList) {
      criterion.IgnoreObservationPeriod ??= false
      criterion.RestrictVisit ??= false
      const start = criterion.StartWindow.Start
      if (start.Days === null) delete start.Days
    }
  }
  return copy
}
