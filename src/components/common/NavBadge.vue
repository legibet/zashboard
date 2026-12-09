<template>
  <span
    v-if="badge === 'alert'"
    class="bg-warning size-2 shrink-0 rounded-full"
  />
  <span
    v-else-if="badge"
    class="bg-primary text-primary-content flex h-3.5 min-w-3.5 shrink-0 items-center justify-center rounded-full px-1 text-[9px] font-medium tabular-nums"
  >
    {{ badge > 99 ? '99+' : badge }}
  </span>
</template>

<script setup lang="ts">
defineProps<{
  badge?: number | 'alert' | null
}>()
</script>
