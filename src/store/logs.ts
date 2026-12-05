import { useStorage } from '@/composables/use-storage'
import { stripAnsi } from '@/helper/ansi'
import { ref } from 'vue'

export const logFilter = ref('')
export const logTypeFilter = ref('')
export const logFilterRegex = useStorage<string>('config/log-filter-regex', '')
export const logFilterEnabled = useStorage<boolean>('config/log-filter-enabled', false)

export const getLogConnectionID = (payload: string): string | null =>
  stripAnsi(payload).match(/^\[(\d+)\s[^\]]*\]/)?.[1] ?? null
