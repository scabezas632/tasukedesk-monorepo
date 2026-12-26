<script setup lang="ts">
import { computed } from 'vue';
import type { Article, ArticlePerson, Topic } from '@tasuke/sdk';
import { articleAccessAllows } from '../../utils/article-access';
import { ARTICLE_STATE_MARK, writtenContent } from '../../utils/articles';
import type { ArticleAccess } from '../../utils/article-access';
import { formatDateTime } from '../../utils/format';
import { topicPath } from '../../utils/topic-tree';
import UiStateTag from '../ui/UiStateTag.vue';

/** ADR-0170 §1: who published and edited an article last. `untagged`: its state is told elsewhere. `content` also says its language and topics, where no form does. */
const props = defineProps<{ article: Article; access: ArticleAccess; topics: readonly Topic[]; content?: boolean; untagged?: boolean }>();
const { t, locale } = useI18n();

const writes = computed(() => articleAccessAllows(props.access, 'AUTHOR'));
const said = (key: 'published' | 'edited', at: string, by: ArticlePerson | null): string => {
  const date = formatDateTime(at, locale.value);
  return by === null ? t(`dojo.article.${key}On`, { date }) : t(`dojo.article.${key}At`, { date, name: by.displayName });
};
const facts = computed(() => {
  const { published, updatedAt, updatedBy } = props.article;
  // Publishing is an edit too: it is said once.
  const edited = writes.value && updatedAt !== published?.publishedAt;
  return [...(published === null ? [] : [said('published', published.publishedAt, published.publishedBy)]), ...(edited ? [said('edited', updatedAt, updatedBy)] : [])];
});
const written = computed(() => (props.content ? writtenContent(props.article) : undefined));
const topicNames = computed(() => (written.value?.topicIds ?? []).flatMap((id) => topicPath(props.topics, id)?.join(t('common.pathSeparator')) ?? []));
</script>

<template>
  <section
    class="cfg-card facts"
    :aria-label="t('dojo.article.details')"
    data-part="article-facts"
  >
    <p v-if="!untagged">
      <UiStateTag
        :state="ARTICLE_STATE_MARK[article.status]"
        :label="t(`dojo.articles.status.${article.status}`)"
        data-part="article-status"
      />
    </p>
    <p
      v-for="fact in facts"
      :key="fact"
      class="cfg-muted"
      data-part="article-fact"
    >
      {{ fact }}
    </p>
    <template v-if="written">
      <p>{{ t('dojo.article.language') }}: {{ t(`dojo.articles.language.${written.language}`) }}</p>
      <div v-if="topicNames.length > 0">
        <p class="cfg-strong">
          {{ t('dojo.article.topics') }}
        </p>
        <ul class="facts__topics">
          <li
            v-for="name in topicNames"
            :key="name"
          >
            {{ name }}
          </li>
        </ul>
      </div>
    </template>
  </section>
</template>

<style scoped>
.facts {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.facts p {
  margin: 0;
  overflow-wrap: anywhere;
}

.facts__topics {
  margin: 0;
  padding-inline-start: var(--space-4);
  overflow-wrap: anywhere;
}
</style>
