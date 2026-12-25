import { expect, it, vi, afterEach } from 'vitest'
import { listBrowserTools, callBrowserTool } from '../src/browser-tool-registry'

afterEach(() => {
  delete window.__pythiaClientTools
})

it('enforces the inclusive descriptor limits and strips host-only fields', async () => {
  const valid = { name: 'a' + '0'.repeat(63), description: 'd'.repeat(2000), inputSchema: {} }
  const invalid = [
    { name: valid.name + 'x' },
    { name: '_first' },
    { name: 'X' },
    { name: 'a!' },
    { name: '1a' },
    { name: 42 },
    { description: '' },
    { description: valid.description + 'x' },
    { description: 1 },
    { inputSchema: null },
    { inputSchema: [] },
    { inputSchema: 'schema' },
  ].map((fields) => ({ ...valid, ...fields }))
  const call = vi.fn().mockResolvedValue({ content: [] })
  window.__pythiaClientTools = {
    version: 1,
    call,
    list: () => [null, {}, ...invalid, { ...valid, extra: true }],
  }
  expect(listBrowserTools()).toEqual([valid])
  await callBrowserTool(valid.name, ['wrong'])
  expect(call).toHaveBeenCalledWith(valid.name, {})
  call.mockResolvedValue(null)
  await expect(callBrowserTool(valid.name, null)).rejects.toThrow('invalid result')
  window.__pythiaClientTools.version = 2
  expect(listBrowserTools()).toEqual([])
})
