import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { UIMessage } from 'ai'

const indexKey = 'cohort-agent-plugin.sessions.v1.index'
const activeKey = 'cohort-agent-plugin.sessions.v1.active'
const key = (id: string) => 'cohort-agent-plugin.session.v1.' + id
const older = { id: 'a', title: 'older', updatedAt: 10 }
const newer = { id: 'b', title: 'newer', updatedAt: 20 }
const messages = (text: string): UIMessage[] => [
  { id: '1', role: 'assistant', parts: [{ type: 'text', text: 'Welcome' }] },
  { id: '2', role: 'user', parts: [
    { type: 'reasoning', text: 'Ignore this' },
    { type: 'text', text: '   ' },
    { type: 'text', text },
  ] },
]

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers()
  vi.setSystemTime(1000)
  localStorage.clear()
  localStorage.setItem(indexKey, JSON.stringify([older, newer]))
  localStorage.setItem(activeKey, JSON.stringify('b'))
  localStorage.setItem(key('b'), JSON.stringify({ messages: messages('restored') }))
  // Each import represents a fresh page. Release its listeners on teardown.
  vi.spyOn(window, 'addEventListener')
  vi.spyOn(document, 'addEventListener')
})

afterEach(() => {
  for (const target of [window, document]) {
    for (const [event, listener] of vi.mocked(target.addEventListener).mock.calls) {
      target.removeEventListener(event, listener)
    }
  }
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  localStorage.clear()
})

it('restores the selected chat, sorts by recency and keeps the other title when clearing', async () => {
  const s = await import('../src/chat-session')
  const chat = s.getChatInstance()
  expect(chat.messages).toEqual(messages('restored'))
  expect(s.sessionIndex.value).toEqual([newer, older])
  const write = vi.spyOn(Storage.prototype, 'setItem')
  s.switchToSession('b')
  expect(write).not.toHaveBeenCalled()
  s.clearCurrentSession()
  expect(s.sessionIndex.value).toEqual([{ ...newer, title: 'New chat', updatedAt: 1000 }, older])
  expect(JSON.parse(localStorage.getItem(key('b'))!)).toEqual({
    messages: [], proposals: {}, activePlan: null, planHistory: [], asks: {},
  })
  expect(chat.messages).toEqual([])
})

it('repairs a stale selection and creates a new chat only after the last deletion', async () => {
  localStorage.setItem(activeKey, JSON.stringify('gone'))
  const s = await import('../src/chat-session')
  const chat = s.getChatInstance()
  expect(s.activeSessionId.value).toBe('a')
  expect(localStorage.getItem(activeKey)).toBe('"a"')
  expect(s.sessionIndex.value).toEqual([newer, older])
  s.deleteChatSession('a')
  expect(s.activeSessionId.value).toBe('b')
  expect(chat.messages).toEqual(messages('restored'))
  s.deleteChatSession('b')
  expect(localStorage.getItem(key('b'))).toBeNull()
  expect(s.activeSessionId.value).toMatch(/^[0-9a-f-]{36}$/)
  expect(s.sessionIndex.value).toEqual([{ id: s.activeSessionId.value, title: 'New chat', updatedAt: 1000 }])
  expect(chat.messages).toEqual([])
})

it('retains the current chat when deleting another and supports browsers without randomUUID', async () => {
  vi.stubGlobal('crypto', {})
  vi.spyOn(Math, 'random').mockReturnValue(0.123456789)
  const s = await import('../src/chat-session')
  s.getChatInstance()
  s.deleteChatSession('a')
  expect(s.activeSessionId.value).toBe('b')
  expect(s.sessionIndex.value).toEqual([newer])
  s.newChat()
  expect(s.activeSessionId.value).toBe('s-1000-4fzzzx')
  expect(s.sessionIndex.value).toEqual([{ id: 's-1000-4fzzzx', title: 'New chat', updatedAt: 1000 }, newer])
})

it('flushes on hide, normalizes the first user text and truncates only beyond 60 characters', async () => {
  const s = await import('../src/chat-session')
  const chat = s.getChatInstance()
  const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  chat.messages = messages('  one   two\n' + 'x'.repeat(52))
  document.dispatchEvent(new Event('visibilitychange'))
  expect(s.sessionIndex.value[0]).toEqual(newer)
  state.mockReturnValue('hidden')
  document.dispatchEvent(new Event('visibilitychange'))
  expect(s.sessionIndex.value).toEqual([{ ...newer, title: 'one two ' + 'x'.repeat(52), updatedAt: 1000 }, older])
  localStorage.setItem(indexKey, JSON.stringify([older]))
  chat.messages = messages('y'.repeat(61))
  window.dispatchEvent(new Event('pagehide'))
  expect(s.sessionIndex.value).toEqual([{ ...newer, title: 'y'.repeat(57) + '…', updatedAt: 1000 }, older])
  expect(JSON.parse(localStorage.getItem(key('b'))!).messages).toEqual(chat.messages)
})

it('restores an interrupted save as unconfirmed without retrying it', async () => {
  const part = { type: 'tool-save_cohort', toolCallId: 'save', state: 'input-available', input: {} }
  localStorage.setItem(
    key('b'),
    JSON.stringify({
      messages: [{ id: 'reply', role: 'assistant', parts: [part] }],
      proposals: { save: { id: 'save', toolName: 'save_cohort', status: 'applying', args: {} } },
    }),
  )
  const s = await import('../src/chat-session')
  const chat = s.getChatInstance()
  expect(s.proposals.value.save.applyError).toContain('No confirmation')
  expect(s.applyingProposal.value).toBe(false)
  expect(chat.messages[0].parts[0]).toMatchObject({ state: 'output-available', output: { applied: false } })
})
