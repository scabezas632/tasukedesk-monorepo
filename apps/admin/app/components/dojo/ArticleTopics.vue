<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef } from 'vue';
import type { Topic } from '@tasuke/sdk';
import { nameMatches, topicRows } from '../../utils/topic-tree';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiChip from '../ui/UiChip.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';

/**
 * ADR-0170 §1: the topics of an article, those the customers find it by. The active ones of the product in the order of their tree, each with its path; one the article has that was archived
 * since stays, checked. Those chosen are chips; the list opens under them, on demand. A long list is searched, and what is checked never leaves it.
 */
const props = defineProps<{ topics: readonly Topic[]; productName: string; error?: string | undefined }>();
const chosen = defineModel<string[]>({ required: true });
const { t } = useI18n();
const SEARCHED_FROM = 12;

const options = computed(() =>
  topicRows(props.topics)
    .filter((row) => !row.topic.archived || chosen.value.includes(row.topic.id))
    .map((row) => ({ id: row.topic.id, label: row.path.join(t('common.pathSeparator')) })),
);
const query = ref('');
const shown = computed(() => options.value.filter((option) => chosen.value.includes(option.id) || nameMatches(option.label, query.value)));
const toggle = (id: string, on: boolean): void => {
  const others = chosen.value.filter((value) => value !== id);
  chosen.value = on ? [...others, id] : others;
};

const uid = useId();
const open = ref(false);
const root = useTemplateRef<HTMLElement>('root');
const picked = computed(() => options.value.filter((option) => chosen.value.includes(option.id)));
const opener = (): HTMLElement | null | undefined => root.value?.querySelector<HTMLElement>('[data-part="article-topics-open"]');
function leave(event: KeyboardEvent): void {
  if (!open.value) return;
  event.stopPropagation();
  event.preventDefault();
  void close();
}
async function close(): Promise<void> {
  open.value = false;
  await nextTick();
  opener()?.focus();
}
/** The focus goes on to the cross of the chip that takes its place, or to the way to choose another. */
async function remove(id: string): Promise<void> {
  const at = picked.value.findIndex((option) => option.id === id);
  toggle(id, false);
  await nextTick();
  const crosses = root.value?.querySelectorAll<HTMLElement>('[data-part="article-topic-remove"]') ?? [];
  (crosses[Math.min(at, crosses.length - 1)] ?? opener())?.focus();
}
</script>

<template>
  <section
    ref="root"
    class="topics"
    :aria-labelledby="`${uid}-title`"
    data-part="article-topics"
    @keydown.esc="leave"
  >
    <h2 :id="`${uid}-title`">
      {{ t('dojo.article.topics') }}
    </h2>
    <p
      v-if="options.length === 0"
      class="cfg-muted"
    >
      {{ t('dojo.article.noTopics', { product: productName }) }}
    </p>
    <template v-else>
      <ul
        v-if="picked.length > 0"
        class="topics__chips"
      >
        <UiChip
          v-for="topic in picked"
          :key="topic.id"
          :remove-label="t('dojo.article.removeTopic', { topic: topic.label })"
          remove-part="article-topic-remove"
          data-part="article-topic-chip"
          @remove="remove(topic.id)"
        >
          {{ topic.label }}
        </UiChip>
      </ul>
      <UiButton
        variant="quiet"
        :aria-expanded="open ? 'true' : 'false'"
        :aria-controls="`${uid}-list`"
        :data-invalid="error ? 'true' : undefined"
        :aria-describedby="error ? `${uid}-error` : undefined"
        data-part="article-topics-open"
        @click="open = !open"
      >
        <UiIcon
          name="plus"
          :size="16"
        />
        {{ t('dojo.article.chooseTopics') }}
      </UiButton>
      <div
        v-if="open"
        :id="`${uid}-list`"
        class="topics__panel"
      >
        <p class="cfg-muted">
          {{ t('dojo.article.topicsHint') }}
        </p>
        <UiInput
          v-if="options.length > SEARCHED_FROM"
          v-model="query"
          type="search"
          :label="t('dojo.article.topicsSearch')"
          data-part="article-topics-search"
        />
        <p
          v-if="shown.length === 0"
          class="cfg-muted"
          role="status"
        >
          {{ t('dojo.article.topicsNoMatch') }}
        </p>
        <div class="topics__list">
          <UiCheckbox
            v-for="topic in shown"
            :key="topic.id"
            :label="topic.label"
            :model-value="chosen.includes(topic.id)"
            @update:model-value="toggle(topic.id, $event)"
          />
        </div>
        <UiButton
          variant="quiet"
          data-part="article-topics-done"
          @click="close"
        >
          {{ t('dojo.article.topicsDone') }}
        </UiButton>
      </div>
    </template>
    <UiNotice
      v-if="error"
      :id="`${uid}-error`"
      tone="error"
      compact
      data-part="article-topics-error"
    >
      {{ error }}
    </UiNotice>
  </section>
</template>

<style scoped>
.topics,
.topics__panel {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  justify-items: start;
  gap: var(--space-2);
  min-width: 0;
}

.topics__panel {
  justify-self: stretch;
}

.topics h2 {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 700;
  color: var(--color-ink-muted);
}

.topics p {
  margin: 0;
}

/* The words of a quiet button line up with the text. */
.topics > .btn,
.topics__panel > .btn {
  margin-inline-start: calc(-1 * var(--space-4));
}

.topics__chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  min-width: 0;
  margin: 0;
  padding: 0;
  list-style: none;
}

.topics__chips :deep(li) {
  max-inline-size: 100%;
  overflow-wrap: anywhere;
}

.topics__chips :deep(button) {
  min-width: var(--tap);
  min-height: var(--tap);
}

.topics__list {
  display: grid;
  grid-auto-rows: max-content; /* a long name keeps its lines in a full list */
  justify-self: stretch;
  max-height: 20rem;
  overflow-y: auto;
}
</style>
