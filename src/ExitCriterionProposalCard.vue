<script setup lang="ts">
import ProposalActions from './ProposalActions.vue'
import ProposalProgress from './ProposalProgress.vue'
import { computed } from 'vue'
import type { ProposalState } from './types'

const props = defineProps<{ proposal: ProposalState }>()
defineEmits<{ accept: [id: string]; reject: [id: string] }>()

const args = computed(() => props.proposal.args)

const strategyLabel = computed(() => {
  switch (args.value.strategy) {
    case 'end_of_observation': return 'End of continuous observation'
    case 'fixed_duration': return `Fixed duration (${args.value.offset ?? 0} days)`
    case 'continuous_drug': return 'Continuous drug exposure'
    case 'custom_event': return 'Custom event'
    default: return args.value.strategy ?? 'Unknown'
  }
})
</script>

<template>
  <div
    class="proposal-card"
    :class="{ accepted: proposal.status === 'accepted' && !proposal.applyError, rejected: proposal.status === 'rejected' }"
  >
    <div class="card-header">
      <span class="badge">Exit criterion</span>
    </div>
    <div class="value-line">
      {{ strategyLabel }}
    </div>
    <div
      v-if="args.concept?.conceptName"
      class="hint"
    >
      Trigger: {{ args.concept.conceptName }}
    </div>
    <ProposalActions
      v-if="proposal.status === 'pending'"
      accept-label="Accept"
      @accept="$emit('accept', proposal.id)"
      @reject="$emit('reject', proposal.id)"
    />
    <ProposalProgress
      v-else-if="proposal.status === 'applying' || proposal.applyError"
      :error="proposal.applyError"
    />
    <div
      v-else-if="proposal.status === 'accepted'"
      class="status-line"
    >
      Applied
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
.badge { display: inline-block; padding: 1px 6px; border-radius: 999px; background: #fde68a; color: #92400e; font-size: 0.6875rem; text-transform: uppercase; letter-spacing: 0.04em; }
.value-line { font-weight: 600; color: #111827; }
.hint { font-size: 0.6875rem; color: #6b7280; margin-top: 2px; }
.status-line { margin-top: 6px; font-size: 0.75rem; color: #16a34a; }
.status-line.muted { color: #9ca3af; }
</style>
