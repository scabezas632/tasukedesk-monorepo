<script setup lang="ts">
import { computed } from 'vue';
import type { GroupedArticle } from '../../utils/article-list';
import { agentHueOf } from '../../utils/agent-hue';
import { ARTICLE_STATE_MARK, needsReview } from '../../utils/articles';
import { formatDate, formatRecentDateTime, formatShortDate } from '../../utils/format';
import { initialsOf } from '../../utils/select-marks';
import UiAgentMark from '../ui/UiAgentMark.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiStateTag from '../ui/UiStateTag.vue';

/**
 * One article in its group: its title, where under the topic it is, what state it is in, who is in charge and when it changed. Whoever only reads gets the title, the place and the date. There
 * are no column titles, so a bare name and a bare date say to assistive technology what they are.
 */
const props = defineProps<{
  item: GroupedArticle;
  /** The topic of the group: on a phone a row says it, as the list is read out of sight of its head. */
  topic: readonly string[];
  /** A search found it, under the head of no topic: the row says all its topics, or that it has none. */
  found: boolean;
  writes: boolean;
  languages: boolean;
  now: number;
}>();
const { t, locale } = useI18n();

const article = computed(() => props.item.article);
const join = (names: readonly string[]): string => names.join(t('common.pathSeparator'));
const below = computed(() => props.item.below.map(join).join(', '));
/** All its topics, a line for each root topic: «Acceso › Login, Registro». */
const places = computed(() => {
  const roots = new Map<string, string[]>();
  for (const [root = '', ...under] of props.item.below) roots.set(root, [...(roots.get(root) ?? []), ...(under.length === 0 ? [] : [join(under)])]);
  return roots.size === 0 ? [t('dojo.articles.noTopic')] : [...roots].map(([root, under]) => join(under.length === 0 ? [root] : [root, under.join(', ')]));
});
/** ADR-0172 §4: the languages the customers read it in, the original first, and what the other one still needs. */
const readIn = computed(() => (article.value.status === 'PUBLISHED' ? [article.value.language, ...article.value.translations.filter(({ published }) => published).map(({ language }) => language)] : []));
const translationTags = computed(() =>
  props.writes && article.value.status !== 'ARCHIVED'
    ? article.value.translations.flatMap(({ language, outdated, hasDraft }) => {
        const named = { language: t(`dojo.articles.language.${language}`) };
        return [
          ...(outdated ? [{ part: 'article-outdated', icon: 'triangle-alert' as const, warns: true, text: t('dojo.articles.inLanguage.outdated', named) }] : []),
          ...(hasDraft ? [{ part: 'article-translation-draft', icon: 'edit' as const, warns: false, text: t('dojo.articles.inLanguage.draft', named) }] : []),
        ];
      })
    : [],
);
const pending = computed(() => props.writes && article.value.status === 'PUBLISHED' && article.value.hasDraft);
const review = computed(() => {
  const { on, state } = article.value.review ?? {};
  if (!needsReview(article.value.review) || on == null || state == null) return '';
  const date = state === 'DUE' ? formatShortDate(on, locale.value, 'UTC') : formatDate(on, locale.value, 'UTC');
  return t(`dojo.articles.review.${state}`, { date });
});
const owner = computed(() => article.value.review?.owner ?? null);
const editedBy = computed(() => (article.value.updatedBy === null ? undefined : t('dojo.articles.editedBy', { name: article.value.updatedBy.displayName })));
</script>

<template>
  <li
    class="row"
    :class="{ 'row--places': found && places.length > 1 }"
    data-part="article"
  >
    <span class="row__what">
      <NuxtLink
        class="row__title"
        data-part="article-title"
        :to="`/dojo/articles/${article.id}`"
      >
        {{ article.title }}
      </NuxtLink>
      <template v-if="found">
        <span
          v-for="place in places"
          :key="place"
          class="row__topic"
          data-part="article-subtopic"
        >{{ place }}</span>
      </template>
      <span
        v-else-if="topic.length > 0"
        class="row__topic"
        :class="{ 'row__topic--root': below === '' }"
        data-part="article-subtopic"
      ><span class="row__root">{{ join(topic) }}{{ below === '' ? '' : t('common.pathSeparator') }}</span>{{ below }}</span>
      <span
        v-if="readIn.length > 1"
        class="row__language"
        data-part="article-language"
      ><span class="sr-only">{{ `${t('dojo.articles.inLanguage.readIn')} ` }}</span>{{ readIn.map((language) => t(`dojo.articles.language.${language}`)).join(' · ') }}</span>
      <span
        v-else-if="languages"
        class="row__language"
        data-part="article-language"
      >{{ t(`dojo.articles.language.${article.language}`) }}</span>
    </span>
    <span
      v-if="writes"
      class="row__tags"
    >
      <span data-part="article-state">
        <UiStateTag
          :state="ARTICLE_STATE_MARK[article.status]"
          :label="t(`dojo.articles.status.${article.status}`)"
        />
      </span>
      <span
        v-if="review"
        class="row__tag row__tag--warning"
        data-part="article-review"
      >
        <UiIcon
          name="triangle-alert"
          :size="14"
        />
        {{ review }}
      </span>
      <span
        v-if="pending"
        class="row__tag"
        data-part="article-pending"
      >
        <UiIcon
          name="edit"
          :size="14"
        />
        {{ t('dojo.articles.pending') }}
      </span>
      <span
        v-for="tag in translationTags"
        :key="tag.part"
        class="row__tag"
        :class="{ 'row__tag--warning': tag.warns }"
        :data-part="tag.part"
      >
        <UiIcon
          :name="tag.icon"
          :size="14"
        />
        {{ tag.text }}
      </span>
    </span>
    <span
      v-if="writes"
      class="row__owner"
      data-part="article-owner"
    >
      <UiAgentMark
        :initials="owner === null ? undefined : initialsOf(owner.displayName)"
        :hue="owner === null ? undefined : agentHueOf(owner.agentId)"
      />
      <span
        v-if="owner"
        class="row__name"
      ><span class="sr-only">{{ `${t('dojo.articles.ownerIs')} ` }}</span>{{ owner.displayName }}</span>
      <span
        v-else
        class="row__name cfg-strong"
      >{{ t('dojo.articles.noOwner') }}</span>
    </span>
    <span
      class="row__when"
      :class="{ 'row__when--reader': !writes }"
      :title="editedBy"
      data-part="article-when"
    >
      <span class="sr-only">{{ `${t('dojo.articles.updated')} ` }}</span>{{ formatRecentDateTime(article.updatedAt, now, locale) }}
      <span
        v-if="editedBy"
        class="sr-only"
      >{{ editedBy }}</span>
    </span>
  </li>
</template>

<style scoped>
.row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1) var(--space-4);
  min-height: 3.25rem;
  padding: var(--space-1) var(--space-4);
  border-top: 1px solid var(--color-line);
}

.row__what {
  display: flex;
  flex: 1 1 16rem;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0 var(--space-3);
  min-width: 0;
}

.row__title {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap);
  font-weight: 700;
  text-decoration: none;
  overflow-wrap: anywhere;
}

.row__title:hover {
  text-decoration: underline;
}

.row__topic,
.row__language {
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

.row__root {
  display: none;
}

/* Several places take a line each under the title, apart enough to tell one that wraps from the next, and what else is said beside the title stays there. */
.row--places {
  padding-block-end: var(--space-2);
}

.row--places .row__what {
  row-gap: var(--space-1);
}

.row--places .row__topic {
  flex: 1 0 100%;
  order: 1;
}

.row__tags {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--space-2);
}

.row__tag {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  min-height: 1.5rem;
  padding: 0 var(--space-2);
  font-size: var(--text-xs);
  font-weight: 700;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
  white-space: nowrap;
}

.row__tag--warning {
  background: var(--color-warning-bg);
  border-color: var(--color-warning-line);
}

.row__owner {
  display: flex;
  flex: 0 0 9rem;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
}

.row__name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.row__when {
  flex: 0 0 auto;
  min-width: 4.5rem;
  font-size: var(--text-sm);
  text-align: end;
  color: var(--color-ink-muted);
  font-variant-numeric: tabular-nums;
}

/* On a phone the title has a line of its own, and under it go the tags and the topic; who is in charge and the date are left to the article, except for who only reads, who has no tags. */
@media (max-width: 47.99rem) {
  .row {
    gap: var(--space-1) var(--space-2);
    padding-block-end: var(--space-3);
  }

  .row__what {
    display: contents;
  }

  .row__title {
    flex: 1 0 100%;
    min-width: 0;
  }

  .row__tags {
    order: 1;
    justify-content: flex-start;
  }

  .row__topic,
  .row__language {
    order: 2;
  }

  .row--places .row__topic {
    order: 3;
  }

  .row__root {
    display: inline;
  }

  .row__owner,
  .row__when {
    display: none;
  }

  .row__when--reader {
    display: block;
    order: 4;
    min-width: 0;
  }
}
</style>
