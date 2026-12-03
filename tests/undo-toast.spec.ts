import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick, type App } from 'vue'
import UndoToast from '../src/UndoToast.vue'
import { lastNavigation, newChat, setHostBridge } from '../src/chat-session'
import type { MessageBus } from '../src/main'

let app: App | null = null

afterEach(() => {
  app?.unmount()
  app = null
  lastNavigation.value = null
  vi.useRealTimers()
})

function mount() {
  const el = document.createElement('div')
  app = createApp(UndoToast)
  app.mount(el)
  return el
}

function navigated(previous: { name: string; params: Record<string, string | number> } | null) {
  lastNavigation.value = {
    id: 'call-1',
    toName: 'characterizations',
    previous,
    at: Date.now(),
  }
}

describe('UndoToast', () => {
  it('keeps offering the undo after the agent has moved on', async () => {
    vi.useFakeTimers()
    const el = mount()
    navigated({ name: 'cohort-edit', params: { id: 7 } })
    await nextTick()
    vi.advanceTimersByTime(60_000)
    await nextTick()
    const undo = el.querySelector('[data-testid="pythia-undo-navigation"]')
    expect(el.textContent).toContain('Pythia opened the characterizations')
    expect(undo?.getAttribute('aria-label')).toBe('Undo Pythia navigation')
  })

  it('returns to the previous route and closes when Undo is clicked', async () => {
    const applyProposal = vi.fn()
    const bus: MessageBus = { send: vi.fn(), request: vi.fn(), subscribe: vi.fn() }
    setHostBridge({ bus, applyProposal })
    const el = mount()
    navigated({ name: 'cohort-edit', params: { id: 7 } })
    await nextTick()
    ;(el.querySelector('[data-testid="pythia-undo-navigation"]') as HTMLButtonElement).click()
    await nextTick()
    expect(applyProposal).toHaveBeenCalledWith({
      kind: 'navigate',
      route: { name: 'cohort-edit', params: { id: 7 } },
      reason: 'Undo Pythia navigation',
    })
    expect(el.querySelector('.undo-toast')).toBeNull()
  })

  it('announces the navigation without an undo when there is no previous route', async () => {
    const el = mount()
    navigated(null)
    await nextTick()
    expect(el.querySelector('.undo-toast')).not.toBeNull()
    expect(el.querySelector('[data-testid="pythia-undo-navigation"]')).toBeNull()
  })

  it('closes when the user dismisses it', async () => {
    const el = mount()
    navigated({ name: 'cohorts', params: {} })
    await nextTick()
    ;(el.querySelector('.undo-toast__dismiss') as HTMLButtonElement).click()
    await nextTick()
    expect(el.querySelector('.undo-toast')).toBeNull()
  })

  it('does not carry over into a new chat', async () => {
    const el = mount()
    navigated({ name: 'cohorts', params: {} })
    await nextTick()
    newChat()
    await nextTick()
    expect(el.querySelector('.undo-toast')).toBeNull()
  })
})
