import { notifyRequestError } from '@/helper/request-error'
import { automaticDisconnection } from '@/store/settings'
import { activeBackend } from '@/store/setup'
import type { Config, DNSQuery } from '@/types'
import { ref } from 'vue'
import { can } from './backend'
import { activeConnections, connectionAccessor, disconnectById } from './connections'
import { driver } from './driver'
import { getSessionGeneration } from './session'

export const defaultConfig: Config = {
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
}

export const configs = ref<Config>({ ...defaultConfig })

let configsRequestSeq = 0

export const fetchConfigs = async () => {
  const session = getSessionGeneration()
  const backendUuid = activeBackend.value?.uuid
  const requestSeq = ++configsRequestSeq

  const next = await driver().config.fetch()

  if (
    requestSeq !== configsRequestSeq ||
    session !== getSessionGeneration() ||
    activeBackend.value?.uuid !== backendUuid
  ) {
    return
  }

  configs.value = next
}

export const updateConfigs = async (cfg: Record<string, string | boolean | object | number>) => {
  await driver().config.patch(cfg)
  fetchConfigs()
}

export const switchMode = async (mode: string) => {
  const backend = activeBackend.value

  try {
    await updateConfigs({ mode })
  } catch (e) {
    notifyRequestError(e)
    fetchConfigs().catch(() => {})
    return
  }

  if (activeBackend.value !== backend) return

  // sing-box leaves existing connections on the route the old mode gave them.
  if (can('disconnectOnModeChange') && automaticDisconnection.value) {
    const accessor = connectionAccessor()

    for (const connection of activeConnections.value) {
      if (accessor.rule(connection).includes('clash_mode')) {
        disconnectById(connection.id).catch(() => {})
      }
    }
  }
}

export const reloadConfigs = () => driver().config.reload()

export const loadConfigs = (config: { path?: string; payload?: string }, force?: boolean) =>
  driver().config.load(config, force)

export const updateGeoData = () => driver().config.updateGeoData()

export const flushFakeIP = () => driver().config.flushFakeIP()

export const flushDNSCache = () => driver().config.flushDNSCache()

export const queryDNS = (params: { name: string; type: string }): Promise<DNSQuery> =>
  driver().config.queryDNS(params)
