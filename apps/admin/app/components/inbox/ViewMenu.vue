<script setup lang="ts">
import { computed } from 'vue';
import type { AgentPreferences } from '@tasuke/sdk';
import type { FilterChoice } from '../../composables/useFilterFields';
import { MAX_FILTER_VALUES } from '../../utils/ticket-query';
import UiIcon from '../ui/UiIcon.vue';
import UiMenu from '../ui/UiMenu.vue';
import ChoiceList from './ChoiceList.vue';

/**
 * ADR-0159 §1: «Vista», how the table looks, which is not a filter: its density, the same preference as in the profile (ADR-0102 §5), and the custom fields shown as columns (ADR-0118 §10), for a product
 * that has some; the escalations only have the density (ADR-0161 §1). It stays open while they change: the table behind it shows each one.
 */
type Density = AgentPreferences['inboxDensity'];
withDefaults(defineProps<{ density: Density; columns?: readonly FilterChoice[]; chosen?: readonly string[] }>(), { columns: () => [], chosen: () => [] });
const emit = defineEmits<{ 'update:density': [density: Density]; 'update:columns': [columns: string[]] }>();
const { t } = useI18n();

const DENSITIES: readonly Density[] = ['comfortable', 'compact'];
const densities = computed(() => DENSITIES.map((value) => ({ value, label: t(`inbox.view.${value}`) })));
function choose(value: string | undefined): void {
  const density = DENSITIES.find((one) => one === value);
  if (density !== undefined) emit('update:density', density);
}
</script>

<template>
  <div class="view">
    <UiMenu
      variant="secondary"
      haspopup="false"
      layer
      focus-on-open
      part="view-menu"
      trigger-class="view__trigger"
      panel-class="view__panel"
    >
      <template #trigger>
        <UiIcon
          name="sliders"
          :size="16"
        />
        {{ t('inbox.view.label') }}
      </template>
      <ChoiceList
        single
        :label="t('inbox.view.density')"
        :choices="densities"
        :chosen="[density]"
        @update:chosen="choose($event[0])"
      />
      <ChoiceList
        v-if="columns.length > 0"
        class="view__columns"
        :label="t('inbox.view.columns')"
        :choices="columns"
        :chosen="chosen"
        :max="MAX_FILTER_VALUES"
        @update:chosen="emit('update:columns', $event)"
      />
    </UiMenu>
  </div>
</template>

<style scoped>
.view :deep(.view__trigger) {
  min-height: var(--control-height);
  padding: 0 var(--space-3);
  font-weight: 500;
  color: var(--color-ink);
  border-color: var(--color-line-strong);
  border-radius: var(--radius-sm);
}

.view :deep(.view__panel) {
  width: 16rem;
  padding: var(--space-2);
}

.view__columns {
  max-height: 20rem;
  margin-top: 0.375rem;
  padding-top: 0.375rem;
  overflow-y: auto;
  border-top: 1px solid var(--color-line);
}
</style>
