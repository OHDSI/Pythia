import { afterEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { host, ui } from './ui'
import App from '../src/App.vue'
import { currentStudy } from '../src/browser-tool-registry'
import {
  activeSessionId, chatPath, configureConversation, deleteChatSession, dispatchBrowserToolCall,
  getChatInstance, newChat, proposals, sessionIndex, sessionToken, setTokenProvider, snapshotBrowserTools,
  switchToSession,
} from '../src/chat-session'

const endpoint = '/trex/pythia/chat'
const names = ['sibyl_get_study', 'sibyl_search_cohorts', 'sibyl_validate_proposal', 'sibyl_propose_changes']
function registry(studySession?: string) {
  const call = vi.fn(async () => ({ content:[{ type:'text', text:'{"revision":"r1"}' }] }))
  const tools = { version:1 as const, studySession, call,
    list: () => [...names, 'sibyl_save', 'other_command'].map(name => ({name,description:name,inputSchema:{type:'object'}})) }
  window.__pythiaClientTools = tools
  window.dispatchEvent(new Event('sibyl:context'))
  return tools
}
function stream(...calls: string[]) {
  const frames = [
    { type:'start',messageId:'reply' }, { type:'start-step' },
    ...calls.map(toolName => ({ type:'tool-input-available', toolName, toolCallId:toolName, input:{} })),
    { type:'finish-step' }, { type:'finish', finishReason:'stop' },
  ]
  return new Response(frames.map(frame => 'data: ' + JSON.stringify(frame) + '\n\n').join('') + 'data: [DONE]\n\n', {
    headers:{'content-type':'text/event-stream','x-vercel-ai-ui-message-stream':'v1'},
  })
}

afterEach(() => {
  delete window.__pythiaClientTools
  configureConversation(null, undefined, true)
  localStorage.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('restricts authenticated requests to root-relative paths without redirects or query data', () => {
  expect(chatPath()).toBe('/WebAPI/trex/pythia/chat')
  expect(chatPath(endpoint)).toBe(endpoint)
  for (const invalid of ['', '//remote/chat', 'https://remote/chat', '/x/../chat', '/%2Fremote', '/chat?a=1', '/a\\b']) {
    expect(() => chatPath(invalid)).toThrow('Invalid chat endpoint')
  }
})

it('isolates in-memory conversations, preserves history on editor switches and clears it on revocation', async () => {
  const props = { ...host(), chatEndpoint:endpoint }
  registry('study A')
  const view = mount(App, { props, global:ui() })
  await flushPromises()
  expect(view.text()).toContain('Pythia study advisor')
  expect(view.text()).toContain('AI suggestions')
  expect(view.text()).toContain('Draft a protocol')
  expect(view.text()).toContain('negative controls')
  expect(view.find('[title*="Auto-approve"]').exists()).toBe(false)
  const first = getChatInstance()
  const stopped = vi.spyOn(first,'stop')
  first.messages = [{ id:'a',role:'user',parts:[{type:'text',text:'study A private question'}] }]
  const id = activeSessionId.value
  newChat()
  const second = activeSessionId.value
  switchToSession(id)
  deleteChatSession(second)
  expect(sessionIndex.value.map(s => s.title)).toEqual(['study A private question'])
  registry('study A')
  expect(getChatInstance()).toBe(first)
  registry('study B')
  await flushPromises()
  expect(stopped).toHaveBeenCalledOnce()
  expect(getChatInstance().messages).toEqual([])
  switchToSession(id)
  expect(activeSessionId.value).not.toBe(id)
  expect(JSON.stringify(localStorage)).not.toContain('private question')
  registry('study A')
  await flushPromises()
  expect(activeSessionId.value).toBe(id)
  expect(view.text()).toContain('study A private question')
  window.dispatchEvent(new CustomEvent('sibyl:pythia-enabled',{detail:false}))
  await flushPromises()
  expect(view.text()).toContain('Open an authorized study')
  expect(sessionToken.value).toBeNull()
  expect(activeSessionId.value).toBe('')
  window.dispatchEvent(new CustomEvent('sibyl:pythia-enabled',{detail:true}))
  await flushPromises()
  expect(getChatInstance().messages).toEqual([])
  await view.setProps({ authContext: { ...props.authContext, user:{id:'other'} } })
  await view.setProps({ authContext: { ...props.authContext, isAuthenticated:false } })
  expect(view.find('form').exists()).toBe(false)
})

it('waits for a registered editor, accepts an opaque registry identity, and closes when removed', async () => {
  const view = mount(App, {props:{...host(),chatEndpoint:endpoint},global:ui()})
  expect(view.find('form').exists()).toBe(false)
  const tools = registry()
  await flushPromises()
  expect(currentStudy()).toBe(tools)
  expect(view.find('form').exists()).toBe(true)
  delete window.__pythiaClientTools
  window.dispatchEvent(new Event('sibyl:context'))
  await flushPromises()
  expect(view.find('form').exists()).toBe(false)
})

it('uses refreshed study credentials, advertises review tools only and refuses ATLAS actions', async () => {
  const {call} = registry('A')
  const props = { ...host(),chatEndpoint:endpoint }
  const request = vi.fn(async () => stream('save_cohort','navigate_to','sibyl_get_study'))
  vi.stubGlobal('fetch',request)
  const view = mount(App,{ props,global:ui() })
  await flushPromises()
  await view.get('.starter').trigger('click')
  await vi.waitFor(() => expect(call).toHaveBeenCalledWith('sibyl_get_study',{}))
  const [url, init] = request.mock.calls[0]
  expect(url).toBe(endpoint)
  expect(init.redirect).toBe('error')
  expect(new Headers(init.headers).get('authorization')).toBe('Bearer fresh')
  const metadata = JSON.parse(init.body).metadata
  expect(metadata.clientTools.tools.map((t:{name:string})=>t.name)).toEqual(names)
  expect(metadata.context).toBeNull()
  expect(props.messageBus.request).not.toHaveBeenCalled()
  expect(proposals.value).toEqual({})
  expect(JSON.stringify(getChatInstance().messages)).toContain('ATLAS actions are unavailable')
  props.getToken.mockResolvedValue('')
  await getChatInstance().sendMessage({text:'expired'})
  expect(request).toHaveBeenCalledOnce()
  expect(getChatInstance().error?.message).toContain('Sign in')
})

it('cannot dispatch an old study call to a different editor or expose thrown host details', async () => {
  registry('A')
  configureConversation('A',endpoint)
  snapshotBrowserTools()
  const {call} = registry('B')
  const addToolResult = vi.fn()
  const input = {revision:'r1',operations:[{op:'setMetadata',studyName:'Trial'}]}
  const task = {toolName:'sibyl_propose_changes',toolCallId:'proposal',input}
  dispatchBrowserToolCall(task,{addToolResult})
  expect(call).not.toHaveBeenCalled()
  expect(addToolResult.mock.calls[0][0].output.error).toMatch(/changed/)
  configureConversation('B',endpoint)
  snapshotBrowserTools()
  call.mockRejectedValueOnce(Error('sensitive service details'))
  dispatchBrowserToolCall(task,{addToolResult})
  await flushPromises()
  expect(call).toHaveBeenCalledWith('sibyl_propose_changes',input)
  expect(addToolResult.mock.calls[1][0].output.error).toMatch(/Study tool unavailable/)
})

it('drops an authenticated request if access is revoked during token refresh', async () => {
  registry('A')
  configureConversation('A', endpoint)
  const request = vi.fn()
  vi.stubGlobal('fetch',request)
  let release!: (token:string) => void
  const refresh = vi.fn(() => new Promise<string>(resolve => { release = resolve }))
  setTokenProvider(refresh)
  const pending = getChatInstance().sendMessage({text:'context A'})
  await vi.waitFor(() => expect(refresh).toHaveBeenCalled())
  configureConversation(null,undefined,true)
  release('expired token')
  await pending
  expect(request).not.toHaveBeenCalled()
})

it('carries revision, validation and staged changes across streamed study turns without saving', async () => {
  const tools = registry('review')
  const patch = { revision: 'r1', changes: [{ field: 'title', value: 'Candidate protocol' }] }
  const script = [
    ['sibyl_get_study', {}, { revision: 'r1' }],
    ['sibyl_validate_proposal', patch, { valid: true }],
    ['sibyl_propose_changes', patch, { staged: true }],
  ] as const
  let step = 0
  tools.call.mockImplementation(async () => ({ content: [{ type:'text', text:JSON.stringify(script[step++][2]) }] }))
  const bodies: string[] = []
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    bodies.push(String(init.body))
    const index = bodies.length - 1
    if (index >= script.length) return stream()
    const [toolName, input] = script[index]
    const frames = [
      { type:'start', messageId:'reply-' + index }, { type:'start-step' },
      { type:'tool-input-available', toolName, toolCallId:'call-' + index, input },
      { type:'finish-step' }, { type:'finish', finishReason:'tool-calls' },
    ]
    return new Response(frames.map(f => 'data: ' + JSON.stringify(f) + '\n\n').join('') + 'data: [DONE]\n\n',
      { headers:{'content-type':'text/event-stream','x-vercel-ai-ui-message-stream':'v1'} })
  })
  const props = { ...host(), chatEndpoint:endpoint }
  const view = mount(App, { props, global:ui() })
  try {
    await flushPromises()
    await getChatInstance().sendMessage({ text:'Review the study and stage a title change' })
    await vi.waitFor(() => expect(bodies).toHaveLength(4))
    expect(tools.call.mock.calls).toEqual(script.map(([name, input]) => [name, input]))
    for (const [index, [, , result]] of script.entries()) {
      expect(JSON.stringify(JSON.parse(bodies[index + 1]).messages)).toContain(JSON.stringify(result).replaceAll('"', '\\"'))
    }
    expect(props.messageBus.request).not.toHaveBeenCalled()
    expect(JSON.stringify(localStorage)).not.toContain('Candidate protocol')
  } finally {
    view.unmount()
  }
})

it.each([
  ['/proxy/pythia/chat', undefined],
  [endpoint, 'atlas'],
] as const)('sends ATLAS requests to %s without a study registry', async (chatEndpoint, hostMode) => {
  const request = vi.fn(async (_url: string, _init: RequestInit) => stream())
  vi.stubGlobal('fetch', request)
  const view = mount(App, { props: { ...host(), chatEndpoint, hostMode }, global: ui() })
  await flushPromises()
  expect(view.get('form input').attributes('placeholder')).toContain('Describe')
  expect(view.find('[data-testid="auto-approve"]').exists()).toBe(true)
  await view.get('.starter').trigger('click')
  await vi.waitFor(() => expect(request).toHaveBeenCalledOnce())
  const [url, init] = request.mock.calls[0]
  expect(url).toBe(chatEndpoint)
  expect(JSON.parse(String(init.body)).metadata.sourceKey).toBe('EUNOMIA')
})

it('isolates the registered editor namespace from unrelated commands', async () => {
  const props = { ...host(), hostMode: 'research', chatEndpoint: '/research/chat' }
  const view = mount(App, { props, global: ui() })
  expect(view.find('form').exists()).toBe(false)
  const tools = ['research_get_study', 'research_validate_proposal', 'research_save', 'other_propose_changes']
  window.__pythiaClientTools = {
    version: 1, studySession: 'research-session', call: vi.fn(),
    list: () => tools.map(name => ({ name, description: name, inputSchema: { type: 'object' } })),
  }
  window.dispatchEvent(new Event('research:context'))
  await flushPromises()
  expect(view.find('form').exists()).toBe(true)
  expect(snapshotBrowserTools().map(t => t.name)).toEqual(tools.slice(0, 2))
  window.dispatchEvent(new CustomEvent('research:pythia-enabled', { detail: false }))
  await flushPromises()
  expect(view.find('form').exists()).toBe(false)
})
