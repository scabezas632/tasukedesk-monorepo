<script setup lang="ts">
import { SORTS } from '../../utils/ticket-query';
import type { Sort } from '../../utils/ticket-query';
import UiSelect from '../ui/UiSelect.vue';

/** The order of the list, one more select of the filter bar (on a phone it folds into the Filters sheet with the others). Its name is for assistive technology; sighted users read it in the selected option, which says what it orders by. */
defineProps<{ sort: Sort }>();
defineEmits<{ 'update:sort': [sort: Sort] }>();
const { t } = useI18n();
</script>

<template>
  <UiSelect
    id="filter-sort"
    compact
    hide-label
    :label="t('inbox.filters.sort')"
    :model-value="sort"
    :options="SORTS.map((value) => ({ value, label: t(`inbox.sort.${value}`) }))"
    @update:model-value="$emit('update:sort', $event as Sort)"
  />
</template>
