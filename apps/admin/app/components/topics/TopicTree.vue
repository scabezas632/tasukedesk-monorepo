<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue';
import type { Topic } from '@tasuke/sdk';
import { nameMatches, topicRows, topicsMatching } from '../../utils/topic-tree';

/**
 * The topics of a product at the side of a page, to choose the one it shows: the form of a topic (ADR-0152 §6), the articles of a topic (ADR-0170 §9). The page says which topics it offers,
 * the name of the first line, which stands for no topic and sits apart, what a line says at its end (`line`), the words over the topics (`heads`) and what goes under them (`after`).
 * Branches fold, and choosing a topic, here or from outside, opens its own. With `TOPIC_SEARCH_FROM` topics or more a search box filters them by name, ignoring accents and case, keeping the
 * topics above a match and opening their branches (the widget's searchable select uses the same threshold). It is a WAI-ARIA tree: one Tab stop, then the arrows.
 */
const props = defineProps<{
  title: string;
  first: string;
  topics: readonly Topic[];
  /** The id of the chosen topic, or empty for the first line; with any other text no line is the chosen one. */
  selected: string;
}>();
const emit = defineEmits<{ select: [topicId: string] }>();
defineSlots<{ line?(line: { topicId: string }): unknown; heads?(): unknown; after?(): unknown }>();
const { t } = useI18n();
const headingId = useId();

const TOPIC_SEARCH_FROM = 11;
/** The key of the first line, which has no topic. */
const FIRST = '';
const query = ref('');

const searchable = computed(() => props.topics.length >= TOPIC_SEARCH_FROM);
const searching = computed(() => searchable.value && query.value.trim() !== '');

interface Node {
  readonly key: string;
  readonly name: string;
  readonly level: number;
  readonly parentKey: string | null;
  readonly children: number;
}

/** Every topic in the order of the tree, with where it sits; the first line apart. */
const nodes = computed<Node[]>(() => {
  const known = new Set(props.topics.map(({ id }) => id));
  return topicRows(props.topics).map(({ topic: { id, name, parentTopicId }, depth }) => ({
    key: id,
    name,
    level: depth,
    parentKey: parentTopicId !== null && known.has(parentTopicId) ? parentTopicId : null,
    children: props.topics.filter((topic) => topic.parentTopicId === id).length,
  }));
});
const firstLine = computed<Node>(() => ({ key: FIRST, name: props.first, level: 1, parentKey: null, children: 0 }));
const byKey = computed(() => new Map(nodes.value.map((node) => [node.key, node])));

/** The branches the person opened; a search opens every branch that holds a match, whatever was opened. */
const opened = ref(new Set<string>());
const kept = computed(() => (searching.value ? topicsMatching(props.topics, query.value) : null));
const isOpen = (node: Node): boolean => node.children > 0 && (kept.value !== null ? true : opened.value.has(node.key));
const setOpen = (key: string, open: boolean): void => {
  const next = new Set(opened.value);
  if (open) next.add(key);
  else next.delete(key);
  opened.value = next;
};

/** Opens the topic's branch and the ones above it: what choosing a topic, here or from outside, shows. */
function reveal(topicId: string): void {
  const next = new Set(opened.value);
  for (let node = byKey.value.get(topicId); node !== undefined; node = node.parentKey === null ? undefined : byKey.value.get(node.parentKey)) next.add(node.key);
  opened.value = next;
}
watch(() => props.selected, reveal, { immediate: true });

/** The lines in sight: the first one, then each topic whose ancestors are all open and, when searching, that is kept. */
const visible = computed<Node[]>(() => {
  const lines: Node[] = [];
  if (kept.value === null || nameMatches(props.first, query.value)) lines.push(firstLine.value);
  for (const node of nodes.value) {
    if (kept.value !== null && !kept.value.has(node.key)) continue;
    let shown = true;
    for (let up = node.parentKey === null ? undefined : byKey.value.get(node.parentKey); up !== undefined && shown; up = up.parentKey === null ? undefined : byKey.value.get(up.parentKey)) shown = isOpen(up);
    if (shown) lines.push(node);
  }
  return lines;
});
/** The only Tab stop: the chosen topic when it is in sight, else the first line. */
const tabStop = computed(() => (visible.value.some((node) => node.key === props.selected) ? props.selected : (visible.value[0]?.key ?? null)));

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
  emit('select', node.key);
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
    data-part="topic-tree"
    :aria-labelledby="headingId"
  >
    <h2
      :id="headingId"
      class="topics__title"
    >
      {{ title }}
    </h2>
    <input
      v-if="searchable"
      v-model="query"
      type="search"
      class="topics__search"
      data-part="topic-search"
      autocomplete="off"
      :aria-label="t('common.topicTree.search')"
      :placeholder="t('common.topicTree.search')"
    >
    <ul
      class="topics__list"
      role="tree"
      :aria-labelledby="headingId"
      @keydown="onKeydown"
    >
      <template
        v-for="node in visible"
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
            :aria-label="t(isOpen(node) ? 'common.topicTree.close' : 'common.topicTree.open', { topic: node.name })"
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
            data-part="topic-line"
            :data-topic="node.key"
            :aria-level="node.level"
            :aria-selected="selected === node.key ? 'true' : 'false'"
            :aria-expanded="node.children > 0 ? (isOpen(node) ? 'true' : 'false') : undefined"
            :tabindex="node.key === tabStop ? 0 : -1"
            @click="pick(node)"
          >
            <span
              class="topics__name"
              data-part="topic-name"
            >
              {{ node.name }}
              <template v-if="node.children > 0">
                <span
                  class="topics__kids"
                  aria-hidden="true"
                >({{ node.children }})</span>
                <span class="sr-only">{{ t('common.topicTree.children', { count: node.children }, node.children) }}</span>
              </template>
            </span>
            <slot
              name="line"
              :topic-id="node.key"
            />
          </button>
        </li>
        <li
          v-if="node.key === FIRST && visible.length > 1"
          role="none"
          aria-hidden="true"
          class="topics__separator"
          data-part="topic-separator"
        >
          <slot name="heads" />
        </li>
      </template>
    </ul>
    <p
      v-if="visible.length === 0"
      class="topics__empty"
      data-part="no-topic-match"
    >
      {{ t('common.topicTree.noMatch', { query: query.trim() }) }}
    </p>
    <slot name="after" />
  </nav>
</template>

<style scoped>
/* A column: the title and the search stay put while the list scrolls when the page bounds the column's height (on a wide page). */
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
  overflow-wrap: anywhere;
}

.topics__kids {
  font-weight: 400;
  color: var(--color-ink-muted);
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

.topics__empty {
  margin: 0;
  padding: var(--space-2);
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
