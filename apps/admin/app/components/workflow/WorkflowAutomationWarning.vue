<script setup lang="ts">
import { computed } from 'vue';
import { cellText } from '../../utils/directory';
import type { Lookup } from '../../utils/directory';
import { withRule } from '../../utils/automation-address';
import { PRODUCT_PARAMETER } from '../../utils/product-address';
import type { AutomationImpact } from '../../utils/workflow-store';
import ConfigDialog from '../config/ConfigDialog.vue';

/**
 * The warning before publishing a version of the flow that would stop automation rules from changing the status (ADR-0144 §5): each rule by its name, with the statuses it stops from, or that
 * this could not be checked. It never blocks: the submit button publishes anyway. Each rule opens in a new tab, on its own address, because leaving the editor would lose the draft. `impact` stays while the
 * dialog closes, so its words do not change on the way out.
 */
const props = defineProps<{ open: boolean; impact: AutomationImpact | undefined; productId: string; lookup: Lookup }>();
const emit = defineEmits<{ proceed: []; close: [] }>();
const { t } = useI18n();
const rules = computed(() => (props.impact?.ok === true ? props.impact.rules : []));
const failed = computed(() => props.impact?.ok === false);
const rulePage = (ruleId: string): string => `/product/automations?${new URLSearchParams(withRule({ [PRODUCT_PARAMETER]: props.productId }, ruleId)).toString()}`;
const namesOf = (statusIds: readonly string[]): string => statusIds.map((id) => cellText(id, props.lookup.statusName(id))).join(', ');
</script>

<template>
  <ConfigDialog
    :open="open"
    :title="t(failed ? 'config.workflow.automationWarning.failedTitle' : 'config.workflow.automationWarning.title')"
    :submit-label="t('config.workflow.automationWarning.publishAnyway')"
    @submit="emit('proceed')"
    @close="emit('close')"
  >
    <div
      class="automation-warning"
      data-part="automation-warning"
    >
      <p v-if="failed">
        {{ t('config.workflow.automationWarning.failedText') }}
      </p>
      <template v-else>
        <p>{{ t('config.workflow.automationWarning.text') }}</p>
        <ul>
          <li
            v-for="rule in rules"
            :key="rule.id"
          >
            <NuxtLink
              :to="rulePage(rule.id)"
              target="_blank"
              rel="noopener noreferrer"
              :aria-label="t('config.workflow.automationWarning.openRule', { name: rule.name })"
            >
              {{ rule.name }}
            </NuxtLink>
            <span class="cfg-muted">{{ t('config.workflow.automationWarning.from', { statuses: namesOf(rule.statusIds) }) }}</span>
          </li>
        </ul>
        <p>{{ t('config.workflow.automationWarning.suggestion') }}</p>
      </template>
    </div>
  </ConfigDialog>
</template>

<style scoped>
.automation-warning {
  display: grid;
  gap: var(--space-2);
}
.automation-warning p {
  margin: 0;
}
.automation-warning ul {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding-inline-start: var(--space-4);
}
.automation-warning li {
  overflow-wrap: anywhere;
}
.automation-warning li > span {
  display: block;
}
</style>
