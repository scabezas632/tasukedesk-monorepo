<script setup lang="ts">
import { computed } from 'vue';
import type { ProductAlias } from '@tasuke/sdk';
import { aliasChoices, groupChoices } from '../../utils/report-entry-filters';
import UiSelect from '../ui/UiSelect.vue';

/**
 * The group and alias filters of a report of the product (ADR-0116 §15): the reports are the agents', so the group is named here, and only here. Shown only when an
 * alias points at the product. Choosing a group drops an alias of another group. `''` is every ticket. It only chooses: the page reads the report.
 */
const props = defineProps<{ aliases: readonly ProductAlias[]; groupId: string; aliasId: string; idPrefix: string }>();
const emit = defineEmits<{ 'update:groupId': [value: string]; 'update:aliasId': [value: string] }>();
const { t } = useI18n();

const groups = computed(() => groupChoices(props.aliases, t));
const aliasOptions = computed(() => aliasChoices(props.aliases, props.groupId, t));

function pickGroup(value: string): void {
  emit('update:groupId', value);
  const alias = props.aliases.find((candidate) => candidate.id === props.aliasId);
  if (alias !== undefined && value !== '' && alias.groupId !== value) emit('update:aliasId', '');
}
</script>

<template>
  <fieldset
    v-if="aliases.length > 0"
    class="entry-filters"
    data-part="report-entry-filters"
  >
    <legend>{{ t('analytics.entryFilters.label') }}</legend>
    <div class="entry-filters__fields">
      <UiSelect
        :id="`${idPrefix}-group`"
        :model-value="groupId"
        :label="t('analytics.entryFilters.group')"
        :options="groups"
        compact
        data-part="report-group-filter"
        @update:model-value="pickGroup"
      />
      <UiSelect
        :id="`${idPrefix}-alias`"
        :model-value="aliasId"
        :label="t('analytics.entryFilters.alias')"
        :options="aliasOptions"
        compact
        data-part="report-alias-filter"
        @update:model-value="(value) => emit('update:aliasId', value)"
      />
    </div>
  </fieldset>
</template>

<style scoped>
.entry-filters {
  border: 0;
  margin: 0;
  padding: 0;
}

.entry-filters legend {
  margin-bottom: var(--space-2);
  font-size: var(--text-sm);
  font-weight: 600;
}
.entry-filters__fields {
  display: grid;
  gap: var(--space-4);
  grid-template-columns: repeat(auto-fit, minmax(12rem, 16rem));
}
</style>
