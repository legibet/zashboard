import { advanceProxySession } from './session'
import { smartOrderMap, smartWeightsMap } from './smart'
import { proxyGroupList, proxyMap, proxyProviederList } from './state'

export * from './actions'
export * from './latency'
export * from './smart'
export * from './state'

export const resetProxies = () => {
  advanceProxySession()
  proxyMap.value = {}
  proxyGroupList.value = []
  proxyProviederList.value = []
  smartWeightsMap.value = {}
  smartOrderMap.value = {}
}
