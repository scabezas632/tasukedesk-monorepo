<script setup lang="ts">
import type { OrderOption } from '../../utils/column-order';
import UiSelect from '../ui/UiSelect.vue';

/** The order of a queue, beside the title: what the heads of its columns offer, and what has no column (ADR-0161 §5). Its name is for assistive technology; sighted users read it in the selected option, which says what it orders by. */
defineProps<{ sort: string; options: readonly OrderOption[] }>();
defineEmits<{ 'update:sort': [sort: string] }>();
const { t } = useI18n();
</script>

<template>
  <UiSelect
    id="filter-sort"
    compact
    hide-label
    :label="t('inbox.filters.sort')"
    :model-value="sort"
    :options="options"
    @update:model-value="$emit('update:sort', $event)"
  />
</template>
