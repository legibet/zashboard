import { getSingboxClient } from '@/api/singbox/client'
import { subscribeSingboxStream, type StreamHandle } from '@/api/singbox/streams'
import { useStorage } from '@/composables/use-storage'
import {
  ServiceStatus_Type,
  type DeprecatedWarning,
  type ServiceStatus,
} from '@/gen/daemon/started_service_pb'
import { dismissNotification, showNotification } from '@/helper/notification'
import { activeBackend } from '@/store/setup'
import { ref, shallowRef } from 'vue'

export const apiVersion = ref(0)
export const serviceStatus = shallowRef<ServiceStatus | null>(null)
export const deprecatedWarnings = shallowRef<DeprecatedWarning[]>([])
export const ignoreDeprecatedWarnings = useStorage<boolean>(
  'config/singbox-ignore-deprecated-warnings',
  false,
)

const FATAL_NOTIFICATION_KEY = 'singbox:service-fatal'
let serviceStatusHandle: StreamHandle | null = null
let sessionGeneration = 0
let lastFatalMessage = ''

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

export const resetSingboxCoreState = () => {
  sessionGeneration += 1
  serviceStatusHandle?.close()
  serviceStatusHandle = null
  apiVersion.value = 0
  serviceStatus.value = null
  deprecatedWarnings.value = []
  lastFatalMessage = ''
  dismissNotification(FATAL_NOTIFICATION_KEY)
}

export const dismissDeprecatedWarning = (index = 0) => {
  if (index < 0 || index >= deprecatedWarnings.value.length) return
  deprecatedWarnings.value = deprecatedWarnings.value.filter((_, i) => i !== index)
}

export const dismissAllDeprecatedWarnings = (ignoreFuture = false) => {
  if (ignoreFuture) {
    ignoreDeprecatedWarnings.value = true
  }
  deprecatedWarnings.value = []
}

export const initSingboxCoreState = async () => {
  const backend = activeBackend.value
  const client = getSingboxClient()

  if (!backend || backend.type !== 'singbox' || !client) return

  const generation = sessionGeneration

  if (!serviceStatusHandle) {
    serviceStatusHandle = subscribeSingboxStream<ServiceStatus>('serviceStatus', (status) => {
      if (generation !== sessionGeneration) return

      serviceStatus.value = status

      if (status.status === ServiceStatus_Type.FATAL && status.errorMessage) {
        if (status.errorMessage !== lastFatalMessage) {
          lastFatalMessage = status.errorMessage
          showNotification({
            key: FATAL_NOTIFICATION_KEY,
            content: 'singboxNotification',
            params: { message: escapeHtml(status.errorMessage) },
            type: 'alert-error',
            timeout: 0,
          })
        }
      } else if (status.status === ServiceStatus_Type.STARTED) {
        lastFatalMessage = ''
        dismissNotification(FATAL_NOTIFICATION_KEY)
      }
    })
  }

  if (ignoreDeprecatedWarnings.value) return

  try {
    const res = await client.getDeprecatedWarnings({})
    if (
      generation !== sessionGeneration ||
      activeBackend.value?.type !== 'singbox' ||
      ignoreDeprecatedWarnings.value
    ) {
      return
    }
    deprecatedWarnings.value = res.warnings
  } catch {
    // Older/minimal servers or transient startup states may reject; ignore quietly.
  }
}
