// node test/session-guard.mjs
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { createServer as createViteServer } from 'vite'

const require = createRequire(import.meta.url)
const lodashKeys = Object.keys(require('lodash')).filter((k) => /^[A-Za-z_$][\w$]*$/.test(k))

// Minimal browser globals needed by store/setup, axios, and websocket streams in Node.
const storage = new Map()
globalThis.Storage = class Storage {}
globalThis.StorageEvent = class StorageEvent extends Event {}
globalThis.localStorage = Object.assign(Object.create(globalThis.Storage.prototype), {
  getItem: (key) => (storage.has(key) ? storage.get(key) : null),
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
  clear: () => storage.clear(),
})
globalThis.window = Object.assign(globalThis, {
  localStorage: globalThis.localStorage,
  location: { protocol: 'http:', hostname: '127.0.0.1', port: '80', href: 'http://127.0.0.1/' },
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true,
  matchMedia: () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }),
})
globalThis.document = {
  documentElement: { style: { setProperty: () => {} }, setAttribute: () => {} },
  body: { appendChild: () => {}, removeChild: () => {} },
  createElement: () => ({
    style: {},
    setAttribute: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
  }),
  createEvent: () => ({ initCustomEvent: () => {} }),
}
globalThis.EventSource = class {
  close() {}
  addEventListener() {}
  removeEventListener() {}
}
globalThis.WebSocket = class {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSING = 2
  static CLOSED = 3
  readyState = 3
  close() {}
  send() {}
  addEventListener() {}
  removeEventListener() {}
}

const createDeferred = () => {
  let resolve
  const promise = new Promise((r) => {
    resolve = r
  })
  return { promise, resolve }
}

const createControllableServer = (handlers) => {
  const pending = new Map()
  const waitingForRequest = new Map()
  const heldPaths = new Set()

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    const pathname = url.pathname

    if (heldPaths.has(pathname)) {
      const gate = createDeferred()
      if (!pending.has(pathname)) pending.set(pathname, [])
      pending.get(pathname).push(gate)
      const waiters = waitingForRequest.get(pathname)
      if (waiters?.length) {
        waiters.shift().resolve()
      }
      await gate.promise
    }

    const handler = handlers[pathname]
    if (!handler) {
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'not found', pathname }))
      return
    }

    const result = typeof handler === 'function' ? await handler(req, url) : handler
    const status = result?.status ?? 200
    const body = result?.body ?? result
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(body))
  })

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      resolve({
        port: String(port),
        hold: (pathname) => heldPaths.add(pathname),
        unhold: (pathname) => heldPaths.delete(pathname),
        waitForHeld: (pathname) => {
          if (pending.get(pathname)?.length) return Promise.resolve()
          const waiter = createDeferred()
          if (!waitingForRequest.has(pathname)) waitingForRequest.set(pathname, [])
          waitingForRequest.get(pathname).push(waiter)
          return waiter.promise
        },
        releaseNext: (pathname) => {
          const queue = pending.get(pathname)
          assert.ok(queue?.length, `expected a held request for ${pathname}`)
          queue.shift().resolve()
        },
        releaseAll: (pathname) => {
          const queue = pending.get(pathname) ?? []
          while (queue.length) queue.shift().resolve()
        },
        close: () => new Promise((done) => server.close(done)),
      })
    })
  })
}

const flushMicrotasks = async () => {
  for (let i = 0; i < 6; i++) {
    await new Promise((r) => setTimeout(r, 10))
  }
}

const vite = await createViteServer({
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'error',
  ssr: {
    noExternal: ['lodash'],
  },
  plugins: [
    {
      name: 'lodash-esm-bridge',
      enforce: 'pre',
      resolveId(id) {
        if (id === 'lodash') return '\0lodash-esm'
      },
      load(id) {
        if (id === '\0lodash-esm') {
          return `import { createRequire } from 'node:module'; const __lodash = createRequire(import.meta.url)('lodash'); export default __lodash; export const { ${lodashKeys.join(', ')} } = __lodash;`
        }
      },
    },
  ],
})

const setupStore = await vite.ssrLoadModule('/src/store/setup.ts')
const sessionMod = await vite.ssrLoadModule('/src/assembly/session.ts')
const configMod = await vite.ssrLoadModule('/src/assembly/config.ts')
const rulesMod = await vite.ssrLoadModule('/src/assembly/rules.ts')
const overviewMod = await vite.ssrLoadModule('/src/assembly/overview.ts')
const daeMod = await vite.ssrLoadModule('/src/assembly/dae.ts')

const makeBackend = (uuid, type, port) => ({
  uuid,
  type,
  protocol: 'http',
  host: '127.0.0.1',
  port,
  password: '',
  secondaryPath: '',
  label: uuid,
})

let passed = 0
const test = async (name, fn) => {
  try {
    await fn()
    passed++
    console.log(`✓ ${name}`)
  } catch (err) {
    console.error(`✗ ${name}`)
    throw err
  }
}

// --- Test 1: Clash/Honk backend switch (slow A -> fast B) for configs, rules, honkStats ---
let honkAStatsStatus = 200
let honkAConfigMode = 'mode-a-1'
let honkARulesPayload = [{ type: 'DOMAIN', payload: 'a1.example.com', proxy: 'PROXY_A1' }]
let honkAStatsName = 'outbound-a-1'

const clashA = await createControllableServer({
  '/version': { version: 'honk 1.0.0' },
  '/configs': () => ({
    port: 7890,
    'socks-port': 0,
    'redir-port': 0,
    'tproxy-port': 0,
    'mixed-port': 0,
    'allow-lan': false,
    'bind-address': '127.0.0.1',
    mode: honkAConfigMode,
    'mode-list': ['rule', 'global'],
    modes: ['rule', 'global'],
    'log-level': 'info',
    ipv6: false,
    tun: { enable: false, stack: '' },
  }),
  '/rules': () => ({ rules: honkARulesPayload }),
  '/providers/rules': () => ({
    providers: {
      providerA: {
        name: 'providerA',
        behavior: 'domain',
        format: 'yaml',
        ruleCount: 10,
        type: 'Rule',
        updatedAt: '2026-01-01T00:00:00Z',
        vehicleType: 'HTTP',
      },
    },
  }),
  '/stats': () => ({
    status: honkAStatsStatus,
    body:
      honkAStatsStatus === 200
        ? {
            outbounds: [
              {
                name: honkAStatsName,
                activeConns: 1,
                totalConns: 10,
                upload: 100,
                download: 200,
                errors: 0,
              },
            ],
          }
        : { error: 'boom' },
  }),
  '/proxies': { proxies: {} },
  '/providers/proxies': { providers: {} },
})

const clashB = await createControllableServer({
  '/version': { version: 'honk 2.0.0' },
  '/configs': {
    port: 9091,
    'socks-port': 0,
    'redir-port': 0,
    'tproxy-port': 0,
    'mixed-port': 0,
    'allow-lan': true,
    'bind-address': '0.0.0.0',
    mode: 'mode-b',
    'mode-list': ['rule'],
    modes: ['rule'],
    'log-level': 'warning',
    ipv6: true,
    tun: { enable: false, stack: '' },
  },
  '/rules': {
    rules: [{ type: 'DOMAIN', payload: 'b.example.com', proxy: 'PROXY_B' }],
  },
  '/providers/rules': {
    providers: {
      providerB: {
        name: 'providerB',
        behavior: 'domain',
        format: 'yaml',
        ruleCount: 20,
        type: 'Rule',
        updatedAt: '2026-02-01T00:00:00Z',
        vehicleType: 'HTTP',
      },
    },
  },
  '/stats': {
    outbounds: [
      {
        name: 'outbound-b',
        activeConns: 3,
        totalConns: 30,
        upload: 300,
        download: 400,
        errors: 0,
      },
    ],
  },
  '/proxies': { proxies: {} },
  '/providers/proxies': { providers: {} },
})

// --- DAE servers (slow A -> fast B) for seedHistory, daeRuntime, honkStats ---
let daeARuntimeVersion = 'dae-a-1'
let daeAHistoryDownload = 111
let daeAHistoryUpload = 222
let daeAHistoryMemory = 333
let daeAHistoryConnections = 4

const daeCapabilitiesBody = {
  resources: {
    traffic_history: { available: true },
    memory_history: { available: true },
    runtime_outbounds: { available: true },
  },
}

const daeA = await createControllableServer({
  '/api/v1/version': { engine: { name: 'dae', version: '1.0.0' } },
  '/api/v1/capabilities': daeCapabilitiesBody,
  '/api/v1/runtime': () => ({
    state: 'running',
    config_revision: daeARuntimeVersion,
    traffic: {
      bytes: { download: 100, upload: 200 },
      rate: { download: 10, upload: 20 },
    },
  }),
  '/api/v1/runtime/traffic/history': () => ({
    samples: [
      {
        sampled_at: '2026-01-01T00:00:01Z',
        download_bytes_per_second: daeAHistoryDownload,
        upload_bytes_per_second: daeAHistoryUpload,
        connections: daeAHistoryConnections,
      },
    ],
  }),
  '/api/v1/runtime/memory/history': () => ({
    samples: [
      {
        sampled_at: '2026-01-01T00:00:01Z',
        rss_bytes: daeAHistoryMemory,
      },
    ],
  }),
  '/api/v1/runtime/outbounds': {
    outbounds: [
      {
        name: 'dae-outbound-a',
        kind: 'builtin',
        total_connections: 5,
        active_connections: 1,
        upload_bytes: 50,
        download_bytes: 60,
        errors: 0,
      },
    ],
  },
  '/api/v1/groups': [],
  '/api/v1/nodes': [],
  '/api/v1/providers': [],
  '/api/v1/rules': { rules: [] },
  '/api/v1/connections': { connections: [] },
  '/api/v1/runtime/memory': { process: { rss_bytes: 100 } },
})

const daeB = await createControllableServer({
  '/api/v1/version': { engine: { name: 'dae', version: '2.0.0' } },
  '/api/v1/capabilities': daeCapabilitiesBody,
  '/api/v1/runtime': {
    state: 'suspended',
    config_revision: 'dae-b',
    traffic: {
      bytes: { download: 900, upload: 800 },
      rate: { download: 99, upload: 88 },
    },
  },
  '/api/v1/runtime/traffic/history': {
    samples: [
      {
        sampled_at: '2026-02-01T00:00:02Z',
        download_bytes_per_second: 999,
        upload_bytes_per_second: 888,
        connections: 42,
      },
    ],
  },
  '/api/v1/runtime/memory/history': {
    samples: [
      {
        sampled_at: '2026-02-01T00:00:02Z',
        rss_bytes: 777,
      },
    ],
  },
  '/api/v1/runtime/outbounds': {
    outbounds: [
      {
        name: 'dae-outbound-b',
        kind: 'builtin',
        total_connections: 9,
        active_connections: 2,
        upload_bytes: 90,
        download_bytes: 100,
        errors: 0,
      },
    ],
  },
  '/api/v1/groups': [],
  '/api/v1/nodes': [],
  '/api/v1/providers': [],
  '/api/v1/rules': { rules: [] },
  '/api/v1/connections': { connections: [] },
  '/api/v1/runtime/memory': { process: { rss_bytes: 200 } },
})

const backendClashA = makeBackend('clash-a', 'clash', clashA.port)
const backendClashB = makeBackend('clash-b', 'clash', clashB.port)
const backendDaeA = makeBackend('dae-a', 'dae', daeA.port)
const backendDaeB = makeBackend('dae-b', 'dae', daeB.port)

setupStore.backendList.value = [backendClashA, backendClashB, backendDaeA, backendDaeB]

try {
  await test('switching from slow clash backend A to fast clash backend B drops stale configs, rules, and honkStats', async () => {
    setupStore.setActiveBackend('clash-a')
    await sessionMod.startBackendSession()

    clashA.hold('/configs')
    clashA.hold('/rules')
    clashA.hold('/stats')

    const slowConfigs = configMod.fetchConfigs()
    const slowRules = rulesMod.fetchRules()
    const slowStats = overviewMod.fetchHonkStats()

    await Promise.all([
      clashA.waitForHeld('/configs'),
      clashA.waitForHeld('/rules'),
      clashA.waitForHeld('/stats'),
    ])

    // Switch to fast backend B
    setupStore.setActiveBackend('clash-b')
    await sessionMod.startBackendSession()
    await Promise.all([
      configMod.fetchConfigs(),
      rulesMod.fetchRules(),
      overviewMod.fetchHonkStats(),
    ])

    assert.equal(configMod.configs.value.mode, 'mode-b')
    assert.equal(rulesMod.rules.value[0]?.payload, 'b.example.com')
    assert.equal(rulesMod.ruleProviderList.value[0]?.name, 'providerB')
    assert.equal(overviewMod.honkStats.value?.outbounds[0]?.name, 'outbound-b')

    // Now release delayed responses from backend A
    clashA.releaseAll('/configs')
    clashA.releaseAll('/rules')
    clashA.releaseAll('/stats')
    clashA.unhold('/configs')
    clashA.unhold('/rules')
    clashA.unhold('/stats')

    await Promise.all([slowConfigs, slowRules, slowStats])

    assert.equal(configMod.configs.value.mode, 'mode-b')
    assert.equal(rulesMod.rules.value[0]?.payload, 'b.example.com')
    assert.equal(rulesMod.ruleProviderList.value[0]?.name, 'providerB')
    assert.equal(overviewMod.honkStats.value?.outbounds[0]?.name, 'outbound-b')
  })

  await test('stopBackendSession clears honkStats immediately and late error from backend A does not clear backend B honkStats', async () => {
    setupStore.setActiveBackend('clash-a')
    await sessionMod.startBackendSession()
    await overviewMod.fetchHonkStats()
    assert.equal(overviewMod.honkStats.value?.outbounds[0]?.name, 'outbound-a-1')

    // Start polling interval (simulating mounted HonkStatsCard) and verify stopBackendSession clears honkStats immediately without clearing the interval
    overviewMod.startHonkStats()
    await flushMicrotasks()
    assert.equal(overviewMod.honkStats.value?.outbounds[0]?.name, 'outbound-a-1')

    let clearedIntervals = 0
    const origClearInterval = globalThis.clearInterval
    globalThis.clearInterval = (id) => {
      clearedIntervals++
      return origClearInterval(id)
    }
    try {
      sessionMod.stopBackendSession()
      assert.equal(overviewMod.honkStats.value, undefined)
      assert.equal(
        clearedIntervals,
        0,
        'stopBackendSession must not stop HonkStatsCard polling interval',
      )
    } finally {
      globalThis.clearInterval = origClearInterval
    }

    // Now start backend A again, hold a failing /stats request, switch to backend B, load B stats, then release A's error
    setupStore.setActiveBackend('clash-a')
    await sessionMod.startBackendSession()
    honkAStatsStatus = 500
    clashA.hold('/stats')
    const failingAStats = overviewMod.fetchHonkStats()
    await clashA.waitForHeld('/stats')

    setupStore.setActiveBackend('clash-b')
    await sessionMod.startBackendSession()
    await overviewMod.fetchHonkStats()
    assert.equal(overviewMod.honkStats.value?.outbounds[0]?.name, 'outbound-b')

    clashA.releaseAll('/stats')
    clashA.unhold('/stats')
    honkAStatsStatus = 200
    await failingAStats

    assert.equal(overviewMod.honkStats.value?.outbounds[0]?.name, 'outbound-b')

    overviewMod.stopHonkStats()
  })

  await test('switching from slow dae backend A to fast dae backend B drops stale history charts and daeRuntime (manual + polling)', async () => {
    setupStore.setActiveBackend('dae-a')
    await sessionMod.startBackendSession()
    await flushMicrotasks()

    daeA.hold('/api/v1/runtime/traffic/history')
    daeA.hold('/api/v1/runtime')

    // Trigger seedHistory (via initSatistic), manual fetchDaeRuntime, and background polling subscribeDaeRuntime
    overviewMod.initSatistic()
    const slowManualRuntime = daeMod.fetchDaeRuntime()
    const releasePolling = daeMod.subscribeDaeRuntime()

    await Promise.all([
      daeA.waitForHeld('/api/v1/runtime/traffic/history'),
      daeA.waitForHeld('/api/v1/runtime'),
    ])

    // Switch to fast DAE backend B
    setupStore.setActiveBackend('dae-b')
    await sessionMod.startBackendSession()
    await daeMod.fetchDaeRuntime()
    await flushMicrotasks()

    assert.equal(overviewMod.downloadSpeedHistory.value[0]?.value[1], 999)
    assert.equal(overviewMod.uploadSpeedHistory.value[0]?.value[1], 888)
    assert.equal(overviewMod.memoryHistory.value[0]?.value[1], 777)
    assert.equal(overviewMod.connectionsHistory.value[0]?.value[1], 42)
    assert.equal(daeMod.daeRuntime.value?.config_revision, 'dae-b')

    // Release delayed responses from DAE A
    daeA.releaseAll('/api/v1/runtime/traffic/history')
    daeA.releaseAll('/api/v1/runtime')
    daeA.unhold('/api/v1/runtime/traffic/history')
    daeA.unhold('/api/v1/runtime')

    await slowManualRuntime
    await flushMicrotasks()

    assert.equal(overviewMod.downloadSpeedHistory.value[0]?.value[1], 999)
    assert.equal(overviewMod.uploadSpeedHistory.value[0]?.value[1], 888)
    assert.equal(overviewMod.memoryHistory.value[0]?.value[1], 777)
    assert.equal(overviewMod.connectionsHistory.value[0]?.value[1], 42)
    assert.equal(daeMod.daeRuntime.value?.config_revision, 'dae-b')

    releasePolling()
    sessionMod.stopBackendSession()
  })

  await test('overlapping calls within the same session apply only the latest request', async () => {
    // Clash overlapping: configs, rules, honkStats
    setupStore.setActiveBackend('clash-a')
    await sessionMod.startBackendSession()

    honkAConfigMode = 'mode-a-stale'
    honkARulesPayload = [{ type: 'DOMAIN', payload: 'stale.example.com', proxy: 'OLD' }]
    honkAStatsName = 'outbound-a-stale'

    clashA.hold('/configs')
    clashA.hold('/rules')
    clashA.hold('/stats')

    const req1Configs = configMod.fetchConfigs()
    const req1Rules = rulesMod.fetchRules()
    const req1Stats = overviewMod.fetchHonkStats()

    await Promise.all([
      clashA.waitForHeld('/configs'),
      clashA.waitForHeld('/rules'),
      clashA.waitForHeld('/stats'),
    ])

    // Unhold and fire faster second requests with fresh payloads
    clashA.unhold('/configs')
    clashA.unhold('/rules')
    clashA.unhold('/stats')

    honkAConfigMode = 'mode-a-fresh'
    honkARulesPayload = [{ type: 'DOMAIN', payload: 'fresh.example.com', proxy: 'NEW' }]
    honkAStatsName = 'outbound-a-fresh'

    await Promise.all([
      configMod.fetchConfigs(),
      rulesMod.fetchRules(),
      overviewMod.fetchHonkStats(),
    ])

    assert.equal(configMod.configs.value.mode, 'mode-a-fresh')
    assert.equal(rulesMod.rules.value[0]?.payload, 'fresh.example.com')
    assert.equal(overviewMod.honkStats.value?.outbounds[0]?.name, 'outbound-a-fresh')

    // Now release the slower first requests (note: handler runs after gate resolves, so capture stale values before)
    // Wait: let's set stale values back before releasing req1 so req1 returns stale data!
    honkAConfigMode = 'mode-a-stale'
    honkARulesPayload = [{ type: 'DOMAIN', payload: 'stale.example.com', proxy: 'OLD' }]
    honkAStatsName = 'outbound-a-stale'

    clashA.releaseAll('/configs')
    clashA.releaseAll('/rules')
    clashA.releaseAll('/stats')

    await Promise.all([req1Configs, req1Rules, req1Stats])

    assert.equal(configMod.configs.value.mode, 'mode-a-fresh')
    assert.equal(rulesMod.rules.value[0]?.payload, 'fresh.example.com')
    assert.equal(overviewMod.honkStats.value?.outbounds[0]?.name, 'outbound-a-fresh')

    // DAE overlapping: seedHistory & fetchDaeRuntime (including racing with subscribeDaeRuntime)
    setupStore.setActiveBackend('dae-a')
    await sessionMod.startBackendSession()
    await flushMicrotasks()

    daeA.hold('/api/v1/runtime/traffic/history')
    daeA.hold('/api/v1/runtime')

    overviewMod.initSatistic()
    const slowManualRuntime = daeMod.fetchDaeRuntime()
    const releasePoll = daeMod.subscribeDaeRuntime()
    await Promise.all([
      daeA.waitForHeld('/api/v1/runtime/traffic/history'),
      daeA.waitForHeld('/api/v1/runtime'),
    ])

    daeA.unhold('/api/v1/runtime/traffic/history')
    daeA.unhold('/api/v1/runtime')

    daeAHistoryDownload = 555
    daeAHistoryUpload = 666
    daeAHistoryMemory = 777
    daeAHistoryConnections = 8
    daeARuntimeVersion = 'dae-a-fresh'

    // Fire newer initSatistic + manual fetchDaeRuntime
    overviewMod.initSatistic()
    await daeMod.fetchDaeRuntime()
    await flushMicrotasks()

    assert.equal(overviewMod.downloadSpeedHistory.value[0]?.value[1], 555)
    assert.equal(daeMod.daeRuntime.value?.config_revision, 'dae-a-fresh')

    // Release earlier held history + manual fetch + background poll with stale values
    daeAHistoryDownload = 111
    daeAHistoryUpload = 222
    daeAHistoryMemory = 333
    daeAHistoryConnections = 4
    daeARuntimeVersion = 'dae-a-stale'

    daeA.releaseAll('/api/v1/runtime/traffic/history')
    daeA.releaseAll('/api/v1/runtime')
    await slowManualRuntime
    await flushMicrotasks()

    assert.equal(overviewMod.downloadSpeedHistory.value[0]?.value[1], 555)
    assert.equal(daeMod.daeRuntime.value?.config_revision, 'dae-a-fresh')

    releasePoll()
    sessionMod.stopBackendSession()
  })

  console.log(`\nAll ${passed} session guard regression tests passed.`)
} finally {
  sessionMod.stopBackendSession()
  overviewMod.stopHonkStats()
  await Promise.all([clashA.close(), clashB.close(), daeA.close(), daeB.close(), vite.close()])
}
