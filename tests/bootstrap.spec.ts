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
      expect(domElement.querySelector('form input')?.getAttribute('aria-label')).toContain('Describe')
      expect(domElement.querySelector('form input')?.getAttribute('placeholder')).toBe('Ask Pythia…')
      await unmount(props)
      expect(domElement.querySelector('.cohort-agent-chat')).toBeNull()
    }
  } finally {
    domElement.remove()
  }
})

it('forwards a study endpoint through the real parcel and waits for the editor registry', async () => {
  const domElement = document.createElement('div')
  document.body.append(domElement)
  const props = {
    ...host(), domElement, hostMode: 'research' as const, chatEndpoint: '/custom/study/chat',
    singleSpa: {}, mountParcel: vi.fn(),
    t: (_key:string, fallback:string) => fallback,
  }
  try {
    await bootstrap(props)
    await mount(props)
    await nextTick()
    expect(domElement.querySelector('form')).toBeNull()
    window.__pythiaClientTools = {
      version:1, studySession:'editor',
      list: () => [{name:'research_get_study',description:'Read study',inputSchema:{type:'object'}}],
      call:vi.fn(),
    }
    window.dispatchEvent(new Event('research:context'))
    await nextTick()
    expect(domElement.querySelector('form input')?.getAttribute('aria-label')).toContain('Ask about this study')
  } finally {
    await unmount(props)
    delete window.__pythiaClientTools
    domElement.remove()
  }
})
