import { activeBackend } from '@/store/setup'
import { watch } from 'vue'
import { can } from './backend'
import { fetchConfigs } from './config'
import { initConnections, stopConnections } from './connections'
import { fetchDaeRuntime } from './dae'
import { driver, type Driver } from './driver'
import { initLogs, stopLogs } from './logs'
import { initSatistic, refreshHonkStats, resetHonkStats, stopSatistic } from './overview'
import { fetchProxies } from './proxies'
import { fetchRules } from './rules'
import { initTailscaleSession } from './singbox-tailscale'
import { cancelActiveProbe, probeActiveBackend } from './version'

const EVENT_DEBOUNCE = 400

let events: { close: () => void } | undefined
let refreshTimer: ReturnType<typeof setTimeout> | undefined
let activeDriver: Driver | undefined
let sessionSeq = 0

const scheduleRefresh = () => {
  clearTimeout(refreshTimer)
  refreshTimer = setTimeout(() => {
    fetchProxies().catch(() => {})
    fetchRules().catch(() => {})
    fetchConfigs().catch(() => {})
  }, EVENT_DEBOUNCE)
}

const stopEvents = () => {
  clearTimeout(refreshTimer)
  refreshTimer = undefined
  events?.close()
  events = undefined
}

const initEvents = () => {
  stopEvents()

  const subscribe = driver().events?.subscribe

  if (!subscribe || !can('backendEvents')) return

  events = subscribe((kind) => {
    if (kind === 'generation.changed') scheduleRefresh()
    if (kind === 'proxies.changed') fetchProxies().catch(() => {})
    if (kind === 'config.changed') fetchConfigs().catch(() => {})
  })
}

export const startBackendSession = async () => {
  const seq = ++sessionSeq

  stopConnections()
  stopLogs()
  stopSatistic()
  resetHonkStats()
  stopEvents()
  activeDriver?.reset?.()
  activeDriver = activeBackend.value ? driver() : undefined
  activeDriver?.reset?.()

  if (!activeBackend.value) {
    probeActiveBackend()
    return
  }

  await probeActiveBackend().catch(() => {})

  if (seq !== sessionSeq || !activeBackend.value) return

  fetchConfigs().catch(() => {})
  fetchProxies().catch(() => {})
  fetchRules().catch(() => {})
  initConnections()
  initLogs()
  initSatistic()
  refreshHonkStats()
  initEvents()

  if (activeBackend.value.type === 'dae') {
    fetchDaeRuntime().catch(() => {})
  } else if (activeBackend.value.type === 'singbox') {
    initTailscaleSession()
  }
}

export const stopBackendSession = () => {
  sessionSeq += 1
  cancelActiveProbe()
  stopConnections()
  stopLogs()
  stopSatistic()
  resetHonkStats()
  stopEvents()
  activeDriver?.reset?.()
  activeDriver = undefined
}

export const initBackendSession = () =>
  watch(activeBackend, startBackendSession, { immediate: true })
