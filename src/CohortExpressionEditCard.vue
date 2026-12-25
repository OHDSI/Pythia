<script setup lang="ts">
import ProposalProgress from './ProposalProgress.vue'
// Card for edit_cohort_expression: JSON Patch operations on the cohort open in
// the editor. The user approves the change, so the card shows the agent's
// summary and then each operation in words, with the values one click away.
import { computed, ref } from 'vue'
import type { ProposalState } from './types'

const props = defineProps<{ proposal: ProposalState }>()
defineEmits<{ accept: [id: string]; reject: [id: string] }>()

interface Operation { op?: string; path?: string; from?: string; value?: unknown }

const showValues = ref(false)

const operations = computed<Operation[]>(() => {
  let raw = (props.proposal.args as Record<string, unknown> | undefined)?.operations
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw) } catch { return [] }
  }
  return Array.isArray(raw) ? (raw as Operation[]) : []
})

const summary = computed(() => {
  const s = (props.proposal.args as Record<string, unknown> | undefined)?.summary
  return typeof s === 'string' ? s : ''
})

// "/PrimaryCriteria/CriteriaList/1/DrugExposure/Age" -> "PrimaryCriteria › CriteriaList #2 › DrugExposure › Age"
function where(path: string | undefined): string {
  if (!path) return 'the whole definition'
  const parts = path.slice(1).split('/').map(t => t.replace(/~1/g, '/').replace(/~0/g, '~'))
  const out: string[] = []
  for (const t of parts) {
    if (t === '-') out.push('end')
    else if (/^\d+$/.test(t) && out.length) out[out.length - 1] += ` #${Number(t) + 1}`
    else out.push(t)
  }
  return out.join(' › ')
}

const VERB: Record<string, string> = {
  add: 'Add to', remove: 'Remove', replace: 'Change', move: 'Move', copy: 'Copy', test: 'Check',
}

const lines = computed(() =>
  operations.value.map(o => {
    const verb = VERB[o.op ?? ''] ?? o.op ?? '?'
    if (o.op === 'move' || o.op === 'copy') return `${verb} ${where(o.from)} → ${where(o.path)}`
    return `${verb} ${where(o.path)}`
  }))

const valueText = (v: unknown) => (v === undefined ? '' : JSON.stringify(v, null, 2))
</script>

<template>
  <div
    class="proposal-card"
    :class="{ accepted: proposal.status === 'accepted' && !proposal.applyError, rejected: proposal.status === 'rejected' }"
  >
    <div class="card-header">
      <span class="badge">Edit cohort definition</span>
    </div>
    <p
      v-if="summary"
      class="summary"
    >
      {{ summary }}
    </p>
    <div
      v-if="!operations.length"
      class="value-line"
    >
      The change could not be read.
    </div>
    <ol
      v-else
      class="ops"
    >
      <li
        v-for="(line, i) in lines"
        :key="i"
      >
        {{ line }}
        <pre
          v-if="showValues && operations[i].value !== undefined"
          class="json"
        >{{ valueText(operations[i].value) }}</pre>
      </li>
    </ol>
    <button
      v-if="operations.some(o => o.value !== undefined)"
      type="button"
      class="json-toggle"
      @click="showValues = !showValues"
    >
      {{ showValues ? 'Hide' : 'Show' }} values
    </button>
    <div
      v-if="proposal.status === 'pending'"
      class="actions"
    >
      <button
        type="button"
        class="accept"
        @click="$emit('accept', proposal.id)"
      >
        Accept
      </button>
      <button
        type="button"
        class="reject"
        @click="$emit('reject', proposal.id)"
      >
        Reject
      </button>
    </div>
    <ProposalProgress
      v-else-if="proposal.status === 'applying' || proposal.applyError"
      :error="proposal.applyError"
    />
    <div
      v-else-if="proposal.status === 'accepted'"
      class="status-line"
    >
      Applied to the cohort in the editor
    </div>
    <div
      v-else
      class="status-line muted"
    >
      {{ proposal.status === 'dismissed' ? 'Dismissed — you replied instead' : 'Rejected' }}
    </div>
  </div>
</template>

<style scoped>
.proposal-card { border: 1px solid #e5e7eb; border-radius: 8px; padding: 8px 10px; margin: 6px 0; background: #ffffff; font-size: 0.8125rem; }
.proposal-card.accepted { border-color: #16a34a; background: #f0fdf4; }
.proposal-card.rejected { opacity: 0.55; }
.card-header { margin-bottom: 4px; }
.badge { display: inline-block; padding: 1px 6px; border-radius: 999px; background: #dbeafe; color: #1e40af; font-size: 0.6875rem; text-transform: uppercase; letter-spacing: 0.04em; }
.summary { margin: 4px 0 6px; color: #1f2937; }
.value-line { font-family: ui-monospace, SFMono-Regular, monospace; font-size: 0.8125rem; color: #1f2937; }
.ops { margin: 0; padding-left: 18px; color: #1f2937; overflow-wrap: anywhere; }
.ops li { margin: 1px 0; }
.json-toggle { margin-top: 6px; background: none; border: none; padding: 0; color: #2563eb; font-size: 0.75rem; cursor: pointer; }
.json { max-height: 160px; overflow: auto; background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 6px; padding: 6px; margin: 2px 0 4px; font-size: 0.6875rem; white-space: pre; }
.actions { display: flex; gap: 6px; margin-top: 8px; }
.actions button { flex: 1; padding: 4px 8px; border-radius: 6px; border: 1px solid transparent; font-size: 0.75rem; cursor: pointer; }
.actions .accept { background: #16a34a; color: white; }
.actions .reject { background: white; color: #6b7280; border-color: #d1d5db; }
.status-line { margin-top: 6px; font-size: 0.75rem; color: #16a34a; }
.status-line.muted { color: #9ca3af; }
.status-line.failed { color: #b91c1c; }
</style>
