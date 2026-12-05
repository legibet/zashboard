import { StartedService } from '@/gen/daemon/started_service_pb'
import { getUrlFromBackend } from '@/helper/utils'
import { activeBackend } from '@/store/setup'
import type { DescMessage, MessageInitShape, MessageShape } from '@bufbuild/protobuf'
import { GrpcWebSocketStream } from './websocket'

export interface StreamHandle {
  close: () => void
}

interface ServerStreamMethod<Req extends DescMessage, Res extends DescMessage> {
  readonly name: string
  readonly parent: { readonly typeName: string }
  readonly input: Req
  readonly output: Res
}

// Long-lived server-streaming RPCs run over grpc-websockets so they do not
// exhaust the browser's per-host HTTP/1.1 connection limit for unary RPCs.
export const serverStream = <Req extends DescMessage, Res extends DescMessage>(
  method: ServerStreamMethod<Req, Res>,
  request: MessageInitShape<Req>,
  signal: AbortSignal,
): AsyncIterable<MessageShape<Res>> => ({
  [Symbol.asyncIterator]() {
    const backend = activeBackend.value
    const baseUrl = backend?.type === 'singbox' ? getUrlFromBackend(backend) : ''
    if (!backend || !baseUrl) throw new Error('sing-box backend unavailable')

    const queue: MessageShape<Res>[] = []
    let finished = false
    let failure: string | null = null
    let notify: (() => void) | null = null
    const wake = () => {
      notify?.()
      notify = null
    }

    const stream = new GrpcWebSocketStream({
      baseUrl,
      secret: backend.password,
      service: method.parent.typeName,
      method: method.name,
      requestSchema: method.input,
      responseSchema: method.output,
      onMessage: (msg) => {
        queue.push(msg)
        wake()
      },
      onEnd: (status, error) => {
        finished = true
        if (error) failure = error
        else if (status && status.code !== 0)
          failure = `grpc-status ${status.code}: ${status.message}`
        wake()
      },
    })
    stream.send(request)
    stream.finishSend()

    const onAbort = () => {
      finished = true
      stream.close()
      wake()
    }
    signal.addEventListener('abort', onAbort, { once: true })

    const finish = (): IteratorResult<MessageShape<Res>> => {
      signal.removeEventListener('abort', onAbort)
      stream.close()
      return { value: undefined, done: true }
    }

    return {
      async next(): Promise<IteratorResult<MessageShape<Res>>> {
        for (;;) {
          if (queue.length) return { value: queue.shift()!, done: false }
          if (finished) {
            const result = finish()
            if (failure && !signal.aborted) throw new Error(failure)
            return result
          }
          await new Promise<void>((resolve) => {
            notify = resolve
          })
        }
      },
      async return(): Promise<IteratorResult<MessageShape<Res>>> {
        finished = true
        return finish()
      },
    }
  },
})

export const runStream = <T>(
  factory: (signal: AbortSignal) => AsyncIterable<T>,
  onMessage: (msg: T) => void,
  onError?: (err: unknown) => void,
): StreamHandle => {
  let controller: AbortController | null = null
  let closed = false
  let attempt = 0

  const loop = async () => {
    while (!closed) {
      controller = new AbortController()
      try {
        for await (const msg of factory(controller.signal)) {
          if (closed) return
          attempt = 0
          onMessage(msg)
        }
      } catch (err) {
        if (closed) return
        onError?.(err)
      }
      if (closed) return
      const delay = Math.min(1000 * 2 ** attempt, 15000)
      attempt += 1
      await new Promise((resolve) => setTimeout(resolve, delay))
    }
  }

  void loop()

  return {
    close: () => {
      closed = true
      controller?.abort()
    },
  }
}

export type SingboxStreamId =
  | 'logs'
  | 'connections'
  | 'status'
  | 'groups'
  | 'outbounds'
  | 'clashMode'
  | 'notifications'
  | 'serviceStatus'
  | 'tailscaleStatus'

// 1 second in nanoseconds for SubscribeStatus / SubscribeConnections.
const INTERVAL = 1_000_000_000n

const { method } = StartedService
const factories: Record<SingboxStreamId, (signal: AbortSignal) => AsyncIterable<unknown>> = {
  logs: (signal) => serverStream(method.subscribeLog, {}, signal),
  connections: (signal) =>
    serverStream(method.subscribeConnections, { interval: INTERVAL }, signal),
  status: (signal) => serverStream(method.subscribeStatus, { interval: INTERVAL }, signal),
  groups: (signal) => serverStream(method.subscribeGroups, {}, signal),
  outbounds: (signal) => serverStream(method.subscribeOutbounds, {}, signal),
  clashMode: (signal) => serverStream(method.subscribeClashMode, {}, signal),
  notifications: (signal) => serverStream(method.subscribeNotifications, {}, signal),
  serviceStatus: (signal) => serverStream(method.subscribeServiceStatus, {}, signal),
  tailscaleStatus: (signal) => serverStream(method.subscribeTailscaleStatus, {}, signal),
}

export const subscribeSingboxStream = <T>(
  id: SingboxStreamId,
  onMessage: (msg: T) => void,
  onError?: (err: unknown) => void,
): StreamHandle => runStream(factories[id], onMessage as (msg: unknown) => void, onError)
