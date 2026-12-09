<template>
  <div
    class="h-full overflow-x-hidden overflow-y-auto"
    :style="padding"
  >
    <div class="mx-auto flex w-full max-w-4xl flex-col gap-3 p-3 sm:p-4">
      <div
        v-if="endpointOptions.length > 1"
        class="flex items-center justify-between gap-2"
      >
        <SegmentedControl
          :model-value="endpoint?.endpointTag ?? ''"
          :options="endpointOptions"
          @update:model-value="selectedTag = $event"
        />
      </div>

      <!-- Remount per backend session so dialogs, streams and terminals never outlive it. -->
      <TailscaleEndpointView
        v-if="endpoint"
        :key="tailscaleSessionId"
        :endpoint="endpoint"
      />

      <div
        v-else-if="!tailscaleStatusLoaded"
        class="flex items-center justify-center py-12"
      >
        <span class="loading loading-spinner loading-md" />
      </div>

      <div
        v-else
        class="text-base-content/50 py-12 text-center text-sm"
      >
        {{ $t('noData') }}
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  tailscaleEndpoints,
  tailscaleSessionId,
  tailscaleStatusLoaded,
} from '@/assembly/singbox-tailscale'
import SegmentedControl, { type SegmentOption } from '@/components/common/SegmentedControl.vue'
import TailscaleEndpointView from '@/components/tailscale/TailscaleEndpointView.vue'
import { usePaddingForViews } from '@/composables/use-padding-for-views'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
const { padding } = usePaddingForViews({
  offsetTop: 0,
  offsetBottom: 8,
})

const selectedTag = ref('')

const endpointOptions = computed<SegmentOption[]>(() =>
  tailscaleEndpoints.value.map((ep) => ({
    value: ep.endpointTag,
    label: ep.endpointTag || t('tailscale'),
  })),
)

const endpoint = computed(
  () =>
    tailscaleEndpoints.value.find((ep) => ep.endpointTag === selectedTag.value) ??
    tailscaleEndpoints.value[0],
)
</script>
