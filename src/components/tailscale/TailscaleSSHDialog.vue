<template>
  <DialogWrapper
    v-model="isOpen"
    :title="$t('sshConfiguration')"
    box-class="max-w-sm"
    @enter="submit"
  >
    <form
      class="flex flex-col gap-3"
      @submit.prevent="submit"
    >
      <div class="text-base-content/60 truncate text-xs">
        {{ peerDisplayName(peer) }}
      </div>

      <label class="flex flex-col gap-1">
        <span class="text-xs font-medium">{{ $t('username') }}</span>
        <input
          ref="usernameInputRef"
          v-model="username"
          type="text"
          class="input input-sm w-full"
          :placeholder="SSH_DEFAULT_USERNAME"
          autocomplete="username"
        />
      </label>

      <label class="flex flex-col gap-1">
        <span class="text-xs font-medium">{{ $t('terminalType') }}</span>
        <input
          v-model="terminalType"
          type="text"
          class="input input-sm w-full font-mono"
          :placeholder="SSH_DEFAULT_TERMINAL_TYPE"
        />
      </label>

      <label class="flex cursor-pointer items-center gap-2 pt-1 select-none">
        <input
          v-model="remember"
          type="checkbox"
          class="checkbox checkbox-sm"
        />
        <span class="text-xs">{{ $t('rememberSSHOptions') }}</span>
      </label>

      <div class="flex items-center justify-end gap-2 pt-2">
        <button
          type="button"
          class="btn btn-sm"
          @click="isOpen = false"
        >
          {{ $t('cancel') }}
        </button>
        <button
          type="submit"
          class="btn btn-sm btn-primary"
          :disabled="!username.trim()"
        >
          {{ $t('connect') }}
        </button>
      </div>
    </form>
  </DialogWrapper>
</template>

<script setup lang="ts">
import DialogWrapper from '@/components/common/DialogWrapper.vue'
import type { TailscalePeer } from '@/gen/daemon/started_service_pb'
import {
  SSH_DEFAULT_TERMINAL_TYPE,
  SSH_DEFAULT_USERNAME,
  peerDisplayName,
  sshPrefs,
} from '@/helper/tailscale-ssh'
import { nextTick, ref, watch } from 'vue'

const props = defineProps<{
  peer: TailscalePeer
}>()

const isOpen = defineModel<boolean>()

const emit = defineEmits<{
  connect: [username: string, terminalType: string, remember: boolean]
}>()

const usernameInputRef = ref<HTMLInputElement>()
const username = ref(SSH_DEFAULT_USERNAME)
const terminalType = ref(SSH_DEFAULT_TERMINAL_TYPE)
const remember = ref(false)

const loadPrefs = () => {
  const saved = sshPrefs.value[props.peer.stableID]
  username.value = saved?.username || SSH_DEFAULT_USERNAME
  terminalType.value = saved?.terminalType || SSH_DEFAULT_TERMINAL_TYPE
  remember.value = saved?.remember ?? false
}

const focusUsername = () => {
  nextTick(() => {
    usernameInputRef.value?.focus()
    usernameInputRef.value?.select()
  })
}

watch(
  isOpen,
  (open) => {
    if (!open) return
    loadPrefs()
    focusUsername()
  },
  { immediate: true },
)

watch(
  () => props.peer.stableID,
  () => {
    if (!isOpen.value) return
    loadPrefs()
    focusUsername()
  },
)

const submit = () => {
  const user = username.value.trim()
  if (!user) return
  const term = terminalType.value.trim() || SSH_DEFAULT_TERMINAL_TYPE
  emit('connect', user, term, remember.value)
  isOpen.value = false
}
</script>
