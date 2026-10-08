<script setup lang="ts">
import { SORTS } from '../../utils/ticket-query';
import type { Sort } from '../../utils/ticket-query';
import UiSelect from '../ui/UiSelect.vue';

/** The order of the list. Sorting is not filtering, so it sits with the title of the list and not in the filter bar; each option says what it orders by. */
defineProps<{ sort: Sort }>();
defineEmits<{ 'update:sort': [sort: Sort] }>();
const { t } = useI18n();
</script>

<template>
  <UiSelect
    id="filter-sort"
    compact
    :label="t('inbox.filters.sort')"
    :model-value="sort"
    :options="SORTS.map((value) => ({ value, label: t(`inbox.sort.${value}`) }))"
    @update:model-value="$emit('update:sort', $event as Sort)"
  />
</template>
