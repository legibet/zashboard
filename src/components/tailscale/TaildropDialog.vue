<template>
  <DialogWrapper
    v-model="isOpen"
    :title="$t('taildrop')"
    box-class="max-w-lg"
  >
    <template #title-right>
      <button
        v-if="inboxFiles.length > 0"
        type="button"
        class="btn btn-ghost btn-xs text-error absolute top-2 right-10"
        :disabled="deletingAll"
        @click="handleDeleteAll"
      >
        <TrashIcon class="h-3.5 w-3.5" />
        <span>{{ $t('deleteAll') }}</span>
      </button>
    </template>

    <div class="flex flex-col gap-4">
      <!-- Outgoing -->
      <section
        v-if="sendSessions.length > 0"
        class="flex flex-col gap-2"
      >
        <div class="text-base-content/60 px-1 text-xs font-medium">
          {{ $t('taildropSending') }}
        </div>
        <div
          v-for="session in sendSessions"
          :key="session.id"
          class="bg-base-200/50 flex flex-col gap-2 rounded-xl p-3"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="truncate text-xs font-medium">
              {{ $t('taildropTo', { name: session.peerName }) }}
            </span>
            <button
              type="button"
              class="btn btn-ghost btn-xs btn-square shrink-0"
              :aria-label="session.finished ? $t('close') : $t('cancel')"
              @click="dismissTaildropSend(session.id)"
            >
              <XMarkIcon class="h-3.5 w-3.5" />
            </button>
          </div>

          <div
            v-for="file in session.files"
            :key="file.name"
            class="flex flex-col gap-1"
          >
            <div class="flex items-center justify-between gap-2 text-xs">
              <span class="min-w-0 flex-1 truncate">{{ file.name }}</span>
              <span class="text-base-content/60 shrink-0 tabular-nums">
                {{ prettyBytesHelper(file.sentBytes) }} / {{ prettyBytesHelper(file.size) }}
              </span>
            </div>
            <progress
              v-if="!session.finished"
              class="progress progress-primary h-1.5 w-full"
              :value="file.completed ? Math.max(file.size, 1) : file.sentBytes"
              :max="Math.max(file.size, 1)"
            />
          </div>

          <div
            v-if="session.error"
            class="text-error text-xs break-all"
          >
            {{ session.error }}
          </div>
        </div>
      </section>

      <!-- Incoming -->
      <section
        v-if="receivingFiles.length > 0"
        class="flex flex-col gap-2"
      >
        <div class="text-base-content/60 px-1 text-xs font-medium">
          {{ $t('taildropReceiving') }}
        </div>
        <div class="bg-base-200/50 divide-base-content/10 divide-y rounded-xl">
          <div
            v-for="item in receivingFiles"
            :key="`${item.senderID}-${item.name}`"
            class="flex flex-col gap-1.5 px-3 py-2.5"
          >
            <div class="flex items-center justify-between gap-2">
              <div class="min-w-0 flex-1">
                <div class="truncate text-sm font-medium">{{ item.name }}</div>
                <div class="text-base-content/50 flex flex-wrap items-center gap-x-2 text-xs">
                  <span v-if="item.senderName">
                    {{ $t('taildropFrom', { name: item.senderName }) }}
                  </span>
                  <span class="tabular-nums">
                    {{ prettyBytesHelper(Number(item.receivedBytes)) }} /
                    {{ prettyBytesHelper(Number(item.size)) }}
                  </span>
                </div>
              </div>
              <button
                type="button"
                class="btn btn-ghost btn-xs btn-square shrink-0"
                :title="$t('cancel')"
                :aria-label="$t('cancel')"
                @click="handleCancelReceiving(item)"
              >
                <XMarkIcon class="h-4 w-4" />
              </button>
            </div>
            <progress
              class="progress progress-primary h-1.5 w-full"
              :value="Number(item.receivedBytes)"
              :max="Math.max(Number(item.size), 1)"
            />
          </div>
        </div>
      </section>

      <!-- Inbox -->
      <section class="flex flex-col gap-2">
        <div class="text-base-content/60 px-1 text-xs font-medium">
          {{ $t('taildropFiles') }}
        </div>

        <div
          v-if="inboxFiles.length > 0"
          class="bg-base-200/50 divide-base-content/10 divide-y rounded-xl"
        >
          <div
            v-for="file in inboxFiles"
            :key="file.name"
            class="flex flex-col gap-1.5 px-3 py-2.5"
          >
            <div class="flex items-center justify-between gap-2">
              <div class="min-w-0 flex-1">
                <div class="truncate text-sm font-medium">{{ file.name }}</div>
                <div class="text-base-content/50 flex flex-wrap items-center gap-x-2 text-xs">
                  <span class="tabular-nums">{{ prettyBytesHelper(Number(file.size)) }}</span>
                  <span v-if="file.senderName">
                    {{ $t('taildropFrom', { name: file.senderName }) }}
                  </span>
                  <span v-if="file.modifiedAt > 0n">
                    {{ fromNow(Number(file.modifiedAt) * 1000) }}
                  </span>
                </div>
              </div>

              <div class="flex shrink-0 items-center gap-1">
                <button
                  v-if="downloads.has(downloadKey(endpoint.endpointTag, file.name))"
                  type="button"
                  class="btn btn-ghost btn-xs btn-square"
                  :title="$t('cancel')"
                  :aria-label="$t('cancel')"
                  @click="cancelDownload(endpoint.endpointTag, file.name)"
                >
                  <XMarkIcon class="h-4 w-4" />
                </button>
                <button
                  v-else
                  type="button"
                  class="btn btn-ghost btn-xs btn-square text-primary"
                  :title="$t('download')"
                  :aria-label="$t('download')"
                  @click="handleDownload(file)"
                >
                  <ArrowDownTrayIcon class="h-4 w-4" />
                </button>
                <button
                  type="button"
                  class="btn btn-ghost btn-xs btn-square text-error"
                  :title="$t('delete')"
                  :aria-label="$t('delete')"
                  @click="handleDeleteFile(file.name)"
                >
                  <TrashIcon class="h-4 w-4" />
                </button>
              </div>
            </div>

            <progress
              v-if="downloads.get(downloadKey(endpoint.endpointTag, file.name))"
              class="progress progress-primary h-1.5 w-full"
              :value="downloads.get(downloadKey(endpoint.endpointTag, file.name))!.received"
              :max="Math.max(downloads.get(downloadKey(endpoint.endpointTag, file.name))!.total, 1)"
            />
          </div>
        </div>

        <div
          v-else-if="sendSessions.length === 0 && receivingFiles.length === 0"
          class="text-base-content/50 py-8 text-center text-sm"
        >
          {{ $t('taildropEmpty') }}
        </div>
        <div
          v-else
          class="text-base-content/50 py-4 text-center text-xs"
        >
          {{ $t('taildropEmpty') }}
        </div>
      </section>
    </div>
  </DialogWrapper>
</template>

<script setup lang="ts">
import {
  cancelTaildropReceiving,
  deleteTaildropFile,
  dismissTaildropSend,
  downloadTaildropFileStream,
  markTaildropInboxRead,
  subscribeTaildropInbox,
  taildropSendSessions,
  tailscaleSessionId,
  type StreamHandle,
} from '@/assembly/singbox-tailscale'
import DialogWrapper from '@/components/common/DialogWrapper.vue'
import type {
  TaildropFile,
  TaildropReceivingFile,
  TailscaleEndpointStatus,
} from '@/gen/daemon/started_service_pb'
import { showNotification } from '@/helper/notification'
import { getRequestErrorMessage } from '@/helper/request-error'
import { fromNow, prettyBytesHelper } from '@/helper/utils'
import { ArrowDownTrayIcon, TrashIcon, XMarkIcon } from '@heroicons/vue/24/outline'
import { computed, onBeforeUnmount, ref, watch } from 'vue'

const BLOB_FLUSH_BYTES = 8 * 1024 * 1024

const props = defineProps<{
  endpoint: TailscaleEndpointStatus
}>()

const isOpen = defineModel<boolean>()

interface DownloadState {
  controller: AbortController
  received: number
  total: number
}

const inboxFiles = ref<TaildropFile[]>([])
const receivingFiles = ref<TaildropReceivingFile[]>([])
const deletingAll = ref(false)
const downloads = ref<Map<string, DownloadState>>(new Map())

const sendSessions = computed(() => taildropSendSessions(props.endpoint.endpointTag))

let inboxHandle: StreamHandle | null = null

const stopInboxSubscription = () => {
  inboxHandle?.close()
  inboxHandle = null
}

const startInboxSubscription = (tag: string, sessionId: number) => {
  stopInboxSubscription()
  if (!tag) return

  void markTaildropInboxRead(tag, sessionId).catch(() => {})
  inboxHandle = subscribeTaildropInbox(
    tag,
    (inbox) => {
      if (sessionId !== tailscaleSessionId.value) return
      inboxFiles.value = inbox.files
      receivingFiles.value = inbox.receiving
      if (isOpen.value && inbox.files.length > 0) {
        void markTaildropInboxRead(tag, sessionId).catch(() => {})
      }
    },
    (error) => {
      if (sessionId !== tailscaleSessionId.value) return
      showNotification({
        content: getRequestErrorMessage(error),
        type: 'alert-error',
        plainText: true,
      })
    },
    sessionId,
  )
}

const cancelAllDownloads = () => {
  for (const entry of downloads.value.values()) {
    entry.controller.abort()
  }
  downloads.value = new Map()
}

watch(
  [isOpen, () => props.endpoint.endpointTag] as const,
  ([open, tag]) => {
    if (open) {
      startInboxSubscription(tag, tailscaleSessionId.value)
    } else {
      stopInboxSubscription()
      inboxFiles.value = []
      receivingFiles.value = []
    }
  },
  { immediate: true },
)

watch(tailscaleSessionId, () => {
  stopInboxSubscription()
  cancelAllDownloads()
  inboxFiles.value = []
  receivingFiles.value = []
  isOpen.value = false
})

onBeforeUnmount(() => {
  stopInboxSubscription()
  cancelAllDownloads()
})

const downloadKey = (tag: string, name: string) => `${tag}\0${name}`

const handleDownload = async (file: TaildropFile) => {
  const tag = props.endpoint.endpointTag
  const key = downloadKey(tag, file.name)
  if (downloads.value.has(key)) return

  const originSession = tailscaleSessionId.value
  const controller = new AbortController()
  const initialTotal = Number(file.size)
  const next = new Map(downloads.value)
  next.set(key, { controller, received: 0, total: initialTotal })
  downloads.value = next

  const blobParts: BlobPart[] = []
  let pendingChunks: BlobPart[] = []
  let pendingBytes = 0
  let receivedBytes = 0

  try {
    for await (const chunk of downloadTaildropFileStream(
      tag,
      file.name,
      controller.signal,
      originSession,
    )) {
      if (controller.signal.aborted || originSession !== tailscaleSessionId.value) break

      if (chunk.data.byteLength > 0) {
        const copy = new Uint8Array(chunk.data)
        pendingChunks.push(copy)
        pendingBytes += copy.byteLength
        receivedBytes += copy.byteLength

        if (pendingBytes >= BLOB_FLUSH_BYTES) {
          blobParts.push(new Blob(pendingChunks))
          pendingChunks = []
          pendingBytes = 0
        }
      }

      const total = chunk.size > 0n ? Number(chunk.size) : initialTotal
      const current = downloads.value.get(key)
      if (current && current.controller === controller) {
        current.received = receivedBytes
        current.total = total
      }
    }

    if (controller.signal.aborted || originSession !== tailscaleSessionId.value) return

    if (pendingChunks.length > 0) {
      blobParts.push(new Blob(pendingChunks))
      pendingChunks = []
    }

    const blob = new Blob(blobParts, { type: 'application/octet-stream' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = file.name
    link.click()
    URL.revokeObjectURL(url)
  } catch (error) {
    if (!controller.signal.aborted && originSession === tailscaleSessionId.value) {
      showNotification({
        content: getRequestErrorMessage(error),
        type: 'alert-error',
        plainText: true,
      })
    }
  } finally {
    const current = downloads.value.get(key)
    if (current?.controller === controller) {
      const rest = new Map(downloads.value)
      rest.delete(key)
      downloads.value = rest
    }
  }
}

const cancelDownload = (tag: string, name: string) => {
  const key = downloadKey(tag, name)
  const entry = downloads.value.get(key)
  if (!entry) return
  entry.controller.abort()
  const rest = new Map(downloads.value)
  rest.delete(key)
  downloads.value = rest
}

const handleDeleteFile = async (name: string) => {
  const originSession = tailscaleSessionId.value
  try {
    await deleteTaildropFile(props.endpoint.endpointTag, name, originSession)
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

const handleDeleteAll = async () => {
  if (deletingAll.value || inboxFiles.value.length === 0) return
  const originSession = tailscaleSessionId.value
  deletingAll.value = true
  try {
    const names = inboxFiles.value.map((file) => file.name)
    await Promise.all(
      names.map((name) => deleteTaildropFile(props.endpoint.endpointTag, name, originSession)),
    )
  } catch (error) {
    if (originSession === tailscaleSessionId.value) {
      showNotification({
        content: getRequestErrorMessage(error),
        type: 'alert-error',
        plainText: true,
      })
    }
  } finally {
    deletingAll.value = false
  }
}

const handleCancelReceiving = async (item: TaildropReceivingFile) => {
  const originSession = tailscaleSessionId.value
  try {
    await cancelTaildropReceiving(
      props.endpoint.endpointTag,
      item.senderID,
      item.name,
      originSession,
    )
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
</script>
