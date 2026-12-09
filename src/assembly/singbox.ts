import { ref, shallowRef } from 'vue'

// State of the active sing-box session that more than one assembly module needs.
export const apiVersion = ref(0)
export const outboundTags = shallowRef<string[]>([])

export const resetSingboxState = () => {
  apiVersion.value = 0
  outboundTags.value = []
}
