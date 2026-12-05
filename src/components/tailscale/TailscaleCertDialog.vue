<template>
  <DialogWrapper
    v-model="isOpen"
    :title="$t('certificates')"
    box-class="max-w-lg"
  >
    <div class="flex flex-col gap-3">
      <div class="flex flex-col gap-1.5">
        <span class="text-base-content/60 text-xs font-medium">{{ $t('domain') }}</span>
        <SelectInput
          v-if="domainOptions.length > 1"
          v-model="selectedDomain"
          :options="domainOptions"
          class="select-sm w-full"
        />
        <div
          v-else-if="selectedDomain"
          class="bg-base-200/60 truncate rounded-lg px-3 py-2 font-mono text-xs"
        >
          {{ selectedDomain }}
        </div>
        <div
          v-else
          class="text-base-content/50 text-xs"
        >
          {{ $t('noData') }}
        </div>
      </div>

      <div class="flex justify-end">
        <button
          type="button"
          class="btn btn-sm btn-primary"
          :disabled="loading || !selectedDomain"
          @click="handleFetch"
        >
          <span
            v-if="loading"
            class="loading loading-spinner loading-xs"
          />
          <span>{{ $t('fetchCertificate') }}</span>
        </button>
      </div>

      <div
        v-if="certPem"
        class="flex flex-col gap-1.5"
      >
        <div class="flex items-center justify-between gap-2">
          <span class="text-base-content/60 text-xs font-medium">
            {{ $t('certificatePEM') }}
          </span>
          <div class="flex items-center gap-1">
            <button
              type="button"
              class="btn btn-ghost btn-xs"
              @click="copyValue(certPem)"
            >
              <DocumentDuplicateIcon class="h-3.5 w-3.5" />
              <span>{{ $t('copy') }}</span>
            </button>
            <button
              type="button"
              class="btn btn-ghost btn-xs"
              @click="downloadPem(`${selectedDomain}.crt`, certPem)"
            >
              <ArrowDownTrayIcon class="h-3.5 w-3.5" />
              <span>{{ $t('download') }}</span>
            </button>
          </div>
        </div>
        <pre
          class="bg-base-200/70 max-h-40 overflow-auto rounded-lg p-2.5 font-mono text-[11px] leading-relaxed select-all"
          >{{ certPem }}</pre>
      </div>

      <div
        v-if="keyPem"
        class="flex flex-col gap-1.5"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="text-base-content/60 text-xs font-medium">
            {{ $t('privateKeyPEM') }}
          </span>
          <div class="flex items-center gap-1">
            <button
              type="button"
              class="btn btn-ghost btn-xs"
              @click="showKey = !showKey"
            >
              <EyeSlashIcon
                v-if="showKey"
                class="h-3.5 w-3.5"
              />
              <EyeIcon
                v-else
                class="h-3.5 w-3.5"
              />
              <span>{{ showKey ? $t('hidePrivateKey') : $t('showPrivateKey') }}</span>
            </button>
            <button
              type="button"
              class="btn btn-ghost btn-xs"
              @click="copyValue(keyPem)"
            >
              <DocumentDuplicateIcon class="h-3.5 w-3.5" />
              <span>{{ $t('copy') }}</span>
            </button>
            <button
              type="button"
              class="btn btn-ghost btn-xs"
              @click="downloadPem(`${selectedDomain}.key`, keyPem)"
            >
              <ArrowDownTrayIcon class="h-3.5 w-3.5" />
              <span>{{ $t('download') }}</span>
            </button>
          </div>
        </div>
        <pre
          class="bg-base-200/70 max-h-40 overflow-auto rounded-lg p-2.5 font-mono text-[11px] leading-relaxed"
          :class="showKey ? 'select-all' : 'text-base-content/50 select-none'"
          >{{ showKey ? keyPem : maskedKeyPem }}</pre>
      </div>
    </div>
  </DialogWrapper>
</template>

<script setup lang="ts">
import { fetchTailscaleCertificate, tailscaleSessionId } from '@/assembly/singbox-tailscale'
import DialogWrapper from '@/components/common/DialogWrapper.vue'
import SelectInput, { type SelectOption } from '@/components/common/SelectInput.vue'
import type { TailscaleEndpointStatus } from '@/gen/daemon/started_service_pb'
import { showNotification } from '@/helper/notification'
import { getRequestErrorMessage } from '@/helper/request-error'
import {
  ArrowDownTrayIcon,
  DocumentDuplicateIcon,
  EyeIcon,
  EyeSlashIcon,
} from '@heroicons/vue/24/outline'
import { useClipboard } from '@vueuse/core'
import { computed, ref, watch } from 'vue'

const props = defineProps<{
  endpoint: TailscaleEndpointStatus
}>()

const isOpen = defineModel<boolean>()

const { copy } = useClipboard()

const selectedDomain = ref('')
const loading = ref(false)
const certPem = ref('')
const keyPem = ref('')
const showKey = ref(false)
let fetchToken = 0

const domainOptions = computed<SelectOption<string>[]>(() =>
  props.endpoint.certDomains.map((domain) => ({ value: domain, label: domain })),
)

const maskedKeyPem = computed(() =>
  keyPem.value
    .split('\n')
    .filter((line) => line.length > 0)
    .map(() => '•'.repeat(40))
    .join('\n'),
)

const clearCertState = () => {
  fetchToken += 1
  loading.value = false
  certPem.value = ''
  keyPem.value = ''
  showKey.value = false
}

const ensureSelectedDomain = () => {
  const domains = props.endpoint.certDomains
  if (domains.length === 0) {
    selectedDomain.value = ''
    return
  }
  if (!domains.includes(selectedDomain.value)) {
    selectedDomain.value = domains[0]
  }
}

watch(
  isOpen,
  (open) => {
    if (open) {
      ensureSelectedDomain()
    } else {
      clearCertState()
      loading.value = false
    }
  },
  { immediate: true },
)

watch(
  () => [props.endpoint.endpointTag, props.endpoint.certDomains] as const,
  () => {
    clearCertState()
    ensureSelectedDomain()
  },
)

watch(selectedDomain, () => {
  clearCertState()
})

watch(tailscaleSessionId, () => {
  clearCertState()
  isOpen.value = false
})

const handleFetch = async () => {
  const domain = selectedDomain.value
  if (!domain || loading.value) return

  const originSession = tailscaleSessionId.value
  const token = ++fetchToken
  loading.value = true
  try {
    const res = await fetchTailscaleCertificate(props.endpoint.endpointTag, domain, originSession)
    if (token !== fetchToken || !isOpen.value || originSession !== tailscaleSessionId.value) return
    if (res) {
      const decoder = new TextDecoder()
      certPem.value = decoder.decode(res.certificatePEM)
      keyPem.value = decoder.decode(res.privateKeyPEM)
      showKey.value = false
    }
  } catch (error) {
    if (token === fetchToken && originSession === tailscaleSessionId.value) {
      showNotification({
        content: getRequestErrorMessage(error),
        type: 'alert-error',
        plainText: true,
      })
    }
  } finally {
    if (token === fetchToken) {
      loading.value = false
    }
  }
}

const copyValue = (value: string) => {
  if (!value) return
  copy(value)
  showNotification({ content: 'copySuccess', type: 'alert-success', timeout: 2000 })
}

const downloadPem = (filename: string, content: string) => {
  const blob = new Blob([content], { type: 'application/x-pem-file' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}
</script>
