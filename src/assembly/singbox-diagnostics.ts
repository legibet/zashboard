import { serverStream } from '@/api/singbox/streams'
import { outboundTags } from '@/assembly/singbox'
import {
  StartedService,
  type NetworkQualityTestProgress,
  type STUNTestProgress,
} from '@/gen/daemon/started_service_pb'
import { getRequestErrorMessage } from '@/helper/request-error'
import { computed, ref, shallowRef, watch } from 'vue'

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

const PHASE_IDLE = 0
const PHASE_DOWNLOAD = 1
const PHASE_UPLOAD = 2

export const nqConfigURL = ref(NETWORK_QUALITY_DEFAULT_URL)
export const nqOutbound = ref('')
export const nqSerial = ref(false)
export const nqHttp3 = ref(false)
export const nqMaxRuntime = ref(20)
export const nqRunning = ref(false)
export const nqDownloading = ref(false)
export const nqUploading = ref(false)
export const nqError = ref('')
export const nqProgress = shallowRef<NetworkQualityTestProgress>()
export const nqElapsedMs = ref(0)
export const nqFinished = computed(() => nqProgress.value?.isFinal ?? false)
export const nqDownloadHistory = shallowRef<[number, number][]>([])
export const nqUploadHistory = shallowRef<[number, number][]>([])
export const nqWindowSec = ref(21)

let nqController: AbortController | null = null

export const cancelNetworkQualityTest = () => {
  nqController?.abort()
  nqController = null
  nqRunning.value = false
  nqDownloading.value = false
  nqUploading.value = false
}

export const startNetworkQualityTest = async () => {
  cancelNetworkQualityTest()

  const controller = new AbortController()
  const serial = nqSerial.value

  nqController = controller
  nqRunning.value = true
  nqError.value = ''
  nqProgress.value = undefined
  nqElapsedMs.value = 0
  nqDownloadHistory.value = []
  nqUploadHistory.value = []
  nqWindowSec.value = nqMaxRuntime.value + 1

  try {
    for await (const update of serverStream(
      StartedService.method.startNetworkQualityTest,
      {
        configURL: nqConfigURL.value.trim(),
        outboundTag: nqOutbound.value,
        http3: nqHttp3.value,
        maxRuntimeSeconds: nqMaxRuntime.value,
        serial,
      },
      controller.signal,
    )) {
      if (controller.signal.aborted) break
      // A failure arrives as an otherwise empty final message: keep what was measured so far.
      if (update.error) {
        nqError.value = update.error
        break
      }

      nqProgress.value = update
      if (update.isFinal) break

      // The two directions run one after the other in serial mode and together otherwise,
      // where every update carries both capacities and the phase only names its sender.
      const measuring = update.phase === PHASE_DOWNLOAD || update.phase === PHASE_UPLOAD
      const download = measuring && (!serial || update.phase === PHASE_DOWNLOAD)
      const upload = measuring && (!serial || update.phase === PHASE_UPLOAD)

      nqDownloading.value = download
      nqUploading.value = upload

      // The clock restarts when the idle latency phase hands over to the measurement.
      if (update.phase !== PHASE_IDLE) nqElapsedMs.value = Number(update.elapsedMs)
      if (!measuring) continue

      const elapsedSec = nqElapsedMs.value / 1000

      if (download) {
        nqDownloadHistory.value = appendPoint(
          nqDownloadHistory.value,
          elapsedSec,
          Number(update.downloadCapacity),
        )
      }
      if (upload) {
        nqUploadHistory.value = appendPoint(
          nqUploadHistory.value,
          elapsedSec,
          Number(update.uploadCapacity),
        )
      }
    }
  } catch (error) {
    if (!controller.signal.aborted) nqError.value = getRequestErrorMessage(error)
  } finally {
    if (nqController === controller) cancelNetworkQualityTest()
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

export const cancelStunTest = () => {
  stunController?.abort()
  stunController = null
  stunRunning.value = false
}

export const startStunTest = async () => {
  cancelStunTest()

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
      if (controller.signal.aborted) break
      // As with the network quality test, a failure carries no result of its own.
      if (update.error) {
        stunError.value = update.error
        break
      }

      stunResult.value = update
      if (update.isFinal) break
    }
  } catch (error) {
    if (!controller.signal.aborted) stunError.value = getRequestErrorMessage(error)
  } finally {
    if (stunController === controller) cancelStunTest()
  }
}

// An outbound that is no longer offered falls back to the default one.
watch(outboundTags, (tags) => {
  if (!tags.includes(nqOutbound.value)) nqOutbound.value = ''
  if (!tags.includes(stunOutbound.value)) stunOutbound.value = ''
})

// ============================================================================
// Session Teardown
// ============================================================================

export const resetSingboxDiagnostics = () => {
  cancelNetworkQualityTest()
  cancelStunTest()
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
