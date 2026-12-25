import { expect, it } from 'vitest'
import { locateGroup } from '../src/locate-group'

it('counts only tools in the latest owning assistant message', () => {
  const parts = [
    { type: 'text', text: 'Hi' },
    { type: 'tool-input-available', toolCallId: 'first' },
    { type: 'tool-output-available', toolCallId: 'second' },
    { type: 'tool-save_cohort', toolCallId: 'last' },
  ]
  const messages = [
    { id: 'old', role: 'assistant', parts },
    { id: 'new', role: 'assistant', parts },
    { id: 'user', role: 'user', parts },
  ] as const
  expect(locateGroup(messages, 'first')).toEqual({ groupId: 'new', groupIndex: 0 })
  expect(locateGroup(messages, 'last')).toEqual({ groupId: 'new', groupIndex: 2 })
  expect(locateGroup(messages, 'missing')).toEqual({})
  expect(locateGroup([], 'first')).toEqual({})
})

it('ignores malformed parts and finds the very first message', () => {
  const messages = [{ id: 'first', role: 'assistant', parts: [{}, { type: 'tool-name', toolCallId: 'x' }] }]
  expect(locateGroup(messages, 'x')).toEqual({ groupId: 'first', groupIndex: 0 })
})
