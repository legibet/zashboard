<template>
  <DialogWrapper
    v-model="isOpen"
    :title="peerDisplayName(peer)"
    box-class="max-w-lg"
  >
    <template #title-right>
      <span
        class="badge badge-sm absolute top-2.5 right-10"
        :class="peer.online ? 'badge-success badge-soft' : 'badge-ghost'"
      >
        {{ peer.online ? $t('connected') : $t('notConnected') }}
      </span>
    </template>

    <div class="flex flex-col gap-4">
      <!-- Addresses -->
      <section class="flex flex-col gap-1.5">
        <div class="text-base-content/60 px-1 text-xs font-medium">
          {{ $t('addresses') }}
        </div>
        <div class="bg-base-200/50 divide-base-content/10 divide-y rounded-xl">
          <div
            v-for="row in addressRows"
            :key="`${row.label}-${row.value}`"
            class="flex items-center justify-between gap-3 px-3 py-2"
          >
            <span class="text-base-content/60 shrink-0 text-xs">
              {{ row.label }}
            </span>
            <div class="flex min-w-0 items-center gap-1.5">
              <span class="truncate font-mono text-xs select-all">
                {{ row.value }}
              </span>
              <button
                type="button"
                class="btn btn-ghost btn-xs btn-square shrink-0"
                :title="$t('copy')"
                :aria-label="$t('copy')"
                @click="copyValue(row.value)"
              >
                <DocumentDuplicateIcon class="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      </section>

      <!-- Ping -->
      <section
        v-if="!isSelf && peer.online"
        class="flex flex-col gap-1.5"
      >
        <div class="flex items-center justify-between px-1">
          <span class="text-base-content/60 text-xs font-medium">
            {{ $t('ping') }}
          </span>
          <button
            type="button"
            class="btn btn-xs"
            :class="isPinging ? 'btn-error btn-soft' : 'btn-primary btn-soft'"
            :disabled="!pingTargetIP"
            @click="togglePing"
          >
            <StopIcon
              v-if="isPinging"
              class="h-3.5 w-3.5"
            />
            <PlayIcon
              v-else
              class="h-3.5 w-3.5"
            />
            <span>{{ $t('ping') }}</span>
          </button>
        </div>

        <div
          v-if="pingLatest || pingHistory.length > 0 || pingError"
          class="bg-base-200/50 flex flex-col gap-2 rounded-xl p-3"
        >
          <div
            v-if="pingLatest"
            class="flex flex-wrap items-center justify-between gap-2 text-xs"
          >
            <div class="flex items-center gap-2">
              <span class="text-base-content/60">{{ $t('latency') }}:</span>
              <span class="font-mono font-semibold tabular-nums">
                {{ formatLatency(pingLatest.latencyMs) }}
              </span>
            </div>
            <div class="flex flex-wrap items-center gap-1.5">
              <span
                class="badge badge-xs"
                :class="pingLatest.isDirect ? 'badge-success badge-soft' : 'badge-info badge-soft'"
              >
                {{ pingRouteInfo.label }}
              </span>
              <span
                v-if="pingRouteInfo.detail"
                class="text-base-content/60 font-mono text-[11px]"
              >
                {{ pingRouteInfo.detail }}
              </span>
            </div>
          </div>

          <div
            v-if="pingError"
            class="text-error text-xs break-all"
          >
            {{ pingError }}
          </div>

          <PingSparkline
            v-if="pingHistory.length > 0"
            :data="pingHistory"
            color="var(--color-primary)"
          />
        </div>
      </section>

      <!-- Details -->
      <section class="flex flex-col gap-1.5">
        <div class="text-base-content/60 px-1 text-xs font-medium">
          {{ $t('detailsLabel') }}
        </div>
        <div class="bg-base-200/50 divide-base-content/10 divide-y rounded-xl">
          <div
            v-for="item in detailRows"
            :key="item.label"
            class="flex items-center justify-between gap-3 px-3 py-2 text-xs"
          >
            <span class="text-base-content/60 shrink-0">{{ item.label }}</span>
            <span class="truncate text-right font-medium">{{ item.value }}</span>
          </div>
        </div>
      </section>

      <!-- Taildrop -->
      <section
        v-if="canSendFiles"
        class="flex flex-col gap-1.5"
      >
        <div class="text-base-content/60 px-1 text-xs font-medium">
          {{ $t('taildrop') }}
        </div>
        <button
          type="button"
          class="border-base-content/20 hover:border-primary/50 hover:bg-primary/5 flex w-full cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-dashed px-4 py-4 text-center transition-colors"
          :class="isDragging && 'border-primary bg-primary/10'"
          @click="emit('pickFiles')"
          @dragenter.prevent="isDragging = true"
          @dragover.prevent="onDragOver"
          @dragleave.prevent="isDragging = false"
          @drop.prevent="onDrop"
        >
          <PaperAirplaneIcon class="text-primary h-5 w-5" />
          <span class="text-sm font-medium">{{ $t('taildropSendFiles') }}</span>
          <span class="text-base-content/50 text-xs">{{ $t('taildropDropHint') }}</span>
        </button>
      </section>

      <!-- SSH Actions -->
      <div
        v-if="showSshActions"
        class="flex flex-wrap items-center justify-end gap-2 pt-1"
      >
        <button
          v-if="hasRememberedSsh"
          type="button"
          class="btn btn-sm btn-ghost"
          @click="emit('editSsh')"
        >
          {{ $t('editSSHConfiguration') }}
        </button>
        <button
          type="button"
          class="btn btn-sm btn-primary"
          @click="emit('connectSsh')"
        >
          <CommandLineIcon class="h-4 w-4" />
          <span>{{ $t('connectViaSSH') }}</span>
        </button>
      </div>
    </div>
  </DialogWrapper>
</template>

<script setup lang="ts">
import { startTailscalePingStream, tailscaleSessionId } from '@/assembly/singbox-tailscale'
import DialogWrapper from '@/components/common/DialogWrapper.vue'
import PingSparkline from '@/components/tailscale/PingSparkline.vue'
import type {
  TailscaleEndpointStatus,
  TailscalePeer,
  TailscalePingResponse,
} from '@/gen/daemon/started_service_pb'
import { showNotification } from '@/helper/notification'
import { getRequestErrorMessage } from '@/helper/request-error'
import { peerDisplayName, sshPrefs } from '@/helper/tailscale-ssh'
import { fromNow, prettyBytesHelper } from '@/helper/utils'
import {
  CommandLineIcon,
  DocumentDuplicateIcon,
  PaperAirplaneIcon,
  PlayIcon,
  StopIcon,
} from '@heroicons/vue/24/outline'
import { useClipboard } from '@vueuse/core'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

const MAX_PING_POINTS = 30

const props = defineProps<{
  endpoint: TailscaleEndpointStatus
  peer: TailscalePeer
  isSelf: boolean
  canSendFiles?: boolean
}>()

const isOpen = defineModel<boolean>()

const emit = defineEmits<{
  connectSsh: []
  editSsh: []
  pickFiles: []
  sendFiles: [files: File[]]
}>()

const { t } = useI18n()
const { copy } = useClipboard()

const copyValue = (value: string) => {
  if (!value) return
  copy(value)
  showNotification({ content: 'copySuccess', type: 'alert-success', timeout: 2000 })
}

const addressRows = computed(() => {
  const rows: { label: string; value: string }[] = []
  const magicDns = props.peer.dnsName.replace(/\.$/, '')
  if (magicDns) rows.push({ label: 'MagicDNS', value: magicDns })
  if (props.peer.hostName) rows.push({ label: t('hostnameLabel'), value: props.peer.hostName })

  const ipv4 = props.peer.tailscaleIPs.find((ip) => !ip.includes(':'))
  const ipv6 = props.peer.tailscaleIPs.find((ip) => ip.includes(':'))
  if (ipv4) rows.push({ label: 'IPv4', value: ipv4 })
  if (ipv6) rows.push({ label: 'IPv6', value: ipv6 })

  return rows
})

const detailRows = computed(() => {
  const rows: { label: string; value: string }[] = [
    { label: t('osLabel'), value: props.peer.os || t('unknown') },
    {
      label: t('keyExpiry'),
      value: props.peer.expired
        ? t('expired')
        : props.peer.keyExpiry > 0n
          ? fromNow(Number(props.peer.keyExpiry) * 1000)
          : t('disabledLabel'),
    },
  ]

  if (!props.peer.online && props.peer.lastSeen > 0n) {
    rows.push({
      label: t('lastSeen'),
      value: fromNow(Number(props.peer.lastSeen) * 1000),
    })
  }

  if (props.peer.exitNode || props.peer.exitNodeOption) {
    rows.push({
      label: t('exitNode'),
      value: props.peer.exitNode ? t('activeLabel') : t('availableLabel'),
    })
  }

  if (props.peer.shareeNode) {
    rows.push({ label: t('sharedIn'), value: t('yes') })
  }

  if (props.peer.rxBytes > 0n || props.peer.txBytes > 0n) {
    rows.push({
      label: t('traffic'),
      value: `↓ ${prettyBytesHelper(Number(props.peer.rxBytes))} · ↑ ${prettyBytesHelper(Number(props.peer.txBytes))}`,
    })
  }

  return rows
})

const showSshActions = computed(
  () =>
    !props.isSelf &&
    props.peer.online &&
    props.peer.sshHostKeys.length > 0 &&
    props.peer.tailscaleIPs.length > 0,
)

const hasRememberedSsh = computed(() => Boolean(sshPrefs.value[props.peer.stableID]?.remember))

// --- Ping ---
const pingTargetIP = computed(
  () => props.peer.tailscaleIPs.find((ip) => !ip.includes(':')) ?? props.peer.tailscaleIPs[0] ?? '',
)
const isPinging = ref(false)
const pingLatest = ref<TailscalePingResponse | null>(null)
const pingHistory = ref<number[]>([])
const pingError = ref('')
let pingController: AbortController | null = null

const stopPing = (clear = false) => {
  pingController?.abort()
  pingController = null
  isPinging.value = false
  if (clear) {
    pingLatest.value = null
    pingHistory.value = []
    pingError.value = ''
  }
}

const startPing = async () => {
  const ip = pingTargetIP.value
  if (!ip) return

  const originSession = tailscaleSessionId.value
  stopPing(true)
  const controller = new AbortController()
  pingController = controller
  isPinging.value = true

  try {
    for await (const res of startTailscalePingStream(
      props.endpoint.endpointTag,
      ip,
      controller.signal,
      originSession,
    )) {
      if (controller.signal.aborted || originSession !== tailscaleSessionId.value) break
      if (res.error) {
        pingError.value = res.error
        continue
      }
      pingError.value = ''
      pingLatest.value = res
      if (Number.isFinite(res.latencyMs)) {
        pingHistory.value = [...pingHistory.value.slice(-(MAX_PING_POINTS - 1)), res.latencyMs]
      }
    }
  } catch (error) {
    if (!controller.signal.aborted && originSession === tailscaleSessionId.value) {
      showNotification({
        content: getRequestErrorMessage(error),
        type: 'alert-error',
        plainText: true,
      })
    }
  } finally {
    if (pingController === controller) {
      pingController = null
      isPinging.value = false
    }
  }
}

const togglePing = () => {
  if (isPinging.value) {
    stopPing(false)
  } else {
    void startPing()
  }
}

const pingRouteInfo = computed(() => {
  const latest = pingLatest.value
  if (!latest) return { label: '', detail: '' }
  if (latest.isDirect) {
    return {
      label: t('directConnection'),
      detail: latest.endpoint ? `${t('endpointLabel')}: ${latest.endpoint}` : '',
    }
  }
  if (latest.peerRelay) {
    return {
      label: t('peerRelay'),
      detail: latest.peerRelay,
    }
  }
  return {
    label: t('derpRelayed'),
    detail: latest.derpRegionCode ? `${t('derpRegion')}: ${latest.derpRegionCode}` : '',
  }
})

const formatLatency = (ms: number) => `${Math.round(ms * 10) / 10} ms`

watch(isOpen, (open) => {
  if (!open) {
    stopPing(true)
    isDragging.value = false
  }
})

watch(
  () => props.peer.stableID,
  () => {
    stopPing(true)
    isDragging.value = false
  },
)

watch(tailscaleSessionId, () => {
  stopPing(true)
  isDragging.value = false
  isOpen.value = false
})

onBeforeUnmount(() => {
  stopPing(false)
})

// --- Taildrop dropzone ---
const isDragging = ref(false)

const onDragOver = (event: DragEvent) => {
  if (event.dataTransfer) {
    event.dataTransfer.dropEffect = 'copy'
  }
  isDragging.value = true
}

const onDrop = (event: DragEvent) => {
  isDragging.value = false
  const files = Array.from(event.dataTransfer?.files ?? [])
  if (files.length > 0) {
    emit('sendFiles', files)
  }
}
</script>
