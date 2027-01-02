import { StartedService } from '@/gen/daemon/started_service_pb'
import type { ProbeResult } from '@/helper/connectivity'
import { getUrlFromBackend } from '@/helper/utils'
import { activeBackend, requestBackendCredentials } from '@/store/setup'
import type { Backend } from '@/types'
import {
  Code,
  ConnectError,
  createClient,
  type Client,
  type Interceptor,
} from '@connectrpc/connect'
import { createGrpcWebTransport } from '@connectrpc/connect-web'

const authInterceptor = (secret: string): Interceptor => {
  return (next) => (request) => {
    if (secret) request.header.set('Authorization', `Bearer ${secret}`)
    return next(request)
  }
}

const unauthorizedInterceptor = (backendUuid: string): Interceptor => {
  return (next) => async (request) => {
    try {
      return await next(request)
    } catch (e) {
      if (e instanceof ConnectError && e.code === Code.Unauthenticated) {
        requestBackendCredentials(backendUuid)
      }
      throw e
    }
  }
}

const createSingboxRpcClient = (
  baseUrl: string,
  secret: string,
  interceptors: Interceptor[] = [],
): Client<typeof StartedService> =>
  createClient(
    StartedService,
    createGrpcWebTransport({
      baseUrl,
      interceptors: [authInterceptor(secret), ...interceptors],
    }),
  )

let current: { key: string; client: Client<typeof StartedService> } | null = null

export const getSingboxClient = (): Client<typeof StartedService> => {
  const backend = activeBackend.value
  if (backend?.type !== 'singbox') throw new Error('sing-box backend unavailable')

  const baseUrl = getUrlFromBackend(backend)
  const key = `${backend.uuid}|${baseUrl}|${backend.password}`
  if (current?.key === key) return current.client

  current = {
    key,
    client: createSingboxRpcClient(baseUrl, backend.password, [
      unauthorizedInterceptor(backend.uuid),
    ]),
  }
  return current.client
}

export const probeSingboxChannel = async (
  backend: Backend,
  timeout = 10000,
  signal?: AbortSignal,
): Promise<ProbeResult> => {
  const startAt = Date.now()
  const latency = () => Date.now() - startAt
  const baseUrl = getUrlFromBackend(backend)

  if (!baseUrl) {
    return { ok: false, latency: 0, kind: 'http', message: 'Invalid sing-box API address' }
  }

  const client = createSingboxRpcClient(baseUrl, backend.password)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeout)
  const onAbort = () => controller.abort()

  signal?.addEventListener('abort', onAbort, { once: true })

  try {
    await client.getVersion({}, { signal: controller.signal })
    return { ok: true, latency: latency() }
  } catch (e) {
    const code = e instanceof ConnectError ? e.code : undefined

    if (code === Code.Unauthenticated || code === Code.PermissionDenied) {
      return { ok: false, latency: latency(), kind: 'unauthorized', message: 'Unauthenticated' }
    }

    if (controller.signal.aborted || code === Code.DeadlineExceeded) {
      return { ok: false, latency: latency(), kind: 'timeout', message: 'Timeout' }
    }

    return {
      ok: false,
      latency: latency(),
      kind: code === Code.Unimplemented ? 'http' : 'network',
      message: e instanceof Error ? e.message : String(e),
    }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}
