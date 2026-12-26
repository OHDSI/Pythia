import { test, expect, vi } from 'vitest'
import { toRaw } from 'vue'
import { recordProposal, acceptProposal, proposals, setHostBridge } from '../src/chat-session'
import { cases, expression } from './library.mjs'

test('approval sends every definition intact to the host', async () => {
  for (const row of cases) {
    const deps = { addToolResult: vi.fn() }
    const request = vi.fn().mockResolvedValue({ applied: true })
    setHostBridge({ bus: { request, send: vi.fn(), subscribe: vi.fn() }, applyProposal: vi.fn() })
    proposals.value = {}
    const toolCallId = String(row.id)
    const toolName = 'set_cohort_expression'
    recordProposal({ toolCallId, toolName, input: { expression: expression(row) } }, deps)
    await acceptProposal(toolCallId, deps)
    const [channel, payload] = request.mock.calls[0]
    expect([channel, payload.name]).toEqual(['capability.apply', toolName])
    expect(toRaw(payload.args).expression, toolCallId).toEqual(expression(row))
    expect(deps.addToolResult.mock.calls[0][0].output.decision).toBe('accepted')
  }
})
