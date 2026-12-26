<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { currentStudy } from './browser-tool-registry'
import { configureConversation } from './chat-session'
import ChatPanel from './ChatPanel.vue'
import type { AuthContext, MessageBus, Translator } from './main'

const props = defineProps<{
  name: string
  hostMode?: string
  chatEndpoint?: string
  authContext: AuthContext
  messageBus: MessageBus
  t?: Translator
  getToken?: () => Promise<string>
}>()

const t: Translator = props.t ?? ((_key: string, defaultValue?: string) => defaultValue ?? _key)

const generation = ref(0)
const study = ref(false)
const available = ref(true)
let enabled = true
let studyHost = false
function sync() {
  const scope = currentStudy()
  // Older study parcels use this path before the editor registry is ready.
  // Once a study is detected, losing its registry must never expose ATLAS.
  const legacyStudy = props.hostMode === undefined && props.chatEndpoint === '/trex/pythia/chat'
  studyHost ||= !!scope || (props.hostMode !== undefined && props.hostMode !== 'atlas') || legacyStudy
  study.value = !!scope
  available.value = !studyHost || (enabled && !!scope && props.authContext.isAuthenticated)
  if (!available.value) {
    configureConversation(null, undefined, true)
    return
  }
  const { user, isAuthenticated } = props.authContext
  const account = isAuthenticated && user
    ? user.id != null ? `id:${user.id}` : user.username ? `name:${user.username}` : null
    : null
  if (configureConversation(scope, props.chatEndpoint, false, studyHost ? undefined : account)) generation.value++
}
function permission(event: Event) {
  enabled = (event as CustomEvent).detail !== false
  sync()
}
watch(() => [props.chatEndpoint, props.authContext.isAuthenticated, props.authContext.user?.id, props.authContext.user?.username, props.hostMode], (next, old) => {
  if (studyHost && old && next[2] !== old[2]) configureConversation(null, undefined, true)
  sync()
}, { immediate: true, flush: 'sync' })
// The host owns its event namespace for the lifetime of the parcel.
const events = props.hostMode && props.hostMode !== 'atlas' ? props.hostMode : 'sibyl'
window.addEventListener(events + ':context', sync)
window.addEventListener(events + ':pythia-enabled', permission)
onBeforeUnmount(() => {
  window.removeEventListener(events + ':context', sync)
  window.removeEventListener(events + ':pythia-enabled', permission)
  configureConversation(null, undefined, true, null)
})
</script>

<template>
  <div class="cohort-agent-root">
    <ChatPanel
      v-if="available"
      :key="generation"
      :study="study"
      :auth-context="authContext"
      :message-bus="messageBus"
      :t="t"
      :get-token="getToken"
    />
    <p v-else role="status">Open an authorized study to use the study advisor.</p>
  </div>
</template>

<style scoped>
.cohort-agent-root {
  display: flex;
  flex-direction: column;
  height: 100%;
  width: 100%;
  font-family: var(--app-font-family, system-ui, -apple-system, BlinkMacSystemFont, sans-serif);
  background: var(--cohort-agent-bg, #ffffff);
  color: var(--cohort-agent-fg, #1f2937);
}
</style>
