import type { UIMessage } from 'ai'

// A missing parent leaves the proposal as a standalone card.
export function locateGroup(
  messages: ReadonlyArray<UIMessage>,
  toolCallId: string
): { groupId?: string; groupIndex?: number } {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m.role !== 'assistant' || !Array.isArray(m.parts)) continue
    let toolIndex = 0
    for (const part of m.parts) {
      const t = (part as { type?: string }).type
      if (typeof t !== 'string') continue
      if (!t.startsWith('tool-')) continue
      const cid = (part as { toolCallId?: string }).toolCallId
      if (cid === toolCallId) {
        return { groupId: m.id, groupIndex: toolIndex }
      }
      toolIndex += 1
    }
  }
  return {}
}
