import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  proposals, lastNavigation, sessionRouteContext,
  scanForPlanTemplateOutput, collectPlanTemplateCallIds, applyPendingPlanTemplates,
  buildAgentRequestBody, autoApproveProposals, setAutoApproveProposals,
  acceptProposal, recordProposal, setHostBridge, recordAndMaybeAutoAccept,
  proposalKind,
  CLIENT_SIDE_TOOLS,
  snapshotBrowserTools, dispatchBrowserToolCall,
} from '../src/chat-session'
import { applyCreatePlan, activePlan, resetPlans, applyPlanToolCall } from '../src/plan-state'
import {
  callBrowserTool,
  listBrowserTools,
} from '../src/browser-tool-registry'
import type { Plan } from '../src/types'
import type { UIMessage } from 'ai'

const fakeBus = () => ({
  send: vi.fn(),
  request: vi.fn(),
  subscribe: vi.fn(),
})

describe('dynamic browser tool registry', () => {
  afterEach(() => {
    delete window.__pythiaClientTools
  })

  it('discovers and calls a live tool, then reports an unavailable registry', async () => {
    const descriptor = {
      name: 'pa_get_current_cohort',
      description: 'Return the cohort currently open in Data Exploration.',
      inputSchema: { type: 'object', properties: {} },
    }
    const call = vi.fn().mockResolvedValue({ content: [{ type: 'text', text: '{}' }] })
    window.__pythiaClientTools = { version: 1, list: () => [descriptor], call }

    expect(listBrowserTools()).toEqual([descriptor])
    await expect(callBrowserTool(descriptor.name, undefined)).resolves.toEqual({
      content: [{ type: 'text', text: '{}' }],
    })
    expect(call).toHaveBeenCalledWith(descriptor.name, {})

    delete window.__pythiaClientTools
    await expect(callBrowserTool(descriptor.name, {})).rejects.toThrow('unavailable')
  })

  const tool = (name: string, extra: Record<string, unknown> = {}) => ({
    name,
    description: `Tool ${name}`,
    inputSchema: { type: 'object', properties: {} },
    ...extra,
  })

  it('returns no tools when list() throws or returns a non-array', () => {
    const call = vi.fn()
    window.__pythiaClientTools = {
      version: 1,
      list: () => { throw new Error('host not mounted') },
      call,
    }
    expect(listBrowserTools()).toEqual([])
    expect(buildAgentRequestBody(null, null, null, listBrowserTools())).toEqual({})

    window.__pythiaClientTools = {
      version: 1,
      list: () => null as unknown as ReturnType<typeof listBrowserTools>,
      call,
    }
    expect(listBrowserTools()).toEqual([])
  })

  it('drops malformed, reserved and duplicate descriptors and caps the count', () => {
    const raw = [
      tool('pa_ok'),
      tool('pa_ok', { description: 'duplicate' }),
      tool('Bad-Name'),
      tool('pa_no_schema', { inputSchema: null }),
      tool('pa_empty_description', { description: '' }),
      null,
      tool('navigate_to'),
      tool('search_concepts'),
      tool('skill'),
      ...Array.from({ length: 40 }, (_, i) => tool(`pa_extra_${i}`)),
    ]
    window.__pythiaClientTools = {
      version: 1,
      list: () => raw as ReturnType<typeof listBrowserTools>,
      call: vi.fn(),
    }
    const names = listBrowserTools().map(t => t.name)
    expect(names).toHaveLength(32)
    expect(names[0]).toBe('pa_ok')
    expect(names.filter(n => n === 'pa_ok')).toHaveLength(1)
    for (const dropped of ['Bad-Name', 'pa_no_schema', 'pa_empty_description', 'navigate_to', 'search_concepts', 'skill']) {
      expect(names).not.toContain(dropped)
    }
  })

  it('rejects a call result without a content array', async () => {
    window.__pythiaClientTools = {
      version: 1,
      list: () => [tool('pa_ok')],
      call: vi.fn().mockResolvedValue({ nope: true }),
    }
    await expect(callBrowserTool('pa_ok', {})).rejects.toThrow('invalid result')
  })
})

describe('dispatchBrowserToolCall (only advertised browser tools reach the host)', () => {
  afterEach(() => {
    delete window.__pythiaClientTools
    snapshotBrowserTools()
  })

  it('ignores a server tool call when no registry is present', async () => {
    snapshotBrowserTools()
    const addToolResult = vi.fn()
    const handled = dispatchBrowserToolCall(
      { toolCallId: 'c1', toolName: 'search_concepts', input: { query: 'x' } },
      { addToolResult },
    )
    await new Promise(r => setTimeout(r, 0))
    expect(handled).toBe(false)
    expect(addToolResult).not.toHaveBeenCalled()
  })

  it('never passes a server tool call to the host registry', async () => {
    const call = vi.fn().mockResolvedValue({ content: [] })
    window.__pythiaClientTools = {
      version: 1,
      list: () => [{ name: 'pa_get_current_cohort', description: 'd', inputSchema: {} }],
      call,
    }
    snapshotBrowserTools()
    const addToolResult = vi.fn()
    const handled = dispatchBrowserToolCall(
      { toolCallId: 'c1', toolName: 'get_artifact', input: {} },
      { addToolResult },
    )
    await new Promise(r => setTimeout(r, 0))
    expect(handled).toBe(false)
    expect(call).not.toHaveBeenCalled()
    expect(addToolResult).not.toHaveBeenCalled()
  })

  it('dispatches an advertised browser tool and records its result', async () => {
    const output = { content: [{ type: 'text', text: '{"id":1}' }] }
    const call = vi.fn().mockResolvedValue(output)
    window.__pythiaClientTools = {
      version: 1,
      list: () => [{ name: 'pa_get_current_cohort', description: 'd', inputSchema: {} }],
      call,
    }
    snapshotBrowserTools()
    const addToolResult = vi.fn()
    const handled = dispatchBrowserToolCall(
      { toolCallId: 'c2', toolName: 'pa_get_current_cohort', input: { a: 1 } },
      { addToolResult },
    )
    await vi.waitFor(() => expect(addToolResult).toHaveBeenCalled())
    expect(handled).toBe(true)
    expect(call).toHaveBeenCalledWith('pa_get_current_cohort', { a: 1 })
    expect(addToolResult).toHaveBeenCalledWith({
      tool: 'pa_get_current_cohort',
      toolCallId: 'c2',
      output,
    })
  })

  it('reports an error result when an advertised tool has since unmounted', async () => {
    window.__pythiaClientTools = {
      version: 1,
      list: () => [{ name: 'pa_get_current_cohort', description: 'd', inputSchema: {} }],
      call: vi.fn(),
    }
    snapshotBrowserTools()
    delete window.__pythiaClientTools
    const addToolResult = vi.fn()
    dispatchBrowserToolCall(
      { toolCallId: 'c3', toolName: 'pa_get_current_cohort', input: {} },
      { addToolResult },
    )
    await vi.waitFor(() => expect(addToolResult).toHaveBeenCalled())
    expect(addToolResult.mock.calls[0][0].output).toEqual({
      success: false,
      error: 'Browser tools are unavailable.',
    })
  })
})

describe('proposalKind (fidelity with ATLAS translateCapability)', () => {
  it('maps each client tool name to the exact kind ATLAS translateCapability produces', () => {
    const cases: Array<[string, Record<string, unknown>, string | null]> = [
      ['add_criterion', { conceptId: 1, conceptName: 'x' }, 'addEntryEvent'],
      ['add_criterion', { conceptId: 1, conceptName: 'x', group: 'inclusion' }, 'addInclusionRule'],
      ['add_criterion', { conceptId: 1, conceptName: 'x', group: 'exclusion' }, 'addInclusionRule'],
      ['add_criteria', { items: [] }, 'addInclusionRule'],
      ['add_inclusion_rule', { events: [] }, 'addInclusionRule'],
      ['set_entry_event', { conceptId: 1, conceptName: 'x' }, 'addEntryEvent'],
      ['set_observation_window', { priorDays: 1, postDays: 1 }, 'setObservationPeriod'],
      ['add_exit_criterion', { strategy: 'end_of_observation' }, 'setExitCriteria'],
      ['set_censor_event', { conceptId: 1, conceptName: 'x' }, 'addCensoringCriterion'],
      ['navigate_to', { view: 'cohort-edit' }, 'navigate'],
      ['save_cohort', { name: 'x' }, 'saveCohort'],
      ['create_concept_set', { name: 'x', items: [] }, 'addConceptSet'],
      ['create_standalone_concept_set', { name: 'x', items: [] }, 'createStandaloneConceptSet'],
      ['create_feature_analysis', { name: 'x', type: 'PRESET' }, 'createFeatureAnalysis'],
      ['create_characterization', { name: 'x' }, 'createCharacterization'],
      ['create_pathway', { name: 'x' }, 'createPathway'],
      ['create_incidence_rate', { name: 'x' }, 'createIncidenceRate'],
      ['update_concept_set', { id: 1 }, 'updateConceptSet'],
      ['update_feature_analysis', { id: 1 }, 'updateFeatureAnalysis'],
      ['update_characterization', { id: 1 }, 'updateCharacterization'],
      ['update_pathway', { id: 1 }, 'updatePathway'],
      ['update_incidence_rate', { id: 1 }, 'updateIncidenceRate'],
      ['add_demographic_criterion', { minAge: 18 }, 'addInclusionRule'],
      ['add_qualifying_criterion', { conceptId: 1, conceptName: 'x' }, 'addQualifyingCriterion'],
      ['set_event_limits', { entryEvents: 'first' }, 'setEventLimits'],
      ['set_censor_window', { startDate: '2015-01-01' }, 'setCensorWindow'],
      ['set_era_collapse', { gapDays: 30 }, 'setEraCollapse'],
      ['use_concept_set', { conceptSetId: 7 }, 'useConceptSet'],
      ['remove_inclusion_rule', { name: 'x' }, 'removeInclusionRule'],
      ['remove_entry_event', { conceptId: 1 }, 'removeEntryEvent'],
      ['set_cohort_expression', { expression: {} }, 'setCohortExpression'],
      ['edit_cohort_expression', { operations: [] }, 'patchCohortExpression'],
      ['not_a_real_tool', {}, null],
    ]
    for (const [name, args, expected] of cases) {
      expect(proposalKind(name, args)).toBe(expected)
    }
  })
})

describe('navigate_to short-circuit', () => {
  beforeEach(() => {
    for (const k of Object.keys(proposals.value)) delete proposals.value[k]
  })

  it('does NOT create a proposal card for navigate_to, and delegates to capability.apply', async () => {
    const { handleNavigateTool } = await import('../src/chat-session')
    const bus = fakeBus()
    bus.request.mockResolvedValue({ applied: true, kind: 'navigate' })
    setHostBridge({ bus, applyProposal: vi.fn() })
    const addToolResult = vi.fn()

    await handleNavigateTool({
      toolCallId: 'tc-1',
      input: { view: 'cohort-edit', id: 42, reason: 'open cohort 42' },
    }, { addToolResult })

    expect(proposals.value['tc-1']).toBeUndefined()
    expect(bus.request).toHaveBeenCalledWith('capability.apply', {
      name: 'navigate_to',
      args: { view: 'cohort-edit', id: 42, reason: 'open cohort 42' },
    })
    expect(addToolResult).toHaveBeenCalledWith({
      tool: 'navigate_to',
      toolCallId: 'tc-1',
      output: expect.objectContaining({
        success: true,
        applied: true,
        route: 'cohort-edit',
      }),
    })
  })

  it('rejects navigate_to when ATLAS reports the view was not applied', async () => {
    const { handleNavigateTool } = await import('../src/chat-session')
    const bus = fakeBus()
    bus.request.mockResolvedValue({ applied: false })
    setHostBridge({ bus, applyProposal: vi.fn() })
    const addToolResult = vi.fn()

    await handleNavigateTool({
      toolCallId: 'tc-2',
      input: { view: 'not-a-real-view', reason: 'x' },
    }, { addToolResult })

    expect(addToolResult).toHaveBeenCalledWith({
      tool: 'navigate_to',
      toolCallId: 'tc-2',
      output: expect.objectContaining({ success: false }),
    })
  })

  it('emits the error tool-result (not a hang) when capability.apply rejects', async () => {
    const { handleNavigateTool } = await import('../src/chat-session')
    const bus = fakeBus()
    bus.request.mockRejectedValue(new Error('Request timeout'))
    setHostBridge({ bus, applyProposal: vi.fn() })
    const addToolResult = vi.fn()

    await expect(handleNavigateTool({
      toolCallId: 'tc-3',
      input: { view: 'cohort-edit', reason: 'x' },
    }, { addToolResult })).resolves.toBeUndefined()

    expect(addToolResult).toHaveBeenCalledWith({
      tool: 'navigate_to',
      toolCallId: 'tc-3',
      output: expect.objectContaining({ success: false, applied: false }),
    })
    expect(addToolResult).toHaveBeenCalledTimes(1)
  })
})

describe('navigate_to captures previous route for undo', () => {
  beforeEach(() => {
    lastNavigation.value = null
    sessionRouteContext.value = null
    for (const k of Object.keys(proposals.value)) delete proposals.value[k]
  })

  it('records previous route when sessionRouteContext is set', async () => {
    const { handleNavigateTool } = await import('../src/chat-session')
    const bus = fakeBus()
    bus.request.mockResolvedValue({ applied: true })
    setHostBridge({ bus, applyProposal: vi.fn() })
    sessionRouteContext.value = {
      routeName: 'cohorts',
      routeParams: {},
      artifact: null,
    }
    await handleNavigateTool(
      { toolCallId: 'tc-nav', input: { view: 'cohort-edit', id: 42, reason: 'r' } },
      { addToolResult: () => {} }
    )
    expect(lastNavigation.value).not.toBeNull()
    expect(lastNavigation.value?.toName).toBe('cohort-edit')
    expect(lastNavigation.value?.previous).toEqual({ name: 'cohorts', params: {} })
  })

  it('records null previous when sessionRouteContext is missing', async () => {
    const { handleNavigateTool } = await import('../src/chat-session')
    const bus = fakeBus()
    bus.request.mockResolvedValue({ applied: true })
    setHostBridge({ bus, applyProposal: vi.fn() })
    sessionRouteContext.value = null
    await handleNavigateTool(
      { toolCallId: 'tc-nav-2', input: { view: 'cohort-edit', id: 1, reason: 'r' } },
      { addToolResult: () => {} }
    )
    expect(lastNavigation.value?.previous).toBeNull()
  })

  it('reports undoAvailable: false in tool result when no previous', async () => {
    const { handleNavigateTool } = await import('../src/chat-session')
    const bus = fakeBus()
    bus.request.mockResolvedValue({ applied: true })
    setHostBridge({ bus, applyProposal: vi.fn() })
    sessionRouteContext.value = null
    const addToolResult = vi.fn()
    await handleNavigateTool(
      { toolCallId: 'tc-nav-3', input: { view: 'cohort-edit', id: 1, reason: 'r' } },
      { addToolResult }
    )
    expect(addToolResult).toHaveBeenCalledWith({
      tool: 'navigate_to',
      toolCallId: 'tc-nav-3',
      output: expect.objectContaining({ undoAvailable: false }),
    })
  })
})

describe('proposal timers cleared on session switch', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('newChat clears pending proposal timers (10-min fallback does not fire)', async () => {
    vi.useFakeTimers()
    const { recordProposal, newChat } = await import('../src/chat-session')
    const addToolResult = vi.fn()
    recordProposal(
      { toolCallId: 'leak-1', toolName: 'add_criteria', input: {} },
      { addToolResult }
    )
    // Sanity: nothing fired yet
    expect(addToolResult).not.toHaveBeenCalled()
    // Switching/clearing should drop the timer
    newChat()
    // Advance well past the 10-minute fallback
    vi.advanceTimersByTime(11 * 60 * 1000)
    expect(addToolResult).not.toHaveBeenCalled()
  })
})

describe('scanForPlanTemplateOutput (server-tool output interception)', () => {
  const planPart = (toolCallId: string, output: unknown, state = 'output-available') => ({
    type: 'tool-select_plan_template',
    state,
    toolCallId,
    output,
  })
  const msg = (parts: unknown[]): UIMessage =>
    ({ id: 'm1', role: 'assistant', parts } as unknown as UIMessage)

  const payload = {
    scenario: 'standalone-concept-set',
    title: 'Create a concept set',
    steps: [{ id: 's1', label: 'A', linkedProposalKind: null, required: true }],
  }

  it('applies the gated plan from a select_plan_template output part', () => {
    const seen = new Set<string>()
    const apply = vi.fn()
    scanForPlanTemplateOutput([msg([planPart('tc-1', payload)])], seen, apply)
    expect(apply).toHaveBeenCalledTimes(1)
    expect(apply).toHaveBeenCalledWith(payload)
    expect(seen.has('tc-1')).toBe(true)
  })

  it('dedupes — does not re-apply the same toolCallId on a repeated scan', () => {
    const seen = new Set<string>()
    const apply = vi.fn()
    const messages = [msg([planPart('tc-1', payload)])]
    scanForPlanTemplateOutput(messages, seen, apply)
    scanForPlanTemplateOutput(messages, seen, apply)
    expect(apply).toHaveBeenCalledTimes(1)
  })

  it('ignores parts that are not yet output-available', () => {
    const apply = vi.fn()
    scanForPlanTemplateOutput([msg([planPart('tc-1', payload, 'input-available')])], new Set(), apply)
    expect(apply).not.toHaveBeenCalled()
  })

  it('ignores output without a steps array', () => {
    const apply = vi.fn()
    scanForPlanTemplateOutput([msg([planPart('tc-1', { error: 'unknown scenario' })])], new Set(), apply)
    expect(apply).not.toHaveBeenCalled()
  })

  it('ignores non-plan-template tool parts', () => {
    const apply = vi.fn()
    const part = { type: 'tool-create_plan', state: 'output-available', toolCallId: 'x', output: payload }
    scanForPlanTemplateOutput([msg([part])], new Set(), apply)
    expect(apply).not.toHaveBeenCalled()
  })
})

describe('collectPlanTemplateCallIds (restore dedup seeding)', () => {
  const planPart = (toolCallId: string, output: unknown, state = 'output-available') => ({
    type: 'tool-select_plan_template',
    state,
    toolCallId,
    output,
  })
  const msg = (parts: unknown[]): UIMessage =>
    ({ id: 'm1', role: 'assistant', parts } as unknown as UIMessage)

  const payload = {
    scenario: 'standalone-concept-set',
    title: 'Create a concept set',
    steps: [{ id: 's1', label: 'A', linkedProposalKind: null, required: true }],
  }

  it('returns the toolCallIds of output-available template parts', () => {
    const messages = [
      msg([planPart('tc-1', payload)]),
      msg([planPart('tc-2', payload)]),
    ]
    expect(collectPlanTemplateCallIds(messages)).toEqual(['tc-1', 'tc-2'])
  })

  it('ignores non-output-available template parts', () => {
    const messages = [msg([planPart('tc-1', payload, 'input-available')])]
    expect(collectPlanTemplateCallIds(messages)).toEqual([])
  })

  it('ignores non-plan-template parts', () => {
    const part = { type: 'tool-create_plan', state: 'output-available', toolCallId: 'x', output: payload }
    expect(collectPlanTemplateCallIds([msg([part])])).toEqual([])
  })

  it('tolerates empty / undefined inputs', () => {
    expect(collectPlanTemplateCallIds([])).toEqual([])
    expect(collectPlanTemplateCallIds(undefined as unknown as readonly unknown[])).toEqual([])
    expect(collectPlanTemplateCallIds([msg([])])).toEqual([])
  })

  it('restore regression: a seeded template output is NOT re-applied', () => {
    const messages = [msg([planPart('tc-1', payload)])]
    // Empty set (fresh stream): the plan IS applied.
    const freshApply = vi.fn()
    scanForPlanTemplateOutput(messages, new Set<string>(), freshApply)
    expect(freshApply).toHaveBeenCalledTimes(1)

    // Restore sequence: seed from the persisted messages, then scan — the
    // already-persisted output must be skipped so restored progress survives.
    const seeded = new Set<string>(collectPlanTemplateCallIds(messages))
    const restoreApply = vi.fn()
    scanForPlanTemplateOutput(messages, seeded, restoreApply)
    expect(restoreApply).not.toHaveBeenCalled()
  })
})

describe('proposal tool defers tool-result', () => {
  beforeEach(() => {
    for (const k of Object.keys(proposals.value)) delete proposals.value[k]
  })

  it('does NOT stub the tool-result on tool-call (deferred)', async () => {
    const { recordProposal } = await import('../src/chat-session')
    const addToolResult = vi.fn()
    recordProposal({
      toolCallId: 'tc-p1',
      toolName: 'add_criteria',
      input: { name: 'Test', group: 'inclusion', logic: 'AND', items: [] },
    }, { addToolResult })
    expect(proposals.value['tc-p1']).toBeDefined()
    expect(proposals.value['tc-p1'].status).toBe('pending')
    expect(addToolResult).not.toHaveBeenCalled()
  })

  it('stubs tool-result on accept', async () => {
    const { recordProposal, resolveProposal } = await import('../src/chat-session')
    const addToolResult = vi.fn()
    recordProposal({
      toolCallId: 'tc-p2',
      toolName: 'add_criteria',
      input: { name: 'Test', group: 'inclusion', logic: 'AND', items: [] },
    }, { addToolResult })
    resolveProposal('tc-p2', 'accepted', { addToolResult })
    expect(addToolResult).toHaveBeenCalledWith({
      tool: 'add_criteria',
      toolCallId: 'tc-p2',
      output: expect.objectContaining({ decision: 'accepted' }),
    })
  })

  it('stubs tool-result on reject', async () => {
    const { recordProposal, resolveProposal } = await import('../src/chat-session')
    const addToolResult = vi.fn()
    recordProposal({
      toolCallId: 'tc-p3',
      toolName: 'add_criteria',
      input: { name: 'Test', group: 'inclusion', logic: 'AND', items: [] },
    }, { addToolResult })
    resolveProposal('tc-p3', 'rejected', { addToolResult })
    expect(addToolResult).toHaveBeenCalledWith({
      tool: 'add_criteria',
      toolCallId: 'tc-p3',
      output: expect.objectContaining({ decision: 'rejected' }),
    })
  })
})

describe('buildAgentRequestBody (frontend -> agent backend context/plan wiring)', () => {
  it('omits metadata entirely when sourceKey, context, and plan are all null', () => {
    const body = buildAgentRequestBody(null, null, null)
    expect(body).toEqual({})
  })

  it('maps routeContext into the context shape the agent backend expects', () => {
    const body = buildAgentRequestBody('EUNOMIA', {
      routeName: 'cohort-edit',
      routeParams: { id: 42 },
      artifact: { kind: 'cohort', id: 42, name: 'T2DM', summary: '3 rules' },
    }, null)
    expect(body.metadata?.sourceKey).toBe('EUNOMIA')
    expect(body.metadata?.context).toEqual({
      route: 'cohort-edit',
      artifact: { kind: 'cohort', id: 42, name: 'T2DM' },
      params: { id: 42 },
    })
  })

  it('passes route params through so the agent knows which profile is open', () => {
    const body = buildAgentRequestBody(null, {
      routeName: 'profile-view-cohort',
      routeParams: { sourceKey: 'SYNPUF', personId: '11188', cohortId: '20' },
      artifact: null,
    }, null)
    expect(body.metadata?.context?.params).toEqual({ sourceKey: 'SYNPUF', personId: '11188', cohortId: '20' })
  })

  it('maps a null artifact through to context.artifact: null', () => {
    const body = buildAgentRequestBody(null, { routeName: 'cohorts', routeParams: {}, artifact: null }, null)
    expect(body.metadata?.context).toEqual({ route: 'cohorts', artifact: null, params: {} })
  })

  it('translates camelCase artifact kinds to the backend snake_case enum', () => {
    const cases: Array<[string, string]> = [
      ['conceptSet', 'concept_set'],
      ['featureAnalysis', 'feature_analysis'],
      ['incidenceRate', 'incidence_rate'],
      ['characterization', 'characterization'],
      ['pathway', 'pathway'],
      ['cohort', 'cohort'],
    ]
    for (const [frontendKind, backendKind] of cases) {
      const body = buildAgentRequestBody(null, {
        routeName: 'x',
        routeParams: {},
        artifact: { kind: frontendKind as never, id: 1, name: 'n', summary: '' },
      }, null)
      expect(body.metadata?.context?.artifact?.kind).toBe(backendKind)
    }
  })

  it('trims the plan to document + minimal step fields', () => {
    const plan: Plan = {
      id: 'p1', title: 'x',
      document: '## Goal\nBuild it.',
      steps: [{ id: 's1', label: 'Step 1', status: 'pending', required: true }],
      status: 'active', createdAt: 1, updatedAt: 1,
    }
    const body = buildAgentRequestBody(null, null, plan)
    expect(body.metadata?.plan).toEqual({
      document: '## Goal\nBuild it.',
      steps: [{ id: 's1', label: 'Step 1', status: 'pending', required: true }],
    })
  })

  it("defaults a step's required to false when unset", () => {
    const plan: Plan = {
      id: 'p1', title: 'x', steps: [{ id: 's1', label: 'Step 1', status: 'pending' }],
      status: 'active', createdAt: 1, updatedAt: 1,
    }
    const body = buildAgentRequestBody(null, null, plan)
    expect(body.metadata?.plan?.steps[0].required).toBe(false)
  })

  it('includes browser tool descriptors in request metadata', () => {
    const tools = [{
      name: 'pa_get_current_cohort',
      description: 'Return the current PA cohort.',
      inputSchema: { type: 'object', properties: {} },
    }]
    const body = buildAgentRequestBody(null, null, null, tools)
    expect(body.metadata?.clientTools).toEqual({ version: 1, tools })
  })
})

describe('autoApproveProposals persistence', () => {
  const KEY = 'cohort-agent-plugin.autoApprove.v1'

  afterEach(() => {
    localStorage.removeItem(KEY)
  })

  it('setAutoApproveProposals updates the ref and persists to localStorage', () => {
    setAutoApproveProposals(true)
    expect(autoApproveProposals.value).toBe(true)
    expect(JSON.parse(localStorage.getItem(KEY) ?? 'null')).toBe(true)

    setAutoApproveProposals(false)
    expect(autoApproveProposals.value).toBe(false)
    expect(JSON.parse(localStorage.getItem(KEY) ?? 'null')).toBe(false)
  })
})

describe('acceptProposal (shared accept pipeline)', () => {
  beforeEach(() => {
    for (const k of Object.keys(proposals.value)) delete proposals.value[k]
  })

  it('tells the model when ATLAS could not apply an accepted proposal', async () => {
    const bus = fakeBus()
    bus.request.mockResolvedValue({ applied: false, kind: 'saveCohort', error: 'Failed to save cohort to server' })
    setHostBridge({ bus, applyProposal: vi.fn() })
    recordProposal(
      { toolCallId: 'tc-acc-fail', toolName: 'save_cohort', input: { name: 'Lisinopril users' } },
      { addToolResult: () => {} }
    )

    const addToolResult = vi.fn()
    await acceptProposal('tc-acc-fail', { addToolResult })

    const output = addToolResult.mock.calls[0][0].output
    expect(output).toMatchObject({ decision: 'accepted', applied: false, error: 'Failed to save cohort to server' })
    expect(output.instruction).toContain('could not apply it: Failed to save cohort to server')
    expect(output.instruction).toContain('do not adopt an existing artifact')
    expect(output).not.toHaveProperty('savedId')
    // The card reads this to say "could not apply" instead of "Applied".
    expect(proposals.value['tc-acc-fail'].applyError).toBe('Failed to save cohort to server')
  })

  it('still reports a failure when ATLAS gives no reason', async () => {
    const bus = fakeBus()
    bus.request.mockResolvedValue({ applied: false })
    setHostBridge({ bus, applyProposal: vi.fn() })
    recordProposal(
      { toolCallId: 'tc-acc-fail2', toolName: 'save_cohort', input: {} },
      { addToolResult: () => {} }
    )

    const addToolResult = vi.fn()
    await acceptProposal('tc-acc-fail2', { addToolResult })

    expect(addToolResult.mock.calls[0][0].output).toMatchObject({
      applied: false,
      error: 'ATLAS could not apply this change.',
    })
  })

  it('delegates a non-ID-returning proposal to capability.apply and resolves accepted', async () => {
    const bus = fakeBus()
    bus.request.mockResolvedValue({ applied: true, kind: 'addInclusionRule' })
    setHostBridge({ bus, applyProposal: vi.fn() })
    const args = {
      name: 'Test',
      group: 'inclusion',
      logic: 'AND',
      items: [{ conceptId: 1, conceptName: 'x', domain: 'Condition' }],
    }
    recordProposal(
      { toolCallId: 'tc-acc-1', toolName: 'add_criteria', input: args },
      { addToolResult: () => {} }
    )

    const addToolResult = vi.fn()
    await acceptProposal('tc-acc-1', { addToolResult })

    expect(bus.request).toHaveBeenCalledWith('capability.apply', { name: 'add_criteria', args })
    expect(proposals.value['tc-acc-1'].status).toBe('accepted')
    expect(addToolResult).toHaveBeenCalledWith({
      tool: 'add_criteria',
      toolCallId: 'tc-acc-1',
      output: expect.objectContaining({ decision: 'accepted' }),
    })
  })

  it('delegates an ID-returning proposal to capability.apply and forwards the saved id', async () => {
    const bus = fakeBus()
    bus.request.mockResolvedValue({ applied: true, kind: 'saveCohort', id: 42, name: 'Saved Cohort' })
    setHostBridge({ bus, applyProposal: vi.fn() })
    const args = { name: 'Saved Cohort' }
    recordProposal(
      { toolCallId: 'tc-acc-2', toolName: 'save_cohort', input: args },
      { addToolResult: () => {} }
    )

    const addToolResult = vi.fn()
    await acceptProposal('tc-acc-2', { addToolResult })

    expect(bus.request).toHaveBeenCalledWith('capability.apply', { name: 'save_cohort', args })
    expect(addToolResult).toHaveBeenCalledWith({
      tool: 'save_cohort',
      toolCallId: 'tc-acc-2',
      output: expect.objectContaining({ decision: 'accepted', savedId: 42, savedName: 'Saved Cohort' }),
    })
  })

  it('does not forward an id when capability.apply reports applied: false', async () => {
    const bus = fakeBus()
    bus.request.mockResolvedValue({ applied: false })
    setHostBridge({ bus, applyProposal: vi.fn() })
    recordProposal(
      { toolCallId: 'tc-acc-4', toolName: 'save_cohort', input: { name: 'x' } },
      { addToolResult: () => {} }
    )

    const addToolResult = vi.fn()
    await acceptProposal('tc-acc-4', { addToolResult })

    expect(addToolResult).toHaveBeenCalledWith({
      tool: 'save_cohort',
      toolCallId: 'tc-acc-4',
      output: expect.not.objectContaining({ savedId: expect.anything() }),
    })
  })

  it('advances a plan step linked to the kind capability.apply reports', async () => {
    resetPlans()
    applyCreatePlan({
      title: 'Test plan',
      steps: [{ id: 's1', label: 'Save the cohort', linkedProposalKind: 'saveCohort' }],
    })
    const bus = fakeBus()
    bus.request.mockResolvedValue({ applied: true, kind: 'saveCohort', id: 7, name: 'Saved' })
    setHostBridge({ bus, applyProposal: vi.fn() })
    recordProposal(
      { toolCallId: 'tc-acc-5', toolName: 'save_cohort', input: { name: 'Saved' } },
      { addToolResult: () => {} }
    )

    await acceptProposal('tc-acc-5', { addToolResult: () => {} })

    // The plan's only step is now done, so applyUpdatePlanStep archives it —
    // activePlan becomes null and the plan moves to history as 'completed'.
    expect(activePlan.value).toBeNull()
    resetPlans()
  })

  it('does nothing for an unknown toolCallId', async () => {
    const addToolResult = vi.fn()
    await acceptProposal('does-not-exist', { addToolResult })
    expect(addToolResult).not.toHaveBeenCalled()
  })

  it('still resolves as accepted (no hang) when capability.apply rejects', async () => {
    const bus = fakeBus()
    bus.request.mockRejectedValue(new Error('Request timeout'))
    setHostBridge({ bus, applyProposal: vi.fn() })
    recordProposal(
      { toolCallId: 'tc-acc-reject', toolName: 'save_cohort', input: { name: 'x' } },
      { addToolResult: () => {} }
    )

    const addToolResult = vi.fn()
    await expect(acceptProposal('tc-acc-reject', { addToolResult })).resolves.toBeUndefined()

    expect(proposals.value['tc-acc-reject']).toMatchObject({status: 'accepted',applyError:'Request timeout'})
    expect(addToolResult).toHaveBeenCalledWith({
      tool: 'save_cohort',
      toolCallId: 'tc-acc-reject',
      output: expect.objectContaining({ decision: 'accepted' }),
    })
    expect(addToolResult).toHaveBeenCalledTimes(1)
  })
})

describe('recordAndMaybeAutoAccept', () => {

  beforeEach(() => {
    for (const k of Object.keys(proposals.value)) delete proposals.value[k]
    setAutoApproveProposals(false)
  })

  afterEach(() => {
    setAutoApproveProposals(false)
  })

  it('leaves the proposal pending when auto-approve is off', () => {
    setHostBridge({ bus: fakeBus(), applyProposal: vi.fn() })
    recordAndMaybeAutoAccept(
      { toolCallId: 'tc-raa-1', toolName: 'add_criteria', input: {
        name: 'Test', group: 'inclusion', logic: 'AND',
        items: [{ conceptId: 1, conceptName: 'x', domain: 'Condition' }],
      } },
      { addToolResult: () => {} }
    )
    expect(proposals.value['tc-raa-1'].status).toBe('pending')
  })

  it('immediately resolves as accepted when auto-approve is on', async () => {
    const bus = fakeBus()
    setHostBridge({ bus, applyProposal: vi.fn() })
    setAutoApproveProposals(true)
    const addToolResult = vi.fn()
    recordAndMaybeAutoAccept(
      { toolCallId: 'tc-raa-2', toolName: 'add_criteria', input: {
        name: 'Test', group: 'inclusion', logic: 'AND',
        items: [{ conceptId: 1, conceptName: 'x', domain: 'Condition' }],
      } },
      { addToolResult }
    )
    // acceptProposal awaits nothing on this non-ID-returning path
    // synchronously up to the bus.send call, but is still an async fn —
    // flush microtasks before asserting.
    await Promise.resolve()
    await Promise.resolve()
    expect(proposals.value['tc-raa-2'].status).toBe('accepted')
    expect(addToolResult).toHaveBeenCalledWith(
      expect.objectContaining({ toolCallId: 'tc-raa-2', output: expect.objectContaining({ decision: 'accepted' }) })
    )
  })

  it('does not retroactively accept a proposal recorded before the toggle flips on', async () => {
    setHostBridge({ bus: fakeBus(), applyProposal: vi.fn() })
    recordAndMaybeAutoAccept(
      { toolCallId: 'tc-raa-3', toolName: 'add_criteria', input: {
        name: 'Test', group: 'inclusion', logic: 'AND',
        items: [{ conceptId: 1, conceptName: 'x', domain: 'Condition' }],
      } },
      { addToolResult: () => {} }
    )
    expect(proposals.value['tc-raa-3'].status).toBe('pending')

    setAutoApproveProposals(true)
    await Promise.resolve()
    await Promise.resolve()

    expect(proposals.value['tc-raa-3'].status).toBe('pending')
  })
})

// Regression: typing a chat message while a proposal card is still on screen
// used to leave that tool call unresolved. The next request then carried an
// assistant tool call with no matching tool result and the AI SDK aborted with
// AI_MissingToolResultsError — surfacing as "An error occurred." and a dead
// session. send() now dismisses anything still pending first.
describe('dismissPendingProposals (typed reply while a proposal is pending)', () => {
  beforeEach(() => {
    for (const k of Object.keys(proposals.value)) delete proposals.value[k]
  })

  it('resolves every pending proposal so no tool call is left without a result', async () => {
    const { recordProposal, dismissPendingProposals } = await import('../src/chat-session')
    const addToolResult = vi.fn()
    recordProposal({
      toolCallId: 'tc-d1',
      toolName: 'set_entry_event',
      input: { name: 'Diclofenac' },
    }, { addToolResult })
    recordProposal({
      toolCallId: 'tc-d2',
      toolName: 'add_inclusion_rule',
      input: { name: 'GI bleed' },
    }, { addToolResult })
    expect(addToolResult).not.toHaveBeenCalled()

    const n = await dismissPendingProposals({ addToolResult })

    expect(n).toBe(2)
    expect(addToolResult).toHaveBeenCalledTimes(2)
    for (const id of ['tc-d1', 'tc-d2']) {
      expect(proposals.value[id].status).toBe('dismissed')
      expect(addToolResult).toHaveBeenCalledWith(expect.objectContaining({
        toolCallId: id,
        output: expect.objectContaining({ decision: 'dismissed' }),
      }))
    }
  })

  it('leaves already-decided proposals alone', async () => {
    const { recordProposal, resolveProposal, dismissPendingProposals } =
      await import('../src/chat-session')
    const addToolResult = vi.fn()
    recordProposal({
      toolCallId: 'tc-d3',
      toolName: 'add_criteria',
      input: { name: 'Test', group: 'inclusion', logic: 'AND', items: [] },
    }, { addToolResult })
    resolveProposal('tc-d3', 'rejected', { addToolResult })
    addToolResult.mockClear()

    expect(await dismissPendingProposals({ addToolResult })).toBe(0)
    expect(addToolResult).not.toHaveBeenCalled()
    expect(proposals.value['tc-d3'].status).toBe('rejected')
  })
})

// Regression: cards used to render in one block after the whole transcript, so
// a proposal belonging to an earlier assistant message appeared BELOW every
// later reply — the conversation read out of order. Cards carry the parent
// message id in `groupId`; ChatPanel now buckets by it and renders each card
// under its own message, with a fallback for ones it can't anchor.
describe('proposal/ask cards anchor to their parent message', () => {
  beforeEach(() => {
    for (const k of Object.keys(proposals.value)) delete proposals.value[k]
  })

  it('records the parent message id so cards can be placed inline', async () => {
    const { recordProposal } = await import('../src/chat-session')
    const addToolResult = vi.fn()
    recordProposal(
      { toolCallId: 'tc-a1', toolName: 'set_entry_event', input: { name: 'Amoxicillin' } },
      { addToolResult },
      { groupId: 'msg-1', groupIndex: 0 }
    )
    recordProposal(
      { toolCallId: 'tc-a2', toolName: 'add_inclusion_rule', input: { name: 'GI bleed' } },
      { addToolResult },
      { groupId: 'msg-2', groupIndex: 0 }
    )

    expect(proposals.value['tc-a1'].groupId).toBe('msg-1')
    expect(proposals.value['tc-a2'].groupId).toBe('msg-2')

    // Bucketing by groupId is what lets the template render each card under
    // its own message rather than dumping both at the bottom.
    const byMessage = new Map<string, string[]>()
    for (const p of Object.values(proposals.value)) {
      const list = byMessage.get(p.groupId!) ?? []
      list.push(p.id)
      byMessage.set(p.groupId!, list)
    }
    expect([...byMessage.keys()].sort()).toEqual(['msg-1', 'msg-2'])
    expect(byMessage.get('msg-1')).toEqual(['tc-a1'])
    expect(byMessage.get('msg-2')).toEqual(['tc-a2'])
  })
})

// Resolved cards are the audit trail: they record what the agent proposed and
// what the researcher decided. They used to delete themselves a couple of
// seconds after the decision, so the transcript ended up showing an analysis
// with no evidence of anyone approving it. They must survive in state (and
// therefore in the persisted session).
describe('resolved proposals stay in the transcript', () => {
  beforeEach(() => {
    for (const k of Object.keys(proposals.value)) delete proposals.value[k]
  })

  it('keeps an accepted proposal, marked accepted', async () => {
    const { recordProposal, resolveProposal } = await import('../src/chat-session')
    const addToolResult = vi.fn()
    recordProposal(
      { toolCallId: 'tc-keep1', toolName: 'set_entry_event', input: { name: 'Sinusitis' } },
      { addToolResult }
    )
    resolveProposal('tc-keep1', 'accepted', { addToolResult })
    expect(proposals.value['tc-keep1']).toBeDefined()
    expect(proposals.value['tc-keep1'].status).toBe('accepted')
  })

  it('keeps a rejected proposal, marked rejected', async () => {
    const { recordProposal, resolveProposal } = await import('../src/chat-session')
    const addToolResult = vi.fn()
    recordProposal(
      { toolCallId: 'tc-keep2', toolName: 'save_cohort', input: { name: 'Sinusitis cohort' } },
      { addToolResult }
    )
    resolveProposal('tc-keep2', 'rejected', { addToolResult })
    expect(proposals.value['tc-keep2']).toBeDefined()
    expect(proposals.value['tc-keep2'].status).toBe('rejected')
  })
})

// A capability the panel does not know is client-side gets no proposal card, so
// its tool call is never resolved — the next message then dies with
// AI_MissingToolResultsError and the session is unrecoverable. That is how a
// whole recording was lost, so assert the two lists agree.
describe('every proposal capability is registered as client-side', () => {
  it('CLIENT_SIDE_TOOLS covers every tool proposalKind can map', () => {
    const mappable = [
      'add_criterion', 'add_criteria', 'set_entry_event', 'set_observation_window',
      'add_exit_criterion', 'set_censor_event', 'add_inclusion_rule', 'save_cohort',
      'create_standalone_concept_set', 'create_feature_analysis', 'create_characterization',
      'create_pathway', 'create_incidence_rate', 'update_concept_set',
      'update_feature_analysis', 'update_characterization', 'update_pathway',
      'update_incidence_rate', 'generate_analysis', 'add_demographic_criterion',
      'add_qualifying_criterion', 'set_event_limits', 'set_censor_window',
      'set_era_collapse', 'use_concept_set', 'remove_inclusion_rule', 'remove_entry_event',
      'set_cohort_expression',
      'edit_cohort_expression',
    ]
    for (const name of mappable) {
      expect(proposalKind(name, {}), `${name} has no kind`).toBeTruthy()
      expect(CLIENT_SIDE_TOOLS.has(name), `${name} is not in CLIENT_SIDE_TOOLS`).toBe(true)
    }
  })
})

describe('applyPendingPlanTemplates', () => {
  const build = (callId: string) => [{
    id: 'm1',
    role: 'assistant',
    parts: [{
      type: 'tool-select_plan_template',
      state: 'output-available',
      toolCallId: callId,
      output: {
        title: 'T',
        document: 'doc',
        steps: [
          { id: 'review-plan', label: 'Review', required: true },
          { id: 'find-existing', label: 'Find', required: true },
        ],
      },
    }],
  }] as unknown as UIMessage[]

  beforeEach(() => resetPlans())

  it('lets a plan tool see a plan chosen in the same turn', () => {
    const msgs = build('tc-a')
    expect(applyPlanToolCall('update_plan_step', { stepId: 'review-plan', status: 'done' }))
      .not.toEqual({ ok: true })
    applyPendingPlanTemplates(msgs)
    expect(applyPlanToolCall('update_plan_step', { stepId: 'review-plan', status: 'done' }))
      .toMatchObject({ ok: true })
  })

  it('applies a template once', () => {
    const msgs = build('tc-b')
    applyPendingPlanTemplates(msgs)
    applyPlanToolCall('update_plan_step', { stepId: 'review-plan', status: 'done' })
    applyPendingPlanTemplates(msgs)
    expect(activePlan.value?.steps[0].status).toBe('done')
  })
})
