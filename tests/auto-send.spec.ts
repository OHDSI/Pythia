import { afterEach, expect, it, vi } from 'vitest'

// Capture the callbacks registered with the SDK to exercise the exact
// boundary between completing a tool and starting the next HTTP request.
const callbacks = vi.hoisted(() => ({
  finish: vi.fn(),
  shouldSend: vi.fn(),
}))

vi.mock('@ai-sdk/vue', () => ({
  Chat: class {
    messages = []
    constructor(options: { onFinish: typeof callbacks.finish; sendAutomaticallyWhen: typeof callbacks.shouldSend }) {
      callbacks.finish = options.onFinish
      callbacks.shouldSend = options.sendAutomaticallyWhen
    }
  },
}))

async function start(runtime: string | null, build?: string) {
  vi.resetModules()
  vi.useFakeTimers()
  vi.setSystemTime(50000)
  localStorage.clear()
  if (runtime !== null) localStorage.setItem('pythiaMaxAutoSteps', runtime)
  vi.stubEnv('VITE_PYTHIA_MAX_AUTO_STEPS', build)
  const session = await import('../src/chat-session')
  session.getChatInstance()
  callbacks.finish({ finishReason: 'tool-calls' })
  return session
}

afterEach(() => {
  localStorage.clear()
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

function turn(count: number, state = 'output-available') {
  const parts = Array.from({ length: count }, (_, i) => ({
    type: 'tool-search_concepts', toolCallId: String(i), state, input: {}, output: {},
  }))
  return { messages: [{ role: 'assistant', parts: [{ type: 'text', text: 'Searching' }, ...parts] }] }
}

it.each([
  ['3', '2', 3],
  ['0', '4', 4],
  ['-1', '5', 5],
  ['invalid', 'invalid', 50],
  [null, undefined, 50],
] as const)('caps at the effective budget for runtime %s and build %s', async (runtime, build, limit) => {
  const s = await start(runtime, build)
  expect(callbacks.shouldSend(turn(limit - 1))).toBe(true)
  expect(s.maxStepsReached.value).toBe(false)
  expect(callbacks.shouldSend(turn(limit))).toBe(false)
  expect(s.maxStepsReached.value).toBe(true)
})

it('expires the pending auto-send signal after eight seconds and clears it on finish', async () => {
  const s = await start('4')
  expect(s.isAutoSendArmed()).toBe(false)
  expect(callbacks.shouldSend(turn(1))).toBe(true)
  vi.advanceTimersByTime(8000)
  expect(s.isAutoSendArmed()).toBe(true)
  vi.advanceTimersByTime(1)
  expect(s.isAutoSendArmed()).toBe(false)
  expect(callbacks.shouldSend(turn(1))).toBe(true)
  callbacks.finish({ finishReason: 'stop' })
  expect(s.isAutoSendArmed()).toBe(false)
  expect(callbacks.shouldSend(turn(1))).toBe(false)
})

it('resumes a manual decision only once and only after the outstanding call completes', async () => {
  const s = await start('1')
  callbacks.finish({ finishReason: 'stop' })
  s.markUserDecided()
  expect(callbacks.shouldSend(turn(1, 'input-available'))).toBe(false)
  expect(callbacks.shouldSend(turn(1))).toBe(true)
  expect(s.isAutoSendArmed()).toBe(true)
  s.disarmAutoSend()
  expect(s.isAutoSendArmed()).toBe(false)
  expect(callbacks.shouldSend(turn(1))).toBe(false)
})

it('suppresses continuation only when a typed reply actually dismisses a proposal', async () => {
  const s = await start('4')
  const deps = { addToolResult: vi.fn() }
  expect(await s.dismissPendingProposals(deps)).toBe(0)
  expect(callbacks.shouldSend(turn(1))).toBe(true)
  s.recordProposal({ toolCallId: 'save', toolName: 'save_cohort', input: { name: 'GI' } }, deps)
  expect(await s.dismissPendingProposals(deps)).toBe(1)
  expect(callbacks.shouldSend(turn(1))).toBe(false)
  s.clearAutoSendSuppression()
  expect(callbacks.shouldSend(turn(1))).toBe(true)
})
