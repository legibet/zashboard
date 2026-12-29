import { activeBackend } from '@/store/setup'
import type { Rule, RuleProvider } from '@/types'
import { ref } from 'vue'
import { can } from './backend'
import { driver } from './driver'
import { getSessionGeneration } from './session'

export const rules = ref<Rule[]>([])
export const ruleProviderList = ref<RuleProvider[]>([])

let rulesRequestSeq = 0

export const fetchRules = async () => {
  const session = getSessionGeneration()
  const backendUuid = activeBackend.value?.uuid
  const requestSeq = ++rulesRequestSeq

  if (!can('rules')) {
    rules.value = []
    ruleProviderList.value = []
    return
  }

  const payload = await driver().rules.fetch()

  if (
    requestSeq !== rulesRequestSeq ||
    session !== getSessionGeneration() ||
    activeBackend.value?.uuid !== backendUuid
  ) {
    return
  }

  rules.value = payload.rules
  ruleProviderList.value = payload.providers
}

export const toggleRuleDisabled = (rule: Rule, disabled: boolean) =>
  driver().rules.toggleDisabled(rule, disabled)

export const updateRuleProvider = (name: string) => driver().rules.updateProvider(name)
