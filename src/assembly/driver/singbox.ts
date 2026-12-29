import { getSingboxClient, probeSingboxChannel } from '@/api/singbox/client'
import {
  runStream,
  serverStream,
  subscribeSingboxStream,
  type StreamHandle,
} from '@/api/singbox/streams'
import { outboundTags, resetSingboxState } from '@/assembly/singbox'
import { resetSingboxDiagnostics } from '@/assembly/singbox-diagnostics'
import { resetTailscaleSession } from '@/assembly/singbox-tailscale'
import { LOG_LEVEL, PROXY_TYPE } from '@/constant'
import {
  ConnectionEventType,
  LogLevel as PbLogLevel,
  StartedService,
  type Group,
  type GroupItem,
  type Connection as PbConnection,
  type Log_Message as PbLogMessage,
  type Status,
} from '@/gen/daemon/started_service_pb'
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

const { method } = StartedService

// Interval of SubscribeStatus and SubscribeConnections: 1 second, in nanoseconds.
const INTERVAL = 1_000_000_000n

const unsupported = (feature: string) =>
  Promise.reject(new Error(`sing-box: ${feature} unsupported`))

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
    statusHandle = subscribeSingboxStream(
      method.subscribeStatus,
      { interval: INTERVAL },
      (status) => {
        latestStatus = status
        statusListeners.forEach((fn) => fn(status))
      },
    )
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
let proxyHandles: StreamHandle[] = []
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
  groups = new Map()
  outbounds = new Map()
}

// Groups and outbounds arrive as full snapshots, pushed again whenever a URL test or a
// selection changes them. Each push settles pending node tests and asks for a refetch.
const ensureProxySession = () => {
  if (proxyHandles.length > 0) return

  const onSnapshot = () => {
    settleNodeTestWaiters()
    onProxiesChanged?.()
  }

  proxyHandles = [
    subscribeSingboxStream(method.subscribeGroups, {}, (msg) => {
      groups = new Map(msg.group.map((group) => [group.tag, group]))
      onSnapshot()
    }),
    subscribeSingboxStream(method.subscribeOutbounds, {}, (msg) => {
      outbounds = new Map(msg.outbounds.map((item) => [item.tag, item]))
      outboundTags.value = msg.outbounds.map((item) => item.tag)
      onSnapshot()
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

// URLTest returns at once and reports no outcome: a result only shows up as a changed delay in
// a later snapshot, and a failed node that had no delay before changes nothing. The timeout
// is what ends the wait for those.
const runNodeURLTest = (outboundTag: string, timeout: number): Promise<number> => {
  const existing = inFlightNodeTests.get(outboundTag)
  if (existing) return existing

  ensureProxySession()

  const client = getSingboxClient()
  const waiter = waitForNodeURLTest(outboundTag, getTagSnapshot(outboundTag), timeout)
  const task = Promise.all([client.uRLTest({ outboundTag }), waiter.promise])
    .then(([, delay]) => delay)
    .finally(() => {
      waiter.cancel()
      if (inFlightNodeTests.get(outboundTag) === task) inFlightNodeTests.delete(outboundTag)
    })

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
  // The server can report one close twice. Remembering the latest closes is enough: the
  // repeat follows within a tick.
  const closedIds = new Set<string>()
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

  const handle = subscribeSingboxStream(
    method.subscribeConnections,
    { interval: INTERVAL },
    (msg) => {
      if (msg.reset) {
        conns.clear()
        closing = []
        closedIds.clear()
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
            if (closedIds.has(event.id)) break
            if (closedIds.size >= 1000) closedIds.clear()
            closedIds.add(event.id)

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
    },
  )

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

// Native lines open with "<LEVEL>[<seconds since start>] ", the level wrapped in a color code.
// The level also arrives as its own field, and the seconds become the line's clock time.
const LOG_PREFIX = /^(?:\x1b\[\d+m)?[A-Z]+(?:\x1b\[0m)?\[(\d+)\] /

const toLog = (item: PbLogMessage, startedAt: number): Log => {
  const prefix = LOG_PREFIX.exec(item.message)

  return {
    type: logLevelToType(item.level),
    payload: prefix ? item.message.slice(prefix[0].length) : item.message,
    timestamp:
      prefix && startedAt > 0
        ? Math.min(startedAt + Number(prefix[1]) * 1000, Date.now())
        : undefined,
  }
}

const fetchStartedAt = async (signal?: AbortSignal) => {
  try {
    return Number((await getSingboxClient().getStartedAt({}, { signal })).startedAt)
  } catch {
    return 0
  }
}

const subscribeLogs = (
  level: string,
  onBatch: (logs: Log[]) => void,
  onReset?: () => void,
): Subscription => {
  const filter = logLevelFilter(level)

  // Line times count from the start of the process, which a reconnect may find restarted.
  return runStream(
    async function* (signal) {
      const startedAt = await fetchStartedAt(signal)
      if (signal.aborted) return

      for await (const msg of serverStream(method.subscribeLog, {}, signal)) {
        yield { msg, startedAt }
      }
    },
    ({ msg, startedAt }) => {
      if (msg.reset) onReset?.()

      const batch = msg.messages
        .filter((item) => filter === undefined || (filter !== null && item.level <= filter))
        .map((item) => toLog(item, startedAt))

      if (batch.length > 0) onBatch(batch)
    },
  )
}

// ============================================================================
// Events (proxy snapshots + Clash mode)
// ============================================================================

const subscribeEvents = (onEvent: (kind: string, payload: unknown) => void): Subscription => {
  onProxiesChanged = () => onEvent('proxies.changed', null)

  // The first message only repeats the mode that config.fetch already returned.
  let initialModeSeen = false
  const modeHandle = subscribeSingboxStream(method.subscribeClashMode, {}, (msg) => {
    if (initialModeSeen) onEvent('config.changed', msg.mode)
    initialModeSeen = true
  })

  return {
    close: () => {
      onProxiesChanged = null
      modeHandle.close()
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
    resetSingboxState()
    resetTailscaleSession()
    resetSingboxDiagnostics()
  },

  system: {
    probe: (backend, timeout, signal) => probeSingboxChannel(backend, timeout, signal),
    fetchVersion: async () => {
      const res = await getSingboxClient().getVersion({})
      return {
        version: res.version.includes('sing-box') ? res.version : `sing-box ${res.version}`,
        apiVersion: res.apiVersion,
      }
    },
    fetchStartedAt,
    upgradeCore: () => unsupported('upgradeCore'),
    restartCore: () => unsupported('restartCore'),
    upgradeUI: () => unsupported('upgradeUI'),
    getStorage: () => unsupported('getStorage'),
    setStorage: () => unsupported('setStorage'),
    deleteStorage: () => unsupported('deleteStorage'),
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
    fetchRuntimeStats: () => unsupported('fetchRuntimeStats'),
  },

  events: {
    subscribe: subscribeEvents,
  },

  proxies: {
    fetch: async () => {
      ensureProxySession()
      return buildProxiesPayload()
    },
    select: async (group, name) => {
      await getSingboxClient().selectOutbound({ groupTag: group, outboundTag: name })
      const current = groups.get(group)
      if (current) current.selected = name
    },
    clearFixed: () => Promise.resolve(),
    testNode: (name, _url, timeout) => runNodeURLTest(name, timeout),
    testProviderNode: (_provider, name, _url, timeout) => runNodeURLTest(name, timeout),
    // Only starts the test: the group's delays arrive with a later snapshot.
    testGroup: async (group) => {
      await getSingboxClient().uRLTest({ outboundTag: group })
      return {}
    },
    updateProvider: () => unsupported('updateProxyProvider'),
    healthCheckProvider: () => unsupported('healthCheckProvider'),
    fetchSmartWeights: () => Promise.resolve({}),
    flushSmartWeights: () => unsupported('flushSmartWeights'),
  },

  rules: {
    fetch: () => unsupported('fetchRules'),
    updateProvider: () => unsupported('updateRuleProvider'),
    toggleDisabled: () => unsupported('toggleRuleDisabled'),
  },

  config: {
    fetch: async () => {
      const status = await getSingboxClient().getClashModeStatus({})
      return {
        ...emptyConfig(),
        mode: status.currentMode,
        'mode-list': status.modeList,
        modes: status.modeList,
      }
    },
    patch: async (cfg) => {
      if (typeof cfg.mode !== 'string') return unsupported('patchConfig')
      await getSingboxClient().setClashMode({ mode: cfg.mode })
    },
    reload: () => unsupported('reloadConfig'),
    load: () => unsupported('loadConfig'),
    updateGeoData: () => unsupported('updateGeoData'),
    flushFakeIP: () => unsupported('flushFakeIP'),
    flushDNSCache: () => unsupported('flushDNSCache'),
    queryDNS: () => unsupported('queryDNS'),
  },

  logs: {
    subscribe: subscribeLogs,
    clear: async () => {
      await getSingboxClient().clearLogs({})
    },
  },

  connections: {
    accessor,
    subscribe: subscribeConnections,
    disconnect: async (id) => {
      await getSingboxClient().closeConnection({ id })
    },
    disconnectAll: async () => {
      await getSingboxClient().closeAllConnections({})
    },
    block: () => unsupported('blockConnection'),
  },
}
