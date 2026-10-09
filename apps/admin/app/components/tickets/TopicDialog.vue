<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Topic } from '@tasuke/sdk';
import { MAX_TOPIC_DEPTH, childTopics, topicLineage, topicPath } from '../../utils/topic-tree';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * Chooses the topic of the open ticket with cascading selectors (ADR-0042): the main topic, then, when the chosen one has active subtopics, a subtopic, up to three levels. Any level is a
 * valid topic, so the most specific one chosen is sent ("Aplicación Mobile" alone is fine when nothing more is known). A change never takes the topic out (product decision,
 * 2026-10-09): with nothing chosen it asks for a topic and does not save. Archived topics are not offered. It only
 * asks: the page sends the request, and when the API refuses its code is said here, next to the choice, which is kept. Choosing what the ticket already has just closes it.
 */
const props = defineProps<{ open: boolean; currentTopicId: string | null; topics: readonly Topic[]; busy: boolean; error?: string }>();
const emit = defineEmits<{ submit: [topicId: string]; close: [] }>();
const { t } = useI18n();

/** The chosen topic of each level, root first; `''` where nothing is chosen. */
const chosen = ref<string[]>([]);
const lineage = computed(() => (props.currentTopicId === null ? [] : topicLineage(props.topics, props.currentTopicId)));
/** The ticket has a topic that cannot be chosen again (it or a parent is archived): the dialog says which, and starts from nothing. */
const archivedCurrent = computed(() => lineage.value.some((topic) => topic.archived));
watch(
  () => props.open,
  (open) => {
    if (open) chosen.value = archivedCurrent.value ? [] : lineage.value.map((topic) => topic.id);
  },
  { immediate: true },
);

const separator = computed(() => t('common.pathSeparator'));
const LEVEL_LABELS = ['tickets.topic.level1', 'tickets.topic.level2', 'tickets.topic.level3'] as const;
/** One selector per level: the first always, each next one while the level above has a choice with active subtopics. */
const levels = computed(() => {
  const list: { label: string; placeholder: string; options: { value: string; label: string }[] }[] = [];
  for (let depth = 0; depth < MAX_TOPIC_DEPTH; depth += 1) {
    const parent = depth === 0 ? null : (chosen.value[depth - 1] ?? '');
    if (parent === '') break;
    const options = childTopics(props.topics, parent, { activeOnly: true }).map((topic) => ({ value: topic.id, label: topic.name }));
    if (options.length === 0) break;
    list.push({ label: t(LEVEL_LABELS[depth] ?? 'tickets.topic.level3'), placeholder: t(depth === 0 ? 'tickets.topic.none' : 'tickets.topic.noSubtopic'), options });
  }
  return list;
});
const result = computed(() => [...chosen.value].reverse().find((id) => id !== '') ?? null);
const preview = computed(() => {
  const path = result.value === null ? undefined : topicPath(props.topics, result.value);
  return path === undefined ? t('tickets.topic.previewNone') : t('tickets.topic.preview', { path: path.join(separator.value) });
});
const currentPath = computed(() => lineage.value.map((topic) => topic.name).join(separator.value));

function choose(depth: number, value: string): void {
  chosen.value = [...chosen.value.slice(0, depth), value];
}

function submit(): void {
  if (result.value === null) return; // never takes the topic out
  if (result.value === props.currentTopicId) return void emit('close');
  emit('submit', result.value);
}
</script>

<template>
  <ConfigDialog
    :open="open"
    :title="t('tickets.topic.title')"
    :submit-label="t('tickets.topic.submit')"
    :busy="busy"
    :disabled="result === null"
    :error="error"
    @submit="submit"
    @close="emit('close')"
  >
    <p class="cfg-muted">
      {{ t('tickets.topic.hint') }}
    </p>
    <p
      v-if="archivedCurrent"
      data-part="archived-current"
    >
      {{ t('tickets.topic.archivedCurrent', { path: currentPath }) }}
    </p>
    <UiSelect
      v-for="(level, depth) in levels"
      :key="depth"
      :label="level.label"
      :model-value="chosen[depth] ?? ''"
      :placeholder="level.placeholder"
      :options="level.options"
      @update:model-value="choose(depth, $event)"
    />
    <p
      class="topic-preview"
      data-part="preview"
      aria-live="polite"
    >
      {{ preview }}
    </p>
  </ConfigDialog>
</template>

<style scoped>
.topic-preview {
  margin: 0;
  font-weight: 600;
}
</style>
