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
          :model-value="selectedTag"
          :options="endpointOptions"
          @update:model-value="selectedTag = String($event)"
        />
      </div>

      <template v-if="endpoint">
        <!-- Endpoint header -->
        <div class="flex flex-wrap items-center justify-between gap-2 px-1">
          <div class="flex min-w-0 items-center gap-2">
            <h1 class="truncate text-base font-semibold">
              {{ endpoint.endpointTag || $t('tailscale') }}
            </h1>
            <span
              class="shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium"
              :class="statePill(endpoint.backendState)"
            >
              {{ endpoint.stateText || endpoint.backendState || $t('unknown') }}
            </span>
          </div>
          <button
            v-if="!endpoint.keyAuth"
            type="button"
            class="btn btn-ghost btn-xs text-error"
            @click="confirmLogout(endpoint)"
          >
            <ArrowRightOnRectangleIcon class="h-4 w-4" />
            {{ $t('logout') }}
          </button>
        </div>

        <!-- Needs login / Auth URL card -->
        <div
          v-if="safeAuthUrl"
          class="bg-warning/10 border-warning/30 flex flex-col gap-2 rounded-xl border p-3 text-sm"
        >
          <div class="text-warning font-medium">
            {{ $t('tailscaleLoginRequired') }}
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <a
              :href="safeAuthUrl"
              target="_blank"
              rel="noopener noreferrer"
              class="link link-primary min-w-0 flex-1 truncate text-xs"
            >
              {{ safeAuthUrl }}
            </a>
            <button
              type="button"
              class="btn btn-ghost btn-xs"
              :aria-label="$t('copy')"
              @click="copyValue(safeAuthUrl)"
            >
              <DocumentDuplicateIcon class="h-4 w-4" />
              {{ $t('copy') }}
            </button>
            <button
              type="button"
              class="btn btn-ghost btn-xs"
              @click="openAuthQR(safeAuthUrl)"
            >
              <QrCodeIcon class="h-4 w-4" />
              {{ $t('showAuthQR') }}
            </button>
          </div>
        </div>

        <!-- Endpoint Status & Actions -->
        <div class="settings-grid">
          <button
            v-if="endpoint.self"
            type="button"
            class="setting-item hover:bg-base-content/3 active:bg-base-content/5 w-full text-left transition-colors"
            @click="openPeerDetail(endpoint, endpoint.self, true)"
          >
            <span class="setting-item-label">{{ $t('thisDevice') }}</span>
            <span class="text-base-content/60 truncate text-sm">
              {{ peerDisplayName(endpoint.self) }}
              <template v-if="selfIP"> · {{ selfIP }}</template>
            </span>
            <ChevronRightIcon class="text-base-content/30 h-4 w-4 shrink-0" />
          </button>

          <div
            v-if="endpoint.networkName"
            class="setting-item"
          >
            <span class="setting-item-label">{{ $t('networkLabel') }}</span>
            <span class="text-base-content/60 truncate text-sm">
              {{ endpoint.networkName }}
            </span>
          </div>

          <div
            v-if="endpoint.magicDNSSuffix"
            class="setting-item"
          >
            <span class="setting-item-label">{{ $t('magicDNS') }}</span>
            <span class="text-base-content/60 truncate text-sm">
              {{ endpoint.magicDNSSuffix }}
            </span>
          </div>

          <button
            v-if="exitCandidates(endpoint).length > 0 || endpoint.exitNode"
            type="button"
            class="setting-item hover:bg-base-content/3 active:bg-base-content/5 w-full text-left transition-colors"
            @click="openExitPicker(endpoint)"
          >
            <span class="setting-item-label">{{ $t('exitNode') }}</span>
            <span class="text-base-content/60 truncate text-sm">
              {{ endpoint.exitNode ? peerDisplayName(endpoint.exitNode) : $t('disabledLabel') }}
            </span>
            <ChevronRightIcon class="text-base-content/30 h-4 w-4 shrink-0" />
          </button>

          <button
            v-if="endpoint.certDomains.length > 0 && endpoint.backendState === 'Running'"
            type="button"
            class="setting-item hover:bg-base-content/3 active:bg-base-content/5 w-full text-left transition-colors"
            @click="openCertDialog(endpoint)"
          >
            <span class="setting-item-label">{{ $t('certificates') }}</span>
            <span class="text-base-content/60 truncate text-sm">
              {{ endpoint.certDomains[0] }}
            </span>
            <ChevronRightIcon class="text-base-content/30 h-4 w-4 shrink-0" />
          </button>

          <button
            v-if="taildropVisible(endpoint)"
            type="button"
            class="setting-item hover:bg-base-content/3 active:bg-base-content/5 w-full text-left transition-colors"
            @click="openTaildrop(endpoint)"
          >
            <span class="setting-item-label">{{ $t('taildrop') }}</span>
            <span
              v-if="endpoint.unreadFileCount > 0"
              class="bg-primary text-primary-content shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums"
            >
              {{ endpoint.unreadFileCount }}
            </span>
            <span class="text-base-content/60 truncate text-sm">
              {{ taildropSummary(endpoint) }}
            </span>
            <ChevronRightIcon class="text-base-content/30 h-4 w-4 shrink-0" />
          </button>
        </div>

        <!-- Peer Search & Filter -->
        <div
          v-if="totalPeers > 0"
          class="flex flex-wrap items-center gap-2 pt-1"
        >
          <TextInput
            v-model="peerQuery"
            class="min-w-44 flex-1"
            :placeholder="$t('search')"
            :clearable="true"
          />
          <label class="flex cursor-pointer items-center gap-2 px-1 text-xs select-none">
            <input
              v-model="onlineOnly"
              type="checkbox"
              class="toggle toggle-xs"
            />
            <span>{{ $t('onlineOnly') }}</span>
          </label>
        </div>

        <!-- Peers Grouped by User -->
        <template
          v-for="group in filteredGroups"
          :key="group.userID.toString()"
        >
          <div class="settings-section-label">
            {{ group.displayName || group.loginName || $t('peers') }}
          </div>
          <div class="settings-grid">
            <div
              v-for="peer in group.peers"
              :key="peer.stableID"
              class="setting-item transition-colors"
              :class="dropTarget === peer.stableID && 'bg-primary/10'"
              @dragover="onPeerDragOver($event, endpoint, peer)"
              @dragleave="onPeerDragLeave($event, peer)"
              @drop="onPeerDrop($event, endpoint, peer)"
            >
              <button
                type="button"
                class="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                @click="openPeerDetail(endpoint, peer, false)"
              >
                <span
                  class="size-2 shrink-0 rounded-full"
                  :class="peer.online ? 'bg-success' : 'bg-base-content/25'"
                />
                <span class="min-w-0 flex-1">
                  <span class="flex items-center gap-1.5">
                    <span class="truncate text-sm font-medium">
                      {{ peerDisplayName(peer) }}
                    </span>
                    <span
                      v-if="peer.exitNode"
                      class="bg-primary/15 text-primary shrink-0 rounded-full px-1.5 py-0.5 text-[10px]"
                    >
                      {{ $t('exitNode') }}
                    </span>
                    <span
                      v-if="peer.expired"
                      class="bg-error/15 text-error shrink-0 rounded-full px-1.5 py-0.5 text-[10px]"
                    >
                      {{ $t('expired') }}
                    </span>
                  </span>
                  <span class="text-base-content/50 block truncate text-xs">
                    {{ peer.tailscaleIPs[0] || peer.hostName }}
                    <template v-if="peer.os"> · {{ peer.os }}</template>
                  </span>
                </span>
              </button>

              <button
                v-if="canSendFiles(endpoint, peer)"
                type="button"
                class="btn btn-ghost btn-xs btn-square text-primary shrink-0"
                :title="$t('taildropSendFiles')"
                :aria-label="$t('taildropSendFiles')"
                @click="pickFiles(endpoint, peer)"
              >
                <PaperAirplaneIcon class="h-4 w-4" />
              </button>
              <button
                v-if="peerSSHAvailable(peer)"
                type="button"
                class="btn btn-ghost btn-xs btn-square text-primary shrink-0"
                :title="$t('connectViaSSH')"
                :aria-label="$t('connectViaSSH')"
                @click="connectSSH(endpoint, peer)"
              >
                <CommandLineIcon class="h-4 w-4" />
              </button>
              <button
                type="button"
                class="btn btn-ghost btn-xs btn-square text-base-content/35 shrink-0"
                :aria-label="$t('detailsLabel')"
                @click="openPeerDetail(endpoint, peer, false)"
              >
                <ChevronRightIcon class="h-4 w-4" />
              </button>
            </div>
          </div>
        </template>

        <div
          v-if="totalPeers > 0 && filteredGroups.length === 0"
          class="text-base-content/50 py-8 text-center text-sm"
        >
          {{ $t('noPeersMatch') }}
        </div>
      </template>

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

    <!-- Dialogs -->
    <TailscalePeerDialog
      v-if="peerDetail"
      v-model="peerDetailOpen"
      :endpoint="peerDetail.endpoint"
      :peer="peerDetail.peer"
      :is-self="peerDetail.isSelf"
      :can-send-files="canSendFiles(peerDetail.endpoint, peerDetail.peer)"
      @connect-ssh="onPeerDetailConnectSSH"
      @edit-ssh="onPeerDetailEditSSH"
      @pick-files="onPeerDetailPickFiles"
      @send-files="onPeerDetailSendFiles"
    />

    <TailscaleExitNodeDialog
      v-if="exitPicker"
      v-model="exitPickerOpen"
      :endpoint="exitPicker.endpoint"
      :candidates="exitPicker.candidates"
    />

    <TailscaleSSHDialog
      v-if="sshPrompt"
      v-model="sshPromptOpen"
      :peer="sshPrompt.peer"
      @connect="onSSHPromptConnect"
    />

    <TailscaleCertDialog
      v-if="certTarget"
      v-model="certDialogOpen"
      :endpoint="certTarget"
    />

    <TaildropDialog
      v-if="taildropEndpoint"
      v-model="taildropOpen"
      :endpoint="taildropEndpoint"
    />

    <input
      ref="fileInput"
      type="file"
      multiple
      class="hidden"
      @change="onFilesPicked"
    />

    <DialogWrapper
      v-model="authQROpen"
      :title="$t('authURL')"
    >
      <div
        v-if="authQRUrl"
        class="flex flex-col items-center gap-3"
      >
        <QRCodeView :value="authQRUrl" />
        <a
          :href="authQRUrl"
          target="_blank"
          rel="noopener noreferrer"
          class="link link-primary text-xs break-all"
        >
          {{ authQRUrl }}
        </a>
      </div>
    </DialogWrapper>

    <TerminalPanel
      v-if="sshLaunch"
      :launch="sshLaunch"
      @close="sshLaunch = undefined"
    />
  </div>
</template>

<script setup lang="ts">
import { can } from '@/assembly/backend'
import {
  logoutTailscale,
  startTaildropSend,
  taildropSendSessions,
  tailscaleEndpoints,
  tailscaleSessionId,
  tailscaleStatusLoaded,
} from '@/assembly/singbox-tailscale'
import DialogWrapper from '@/components/common/DialogWrapper.vue'
import SegmentedControl, { type SegmentOption } from '@/components/common/SegmentedControl.vue'
import TextInput from '@/components/common/TextInput.vue'
import TaildropDialog from '@/components/tailscale/TaildropDialog.vue'
import TailscaleCertDialog from '@/components/tailscale/TailscaleCertDialog.vue'
import TailscaleExitNodeDialog from '@/components/tailscale/TailscaleExitNodeDialog.vue'
import TailscalePeerDialog from '@/components/tailscale/TailscalePeerDialog.vue'
import TailscaleSSHDialog from '@/components/tailscale/TailscaleSSHDialog.vue'
import { usePaddingForViews } from '@/composables/use-padding-for-views'
import type {
  TailscaleEndpointStatus,
  TailscalePeer,
  TailscaleUserGroup,
} from '@/gen/daemon/started_service_pb'
import { showConfirmDialog } from '@/helper/confirm-dialog'
import { showNotification } from '@/helper/notification'
import { getRequestErrorMessage } from '@/helper/request-error'
import {
  buildSSHSession,
  clearSSHPrefs,
  peerDisplayName,
  peerSSHAvailable,
  saveSSHPrefs,
  sshPrefs,
  type SSHSessionOptions,
} from '@/helper/tailscale-ssh'
import {
  ArrowRightOnRectangleIcon,
  ChevronRightIcon,
  CommandLineIcon,
  DocumentDuplicateIcon,
  PaperAirplaneIcon,
  QrCodeIcon,
} from '@heroicons/vue/24/outline'
import { useClipboard } from '@vueuse/core'
import { computed, defineAsyncComponent, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

const QRCodeView = defineAsyncComponent(() => import('@/components/tailscale/QRCodeView.vue'))
const TerminalPanel = defineAsyncComponent(() => import('@/components/tailscale/TerminalPanel.vue'))

const { t } = useI18n()
const { copy } = useClipboard()
const { padding } = usePaddingForViews({
  offsetTop: 0,
  offsetBottom: 8,
})

const selectedTag = ref('')
const peerQuery = ref('')
const onlineOnly = ref(false)

const endpointOptions = computed<SegmentOption[]>(() =>
  tailscaleEndpoints.value.map((ep) => ({
    value: ep.endpointTag,
    label: ep.endpointTag || t('tailscale'),
  })),
)

watch(
  tailscaleEndpoints,
  (list) => {
    if (!list.length) {
      selectedTag.value = ''
      return
    }
    if (!list.some((ep) => ep.endpointTag === selectedTag.value)) {
      selectedTag.value = list[0].endpointTag
    }
  },
  { immediate: true },
)

const endpoint = computed(
  () =>
    tailscaleEndpoints.value.find((ep) => ep.endpointTag === selectedTag.value) ??
    tailscaleEndpoints.value[0],
)

const safeHttpUrl = (raw?: string): string => {
  if (!raw) return ''
  try {
    const parsed = new URL(raw)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : ''
  } catch {
    return ''
  }
}

const safeAuthUrl = computed(() => safeHttpUrl(endpoint.value?.authURL))

const selfIP = computed(() => endpoint.value?.self?.tailscaleIPs[0] ?? '')

const totalPeers = computed(
  () => endpoint.value?.userGroups.reduce((acc, g) => acc + g.peers.length, 0) ?? 0,
)

const filteredGroups = computed<TailscaleUserGroup[]>(() => {
  const ep = endpoint.value
  if (!ep) return []
  const q = peerQuery.value.trim().toLowerCase()
  return ep.userGroups
    .map((group) => ({
      ...group,
      peers: group.peers.filter((peer) => {
        if (onlineOnly.value && !peer.online) return false
        if (!q) return true
        return (
          peerDisplayName(peer).toLowerCase().includes(q) ||
          peer.hostName.toLowerCase().includes(q) ||
          peer.dnsName.toLowerCase().includes(q) ||
          peer.os.toLowerCase().includes(q) ||
          peer.tailscaleIPs.some((ip) => ip.toLowerCase().includes(q))
        )
      }),
    }))
    .filter((group) => group.peers.length > 0)
})

const exitCandidates = (ep: TailscaleEndpointStatus): TailscalePeer[] =>
  ep.backendState === 'Running'
    ? ep.userGroups.flatMap((g) => g.peers).filter((p) => p.exitNodeOption)
    : []

const statePill = (state: string): string => {
  switch (state) {
    case 'Running':
      return 'bg-success/15 text-success'
    case 'NeedsLogin':
    case 'NeedsMachineAuth':
      return 'bg-warning/20 text-warning'
    case 'Starting':
      return 'bg-info/15 text-info'
    default:
      return 'bg-base-content/10 text-base-content/60'
  }
}

const copyValue = (value: string) => {
  if (!value) return
  copy(value)
  showNotification({ content: 'copySuccess', type: 'alert-success', timeout: 2000 })
}

const confirmLogout = async (ep: TailscaleEndpointStatus) => {
  const originSession = tailscaleSessionId.value
  const name = ep.endpointTag || t('tailscale')
  const { confirmed } = await showConfirmDialog({
    title: t('logout'),
    message: t('logoutConfirm', { name }),
    confirmButtonClass: 'btn-error',
  })
  if (!confirmed || originSession !== tailscaleSessionId.value) return
  try {
    await logoutTailscale(ep.endpointTag, originSession)
  } catch (error) {
    if (originSession === tailscaleSessionId.value) {
      showNotification({
        content: getRequestErrorMessage(error),
        type: 'alert-error',
        plainText: true,
      })
    }
  }
}

// --- Dialogs ---
const peerDetail = ref<{
  endpoint: TailscaleEndpointStatus
  peer: TailscalePeer
  isSelf: boolean
}>()
const peerDetailOpen = ref(false)
const openPeerDetail = (ep: TailscaleEndpointStatus, peer: TailscalePeer, isSelf: boolean) => {
  peerDetail.value = { endpoint: ep, peer, isSelf }
  peerDetailOpen.value = true
}

const exitPicker = ref<{ endpoint: TailscaleEndpointStatus; candidates: TailscalePeer[] }>()
const exitPickerOpen = ref(false)
const openExitPicker = (ep: TailscaleEndpointStatus) => {
  exitPicker.value = { endpoint: ep, candidates: exitCandidates(ep) }
  exitPickerOpen.value = true
}

const authQRUrl = ref('')
const authQROpen = ref(false)
const openAuthQR = (url: string) => {
  const safe = safeHttpUrl(url)
  if (!safe) return
  authQRUrl.value = safe
  authQROpen.value = true
}

const certTarget = ref<TailscaleEndpointStatus>()
const certDialogOpen = ref(false)
const openCertDialog = (ep: TailscaleEndpointStatus) => {
  certTarget.value = ep
  certDialogOpen.value = true
}

// --- SSH ---
const sshPrompt = ref<{ endpoint: TailscaleEndpointStatus; peer: TailscalePeer }>()
const sshPromptOpen = ref(false)
const sshLaunch = ref<SSHSessionOptions & { seq: number }>()
let sshSeq = 0

const launchSSH = (
  ep: TailscaleEndpointStatus,
  peer: TailscalePeer,
  username: string,
  terminalType: string,
) => {
  sshSeq += 1
  sshLaunch.value = {
    ...buildSSHSession(ep.endpointTag, peer, username, terminalType),
    seq: sshSeq,
  }
}

const openSSHPrompt = (ep: TailscaleEndpointStatus, peer: TailscalePeer) => {
  sshPrompt.value = { endpoint: ep, peer }
  sshPromptOpen.value = true
}

const connectSSH = (ep: TailscaleEndpointStatus, peer: TailscalePeer) => {
  const prefs = sshPrefs.value[peer.stableID]
  if (prefs?.remember) {
    launchSSH(ep, peer, prefs.username, prefs.terminalType)
  } else {
    openSSHPrompt(ep, peer)
  }
}

const onPeerDetailConnectSSH = () => {
  const ctx = peerDetail.value
  if (!ctx) return
  peerDetailOpen.value = false
  connectSSH(ctx.endpoint, ctx.peer)
}

const onPeerDetailEditSSH = () => {
  const ctx = peerDetail.value
  if (!ctx) return
  peerDetailOpen.value = false
  openSSHPrompt(ctx.endpoint, ctx.peer)
}

const onSSHPromptConnect = (username: string, terminalType: string, remember: boolean) => {
  const ctx = sshPrompt.value
  if (!ctx) return
  if (remember) {
    saveSSHPrefs(ctx.peer.stableID, { username, terminalType, remember })
  } else {
    clearSSHPrefs(ctx.peer.stableID)
  }
  launchSSH(ctx.endpoint, ctx.peer, username, terminalType)
}

// --- Taildrop ---
const taildropSupported = computed(() => can('taildrop'))

const canSendFiles = (ep: TailscaleEndpointStatus, peer: TailscalePeer): boolean =>
  taildropSupported.value && ep.canShareFiles && peer.online && peer.canReceiveFiles

const allSendSessions = (ep: TailscaleEndpointStatus) => taildropSendSessions(ep.endpointTag)

const sendingCount = (ep: TailscaleEndpointStatus) =>
  allSendSessions(ep).filter((session) => !session.finished).length

const taildropVisible = (ep: TailscaleEndpointStatus): boolean =>
  taildropSupported.value &&
  ep.backendState === 'Running' &&
  (ep.canShareFiles ||
    ep.waitingFileCount > 0 ||
    ep.receivingFileCount > 0 ||
    allSendSessions(ep).length > 0)

const taildropSummary = (ep: TailscaleEndpointStatus): string => {
  if (ep.receivingFileCount > 0) return t('taildropReceiving')
  if (sendingCount(ep) > 0) return t('taildropSending')
  if (ep.waitingFileCount > 0) {
    return t('taildropFileCount', { count: ep.waitingFileCount }, ep.waitingFileCount)
  }
  return ''
}

const taildropEndpoint = ref<TailscaleEndpointStatus>()
const taildropOpen = ref(false)
const openTaildrop = (ep: TailscaleEndpointStatus) => {
  taildropEndpoint.value = ep
  taildropOpen.value = true
}

const sendFiles = (ep: TailscaleEndpointStatus, peer: TailscalePeer, files: File[]) => {
  if (files.length === 0) return
  startTaildropSend(ep.endpointTag, peer.stableID, peerDisplayName(peer), files)
  openTaildrop(ep)
}

const fileInput = useTemplateRef<HTMLInputElement>('fileInput')
const pickTarget = ref<{
  sessionId: number
  endpoint: TailscaleEndpointStatus
  peer: TailscalePeer
}>()

const pickFiles = (ep: TailscaleEndpointStatus, peer: TailscalePeer) => {
  const input = fileInput.value
  if (!input) return
  pickTarget.value = { sessionId: tailscaleSessionId.value, endpoint: ep, peer }
  input.value = ''
  input.click()
}

const onFilesPicked = (event: Event) => {
  const target = pickTarget.value
  pickTarget.value = undefined
  const files = Array.from((event.target as HTMLInputElement).files ?? [])
  if (target && target.sessionId === tailscaleSessionId.value) {
    sendFiles(target.endpoint, target.peer, files)
  }
}

watch(tailscaleSessionId, () => {
  peerDetailOpen.value = false
  exitPickerOpen.value = false
  sshPromptOpen.value = false
  certDialogOpen.value = false
  taildropOpen.value = false
  authQROpen.value = false
  peerDetail.value = undefined
  exitPicker.value = undefined
  sshPrompt.value = undefined
  certTarget.value = undefined
  taildropEndpoint.value = undefined
  authQRUrl.value = ''
  pickTarget.value = undefined
  sshLaunch.value = undefined
  dropTarget.value = ''
})

const dropTarget = ref('')

const onPeerDragOver = (event: DragEvent, ep: TailscaleEndpointStatus, peer: TailscalePeer) => {
  if (!canSendFiles(ep, peer) || !event.dataTransfer?.types.includes('Files')) return
  event.preventDefault()
  event.dataTransfer.dropEffect = 'copy'
  dropTarget.value = peer.stableID
}

const onPeerDragLeave = (event: DragEvent, peer: TailscalePeer) => {
  const related = event.relatedTarget
  if (related instanceof Node && (event.currentTarget as HTMLElement).contains(related)) return
  if (dropTarget.value === peer.stableID) dropTarget.value = ''
}

const onPeerDrop = (event: DragEvent, ep: TailscaleEndpointStatus, peer: TailscalePeer) => {
  if (!canSendFiles(ep, peer)) return
  event.preventDefault()
  dropTarget.value = ''
  sendFiles(ep, peer, Array.from(event.dataTransfer?.files ?? []))
}

const onPeerDetailPickFiles = () => {
  const ctx = peerDetail.value
  if (!ctx) return
  peerDetailOpen.value = false
  pickFiles(ctx.endpoint, ctx.peer)
}

const onPeerDetailSendFiles = (files: File[]) => {
  const ctx = peerDetail.value
  if (!ctx) return
  peerDetailOpen.value = false
  sendFiles(ctx.endpoint, ctx.peer, files)
}
</script>
