import { expect, it } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { host, ui } from './ui'
import App from '../src/App.vue'
import { activeSessionId, getChatInstance, autoApproveProposals, setAutoApproveProposals } from '../src/chat-session'

it('isolates ATLAS history and approval settings through user changes and logout', async () => {
  const auth = (id?: string) => ({ ...host().authContext, isAuthenticated: !!id, user: id ? { id } : null })
  localStorage.setItem('cohort-agent-plugin.autoApprove.v1', 'true')
  const app = mount(App, { props: { ...host(), authContext: auth('A') }, global: ui() })
  await flushPromises()
  expect(autoApproveProposals.value).toBe(false)
  const chat = getChatInstance()
  chat.messages = [{ id: '1', role: 'user', parts: [{ type: 'text', text: 'personal question' }] }]
  const id = activeSessionId.value
  setAutoApproveProposals(true)
  await app.setProps({ authContext: auth('B') })
  expect(activeSessionId.value).not.toBe(id)
  expect(getChatInstance().messages).toEqual([])
  expect(autoApproveProposals.value).toBe(false)
  await app.setProps({ authContext: auth('A') })
  expect(getChatInstance().messages[0].id).toBe('1')
  expect(autoApproveProposals.value).toBe(true)
  await app.setProps({ authContext: auth() })
  expect(getChatInstance().messages).toEqual([])
  expect(autoApproveProposals.value).toBe(false)
  app.unmount()
})
