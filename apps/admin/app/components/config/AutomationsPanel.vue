<script setup lang="ts">
import { ref } from 'vue';
import type { AutomationRule } from '@tasuke/sdk';
import type { AutomationRuleActions } from '../../composables/useAutomationRules';
import { automationActionCount, describeAutomationTrigger } from '../../utils/automation-rules';
import { problemMessageKey } from '../../utils/problem';
import UiButton from '../ui/UiButton.vue';
import UiState from '../ui/UiState.vue';

/** The ordered list of a product's automation rules (ADR-0085 §10): name, whether it runs, what triggers it and how many actions it has; enable and disable here, edit in a later slice. */
const props = defineProps<{
  rules: readonly AutomationRule[];
  actions: AutomationRuleActions;
}>();
const { t, te } = useI18n();

const busy = ref<string>();
const notice = ref<string>();

async function toggle(rule: AutomationRule): Promise<void> {
  if (busy.value !== undefined) return;
  notice.value = undefined;
  busy.value = rule.id;
  try {
    const outcome = await (rule.enabled ? props.actions.disable(rule.id) : props.actions.enable(rule.id));
    if (!outcome.ok) notice.value = t(problemMessageKey(outcome.code ?? 'UNKNOWN', (key) => te(key)));
  } finally {
    busy.value = undefined;
  }
}
</script>

<template>
  <section
    class="automations"
    data-part="automation-rule-list"
  >
    <UiState
      v-if="rules.length === 0"
      kind="empty"
      :title="t('config.automations.empty.title')"
      :description="t('config.automations.empty.text')"
    />
    <ul
      v-else
      class="automations__list"
    >
      <li
        v-for="rule in rules"
        :key="rule.id"
        class="automations__row"
        data-part="automation-rule"
      >
        <div class="automations__main">
          <p class="automations__name">
            {{ rule.name }}
          </p>
          <p class="automations__meta">
            <span :data-enabled="rule.enabled ? 'true' : 'false'">{{ rule.enabled ? t('config.automations.enabled') : t('config.automations.disabled') }}</span>
            <span aria-hidden="true"> · </span>
            <span>{{ describeAutomationTrigger(rule.trigger, (key, params) => t(key, params ?? {})) }}</span>
            <span aria-hidden="true"> · </span>
            <span>{{ t('config.automations.actionCount', { count: automationActionCount(rule) }, automationActionCount(rule)) }}</span>
            <span
              v-if="rule.stopProcessing"
              aria-hidden="true"
            >
              · {{ t('config.automations.stopProcessing') }}
            </span>
          </p>
        </div>
        <UiButton
          variant="secondary"
          :data-part="rule.enabled ? 'automation-disable' : 'automation-enable'"
          :busy="busy === rule.id"
          @click="toggle(rule)"
        >
          {{ rule.enabled ? t('config.automations.turnOff') : t('config.automations.turnOn') }}
        </UiButton>
      </li>
    </ul>
    <p
      v-if="notice"
      class="automations__notice"
      role="status"
    >
      {{ notice }}
    </p>
  </section>
</template>

<style scoped>
.automations__list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.automations__row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-4);
  padding: var(--space-4);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
}
.automations__name {
  margin: 0;
  font-weight: 600;
}
.automations__meta {
  margin: var(--space-1) 0 0;
  color: var(--color-text-muted);
  font-size: var(--text-sm);
}
.automations__notice {
  margin: var(--space-4) 0 0;
  color: var(--color-danger);
}
</style>
