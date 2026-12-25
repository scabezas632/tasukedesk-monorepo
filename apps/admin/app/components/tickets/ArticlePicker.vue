<script setup lang="ts">
import type { ArticleLink } from '@tasuke/sdk';
import { computed, ref, watch } from 'vue';
import { useApi } from '../../composables/useApi';
import { askArticleLinks } from '../../composables/useArticleLinks';
import type { ArticleLinkSource } from '../../composables/useArticleLinks';
import type { PickerOption } from '../../utils/composer-picker';
import { problemCode, problemMessageKey } from '../../utils/problem';
import ComposerPicker from '../editor/ComposerPicker.vue';

/**
 * «Insertar artículo» (ADR-0170 §4): the articles of the academy of the product a reply may link. It opens with the `offered` ones, those of the topic of the ticket first, and looks for what
 * the agent writes. The chosen one is handed to the composer, which puts its link in the text: nothing is sent.
 */
const props = defineProps<{ source: ArticleLinkSource; offered: readonly ArticleLink[] }>();
const emit = defineEmits<{ insert: [article: ArticleLink]; close: [] }>();
const { t, te } = useI18n();
const api = useApi();

const search = ref('');
const items = ref(props.offered);
const loading = ref(false);
const error = ref<string>();

let request = 0;
watch(
  () => search.value.trim(),
  async (words) => {
    const mine = (request += 1);
    loading.value = words !== '';
    try {
      const found = words === '' ? props.offered : (await askArticleLinks(api, props.source, words)).items;
      if (mine !== request) return; // an answer to older words
      items.value = found;
      error.value = undefined;
    } catch (failure) {
      if (mine !== request) return;
      items.value = [];
      error.value = problemCode(failure);
    }
    loading.value = false;
  },
);

const options = computed(() => items.value.map(({ id, title, summary, matchesTopic }): PickerOption => ({ id, title, text: summary, facts: matchesTopic ? [t('tickets.articles.topic')] : [] })));
const status = computed(() => {
  if (loading.value) return t('tickets.articles.loading');
  return items.value.length === 0 ? t('tickets.articles.empty') : undefined;
});
function choose(id: string): void {
  const article = items.value.find((item) => item.id === id);
  if (article !== undefined) emit('insert', article);
}
</script>

<template>
  <ComposerPicker
    v-model:search="search"
    name="article"
    :label="t('tickets.articles.label')"
    :search-label="t('tickets.articles.search')"
    :results-label="t('tickets.articles.results')"
    :keys="t('tickets.articles.keys')"
    :options="options"
    :status="status"
    :error="error === undefined ? undefined : t(problemMessageKey(error, (key) => te(key)))"
    :busy="loading"
    @choose="choose"
    @close="emit('close')"
  />
</template>
