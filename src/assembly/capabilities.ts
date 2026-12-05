import { fetchDaeCapabilitiesAPI } from '@/api/dae'
import { activeBackend } from '@/store/setup'
import type { DaeCapabilities } from '@/types'
import { ref } from 'vue'

export const daeCapabilities = ref<DaeCapabilities | null>(null)
let capabilitiesGeneration = 0

export const resetCapabilities = () => {
  capabilitiesGeneration += 1
  daeCapabilities.value = null
}

export const fetchCapabilities = async () => {
  const generation = ++capabilitiesGeneration

  if (activeBackend.value?.type !== 'dae') {
    resetCapabilities()
    return
  }

  try {
    const caps = await fetchDaeCapabilitiesAPI()
    if (generation === capabilitiesGeneration && activeBackend.value?.type === 'dae') {
      daeCapabilities.value = caps
    }
  } catch {
    if (generation === capabilitiesGeneration) {
      daeCapabilities.value = null
    }
  }
}
