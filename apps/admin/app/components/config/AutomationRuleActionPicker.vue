<script setup lang="ts">
import type { AutomationAction } from '@tasuke/sdk';
import { ACTION_GROUPS } from '../../utils/automation-rule-actions';
import UiButton from '../ui/UiButton.vue';

/** What a rule can do, by whom it reaches: choosing one adds it. */
const emit = defineEmits<{ pick: [type: AutomationAction['type']] }>();
const { t } = useI18n();
</script>

<template>
  <div
    v-for="group in ACTION_GROUPS"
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
