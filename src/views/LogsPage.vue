<template>
  <div
    :class="
      isLogTable
        ? 'relative flex size-full flex-col overflow-hidden'
        : 'relative size-full overflow-x-hidden'
    "
    :style="isLogTable ? padding : undefined"
  >
    <template v-if="isLogTable">
      <LogsCtrl />
      <LogsTable
        :logs="renderLogs"
        @connection-click="handlerConnectionClick"
      />
    </template>
    <VirtualScroller
      v-else
      :data="renderLogs"
      :size="44"
    >
      <template v-slot:before>
        <LogsCtrl />
      </template>
      <template v-slot="{ item }: { item: LogWithSeq }">
        <LogsCard
          :log="item"
          @connection-click="handlerConnectionClick"
        />
      </template>
    </VirtualScroller>
    <DialogWrapper
      v-model="connectionLogsDialogVisible"
      no-padding
      :title="`${t('sameConnectionLogs')} (${connectionLogID})`"
    >
      <div class="bg-base-200 flex flex-col gap-2 p-2">
        <div
          v-for="log in connectionLogs"
          :key="log.seq"
          class="base-container"
        >
          <LogsCard
            :log="log"
            connection-detail-disabled
          />
        </div>
      </div>
    </DialogWrapper>
  </div>
</template>

<script setup lang="ts">
import { logs } from '@/assembly/logs'
import DialogWrapper from '@/components/common/DialogWrapper.vue'
import VirtualScroller from '@/components/common/VirtualScroller.vue'
import LogsCtrl from '@/components/controls/LogsCtrl.tsx'
import LogsCard from '@/components/logs/LogsCard.vue'
import LogsTable from '@/components/logs/LogsTable.vue'
import { usePaddingForViews } from '@/composables/use-padding-for-views'
import { LIST_DISPLAY_STYLE } from '@/constant'
import { toSearchRegex } from '@/helper/search'
import { logFilter, logFilterEnabled, logFilterRegex, logTypeFilter } from '@/store/logs'
import { logDisplayStyle } from '@/store/settings'
import { activeBackend } from '@/store/setup'
import type { LogWithSeq } from '@/types'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

const isLogTable = computed(() => logDisplayStyle.value === LIST_DISPLAY_STYLE.TABLE)
const { padding } = usePaddingForViews({
  offsetTop: 0,
  offsetBottom: 0,
})

const renderLogs = computed(() => {
  let result = logs.value
  const searchRegex = toSearchRegex(logFilter.value)

  if (logFilter.value || logTypeFilter.value) {
    const type = logTypeFilter.value

    result = logs.value.filter(
      (log) =>
        (!searchRegex || searchRegex.testAny([log.plain, log.time, log.type])) &&
        (!type || log.logType === type || log.type === type),
    )
  }

  if (logFilterEnabled.value && logFilterRegex.value) {
    const hideRegex = toSearchRegex(logFilterRegex.value)

    if (hideRegex) {
      result = result.filter((log) => !hideRegex.testAny([log.plain, log.time, log.type]))
    }
  }

  return result
})

const connectionLogID = ref('')
const connectionLogsDialogVisible = ref(false)
const connectionLogs = computed(() => {
  if (!connectionLogID.value) return []

  return logs.value.filter((log) => log.connectionID === connectionLogID.value).reverse()
})

const handlerConnectionClick = (connectionID: string) => {
  // The click that ends a text selection is not a request for the dialog.
  if (window.getSelection()?.toString()) return

  connectionLogID.value = connectionID
  connectionLogsDialogVisible.value = true
}

watch(activeBackend, () => {
  connectionLogsDialogVisible.value = false
  connectionLogID.value = ''
})
</script>
