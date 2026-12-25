// Shared by the panel and evaluation harness. Keep free of DOM imports.
export const CLIENT_SIDE_TOOLS = new Set([
  'add_criterion',
  'add_criteria',
  'set_entry_event',
  'set_observation_window',
  'add_exit_criterion',
  'set_censor_event',
  'add_inclusion_rule',
  'save_cohort',
  'create_standalone_concept_set',
  'create_feature_analysis',
  'create_characterization',
  'create_pathway',
  'create_incidence_rate',
  // Edit-existing artifact tools (Phase 3 — partial-merge into open editor)
  'update_concept_set',
  'update_feature_analysis',
  'update_characterization',
  'update_pathway',
  'update_incidence_rate',
  // Runs a saved analysis (the Generate button). Proposal-gated like the rest.
  'generate_analysis',
  // The rest of the cohort model. A capability missing from this set produces
  // no proposal card, so its tool call is never resolved — the next message
  // then fails with AI_MissingToolResultsError and the session is dead. Keep
  // this in lockstep with ATLAS's capability registry.
  'add_demographic_criterion',
  'set_event_limits',
  'add_qualifying_criterion',
  'set_censor_window',
  'set_era_collapse',
  'use_concept_set',
  'remove_inclusion_rule',
  'remove_entry_event',
  // A whole Circe definition, for designs the per-part tools cannot express.
  'set_cohort_expression',
  // JSON Patch on the open definition: one change without restating the rest.
  'edit_cohort_expression',
])
