<script setup lang="ts">
import { AtlasButton } from 'atlas3-ui'
import { computed, ref } from 'vue'
import type { Component } from 'vue'
import type { ProposalState } from './types'

const props = defineProps<{
  groupId: string
  items: ProposalState[]
  cardComponentFor: (toolName: string) => Component
}>()

const emit = defineEmits<{
  acceptAll: [groupId: string]
  rejectAll: [groupId: string]
  acceptOne: [proposalId: string]
  rejectOne: [proposalId: string]
}>()

const expanded = ref(true)

const total = computed(() => props.items.length)
const pending = computed(() => props.items.filter(p => p.status === 'pending').length)
const accepted = computed(() => props.items.filter(p => p.status === 'accepted' && !p.applyError).length)
const rejected = computed(() => props.items.filter(p => p.status === 'rejected').length)
const allResolved = computed(() => pending.value === 0)

function toggle() {
  expanded.value = !expanded.value
}

function onAcceptAll() {
  emit('acceptAll', props.groupId)
}

function onRejectAll() {
  emit('rejectAll', props.groupId)
}
</script>

<template>
  <div
    class="proposal-group"
    :class="{ resolved: allResolved }"
  >
    <button
      type="button"
      class="group-header"
      :aria-expanded="expanded"
      @click="toggle"
    >
      <span
        class="caret"
        :class="{ expanded }"
        aria-hidden="true"
      >▸</span>
      <span class="title">
        {{ total }} proposals
      </span>
      <span class="counts">
        <span
          v-if="accepted > 0"
          class="chip ok"
        >{{ accepted }}✓</span>
        <span
          v-if="rejected > 0"
          class="chip rej"
        >{{ rejected }}✕</span>
        <span
          v-if="pending > 0"
          class="chip pending"
        >{{ pending }} pending</span>
      </span>
    </button>
    <div
      v-if="!allResolved"
      class="batch-actions"
    >
      <AtlasButton
        size="sm"
        class="accept-all"
        @click="onAcceptAll"
      >Accept all</AtlasButton>
      <AtlasButton
        size="sm"
        variant="secondary"
        tone="neutral"
        class="reject-all"
        @click="onRejectAll"
      >Reject all</AtlasButton>
    </div>
    <div
      v-show="expanded"
      class="group-body"
    >
      <component
        :is="cardComponentFor(item.toolName)"
        v-for="item in items"
        :key="item.id"
        :proposal="item"
        @accept="(id: string) => emit('acceptOne', id)"
        @reject="(id: string) => emit('rejectOne', id)"
      />
    </div>
  </div>
</template>

<style scoped>
.proposal-group {
  border: 1px solid #d1d5db;
  border-radius: 10px;
  margin: 8px 0;
  background: #f9fafb;
  overflow: hidden;
}
.proposal-group.resolved { opacity: 0.85; }
.group-header {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 8px 10px;
  background: transparent;
  border: 0;
  border-bottom: 1px solid #e5e7eb;
  cursor: pointer;
  text-align: left;
  font: inherit;
}
.group-header:hover { background: #f3f4f6; }
.caret {
  display: inline-block;
  white-space: nowrap;
  font-size: 0.85rem;
  width: 12px;
  transition: transform 120ms ease;
  color: #6b7280;
}
.caret.expanded { transform: rotate(90deg); }
.title { flex: 1 1 auto; font-weight: 600; font-size: 0.8125rem; color: #111827; }
.counts { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 4px; }
.chip {
  display: inline-block;
  white-space: nowrap;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 0.6875rem;
  font-weight: 500;
}
.chip.ok { background: #dcfce7; color: #166534; }
.chip.rej { background: #fee2e2; color: #991b1b; }
.chip.pending { background: #e0e7ff; color: #3730a3; }
.batch-actions { display: flex; flex-wrap: wrap; gap: 6px; padding: 8px 10px 0; }
.batch-actions > .v-btn { flex: 1 0 auto; text-transform: none; letter-spacing: normal; }
.group-body { padding: 4px 10px 8px; }
</style>
