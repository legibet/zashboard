import { getSingboxClient } from '@/api/singbox/client'
import { serverStream } from '@/api/singbox/streams'
import { singboxOutboundTags } from '@/assembly/driver/singbox'
import {
  StartedService,
  type NetworkQualityTestProgress,
  type STUNTestProgress,
} from '@/gen/daemon/started_service_pb'
import { getRequestErrorMessage } from '@/helper/request-error'
import { computed, ref, shallowRef } from 'vue'

export { singboxOutboundTags }

export const NETWORK_QUALITY_DEFAULT_URL = 'https://mensura.cdn-apple.com/api/v1/gm/config'
export const STUN_PRESET_SERVERS = [
  'stun.voipgate.com:3478',
  'stun.cloudflare.com:3478',
  'stun.l.google.com:19302',
  'stun.nextcloud.com:443',
  'stun.miwifi.com:3478',
]
export const STUN_DEFAULT_SERVER = STUN_PRESET_SERVERS[0]

export type DiagnosticTone = 'neutral' | 'good' | 'medium' | 'bad'

const NAT_MAPPING_LABELS: Record<number, { label: string; tone: DiagnosticTone }> = {
  2: { label: 'Endpoint Independent', tone: 'good' },
  3: { label: 'Address Dependent', tone: 'medium' },
  4: { label: 'Address and Port Dependent', tone: 'bad' },
}

const NAT_FILTERING_LABELS: Record<number, { label: string; tone: DiagnosticTone }> = {
  1: { label: 'Endpoint Independent', tone: 'good' },
  2: { label: 'Address Dependent', tone: 'medium' },
  3: { label: 'Address and Port Dependent', tone: 'bad' },
}

export const natMappingInfo = (value: number): { label: string; tone: DiagnosticTone } =>
  NAT_MAPPING_LABELS[value] ?? { label: 'Unknown', tone: 'neutral' }

export const natFilteringInfo = (value: number): { label: string; tone: DiagnosticTone } =>
  NAT_FILTERING_LABELS[value] ?? { label: 'Unknown', tone: 'neutral' }

export const formatBitrate = (bps: number | bigint): string => {
  const value = Number(bps)
  if (!Number.isFinite(value) || value <= 0) return '0 bps'
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1)} Gbps`
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)} Mbps`
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)} Kbps`
  return `${Math.round(value)} bps`
}

export const splitBitrate = (bps: number | bigint): { value: string; unit: string } => {
  if (Number(bps) <= 0) return { value: '-', unit: '' }
  const [value, unit] = formatBitrate(bps).split(' ')
  return { value, unit }
}

const appendPoint = (points: [number, number][], x: number, y: number): [number, number][] =>
  points.at(-1)?.[0] === x ? [...points.slice(0, -1), [x, y]] : [...points, [x, y]]

// ============================================================================
// Network Quality Test
// ============================================================================

export const nqConfigURL = ref(NETWORK_QUALITY_DEFAULT_URL)
export const nqOutbound = ref('')
export const nqSerial = ref(false)
export const nqHttp3 = ref(false)
export const nqMaxRuntime = ref(20)
export const nqRunning = ref(false)
export const nqError = ref('')
export const nqProgress = shallowRef<NetworkQualityTestProgress>()
export const nqElapsedMs = ref(0)
export const nqFinished = computed(() => nqProgress.value?.isFinal ?? false)
export const nqDownloadHistory = shallowRef<[number, number][]>([])
export const nqUploadHistory = shallowRef<[number, number][]>([])
export const nqWindowSec = ref(21)

let nqController: AbortController | null = null
let nqGeneration = 0
let outboundsAuthoritative = false

export const reconcileDiagnosticOutbounds = (tags: string[]) => {
  outboundsAuthoritative = true
  if (nqOutbound.value && !tags.includes(nqOutbound.value)) {
    nqOutbound.value = ''
  }
  if (stunOutbound.value && !tags.includes(stunOutbound.value)) {
    stunOutbound.value = ''
  }
}

export const cancelNetworkQualityTest = () => {
  nqGeneration += 1
  nqController?.abort()
  nqController = null
  nqRunning.value = false
}

export const startNetworkQualityTest = async () => {
  if (!getSingboxClient()) return
  if (outboundsAuthoritative) reconcileDiagnosticOutbounds(singboxOutboundTags.value)

  nqGeneration += 1
  const generation = nqGeneration
  nqController?.abort()

  const controller = new AbortController()
  nqController = controller
  nqRunning.value = true
  nqError.value = ''
  nqProgress.value = undefined
  nqElapsedMs.value = 0
  nqDownloadHistory.value = []
  nqUploadHistory.value = []
  nqWindowSec.value = nqMaxRuntime.value + 1
  let maxBandwidthSec = -1

  try {
    for await (const update of serverStream(
      StartedService.method.startNetworkQualityTest,
      {
        configURL: nqConfigURL.value.trim(),
        outboundTag: nqOutbound.value,
        http3: nqHttp3.value,
        maxRuntimeSeconds: nqMaxRuntime.value,
        serial: nqSerial.value,
      },
      controller.signal,
    )) {
      if (generation !== nqGeneration || controller.signal.aborted) break
      nqProgress.value = update
      const elapsedMs = Number(update.elapsedMs)
      if (elapsedMs > 0) {
        nqElapsedMs.value = elapsedMs
      }
      // Plot only bandwidth-test phases (1 = download, 2 = upload); sing-box resets elapsedMs
      // when transitioning from phase 0 (idle latency) and leaves elapsedMs at 0 on final summary.
      if ((update.phase === 1 || update.phase === 2) && !update.isFinal) {
        const elapsedSec = elapsedMs / 1000
        if (elapsedSec >= maxBandwidthSec) {
          maxBandwidthSec = elapsedSec
          nqDownloadHistory.value = appendPoint(
            nqDownloadHistory.value,
            elapsedSec,
            Number(update.downloadCapacity),
          )
          nqUploadHistory.value = appendPoint(
            nqUploadHistory.value,
            elapsedSec,
            Number(update.uploadCapacity),
          )
        }
      }
      if (update.error) nqError.value = update.error
      if (update.isFinal) break
    }
  } catch (error) {
    if (generation === nqGeneration && !controller.signal.aborted) {
      nqError.value = getRequestErrorMessage(error)
    }
  } finally {
    if (generation === nqGeneration && nqController === controller) {
      nqController = null
      nqRunning.value = false
    }
  }
}

// ============================================================================
// STUN Test
// ============================================================================

export const stunServer = ref(STUN_DEFAULT_SERVER)
export const stunOutbound = ref('')
export const stunRunning = ref(false)
export const stunError = ref('')
export const stunResult = shallowRef<STUNTestProgress>()

let stunController: AbortController | null = null
let stunGeneration = 0

export const cancelStunTest = () => {
  stunGeneration += 1
  stunController?.abort()
  stunController = null
  stunRunning.value = false
}

export const startStunTest = async () => {
  if (!getSingboxClient()) return
  if (outboundsAuthoritative) reconcileDiagnosticOutbounds(singboxOutboundTags.value)

  stunGeneration += 1
  const generation = stunGeneration
  stunController?.abort()

  const controller = new AbortController()
  stunController = controller
  stunRunning.value = true
  stunError.value = ''
  stunResult.value = undefined

  try {
    for await (const update of serverStream(
      StartedService.method.startSTUNTest,
      {
        server: stunServer.value.trim(),
        outboundTag: stunOutbound.value,
      },
      controller.signal,
    )) {
      if (generation !== stunGeneration || controller.signal.aborted) break
      stunResult.value = update
      if (update.error) stunError.value = update.error
      if (update.isFinal) break
    }
  } catch (error) {
    if (generation === stunGeneration && !controller.signal.aborted) {
      stunError.value = getRequestErrorMessage(error)
    }
  } finally {
    if (generation === stunGeneration && stunController === controller) {
      stunController = null
      stunRunning.value = false
    }
  }
}

// ============================================================================
// Session Teardown
// ============================================================================

export const resetSingboxDiagnostics = () => {
  cancelNetworkQualityTest()
  cancelStunTest()
  outboundsAuthoritative = false
  nqOutbound.value = ''
  nqError.value = ''
  nqProgress.value = undefined
  nqElapsedMs.value = 0
  nqDownloadHistory.value = []
  nqUploadHistory.value = []
  stunOutbound.value = ''
  stunError.value = ''
  stunResult.value = undefined
}
