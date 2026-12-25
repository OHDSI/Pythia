<script setup lang="ts">
defineProps<{ error?: string }>()
</script>

<template>
  <div v-if="error" class="status-line failed" role="alert">
    ATLAS could not apply this: {{ error }}
  </div>
  <div v-else role="status">Applying…</div>
</template>

<style scoped>
.status-line.failed { color: #b91c1c; }
</style>
