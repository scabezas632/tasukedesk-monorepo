<script setup lang="ts">
import type { ArticleLink, TicketArticleReading } from '@tasuke/sdk';
import { computed, ref, watch } from 'vue';
import { useApi } from '../../composables/useApi';
import { askArticleLinks } from '../../composables/useArticleLinks';
import type { ArticleLinkSource } from '../../composables/useArticleLinks';
import type { PickerOption } from '../../utils/composer-picker';
import { problemCode, problemMessageKey } from '../../utils/problem';
import ComposerPicker from '../editor/ComposerPicker.vue';

/**
 * «Insertar artículo» (ADR-0170 §4): the articles of the academy of the product a reply may link. It opens with the `offered` ones, those of the topic of the ticket first, and looks for what
 * the agent writes. The chosen one is handed to the composer, which puts its link in the text: nothing is sent. `readings`, what the customer of the ticket read, mark the ones they
 * already had, and the list does not open on one that did not solve their request.
 *
 * ADR-0172 §7: an article in two languages is offered by each title, the original first; the link is the same, and each customer opens it in theirs.
 */
const props = defineProps<{ source: ArticleLinkSource; offered: readonly ArticleLink[]; readings?: readonly TicketArticleReading[] }>();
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

const markOf = (reading: TicketArticleReading): PickerOption['mark'] => {
  if (reading.resolved === null) return { text: t('tickets.articles.read') };
  return reading.resolved ? { text: t('tickets.articles.readHelped'), icon: 'check', tone: 'success' } : { text: t('tickets.articles.readUnsolved'), icon: 'triangle-alert', tone: 'warning' };
};
const options = computed(() => {
  const read = new Map((props.readings ?? []).map((reading) => [reading.articleId, reading]));
  // Those of the topic of the ticket first; a heading only where there is something to tell apart.
  const sorted = [...items.value].sort((a, b) => Number(b.matchesTopic) - Number(a.matchesTopic));
  const grouped = sorted.some((article) => article.matchesTopic);
  return sorted.flatMap(({ id, title, language, translations, matchesTopic }) => {
    const reading = read.get(id);
    return [{ language, title }, ...translations].map((named, at): PickerOption => ({
      id: at === 0 ? id : `${id}:${named.language}`,
      title: named.title,
      facts: translations.length > 0 ? [t(`dojo.articles.language.${named.language}`)] : [],
      ...(grouped ? { group: t(matchesTopic ? 'tickets.articles.topicGroup' : 'tickets.articles.otherGroup') } : {}),
      ...(reading === undefined ? {} : { mark: markOf(reading), avoid: reading.resolved === false }),
    }));
  });
});
const status = computed(() => {
  if (loading.value) return t('tickets.articles.loading');
  return items.value.length === 0 ? t('tickets.articles.empty') : undefined;
});
function choose(option: string): void {
  const [id, language] = option.split(':');
  const article = items.value.find((item) => item.id === id);
  if (article === undefined) return;
  const title = article.translations.find((translation) => translation.language === language)?.title;
  emit('insert', title === undefined ? article : { ...article, title });
}
</script>

<template>
  <ComposerPicker
    v-model:search="search"
    name="article"
    popover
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
