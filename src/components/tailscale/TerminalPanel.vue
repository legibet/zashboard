<template>
  <!-- Mounted outside the page so page swipes and their transform cannot reach the terminal. -->
  <Teleport to="#app-content">
    <div
      class="bg-base-100 fixed inset-0 z-50 flex flex-col"
      :style="{ height: `${viewportHeight}px` }"
    >
      <header
        class="border-base-content/10 bg-base-200 flex shrink-0 items-center gap-1 border-b px-2 py-1.5"
      >
        <button
          type="button"
          class="btn btn-ghost btn-xs btn-square shrink-0"
          :aria-label="t('close')"
          :title="t('close')"
          @click="emit('close')"
        >
          <XMarkIcon class="h-4 w-4" />
        </button>

        <div
          class="scrollbar-hidden flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
          role="tablist"
        >
          <div
            v-for="session in sessions"
            :key="session.id"
            role="tab"
            :aria-selected="session.id === activeId"
            class="flex max-w-44 shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-xs transition-colors"
            :class="
              session.id === activeId
                ? 'bg-base-100 text-base-content font-medium shadow-xs'
                : 'text-base-content/70 hover:bg-base-100/60'
            "
            @click="activeId = session.id"
          >
            <span class="truncate">{{ session.title }}</span>
            <button
              type="button"
              class="btn btn-ghost btn-xs h-4 min-h-0 w-4 shrink-0 p-0"
              :aria-label="t('disconnect')"
              :title="t('disconnect')"
              @click.stop="closeSession(session.id)"
            >
              <XMarkIcon class="h-3 w-3" />
            </button>
          </div>
        </div>

        <div class="dropdown dropdown-end shrink-0">
          <button
            type="button"
            tabindex="0"
            class="btn btn-ghost btn-xs gap-1 font-mono"
            :aria-label="t('terminalFontSize')"
            :title="t('terminalFontSize')"
          >
            <span>Aa</span>
            <span class="text-base-content/70">{{ fontSize }}</span>
          </button>
          <div
            tabindex="0"
            class="dropdown-content bg-base-200 border-base-content/10 z-10 mt-1 flex items-center gap-1 rounded-lg border p-1.5 shadow-lg"
          >
            <button
              type="button"
              class="btn btn-ghost btn-xs px-2 font-mono"
              :disabled="fontSize <= MIN_FONT_SIZE"
              @click="changeFontSize(-1)"
            >
              A-
            </button>
            <span class="min-w-6 text-center font-mono text-xs">{{ fontSize }}</span>
            <button
              type="button"
              class="btn btn-ghost btn-xs px-2 font-mono"
              :disabled="fontSize >= MAX_FONT_SIZE"
              @click="changeFontSize(1)"
            >
              A+
            </button>
          </div>
        </div>

        <div class="dropdown dropdown-end shrink-0">
          <button
            type="button"
            tabindex="0"
            class="btn btn-ghost btn-xs btn-square"
            :aria-label="t('newSession')"
            :title="t('newSession')"
          >
            <PlusIcon class="h-4 w-4" />
          </button>
          <ul
            tabindex="0"
            class="dropdown-content menu bg-base-200 border-base-content/10 z-10 mt-1 max-h-64 w-56 flex-nowrap overflow-y-auto rounded-lg border p-1 shadow-lg"
          >
            <li v-if="activeSession">
              <button
                type="button"
                class="text-xs"
                @click="launchFromDropdown(duplicateOptions(activeSession.options))"
              >
                <span class="truncate">{{ formatSessionTitle(activeSession.options) }}</span>
              </button>
            </li>
            <li
              v-if="activeSession && rememberedPeers.length > 0"
              class="menu-title px-2 py-1 text-[10px]"
            >
              {{ t('newSession') }}
            </li>
            <li
              v-for="peer in rememberedPeers"
              :key="peer.key"
            >
              <button
                type="button"
                class="text-xs"
                @click="launchFromDropdown(peer.options)"
              >
                <span class="truncate">{{ peer.label }}</span>
              </button>
            </li>
          </ul>
        </div>
      </header>

      <div
        v-if="activeAuthUrl"
        class="bg-warning/15 border-warning/30 flex shrink-0 items-center gap-2 border-b px-3 py-1.5 text-xs"
      >
        <span class="font-medium">{{ t('sshAuthRequired') }}</span>
        <span class="text-base-content/70 min-w-0 flex-1 truncate font-mono">
          {{ activeAuthUrl }}
        </span>
        <a
          :href="activeAuthUrl"
          target="_blank"
          rel="noopener noreferrer"
          class="btn btn-primary btn-xs shrink-0"
        >
          {{ t('openAuthURL') }}
        </a>
        <button
          type="button"
          class="btn btn-ghost btn-xs btn-square shrink-0"
          :aria-label="t('close')"
          @click="dismissAuthBanner"
        >
          <XMarkIcon class="h-3.5 w-3.5" />
        </button>
      </div>

      <div
        v-if="activeStatus"
        class="border-base-content/10 bg-base-200/70 text-base-content/70 shrink-0 truncate border-b px-3 py-1 text-xs"
      >
        {{ activeStatus }}
      </div>

      <div class="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <TerminalSession
          v-for="session in sessions"
          :key="session.id"
          v-show="session.id === activeId"
          :session="session.options"
          :active="session.id === activeId"
          :font-size="fontSize"
          @title-change="onTitleChange(session, $event)"
          @status-change="session.status = $event"
          @auth-banner-url="session.authUrl = $event"
          @exit="onSessionExit(session.id, $event)"
        />
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { tailscaleEndpoints } from '@/assembly/singbox-tailscale'
import TerminalSession from '@/components/tailscale/TerminalSession.vue'
import { useStorage } from '@/composables/use-storage'
import {
  allPeers,
  buildSSHSession,
  peerDisplayName,
  peerSSHAddress,
  peerSSHAvailable,
  SSH_DEFAULT_TERMINAL_TYPE,
  SSH_DEFAULT_USERNAME,
  sshPrefs,
  type SSHSessionOptions,
} from '@/helper/tailscale-ssh'
import { PlusIcon, XMarkIcon } from '@heroicons/vue/24/outline'
import { useEventListener } from '@vueuse/core'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

const MIN_FONT_SIZE = 11
const MAX_FONT_SIZE = 18
const CLEAN_EXIT_CLOSE_MS = 1000

interface SessionTab {
  id: number
  title: string
  status: string
  authUrl: string
  options: SSHSessionOptions
}

const props = defineProps<{
  launch: SSHSessionOptions & { seq: number }
}>()

const emit = defineEmits<{
  close: []
}>()

// Size the panel to the visual viewport so the bottom rows and the symbol bar stay above
// the on-screen keyboard; iOS shrinks only the visual viewport, not the layout viewport.
const viewportHeight = ref(0)
const updateViewportHeight = () => {
  const viewport = window.visualViewport
  viewportHeight.value = Math.round(viewport?.height ?? window.innerHeight)
  // iOS scrolls the layout viewport to reveal the focused input; keep the panel pinned.
  if (viewport && viewport.offsetTop !== 0) window.scrollTo(0, 0)
}
updateViewportHeight()
useEventListener(window.visualViewport, ['resize', 'scroll'], updateViewportHeight)

const { t } = useI18n()
const fontSize = useStorage('config/tailscale-terminal-font-size', 13)

const sessions = ref<SessionTab[]>([])
const activeId = ref<number>(0)
let nextSessionId = 1
const exitTimers = new Map<number, ReturnType<typeof setTimeout>>()

const formatSessionTitle = (options: SSHSessionOptions) => {
  const host = options.peerName || options.peerAddress
  return options.username ? `${options.username}@${host}` : host
}

const duplicateOptions = (options: SSHSessionOptions): SSHSessionOptions => ({
  endpointTag: options.endpointTag,
  peerAddress: options.peerAddress,
  peerName: options.peerName,
  username: options.username,
  terminalType: options.terminalType,
  hostKeys: [...options.hostKeys],
})

const addSession = (options: SSHSessionOptions) => {
  const copy = duplicateOptions(options)
  const id = nextSessionId++
  sessions.value.push({
    id,
    title: formatSessionTitle(copy),
    status: '',
    authUrl: '',
    options: copy,
  })
  activeId.value = id
}

const clearExitTimer = (id: number) => {
  const timer = exitTimers.get(id)
  if (!timer) return
  clearTimeout(timer)
  exitTimers.delete(id)
}

const closeSession = (id: number) => {
  clearExitTimer(id)
  const index = sessions.value.findIndex((s) => s.id === id)
  if (index === -1) return
  sessions.value.splice(index, 1)
  if (sessions.value.length === 0) {
    emit('close')
    return
  }
  if (activeId.value === id) {
    const next = sessions.value[Math.min(index, sessions.value.length - 1)]
    activeId.value = next.id
  }
}

const onTitleChange = (session: SessionTab, title: string) => {
  if (title) session.title = title
}

const onSessionExit = (id: number, clean: boolean) => {
  if (!clean) return
  clearExitTimer(id)
  exitTimers.set(
    id,
    setTimeout(() => closeSession(id), CLEAN_EXIT_CLOSE_MS),
  )
}

const activeSession = computed(() => sessions.value.find((s) => s.id === activeId.value))
const activeAuthUrl = computed(() => activeSession.value?.authUrl ?? '')
const activeStatus = computed(() => activeSession.value?.status ?? '')

const dismissAuthBanner = () => {
  if (activeSession.value) activeSession.value.authUrl = ''
}

const changeFontSize = (delta: number) => {
  const next = Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, fontSize.value + delta))
  fontSize.value = next
}

const rememberedPeers = computed(() => {
  const items: { key: string; label: string; options: SSHSessionOptions }[] = []
  for (const endpoint of tailscaleEndpoints.value) {
    for (const peer of allPeers(endpoint)) {
      if (!peerSSHAvailable(peer)) continue
      const prefs = sshPrefs.value[peer.stableID]
      if (!prefs?.remember) continue
      const username = prefs.username || SSH_DEFAULT_USERNAME
      const terminalType = prefs.terminalType || SSH_DEFAULT_TERMINAL_TYPE
      const host = peerDisplayName(peer) || peerSSHAddress(peer)
      items.push({
        key: `${endpoint.endpointTag}:${peer.stableID}`,
        label: `${username}@${host}`,
        options: buildSSHSession(endpoint.endpointTag, peer, username, terminalType),
      })
    }
  }
  return items
})

const launchFromDropdown = (options: SSHSessionOptions) => {
  addSession(options)
  ;(document.activeElement as HTMLElement | null)?.blur()
}

watch(
  () => props.launch.seq,
  () => {
    addSession(props.launch)
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  for (const timer of exitTimers.values()) {
    clearTimeout(timer)
  }
  exitTimers.clear()
})
</script>
