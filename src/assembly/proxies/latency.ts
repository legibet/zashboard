import { can } from '@/assembly/backend'
import { driver } from '@/assembly/driver'
import { IPV6_TEST_URL, NOT_CONNECTED, PROXY_TYPE, SPEEDTEST_MODE } from '@/constant'
import { isProxyGroup } from '@/helper'
import { dismissNotification, showNotification } from '@/helper/notification'
import { notifyRequestError } from '@/helper/request-error'
import { i18n } from '@/i18n'
import { independentLatencyTest, IPv6test, speedtestMode, speedtestTimeout } from '@/store/settings'
import pLimit from 'p-limit'
import { fetchProxies } from './actions'
import {
  getHistoryByName,
  getLatencyByName,
  getNowProxyNodeName,
  getProviderNameByProxy,
  getProxySession,
  getTestUrl,
  IPv6Map,
  isCurrentProxySession,
  isLatencyTestable,
  proxyGroupList,
  proxyMap,
  speedtestUrlWithDefault,
} from './state'

const testNodeLatency = (proxyName: string, url: string, timeout: number) => {
  const providerName = getProviderNameByProxy(proxyName)

  if (providerName) {
    return driver().proxies.testProviderNode(providerName, proxyName, url, timeout)
  }

  return driver().proxies.testNode(proxyName, url, timeout)
}

const latencyTestForSingle = async (
  proxyName: string,
  url: string,
  timeout: number,
  session: number,
) => {
  const now = getNowProxyNodeName(proxyName)

  if (IPv6test.value && can('ipv6Test')) {
    try {
      const ipv6Delay = await testNodeLatency(now, IPV6_TEST_URL, 2000)

      if (!isCurrentProxySession(session)) return undefined

      IPv6Map.value[now] = ipv6Delay > NOT_CONNECTED
    } catch {
      if (!isCurrentProxySession(session)) return undefined

      IPv6Map.value[now] = false
    }
  }

  if (!isCurrentProxySession(session)) return undefined

  return await testNodeLatency(independentLatencyTest.value ? proxyName : now, url, timeout)
}

const getNameForNotification = (name: string, url: string) => {
  if (independentLatencyTest.value) {
    return `${name}\n@${url}`
  }

  return name
}

export const proxyLatencyTest = async (
  proxyName: string,
  url = speedtestUrlWithDefault.value,
  timeout = speedtestTimeout.value,
) => {
  if (!can('latencyTest')) return

  const session = getProxySession()

  try {
    await latencyTestForSingle(proxyName, url, timeout, session)
  } catch {
    if (!isCurrentProxySession(session)) return

    showNotification({
      content: 'testFailedTip',
      params: {
        name: getNameForNotification(proxyName, url),
      },
      type: 'alert-error',
    })
  } finally {
    if (isCurrentProxySession(session)) {
      await fetchProxies()
    }
  }
}

const setHistory = (proxyName: string, delay: number, groupName?: string) => {
  const history = getHistoryByName(proxyName, groupName)

  if (!history) return

  history.push({
    time: new Date().toISOString(),
    delay,
  })
}

const TIP_KEY = 'testLatencyOneByOneWithTip'
const activeLatencyTips = new Set<string>()
const limiter = pLimit(5)
const progressiveLimiter = pLimit(10)

export const dismissLatencyTips = () => {
  for (const key of activeLatencyTips) {
    dismissNotification(key)
  }
  activeLatencyTips.clear()
}

const testLatencyOneByOneWithTip = async (
  tipName: string,
  nodes: string[],
  url = speedtestUrlWithDefault.value,
  groupName?: string,
) => {
  const session = getProxySession()
  const total = nodes.length
  const progressive = can('progressiveGroupTest')
  const runLimit = progressive ? progressiveLimiter : limiter
  // sing-box node tests include optional multiplex warm-up and a 250ms snapshot throttle.
  const timeout = Math.min(progressive ? 3000 : 2000, speedtestTimeout.value)
  const tipKey = TIP_KEY + tipName
  let testDone = 0
  let testFailed = 0

  await Promise.allSettled(
    nodes.map((name) =>
      runLimit(async () => {
        if (!isCurrentProxySession(session)) return

        try {
          const delay = await latencyTestForSingle(name, url, timeout, session)

          if (!isCurrentProxySession(session) || delay === undefined) return

          setHistory(name, delay, groupName)
        } catch {
          if (!isCurrentProxySession(session)) return

          testFailed++
          setHistory(name, NOT_CONNECTED, groupName)
        } finally {
          if (isCurrentProxySession(session)) {
            testDone++
            activeLatencyTips.add(tipKey)
            showNotification({
              content: 'testFinishedTip',
              key: tipKey,
              params: {
                name: getNameForNotification(tipName, url),
                total: total.toString(),
                number: testDone.toString(),
              },
              type: 'alert-info',
              timeout: 0,
            })
          }
        }
      }),
    ),
  )

  if (!isCurrentProxySession(session)) return

  await fetchProxies().catch(() => {})

  if (!isCurrentProxySession(session)) return

  activeLatencyTips.delete(tipKey)
  showNotification({
    content: 'testFinishedResultTip',
    key: tipKey,
    params: {
      name: getNameForNotification(tipName, url),
      total: total.toString(),
      success: `${total - testFailed}`,
      failed: `${testFailed}`,
    },
    type: testFailed ? 'alert-warning' : 'alert-success',
    timeout: 3000,
  })
}

export const proxyGroupLatencyTest = async (proxyGroupName: string) => {
  if (!can('latencyTest')) return

  const session = getProxySession()
  const proxyNode = proxyMap.value[proxyGroupName]

  if (!proxyNode) return

  const all = (proxyNode.all ?? []).filter(isLatencyTestable)
  const url = getTestUrl(proxyGroupName)

  if (can('progressiveGroupTest')) {
    await testLatencyOneByOneWithTip(proxyGroupName, all, url, proxyGroupName)

    if (!isCurrentProxySession(session)) return

    if (proxyNode.type.toLowerCase() === PROXY_TYPE.URLTest) {
      await driver()
        .proxies.testGroup(proxyGroupName, url, speedtestTimeout.value)
        .catch(() => {})
    }
    return
  }

  if (
    speedtestMode.value === SPEEDTEST_MODE.DASHBOARD &&
    can('nodeLatencyTest') &&
    [PROXY_TYPE.Selector, PROXY_TYPE.LoadBalance, PROXY_TYPE.Smart].includes(
      proxyNode.type.toLowerCase() as PROXY_TYPE,
    )
  ) {
    if (proxyNode.fixed) {
      driver()
        .proxies.clearFixed(proxyGroupName)
        .catch(() => {})
    }
    return testLatencyOneByOneWithTip(proxyGroupName, all, url, proxyGroupName)
  }

  const timeout = Math.max(5000, speedtestTimeout.value)

  if (IPv6test.value && can('ipv6Test')) {
    try {
      const ipv6LatencyResult = await driver().proxies.testGroup(
        proxyGroupName,
        IPV6_TEST_URL,
        timeout,
      )

      if (!isCurrentProxySession(session)) return

      // dae reports the leaf nodes, the others the group's direct members.
      all?.forEach((name) => {
        const now = getNowProxyNodeName(name)

        IPv6Map.value[now] = (ipv6LatencyResult[name] ?? ipv6LatencyResult[now]) > NOT_CONNECTED
      })
    } catch {
      if (!isCurrentProxySession(session)) return

      all?.forEach((name) => {
        IPv6Map.value[getNowProxyNodeName(name)] = false
      })
    }
  }

  try {
    await driver().proxies.testGroup(proxyGroupName, url, timeout)
  } catch (e) {
    if (!isCurrentProxySession(session)) return

    notifyRequestError(e)
    return
  } finally {
    if (isCurrentProxySession(session)) {
      await fetchProxies()
    }
  }

  if (!isCurrentProxySession(session)) return

  const total = all.length
  const testFailed = all.filter(
    (name) => getLatencyByName(name, proxyGroupName) === NOT_CONNECTED,
  ).length

  showNotification({
    content: 'testFinishedResultTip',
    key: TIP_KEY + proxyGroupName,
    params: {
      name: getNameForNotification(proxyGroupName, url),
      total: total.toString(),
      success: `${total - testFailed}`,
      failed: `${testFailed}`,
    },
    type: testFailed ? 'alert-warning' : 'alert-success',
    timeout: 3000,
  })
}

export const allProxiesLatencyTest = async () => {
  if (!can('latencyTest')) return

  const session = getProxySession()

  if (can('progressiveGroupTest')) {
    const proxyNode = Object.keys(proxyMap.value).filter(
      (proxy) => !isProxyGroup(proxy) && isLatencyTestable(proxy),
    )

    await testLatencyOneByOneWithTip(i18n.global.t('all'), proxyNode)

    if (!isCurrentProxySession(session)) return

    await Promise.allSettled(
      proxyGroupList.value
        .filter((name) => proxyMap.value[name]?.type.toLowerCase() === PROXY_TYPE.URLTest)
        .map((name) =>
          driver().proxies.testGroup(name, speedtestUrlWithDefault.value, speedtestTimeout.value),
        ),
    )
    return
  }

  if (independentLatencyTest.value || !can('nodeLatencyTest')) {
    const limit = pLimit(3)

    return await Promise.all(
      proxyGroupList.value.map((proxyGroupName) =>
        limit(async () => {
          if (!isCurrentProxySession(session)) return

          await proxyGroupLatencyTest(proxyGroupName)
        }),
      ),
    )
  }

  const proxyNode = Object.keys(proxyMap.value).filter(
    (proxy) => !isProxyGroup(proxy) && isLatencyTestable(proxy),
  )

  return testLatencyOneByOneWithTip(i18n.global.t('all'), proxyNode)
}
