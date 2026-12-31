import { dismissNotification } from '@/helper/notification'

let proxySessionGeneration = 0
const activeLatencyTipKeys = new Set<string>()

export const getProxySessionGeneration = () => proxySessionGeneration

export const isCurrentProxySession = (generation: number) => generation === proxySessionGeneration

export const trackLatencyTip = (key: string) => {
  activeLatencyTipKeys.add(key)
}

export const untrackLatencyTip = (key: string) => {
  activeLatencyTipKeys.delete(key)
}

export const advanceProxySession = () => {
  proxySessionGeneration += 1

  for (const key of activeLatencyTipKeys) {
    dismissNotification(key)
  }
  activeLatencyTipKeys.clear()
}
