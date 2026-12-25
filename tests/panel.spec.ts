import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { host, ui } from './ui'
import App from '../src/App.vue'
import {
  getChatInstance,
  activeSessionId,
  newChat,
  switchToSession,
  deleteChatSession,
  proposals,
  asks,
  sessionSourceKey,
  setAutoApproveProposals,
  autoApproveProposals,
  maxStepsReached,
  acceptProposal,
  sessionIndex,
  clearAutoSendSuppression,
} from '../src/chat-session'
import { activePlan } from '../src/plan-state'

const chat = getChatInstance()
const text = (text: string) => ({ type: 'text', text })
const tool = (toolCallId: string) => ({
  type: 'tool-save_cohort',
  toolCallId,
  state: 'input-available',
  input: {},
})
const save = (id: string, groupId?: string, groupIndex = 0) => ({
  id,
  groupId,
  groupIndex,
  toolName: 'save_cohort',
  status: 'pending',
  args: { name: 'Cohort ' + id },
})
const question = {
  id: 'q',
  question: 'Which?',
  options: [{ id: 'a', label: 'Adults' }],
  status: 'pending',
  allowCustom: true,
}
let overlay: HTMLDivElement
beforeEach(() => {
  overlay = document.createElement('div')
  overlay.className = 'plugin-overlay-panel'
  document.body.append(overlay)
  newChat()
  clearAutoSendSuppression()
  setAutoApproveProposals(false)
  vi.spyOn(chat, 'sendMessage').mockResolvedValue(undefined)
  vi.spyOn(chat, 'addToolResult').mockResolvedValue(undefined)
})
afterEach(() => {
  overlay.remove()
  chat.setStatus({ status: 'ready' })
  vi.restoreAllMocks()
})

async function panel() {
  const props = host()
  const w = mount(App, { props, attachTo: overlay, global: ui() })
  await flushPromises()
  return { w, bus: props.messageBus }
}

it('sends only trimmed prompts with fresh source context, supports starters, continue and stop', async () => {
  const { w } = await panel()
  expect(sessionSourceKey.value).toBe('EUNOMIA')
  await w.get('.starter').trigger('click')
  await flushPromises()
  expect(chat.sendMessage).toHaveBeenCalledWith({ parts: [text('Define a Type 2 Diabetes cohort')] })
  await w.get('form input').setValue('  hello  ')
  await w.get('form').trigger('submit')
  await flushPromises()
  expect(chat.sendMessage).toHaveBeenLastCalledWith({ parts: [text('hello')] })
  await w.get('form').trigger('submit')
  expect(chat.sendMessage).toHaveBeenCalledTimes(2)
  await w.get('[title*="Auto-approve"]').trigger('click')
  expect(autoApproveProposals.value).toBe(true)
  maxStepsReached.value = true
  await nextTick()
  await w.get('.continue-btn').trigger('click')
  await flushPromises()
  expect(chat.sendMessage).toHaveBeenLastCalledWith({ text: 'continue' })
  expect(maxStepsReached.value).toBe(false)
  const stop = vi.spyOn(chat, 'stop').mockResolvedValue(undefined)
  chat.setStatus({ status: 'streaming' })
  chat.messages = [{ id: 'u', role: 'user', parts: [text('wait')] }]
  await nextTick()
  expect(w.findAll('.cohort-agent-chat__typing')).toHaveLength(1)
  await w.get('[title=Stop]').trigger('click')
  expect(stop).toHaveBeenCalledOnce()
  chat.messages = [
    ...chat.messages,
    { id: 'm', role: 'assistant', parts: [text('**Ok** ⭐ :mdi-home: <script>x</script>')] },
  ]
  await nextTick()
  expect(w.get('strong').text()).toBe('Ok')
  expect(w.findAll('.cohort-agent-chat__inline-icon')).toHaveLength(2)
  expect(w.find('script').exists()).toBe(false)
  expect(w.findAll('.cohort-agent-chat__typing--trailing')).toHaveLength(1)
  await w.get('.cohort-agent-chat__messages').trigger('scroll')
})

it('groups adjacent tools, preserves order and applies only the accepted change', async () => {
  const { w, bus } = await panel()
  chat.messages = [
    {
      id: 'm',
      role: 'assistant',
      parts: [text('Proposals'), tool('a'), tool('b'), { ...tool('q'), type: 'tool-ask_user' }],
    },
  ]
  proposals.value = { b: save('b', 'm', 1), a: save('a', 'm') }
  asks.value = { q: { ...question, groupId: 'm' } }
  await nextTick()
  expect(w.findAll('.proposal-group')).toHaveLength(1)
  expect(w.get('.proposal-group').text()).toMatch(/Cohort a.*Cohort b/)
  expect(w.get('.cohort-agent-chat__tool-count').text()).toContain('2')
  await w.get('.reject').trigger('click')
  await w.get('.accept-all').trigger('click')
  await flushPromises()
  expect(bus.send).toHaveBeenCalledWith('cohort.rejectProposal', { id: 'a' })
  expect(bus.request.mock.calls.filter(([name]) => name === 'capability.apply')).toEqual([
    ['capability.apply', { name: 'save_cohort', args: { name: 'Cohort b' } }],
  ])
  expect(chat.addToolResult).toHaveBeenCalledTimes(2)
  await w.get('.option').trigger('click')
  await flushPromises()
  expect(chat.sendMessage).toHaveBeenCalledWith({ text: 'Adults' })
})

it('renders restored and orphaned cards once, routes batch rejection and clears history', async () => {
  const { w } = await panel()
  chat.messages = [{ id: 'm', role: 'assistant', parts: [text('Review')] }]
  proposals.value = { a: save('a', 'm'), b: save('b', 'm', 1), c: save('c') }
  asks.value = { q: { ...question, groupId: 'm' } }
  await nextTick()
  expect(w.findAll('.ask-card')).toHaveLength(1)
  expect(w.findAll('.reject')).toHaveLength(3)
  await w.get('.reject-all').trigger('click')
  expect(proposals.value.b.status).toBe('rejected')
  await w.get('.accept').trigger('click')
  await flushPromises()
  expect(proposals.value.c.status).toBe('accepted')
  await w.get('[title="Clear chat"]').trigger('click')
  expect(w.findAll('.ask-card')).toHaveLength(0)
  expect(chat.messages).toEqual([])
})

it('prevents double application and ignores a late response after the chat changes', async () => {
  const { bus } = await panel()
  const pending = Promise.withResolvers()
  bus.request.mockImplementationOnce(() => pending.promise)
  proposals.value = { a: save('a') }
  const deps = { addToolResult: vi.fn() }
  const first = acceptProposal('a', deps)
  await acceptProposal('a', deps)
  expect(bus.request.mock.calls.filter(([name]) => name === 'capability.apply')).toHaveLength(1)
  const old = activeSessionId.value
  newChat()
  proposals.value = { a: save('a') }
  pending.resolve({ applied: true, id: 5 })
  await first
  expect(proposals.value.a.status).toBe('pending')
  expect(deps.addToolResult).not.toHaveBeenCalled()
  switchToSession(old)
  deleteChatSession(old)
  expect(activeSessionId.value).not.toBe(old)
  expect(sessionIndex.value.some((s) => s.id === old)).toBe(false)
})

it('clamps, persists and restores overlay dimensions and toggles fullscreen', async () => {
  const key = 'pythia.chatPanel.size'
  localStorage.setItem(key, JSON.stringify({ w: 100, h: 150 }))
  const { w } = await panel()
  expect(overlay.style.width).toBe('320px')
  expect(overlay.style.height).toBe('400px')
  vi.spyOn(overlay, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(0, 0, parseInt(overlay.style.width), parseInt(overlay.style.height)),
  )
  for (const [axis, end] of [
    ['left', 'pointerup'],
    ['top', 'pointercancel'],
    ['corner', 'pointerup'],
  ]) {
    const handle = w.get('.cohort-agent-chat__resize--' + axis).element
    handle.dispatchEvent(new MouseEvent('pointerdown', { clientX: 100, clientY: 100 }))
    handle.dispatchEvent(new MouseEvent('pointermove', { clientX: 60, clientY: 50 }))
    handle.dispatchEvent(new MouseEvent(end))
  }
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ w: 400, h: 500 })
  expect(document.body.style.userSelect).toBe('')
  const toggle = w.get('[data-testid=pythia-fullscreen-toggle]')
  await toggle.trigger('click')
  expect(overlay.style.width).toBe('auto')
  await toggle.trigger('click')
  expect(overlay.style.width).toBe('400px')
})

it('validates dropped files, removes pasted images and discards drafts on session change', async () => {
  const { w } = await panel()
  const root = w.get('.cohort-agent-chat')
  const dataTransfer = { types: ['Files'], files: [new File(['x'], 'bad.exe')], dropEffect: '' }
  await root.trigger('dragenter', { dataTransfer })
  expect(w.find('[data-testid=pythia-drop-overlay]').exists()).toBe(true)
  await root.trigger('dragover', { dataTransfer })
  expect(dataTransfer.dropEffect).toBe('copy')
  await root.trigger('dragleave', { dataTransfer })
  await root.trigger('drop', { dataTransfer })
  expect(w.get('[data-testid=pythia-attachment-errors]').text()).toContain('bad.exe')
  const input = w.get('[type=file]')
  const click = vi.spyOn(input.element, 'click')
  await w.get('[data-testid=pythia-attach]').trigger('click')
  expect(click).toHaveBeenCalledOnce()
  vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 1, height: 1, close: vi.fn() }))
  const files = [new File(['abc'], 'a.png', { type: 'image/png' })]
  Object.defineProperty(input.element, 'files', { value: files })
  await input.trigger('change')
  await vi.waitFor(() => expect(w.find('.attachment-chip__thumb').exists()).toBe(true))
  await w.get('.attachment-chip__remove').trigger('click')
  expect(w.find('.attachment-chip').exists()).toBe(false)
  await w.get('form input').trigger('paste', { clipboardData: { files } })
  await w.get('form input').setValue('private')
  expect(w.find('.attachment-chip').exists()).toBe(true)
  newChat()
  await nextTick()
  expect(w.find('.attachment-chip').exists()).toBe(false)
  expect(w.get('form input').element.value).toBe('')
})

it('displays adjacent historical files and opens a linked plan step', async () => {
  const { w, bus } = await panel()
  const file = { type: 'file', mediaType: 'image/png', filename: 'a.png', url: 'data:image/png;base64,YQ==' }
  chat.messages = [{ id: 'u', role: 'user', parts: [file, file, text('Read')] }]
  activePlan.value = {
    title: 'Plan',
    status: 'active',
    steps: [{ id: 'a', label: 'Open', status: 'pending', linkedRoute: 'cohorts' }],
  }
  await nextTick()
  expect(w.findAll('.attachment-chip')).toHaveLength(2)
  await w.get('.cohort-agent-plan .v-btn').trigger('click')
  expect(bus.send).toHaveBeenCalledWith('cohort.applyProposal', {
    proposal: { kind: 'navigate', route: { name: 'cohorts', params: {} } },
  })
  expect(activePlan.value.steps[0].status).toBe('in_progress')
})
