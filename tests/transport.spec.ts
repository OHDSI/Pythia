import { it, expect, beforeEach, afterEach, vi } from 'vitest'
import { nextTick } from 'vue'
import {
  getChatInstance,
  activeSessionId,
  asks,
  proposals,
  newChat,
  recordProposal,
  resolveProposal,
  setHostBridge,
  setTokenProvider,
  sessionToken,
  sessionSourceKey,
  setAutoApproveProposals,
  maxStepsReached,
  switchToSession,
  deleteChatSession,
  sessionIndex,
  clearCurrentSession,
} from '../src/chat-session'
import { activePlan, applyGatedPlan } from '../src/plan-state'

const fetcher = vi.fn()
const request = vi.fn()
const tool = (toolName: string, input: object, id = toolName) => ({
  type: 'tool-input-available',
  toolName,
  toolCallId: id,
  input,
})
function stream(events: object[], finishReason = 'stop') {
  const frames = [
    { type: 'start', messageId: 'reply' },
    { type: 'start-step' },
    ...events,
    { type: 'finish-step' },
    { type: 'finish', finishReason },
  ]
  const bytes = new TextEncoder().encode(
    frames.map((e) => 'data: ' + JSON.stringify(e) + '\n\n').join('') + 'data: [DONE]\n\n',
  )
  return new Response(
    new ReadableStream({
      start(controller) {
        for (let i = 0; i < bytes.length; i += 7) controller.enqueue(bytes.slice(i, i + 7))
        controller.close()
      },
    }),
    { headers: { 'content-type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' } },
  )
}

localStorage.setItem('pythiaMaxAutoSteps', '2')
const chat = getChatInstance()
beforeEach(() => {
  newChat()
  vi.stubGlobal('fetch', fetcher.mockReset())
  request.mockReset().mockResolvedValue({ applied: true })
  setHostBridge({ bus: { send: vi.fn(), request, subscribe: vi.fn() }, applyProposal: vi.fn() })
  setTokenProvider(null)
  sessionToken.value = 'cached'
  sessionSourceKey.value = 'EUNOMIA'
  setAutoApproveProposals(false)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  vi.restoreAllMocks()
})
async function send() {
  await chat.sendMessage({ text: 'Build' })
  expect(chat.error).toBeUndefined()
}
it('decodes split frames and distinguishes valid options, proposed edits and server tools', async () => {
  setTokenProvider(async () => 'fresh')
  fetcher.mockResolvedValueOnce(
    stream([
      tool('ask_user', {
        question: 'Age?',
        options: [{}, { id: '1', label: '≥18', description: 'Adults' }],
        allowCustom: true,
      }),
      tool('save_cohort', { name: 'New' }),
      tool('set_entry_event', { conceptId: 192671 }),
      tool('search_concepts', { query: 'hemorrhage' }),
    ]),
  )
  await send()
  expect(fetcher).toHaveBeenCalledOnce()
  const [url, init] = fetcher.mock.calls[0]
  expect(url).toBe('/WebAPI/trex/pythia/chat')
  expect(new Headers(init.headers).get('authorization')).toBe('Bearer fresh')
  expect(JSON.parse(init.body).metadata.sourceKey).toBe('EUNOMIA')
  expect(asks.value.ask_user).toMatchObject({
    question: 'Age?',
    status: 'pending',
    allowCustom: true,
    options: [{ id: '1', label: '≥18', description: 'Adults' }],
  })
  expect(Object.keys(proposals.value)).toEqual(['save_cohort', 'set_entry_event'])
  expect(proposals.value.set_entry_event).toMatchObject({
    groupId: 'reply',
    groupIndex: 2,
    status: 'pending',
  })
  expect(request).not.toHaveBeenCalled()
})
it('returns a plan tool result, navigates, and stops at the exact auto-step cap', async () => {
  fetcher.mockResolvedValueOnce(
    stream(
      [
        tool('create_plan', { title: 'Design', steps: [{ id: 'a', label: 'Review' }] }),
        tool('navigate_to', { view: 'cohort-new' }),
      ],
      'tool-calls',
    ),
  )
  await send()
  await vi.waitFor(() => expect(maxStepsReached.value).toBe(true))
  expect(activePlan.value?.title).toBe('Design')
  expect(request).toHaveBeenCalledWith('capability.apply', {
    name: 'navigate_to',
    args: { view: 'cohort-new' },
  })
  expect(fetcher).toHaveBeenCalledOnce()
})
it('automatically resumes below the cap and rejects proposals that skip required steps', async () => {
  applyGatedPlan({
    title: 'Order',
    steps: [
      { id: 'a', label: 'Entry', linkedProposalKind: 'addEntryEvent', required: true },
      { id: 'b', label: 'Save', linkedProposalKind: 'saveCohort', required: true },
    ],
  })
  fetcher
    .mockResolvedValueOnce(stream([tool('save_cohort', { name: 'premature' })], 'tool-calls'))
    .mockResolvedValueOnce(stream([tool('ask_user', {})]))
  await send()
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2))
  expect(JSON.stringify(JSON.parse(fetcher.mock.calls[1][1].body).messages)).toContain('must complete before')
  expect(proposals.value).toEqual({})
  expect(request).not.toHaveBeenCalled()
  expect(maxStepsReached.value).toBe(false)
})
it('keeps a timed-out card available for later manual resolution', async () => {
  vi.useFakeTimers()
  const deps = { addToolResult: vi.fn() }
  recordProposal({ toolCallId: 'a', toolName: 'save_cohort', input: {} }, deps)
  vi.advanceTimersByTime(599999)
  expect(deps.addToolResult).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(deps.addToolResult).toHaveBeenCalledWith(
    expect.objectContaining({ output: expect.objectContaining({ timeout: true, decision: 'pending' }) }),
  )
  expect(proposals.value.a.status).toBe('pending')
  resolveProposal('a', 'rejected', deps)
  expect(proposals.value.a.status).toBe('rejected')
})
it('restores saved turns, then drops them on clear and tolerates unavailable storage', async () => {
  const id = activeSessionId.value
  chat.messages = [{ role: 'user', id: 'u', parts: [{ type: 'text', text: '  First   request  ' }] }]
  await nextTick()
  window.dispatchEvent(new Event('pagehide'))
  expect(sessionIndex.value.find((s) => s.id === id)?.title).toBe('First request')
  newChat()
  switchToSession(id)
  expect(chat.messages[0].id).toBe('u')
  clearCurrentSession()
  expect(chat.messages).toEqual([])
  deleteChatSession(id)
  expect(localStorage.getItem('cohort-agent-plugin.session.v1.' + id)).toBeNull()
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw Error('quota')
  })
  expect(() => newChat()).not.toThrow()
})
