import { ref } from 'vue'
import type { ShellContext } from './shell-bridge'
import {
  applyingProposal, captureProposalContext, clearAutoSendSuppression,
  isAutoSendArmed, sessionRouteContext, sessionSourceKey,
} from './chat-session'

export function useTurn(context: () => Promise<ShellContext>, streaming: () => boolean) {
  const preparing = ref(false)
  const sendNotice = ref('')
  let draftVersion = 0

  function invalidate() {
    draftVersion++
    preparing.value = false
    sendNotice.value = ''
    clearAutoSendSuppression()
  }

  async function run(send: () => void, dismiss?: () => Promise<unknown>, valid = () => true) {
    if (preparing.value) return
    const version = draftVersion
    preparing.value = true
    sendNotice.value = ''
    try {
      if (await waitForSendSlot(version) && version === draftVersion) {
        const ctx = await context()
        if (!await waitForSendSlot(version) || version !== draftVersion || !valid()) return
        if (dismiss) {
          await dismiss()
          if (!await waitForSendSlot(version) || version !== draftVersion || !valid()) return
        }
        captureProposalContext(ctx)
        sessionSourceKey.value = ctx.sourceKey
        sessionRouteContext.value = ctx.routeContext ?? null
        send()
      }
    } finally {
      if (version === draftVersion) {
        clearAutoSendSuppression()
        preparing.value = false
      }
    }
  }

  async function waitForSendSlot(version: number) {
    const deadline = Date.now() + 30000
    while (streaming() || isAutoSendArmed() || applyingProposal.value) {
      if (version !== draftVersion) return false
      if (Date.now() >= deadline) {
        sendNotice.value = 'Still waiting for the previous request. Please try again when it finishes.'
        return false
      }
      await new Promise(r => setTimeout(r, 100))
    }
    return version === draftVersion
  }

  return { run, invalidate, preparing, sendNotice, version: () => draftVersion }
}
