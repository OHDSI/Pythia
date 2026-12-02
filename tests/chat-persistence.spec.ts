import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { nextTick } from 'vue'
import type { UIMessage } from 'ai'
import { getChatInstance, PERSIST_INTERVAL_MS, activeSessionId } from '../src/chat-session'

// Persisting copies the whole conversation into localStorage. It used to run
// on every streamed chunk, which crashed the tab in long sessions; it now runs
// at most once per PERSIST_INTERVAL_MS and when the page goes away.

const sessionWrites = (spy: ReturnType<typeof vi.spyOn>) =>
  spy.mock.calls.filter(([key]) => String(key).startsWith('cohort-agent-plugin.session.v1.'))

const message = (i: number): UIMessage => ({
  id: `m${i}`,
  role: i % 2 ? 'assistant' : 'user',
  parts: [{ type: 'text', text: `message ${i} ${'x'.repeat(2000)}` }],
}) as UIMessage

describe('chat persistence', () => {
  let setItem: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    vi.useFakeTimers()
    setItem = vi.spyOn(Storage.prototype, 'setItem')
  })
  afterEach(() => {
    setItem.mockRestore()
    vi.useRealTimers()
  })

  it('writes the session at most once per interval while messages stream in, and keeps the last state', async () => {
    const chat = getChatInstance()
    expect(activeSessionId.value).toBeTruthy()
    setItem.mockClear()

    // A streaming turn: many updates in quick succession, including in-place
    // replacement of the last message (how the SDK applies stream deltas).
    for (let i = 0; i < 40; i++) {
      chat.messages = [...chat.messages, message(i)]
      await nextTick()
    }
    for (let i = 0; i < 20; i++) {
      chat.messages[chat.messages.length - 1] = { ...message(39), parts: [{ type: 'text', text: `delta ${i}` }] } as UIMessage
      await nextTick()
    }
    expect(sessionWrites(setItem)).toHaveLength(0)

    vi.advanceTimersByTime(PERSIST_INTERVAL_MS)
    const writes = sessionWrites(setItem)
    expect(writes).toHaveLength(1)
    const saved = JSON.parse(String(writes[0][1])) as { messages: UIMessage[] }
    expect(saved.messages).toHaveLength(40)
    expect(JSON.stringify(saved.messages.at(-1))).toContain('delta 19')
  })

  it('flushes a pending write when the page is hidden or closed', async () => {
    const chat = getChatInstance()
    setItem.mockClear()
    chat.messages = [...chat.messages, message(100)]
    await nextTick()
    expect(sessionWrites(setItem)).toHaveLength(0)

    window.dispatchEvent(new Event('pagehide'))
    expect(sessionWrites(setItem)).toHaveLength(1)
    // The flushed write cancelled the scheduled one.
    vi.advanceTimersByTime(PERSIST_INTERVAL_MS)
    expect(sessionWrites(setItem)).toHaveLength(1)
  })
})
