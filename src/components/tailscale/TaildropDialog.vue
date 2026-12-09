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
                  v-if="downloadOf(file.name)"
                  type="button"
                  class="btn btn-ghost btn-xs btn-square"
                  :title="$t('cancel')"
                  :aria-label="$t('cancel')"
                  @click="downloadOf(file.name)?.controller.abort()"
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
              v-if="downloadOf(file.name)"
              class="progress progress-primary h-1.5 w-full"
              :value="downloadOf(file.name)?.received"
              :max="Math.max(downloadOf(file.name)?.total ?? 0, 1)"
            />
          </div>
        </div>

        <div
          v-else
          class="text-base-content/50 py-6 text-center text-sm"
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
  type StreamHandle,
} from '@/assembly/singbox-tailscale'
import DialogWrapper from '@/components/common/DialogWrapper.vue'
import type {
  TaildropFile,
  TaildropReceivingFile,
  TailscaleEndpointStatus,
} from '@/gen/daemon/started_service_pb'
import { notifyRequestError } from '@/helper/request-error'
import { downloadBlob, fromNow, prettyBytesHelper } from '@/helper/utils'
import { ArrowDownTrayIcon, TrashIcon, XMarkIcon } from '@heroicons/vue/24/outline'
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'

const BLOB_FLUSH_BYTES = 8 * 1024 * 1024
const PROGRESS_INTERVAL_MS = 200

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
// Keyed by endpoint tag and file name: downloads keep running after the dialog closes,
// while the dialog may be reopened for another endpoint.
const downloads = reactive(new Map<string, DownloadState>())

const sendSessions = computed(() => taildropSendSessions(props.endpoint.endpointTag))

const downloadKey = (name: string) => `${props.endpoint.endpointTag}\0${name}`
const downloadOf = (name: string) => downloads.get(downloadKey(name))

let inboxHandle: StreamHandle | null = null

watch(
  [isOpen, () => props.endpoint.endpointTag] as const,
  ([open, tag]) => {
    inboxHandle?.close()
    inboxHandle = null
    inboxFiles.value = []
    receivingFiles.value = []
    if (!open) return
    inboxHandle = subscribeTaildropInbox(
      tag,
      (inbox) => {
        inboxFiles.value = inbox.files
        receivingFiles.value = inbox.receiving
      },
      notifyRequestError,
    )
  },
  { immediate: true },
)

// Runs again whenever the unread count changes while open, not on every inbox update.
watch(
  () => (isOpen.value ? props.endpoint.unreadFileCount : 0),
  (unread) => {
    if (unread > 0) void markTaildropInboxRead(props.endpoint.endpointTag).catch(() => {})
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  inboxHandle?.close()
  for (const download of downloads.values()) {
    download.controller.abort()
  }
})

const handleDownload = async (file: TaildropFile) => {
  const tag = props.endpoint.endpointTag
  const key = downloadKey(file.name)
  if (downloads.has(key)) return

  const controller = new AbortController()
  const state = reactive<DownloadState>({ controller, received: 0, total: Number(file.size) })
  downloads.set(key, state)

  // No streaming-save API is available everywhere (notably mobile), so buffer the file.
  // Chunks are grouped into larger blobs so the browser can move them off the JS heap.
  const blobParts: BlobPart[] = []
  let pendingChunks: BlobPart[] = []
  let pendingBytes = 0
  let received = 0
  let lastProgressAt = 0

  try {
    for await (const chunk of downloadTaildropFileStream(tag, file.name, controller.signal)) {
      if (chunk.size > 0n) state.total = Number(chunk.size)
      if (chunk.data.byteLength === 0) continue

      const data = new Uint8Array(chunk.data)
      pendingChunks.push(data)
      pendingBytes += data.byteLength
      received += data.byteLength
      if (pendingBytes >= BLOB_FLUSH_BYTES) {
        blobParts.push(new Blob(pendingChunks))
        pendingChunks = []
        pendingBytes = 0
      }

      const now = performance.now()
      if (now - lastProgressAt >= PROGRESS_INTERVAL_MS) {
        lastProgressAt = now
        state.received = received
      }
    }

    if (controller.signal.aborted) return
    blobParts.push(new Blob(pendingChunks))
    downloadBlob(new Blob(blobParts, { type: 'application/octet-stream' }), file.name)
  } catch (error) {
    if (!controller.signal.aborted) notifyRequestError(error)
  } finally {
    downloads.delete(key)
  }
}

const handleDeleteFile = (name: string) => {
  deleteTaildropFile(props.endpoint.endpointTag, name).catch(notifyRequestError)
}

const handleDeleteAll = async () => {
  if (deletingAll.value || inboxFiles.value.length === 0) return
  const tag = props.endpoint.endpointTag
  deletingAll.value = true
  try {
    await Promise.all(inboxFiles.value.map((file) => deleteTaildropFile(tag, file.name)))
  } catch (error) {
    notifyRequestError(error)
  } finally {
    deletingAll.value = false
  }
}

const handleCancelReceiving = (item: TaildropReceivingFile) => {
  cancelTaildropReceiving(props.endpoint.endpointTag, item.senderID, item.name).catch(
    notifyRequestError,
  )
}
</script>
