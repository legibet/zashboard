import { can } from '@/assembly/backend'
import { driver } from '@/assembly/driver'
import { IPV6_TEST_URL, NOT_CONNECTED, PROXY_TYPE, SPEEDTEST_MODE } from '@/constant'
import { isProxyGroup } from '@/helper'
import { showNotification } from '@/helper/notification'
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
  getTestUrl,
  IPv6Map,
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

const latencyTestForSingle = async (proxyName: string, url: string, timeout: number) => {
  const now = getNowProxyNodeName(proxyName)

  if (IPv6test.value && can('ipv6Test')) {
    try {
      IPv6Map.value[now] = (await testNodeLatency(now, IPV6_TEST_URL, 2000)) > NOT_CONNECTED
    } catch {
      IPv6Map.value[now] = false
    }
  }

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

  try {
    await latencyTestForSingle(proxyName, url, timeout)
  } catch {
    showNotification({
      content: 'testFailedTip',
      params: {
        name: getNameForNotification(proxyName, url),
      },
      type: 'alert-error',
    })
  } finally {
    await fetchProxies()
  }
}

const setHistory = (proxyName: string, delay: number, groupName?: string) => {
  const history = getHistoryByName(proxyName, groupName)

  history.push({
    time: new Date().toISOString(),
    delay,
  })
}

const TIP_KEY = 'testLatencyOneByOneWithTip'
const limiter = pLimit(5)
const progressiveLimiter = pLimit(10)

const testLatencyOneByOneWithTip = async (
  tipName: string,
  nodes: string[],
  url = speedtestUrlWithDefault.value,
  groupName?: string,
) => {
  const total = nodes.length
  const progressive = can('progressiveGroupTest')
  const runLimit = progressive ? progressiveLimiter : limiter
  // sing-box node tests include optional multiplex warm-up and a 250ms snapshot throttle.
  const timeout = Math.min(progressive ? 3000 : 2000, speedtestTimeout.value)
  let testDone = 0
  let testFailed = 0

  await Promise.allSettled(
    nodes.map((name) =>
      runLimit(async () => {
        try {
          const delay = await latencyTestForSingle(name, url, timeout)

          setHistory(name, delay, groupName)
        } catch {
          testFailed++
          setHistory(name, NOT_CONNECTED, groupName)
        } finally {
          testDone++
          showNotification({
            content: 'testFinishedTip',
            key: TIP_KEY + tipName,
            params: {
              name: getNameForNotification(tipName, url),
              total: total.toString(),
              number: testDone.toString(),
            },
            type: 'alert-info',
            timeout: 0,
          })
        }
      }),
    ),
  )

  await fetchProxies().catch(() => {})

  showNotification({
    content: 'testFinishedResultTip',
    key: TIP_KEY + tipName,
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

  const proxyNode = proxyMap.value[proxyGroupName]
  const all = (proxyNode.all ?? []).filter(isLatencyTestable)
  const url = getTestUrl(proxyGroupName)

  if (can('progressiveGroupTest')) {
    await testLatencyOneByOneWithTip(proxyGroupName, all, url, proxyGroupName)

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

      // dae reports the leaf nodes, the others the group's direct members.
      all?.forEach((name) => {
        const now = getNowProxyNodeName(name)

        IPv6Map.value[now] = (ipv6LatencyResult[name] ?? ipv6LatencyResult[now]) > NOT_CONNECTED
      })
    } catch {
      all?.forEach((name) => {
        IPv6Map.value[getNowProxyNodeName(name)] = false
      })
    }
  }
  try {
    await driver().proxies.testGroup(proxyGroupName, url, timeout)
  } catch (e) {
    notifyRequestError(e)
    return
  } finally {
    await fetchProxies()
  }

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

  if (can('progressiveGroupTest')) {
    const proxyNode = Object.keys(proxyMap.value).filter(
      (proxy) => !isProxyGroup(proxy) && isLatencyTestable(proxy),
    )

    await testLatencyOneByOneWithTip(i18n.global.t('all'), proxyNode)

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
