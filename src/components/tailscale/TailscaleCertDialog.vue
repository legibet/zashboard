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
          :model-value="domain"
          :options="domainOptions"
          class="select-sm w-full"
          @update:model-value="selectedDomain = $event"
        />
        <div
          v-else-if="domain"
          class="bg-base-200/60 truncate rounded-lg px-3 py-2 font-mono text-xs"
        >
          {{ domain }}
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
          :disabled="loading || !domain"
          @click="handleFetch"
        >
          <span
            v-if="loading"
            class="loading loading-spinner loading-xs"
          />
          <span>{{ $t('fetchCertificate') }}</span>
        </button>
      </div>

      <template v-if="shownCert">
        <div class="flex flex-col gap-1.5">
          <div class="flex items-center justify-between gap-2">
            <span class="text-base-content/60 text-xs font-medium">
              {{ $t('certificatePEM') }}
            </span>
            <div class="flex items-center gap-1">
              <button
                type="button"
                class="btn btn-ghost btn-xs"
                @click="copyWithToast(shownCert.certPem)"
              >
                <DocumentDuplicateIcon class="h-3.5 w-3.5" />
                <span>{{ $t('copy') }}</span>
              </button>
              <button
                type="button"
                class="btn btn-ghost btn-xs"
                @click="downloadPem(`${shownCert.domain}.crt`, shownCert.certPem)"
              >
                <ArrowDownTrayIcon class="h-3.5 w-3.5" />
                <span>{{ $t('download') }}</span>
              </button>
            </div>
          </div>
          <pre
            class="bg-base-200/70 max-h-40 overflow-auto rounded-lg p-2.5 font-mono text-[11px] leading-relaxed select-all"
            >{{ shownCert.certPem }}</pre>
        </div>

        <div
          v-if="shownCert.keyPem"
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
                @click="copyWithToast(shownCert.keyPem)"
              >
                <DocumentDuplicateIcon class="h-3.5 w-3.5" />
                <span>{{ $t('copy') }}</span>
              </button>
              <button
                type="button"
                class="btn btn-ghost btn-xs"
                @click="downloadPem(`${shownCert.domain}.key`, shownCert.keyPem)"
              >
                <ArrowDownTrayIcon class="h-3.5 w-3.5" />
                <span>{{ $t('download') }}</span>
              </button>
            </div>
          </div>
          <pre
            class="bg-base-200/70 max-h-40 overflow-auto rounded-lg p-2.5 font-mono text-[11px] leading-relaxed"
            :class="showKey ? 'select-all' : 'text-base-content/50 select-none'"
            >{{ showKey ? shownCert.keyPem : maskedKeyPem }}</pre>
        </div>
      </template>
    </div>
  </DialogWrapper>
</template>

<script setup lang="ts">
import { fetchTailscaleCertificate } from '@/assembly/singbox-tailscale'
import DialogWrapper from '@/components/common/DialogWrapper.vue'
import SelectInput, { type SelectOption } from '@/components/common/SelectInput.vue'
import type { TailscaleEndpointStatus } from '@/gen/daemon/started_service_pb'
import { notifyRequestError } from '@/helper/request-error'
import { copyWithToast } from '@/helper/tailscale-ssh'
import { downloadBlob } from '@/helper/utils'
import {
  ArrowDownTrayIcon,
  DocumentDuplicateIcon,
  EyeIcon,
  EyeSlashIcon,
} from '@heroicons/vue/24/outline'
import { computed, ref, shallowRef, watch } from 'vue'

const props = defineProps<{
  endpoint: TailscaleEndpointStatus
}>()

const isOpen = defineModel<boolean>()

const selectedDomain = ref('')
const loading = ref(false)
const cert = shallowRef<{ domain: string; certPem: string; keyPem: string }>()
const showKey = ref(false)

// Falls back to the first domain while nothing (or a domain no longer offered) is selected.
const domain = computed(() =>
  props.endpoint.certDomains.includes(selectedDomain.value)
    ? selectedDomain.value
    : (props.endpoint.certDomains[0] ?? ''),
)

const domainOptions = computed<SelectOption<string>[]>(() =>
  props.endpoint.certDomains.map((value) => ({ value, label: value })),
)

const shownCert = computed(() => (cert.value?.domain === domain.value ? cert.value : undefined))

const maskedKeyPem = computed(() =>
  (shownCert.value?.keyPem ?? '')
    .split('\n')
    .filter((line) => line.length > 0)
    .map(() => '•'.repeat(40))
    .join('\n'),
)

// Do not keep the private key around once the dialog is closed.
watch(isOpen, (open) => {
  if (!open) {
    cert.value = undefined
    showKey.value = false
  }
})

const handleFetch = async () => {
  const target = domain.value
  if (!target || loading.value) return

  loading.value = true
  try {
    const res = await fetchTailscaleCertificate(props.endpoint.endpointTag, target)
    if (!isOpen.value) return
    const decoder = new TextDecoder()
    cert.value = {
      domain: target,
      certPem: decoder.decode(res.certificatePEM),
      keyPem: decoder.decode(res.privateKeyPEM),
    }
    showKey.value = false
  } catch (error) {
    notifyRequestError(error)
  } finally {
    loading.value = false
  }
}

const downloadPem = (filename: string, content: string) =>
  downloadBlob(new Blob([content], { type: 'application/x-pem-file' }), filename)
</script>
