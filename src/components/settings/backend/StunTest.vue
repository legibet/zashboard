<template>
  <div class="flex w-full flex-col gap-3">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="setting-item-label">{{ $t('stunTest') }} · {{ $t('natTypeDetection') }}</div>
      <button
        v-if="!stunRunning"
        type="button"
        class="btn btn-primary btn-sm"
        @click="startStunTest"
      >
        {{ $t('startTest') }}
      </button>
      <button
        v-else
        type="button"
        class="btn btn-sm"
        @click="cancelStunTest"
      >
        {{ $t('cancelTest') }}
      </button>
    </div>

    <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
      <div class="flex flex-col gap-1">
        <span class="text-base-content/60 text-xs">{{ $t('serverField') }}</span>
        <TextInput
          v-model="stunServer"
          class="w-full"
          :clearable="true"
          :disabled="stunRunning"
          :menus="STUN_PRESET_SERVERS"
        />
      </div>

      <div class="flex flex-col gap-1">
        <span class="text-base-content/60 text-xs">{{ $t('outbound') }}</span>
        <SelectInput
          v-model="stunOutbound"
          class="select-sm w-full"
          :disabled="stunRunning"
          :options="outboundOptions"
        />
      </div>
    </div>

    <div
      v-if="stunError"
      class="text-error text-xs break-all"
    >
      {{ stunError }}
    </div>

    <div
      v-if="stunResult?.externalAddr"
      class="bg-base-200/40 divide-base-content/10 divide-y rounded-xl px-3"
    >
      <div class="flex items-center justify-between gap-3 py-2 text-sm">
        <span class="text-base-content/60">{{ $t('externalAddress') }}</span>
        <span class="text-right font-mono break-all">{{ stunResult.externalAddr }}</span>
      </div>

      <div class="flex items-center justify-between gap-3 py-2 text-sm">
        <span class="text-base-content/60">{{ $t('latency') }}</span>
        <span class="tabular-nums">
          {{ stunResult.latencyMs > 0 ? `${stunResult.latencyMs} ms` : '-' }}
        </span>
      </div>

      <div
        v-if="stunResult.isFinal && !stunResult.natTypeSupported"
        class="flex items-center justify-between gap-3 py-2 text-sm"
      >
        <span class="text-base-content/60">{{ $t('natTypeDetection') }}</span>
        <span class="text-base-content/70">{{ $t('notSupportedByServer') }}</span>
      </div>

      <template v-else>
        <div class="flex items-center justify-between gap-3 py-2 text-sm">
          <span class="text-base-content/60">{{ $t('natMapping') }}</span>
          <span
            v-if="stunResult.natMapping > 0"
            class="badge badge-sm"
            :class="TONE_CLASS[natMapping.tone]"
          >
            {{ natMapping.label }}
          </span>
          <span
            v-else-if="stunRunning"
            class="loading loading-spinner loading-xs"
          />
          <span v-else>-</span>
        </div>

        <div class="flex items-center justify-between gap-3 py-2 text-sm">
          <span class="text-base-content/60">{{ $t('natFiltering') }}</span>
          <span
            v-if="stunResult.natFiltering > 0"
            class="badge badge-sm"
            :class="TONE_CLASS[natFiltering.tone]"
          >
            {{ natFiltering.label }}
          </span>
          <span
            v-else-if="stunRunning"
            class="loading loading-spinner loading-xs"
          />
          <span v-else>-</span>
        </div>
      </template>
    </div>

    <div
      v-else-if="stunRunning"
      class="text-base-content/70 flex items-center gap-2 text-xs"
    >
      <span class="loading loading-spinner loading-xs" />
      <span>{{ $t('connecting') }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { outboundTags } from '@/assembly/singbox'
import {
  STUN_PRESET_SERVERS,
  cancelStunTest,
  natFilteringInfo,
  natMappingInfo,
  startStunTest,
  stunError,
  stunOutbound,
  stunResult,
  stunRunning,
  stunServer,
  type DiagnosticTone,
} from '@/assembly/singbox-diagnostics'
import SelectInput, { type SelectOption } from '@/components/common/SelectInput.vue'
import TextInput from '@/components/common/TextInput.vue'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

const TONE_CLASS: Record<DiagnosticTone, string> = {
  good: 'badge-success',
  medium: 'badge-warning',
  bad: 'badge-error',
  neutral: 'badge-ghost',
}

const outboundOptions = computed<SelectOption<string>[]>(() => [
  { value: '', label: t('default') },
  ...outboundTags.value.map((value) => ({ value, label: value })),
])

const natMapping = computed(() => natMappingInfo(stunResult.value?.natMapping ?? 0))
const natFiltering = computed(() => natFilteringInfo(stunResult.value?.natFiltering ?? 0))
</script>
