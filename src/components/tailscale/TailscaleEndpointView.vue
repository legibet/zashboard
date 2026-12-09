<template>
  <div class="flex flex-col gap-3">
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
        @click="confirmLogout"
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
          @click="copyWithToast(safeAuthUrl)"
        >
          <DocumentDuplicateIcon class="h-4 w-4" />
          {{ $t('copy') }}
        </button>
        <button
          type="button"
          class="btn btn-ghost btn-xs"
          @click="authQROpen = true"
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
        @click="openPeerDetail(endpoint.self)"
      >
        <span class="setting-item-label">{{ $t('thisDevice') }}</span>
        <span class="text-base-content/60 truncate text-sm">
          {{ peerDisplayName(endpoint.self) }}
          <template v-if="endpoint.self.tailscaleIPs[0]">
            · {{ endpoint.self.tailscaleIPs[0] }}
          </template>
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
        v-if="exitCandidates.length > 0 || endpoint.exitNode"
        type="button"
        class="setting-item hover:bg-base-content/3 active:bg-base-content/5 w-full text-left transition-colors"
        @click="exitPickerOpen = true"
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
        @click="certDialogOpen = true"
      >
        <span class="setting-item-label">{{ $t('certificates') }}</span>
        <span class="text-base-content/60 truncate text-sm">
          {{ endpoint.certDomains[0] }}
        </span>
        <ChevronRightIcon class="text-base-content/30 h-4 w-4 shrink-0" />
      </button>

      <button
        v-if="taildropVisible"
        type="button"
        class="setting-item hover:bg-base-content/3 active:bg-base-content/5 w-full text-left transition-colors"
        @click="taildropOpen = true"
      >
        <span class="setting-item-label">{{ $t('taildrop') }}</span>
        <span
          v-if="endpoint.unreadFileCount > 0"
          class="bg-primary text-primary-content shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums"
        >
          {{ endpoint.unreadFileCount }}
        </span>
        <span class="text-base-content/60 truncate text-sm">
          {{ taildropSummary }}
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
          @dragover="onPeerDragOver($event, peer)"
          @dragleave="onPeerDragLeave($event, peer)"
          @drop="onPeerDrop($event, peer)"
        >
          <button
            type="button"
            class="flex min-w-0 flex-1 items-center gap-2.5 text-left"
            @click="openPeerDetail(peer)"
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
            v-if="canSendFiles(peer)"
            type="button"
            class="btn btn-ghost btn-xs btn-square text-primary shrink-0"
            :title="$t('taildropSendFiles')"
            :aria-label="$t('taildropSendFiles')"
            @click="pickFiles(peer)"
          >
            <PaperAirplaneIcon class="h-4 w-4" />
          </button>
          <button
            v-if="peerSSHAvailable(peer)"
            type="button"
            class="btn btn-ghost btn-xs btn-square text-primary shrink-0"
            :title="$t('connectViaSSH')"
            :aria-label="$t('connectViaSSH')"
            @click="connectSSH(peer)"
          >
            <CommandLineIcon class="h-4 w-4" />
          </button>
          <button
            type="button"
            class="btn btn-ghost btn-xs btn-square text-base-content/35 shrink-0"
            :aria-label="$t('detailsLabel')"
            @click="openPeerDetail(peer)"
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

    <!-- Dialogs -->
    <TailscalePeerDialog
      v-if="peerDetail"
      v-model="peerDetailOpen"
      :endpoint="endpoint"
      :peer="peerDetail"
      :is-self="peerDetail.stableID === endpoint.self?.stableID"
      :can-send-files="canSendFiles(peerDetail)"
      @connect-ssh="onPeerDetailConnectSSH(peerDetail)"
      @edit-ssh="onPeerDetailEditSSH(peerDetail)"
      @pick-files="onPeerDetailPickFiles(peerDetail)"
      @send-files="onPeerDetailSendFiles(peerDetail, $event)"
    />

    <TailscaleSSHDialog
      v-if="sshPromptPeer"
      v-model="sshPromptOpen"
      :peer="sshPromptPeer"
      @connect="onSSHPromptConnect"
    />

    <TailscaleExitNodeDialog
      v-model="exitPickerOpen"
      :endpoint="endpoint"
      :candidates="exitCandidates"
    />

    <TailscaleCertDialog
      v-model="certDialogOpen"
      :endpoint="endpoint"
    />

    <TaildropDialog
      v-model="taildropOpen"
      :endpoint="endpoint"
    />

    <DialogWrapper
      v-model="authQROpen"
      :title="$t('authURL')"
    >
      <div
        v-if="safeAuthUrl"
        class="flex flex-col items-center gap-3"
      >
        <QRCodeView :value="safeAuthUrl" />
        <a
          :href="safeAuthUrl"
          target="_blank"
          rel="noopener noreferrer"
          class="link link-primary text-xs break-all"
        >
          {{ safeAuthUrl }}
        </a>
      </div>
    </DialogWrapper>

    <input
      ref="fileInput"
      type="file"
      multiple
      class="hidden"
      @change="onFilesPicked"
    />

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
  tailscaleSessionId,
} from '@/assembly/singbox-tailscale'
import DialogWrapper from '@/components/common/DialogWrapper.vue'
import TextInput from '@/components/common/TextInput.vue'
import TaildropDialog from '@/components/tailscale/TaildropDialog.vue'
import TailscaleCertDialog from '@/components/tailscale/TailscaleCertDialog.vue'
import TailscaleExitNodeDialog from '@/components/tailscale/TailscaleExitNodeDialog.vue'
import TailscalePeerDialog from '@/components/tailscale/TailscalePeerDialog.vue'
import TailscaleSSHDialog from '@/components/tailscale/TailscaleSSHDialog.vue'
import type { TailscaleEndpointStatus, TailscalePeer } from '@/gen/daemon/started_service_pb'
import { showConfirmDialog } from '@/helper/confirm-dialog'
import { notifyRequestError } from '@/helper/request-error'
import {
  allPeers,
  buildSSHSession,
  clearSSHPrefs,
  copyWithToast,
  peerDisplayName,
  peerMatchesQuery,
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
import { useEventListener } from '@vueuse/core'
import { computed, defineAsyncComponent, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

const QRCodeView = defineAsyncComponent(() => import('@/components/tailscale/QRCodeView.vue'))
const TerminalPanel = defineAsyncComponent(() => import('@/components/tailscale/TerminalPanel.vue'))

const props = defineProps<{
  endpoint: TailscaleEndpointStatus
}>()

const { t } = useI18n()

// This view is keyed on the session, so the id is fixed for its lifetime. Work that
// resumes after an external await must check it before calling the backend.
const sessionId = tailscaleSessionId.value
const isCurrentSession = () => sessionId === tailscaleSessionId.value

const peerQuery = ref('')
const onlineOnly = ref(false)

const safeAuthUrl = computed(() => {
  const raw = props.endpoint.authURL
  if (!raw) return ''
  try {
    const parsed = new URL(raw)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : ''
  } catch {
    return ''
  }
})

const totalPeers = computed(() => allPeers(props.endpoint).length)

const filteredGroups = computed(() => {
  const query = peerQuery.value.trim().toLowerCase()
  return props.endpoint.userGroups
    .map((group) => ({
      ...group,
      peers: group.peers.filter(
        (peer) => (!onlineOnly.value || peer.online) && peerMatchesQuery(peer, query),
      ),
    }))
    .filter((group) => group.peers.length > 0)
})

const exitCandidates = computed(() =>
  props.endpoint.backendState === 'Running'
    ? allPeers(props.endpoint).filter((peer) => peer.exitNodeOption)
    : [],
)

const findPeer = (stableID: string) =>
  props.endpoint.self?.stableID === stableID
    ? props.endpoint.self
    : allPeers(props.endpoint).find((peer) => peer.stableID === stableID)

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

const confirmLogout = async () => {
  const tag = props.endpoint.endpointTag
  const { confirmed } = await showConfirmDialog({
    title: t('logout'),
    message: t('logoutConfirm', { name: tag || t('tailscale') }),
    confirmButtonClass: 'btn-error',
  })
  if (!confirmed || !isCurrentSession()) return
  logoutTailscale(tag).catch(notifyRequestError)
}

// --- Dialogs ---
const authQROpen = ref(false)
// The auth URL goes away once login completes.
watch(safeAuthUrl, (url) => {
  if (!url) authQROpen.value = false
})
const exitPickerOpen = ref(false)
const certDialogOpen = ref(false)
const taildropOpen = ref(false)

// Peer dialogs keep only the peer id, read the live peer from the endpoint status,
// and close when the peer disappears.
const peerDetailID = ref('')
const peerDetailOpen = ref(false)
const peerDetail = computed(() => findPeer(peerDetailID.value))
watch(peerDetail, (peer) => {
  if (!peer) peerDetailOpen.value = false
})

const openPeerDetail = (peer: TailscalePeer) => {
  peerDetailID.value = peer.stableID
  peerDetailOpen.value = true
}

// --- SSH ---
const sshPromptID = ref('')
const sshPromptOpen = ref(false)
const sshPromptPeer = computed(() => {
  const peer = findPeer(sshPromptID.value)
  return peer && peerSSHAvailable(peer) ? peer : undefined
})
watch(sshPromptPeer, (peer) => {
  if (!peer) sshPromptOpen.value = false
})

const sshLaunch = ref<SSHSessionOptions & { seq: number }>()
let sshSeq = 0

const launchSSH = (peer: TailscalePeer, username: string, terminalType: string) => {
  sshSeq += 1
  sshLaunch.value = {
    ...buildSSHSession(props.endpoint.endpointTag, peer, username, terminalType),
    seq: sshSeq,
  }
}

const openSSHPrompt = (peer: TailscalePeer) => {
  sshPromptID.value = peer.stableID
  sshPromptOpen.value = true
}

const connectSSH = (peer: TailscalePeer) => {
  const prefs = sshPrefs.value[peer.stableID]
  if (prefs?.remember) {
    launchSSH(peer, prefs.username, prefs.terminalType)
  } else {
    openSSHPrompt(peer)
  }
}

const onSSHPromptConnect = (username: string, terminalType: string, remember: boolean) => {
  const peer = sshPromptPeer.value
  if (!peer) return
  if (remember) {
    saveSSHPrefs(peer.stableID, { username, terminalType, remember })
  } else {
    clearSSHPrefs(peer.stableID)
  }
  launchSSH(peer, username, terminalType)
}

const onPeerDetailConnectSSH = (peer: TailscalePeer) => {
  peerDetailOpen.value = false
  connectSSH(peer)
}

const onPeerDetailEditSSH = (peer: TailscalePeer) => {
  peerDetailOpen.value = false
  openSSHPrompt(peer)
}

// --- Taildrop ---
const taildropSupported = computed(() => can('taildrop'))

const canSendFiles = (peer: TailscalePeer): boolean =>
  taildropSupported.value && props.endpoint.canShareFiles && peer.online && peer.canReceiveFiles

const sendSessions = computed(() => taildropSendSessions(props.endpoint.endpointTag))

const taildropVisible = computed(
  () =>
    taildropSupported.value &&
    props.endpoint.backendState === 'Running' &&
    (props.endpoint.canShareFiles ||
      props.endpoint.waitingFileCount > 0 ||
      props.endpoint.receivingFileCount > 0 ||
      sendSessions.value.length > 0),
)

const taildropSummary = computed(() => {
  const { receivingFileCount, waitingFileCount } = props.endpoint
  if (receivingFileCount > 0) return t('taildropReceiving')
  if (sendSessions.value.some((session) => !session.finished)) return t('taildropSending')
  if (waitingFileCount > 0)
    return t('taildropFileCount', { count: waitingFileCount }, waitingFileCount)
  return ''
})

const sendFiles = (peer: TailscalePeer, files: File[]) => {
  if (files.length === 0) return
  startTaildropSend(props.endpoint.endpointTag, peer.stableID, peerDisplayName(peer), files)
  taildropOpen.value = true
}

const fileInput = useTemplateRef<HTMLInputElement>('fileInput')
let pickPeerID = ''

const pickFiles = (peer: TailscalePeer) => {
  const input = fileInput.value
  if (!input) return
  pickPeerID = peer.stableID
  input.value = ''
  input.click()
}

const onFilesPicked = (event: Event) => {
  const peer = findPeer(pickPeerID)
  if (!peer || !isCurrentSession()) return
  sendFiles(peer, Array.from((event.target as HTMLInputElement).files ?? []))
}

const onPeerDetailPickFiles = (peer: TailscalePeer) => {
  peerDetailOpen.value = false
  pickFiles(peer)
}

const onPeerDetailSendFiles = (peer: TailscalePeer, files: File[]) => {
  peerDetailOpen.value = false
  sendFiles(peer, files)
}

const dropTarget = ref('')

const onPeerDragOver = (event: DragEvent, peer: TailscalePeer) => {
  if (!canSendFiles(peer) || !event.dataTransfer?.types.includes('Files')) return
  event.preventDefault()
  event.dataTransfer.dropEffect = 'copy'
  dropTarget.value = peer.stableID
}

const onPeerDragLeave = (event: DragEvent, peer: TailscalePeer) => {
  const related = event.relatedTarget
  if (related instanceof Node && (event.currentTarget as HTMLElement).contains(related)) return
  if (dropTarget.value === peer.stableID) dropTarget.value = ''
}

const onPeerDrop = (event: DragEvent, peer: TailscalePeer) => {
  if (!canSendFiles(peer)) return
  event.preventDefault()
  dropTarget.value = ''
  sendFiles(peer, Array.from(event.dataTransfer?.files ?? []))
}

// A file dropped outside a drop target would make the browser navigate to it,
// unloading the app along with running transfers and SSH sessions.
useEventListener(window, ['dragover', 'drop'], (event: DragEvent) => {
  if (event.defaultPrevented || !event.dataTransfer?.types.includes('Files')) return
  event.preventDefault()
  event.dataTransfer.dropEffect = 'none'
})
</script>
