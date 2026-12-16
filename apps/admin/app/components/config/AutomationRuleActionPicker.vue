<script setup lang="ts">
import { computed } from 'vue';
import type { AutomationAction } from '@tasuke/sdk';
import { ACTION_GROUPS } from '../../utils/automation-rule-actions';
import { refusesCustomerNotice } from '../../utils/automation-rule-draft';
import UiButton from '../ui/UiButton.vue';

/**
 * What a rule can do, by whom it reaches: choosing one adds it. `triggerEvent`: the event the rule runs on; the customer notice is not offered for `ESCALATED_TO_TEAM` (ADR-0149 §3: it would tell the
 * customer which team the ticket went to).
 */
const props = defineProps<{ triggerEvent?: string }>();
const emit = defineEmits<{ pick: [type: AutomationAction['type']] }>();
const { t } = useI18n();
const groups = computed(() => ACTION_GROUPS.map(({ id, types }) => ({ id, types: types.filter((type) => type !== 'SEND_CUSTOMER_NOTICE' || !refusesCustomerNotice(props.triggerEvent)) })).filter(({ types }) => types.length > 0));
</script>

<template>
  <div
    v-for="group in groups"
    :key="group.id"
    class="picker"
    role="group"
    :aria-label="t(`config.automations.actionGroup.${group.id}`)"
  >
    <h3 class="picker__title">{{ t(`config.automations.actionGroup.${group.id}`) }}</h3>
    <div class="picker__kinds">
      <UiButton
        v-for="type in group.types"
        :key="type"
        variant="secondary"
        :data-part="`pick-${type}`"
        @click="emit('pick', type)"
      >
        {{ t(`config.automations.runs.action.${type}`) }}
      </UiButton>
    </div>
  </div>
</template>

<style scoped>
.picker__title {
  margin: 0 0 var(--space-2);
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
  font-weight: 600;
}
.picker__kinds {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
</style>
