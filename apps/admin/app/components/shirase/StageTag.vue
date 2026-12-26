<script setup lang="ts">
import type { IncidentStage } from '../../utils/bulletins';
import { STAGE_ICONS } from '../../utils/bulletins';
import UiIcon from '../ui/UiIcon.vue';

/** ADR-0173 §2: the stage of an incident, a mark and the word. It is not a status of a ticket, so it takes no seal. */
defineProps<{ stage: IncidentStage }>();
const { t } = useI18n();
</script>

<template>
  <span
    class="stage"
    data-part="stage"
  >
    <UiIcon
      :name="STAGE_ICONS[stage]"
      :size="14"
    />
    {{ t(`shirase.bulletins.stage.${stage}`) }}
  </span>
</template>

<style scoped>
.stage {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: var(--space-1);
  min-height: 1.75rem;
  padding: 0 var(--space-2);
  font-size: var(--text-xs);
  font-weight: 700;
  white-space: nowrap;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
}
</style>
