<template>
  <div
    v-if="uptime"
    class="text-base-content/60 flex items-center gap-1"
    @mouseenter="showTip($event, tooltip)"
  >
    <ClockIcon class="h-3.5 w-3.5 shrink-0" />
    <span class="truncate">{{ uptime }}</span>
  </div>
</template>

<script setup lang="ts">
import { startedAt } from '@/assembly/version'
import { useTooltip } from '@/composables/use-tooltip'
import { prettyUptimeHelper } from '@/helper/utils'
import { ClockIcon } from '@heroicons/vue/24/outline'
import dayjs from 'dayjs'
import { computed, onScopeDispose, ref } from 'vue'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
const { showTip } = useTooltip()

const now = ref(Date.now())
const timer = setInterval(() => (now.value = Date.now()), 1000)
onScopeDispose(() => clearInterval(timer))

const tooltip = computed(
  () => `${t('startTime')} — ${dayjs(startedAt.value).format('YYYY-MM-DD HH:mm:ss')}`,
)

const uptime = computed(() => {
  if (!startedAt.value) return ''
  return prettyUptimeHelper(Math.max(0, Math.floor((now.value - startedAt.value) / 1000)))
})
</script>
