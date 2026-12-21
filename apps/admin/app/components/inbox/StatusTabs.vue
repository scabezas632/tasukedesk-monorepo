<script setup lang="ts">
import { computed } from 'vue';
import type { ColumnCount } from '../../utils/kanban';
import { STATUS_TABS, tabCategories, tabOf } from '../../utils/status-tabs';
import type { StatusTab } from '../../utils/status-tabs';
import type { StatusCategoryName } from '../../utils/ticket-query';
import StatusSeal from '../tickets/StatusSeal.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * ADR-0159 §2: the statuses of the inbox on the head of its list, presentational: a named group of toggle buttons, «Activos» first and then one per category with its seal, each with how many tickets
 * it has when `countOf` knows it. The one of the statuses on screen (`statuses`) is pressed; several categories that are no tab, or every one, press none. By the width of the nearest `queue` container
 * they lose the seal beside an open ticket and are a native select on a phone (§5).
 */
const props = defineProps<{ statuses: readonly StatusCategoryName[] | undefined; countOf: (tab: StatusTab) => ColumnCount | undefined }>();
const emit = defineEmits<{ 'update:statuses': [statuses: readonly StatusCategoryName[]] }>();
const { t } = useI18n();

const current = computed(() => tabOf(props.statuses));
const tabs = computed(() =>
  STATUS_TABS.map((id) => {
    const count = props.countOf(id);
    return {
      id,
      category: id === 'ACTIVE' ? undefined : id,
      label: id === 'ACTIVE' ? t('inbox.tabs.active') : t(`tickets.category.${id}`),
      count: count === undefined ? undefined : count.capped ? t('inbox.kanban.capped', { count: count.count }) : String(count.count),
    };
  }),
);
/** On a phone the select says what is on screen even when no tab does; that option cannot be chosen. */
const options = computed(() => [
  ...(current.value === undefined ? [{ value: '', label: t(props.statuses === undefined ? 'inbox.tabs.every' : 'inbox.tabs.several'), disabled: true }] : []),
  ...tabs.value.map((tab) => ({ value: tab.id, label: tab.count === undefined ? tab.label : t('inbox.tabs.withCount', { name: tab.label, count: tab.count }) })),
]);

function choose(id: string): void {
  const tab = STATUS_TABS.find((candidate) => candidate === id);
  if (tab !== undefined && tab !== current.value) emit('update:statuses', tabCategories(tab));
}
</script>

<template>
  <div
    class="status-tabs"
    data-part="status-tabs"
  >
    <div
      class="status-tabs__list"
      role="group"
      :aria-label="t('inbox.tabs.label')"
    >
      <button
        v-for="tab in tabs"
        :key="tab.id"
        type="button"
        class="status-tabs__tab"
        :data-tab="tab.id"
        :aria-pressed="tab.id === current ? 'true' : 'false'"
        @click="choose(tab.id)"
      >
        <StatusSeal
          v-if="tab.category !== undefined"
          class="status-tabs__seal"
          :category="tab.category"
          :name="tab.label"
          word="none"
        />
        <span class="status-tabs__word">{{ tab.label }}</span>
        <template v-if="tab.count !== undefined">
          <span
            class="status-tabs__count"
            data-part="tab-count"
            aria-hidden="true"
          >{{ tab.count }}</span>
          <span class="sr-only">{{ t('inbox.kanban.count', { count: tab.count }) }}</span>
        </template>
      </button>
    </div>
    <UiSelect
      class="status-tabs__select"
      :label="t('inbox.tabs.label')"
      :model-value="current ?? ''"
      :options="options"
      @update:model-value="choose"
    />
  </div>
</template>

<style scoped>
.status-tabs {
  border-bottom: 1px solid var(--color-line);
}

.status-tabs__list {
  display: flex;
  gap: var(--space-1);
  height: var(--row-height-tabs);
  padding-inline: var(--space-2);
  overflow-x: auto;
  scrollbar-width: none;
}

.status-tabs__tab {
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--space-2);
  padding-inline: 0.625rem;
  font: inherit;
  font-weight: 500;
  color: var(--color-ink-muted);
  background: transparent;
  border: 0;
  white-space: nowrap;
  cursor: pointer;
}

.status-tabs__tab:hover {
  color: var(--color-ink);
}

.status-tabs__tab[aria-pressed='true'] {
  font-weight: 700;
  color: var(--color-ink);
  box-shadow: inset 0 -3px 0 var(--color-action-text);
}

.status-tabs__tab:focus-visible {
  outline: var(--focus-ring);
  outline-offset: -4px;
}

.status-tabs__count {
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--color-ink);
}

.status-tabs__select {
  display: none;
}

@container queue (max-width: 62rem) {
  .status-tabs__seal {
    display: none;
  }
}

/* A phone: the native select, a line of the sheet as tall as a tap. */
@container queue (max-width: 40rem) {
  .status-tabs__list {
    display: none;
  }

  .status-tabs__select {
    display: flex;
    flex-direction: row;
    align-items: center;
    gap: var(--space-2);
    padding-inline-start: var(--space-3);
  }

  .status-tabs__select :deep(.field__label) {
    font-weight: 500;
    color: var(--color-ink-muted);
  }

  .status-tabs__select :deep(select) {
    flex: 1 1 auto;
    min-height: var(--row-height-tabs);
    font-size: 1rem; /* under 16 px a phone zooms into the field */
    font-weight: 700;
    border: 0;
    border-radius: 0;
  }
}
</style>
