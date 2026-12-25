// Each oracle edits a JS object directly. The host receives a separate
// guarded JSON Patch, including a precise inverse for the undo scenario.
export function* edits(ref) {
  function change(label, path, previous, value, apply) {
    const expected = structuredClone(ref)
    apply(expected)
    const patch = (from, to) => [
      ...(from === undefined ? [] : [{ op: 'test', path, value: from }]),
      { op: to === undefined ? 'remove' : from === undefined ? 'add' : 'replace', path,
        ...(to === undefined ? {} : { value: to }) },
    ]
    return { label, expected, operations: patch(previous, value), undo: patch(value, previous) }
  }
  const primary = ref.PrimaryCriteria
  const prior = primary.ObservationWindow?.PriorDays
  const days = prior === 365 ? 30 : 365
  if (primary.ObservationWindow) yield change('lookback', '/PrimaryCriteria/ObservationWindow/PriorDays',
    prior, days, e => { e.PrimaryCriteria.ObservationWindow.PriorDays = days })
  const limit = ref.ExpressionLimit.Type === 'All' ? 'First' : 'All'
  yield change('event limit', '/ExpressionLimit/Type', ref.ExpressionLimit.Type, limit,
    e => { e.ExpressionLimit.Type = limit })
  const offset = ref.EndStrategy?.DateOffset?.Offset === 30 ? 7 : 30
  const exit = { DateOffset: { DateField: 'StartDate', Offset: offset } }
  yield change('follow-up', '/EndStrategy', ref.EndStrategy, exit,
    e => { e.EndStrategy = { DateOffset: { DateField: 'StartDate', Offset: offset } } })
  const rules = ref.InclusionRules
  if (rules.length) yield change('remove last rule', '/InclusionRules/' + (rules.length - 1),
    rules.at(-1), undefined, e => { e.InclusionRules.pop() })
  const events = primary.CriteriaList
  if (events.length === 1) {
    const domain = Object.keys(events[0])[0]
    if (['ConditionOccurrence', 'DrugExposure', 'ProcedureOccurrence', 'Measurement'].includes(domain)
        && !events[0][domain].Age) {
      yield change('adult entry', '/PrimaryCriteria/CriteriaList/0/' + domain + '/Age',
        undefined, { Op: 'gte', Value: 18 },
        e => { e.PrimaryCriteria.CriteriaList[0][domain].Age = { Op: 'gte', Value: 18 } })
    }
  }
  // An additional exclusion for any prior diabetes diagnosis, using a new local set.
  const id = Math.max(-1, ...ref.ConceptSets.map(c => c.id)) + 1
  const set = { id, name: 'Diabetes', expression: { items: [
    { concept: { CONCEPT_ID: 201820, CONCEPT_NAME: 'Diabetes mellitus', DOMAIN_ID: 'Condition', VOCABULARY_ID: 'SNOMED', CONCEPT_CODE: '73211009',
        STANDARD_CONCEPT: 'S', STANDARD_CONCEPT_CAPTION: 'Standard', INVALID_REASON: 'V',
        INVALID_REASON_CAPTION: 'Valid', CONCEPT_CLASS_ID: 'Clinical Finding' },
      includeDescendants: true, isExcluded: false, includeMapped: false },
  ] } }
  const rule = { name: 'No earlier diabetes', expression: { Type: 'ALL', Groups: [],
    DemographicCriteriaList: [], CriteriaList: [{
      Criteria: { ConditionOccurrence: { CodesetId: id } },
      StartWindow: { Start: { Coeff: -1 }, End: { Coeff: -1, Days: 1 } },
      RestrictVisit: false, IgnoreObservationPeriod: false,
      Occurrence: { Type: 0, Count: 0, IsDistinct: false },
    }] } }
  const expected = structuredClone(ref)
  expected.ConceptSets.push(set)
  expected.InclusionRules.push(rule)
  yield { label: 'prior diabetes', expected, operations: [
    { op: 'add', path: '/ConceptSets/-', value: set },
    { op: 'add', path: '/InclusionRules/-', value: rule },
  ], undo: [
    { op: 'test', path: '/InclusionRules/' + rules.length, value: rule },
    { op: 'remove', path: '/InclusionRules/' + rules.length },
    { op: 'test', path: '/ConceptSets/' + ref.ConceptSets.length, value: set },
    { op: 'remove', path: '/ConceptSets/' + ref.ConceptSets.length },
  ] }
}
