import { it, expect, vi } from 'vitest'
import { nextTick } from 'vue'
import { host } from './ui'
import { bootstrap, mount, unmount } from '../src/main'

it('mounts and releases the parcel twice without leaving any stale UI', async () => {
  const domElement = document.createElement('div')
  document.body.append(domElement)
  const props = {
    ...host(),
    domElement,
    singleSpa: {},
    mountParcel: vi.fn(),
    t: (_key: string, fallback: string) => fallback,
  }
  try {
    await bootstrap(props)
    for (let i = 0; i < 2; i++) {
      await mount(props)
      await nextTick()
      expect(domElement.querySelectorAll('.cohort-agent-chat')).toHaveLength(1)
      expect(domElement.querySelector('form input')?.getAttribute('placeholder')).toContain('Describe')
      await unmount(props)
      expect(domElement.querySelector('.cohort-agent-chat')).toBeNull()
    }
  } finally {
    domElement.remove()
  }
})
