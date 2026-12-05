<template>
  <DialogWrapper
    v-model="isOpen"
    :title="$t('exitNode')"
    box-class="max-w-md"
  >
    <div class="flex flex-col gap-3">
      <label class="input input-sm w-full">
        <MagnifyingGlassIcon class="h-4 w-4 shrink-0 opacity-60" />
        <input
          v-model="searchQuery"
          type="text"
          class="grow"
          :placeholder="$t('search')"
        />
      </label>

      <div class="flex max-h-80 flex-col gap-1 overflow-y-auto">
        <button
          type="button"
          class="hover:bg-base-200 flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left transition-colors"
          :class="!currentExitNodeID && 'bg-base-200/70 font-medium'"
          :disabled="submitting"
          @click="selectExitNode('')"
        >
          <span class="bg-base-content/25 h-2 w-2 shrink-0 rounded-full" />
          <span class="min-w-0 flex-1 truncate text-sm">
            {{ $t('disabledLabel') }}
          </span>
          <CheckIcon
            v-if="!currentExitNodeID"
            class="text-primary h-4 w-4 shrink-0"
          />
        </button>

        <button
          v-for="peer in filteredCandidates"
          :key="peer.stableID"
          type="button"
          class="hover:bg-base-200 flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left transition-colors"
          :class="currentExitNodeID === peer.stableID && 'bg-base-200/70 font-medium'"
          :disabled="submitting"
          @click="selectExitNode(peer.stableID)"
        >
          <span
            class="h-2 w-2 shrink-0 rounded-full"
            :class="peer.online ? 'bg-success' : 'bg-base-content/30'"
          />
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm">
              {{ peerDisplayName(peer) }}
            </span>
            <span
              v-if="peer.tailscaleIPs[0]"
              class="text-base-content/50 block truncate font-mono text-xs"
            >
              {{ peer.tailscaleIPs[0] }}
            </span>
          </span>
          <CheckIcon
            v-if="currentExitNodeID === peer.stableID"
            class="text-primary h-4 w-4 shrink-0"
          />
        </button>

        <div
          v-if="filteredCandidates.length === 0"
          class="text-base-content/50 py-6 text-center text-sm"
        >
          {{ $t('noData') }}
        </div>
      </div>
    </div>
  </DialogWrapper>
</template>

<script setup lang="ts">
import { setTailscaleExitNode, tailscaleSessionId } from '@/assembly/singbox-tailscale'
import DialogWrapper from '@/components/common/DialogWrapper.vue'
import type { TailscaleEndpointStatus, TailscalePeer } from '@/gen/daemon/started_service_pb'
import { showNotification } from '@/helper/notification'
import { getRequestErrorMessage } from '@/helper/request-error'
import { peerDisplayName } from '@/helper/tailscale-ssh'
import { CheckIcon, MagnifyingGlassIcon } from '@heroicons/vue/24/outline'
import { computed, ref, watch } from 'vue'

const props = defineProps<{
  endpoint: TailscaleEndpointStatus
  candidates: TailscalePeer[]
}>()

const isOpen = defineModel<boolean>()

const searchQuery = ref('')
const submitting = ref(false)

const currentExitNodeID = computed(() => props.endpoint.exitNode?.stableID ?? '')

const filteredCandidates = computed(() => {
  const query = searchQuery.value.trim().toLowerCase()
  if (!query) return props.candidates

  return props.candidates.filter(
    (peer) =>
      peerDisplayName(peer).toLowerCase().includes(query) ||
      peer.hostName.toLowerCase().includes(query) ||
      peer.dnsName.toLowerCase().includes(query) ||
      peer.tailscaleIPs.some((ip) => ip.toLowerCase().includes(query)),
  )
})

watch(isOpen, (open) => {
  if (open) {
    searchQuery.value = ''
  }
})

watch(tailscaleSessionId, () => {
  isOpen.value = false
})

const selectExitNode = async (stableID: string) => {
  if (submitting.value) return
  const originSession = tailscaleSessionId.value
  submitting.value = true
  try {
    await setTailscaleExitNode(props.endpoint.endpointTag, stableID, originSession)
    if (originSession === tailscaleSessionId.value) {
      isOpen.value = false
    }
  } catch (error) {
    if (originSession === tailscaleSessionId.value) {
      showNotification({
        content: getRequestErrorMessage(error),
        type: 'alert-error',
        plainText: true,
      })
    }
  } finally {
    submitting.value = false
  }
}
</script>
