import { getSingboxClient } from '@/api/singbox/client'
import {
  runStream,
  serverStream,
  subscribeSingboxStream,
  type StreamHandle,
} from '@/api/singbox/streams'
import { GrpcWebSocketStream, type GrpcStatus } from '@/api/singbox/websocket'
import {
  StartedService,
  TaildropSendClientMessageSchema,
  TaildropSendServerMessageSchema,
  TailscaleSSHClientMessageSchema,
  TailscaleSSHServerMessageSchema,
  type TaildropInbox,
  type TailscaleEndpointStatus,
  type TailscaleSSHServerMessage,
  type TailscaleSSHStartSchema,
  type TailscaleStatusUpdate,
} from '@/gen/daemon/started_service_pb'
import { getUrlFromBackend } from '@/helper/utils'
import { activeBackend } from '@/store/setup'
import type { MessageInitShape } from '@bufbuild/protobuf'
import { computed, reactive, ref, shallowRef } from 'vue'

export type { StreamHandle }

export const tailscaleEndpoints = shallowRef<TailscaleEndpointStatus[]>([])
export const tailscaleStatusLoaded = ref(false)
export const tailscaleSessionId = ref(0)
export const hasTailscaleEndpoints = computed(() => tailscaleEndpoints.value.length > 0)

export const tailscaleNavBadge = computed<'alert' | number | null>(() => {
  if (
    tailscaleEndpoints.value.some(
      (ep) => ep.backendState === 'NeedsLogin' || ep.backendState === 'NeedsMachineAuth',
    )
  ) {
    return 'alert'
  }
  let count = 0
  for (const ep of tailscaleEndpoints.value) {
    count += (ep.unreadFileCount || 0) + (ep.receivingFileCount || 0)
  }
  for (const entry of sendEntries.value) {
    if (!entry.state.finished) {
      count += entry.state.files.filter((file) => !file.completed).length
    }
  }
  return count > 0 ? count : null
})

let statusHandle: StreamHandle | null = null

export const initTailscaleSession = () => {
  const backend = activeBackend.value
  if (!backend || backend.type !== 'singbox' || !getSingboxClient()) return

  const generation = ++tailscaleSessionId.value

  statusHandle?.close()
  tailscaleStatusLoaded.value = false

  statusHandle = subscribeSingboxStream<TailscaleStatusUpdate>(
    'tailscaleStatus',
    (msg) => {
      if (generation !== tailscaleSessionId.value) return
      tailscaleEndpoints.value = msg.endpoints
      tailscaleStatusLoaded.value = true
    },
    (err) => {
      if (generation !== tailscaleSessionId.value) return
      if (/grpc-status 12\b/i.test(String(err))) {
        tailscaleStatusLoaded.value = true
      }
    },
  )
}

export const resetTailscaleSession = () => {
  tailscaleSessionId.value += 1
  statusHandle?.close()
  statusHandle = null
  tailscaleEndpoints.value = []
  tailscaleStatusLoaded.value = false

  for (const entry of sendEntries.value) {
    entry.cancel()
  }
  sendEntries.value = []
}

// ============================================================================
// Tailscale RPCs (consumed by views/components through assembly layer)
// ============================================================================

const requireClient = () => {
  const client = getSingboxClient()
  if (!client) throw new Error('sing-box backend unavailable')
  return client
}

const requireStreamTarget = () => {
  const backend = activeBackend.value
  const baseUrl = backend?.type === 'singbox' ? getUrlFromBackend(backend) : ''
  if (!backend || !baseUrl) throw new Error('sing-box backend unavailable')
  return { baseUrl, secret: backend.password, service: 'daemon.StartedService' }
}

const failureMessage = (status: GrpcStatus | null, error?: string) =>
  error || (status && status.code !== 0 ? status.message || `grpc-status ${status.code}` : '')

export const setTailscaleExitNode = async (endpointTag: string, stableID: string) => {
  await requireClient().setTailscaleExitNode({ endpointTag, stableID })
}

export const logoutTailscale = async (endpointTag: string) => {
  await requireClient().tailscaleLogout({ endpointTag })
}

export const fetchTailscaleCertificate = (endpointTag: string, domain: string) =>
  requireClient().getTailscaleCertificate({ endpointTag, domain })

export const startTailscalePingStream = (
  endpointTag: string,
  peerIP: string,
  signal: AbortSignal,
) => serverStream(StartedService.method.startTailscalePing, { endpointTag, peerIP }, signal)

// ============================================================================
// Taildrop (Inbox, Download, Chunked Background Upload)
// ============================================================================

export const subscribeTaildropInbox = (
  endpointTag: string,
  onUpdate: (inbox: TaildropInbox) => void,
  onError: (err: unknown) => void,
): StreamHandle =>
  runStream(
    (signal) => serverStream(StartedService.method.subscribeTaildropInbox, { endpointTag }, signal),
    onUpdate,
    onError,
  )

export const markTaildropInboxRead = async (endpointTag: string) => {
  await requireClient().markTaildropInboxRead({ endpointTag })
}

export const deleteTaildropFile = async (endpointTag: string, name: string) => {
  await requireClient().deleteTaildropFile({ endpointTag, name })
}

export const cancelTaildropReceiving = async (
  endpointTag: string,
  senderID: string,
  name: string,
) => {
  await requireClient().cancelTaildropReceiving({ endpointTag, senderID, name })
}

export const downloadTaildropFileStream = (
  endpointTag: string,
  name: string,
  signal: AbortSignal,
) => serverStream(StartedService.method.downloadTaildropFile, { endpointTag, name }, signal)

// 16KiB frame headroom so reverse proxies do not truncate gRPC-WebSocket frames.
const CHUNK_SIZE = 16 * 1024 - 64
// Flow-control window bounded by server receivedBytes receipts.
const SEND_WINDOW = 4 * 1024 * 1024
const SEND_WAIT_TIMEOUT = 1000

export interface TaildropSendFile {
  name: string
  size: number
  sentBytes: number
  completed: boolean
}

export interface TaildropSendSession {
  id: number
  endpointTag: string
  peerName: string
  files: TaildropSendFile[]
  finished: boolean
  error: string
}

interface SendEntry {
  state: TaildropSendSession
  cancel: () => void
}

const sendEntries = ref<SendEntry[]>([])
let sendSequence = 0

export const taildropSendSessions = (endpointTag: string): TaildropSendSession[] =>
  sendEntries.value
    .filter((entry) => entry.state.endpointTag === endpointTag)
    .map((entry) => entry.state)

export const dismissTaildropSend = (id: number) => {
  const entry = sendEntries.value.find((item) => item.state.id === id)
  if (!entry) return
  entry.cancel()
  sendEntries.value = sendEntries.value.filter((item) => item !== entry)
}

export const startTaildropSend = (
  endpointTag: string,
  peerStableID: string,
  peerName: string,
  files: File[],
) => {
  sendSequence += 1
  const state = reactive<TaildropSendSession>({
    id: sendSequence,
    endpointTag,
    peerName,
    files: files.map((file) => ({
      name: file.name,
      size: file.size,
      sentBytes: 0,
      completed: false,
    })),
    finished: false,
    error: '',
  })

  let stopped = false
  let received = 0
  let pushed = 0
  let resume: (() => void) | null = null

  const wake = () => {
    const pending = resume
    resume = null
    pending?.()
  }

  const waitForWindow = () =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        resume = null
        resolve()
      }, SEND_WAIT_TIMEOUT)
      resume = () => {
        clearTimeout(timer)
        resolve()
      }
    })

  const finish = (error: string) => {
    stopped = true
    wake()
    state.finished = true
    if (error) state.error = error
  }

  const stream = new GrpcWebSocketStream({
    ...requireStreamTarget(),
    method: 'SendTaildropFiles',
    requestSchema: TaildropSendClientMessageSchema,
    responseSchema: TaildropSendServerMessageSchema,
    onMessage: (msg) => {
      if (stopped) return
      const message = msg.message
      if (message.case === 'receivedBytes') {
        received = Number(message.value)
        wake()
        return
      }
      if (message.case !== 'progress') return
      const progress = message.value
      const file = state.files[progress.fileIndex]
      if (!file) return
      file.sentBytes = progress.fileCompleted ? file.size : Number(progress.sentBytes)
      file.completed = file.completed || progress.fileCompleted
    },
    onEnd: (status, error) => {
      if (stopped) return
      finish(failureMessage(status, error))
    },
  })

  sendEntries.value = [
    ...sendEntries.value,
    {
      state,
      cancel: () => {
        if (stopped) return
        stopped = true
        wake()
        stream.close()
      },
    },
  ]

  stream.send({
    message: {
      case: 'start',
      value: {
        endpointTag,
        peerStableID,
        files: files.map((file) => ({ name: file.name, size: BigInt(file.size) })),
      },
    },
  })

  void (async () => {
    try {
      for (const file of files) {
        let offset = 0
        while (offset < file.size) {
          while (!stopped && pushed - received >= SEND_WINDOW) {
            await waitForWindow()
          }
          if (stopped) return
          const end = Math.min(offset + CHUNK_SIZE, file.size)
          const data = new Uint8Array(await file.slice(offset, end).arrayBuffer())
          if (stopped) return
          stream.send({ message: { case: 'chunk', value: { data } } })
          offset = end
          pushed += data.length
        }
        if (stopped) return
        stream.send({ message: { case: 'fileDone', value: {} } })
      }
      if (!stopped) {
        stream.finishSend()
      }
    } catch (readError) {
      if (stopped) return
      finish(String(readError))
      stream.close()
    }
  })()
}

// ============================================================================
// Tailscale Web SSH Stream
// ============================================================================

export interface TailscaleSSHSession {
  input: (data: Uint8Array) => void
  resize: (columns: number, rows: number) => void
  close: () => void
}

export const openTailscaleSSHSession = (
  start: MessageInitShape<typeof TailscaleSSHStartSchema>,
  onMessage: (msg: TailscaleSSHServerMessage) => void,
  // Receives the failure reason, or '' when the stream ended with an OK status.
  onEnd: (error: string) => void,
): TailscaleSSHSession => {
  const stream = new GrpcWebSocketStream({
    ...requireStreamTarget(),
    method: 'StartTailscaleSSHSession',
    requestSchema: TailscaleSSHClientMessageSchema,
    responseSchema: TailscaleSSHServerMessageSchema,
    onMessage,
    onEnd: (status, error) => onEnd(failureMessage(status, error)),
  })
  stream.send({ message: { case: 'start', value: start } })

  return {
    input: (data) => stream.send({ message: { case: 'input', value: { data } } }),
    resize: (columns, rows) =>
      stream.send({ message: { case: 'resize', value: { columns, rows } } }),
    close: () => stream.close(),
  }
}
