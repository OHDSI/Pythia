<script setup lang="ts">
import ProposalProgress from './ProposalProgress.vue'
// Card for set_cohort_expression: the agent replaces the whole cohort with a
// Circe definition. The user approves the design, so the card spells it out:
// the agent's own summary, then an outline read from the definition itself
// (entry events, rules, exit, event limit), with the JSON one click away.
import { computed, ref } from 'vue'
import type { ProposalState } from './types'

const props = defineProps<{ proposal: ProposalState }>()
defineEmits<{ accept: [id: string]; reject: [id: string] }>()

type Json = Record<string, any>
const showJson = ref(false)

const expression = computed<Json | null>(() => {
  const raw = (props.proposal.args as Json)?.expression
  if (raw && typeof raw === 'object') return raw as Json
  if (typeof raw === 'string') {
    try { return JSON.parse(raw) as Json } catch { return null }
  }
  return null
})

const summary = computed(() => {
  const s = (props.proposal.args as Json)?.summary
  return typeof s === 'string' ? s : ''
})

const setName = (id: unknown) =>
  (expression.value?.ConceptSets as Json[] | undefined)?.find(c => c.id === id)?.name?.trim() ?? `concept set ${String(id)}`

const OPS: Record<string, string> = { gt: '>', gte: '≥', lt: '<', lte: '≤', eq: '=' }
const ageText = (a: Json | undefined) =>
  !a ? '' : a.Op === 'bt' ? ` · age ${a.Value}–${a.Extent}` : ` · age ${OPS[a.Op] ?? a.Op} ${a.Value}`

const entries = computed(() =>
  ((expression.value?.PrimaryCriteria?.CriteriaList as Json[] | undefined) ?? []).map(c => {
    const [domain, body] = Object.entries(c)[0] ?? ['?', {}]
    const b = (body ?? {}) as Json
    const label = domain.replace(/Occurrence|Exposure$/, '').replace(/([a-z])([A-Z])/g, '$1 $2')
    return `${label}: ${setName(b.CodesetId)}${b.First ? ' (first ever)' : ''}${ageText(b.Age)}`
  }))

const rules = computed(() =>
  ((expression.value?.InclusionRules as Json[] | undefined) ?? []).map(r => String(r.name ?? 'Unnamed rule')))

const exit = computed(() => {
  const e = expression.value?.EndStrategy as Json | null | undefined
  if (e?.DateOffset) return `${e.DateOffset.Offset} days after ${e.DateOffset.DateField === 'EndDate' ? 'event end' : 'event start'}`
  if (e?.CustomEra) return `end of continuous exposure to ${setName(e.CustomEra.DrugCodesetId)} (gaps ≤ ${e.CustomEra.GapDays} days)`
  return 'end of observation period'
})

const limit = computed(() => {
  const x = expression.value
  const first = (k: string) => (x?.[k] as Json | undefined)?.Type === 'First'
  return x?.PrimaryCriteria?.PrimaryCriteriaLimit?.Type === 'First' || first('ExpressionLimit')
    ? 'one episode per person'
    : 'every qualifying event'
})

const json = computed(() => JSON.stringify(expression.value, null, 2))
</script>

<template>
  <div
    class="proposal-card"
    :class="{ accepted: proposal.status === 'accepted' && !proposal.applyError, rejected: proposal.status === 'rejected' }"
  >
    <div class="card-header">
      <span class="badge">Full cohort definition</span>
    </div>
    <p
      v-if="summary"
      class="summary"
    >
      {{ summary }}
    </p>
    <div
      v-if="!expression"
      class="value-line"
    >
      The definition could not be read.
    </div>
    <dl
      v-else
      class="outline"
    >
      <dt>Entry (any of)</dt>
      <dd>
        <div
          v-for="(e, i) in entries"
          :key="i"
        >
          {{ e }}
        </div>
      </dd>
      <template v-if="rules.length">
        <dt>Rules</dt>
        <dd>
          <div
            v-for="(r, i) in rules"
            :key="i"
          >
            {{ r }}
          </div>
        </dd>
      </template>
      <dt>Counts</dt>
      <dd>{{ limit }}</dd>
      <dt>Exit</dt>
      <dd>{{ exit }}</dd>
    </dl>
    <button
      v-if="expression"
      type="button"
      class="json-toggle"
      @click="showJson = !showJson"
    >
      {{ showJson ? 'Hide' : 'Show' }} JSON
    </button>
    <pre
      v-if="showJson"
      class="json"
    >{{ json }}</pre>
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
      Applied — replaces the cohort in the editor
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
.outline { display: grid; grid-template-columns: max-content 1fr; gap: 2px 8px; margin: 0; }
.outline dt { color: #6b7280; font-size: 0.75rem; }
.outline dd { margin: 0; color: #1f2937; overflow-wrap: anywhere; }
.json-toggle { margin-top: 6px; background: none; border: none; padding: 0; color: #2563eb; font-size: 0.75rem; cursor: pointer; }
.json { max-height: 240px; overflow: auto; background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 6px; padding: 6px; font-size: 0.6875rem; white-space: pre; }
.actions { display: flex; gap: 6px; margin-top: 8px; }
.actions button { flex: 1; padding: 4px 8px; border-radius: 6px; border: 1px solid transparent; font-size: 0.75rem; cursor: pointer; }
.actions .accept { background: #16a34a; color: white; }
.actions .reject { background: white; color: #6b7280; border-color: #d1d5db; }
.status-line { margin-top: 6px; font-size: 0.75rem; color: #16a34a; }
.status-line.muted { color: #9ca3af; }
.status-line.failed { color: #b91c1c; }
</style>
