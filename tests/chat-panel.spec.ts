import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick, type App } from 'vue'
import { createVuetify } from 'vuetify'
import ChatPanel from '../src/ChatPanel.vue'
import type { MessageBus } from '../src/main'

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  // Vuetify's connected location strategy listens on window.visualViewport.
  ;(globalThis as { visualViewport?: unknown }).visualViewport ??= Object.assign(new EventTarget(), {
    width: 1024, height: 768, offsetLeft: 0, offsetTop: 0, scale: 1,
  })
})

let app: App | null = null

afterEach(() => {
  app?.unmount()
  app = null
  document.body.innerHTML = ''
})

function mountPanel() {
  // Mirrors the host: the parcel is mounted inside ATLAS's fixed overlay panel.
  const panel = document.createElement('div')
  panel.className = 'plugin-overlay-panel'
  const mountEl = document.createElement('div')
  panel.appendChild(mountEl)
  document.body.appendChild(panel)
  const bus: MessageBus = {
    send: vi.fn(),
    request: vi.fn().mockResolvedValue({ sourceKey: null, cohort: null }),
    subscribe: vi.fn(() => () => {}),
  }
  app = createApp(ChatPanel, {
    authContext: { user: null, token: null, isAuthenticated: true, hasPermission: () => true },
    messageBus: bus,
    t: (_key: string, fallback?: string) => fallback ?? _key,
  })
  app.use(createVuetify({ theme: false }))
  app.mount(mountEl)
  return panel
}

async function settle() {
  for (let i = 0; i < 5; i++) {
    await nextTick()
    await new Promise(r => setTimeout(r, 0))
  }
}

describe('ChatPanel chat history menu', () => {
  it('opens inside the host overlay panel, so it is not stacked beneath it', async () => {
    const panel = mountPanel()
    await settle()
    ;(panel.querySelector('[data-testid="pythia-history"]') as HTMLElement).click()
    await settle()
    const menu = document.querySelector('.cohort-agent-chat__history')
    expect(menu).not.toBeNull()
    expect(panel.contains(menu)).toBe(true)
    expect(menu?.textContent).toContain('New chat')
  })
})
