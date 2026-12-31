import { useStorage } from '@/composables/use-storage'
import { LOG_LEVEL } from '@/constant'
import { stripAnsi } from '@/helper/ansi'
import { logRetentionLimit, sourceIPLabelList } from '@/store/settings'
import { activeBackend } from '@/store/setup'
import type { Log, LogWithSeq } from '@/types'
import dayjs from 'dayjs'
import { escapeRegExp, throttle } from 'lodash'
import { computed, ref, shallowRef, watch } from 'vue'
import { can, core, Core } from './backend'
import { driver } from './driver'

export const logs = shallowRef<LogWithSeq[]>([])
export const isPaused = ref(false)
export const logLevel = useStorage<string>('config/log-level', LOG_LEVEL.Info)

export const supportedLogLevels = computed(() => {
  const levels = [LOG_LEVEL.Debug, LOG_LEVEL.Info, LOG_LEVEL.Warning, LOG_LEVEL.Error]

  if (can('traceLogLevel')) levels.unshift(LOG_LEVEL.Trace)
  if (can('extraLogLevels')) levels.push(LOG_LEVEL.Fatal, LOG_LEVEL.Panic)
  if (can('silentLogLevel')) levels.push(LOG_LEVEL.Silent)

  return levels
})

watch(supportedLogLevels, (levels) => {
  if (!activeBackend.value || core.value === Core.Unknown) return
  if (levels.includes(logLevel.value as LOG_LEVEL)) return

  logLevel.value = LOG_LEVEL.Info
  if (cancel) initLogs()
})

const createSourceIPMatchers = () => {
  const matchers: [RegExp, string][] = []

  for (const { key, label, scope } of sourceIPLabelList.value) {
    if (scope && !scope.includes(activeBackend.value?.uuid as string)) continue
    if (key.startsWith('/')) continue

    const escapedKey = escapeRegExp(key)
    if (key.includes(':')) {
      matchers.push([new RegExp(`${escapedKey}\\]:`, 'ig'), `${key}] (${label}) :`])
    } else {
      matchers.push([new RegExp(`${escapedKey}:`, 'ig'), `${key} (${label}) :`])
    }
  }

  return matchers
}

// sing-box writes "[<connection id> <age>] <tag>: <message>", the bracket only on lines that
// belong to a connection. Elsewhere the first word is the closest thing to a type.
const describeLine = (plain: string) => {
  if (!can('singboxLogFormat')) return { logType: plain.split(' ', 1)[0] }

  const connection = /^\[(\d+) [^\]]*\] /.exec(plain)
  const line = connection ? plain.slice(connection[0].length) : plain
  const colon = line.indexOf(':')

  return {
    logType: colon > 0 ? line.slice(0, colon + 1) : line.split(' ', 1)[0],
    connectionID: connection?.[1],
  }
}

let cancel: (() => void) | undefined
let resetBuffer: (() => void) | undefined

export const initLogs = () => {
  stopLogs()

  let seq = 1
  let pending: LogWithSeq[] = []
  let matchers = createSourceIPMatchers()

  const flush = throttle(() => {
    logs.value = pending.concat(logs.value).slice(0, logRetentionLimit.value)
    pending = []
  }, 500)

  const clearBuffer = () => {
    pending = []
    flush.cancel()
    logs.value = []
    seq = 1
  }

  const stopWatch = watch(
    () => [sourceIPLabelList.value, activeBackend.value],
    () => (matchers = createSourceIPMatchers()),
    { deep: true },
  )

  const subscription = driver().logs.subscribe(
    logLevel.value,
    (batch: Log[]) => {
      for (const data of batch) {
        if (isPaused.value) {
          seq++
          continue
        }

        let payload = data.payload
        for (const [regex, label] of matchers) {
          payload = payload.replace(regex, label)
        }

        const plain = stripAnsi(payload)

        pending.unshift({
          type: data.type,
          payload,
          plain,
          ...describeLine(plain),
          time: dayjs(data.timestamp).format('HH:mm:ss'),
          seq: seq++,
        })
      }

      flush()
    },
    // The stream starts over with the server's buffer after a reconnect. A paused view stays
    // as it is.
    () => {
      if (!isPaused.value) clearBuffer()
    },
  )

  resetBuffer = clearBuffer
  cancel = () => {
    stopWatch()
    flush.cancel()
    subscription.close()
  }
}

export const clearLogs = () => {
  resetBuffer?.()
  logs.value = []
  driver()
    .logs.clear?.()
    .catch(() => {})
}

export const stopLogs = () => {
  cancel?.()
  cancel = undefined
  resetBuffer = undefined
  logs.value = []
}
