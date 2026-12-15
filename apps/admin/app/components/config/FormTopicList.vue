<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue';
import type { CustomFieldCatalog, Topic } from '@tasuke/sdk';
import { ownRuleCount, topicSummary } from '../../utils/form-rules';
import { nameMatches, topicRows, topicsMatching } from '../../utils/topic-tree';

/**
 * ADR-0152 §6 (ADR-0118 §9): the topic tree of the product, to choose the topic the «Formulario» page shows. One line per topic with how many fields it shows and requires,
 * a dot for the topics that fix rules of their own, and branches that fold. «Formulario base» (a ticket without a topic, where every field has its default rule) comes first,
 * apart. Archived topics are left out: no new ticket takes them. With more than `TOPIC_SEARCH_FROM` topics a search box filters them by name, ignoring accents and case,
 * keeping the topics above a match and opening their branches (the widget's searchable select uses the same threshold). It is a WAI-ARIA tree: one Tab stop, then the arrows.
 */
const props = defineProps<{
  catalog: CustomFieldCatalog;
  topics: readonly Topic[];
  selected: string | null;
}>();
const emit = defineEmits<{ select: [topicId: string | null] }>();
const { t } = useI18n();
const headingId = useId();

const TOPIC_SEARCH_FROM = 11;
/** The key of the base form in the tree, which has no topic id. */
const BASE = '';
const query = ref('');

const active = computed(() => props.topics.filter((topic) => !topic.archived));
const searchable = computed(() => active.value.length >= TOPIC_SEARCH_FROM);
const searching = computed(() => searchable.value && query.value.trim() !== '');

interface Node {
  readonly key: string;
  readonly id: string | null;
  readonly name: string;
  readonly level: number;
  readonly parentKey: string | null;
  readonly children: number;
  readonly own: number;
  readonly summary: { readonly visible: number; readonly required: number };
}

/** Every active topic in the order of the tree, with where it sits; the base form apart. */
const nodes = computed<Node[]>(() => {
  const rows = topicRows(props.topics).filter((row) => !row.topic.archived);
  const known = new Set(rows.map((row) => row.topic.id));
  return rows.map((row) => ({
    key: row.topic.id,
    id: row.topic.id,
    name: row.topic.name,
    level: row.depth,
    parentKey: row.topic.parentTopicId !== null && known.has(row.topic.parentTopicId) ? row.topic.parentTopicId : null,
    children: row.activeChildren,
    own: ownRuleCount(props.catalog, row.topic.id),
    summary: topicSummary(props.catalog, props.topics, row.topic.id),
  }));
});
const base = computed<Node>(() => ({ key: BASE, id: null, name: t('config.formFields.topics.none'), level: 1, parentKey: null, children: 0, own: 0, summary: topicSummary(props.catalog, props.topics, null) }));
const byKey = computed(() => new Map(nodes.value.map((node) => [node.key, node])));

/** The branches the person opened; a search opens every branch that holds a match, whatever was opened. */
const opened = ref(new Set<string>());
const kept = computed(() => (searching.value ? topicsMatching(active.value, query.value) : null));
const isOpen = (node: Node): boolean => node.children > 0 && (kept.value !== null ? true : opened.value.has(node.key));
const setOpen = (key: string, open: boolean): void => {
  const next = new Set(opened.value);
  if (open) next.add(key);
  else next.delete(key);
  opened.value = next;
};

/** Opens the topic's branch and the ones above it: what choosing a topic, here or from outside, shows. */
function reveal(topicId: string | null): void {
  if (topicId === null) return;
  const next = new Set(opened.value);
  for (let node = byKey.value.get(topicId); node !== undefined; node = node.parentKey === null ? undefined : byKey.value.get(node.parentKey)) next.add(node.key);
  opened.value = next;
}
watch(() => props.selected, reveal, { immediate: true });

/** The lines in sight: the base form, then each topic whose ancestors are all open and, when searching, that is kept. */
const visible = computed<Node[]>(() => {
  const lines: Node[] = [];
  if (kept.value === null || nameMatches(base.value.name, query.value)) lines.push(base.value);
  for (const node of nodes.value) {
    if (kept.value !== null && !kept.value.has(node.key)) continue;
    let shown = true;
    for (let up = node.parentKey === null ? undefined : byKey.value.get(node.parentKey); up !== undefined && shown; up = up.parentKey === null ? undefined : byKey.value.get(up.parentKey)) shown = isOpen(up);
    if (shown) lines.push(node);
  }
  return lines;
});
const topicLines = computed(() => visible.value.filter((node) => node.key !== BASE));
const hasBase = computed(() => visible.value[0]?.key === BASE);
/** The only Tab stop: the chosen topic when it is in sight, else the first line. */
const tabStop = computed(() => (visible.value.some((node) => node.key === (props.selected ?? BASE)) ? (props.selected ?? BASE) : (visible.value[0]?.key ?? null)));

const items = new Map<string, HTMLElement>();
const track = (key: string, el: unknown): void => {
  if (el instanceof HTMLElement) items.set(key, el);
  else items.delete(key);
};
const focusKey = (key: string | undefined): void => {
  if (key !== undefined) items.get(key)?.focus();
};

function pick(node: Node): void {
  if (node.children > 0) setOpen(node.key, true);
  emit('select', node.id);
}

function onKeydown(event: KeyboardEvent): void {
  const key = (event.target as HTMLElement | null)?.closest<HTMLElement>('[role="treeitem"]')?.dataset.topic;
  const lines = visible.value;
  const at = lines.findIndex((node) => node.key === key);
  const node = lines[at];
  if (node === undefined) return;
  let target: string | undefined;
  switch (event.key) {
    case 'ArrowDown':
      target = lines[at + 1]?.key ?? node.key;
      break;
    case 'ArrowUp':
      target = lines[at - 1]?.key ?? node.key;
      break;
    case 'Home':
      target = lines[0]?.key;
      break;
    case 'End':
      target = lines[lines.length - 1]?.key;
      break;
    case 'ArrowRight':
      if (node.children === 0) target = node.key;
      else if (isOpen(node)) target = lines[at + 1]?.key;
      else setOpen(node.key, true);
      break;
    case 'ArrowLeft':
      if (node.children > 0 && isOpen(node) && kept.value === null) setOpen(node.key, false);
      else target = node.parentKey !== null && lines.some((line) => line.key === node.parentKey) ? node.parentKey : node.key;
      break;
    default:
      return;
  }
  event.preventDefault();
  void nextTick(() => focusKey(target));
}
</script>

<template>
  <nav
    class="topics"
    data-part="form-topics"
    :aria-labelledby="headingId"
  >
    <h2
      :id="headingId"
      class="topics__title"
    >
      {{ t('config.formFields.topics.title') }}
    </h2>
    <input
      v-if="searchable"
      v-model="query"
      type="search"
      class="topics__search"
      data-part="topic-search"
      autocomplete="off"
      :aria-label="t('config.formFields.topics.search')"
      :placeholder="t('config.formFields.topics.search')"
    >
    <ul
      class="topics__list"
      role="tree"
      :aria-labelledby="headingId"
      @keydown="onKeydown"
    >
      <template
        v-for="node in [...(hasBase ? [base] : []), ...topicLines]"
        :key="node.key"
      >
        <li
          role="none"
          class="topics__line"
          :style="{ '--level': node.level - 1 }"
        >
          <button
            v-if="node.children > 0"
            type="button"
            class="topics__toggle"
            data-part="topic-toggle"
            :data-topic="node.key"
            tabindex="-1"
            :aria-label="t(isOpen(node) ? 'config.formFields.topics.close' : 'config.formFields.topics.open', { topic: node.name })"
            @click="setOpen(node.key, !isOpen(node))"
          >
            <svg
              class="topics__chevron"
              :class="{ 'topics__chevron--open': isOpen(node) }"
              viewBox="0 0 24 24"
              aria-hidden="true"
            ><path d="m9 18 6-6-6-6" /></svg>
          </button>
          <span
            v-else
            class="topics__toggle"
            aria-hidden="true"
          />
          <button
            :ref="(el) => track(node.key, el)"
            type="button"
            role="treeitem"
            class="topics__item"
            data-part="form-topic"
            :data-topic="node.id ?? ''"
            :aria-level="node.level"
            :aria-selected="selected === node.id ? 'true' : 'false'"
            :aria-expanded="node.children > 0 ? (isOpen(node) ? 'true' : 'false') : undefined"
            :tabindex="node.key === tabStop ? 0 : -1"
            @click="pick(node)"
          >
            <span class="topics__name">
              {{ node.name }}
              <template v-if="node.children > 0">
                <span
                  class="topics__kids"
                  aria-hidden="true"
                >({{ node.children }})</span>
                <span class="sr-only">{{ t('config.formFields.topics.children', { count: node.children }, node.children) }}</span>
              </template>
            </span>
            <template v-if="node.own > 0">
              <span
                class="topics__own"
                aria-hidden="true"
              />
              <span
                class="sr-only"
                data-part="topic-own"
              >{{ t('config.formFields.topics.ownRules', { count: node.own }, node.own) }}</span>
            </template>
            <span
              class="topics__counts"
              data-part="topic-counts"
              aria-hidden="true"
            >{{ node.summary.visible }} / {{ node.summary.required }}</span>
            <span
              class="sr-only"
              data-part="topic-summary"
            >{{ t('config.formFields.topics.summary', { visible: node.summary.visible, required: node.summary.required }) }}</span>
          </button>
        </li>
        <li
          v-if="node.key === BASE && topicLines.length > 0"
          role="none"
          aria-hidden="true"
          class="topics__separator"
          data-part="topic-base-separator"
        >
          <span>{{ t('config.formFields.topics.list') }}</span>
          <span data-part="topic-counts-legend">{{ t('config.formFields.topics.countsLegend') }}</span>
        </li>
      </template>
    </ul>
    <p
      v-if="visible.length === 0"
      class="topics__empty"
      data-part="no-topic-match"
    >
      {{ t('config.formFields.topics.noMatch', { query: query.trim() }) }}
    </p>
    <p
      class="topics__legend"
      data-part="topic-own-legend"
    >
      <span
        class="topics__own"
        aria-hidden="true"
      />
      {{ t('config.formFields.topics.ownLegend') }}
    </p>
  </nav>
</template>

<style scoped>
/* A column: the title and the search stay put while the list scrolls when the page bounds the column's height (FormPanel, on a wide page). */
.topics {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  min-height: 0;
  padding: var(--space-3);
  background: var(--color-surface);
  border: 1px solid var(--color-line-tint);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-raised);
}

.topics__title {
  margin: 0;
  padding: 0 var(--space-2);
  font-size: var(--text-md);
}

.topics__search {
  min-height: var(--tap);
  padding: 0 var(--space-3);
  font: inherit;
  color: var(--color-ink);
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
}

.topics__list {
  display: grid;
  flex: 1 1 auto;
  align-content: start;
  min-height: 0;
  overflow-y: auto;
  gap: var(--space-1);
  margin: 0;
  padding: 0;
  list-style: none;
}

/* One line per topic: the chevron of a branch (or its blank place), then the row to choose, a subtopic indented one step per level. */
.topics__line {
  display: flex;
  align-items: center;
  padding-inline-start: calc(var(--level, 0) * var(--space-4));
}

.topics__toggle {
  display: grid;
  flex: none;
  place-items: center;
  width: var(--space-5);
  min-height: var(--tap);
  padding: 0;
  color: var(--color-ink-muted);
  background: transparent;
  border: 0;
  border-radius: var(--radius-sm);
}

button.topics__toggle {
  cursor: pointer;
}

button.topics__toggle:hover {
  background: var(--color-surface-sunken);
}

.topics__chevron {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2.4;
  stroke-linecap: round;
  stroke-linejoin: round;
  transition: transform 0.15s ease;
}

.topics__chevron--open {
  transform: rotate(90deg);
}

/* The chosen topic on the selected wash with a heavier name. */
.topics__item {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  min-height: var(--tap);
  padding: var(--space-1) var(--space-2);
  text-align: start;
  color: var(--color-ink);
  background: transparent;
  border: 0;
  border-radius: var(--radius-md);
  cursor: pointer;
}

.topics__item:hover {
  background: var(--color-surface-sunken);
}

.topics__item[aria-selected='true'] {
  background: var(--color-selected);
}

.topics__item[aria-selected='true'] .topics__name {
  font-weight: 700;
}

.topics__name {
  flex: 1 1 auto;
  min-width: 0;
  font-size: var(--text-sm);
  font-weight: 600;
}

.topics__kids {
  font-weight: 400;
  color: var(--color-ink-muted);
}

.topics__counts {
  flex: none;
  min-width: 3ch;
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
  text-align: end;
  color: var(--color-ink-muted);
}

/* The dot of a topic with rules of its own, and the same dot in the legend. */
.topics__own {
  display: inline-block;
  flex: none;
  width: 7px;
  height: 7px;
  background: var(--color-action);
  border-radius: 50%;
}

.topics__separator {
  display: flex;
  justify-content: space-between;
  margin-block-start: var(--space-1);
  padding: var(--space-2) var(--space-2) 0;
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
  border-block-start: 1px solid var(--color-line);
}

.topics__legend {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin: var(--space-2) 0 0;
  padding: var(--space-2) var(--space-2) 0;
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
  border-block-start: 1px solid var(--color-line);
}

.topics__empty {
  margin: 0;
  padding: var(--space-2);
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
