<script setup lang="ts">
import ProposalActions from './ProposalActions.vue'
import ProposalProgress from './ProposalProgress.vue'
import { computed } from 'vue'
import type { ProposalState } from './types'

const props = defineProps<{ proposal: ProposalState }>()
defineEmits<{ accept: [id: string]; reject: [id: string] }>()

const args = computed(() => props.proposal.args)

const designPreview = computed(() => {
  const d = args.value.design
  if (typeof d === 'string') return d.length > 80 ? d.slice(0, 77) + '…' : d
  if (d && typeof d === 'object') return JSON.stringify(d).slice(0, 80) + '…'
  return null
})
</script>

<template>
  <div
    class="proposal-card"
    :class="{ accepted: proposal.status === 'accepted' && !proposal.applyError, rejected: proposal.status === 'rejected' }"
  >
    <div class="card-header">
      <span class="badge">Feature analysis</span>
      <span class="type">{{ args.type }}</span>
    </div>
    <div class="set-name">
      {{ args.name ?? 'Unnamed feature analysis' }}
    </div>
    <div
      v-if="args.description"
      class="description"
    >
      {{ args.description }}
    </div>
    <dl
      v-if="args.domain || args.statType || designPreview"
      class="meta"
    >
      <template v-if="args.domain">
        <dt>Domain</dt><dd>{{ args.domain }}</dd>
      </template>
      <template v-if="args.statType">
        <dt>Stat</dt><dd>{{ args.statType }}</dd>
      </template>
      <template v-if="designPreview">
        <dt>Design</dt><dd class="mono">
          {{ designPreview }}
        </dd>
      </template>
    </dl>
    <ProposalActions
      v-if="proposal.status === 'pending'"
      accept-label="Create &amp; open"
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
      Feature analysis created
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
.card-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 4px; }
.badge { display: inline-block; padding: 1px 6px; border-radius: 999px; background: #ffedd5; color: #9a3412; font-size: 0.6875rem; text-transform: uppercase; letter-spacing: 0.04em; }
.type { font-size: 0.6875rem; color: #6b7280; }
.set-name { font-weight: 600; color: #111827; }
.description { font-size: 0.75rem; color: #4b5563; margin-top: 2px; }
.meta { display: grid; grid-template-columns: max-content 1fr; gap: 2px 8px; margin: 4px 0 0; font-size: 0.6875rem; color: #4b5563; }
.meta dt { color: #6b7280; }
.meta dd { margin: 0; }
.mono { font-family: ui-monospace, SFMono-Regular, monospace; }
.status-line { margin-top: 6px; font-size: 0.75rem; color: #16a34a; }
.status-line.muted { color: #9ca3af; }
</style>
