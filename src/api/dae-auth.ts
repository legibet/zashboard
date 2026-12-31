import { useStorage } from '@/composables/use-storage'
import { getUrlFromBackend } from '@/helper/utils'
import type { Backend, DaeAuthSession, DaeDiscovery } from '@/types'

type Endpoint = Omit<Backend, 'uuid'>
type PendingSession = {
  promise: Promise<string>
  controller: AbortController
  waiters: number
}

const V1 = '/api/v1'
const EXPIRY_MARGIN = 30000

const sessions = useStorage<Record<string, DaeAuthSession>>('setup/dae-sessions', {})
const pending = new Map<string, PendingSession>()

const abortError = (signal: AbortSignal) =>
  signal.reason ?? new DOMException('Aborted', 'AbortError')

export class DaeAuthError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

export const isDaePasswordMode = (backend: Endpoint) => backend.type === 'dae' && !!backend.username

const sessionKey = (backend: Endpoint) => `${getUrlFromBackend(backend)}|${backend.username}`

const liveToken = (backend: Endpoint) => {
  const session = sessions.value[sessionKey(backend)]

  if (!session || Date.parse(session.expires_at) - EXPIRY_MARGIN <= Date.now()) return ''

  return session.token
}

export const daeBearer = (backend: Endpoint) =>
  isDaePasswordMode(backend) ? liveToken(backend) : backend.password

const readError = async (res: Response) => {
  const data = await res.json().catch(() => null)

  return new DaeAuthError(
    data?.error?.code ?? 'http',
    res.status,
    data?.error?.message ?? `HTTP ${res.status}`,
  )
}

export const fetchDaeDiscovery = async (backend: Endpoint, signal?: AbortSignal) => {
  const res = await fetch(`${getUrlFromBackend(backend)}/api`, { signal })

  if (!res.ok) throw await readError(res)

  return (await res.json()) as DaeDiscovery
}

const openSession = async (backend: Endpoint, allowSetup: boolean, signal?: AbortSignal) => {
  const discovery = await fetchDaeDiscovery(backend, signal)

  if (discovery.auth.mode !== 'password') {
    throw new DaeAuthError('token_mode', 0, 'dae: backend is not in password mode')
  }

  if (discovery.auth.setup_required && !allowSetup) {
    throw new DaeAuthError('setup_required', 409, 'dae: administrator setup is required')
  }

  const action = discovery.auth.setup_required ? 'setup' : 'login'
  const res = await fetch(`${getUrlFromBackend(backend)}${V1}/auth/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: backend.username, password: backend.password }),
    signal,
  })

  if (!res.ok) throw await readError(res)

  const session = (await res.json()) as DaeAuthSession

  sessions.value = { ...sessions.value, [sessionKey(backend)]: session }

  return session.token
}

export const ensureDaeSession = (
  backend: Endpoint,
  force = false,
  allowSetup = false,
  signal?: AbortSignal,
): Promise<string> => {
  if (signal?.aborted) return Promise.reject(abortError(signal))
  if (!isDaePasswordMode(backend)) return Promise.resolve(backend.password)

  const key = sessionKey(backend)
  let entry = pending.get(key)

  if (!entry) {
    const token = force ? '' : liveToken(backend)

    if (token) return Promise.resolve(token)

    const controller = new AbortController()
    const created: PendingSession = {
      controller,
      waiters: 0,
      promise: openSession(backend, allowSetup, controller.signal).finally(() => {
        if (pending.get(key) === created) pending.delete(key)
      }),
    }

    pending.set(key, created)
    entry = created
  }

  const active = entry

  active.waiters += 1

  if (!signal) {
    return active.promise.finally(() => {
      active.waiters -= 1
    })
  }

  return new Promise<string>((resolve, reject) => {
    let settled = false

    const detach = () => {
      if (settled) return false
      settled = true
      active.waiters -= 1
      signal.removeEventListener('abort', onAbort)
      return true
    }

    const onAbort = () => {
      if (!detach()) return
      if (active.waiters === 0) {
        if (pending.get(key) === active) pending.delete(key)
        active.controller.abort()
      }
      reject(abortError(signal))
    }

    signal.addEventListener('abort', onAbort, { once: true })

    active.promise.then(
      (token) => {
        if (detach()) resolve(token)
      },
      (err) => {
        if (detach()) reject(err)
      },
    )
  })
}

export const dropDaeSession = (backend: Endpoint) => {
  const key = sessionKey(backend)

  if (!(key in sessions.value)) return

  const next = { ...sessions.value }

  delete next[key]
  sessions.value = next
}

export const daeAuthHeaders = async (backend: Endpoint): Promise<Record<string, string>> => {
  const token = await ensureDaeSession(backend)

  return token ? { Authorization: `Bearer ${token}` } : {}
}

export const logoutDae = async (backend: Endpoint) => {
  if (!isDaePasswordMode(backend)) return

  const token = liveToken(backend)

  dropDaeSession(backend)

  if (!token) return

  await fetch(`${getUrlFromBackend(backend)}${V1}/auth/logout`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  }).catch(() => undefined)
}
