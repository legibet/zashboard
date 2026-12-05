<template>
  <div class="inline-block rounded-xl bg-white p-2.5 shadow-sm">
    <svg
      v-if="qr.size > 0"
      :viewBox="`0 0 ${qr.size} ${qr.size}`"
      class="block h-44 w-44"
      role="img"
      aria-label="QR Code"
    >
      <path
        :d="qr.path"
        fill="#000"
        shape-rendering="crispEdges"
      />
    </svg>
  </div>
</template>

<script setup lang="ts">
import { encode } from 'uqr'
import { computed } from 'vue'

const props = defineProps<{
  value: string
}>()

const qr = computed(() => {
  if (!props.value) {
    return { size: 0, path: '' }
  }

  const { size, data } = encode(props.value, { border: 2 })
  const commands: string[] = []

  for (let y = 0; y < size; y++) {
    const row = data[y]
    if (!row) continue
    let x = 0
    while (x < size) {
      if (!row[x]) {
        x += 1
        continue
      }
      const start = x
      while (x < size && row[x]) {
        x += 1
      }
      const width = x - start
      commands.push(`M${start} ${y}h${width}v1h-${width}z`)
    }
  }

  return { size, path: commands.join('') }
})
</script>
