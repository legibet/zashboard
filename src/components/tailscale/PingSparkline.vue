<template>
  <svg
    :viewBox="`0 0 ${VIEW_WIDTH} ${height}`"
    preserveAspectRatio="none"
    class="block w-full overflow-visible"
    :style="{ height: `${height}px` }"
    aria-hidden="true"
  >
    <template v-if="points">
      <polygon
        :points="points.fill"
        :fill="color"
        fill-opacity="0.15"
      />
      <polyline
        :points="points.line"
        fill="none"
        :stroke="color"
        stroke-width="1.75"
        stroke-linecap="round"
        stroke-linejoin="round"
        vector-effect="non-scaling-stroke"
      />
    </template>
  </svg>
</template>

<script setup lang="ts">
import { computed } from 'vue'

const VIEW_WIDTH = 300
const VERTICAL_PADDING = 4

const props = withDefaults(
  defineProps<{
    data: number[]
    height?: number
    color?: string
    capacity?: number
  }>(),
  {
    height: 56,
    color: 'currentColor',
    capacity: 30,
  },
)

const points = computed(() => {
  const cap = Math.max(1, props.capacity)
  const samples = props.data.slice(-cap).filter((value) => Number.isFinite(value))
  if (samples.length === 0) return null

  const min = Math.min(...samples)
  const max = Math.max(...samples)
  const usableHeight = Math.max(props.height - VERTICAL_PADDING * 2, 1)

  const toY = (value: number) => {
    if (max === min) return VERTICAL_PADDING + usableHeight / 2
    return VERTICAL_PADDING + usableHeight - ((value - min) / (max - min)) * usableHeight
  }

  const coords: string[] =
    samples.length === 1
      ? [`0,${toY(samples[0]).toFixed(2)}`, `${VIEW_WIDTH},${toY(samples[0]).toFixed(2)}`]
      : samples.map((value, index) => {
          const x = ((index / (samples.length - 1)) * VIEW_WIDTH).toFixed(2)
          const y = toY(value).toFixed(2)
          return `${x},${y}`
        })

  const line = coords.join(' ')
  const fill = `0,${props.height} ${line} ${VIEW_WIDTH},${props.height}`
  return { line, fill }
})
</script>
