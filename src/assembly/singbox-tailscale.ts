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
  type TailscaleCertificate,
  type TailscaleEndpointStatus,
  type TailscalePingResponse,
  type TailscaleSSHServerMessage,
  type TailscaleStatusUpdate,
} from '@/gen/daemon/started_service_pb'
import { getUrlFromBackend } from '@/helper/utils'
import { activeBackend } from '@/store/setup'
import { computed, ref, shallowRef } from 'vue'

export { type GrpcStatus, type StreamHandle }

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
    if (entry.state.backendUuid === activeBackend.value?.uuid && !entry.state.finished) {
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

const requireSessionClient = (expectedSessionId?: number) => {
  if (expectedSessionId !== undefined && expectedSessionId !== tailscaleSessionId.value) {
    return null
  }
  return getSingboxClient()
}

export const setTailscaleExitNode = async (
  endpointTag: string,
  stableID: string,
  expectedSessionId?: number,
) => {
  const client = requireSessionClient(expectedSessionId)
  if (!client) return
  await client.setTailscaleExitNode({ endpointTag, stableID })
}

export const logoutTailscale = async (endpointTag: string, expectedSessionId?: number) => {
  const client = requireSessionClient(expectedSessionId)
  if (!client) return
  await client.tailscaleLogout({ endpointTag })
}

export const fetchTailscaleCertificate = async (
  endpointTag: string,
  domain: string,
  expectedSessionId?: number,
): Promise<TailscaleCertificate | undefined> => {
  const client = requireSessionClient(expectedSessionId)
  if (!client) return undefined
  return await client.getTailscaleCertificate({ endpointTag, domain })
}

export const startTailscalePingStream = (
  endpointTag: string,
  peerIP: string,
  signal: AbortSignal,
  expectedSessionId?: number,
): AsyncIterable<TailscalePingResponse> => {
  if (!requireSessionClient(expectedSessionId)) {
    throw new Error('Tailscale session changed')
  }
  return serverStream(StartedService.method.startTailscalePing, { endpointTag, peerIP }, signal)
}

// ============================================================================
// Taildrop (Inbox, Download, Chunked Background Upload)
// ============================================================================

export const subscribeTaildropInbox = (
  endpointTag: string,
  onUpdate: (inbox: TaildropInbox) => void,
  onError?: (err: unknown) => void,
  expectedSessionId?: number,
): StreamHandle => {
  const session = expectedSessionId ?? tailscaleSessionId.value
  return runStream(
    (signal) => {
      if (session !== tailscaleSessionId.value) {
        throw new Error('Tailscale session changed')
      }
      return serverStream(StartedService.method.subscribeTaildropInbox, { endpointTag }, signal)
    },
    (msg) => {
      if (session === tailscaleSessionId.value) onUpdate(msg)
    },
    (err) => {
      if (session === tailscaleSessionId.value) onError?.(err)
    },
  )
}

export const markTaildropInboxRead = async (endpointTag: string, expectedSessionId?: number) => {
  const client = requireSessionClient(expectedSessionId)
  if (!client) return
  await client.markTaildropInboxRead({ endpointTag })
}

export const deleteTaildropFile = async (
  endpointTag: string,
  name: string,
  expectedSessionId?: number,
) => {
  const client = requireSessionClient(expectedSessionId)
  if (!client) return
  await client.deleteTaildropFile({ endpointTag, name })
}

export const cancelTaildropReceiving = async (
  endpointTag: string,
  senderID: string,
  name: string,
  expectedSessionId?: number,
) => {
  const client = requireSessionClient(expectedSessionId)
  if (!client) return
  await client.cancelTaildropReceiving({ endpointTag, senderID, name })
}

export const downloadTaildropFileStream = (
  endpointTag: string,
  name: string,
  signal: AbortSignal,
  expectedSessionId?: number,
) => {
  if (!requireSessionClient(expectedSessionId)) {
    throw new Error('Tailscale session changed')
  }
  return serverStream(StartedService.method.downloadTaildropFile, { endpointTag, name }, signal)
}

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
  backendUuid: string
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

const findSendEntry = (id: number) => sendEntries.value.find((entry) => entry.state.id === id)

const triggerSendUpdate = () => {
  sendEntries.value = [...sendEntries.value]
}

export const taildropSendSessions = (endpointTag: string): TaildropSendSession[] =>
  sendEntries.value
    .filter(
      (entry) =>
        entry.state.backendUuid === activeBackend.value?.uuid &&
        entry.state.endpointTag === endpointTag,
    )
    .map((entry) => entry.state)

export const dismissTaildropSend = (id: number) => {
  const entry = findSendEntry(id)
  if (!entry) return
  entry.cancel()
  sendEntries.value = sendEntries.value.filter((item) => item.state.id !== id)
}

const failureMessage = (code: number, message: string) =>
  code === 0 ? '' : message || `grpc-status ${code}`

export const startTaildropSend = (
  endpointTag: string,
  peerStableID: string,
  peerName: string,
  files: File[],
): number | undefined => {
  const backend = activeBackend.value
  const baseUrl = backend?.type === 'singbox' ? getUrlFromBackend(backend) : ''
  if (files.length === 0 || !backend || !baseUrl) return undefined

  sendSequence += 1
  const id = sendSequence
  const entry: SendEntry = {
    state: {
      id,
      backendUuid: backend.uuid,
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
    },
    cancel: () => {},
  }
  sendEntries.value = [...sendEntries.value, entry]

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

  const stream = new GrpcWebSocketStream({
    baseUrl,
    secret: backend.password,
    service: 'daemon.StartedService',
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
      const current = findSendEntry(id)
      const file = current?.state.files[progress.fileIndex]
      if (!file) return
      file.sentBytes = progress.fileCompleted ? file.size : Number(progress.sentBytes)
      file.completed = file.completed || progress.fileCompleted
      triggerSendUpdate()
    },
    onEnd: (status, error) => {
      if (stopped) return
      stopped = true
      wake()
      const current = findSendEntry(id)
      if (!current) return
      current.state.finished = true
      const reason = error || (status ? failureMessage(status.code, status.message) : '')
      if (reason) current.state.error = reason
      triggerSendUpdate()
    },
  })

  entry.cancel = () => {
    if (stopped) return
    stopped = true
    wake()
    stream.close()
  }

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
      stopped = true
      wake()
      stream.close()
      const current = findSendEntry(id)
      if (current) {
        current.state.finished = true
        current.state.error = String(readError)
        triggerSendUpdate()
      }
    }
  })()

  return id
}

// ============================================================================
// Tailscale Web SSH Stream
// ============================================================================

export type TailscaleSSHStream = GrpcWebSocketStream<
  typeof TailscaleSSHClientMessageSchema,
  typeof TailscaleSSHServerMessageSchema
>

export const openTailscaleSSHStream = (callbacks: {
  onMessage: (msg: TailscaleSSHServerMessage) => void
  onEnd: (status: GrpcStatus | null, error?: string) => void
}): TailscaleSSHStream | null => {
  const backend = activeBackend.value
  const baseUrl = backend?.type === 'singbox' ? getUrlFromBackend(backend) : ''
  if (!backend || !baseUrl) return null

  return new GrpcWebSocketStream({
    baseUrl,
    secret: backend.password,
    service: 'daemon.StartedService',
    method: 'StartTailscaleSSHSession',
    requestSchema: TailscaleSSHClientMessageSchema,
    responseSchema: TailscaleSSHServerMessageSchema,
    onMessage: callbacks.onMessage,
    onEnd: callbacks.onEnd,
  })
}
