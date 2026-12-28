import { expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { host, ui } from './ui'
import PlanCard from '../src/PlanCard.vue'
import Group from '../src/ProposalGroupCard.vue'
import Save from '../src/SaveCohortProposalCard.vue'
import Ask from '../src/AskUserCard.vue'
import Chips from '../src/AttachmentChips.vue'
import Toast from '../src/UndoToast.vue'
import {
  lastNavigation,
  handleNavigateTool,
  setHostBridge,
  sessionRouteContext,
  undoLastNavigation,
} from '../src/chat-session'

it('keeps free responses distinct from suggested answers and locks the answered question', async () => {
  const ask = {
    id: 'q',
    question: 'Select age',
    status: 'pending',
    allowCustom: true,
    options: [{ id: 'a', label: 'Adults', description: '18+' }],
  }
  const w = mount(Ask, { global: ui(), props: { ask } })
  await w.get('.option').trigger('click')
  expect(w.emitted('answer')).toEqual([['q', { id: 'a', label: 'Adults' }]])
  await w.get('.custom-toggle').trigger('click')
  expect(w.get('input').attributes('aria-label')).toBe(ask.question)
  expect(w.get('.custom-send').attributes('disabled')).toBeDefined()
  await w.get('input').setValue(' ')
  await w.get('input').trigger('keydown.enter')
  expect(w.emitted('answer')).toHaveLength(1)
  await w.get('input').setValue('  over 65 ')
  await w.get('.custom-send').trigger('click')
  expect(w.emitted('answer')?.[1]).toEqual(['q', { label: 'over 65' }])
  await w.setProps({ ask: { ...ask, status: 'answered', chosen: { label: 'over 65' } } })
  expect(w.text()).toContain('over 65')
  expect(w.find('button').exists()).toBe(false)
})

it('submits a custom answer once on Enter', async () => {
  const ask = { id: 'q', question: 'Age?', status: 'pending', options: [], allowCustom: true }
  const w = mount(Ask, { global: ui(), props: { ask } })
  await w.get('.custom-toggle').trigger('click')
  await w.get('input').setValue('  Adults  ')
  await w.get('input').trigger('keydown.enter')
  expect(w.emitted('answer')).toEqual([['q', { label: 'Adults' }]])
  expect(w.find('input').exists()).toBe(false)
})

it('distinguishes item and group IDs, and retires batch actions once resolved', async () => {
  const items = ['a', 'b'].map((id) => ({
    id,
    args: { name: id },
    status: 'pending',
    toolName: 'save_cohort',
  }))
  const w = mount(Group, { global: ui(), props: { groupId: 'turn', items, cardComponentFor: () => Save } })
  expect(w.text()).toContain('2 pending')
  expect(w.find('button button').exists()).toBe(false)
  expect(w.get('.accept').attributes('type')).toBe('button')
  expect(w.get('.reject').attributes('type')).toBe('button')
  await w.get('.group-header').trigger('click')
  expect(w.get('.group-body').isVisible()).toBe(false)
  await w.get('.group-header').trigger('click')
  await w.get('.accept-all').trigger('click')
  await w.get('.reject-all').trigger('click')
  expect(w.get('.group-header').attributes('aria-expanded')).toBe('true')
  expect(w.emitted('acceptAll')).toEqual([['turn']])
  expect(w.emitted('rejectAll')).toEqual([['turn']])
  await w.get('.accept').trigger('click')
  await w.findAll('.reject')[1].trigger('click')
  expect(w.emitted('acceptOne')).toEqual([['a']])
  expect(w.emitted('rejectOne')).toEqual([['b']])
  await w.setProps({ items: items.map((p, i) => ({ ...p, status: i ? 'accepted' : 'rejected' })) })
  expect(w.get('.counts').text()).toBe('1✓1✕')
  expect(w.find('.batch-actions').exists()).toBe(false)
})

it('opens only actionable plan steps and sanitizes the document', async () => {
  const steps = ['done', 'blocked', 'pending', 'in_progress'].map((status, id) => ({
    id: String(id),
    status,
    label: 'Step ' + id,
    description: 'Details',
    linkedRoute: id < 2 ? 'cohorts' : undefined,
  }))
  const plan = { status: 'active', steps, title: 'Design', document: '**Plan** <script>alert(1)</script>' }
  const w = mount(PlanCard, { global: ui(), props: { plan } })
  expect(w.text()).toContain('1 / 4')
  expect(w.findAll('.v-btn')).toHaveLength(1)
  await w.get('.v-btn').trigger('click')
  expect(w.emitted('open-step')).toEqual([[steps[1]]])
  await w.get('.cohort-agent-plan__doc-toggle').trigger('click')
  expect(w.get('strong').text()).toBe('Plan')
  expect(w.find('script').exists()).toBe(false)
  await w.get('.cohort-agent-plan__header').trigger('click')
  await w.setProps({ plan: { ...plan, status: 'completed', document: '', steps: [] } })
  expect(w.text()).toContain('All steps complete')
  expect(w.find('.cohort-agent-plan__doc').exists()).toBe(false)
  await w.setProps({ plan: { ...plan, status: 'abandoned' } })
  expect(w.classes()).toContain('cohort-agent-plan--abandoned')
})

it('distinguishes reading, truncated, unavailable and image attachments', async () => {
  const pdf = { filename: 'study.pdf', mediaType: 'application/pdf', size: 123, pages: 1 }
  const items = [
    { id: '1', info: pdf },
    { id: '2', info: { ...pdf, truncated: true, pages: 2 } },
    { id: '3', info: { ...pdf, unavailable: true } },
    { id: '4', info: pdf, reading: true },
    { id: '5', info: { mediaType: 'image/png', filename: 'image' }, previewUrl: 'blob:a' },
    { id: '6', info: { mediaType: 'image/png', filename: 'b' } },
  ]
  const w = mount(Chips, { global: ui(), props: { items, removable: true, align: 'end' } })
  expect(w.findAll('.attachment-chip__badge').map((b) => b.text())).toEqual([
    'Sent as text',
    'Text, cut short',
  ])
  expect(w.text()).toContain('2 pages')
  expect(w.text()).toContain('No longer available')
  expect(w.text()).toContain('Reading…')
  await w.get('[aria-label="Remove image"]').trigger('click')
  expect(w.emitted('remove')).toEqual([['5']])
  await w.setProps({ removable: false, align: 'start' })
  expect(w.find('button').exists()).toBe(false)
})

it('undo returns to the captured route, while dismissal and expiry never navigate', async () => {
  vi.useFakeTimers()
  try {
    const bus = host().messageBus
    const applyProposal = vi.fn()
    const addToolResult = vi.fn()
    setHostBridge({ bus, applyProposal })
    sessionRouteContext.value = { routeName: 'cohort-edit', routeParams: { id: 7 } }
    const nav = () =>
      handleNavigateTool({ toolCallId: 'n', input: { view: 'cohorts', reason: 'Review' } }, { addToolResult })
    const w = mount(Toast)
    await nav()
    expect(w.text()).toContain('the cohort list — Review')
    await w.get('.undo-toast__action').trigger('click')
    expect(applyProposal).toHaveBeenCalledWith(
      expect.objectContaining({ route: { name: 'cohort-edit', params: { id: 7 } } }),
    )
    expect(undoLastNavigation()).toBe(false)
    sessionRouteContext.value = null
    await nav()
    expect(w.find('.undo-toast__action').exists()).toBe(false)
    await w.get('.undo-toast__dismiss').trigger('click')
    expect(lastNavigation.value).toBeNull()
    await nav()
    await vi.advanceTimersByTimeAsync(5000)
    await nextTick()
    expect(w.find('[role=status]').exists()).toBe(false)
    expect(applyProposal).toHaveBeenCalledTimes(1)
    bus.request.mockRejectedValueOnce(new Error('hidden'))
    await nav()
    expect(addToolResult).toHaveBeenLastCalledWith(
      expect.objectContaining({ output: expect.objectContaining({ applied: false }) }),
    )
  } finally {
    vi.useRealTimers()
  }
})
