import { getSingboxClient, probeSingboxChannel } from '@/api/singbox/client'
import { subscribeSingboxStream, type StreamHandle } from '@/api/singbox/streams'
import { resetSingboxCoreState } from '@/assembly/singbox'
import {
  reconcileDiagnosticOutbounds,
  resetSingboxDiagnostics,
} from '@/assembly/singbox-diagnostics'
import { resetTailscaleSession } from '@/assembly/singbox-tailscale'
import { LOG_LEVEL, PROXY_TYPE } from '@/constant'
import {
  ConnectionEventType,
  LogLevel as PbLogLevel,
  type ClashMode,
  type ConnectionEvents,
  type Group,
  type GroupItem,
  type Groups,
  type NotificationEvent,
  type OutboundList,
  type Connection as PbConnection,
  type Log as PbLog,
  type Status,
} from '@/gen/daemon/started_service_pb'
import { dismissNotification, showNotification } from '@/helper/notification'
import { activeBackend } from '@/store/setup'
import type { Config, Connection, Log, Proxy } from '@/types'
import { shallowRef } from 'vue'
import type {
  ConnectionAccessor,
  ConnectionsPayload,
  Driver,
  MemorySample,
  ProxiesPayload,
  Stream,
  Subscription,
  TrafficSample,
} from './types'

const emptyConfig = (): Config => ({
  port: 0,
  'socks-port': 0,
  'redir-port': 0,
  'tproxy-port': 0,
  'mixed-port': 0,
  'allow-lan': false,
  'bind-address': '',
  mode: '',
  'mode-list': [],
  modes: [],
  'log-level': '',
  ipv6: false,
  tun: {
    enable: false,
    stack: '',
  },
})

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

// ============================================================================
// Shared SubscribeStatus fan-out (memory + traffic)
// ============================================================================

type StatusListener = (status: Status) => void

const statusListeners = new Set<StatusListener>()
let statusHandle: StreamHandle | null = null
let latestStatus: Status | null = null

const closeStatusStream = () => {
  statusHandle?.close()
  statusHandle = null
  latestStatus = null
}

const subscribeStatus = <T>(map: (status: Status) => T): Stream<T> => {
  const data = shallowRef<T>()
  const listener: StatusListener = (status) => {
    data.value = map(status)
  }

  statusListeners.add(listener)
  if (!statusHandle) {
    statusHandle = subscribeSingboxStream<Status>('status', (status) => {
      latestStatus = status
      statusListeners.forEach((fn) => fn(status))
    })
  }
  if (latestStatus) listener(latestStatus)

  return {
    data,
    close: () => {
      statusListeners.delete(listener)
      if (statusListeners.size === 0) closeStatusStream()
    },
  }
}

// ============================================================================
// Live SubscribeGroups + SubscribeOutbounds state (proxies + URLTest)
// ============================================================================

const getHistoryFromItem = (item: GroupItem): Proxy['history'] =>
  item.urlTestDelay > 0
    ? [
        {
          time: new Date(Number(item.urlTestTime) * 1000).toISOString(),
          delay: item.urlTestDelay,
        },
      ]
    : []

const itemToProxy = (item: GroupItem): Proxy => ({
  name: item.tag,
  type: item.type,
  now: '',
  history: getHistoryFromItem(item),
  extra: {},
  icon: '',
})

type NodeTestWaiter = {
  tag: string
  prevTime: bigint
  prevDelay: number
  resolve: (delay: number) => void
  reject: (err: Error) => void
  timer: ReturnType<typeof setTimeout>
}

let groups = new Map<string, Group>()
let outbounds = new Map<string, GroupItem>()
export const singboxOutboundTags = shallowRef<string[]>([])
let proxyHandles: StreamHandle[] = []
let proxySessionKey = ''
let proxyReady: Promise<void> | null = null
let onProxiesChanged: (() => void) | null = null
const nodeTestWaiters = new Set<NodeTestWaiter>()
const inFlightNodeTests = new Map<string, Promise<number>>()

const getTagSnapshot = (tag: string): { time: bigint; delay: number } => {
  let bestTime = -1n
  let bestDelay = 0

  const outbound = outbounds.get(tag)
  if (outbound) {
    bestTime = outbound.urlTestTime
    bestDelay = outbound.urlTestDelay
  }

  for (const group of groups.values()) {
    const item = group.items.find((entry) => entry.tag === tag)
    if (item && item.urlTestTime > bestTime) {
      bestTime = item.urlTestTime
      bestDelay = item.urlTestDelay
    }
  }

  return { time: bestTime < 0n ? 0n : bestTime, delay: bestDelay }
}

const settleNodeTestWaiters = () => {
  for (const waiter of Array.from(nodeTestWaiters)) {
    const current = getTagSnapshot(waiter.tag)
    const changed = current.time > waiter.prevTime || current.delay !== waiter.prevDelay
    if (!changed) continue

    clearTimeout(waiter.timer)
    nodeTestWaiters.delete(waiter)

    if (current.delay > 0) {
      waiter.resolve(current.delay)
    } else {
      waiter.reject(new Error(`URLTest failed for ${waiter.tag}`))
    }
  }
}

const rejectAllNodeTestWaiters = (err: Error) => {
  for (const waiter of nodeTestWaiters) {
    clearTimeout(waiter.timer)
    waiter.reject(err)
  }
  nodeTestWaiters.clear()
  inFlightNodeTests.clear()
}

const waitForNodeURLTest = (
  tag: string,
  prev: { time: bigint; delay: number },
  timeout: number,
) => {
  let waiter!: NodeTestWaiter
  const promise = new Promise<number>((resolve, reject) => {
    waiter = {
      tag,
      prevTime: prev.time,
      prevDelay: prev.delay,
      resolve,
      reject,
      timer: setTimeout(() => {
        nodeTestWaiters.delete(waiter)
        reject(new Error(`URLTest timeout for ${tag}`))
      }, timeout),
    }
    nodeTestWaiters.add(waiter)
  })

  return {
    promise,
    cancel: () => {
      clearTimeout(waiter.timer)
      nodeTestWaiters.delete(waiter)
    },
  }
}

const closeProxySession = () => {
  proxyHandles.forEach((h) => h.close())
  proxyHandles = []
  rejectAllNodeTestWaiters(new Error('sing-box proxy stream closed'))
  proxySessionKey = ''
  proxyReady = null
  groups = new Map()
  outbounds = new Map()
  singboxOutboundTags.value = []
}

const ensureProxySession = () => {
  const backend = activeBackend.value
  if (!backend || backend.type !== 'singbox') {
    closeProxySession()
    return
  }
  if (proxySessionKey === backend.uuid && proxyHandles.length > 0) return

  closeProxySession()
  proxySessionKey = backend.uuid

  let resolveReady!: () => void
  let resolved = false
  proxyReady = new Promise<void>((r) => {
    resolveReady = r
  })

  proxyHandles = [
    subscribeSingboxStream<Groups>('groups', (msg) => {
      const next = new Map<string, Group>()
      for (const group of msg.group) next.set(group.tag, group)
      groups = next

      if (!resolved) {
        resolved = true
        resolveReady()
      } else {
        settleNodeTestWaiters()
        onProxiesChanged?.()
      }
    }),
    subscribeSingboxStream<OutboundList>('outbounds', (msg) => {
      const next = new Map<string, GroupItem>()
      for (const item of msg.outbounds) next.set(item.tag, item)
      outbounds = next
      const tags = msg.outbounds.map((item) => item.tag)
      singboxOutboundTags.value = tags
      reconcileDiagnosticOutbounds(tags)

      if (resolved) {
        settleNodeTestWaiters()
        onProxiesChanged?.()
      }
    }),
  ]
}

const buildProxiesPayload = (): ProxiesPayload => {
  const proxies: Record<string, Proxy> = {}

  for (const item of outbounds.values()) {
    proxies[item.tag] = itemToProxy(item)
  }

  for (const group of groups.values()) {
    for (const item of group.items) {
      if (!proxies[item.tag]) proxies[item.tag] = itemToProxy(item)
    }
  }

  // Delete before re-inserting so object key order strictly preserves sing-box's group order.
  for (const group of groups.values()) {
    delete proxies[group.tag]
    proxies[group.tag] = {
      name: group.tag,
      type: group.type,
      now: group.selected,
      all: group.items.map((item) => item.tag),
      selectable: group.selectable,
      history: [],
      extra: {},
      icon: '',
    }
  }

  // Backfill latest latency from group items onto leaf nodes without touching group entries.
  for (const group of groups.values()) {
    for (const item of group.items) {
      const node = proxies[item.tag]
      if (node && !node.all?.length && item.urlTestDelay > 0) {
        node.history = getHistoryFromItem(item)
      }
    }
  }

  return { proxies, providers: [] }
}

// sing-box internally enforces C.TCPTimeout (5s) per URLTest plus a 250ms push throttle.
const SINGBOX_NODE_TEST_MIN_TIMEOUT = 6500

const runNodeURLTest = async (outboundTag: string, timeout: number): Promise<number> => {
  const existing = inFlightNodeTests.get(outboundTag)
  if (existing) return existing

  const task = (async () => {
    ensureProxySession()
    if (proxyReady) await proxyReady

    const client = getSingboxClient()
    if (!client) throw new Error('sing-box backend unavailable')

    const prev = getTagSnapshot(outboundTag)
    const waiter = waitForNodeURLTest(
      outboundTag,
      prev,
      Math.max(timeout, SINGBOX_NODE_TEST_MIN_TIMEOUT),
    )

    try {
      await client.uRLTest({ outboundTag })
      return await waiter.promise
    } catch (err) {
      waiter.cancel()
      throw err
    } finally {
      inFlightNodeTests.delete(outboundTag)
    }
  })()

  inFlightNodeTests.set(outboundTag, task)
  return task
}

// ============================================================================
// Connections (SubscribeConnections + ConnectionAccessor)
// ============================================================================

const splitHostPort = (value: string): [string, string] => {
  if (!value) return ['', '']
  const idx = value.lastIndexOf(':')
  if (idx === -1) return [value, '']

  let host = value.slice(0, idx)
  const port = value.slice(idx + 1)

  if (host.startsWith('[') && host.endsWith(']')) {
    host = host.slice(1, -1)
  }

  return [host, port]
}

const asSingbox = (connection: Connection) => connection as PbConnection

const getNetwork = (c: PbConnection) => {
  const [, destinationPort] = splitHostPort(c.destination)

  if (c.network === 'udp' && (c.protocol === 'quic' || destinationPort === '443')) {
    return 'quic'
  }

  return c.network
}

const getHostname = (c: PbConnection) => c.domain || splitHostPort(c.destination)[0]

const accessor: ConnectionAccessor = {
  chains: (connection) => {
    const c = asSingbox(connection)
    return c.chainList.length ? c.chainList : [c.outbound].filter(Boolean)
  },
  download: (connection) => Number(asSingbox(connection).downlinkTotal),
  upload: (connection) => Number(asSingbox(connection).uplinkTotal),
  downloadSpeed: (connection) => Number(asSingbox(connection).downlink),
  uploadSpeed: (connection) => Number(asSingbox(connection).uplink),
  start: (connection) => Number(asSingbox(connection).createdAt),
  rule: (connection) => asSingbox(connection).rule,
  rulePayload: () => '',
  sourceIP: (connection) => splitHostPort(asSingbox(connection).source)[0],
  sourcePort: (connection) => splitHostPort(asSingbox(connection).source)[1],
  network: (connection) => getNetwork(asSingbox(connection)),
  networkType: (connection) => {
    const c = asSingbox(connection)
    return `${c.inboundType} | ${getNetwork(c)}`
  },
  hostname: (connection) => getHostname(asSingbox(connection)),
  host: (connection) => {
    const c = asSingbox(connection)
    const [, destinationPort] = splitHostPort(c.destination)
    const host = getHostname(c)

    if (host.includes(':')) {
      return `[${host}]:${destinationPort}`
    }
    return `${host}:${destinationPort}`
  },
  process: (connection) => {
    const processInfo = asSingbox(connection).processInfo
    const processPath = processInfo?.processPath ?? ''

    return processInfo?.packageNames[0] || processPath.replace(/^.*[/\\](.*)$/, '$1') || '-'
  },
  destination: (connection) => {
    const c = asSingbox(connection)
    return splitHostPort(c.destination)[0] || c.domain
  },
  inboundUser: (connection) => {
    const c = asSingbox(connection)
    return c.user || c.inbound || '-'
  },
  sniffHost: (connection) => asSingbox(connection).domain,
  remoteAddress: (connection) => asSingbox(connection).destination,
  protocol: (connection) => asSingbox(connection).protocol,
  outboundType: (connection) => asSingbox(connection).outboundType,
  fromOutbound: (connection) => asSingbox(connection).fromOutbound,
  isDirect: (connection) => asSingbox(connection).outboundType.toLowerCase() === PROXY_TYPE.Direct,
  smartBlock: () => undefined,
}

const subscribeConnections = (): Stream<ConnectionsPayload> => {
  const data = shallowRef<ConnectionsPayload>()
  const conns = new Map<string, PbConnection>()
  let closing: string[] = []
  let pastClosed: PbConnection[] = []
  let timer: ReturnType<typeof setTimeout> | null = null

  const scheduleEmit = () => {
    timer ??= setTimeout(emit, 100)
  }

  const emit = () => {
    timer = null
    data.value = {
      connections: Array.from(conns.values(), (entry) => ({ ...entry })),
      pastClosed,
    }
    pastClosed = []

    // A closing connection is emitted once more with its final totals and dropped from the
    // next payload, which is where the assembly sees it close.
    if (closing.length > 0) {
      for (const id of closing) conns.delete(id)
      closing = []
      scheduleEmit()
    }
  }

  const handle = subscribeSingboxStream<ConnectionEvents>('connections', (msg) => {
    if (msg.reset) {
      conns.clear()
      closing = []
    }

    for (const event of msg.events) {
      switch (event.type) {
        case ConnectionEventType.CONNECTION_EVENT_NEW:
          // Only the reset frame carries closed connections: the ones the server still remembers.
          if (!event.connection) break
          if (event.connection.closedAt > 0n) pastClosed.push(event.connection)
          else conns.set(event.id, event.connection)
          break
        case ConnectionEventType.CONNECTION_EVENT_UPDATE: {
          // Deltas cover one INTERVAL (1s), so they double as the per-second rate.
          const prev = conns.get(event.id)
          if (prev) {
            conns.set(event.id, {
              ...prev,
              uplink: event.uplinkDelta,
              downlink: event.downlinkDelta,
              uplinkTotal: prev.uplinkTotal + event.uplinkDelta,
              downlinkTotal: prev.downlinkTotal + event.downlinkDelta,
            })
          }
          break
        }
        case ConnectionEventType.CONNECTION_EVENT_CLOSED:
          if (event.connection) {
            conns.set(event.id, event.connection)
            closing.push(event.id)
          } else {
            conns.delete(event.id)
          }
          break
      }
    }

    scheduleEmit()
  })

  return {
    data,
    close: () => {
      if (timer) clearTimeout(timer)
      handle.close()
    },
  }
}

// ============================================================================
// Logs (SubscribeLog + ClearLogs)
// ============================================================================

const logLevelToType = (level: PbLogLevel): Log['type'] => {
  switch (level) {
    case PbLogLevel.PANIC:
      return LOG_LEVEL.Panic
    case PbLogLevel.FATAL:
      return LOG_LEVEL.Fatal
    case PbLogLevel.ERROR:
      return LOG_LEVEL.Error
    case PbLogLevel.WARN:
      return LOG_LEVEL.Warning
    case PbLogLevel.DEBUG:
      return LOG_LEVEL.Debug
    case PbLogLevel.TRACE:
      return LOG_LEVEL.Trace
    default:
      return LOG_LEVEL.Info
  }
}

const logLevelFilter = (level?: string): PbLogLevel | null | undefined => {
  switch (level?.toLowerCase()) {
    case 'panic':
      return PbLogLevel.PANIC
    case 'fatal':
      return PbLogLevel.FATAL
    case 'error':
      return PbLogLevel.ERROR
    case 'warning':
    case 'warn':
      return PbLogLevel.WARN
    case 'info':
      return PbLogLevel.INFO
    case 'debug':
      return PbLogLevel.DEBUG
    case 'trace':
      return PbLogLevel.TRACE
    case 'silent':
      return null
    default:
      return undefined
  }
}

// ============================================================================
// Notifications & Clash Mode Events
// ============================================================================

const handleNotificationEvent = (msg: NotificationEvent) => {
  if (msg.event.case === 'send') {
    const n = msg.event.value
    const parts = [n.title, n.subtitle, n.body].filter(Boolean).map(escapeHtml)
    if (!parts.length) return
    showNotification({
      key: `singbox:${n.identifier || `${n.typeName}:${n.typeID}`}`,
      content: 'singboxNotification',
      params: { message: parts.join(' — ') },
      type: 'alert-info',
      timeout: 5000,
    })
  } else if (msg.event.case === 'cancel') {
    const c = msg.event.value
    if (c.identifier) {
      dismissNotification(`singbox:${c.identifier}`)
    }
  }
}

const subscribeEvents = (onEvent: (kind: string, payload: unknown) => void): Subscription => {
  onProxiesChanged = () => onEvent('proxies.changed', null)

  let initialModeSeen = false
  const modeHandle = subscribeSingboxStream<ClashMode>('clashMode', (msg) => {
    if (!initialModeSeen) {
      initialModeSeen = true
      return
    }
    onEvent('config.changed', msg.mode)
  })

  const notificationHandle = subscribeSingboxStream<NotificationEvent>(
    'notifications',
    handleNotificationEvent,
  )

  return {
    close: () => {
      onProxiesChanged = null
      modeHandle.close()
      notificationHandle.close()
    },
  }
}

// ============================================================================
// Driver export
// ============================================================================

export const singboxDriver: Driver = {
  type: 'singbox',

  reset: () => {
    closeStatusStream()
    closeProxySession()
    resetSingboxCoreState()
    resetTailscaleSession()
    resetSingboxDiagnostics()
  },

  system: {
    probe: (backend, timeout, signal) => probeSingboxChannel(backend, timeout, signal),
    fetchVersion: async () => {
      const client = getSingboxClient()
      if (!client) return 'sing-box'
      const res = await client.getVersion({})
      return {
        version: res.version.includes('sing-box') ? res.version : `sing-box ${res.version}`,
        apiVersion: res.apiVersion,
      }
    },
    fetchStartedAt: async () => {
      const client = getSingboxClient()
      if (!client) return 0
      try {
        const res = await client.getStartedAt({})
        return Number(res.startedAt)
      } catch {
        return 0
      }
    },
    upgradeCore: async () => {},
    restartCore: async () => {},
    upgradeUI: async () => {},
    getStorage: async () => ({}),
    setStorage: async () => {},
    deleteStorage: async () => {},
  },

  metrics: {
    traffic: () =>
      subscribeStatus<TrafficSample>((status) => ({
        down: Number(status.downlink),
        up: Number(status.uplink),
        downTotal: Number(status.downlinkTotal),
        upTotal: Number(status.uplinkTotal),
      })),
    memory: () =>
      subscribeStatus<MemorySample>((status) => ({
        inuse: Number(status.memory),
      })),
    fetchRuntimeStats: async () => ({ outbounds: [] }),
  },

  events: {
    subscribe: subscribeEvents,
  },

  proxies: {
    fetch: async () => {
      ensureProxySession()
      if (proxyReady) await proxyReady
      return buildProxiesPayload()
    },
    select: async (group, name) => {
      const client = getSingboxClient()
      if (!client) return
      await client.selectOutbound({ groupTag: group, outboundTag: name })
      const current = groups.get(group)
      if (current) current.selected = name
    },
    clearFixed: async () => {},
    testNode: (name, _url, timeout) => runNodeURLTest(name, timeout),
    testProviderNode: (_provider, name, _url, timeout) => runNodeURLTest(name, timeout),
    testGroup: async (group) => {
      const client = getSingboxClient()
      if (client) await client.uRLTest({ outboundTag: group })
      const target = groups.get(group)
      if (!target) return {}
      return Object.fromEntries(target.items.map((item) => [item.tag, item.urlTestDelay]))
    },
    updateProvider: async () => {},
    healthCheckProvider: async () => {},
    fetchSmartWeights: async () => ({}),
    flushSmartWeights: async () => {},
  },

  rules: {
    fetch: async () => ({ rules: [], providers: [] }),
    updateProvider: async () => {},
    toggleDisabled: async () => {},
  },

  config: {
    fetch: async () => {
      const client = getSingboxClient()
      if (!client) return emptyConfig()
      const status = await client.getClashModeStatus({})
      return {
        ...emptyConfig(),
        mode: status.currentMode,
        'mode-list': status.modeList,
        modes: status.modeList,
      }
    },
    patch: async (cfg) => {
      if (typeof cfg.mode === 'string') {
        const client = getSingboxClient()
        if (client) await client.setClashMode({ mode: cfg.mode })
      }
    },
    reload: async () => {},
    load: async () => {},
    updateGeoData: async () => {},
    flushFakeIP: async () => {},
    flushDNSCache: async () => {},
    queryDNS: async () => ({
      AD: false,
      CD: false,
      RA: false,
      RD: false,
      TC: false,
      status: 0,
      Question: [],
    }),
  },

  logs: {
    subscribe: (level, onBatch, onReset) => {
      const filter = logLevelFilter(level)
      const handle = subscribeSingboxStream<PbLog>('logs', (msg) => {
        if (msg.reset) onReset?.()
        const batch: Log[] = []
        for (const item of msg.messages) {
          if (filter === null || (filter !== undefined && item.level > filter)) continue
          batch.push({ type: logLevelToType(item.level), payload: item.message })
        }
        if (batch.length > 0) onBatch(batch)
      })
      return { close: handle.close }
    },
    clear: async () => {
      const client = getSingboxClient()
      if (client) await client.clearLogs({})
    },
  },

  connections: {
    accessor,
    subscribe: subscribeConnections,
    disconnect: async (id) => {
      const client = getSingboxClient()
      if (client) await client.closeConnection({ id })
    },
    disconnectAll: async () => {
      const client = getSingboxClient()
      if (client) await client.closeAllConnections({})
    },
    block: async () => {},
  },
}
