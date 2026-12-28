import { expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { Component } from 'vue'
import { ui } from './ui'
import Criterion from '../src/CriterionProposalCard.vue'
import Setting from '../src/CohortSettingProposalCard.vue'
import Exit from '../src/ExitCriterionProposalCard.vue'
import WindowCard from '../src/ObservationWindowProposalCard.vue'
import Inclusion from '../src/InclusionRuleProposalCard.vue'
import SetCard from '../src/ConceptSetProposalCard.vue'
import Standalone from '../src/StandaloneConceptSetProposalCard.vue'
import Expression from '../src/CohortExpressionProposalCard.vue'
import Edit from '../src/CohortExpressionEditCard.vue'
import Save from '../src/SaveCohortProposalCard.vue'
import Feature from '../src/FeatureAnalysisProposalCard.vue'
import Characterization from '../src/CharacterizationProposalCard.vue'
import Pathway from '../src/PathwayProposalCard.vue'
import Rate from '../src/IncidenceRateProposalCard.vue'
import Update from '../src/UpdateProposalCard.vue'
import Generate from '../src/GenerateAnalysisProposalCard.vue'

const items = ['A', 'B', 'C', 'D'].map((conceptName, conceptId) => ({
  conceptName,
  conceptId,
  domain: 'Drug',
}))
const expression = {
  ConceptSets: [{ id: 1, name: 'Metformin' }],
  PrimaryCriteria: {
    CriteriaList: [
      { DrugExposure: { CodesetId: 1, First: true, Age: { Op: 'gte', Value: 18 } } },
      { ConditionOccurrence: { CodesetId: 2, Age: { Op: 'bt', Value: 40, Extent: 60 } } },
    ],
  },
  InclusionRules: [{ name: 'Baseline' }],
  EndStrategy: { DateOffset: { DateField: 'EndDate', Offset: 10 } },
}
const cases: [string, Component, object, string][] = [
  [
    'set_entry_event',
    Criterion,
    { conceptName: 'Aspirin', domain: 'Drug', includeDescendants: true },
    'Aspirin',
  ],
  ['add_criterion', Criterion, { group: 'inclusion', operator: 'between', value: 0, value2: 10 }, '0 – 10'],
  ['exclude', Criterion, { group: 'exclusion', operator: 'gt', value: 4 }, 'Exclusion'],
  [
    'set_observation_window',
    WindowCard,
    { priorDays: 365, postDays: 30 },
    'Lookback 365 days · follow-up 30 days',
  ],
  ['set_exit', Exit, { strategy: 'fixed_duration', offset: 21 }, '21 days'],
  ['end', Exit, { strategy: 'end_of_observation' }, 'End of continuous observation'],
  ['drug', Exit, { strategy: 'continuous_drug' }, 'Continuous drug exposure'],
  ['custom', Exit, { strategy: 'custom_event', concept: items[0] }, 'Trigger: A'],
  ['add_inclusion_rule', Inclusion, { logicType: 'AT_LEAST', count: 2, events: items }, '≥ 2 of'],
  ['at_most', Inclusion, { logicType: 'AT_MOST', events: items }, '≤ 1 of'],
  ['add_criteria', Inclusion, { logic: 'OR', items }, 'Any of'],
  ['and', Inclusion, { items }, 'All of'],
  ['add_demographic_criterion', Setting, { minAge: 0, maxAge: 10, sex: 'female' }, 'Age 0–10 · Female'],
  ['add_demographic_criterion', Setting, { minAge: 18 }, 'Age 18 and over'],
  ['add_demographic_criterion', Setting, { maxAge: 65 }, 'Age up to 65'],
  ['add_demographic_criterion', Setting, {}, 'No restriction given'],
  [
    'set_event_limits',
    Setting,
    { entryEvents: 'first', qualifyingEvents: 'all', inclusionRuleEvents: 'last' },
    'entry: first qualifying event · rules apply to: all · after rules: last',
  ],
  ['set_event_limits', Setting, {}, 'No limit given'],
  ['set_censor_window', Setting, { startDate: '2010-01-01' }, '2010-01-01 → no end'],
  ['set_era_collapse', Setting, { gapDays: 7 }, 'shorter than 7 days'],
  ['use_concept_set', Setting, { conceptSetId: 17, group: 'entry' }, '#17 · entry'],
  ['remove_inclusion_rule', Setting, { id: 'abc' }, 'rule abc'],
  ['remove_entry_event', Setting, { conceptId: 19 }, 'concept 19'],
  ['concept_set', SetCard, { items }, 'and 1 more'],
  ['standalone', Standalone, { items, description: 'Baseline drugs' }, 'Baseline drugs'],
  [
    'set_cohort_expression',
    Expression,
    { expression, summary: 'Adults' },
    'Drug: Metformin (first ever) · age ≥ 18',
  ],
  [
    'edit_cohort_expression',
    Edit,
    { operations: [{ op: 'remove', path: '/EndStrategy' }] },
    'Remove EndStrategy',
  ],
  ['save_cohort', Save, { name: 'Adult cohort', description: 'Trial' }, 'Adult cohort'],
  [
    'feature',
    Feature,
    { design: { days: 30 }, domain: 'Drug', statType: 'Count', description: 'Drug use' },
    '"days":30',
  ],
  ['feature-short', Feature, { design: 'Short' }, 'Short'],
  ['feature-long', Feature, { design: 'x'.repeat(81) }, 'x'.repeat(77) + '…'],
  [
    'characterization',
    Characterization,
    {
      cohorts: [{ name: 'One' }, { name: 'Two' }, { name: 'Three' }],
      featureAnalyses: [{ name: 'Age' }],
      description: 'Details',
    },
    'One, Two (+1 more)',
  ],
  [
    'pathway',
    Pathway,
    {
      targetCohorts: [1],
      eventCohorts: [2, 3],
      combinationWindow: 14,
      allowRepeats: true,
      description: 'Order',
    },
    '14 days',
  ],
  [
    'incidence',
    Rate,
    {
      targetIds: [1],
      outcomeIds: [2],
      timeAtRisk: { start: { Offset: -7 }, end: { Offset: 1 } },
      studyWindow: { endDate: '2025' },
      description: 'Rate',
    },
    'StartDate -7 → EndDate +1',
  ],
  [
    'update_concept_set',
    Update,
    {
      id: 8,
      name: 'New',
      description: '',
      items: [],
      itemsToAdd: [1],
      domain: 'Drug',
      studyWindow: null,
      design: {},
      timeAtRisk: {},
    },
    'Clear description',
  ],
  ['generate_analysis', Generate, { analysisType: 'cohort', sourceKey: 'EUNOMIA' }, 'Generate the cohort'],
  ['generate_analysis', Generate, { analysisType: 'other' }, 'Run the analysis'],
]

function card(component: Component, args: object, toolName = 'unknown') {
  const proposal = { id: 'p7', status: 'pending', args, toolName }
  return mount(component, { global: ui(), props: { proposal } })
}

it.each(cases)(
  '%s shows the proposed change and routes decisions to its own ID',
  async (tool, component, args, expected) => {
    const w = card(component, args, tool)
    expect(w.text()).toContain(expected)
    await w.get('.accept').trigger('click')
    expect(w.emitted('accept')).toEqual([['p7']])
    expect(w.emitted('reject')).toBeUndefined()
    await w.setProps({ proposal: { id: 'p7', status: 'accepted', args, toolName: tool } })
    expect(w.find('.reject').exists()).toBe(false)
    const other = card(component, args, tool)
    await other.get('.reject').trigger('click')
    expect(other.emitted('reject')).toEqual([['p7']])
    expect(other.emitted('accept')).toBeUndefined()
    await other.setProps({ proposal: { id: 'p7', status: 'rejected', args: {}, toolName: tool } })
    expect(other.find('.accept').exists()).toBe(false)
  },
)

it('shows the complete JSON behind an exposure exit and surfaces a host refusal', async () => {
  const raw = { ...expression, EndStrategy: { CustomEra: { DrugCodesetId: 1, GapDays: 2 } } }
  const args = { expression: JSON.stringify(raw) }
  const w = card(Expression, args)
  expect(w.text()).toContain('gaps ≤ 2 days')
  expect(w.text()).toContain('age 40–60')
  expect(w.find('pre').exists()).toBe(false)
  expect(w.get('.json-toggle').attributes('aria-expanded')).toBe('false')
  await w.get('.json-toggle').trigger('click')
  expect(w.get('.json-toggle').attributes('aria-expanded')).toBe('true')
  expect(JSON.parse(w.get('pre').text())).toEqual(raw)
  await w.setProps({ proposal: { args, status: 'accepted', applyError: 'stale revision' } })
  expect(w.text()).toContain('stale revision')
})

it('preserves action labels for different kinds of approval', () => {
  for (const [component, label] of [
    [Save, 'Save'], [Generate, 'Generate'], [Update, 'Apply'],
    [Standalone, 'Create & open'], [WindowCard, 'Accept'],
  ] as const) {
    const w = card(component, {})
    expect(w.get('.accept').text()).toBe(label)
    expect(w.get('.reject').text()).toBe('Reject')
  }
})

it('never reports a failed save as persisted', async () => {
  const w = card(Save, { name: 'Trial' })
  await w.setProps({ proposal: { args: { name: 'Trial' }, status: 'accepted', applyError: 'Timeout' } })
  expect(w.get('[role=alert]').text()).toContain('Timeout')
  expect(w.text()).not.toContain('Saved')
})

it('keeps dismissed cards distinct from explicit rejections', () => {
  const components = new Set(cases.map(([, component]) => component))
  expect(components.size).toBe(16)
  for (const component of components) {
    const w = mount(component, {
      global: ui(),
      props: { proposal: { args: {}, toolName: 'unknown', status: 'dismissed' } },
    })
    expect(w.text()).toContain('Dismissed')
    expect(w.find('.accept').exists()).toBe(false)
  }
})

it.each([
  [Expression, { expression: '!' }, 'could not be read'],
  [Expression, { expression: { ExpressionLimit: { Type: 'First' } } }, 'one episode per person'],
  [
    Expression,
    {
      expression: {
        PrimaryCriteria: { CriteriaList: [{ ConditionOccurrence: { CodesetId: 9 } }] },
        InclusionRules: [{}],
      },
    },
    'Unnamed rule',
  ],
  [Expression, { expression: { EndStrategy: { DateOffset: { Offset: 7 } } } }, '7 days after event start'],
  [Criterion, { operator: 'between', value: 0 }, '0 – ?'],
  [Exit, { strategy: 'fixed_duration' }, '0 days'],
  [Inclusion, { events: [{}, ...items], logicType: 'AT_LEAST' }, '≥ 1 of'],
  [
    Rate,
    { timeAtRisk: { start: { Offset: 2 }, end: { Offset: -2 } }, studyWindow: { startDate: '2019' } },
    'StartDate +2 → EndDate -2',
  ],
  [Rate, { timeAtRisk: {} }, 'StartDate +0 → EndDate +0'],
  [Update, { description: 'revised', studyWindow: {} }, 'Update study window'],
  [Standalone, { items: items.slice(0, 1) }, '1 concept'],
  [SetCard, { items: items.slice(0, 1) }, '1 concept'],
] as [Component, object, string][])('renders edge cases for %s %j', (component, args, label) => {
  expect(card(component, args).text()).toContain(label)
})

it('shows a host refusal on every proposal card', () => {
  const components = new Set(cases.map(([, component]) => component))
  expect(components.size).toBe(16)
  for (const component of components) {
    const w = mount(component, {
      global: ui(),
      props: { proposal: { args: {}, toolName: 'unknown', status: 'accepted', applyError: 'Refused' } },
    })
    expect(w.text()).toContain('Refused')
    expect(w.text()).not.toMatch(/Applied|Saved/)
  }
})
