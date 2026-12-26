// Discriminates the `AgentProposal.kind` a client-side tool call would
// produce, WITHOUT doing the full CIRCE translation — that logic is
// single-homed in ATLAS's `translateCapability`
// (src/plugins/host/capabilities/translate.ts). This is used only by the
// plan gate-skip check in `onToolCall`, which needs the kind synchronously,
// before the (async) `capability.apply` round-trip to ATLAS happens. Must be
// kept in lockstep with `translateCapability`'s kind mapping — see the
// fidelity test in chat-session.spec.ts.
export function proposalKind(name: string, args: Record<string, unknown>): string | null {
  switch (name) {
    case 'add_criterion':
      return args.group ? 'addInclusionRule' : 'addEntryEvent'
    case 'add_criteria':
    case 'add_inclusion_rule':
      return 'addInclusionRule'
    case 'set_entry_event':
      return 'addEntryEvent'
    case 'set_observation_window':
      return 'setObservationPeriod'
    case 'add_exit_criterion':
      return 'setExitCriteria'
    case 'set_censor_event':
      return 'addCensoringCriterion'
    case 'navigate_to':
      return 'navigate'
    case 'save_cohort':
      return 'saveCohort'
    case 'create_concept_set':
      return 'addConceptSet'
    case 'create_standalone_concept_set':
      return 'createStandaloneConceptSet'
    case 'create_feature_analysis':
      return 'createFeatureAnalysis'
    case 'create_characterization':
      return 'createCharacterization'
    case 'create_pathway':
      return 'createPathway'
    case 'create_incidence_rate':
      return 'createIncidenceRate'
    case 'add_demographic_criterion':
    case 'add_qualifying_criterion':
      // Both land as a rule/group on the cohort, not an entry event.
      return name === 'add_qualifying_criterion' ? 'addQualifyingCriterion' : 'addInclusionRule'
    case 'set_event_limits':
      return 'setEventLimits'
    case 'set_censor_window':
      return 'setCensorWindow'
    case 'set_era_collapse':
      return 'setEraCollapse'
    case 'use_concept_set':
      return 'useConceptSet'
    case 'remove_inclusion_rule':
      return 'removeInclusionRule'
    case 'remove_entry_event':
      return 'removeEntryEvent'
    case 'set_cohort_expression':
      return 'setCohortExpression'
    case 'edit_cohort_expression':
      return 'patchCohortExpression'
    case 'update_concept_set':
      return 'updateConceptSet'
    case 'update_feature_analysis':
      return 'updateFeatureAnalysis'
    case 'update_characterization':
      return 'updateCharacterization'
    case 'update_pathway':
      return 'updatePathway'
    case 'update_incidence_rate':
      return 'updateIncidenceRate'
    case 'generate_analysis':
      return 'generateAnalysis'
    default:
      return null
  }
}
