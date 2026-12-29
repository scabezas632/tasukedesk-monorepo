<script setup lang="ts">
import { computed } from 'vue';
import type { Article, Topic } from '@tasuke/sdk';
import { articleAccessAllows } from '../../utils/article-access';
import type { ArticleAccess } from '../../utils/article-access';
import { topicPath } from '../../utils/topic-tree';

/**
 * ADR-0170 §1: where the customers find an article, which is of what is published and not of the draft. A topic under another of the article is not said again: that one already brings it.
 * `article` is nothing while it is new.
 */
const props = defineProps<{ article?: Article | undefined; access: ArticleAccess; topics: readonly Topic[]; productName: string }>();
const { t, locale } = useI18n();

const list = (names: readonly string[]): string => new Intl.ListFormat(locale.value, { type: 'conjunction' }).format(names.map((title) => t('dojo.article.archiveDialog.course', { title })));
const chosen = computed(() => {
  const ids = props.article?.published?.content.topicIds ?? [];
  const parents = new Map(props.topics.map((topic) => [topic.id, topic.parentTopicId]));
  const under = (id: string): boolean => {
    for (let above = parents.get(id); above != null; above = parents.get(above)) if (ids.includes(above)) return true;
    return false;
  };
  return ids.filter((id) => !under(id)).flatMap((id) => topicPath(props.topics, id)?.join(t('common.pathSeparator')) ?? []);
});
const publishes = computed(() => articleAccessAllows(props.access, 'EDITOR'));
const said = (text: string): string => (publishes.value ? text : `${text} ${t('dojo.article.editorPublishes')}`);
const lines = computed((): readonly string[] => {
  const article = props.article;
  if (article?.status === 'ARCHIVED') return [t('dojo.article.archivedNote')];
  if (article === undefined || article.status === 'DRAFT') return [said(t('dojo.article.places.draft'))];
  const places = article.places;
  if (places === null) return [];
  const topics = chosen.value.length === 0 ? undefined : list(chosen.value);
  const found = [
    ...(places.widget ? [topics === undefined ? t('dojo.article.places.widgetAny') : t('dojo.article.places.widget', { topics })] : []),
    ...(places.academy ? [topics === undefined ? t('dojo.article.places.academyAny') : t('dojo.article.places.academy', { topics })] : []),
    ...(places.courses.length > 0 ? [t('dojo.article.places.course', { names: list(places.courses.map((course) => course.title)) }, places.courses.length)] : []),
  ];
  return found.length > 0 ? found : [t('dojo.article.places.nowhere', { product: props.productName })];
});
/** The customers keep reading what was published while there are changes to publish. */
const pending = computed(() => (props.article?.status === 'PUBLISHED' && props.article.draft !== null ? said(t('dojo.article.pendingNote')) : undefined));
</script>

<template>
  <section
    class="places"
    data-part="article-places"
  >
    <h2>{{ t('dojo.article.places.title') }}</h2>
    <p
      v-for="line in lines"
      :key="line"
    >
      {{ line }}
    </p>
    <p
      v-if="pending"
      class="cfg-muted"
      data-part="article-note"
    >
      {{ pending }}
    </p>
  </section>
</template>

<style scoped>
.places {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.places h2 {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 700;
  color: var(--color-ink-muted);
}

.places p {
  margin: 0;
  overflow-wrap: anywhere;
}
</style>
