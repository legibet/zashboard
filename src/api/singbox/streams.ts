import { getUrlFromBackend } from '@/helper/utils'
import { activeBackend, requestBackendCredentials } from '@/store/setup'
import type {
  DescMessage,
  DescMethodServerStreaming,
  MessageInitShape,
  MessageShape,
} from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { GrpcWebSocketStream } from './websocket'

export interface StreamHandle {
  close: () => void
}

// Long-lived server-streaming RPCs run over grpc-websockets so they do not
// exhaust the browser's per-host HTTP/1.1 connection limit for unary RPCs.
export const serverStream = <Req extends DescMessage, Res extends DescMessage>(
  method: DescMethodServerStreaming<Req, Res>,
  request: MessageInitShape<Req>,
  signal: AbortSignal,
): AsyncIterable<MessageShape<Res>> => ({
  [Symbol.asyncIterator]() {
    if (signal.aborted) {
      const done = async (): Promise<IteratorResult<MessageShape<Res>>> => ({
        value: undefined,
        done: true,
      })
      return { next: done, return: done }
    }

    const backend = activeBackend.value
    const baseUrl = backend?.type === 'singbox' ? getUrlFromBackend(backend) : ''
    if (!backend || !baseUrl) throw new Error('sing-box backend unavailable')

    const queue: MessageShape<Res>[] = []
    let finished = false
    let failure: ConnectError | null = null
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
        if (error) failure = new ConnectError(error, Code.Unavailable)
        else if (status && status.code !== 0)
          failure = new ConnectError(status.message, status.code)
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
            if (failure && !signal.aborted) throw failure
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

// Retrying cannot fix these: the server lacks the RPC, or rejects the credentials.
const PERMANENT_CODES = [
  Code.Unauthenticated,
  Code.PermissionDenied,
  Code.Unimplemented,
  Code.NotFound,
]

// Keeps a stream open, reconnecting with backoff until closed or until it fails for good.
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
        if (err instanceof ConnectError && PERMANENT_CODES.includes(err.code)) {
          if (err.code === Code.Unauthenticated) requestBackendCredentials()
          return
        }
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

export const subscribeSingboxStream = <Req extends DescMessage, Res extends DescMessage>(
  method: DescMethodServerStreaming<Req, Res>,
  request: MessageInitShape<Req>,
  onMessage: (msg: MessageShape<Res>) => void,
  onError?: (err: unknown) => void,
): StreamHandle => runStream((signal) => serverStream(method, request, signal), onMessage, onError)
