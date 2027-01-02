import { dismissLatencyTips } from './latency'
import { smartOrderMap, smartWeightsMap } from './smart'
import { nextProxySession, proxyGroupList, proxyMap, proxyProviederList } from './state'

export * from './actions'
export * from './latency'
export * from './smart'
export * from './state'

export const resetProxies = () => {
  nextProxySession()
  dismissLatencyTips()
  proxyMap.value = {}
  proxyGroupList.value = []
  proxyProviederList.value = []
  smartWeightsMap.value = {}
  smartOrderMap.value = {}
}
