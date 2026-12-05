<template>
  <div class="flex w-full flex-col gap-3">
    <template v-if="mode === 'networkQuality'">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="setting-item-label">{{ $t('networkQuality') }}</div>
        <button
          v-if="!nqRunning"
          type="button"
          class="btn btn-primary btn-sm"
          @click="startNetworkQualityTest"
        >
          {{ $t('startTest') }}
        </button>
        <button
          v-else
          type="button"
          class="btn btn-sm"
          @click="cancelNetworkQualityTest"
        >
          {{ $t('cancelTest') }}
        </button>
      </div>

      <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div class="flex flex-col gap-1 sm:col-span-2">
          <span class="text-base-content/60 text-xs">{{ $t('configURL') }}</span>
          <TextInput
            v-model="nqConfigURL"
            class="w-full"
            :clearable="true"
            :disabled="nqRunning"
            :menus="[NETWORK_QUALITY_DEFAULT_URL]"
          />
        </div>

        <div class="flex flex-col gap-1">
          <span class="text-base-content/60 text-xs">{{ $t('outbound') }}</span>
          <SelectInput
            v-model="nqOutbound"
            class="select-sm w-full"
            :disabled="nqRunning"
            :options="outboundOptions"
          />
        </div>

        <div class="flex flex-col gap-1">
          <span class="text-base-content/60 text-xs">{{ $t('maxRuntime') }}</span>
          <SelectInput
            v-model="nqMaxRuntime"
            class="select-sm w-full"
            :disabled="nqRunning"
            :options="runtimeOptions"
          />
        </div>

        <label
          class="flex cursor-pointer items-center justify-between rounded-lg px-1 py-1 text-xs"
        >
          <span>{{ $t('serial') }}</span>
          <input
            v-model="nqSerial"
            type="checkbox"
            class="toggle toggle-sm"
            :disabled="nqRunning"
          />
        </label>

        <label
          class="flex cursor-pointer items-center justify-between rounded-lg px-1 py-1 text-xs"
        >
          <span>{{ $t('http3') }}</span>
          <input
            v-model="nqHttp3"
            type="checkbox"
            class="toggle toggle-sm"
            :disabled="nqRunning"
          />
        </label>
      </div>

      <div
        v-if="nqError"
        class="text-error text-xs break-all"
      >
        {{ nqError }}
      </div>

      <div
        v-if="nqProgress"
        class="bg-base-200/40 flex flex-col gap-3 rounded-xl p-3"
      >
        <div class="text-base-content/60 text-xs font-semibold tracking-wider uppercase">
          {{ $t('results') }}
        </div>

        <div class="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div class="flex flex-col gap-0.5">
            <span class="text-base-content/60 text-xs">{{ $t('download') }}</span>
            <div class="flex flex-wrap items-baseline gap-1.5">
              <span
                v-if="nqRunning && !nqFinished && nqProgress.phase === 1"
                class="loading loading-spinner loading-xs self-center"
              />
              <span class="text-lg font-medium tabular-nums">{{ dlParts.value }}</span>
              <span class="text-base-content/60 text-xs">{{ dlParts.unit }}</span>
              <AccuracyBadge
                v-if="nqFinished && nqProgress.downloadCapacity > 0n"
                :accuracy="nqProgress.downloadCapacityAccuracy"
              />
            </div>
          </div>

          <div class="flex flex-col gap-0.5">
            <span class="text-base-content/60 text-xs">{{ $t('upload') }}</span>
            <div class="flex flex-wrap items-baseline gap-1.5">
              <span
                v-if="nqRunning && !nqFinished && nqProgress.phase === 2"
                class="loading loading-spinner loading-xs self-center"
              />
              <span class="text-lg font-medium tabular-nums">{{ ulParts.value }}</span>
              <span class="text-base-content/60 text-xs">{{ ulParts.unit }}</span>
              <AccuracyBadge
                v-if="nqFinished && nqProgress.uploadCapacity > 0n"
                :accuracy="nqProgress.uploadCapacityAccuracy"
              />
            </div>
          </div>

          <div class="flex flex-col gap-0.5">
            <span class="text-base-content/60 text-xs">{{ $t('idleLatency') }}</span>
            <div class="flex items-baseline gap-1">
              <span class="text-lg font-medium tabular-nums">
                {{ nqProgress.idleLatencyMs > 0 ? nqProgress.idleLatencyMs : '-' }}
              </span>
              <span class="text-base-content/60 text-xs">ms</span>
            </div>
          </div>

          <div class="flex flex-col gap-0.5 text-sm">
            <span class="text-base-content/60 text-xs">{{ $t('downloadRPM') }}</span>
            <div class="flex items-center gap-1.5 tabular-nums">
              <span>{{ nqProgress.downloadRPM > 0 ? nqProgress.downloadRPM : '-' }}</span>
              <AccuracyBadge
                v-if="nqFinished && nqProgress.downloadRPM > 0"
                :accuracy="nqProgress.downloadRPMAccuracy"
              />
            </div>
          </div>

          <div class="flex flex-col gap-0.5 text-sm">
            <span class="text-base-content/60 text-xs">{{ $t('uploadRPM') }}</span>
            <div class="flex items-center gap-1.5 tabular-nums">
              <span>{{ nqProgress.uploadRPM > 0 ? nqProgress.uploadRPM : '-' }}</span>
              <AccuracyBadge
                v-if="nqFinished && nqProgress.uploadRPM > 0"
                :accuracy="nqProgress.uploadRPMAccuracy"
              />
            </div>
          </div>

          <div class="flex flex-col gap-0.5 text-sm">
            <span class="text-base-content/60 text-xs">{{ $t('elapsed') }}</span>
            <span class="tabular-nums">
              {{ `${(nqElapsedMs / 1000).toFixed(1)} s` }}
            </span>
          </div>
        </div>

        <TimeSeriesChart
          class="h-40 w-full"
          :data="nqChartData"
          :label-formatter="formatBitrate"
          :tooltip-formatter="nqTooltipFormatter"
          x-axis-mode="seconds"
          :window-seconds="nqWindowSec"
          :show-pause-button="false"
        />
      </div>

      <div
        v-else-if="nqRunning"
        class="text-base-content/70 flex items-center gap-2 text-xs"
      >
        <span class="loading loading-spinner loading-xs" />
        <span>{{ $t('fetchingConfiguration') }}</span>
      </div>
    </template>

    <template v-else>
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
        v-if="stunResult"
        class="bg-base-200/40 divide-base-content/10 divide-y rounded-xl px-3"
      >
        <div class="flex items-center justify-between gap-3 py-2 text-sm">
          <span class="text-base-content/60">{{ $t('externalAddress') }}</span>
          <span class="text-right font-mono break-all">{{ stunResult.externalAddr || '-' }}</span>
        </div>

        <div class="flex items-center justify-between gap-3 py-2 text-sm">
          <span class="text-base-content/60">{{ $t('latency') }}</span>
          <span class="tabular-nums">
            {{ stunResult.latencyMs > 0 ? `${stunResult.latencyMs} ms` : '-' }}
          </span>
        </div>

        <div
          v-if="stunResult.isFinal && !stunResult.natTypeSupported && !stunResult.error"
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
              :class="toneBadgeClass(natMapping.tone)"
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
              :class="toneBadgeClass(natFiltering.tone)"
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
    </template>
  </div>
</template>

<script setup lang="ts">
import {
  NETWORK_QUALITY_DEFAULT_URL,
  STUN_PRESET_SERVERS,
  cancelNetworkQualityTest,
  cancelStunTest,
  formatBitrate,
  natFilteringInfo,
  natMappingInfo,
  nqConfigURL,
  nqDownloadHistory,
  nqElapsedMs,
  nqError,
  nqFinished,
  nqHttp3,
  nqMaxRuntime,
  nqOutbound,
  nqProgress,
  nqRunning,
  nqSerial,
  nqUploadHistory,
  nqWindowSec,
  singboxOutboundTags,
  splitBitrate,
  startNetworkQualityTest,
  startStunTest,
  stunError,
  stunOutbound,
  stunResult,
  stunRunning,
  stunServer,
  type DiagnosticTone,
} from '@/assembly/singbox-diagnostics'
import { chartTooltipRow } from '@/components/charts/chart-tooltip'
import { getChartPointValue, type ChartTooltipParam } from '@/components/charts/chart-types'
import TimeSeriesChart from '@/components/charts/TimeSeriesChart.vue'
import SelectInput, { type SelectOption } from '@/components/common/SelectInput.vue'
import TextInput from '@/components/common/TextInput.vue'
import { computed, defineComponent, h } from 'vue'
import { useI18n } from 'vue-i18n'

defineProps<{
  mode: 'networkQuality' | 'stun'
}>()

const { t } = useI18n()

const AccuracyBadge = defineComponent({
  props: { accuracy: { type: Number, required: true } },
  setup: (badgeProps) => () => {
    const map: Record<number, [string, string]> = {
      2: ['accuracyHigh', 'badge-success'],
      1: ['accuracyMedium', 'badge-warning'],
    }
    const [key, cls] = map[badgeProps.accuracy] ?? ['accuracyLow', 'badge-error']
    return h('span', { class: `badge badge-xs ${cls}` }, t(key))
  },
})

const TONE_CLASS: Record<DiagnosticTone, string> = {
  good: 'badge-success',
  medium: 'badge-warning',
  bad: 'badge-error',
  neutral: 'badge-ghost',
}

const toneBadgeClass = (tone: DiagnosticTone) => TONE_CLASS[tone]

const outboundOptions = computed<SelectOption<string>[]>(() => [
  { value: '', label: t('default') },
  ...singboxOutboundTags.value.map((value) => ({ value, label: value })),
])

const runtimeOptions: SelectOption<number>[] = [
  { value: 20, label: '20 s' },
  { value: 30, label: '30 s' },
  { value: 60, label: '60 s' },
]

const dlParts = computed(() => splitBitrate(nqProgress.value?.downloadCapacity ?? 0n))
const ulParts = computed(() => splitBitrate(nqProgress.value?.uploadCapacity ?? 0n))

const nqChartData = computed(() => [
  { name: t('upload'), data: nqUploadHistory.value },
  { name: t('download'), data: nqDownloadHistory.value },
])

const nqTooltipFormatter = (params: ChartTooltipParam[]) => {
  const seen = new Set<string>()
  return params
    .filter((item) => !seen.has(item.seriesName) && seen.add(item.seriesName))
    .map((item) => {
      const [seconds, bitrate] = getChartPointValue(item.data)
      return chartTooltipRow({
        color: item.color,
        label: item.seriesName,
        detail: `(${seconds.toFixed(1)} s): ${formatBitrate(bitrate)}`,
      })
    })
    .join('\n')
}

const natMapping = computed(() => natMappingInfo(stunResult.value?.natMapping ?? 0))
const natFiltering = computed(() => natFilteringInfo(stunResult.value?.natFiltering ?? 0))
</script>
