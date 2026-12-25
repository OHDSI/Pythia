import { vi } from 'vitest'
import { createVuetify } from 'vuetify'
import { enableAutoUnmount } from '@vue/test-utils'
import { afterEach } from 'vitest'

enableAutoUnmount(afterEach)
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
)

export function ui() {
  return { plugins: [createVuetify({ theme: false })] }
}

export function host() {
  return {
    name: 'pythia',
    authContext: { token: 'token', user: null, isAuthenticated: true, hasPermission: () => true },
    messageBus: {
      send: vi.fn(),
      subscribe: vi.fn(),
      request: vi.fn(async (name: string) =>
        name === 'capability.apply'
          ? { applied: true, id: 18 }
          : { sourceKey: 'EUNOMIA', routeContext: { routeName: 'cohort-edit', routeParams: { id: 42 } } },
      ),
    },
    getToken: vi.fn(async () => 'fresh'),
  }
}
