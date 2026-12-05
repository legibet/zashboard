<template>
  <DialogWrapper
    v-if="mounted"
    v-model="isOpen"
    :title="$t('deprecatedWarning')"
  >
    <div
      v-if="current"
      class="flex flex-col gap-3 text-sm"
    >
      <p class="leading-relaxed break-words">{{ current.message }}</p>
      <p
        v-if="current.description"
        class="text-base-content/70 leading-relaxed break-words"
      >
        {{ current.description }}
      </p>
      <div
        v-if="current.deprecatedVersion || current.scheduledVersion"
        class="text-base-content/60 flex flex-wrap gap-3 text-xs"
      >
        <span v-if="current.deprecatedVersion">
          {{ $t('deprecatedIn', { version: current.deprecatedVersion }) }}
        </span>
        <span v-if="current.scheduledVersion">
          {{ $t('removedIn', { version: current.scheduledVersion }) }}
        </span>
      </div>
      <div class="flex flex-wrap items-center gap-2 pt-2">
        <button
          type="button"
          class="btn btn-ghost btn-sm text-base-content/60 mr-auto"
          @click="dismissAllDeprecatedWarnings(true)"
        >
          {{ $t('ignoreDeprecatedWarnings') }}
        </button>
        <a
          v-if="isHttpUrl(current.migrationLink)"
          :href="current.migrationLink"
          target="_blank"
          rel="noopener noreferrer"
          class="btn btn-sm"
          @click="dismissDeprecatedWarning(0)"
        >
          {{ $t('documentation') }}
        </a>
        <button
          type="button"
          class="btn btn-primary btn-sm"
          @click="dismissDeprecatedWarning(0)"
        >
          {{ remaining > 1 ? $t('nextWarning', { count: remaining - 1 }) : $t('confirm') }}
        </button>
      </div>
    </div>
  </DialogWrapper>
</template>

<script setup lang="ts">
import {
  deprecatedWarnings,
  dismissAllDeprecatedWarnings,
  dismissDeprecatedWarning,
} from '@/assembly/singbox'
import DialogWrapper from '@/components/common/DialogWrapper.vue'
import { computed, onMounted, ref } from 'vue'

const mounted = ref(false)
onMounted(() => {
  mounted.value = true
})

const current = computed(() => deprecatedWarnings.value[0])
const remaining = computed(() => deprecatedWarnings.value.length)

const isOpen = computed({
  get: () => deprecatedWarnings.value.length > 0,
  set: (value: boolean) => {
    if (!value) dismissAllDeprecatedWarnings(false)
  },
})

const isHttpUrl = (value: string) => /^https?:\/\//i.test(value)
</script>
