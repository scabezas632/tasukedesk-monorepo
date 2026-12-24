<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Topic } from '@tasuke/sdk';
import { nameMatches, topicRows } from '../../utils/topic-tree';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';

/**
 * ADR-0170 §1: the topics of an article, those the customers find it by. The active ones of the product in the order of their tree, each with its path; one the article has that was archived
 * since stays, checked. A long list is searched, and what is checked never leaves it.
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
</script>

<template>
  <fieldset
    class="topics"
    tabindex="-1"
    :data-invalid="error ? 'true' : undefined"
    data-part="article-topics"
  >
    <legend>{{ t('dojo.article.topics') }}</legend>
    <p class="cfg-muted">
      {{ options.length === 0 ? t('dojo.article.noTopics', { product: productName }) : t('dojo.article.topicsHint') }}
    </p>
    <UiInput
      v-if="options.length > SEARCHED_FROM"
      v-model="query"
      type="search"
      :label="t('dojo.article.topicsSearch')"
      data-part="article-topics-search"
    />
    <p
      v-if="options.length > 0 && shown.length === 0"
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
    <UiNotice
      v-if="error"
      tone="error"
      compact
      data-part="article-topics-error"
    >
      {{ error }}
    </UiNotice>
  </fieldset>
</template>

<style scoped>
.topics {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

.topics legend {
  padding: 0;
  font-size: var(--text-sm);
  font-weight: 700;
}

.topics p {
  margin: 0;
}

.topics__list {
  display: grid;
  max-height: 20rem;
  overflow-y: auto;
}
</style>
