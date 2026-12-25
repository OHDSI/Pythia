import { expect, it, vi } from 'vitest'
import {
  acceptProposal, captureProposalContext, handleNavigateTool, proposals,
  recordProposal, setHostBridge,
} from '../src/chat-session'

const original = {
  sourceKey: 'A',
  route: { name: 'cohort', params: { id: 1 } },
  cohort: { id: 1, name: 'First', entryEventCount: 1, inclusionRuleCount: 0, version: 1 },
}
const edited = { ...original, cohort: { ...original.cohort, version: 2 } }
const deps = { addToolResult: vi.fn() }

function setup() {
  proposals.value = {}
  const request = vi.fn()
  setHostBridge({ bus: { request, send: vi.fn(), subscribe: vi.fn() }, applyProposal: vi.fn() })
  captureProposalContext(original)
  return request
}

function save(toolCallId: string, groupId = 'batch') {
  recordProposal({ toolName: 'save_cohort', toolCallId, input: {} }, deps, { groupId })
}

it.each([
  { ...original, sourceKey: 'B' },
  { ...original, route: { name: 'home', params: {} } },
  { ...original, cohort: { ...original.cohort, id: 2 } },
  edited,
  { sourceKey: null, cohort: null },
])('blocks a stale proposal before dispatch %#', async current => {
  const request = setup().mockResolvedValue(current)
  save('a')
  await acceptProposal('a', deps)
  expect(request.mock.calls.map(([name]) => name)).toEqual(['app.getContext'])
  expect(proposals.value.a.applyError).toMatch(/editor or source changed/)
})

it('does not infer a missing target from the currently open editor', async () => {
  const request = setup()
  captureProposalContext({ sourceKey: null, cohort: null })
  save('a')
  await acceptProposal('a', deps)
  expect(request).not.toHaveBeenCalled()
  expect(proposals.value.a.applyError).toMatch(/could not be verified/)
})

it('advances only the accepted batch after an editor change', async () => {
  const request = setup().mockResolvedValueOnce(original).mockResolvedValueOnce({ applied: true })
    .mockResolvedValueOnce(edited).mockResolvedValueOnce(edited).mockResolvedValueOnce({ applied: true })
    .mockResolvedValue(edited)
  save('a')
  save('b')
  save('unrelated', 'other')
  for (const id of ['a', 'b', 'unrelated']) await acceptProposal(id, deps)
  expect(request.mock.calls.filter(([name]) => name === 'capability.apply')).toHaveLength(2)
  expect(proposals.value.b.applyError).toBeUndefined()
  expect(proposals.value.unrelated.applyError).toMatch(/editor or source changed/)
})

it('refreshes the target after intentional navigation', async () => {
  const request = setup().mockResolvedValueOnce({ applied: true }).mockResolvedValueOnce(edited)
    .mockResolvedValueOnce(edited).mockResolvedValueOnce({ applied: true }).mockResolvedValue(edited)
  await handleNavigateTool({ toolCallId: 'nav', input: { view: 'cohort-new' } }, deps)
  save('a')
  await acceptProposal('a', deps)
  expect(request).toHaveBeenCalledWith('capability.apply', { name: 'save_cohort', args: {} })
})

it('never moves remaining approvals to another editor during an apply', async () => {
  const request = setup().mockResolvedValueOnce(original).mockResolvedValueOnce({ applied: true })
    .mockResolvedValue({ ...edited, sourceKey: 'B' })
  save('a')
  save('b')
  await acceptProposal('a', deps)
  await acceptProposal('b', deps)
  expect(request.mock.calls.filter(([name]) => name === 'capability.apply')).toHaveLength(1)
  expect(proposals.value.b.applyError).toMatch(/could not be verified/)
})
