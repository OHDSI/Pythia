<script setup lang="ts">
import { AtlasButton } from 'atlas3-ui'

defineProps<{ acceptLabel: string }>()
defineEmits<{ accept: []; reject: [] }>()
</script>

<template>
  <div class="actions">
    <AtlasButton
      class="accept"
      size="sm"
      tone="success"
      @click="$emit('accept')"
    >
      {{ acceptLabel }}
    </AtlasButton>
    <AtlasButton
      class="reject"
      size="sm"
      variant="secondary"
      tone="neutral"
      @click="$emit('reject')"
    >
      Reject
    </AtlasButton>
  </div>
</template>

<style scoped>
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}
.actions > .v-btn {
  flex: 1 0 auto;
  text-transform: none;
  letter-spacing: normal;
}
</style>
