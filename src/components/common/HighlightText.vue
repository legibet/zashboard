<template>
  <template
    v-for="(part, index) in parts"
    :key="index"
  >
    <mark
      v-if="part.matched"
      class="rounded-xs bg-yellow-300 text-black"
      :style="part.matchStyle"
    >
      {{ part.text }}
    </mark>
    <span
      v-else-if="part.style"
      :style="part.style"
    >
      {{ part.text }}
    </span>
    <template v-else>{{ part.text }}</template>
  </template>
</template>

<script setup lang="ts">
import { parseAnsiText } from '@/helper/ansi'
import { getSearchMatchRanges, getSearchTextParts } from '@/helper/search'
import { themeColorScheme } from '@/helper/theme'
import type { CSSProperties } from 'vue'
import { computed } from 'vue'

type HighlightTextPart = {
  text: string
  matched: boolean
  style?: CSSProperties
  matchStyle?: CSSProperties
}

const props = withDefaults(
  defineProps<{
    text: string
    filter: string
    ansi?: boolean
  }>(),
  {
    ansi: false,
  },
)

const matchTypographyStyle = (style?: CSSProperties): CSSProperties | undefined => {
  if (!style) return undefined
  const out: CSSProperties = {}
  if (style.fontWeight) out.fontWeight = style.fontWeight
  if (style.fontStyle) out.fontStyle = style.fontStyle
  if (style.textDecoration) out.textDecoration = style.textDecoration
  return Object.keys(out).length ? out : undefined
}

const parts = computed<HighlightTextPart[]>(() => {
  if (!props.ansi) return getSearchTextParts(props.text, props.filter)

  const segments = parseAnsiText(props.text, themeColorScheme.value)
  const plainText = segments.map((segment) => segment.text).join('')
  const matchRanges = getSearchMatchRanges(plainText, props.filter)

  if (!matchRanges.length) {
    return segments.map((segment) => ({
      text: segment.text,
      matched: false,
      style: segment.style,
    }))
  }

  const result: HighlightTextPart[] = []
  let rangeIndex = 0
  let offset = 0

  for (const segment of segments) {
    const segStart = offset
    const segEnd = segStart + segment.text.length
    offset = segEnd

    if (!segment.text) continue

    while (rangeIndex < matchRanges.length && matchRanges[rangeIndex][1] <= segStart) {
      rangeIndex++
    }

    let cursor = segStart
    let idx = rangeIndex

    while (idx < matchRanges.length && matchRanges[idx][0] < segEnd) {
      const [matchStart, matchEnd] = matchRanges[idx]
      const overlapStart = Math.max(segStart, matchStart)
      const overlapEnd = Math.min(segEnd, matchEnd)

      if (overlapStart > cursor) {
        result.push({
          text: segment.text.slice(cursor - segStart, overlapStart - segStart),
          matched: false,
          style: segment.style,
        })
      }

      if (overlapEnd > overlapStart) {
        result.push({
          text: segment.text.slice(overlapStart - segStart, overlapEnd - segStart),
          matched: true,
          matchStyle: matchTypographyStyle(segment.style),
        })
      }

      cursor = overlapEnd
      if (matchEnd <= segEnd) {
        idx++
      } else {
        break
      }
    }

    if (cursor < segEnd) {
      result.push({
        text: segment.text.slice(cursor - segStart),
        matched: false,
        style: segment.style,
      })
    }

    rangeIndex = idx
  }

  return result
})
</script>
