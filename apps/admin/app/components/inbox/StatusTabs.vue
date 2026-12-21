<script setup lang="ts">
import { computed } from 'vue';
import type { ColumnCount } from '../../utils/kanban';
import { STATUS_TABS, tabCategories, tabOf } from '../../utils/status-tabs';
import type { StatusTab } from '../../utils/status-tabs';
import type { StatusCategoryName } from '../../utils/ticket-query';
import QueueTabs from '../queue/QueueTabs.vue';

/**
 * ADR-0159 §2: the statuses of the inbox on the head of its list (`QueueTabs`): «Activos» first and then one per category with its seal, each with how many tickets it has when `countOf` knows it. The
 * one of the statuses on screen (`statuses`) is pressed; several categories that are no tab, or every one, press none.
 */
const props = defineProps<{ statuses: readonly StatusCategoryName[] | undefined; countOf: (tab: StatusTab) => ColumnCount | undefined }>();
const emit = defineEmits<{ 'update:statuses': [statuses: readonly StatusCategoryName[]] }>();
const { t } = useI18n();

const current = computed(() => tabOf(props.statuses));
const tabs = computed(() =>
  STATUS_TABS.map((id): QueueTab => {
    const counted = props.countOf(id);
    const count = counted === undefined ? undefined : counted.capped ? t('inbox.kanban.capped', { count: counted.count }) : String(counted.count);
    return {
      id,
      category: id === 'ACTIVE' ? undefined : id,
      label: id === 'ACTIVE' ? t('inbox.tabs.active') : t(`tickets.category.${id}`),
      ...(count === undefined ? {} : { count, said: t('inbox.kanban.count', { count }) }),
    };
  }),
);
function choose(id: string): void {
  const tab = STATUS_TABS.find((candidate) => candidate === id);
  if (tab !== undefined) emit('update:statuses', tabCategories(tab));
}
</script>

<template>
  <QueueTabs
    :label="t('inbox.tabs.label')"
    :tabs="tabs"
    :current="current"
    :none="t(statuses === undefined ? 'inbox.tabs.every' : 'inbox.tabs.several')"
    @choose="choose"
  />
</template>
