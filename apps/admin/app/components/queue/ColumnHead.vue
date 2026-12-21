<script setup lang="ts">
import type { OrderHead } from '../../utils/column-order';
import UiSortHeader from '../ui/UiSortHeader.vue';

/**
 * ADR-0161 §5: the head of a column of a queue. With a `head` it is the button that orders the list by the column (the natural direction, the other one, and back to the screen's own order), and its
 * tooltip says by what; without one it is plain text: a column that cannot change the order of this list is not a button. The slot takes the place of the label where the column says it another way.
 */
defineProps<{ label: string; head?: OrderHead | undefined }>();
defineEmits<{ order: [next: string] }>();
const { t } = useI18n();
</script>

<template>
  <UiSortHeader
    v-if="head !== undefined"
    :label="label"
    :direction="head.direction"
    :hint="t(head.direction === 'none' ? 'common.order.sort' : 'common.order.sorted', { order: head.words })"
    @sort="$emit('order', head.next)"
  >
    <slot>{{ label }}</slot>
  </UiSortHeader>
  <th
    v-else
    scope="col"
    role="columnheader"
  >
    <slot>{{ label }}</slot>
  </th>
</template>
