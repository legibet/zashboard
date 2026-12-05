<template>
  <div
    class="border-base-content/10 bg-base-300 shrink-0 border-t px-2 pt-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))]"
    role="toolbar"
    :aria-label="t('terminalKeys')"
  >
    <div class="scrollbar-hidden flex items-center gap-1 overflow-x-auto">
      <template
        v-for="(item, index) in DEFAULT_KEYS"
        :key="index"
      >
        <span
          v-if="item.kind === 'divider'"
          class="bg-base-content/20 mx-0.5 h-5 w-px shrink-0"
          aria-hidden="true"
        />
        <button
          v-else-if="item.kind === 'modifier'"
          type="button"
          class="btn btn-xs h-8 min-w-9 shrink-0 font-mono text-xs"
          :class="modifierClass(modifiers[item.mod])"
          :aria-pressed="modifiers[item.mod] !== 'off'"
          @pointerdown.prevent
          @click="emit('modifier', item.mod)"
        >
          {{ item.label }}
        </button>
        <button
          v-else-if="item.kind === 'paste'"
          type="button"
          class="btn btn-ghost btn-xs bg-base-200/80 h-8 shrink-0 px-2.5 text-xs"
          @pointerdown.prevent
          @click="emit('paste')"
        >
          {{ t('paste') }}
        </button>
        <button
          v-else
          type="button"
          class="btn btn-ghost btn-xs bg-base-200/80 h-8 min-w-8 shrink-0 font-mono text-xs"
          @pointerdown.prevent
          @click="emit('key', item)"
        >
          {{ item.kind === 'text' ? item.char : item.label }}
        </button>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  DEFAULT_KEYS,
  type ModKey,
  type Modifiers,
  type ModState,
  type TerminalKey,
} from '@/helper/terminal-keys'
import { useI18n } from 'vue-i18n'

defineProps<{
  modifiers: Modifiers
}>()

const emit = defineEmits<{
  modifier: [mod: ModKey]
  key: [key: TerminalKey]
  paste: []
}>()

const { t } = useI18n()

const modifierClass = (state: ModState) => {
  switch (state) {
    case 'locked':
      return 'btn-primary underline decoration-2 underline-offset-2'
    case 'armed':
      return 'btn-primary btn-outline'
    case 'off':
      return 'btn-ghost bg-base-200/80'
  }
}
</script>
