import policy from '../mcp/src/capabilities.json' with { type: 'json' }

export const CLIENT_SIDE_TOOLS = new Set(policy.proposals.tools)
