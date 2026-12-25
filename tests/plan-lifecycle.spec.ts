import { beforeEach, it, expect } from 'vitest'
import {
  activePlan,
  planHistory,
  resetPlans,
  applyPlanToolCall,
  applyCreatePlan,
  applyUpdatePlanStep,
  markStepProgress,
  applyGatedPlan,
  gateProposal,
  isPlanTool,
} from '../src/plan-state'

beforeEach(resetPlans)

it('normalizes input, disambiguates IDs and archives only after the last step', () => {
  const res = applyCreatePlan({
    title: '  ',
    document: '  Design  ',
    steps: [
      {
        id: ' a ',
        label: ' First ',
        linkedProposalKind: ' save ',
        linkedRoute: ' cohorts ',
        description: ' Details ',
      },
      { id: 'a', label: '', linkedProposalKind: 'save' },
      {},
    ],
  })
  expect(res).toEqual({ ok: true, planId: activePlan.value!.id })
  expect(activePlan.value).toMatchObject({
    title: 'Plan',
    document: 'Design',
    status: 'active',
    steps: [
      {
        id: 'a',
        label: 'First',
        linkedProposalKind: 'save',
        linkedRoute: 'cohorts',
        description: 'Details',
        status: 'pending',
      },
      { id: 'a-2', label: 'Step 2' },
      { id: 'step-3', label: 'Step 3' },
    ],
  })
  expect(markStepProgress('other', 'done')).toBe(false)
  expect(markStepProgress('save', 'done')).toBe(true)
  expect(markStepProgress('save', 'in_progress')).toBe(true)
  expect(activePlan.value!.steps.map((s) => s.status)).toEqual(['done', 'in_progress', 'pending'])
  expect(markStepProgress('save', 'done')).toBe(true)
  expect(markStepProgress('save', 'done')).toBe(false)
  expect(planHistory.value).toHaveLength(0)
  expect(applyPlanToolCall('update_plan_step', { stepId: ' step-3 ', status: 'done' })).toEqual({ ok: true })
  expect(planHistory.value.map((p) => p.status)).toEqual(['completed'])
  expect(activePlan.value).toBeNull()
  expect(markStepProgress('save', 'done')).toBe(false)
})

it('validates plan tool inputs before replacing a plan', () => {
  expect(isPlanTool('create_plan')).toBe(true)
  expect(isPlanTool('update_plan_step')).toBe(true)
  expect(isPlanTool('other')).toBe(false)
  expect(applyPlanToolCall('other', {})).toEqual({ ok: false, reason: 'unknown plan tool: other' })
  expect(applyPlanToolCall('update_plan_step', null)).toEqual({ ok: false, reason: 'no active plan' })
  expect(applyPlanToolCall('create_plan', null)).toEqual({
    ok: false,
    reason: 'steps must be a non-empty array',
  })
  expect(applyGatedPlan({ steps: [] })).toEqual({ ok: false, reason: 'template payload has no steps' })
  applyCreatePlan({ title: ' One ', steps: [{ label: 'Task' }] })
  expect(applyUpdatePlanStep({})).toEqual({ ok: false, reason: 'stepId is required' })
  expect(applyUpdatePlanStep({ stepId: 'step-1', status: 'invalid' })).toEqual({
    ok: false,
    reason: 'status must be one of pending, in_progress, done, blocked',
  })
  expect(applyUpdatePlanStep({ stepId: 'other', status: 'done' })).toEqual({
    ok: false,
    reason: 'unknown stepId: other',
  })
  expect(activePlan.value!.steps[0].status).toBe('pending')
  applyGatedPlan({
    title: 'Two',
    steps: [
      { id: 'entry', label: 'Entry', linkedProposalKind: 'event', required: true },
      { id: 'save', label: 'Save', linkedProposalKind: 'persist', required: true },
    ],
  })
  expect(planHistory.value[0]).toMatchObject({ title: 'One', status: 'abandoned' })
  expect(gateProposal('event')).toEqual({ ok: true })
  expect(gateProposal('persist')).toEqual({
    ok: false,
    reason: 'Step "Entry" (entry) must complete before this one. Do that step first.',
  })
  markStepProgress('event', 'done')
  expect(gateProposal('persist')).toEqual({ ok: true })
})
