<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef } from 'vue';
import type { ArticleListItem } from '@tasuke/sdk';
import { ARTICLE_STATE_MARK } from '../../utils/articles';
import { MAX_PATH_ARTICLES } from '../../utils/learning-paths';
import { movedIds } from '../../utils/moved-ids';
import { nameMatches } from '../../utils/topic-tree';
import UiButton from '../ui/UiButton.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiStateTag from '../ui/UiStateTag.vue';

/**
 * ADR-0170 §5: the articles of a learning path in the order somebody learns best and, under them, those of the product that can join it. An archived one is not offered; one already in the
 * path stays, and whatever the customers do not see says so. Every change is said for a screen reader and leaves the focus where the next one is made.
 */
const props = defineProps<{ articles: readonly ArticleListItem[]; productName: string; error?: string | undefined; readonly?: boolean }>();
const chosen = defineModel<string[]>({ required: true });
const { t, n } = useI18n();
const id = useId();
const root = useTemplateRef<HTMLElement>('root');
const search = useTemplateRef<{ control: HTMLElement | null }>('search');
const SHOWN = 8;

const steps = computed(() =>
  chosen.value.map((articleId) => {
    const article = props.articles.find((candidate) => candidate.id === articleId);
    return { id: articleId, article, title: article?.title ?? t('dojo.path.unknownArticle') };
  }),
);
type Step = (typeof steps.value)[number];

const query = ref('');
const available = computed(() => props.articles.filter((article) => article.status !== 'ARCHIVED' && !chosen.value.includes(article.id)));
const matches = computed(() => available.value.filter((article) => nameMatches(article.title, query.value)));
const candidates = computed(() => matches.value.slice(0, SHOWN));
const more = computed(() => matches.value.length - candidates.value.length);
const full = computed(() => chosen.value.length >= MAX_PATH_ARTICLES);

const said = ref('');
/** The button that was pressed may be gone or have nowhere to go: the focus takes the first of these that can be pressed, or else the search, or the list when there is nothing left to look for. */
async function focusOn(...buttons: ReadonlyArray<readonly [articleId: string | undefined, part: string]>): Promise<void> {
  await nextTick();
  for (const [articleId, part] of buttons) {
    const button = root.value?.querySelector<HTMLButtonElement>(`[data-article="${articleId ?? ''}"] [data-part="${part}"]`);
    if (button?.disabled === false) return button.focus();
  }
  (search.value?.control ?? root.value)?.focus();
}
function move({ id: articleId, title }: Step, offset: -1 | 1): void {
  const next = movedIds(chosen.value, articleId, offset);
  if (next === undefined) return;
  chosen.value = next;
  said.value = t('dojo.path.moved', { title, position: n(next.indexOf(articleId) + 1), count: n(next.length) });
  const ways = [[articleId, 'path-up'], [articleId, 'path-down']] as const;
  void focusOn(...(offset === -1 ? ways : [ways[1], ways[0]]));
}
function remove({ id: articleId, title }: Step): void {
  const at = chosen.value.indexOf(articleId);
  const next = chosen.value.filter((other) => other !== articleId);
  chosen.value = next;
  said.value = t('dojo.path.removed', { title });
  void focusOn([next[at] ?? next[at - 1], 'path-remove']);
}
function add({ id: articleId, title }: ArticleListItem): void {
  const at = candidates.value.findIndex((candidate) => candidate.id === articleId);
  const left = candidates.value.filter((candidate) => candidate.id !== articleId);
  chosen.value = [...chosen.value, articleId];
  if (left.length === 0) query.value = '';
  said.value = t('dojo.path.added', { title });
  void focusOn([(left[at] ?? left[at - 1])?.id, 'path-add']);
}
</script>

<template>
  <div
    ref="root"
    class="steps"
    role="group"
    tabindex="-1"
    :aria-labelledby="`${id}-label`"
    :aria-describedby="error ? `${id}-error` : undefined"
    :data-invalid="error ? 'true' : undefined"
    data-part="path-articles"
  >
    <div>
      <span
        :id="`${id}-label`"
        class="steps__label"
      >{{ t('dojo.path.articles') }}</span>
      <p
        v-if="!readonly"
        class="cfg-muted"
      >
        {{ t('dojo.path.articlesHint') }}
      </p>
    </div>
    <UiNotice
      v-if="error"
      :id="`${id}-error`"
      tone="error"
      compact
      data-part="path-articles-error"
    >
      {{ error }}
    </UiNotice>
    <p
      class="sr-only"
      role="status"
      data-part="path-moved"
    >
      {{ said }}
    </p>
    <p
      v-if="steps.length === 0"
      class="cfg-muted"
    >
      {{ t('dojo.path.noArticles') }}
    </p>
    <ol
      v-else
      class="steps__list"
      role="list"
    >
      <li
        v-for="(step, at) in steps"
        :key="step.id"
        class="steps__row"
        :data-article="step.id"
        data-part="path-article"
      >
        <span
          class="steps__at"
          aria-hidden="true"
        >{{ n(at + 1) }}</span>
        <div class="steps__what">
          <NuxtLink
            v-if="step.article"
            class="cfg-strong steps__title steps__link"
            data-part="path-article-title"
            :to="`/dojo/articles/${step.id}`"
          >
            {{ step.title }}
          </NuxtLink>
          <span
            v-else
            class="cfg-strong steps__title"
            data-part="path-article-title"
          >{{ step.title }}</span>
          <span
            v-if="step.article && step.article.status !== 'PUBLISHED'"
            class="steps__unseen"
          >
            <UiStateTag
              :state="ARTICLE_STATE_MARK[step.article.status]"
              :label="t(`dojo.articles.status.${step.article.status}`)"
            />
            {{ t('dojo.path.notSeen') }}
          </span>
        </div>
        <div
          v-if="!readonly"
          class="steps__actions"
        >
          <UiButton
            variant="quiet"
            :disabled="at === 0"
            :aria-label="t('dojo.path.moveUp', { title: step.title })"
            data-part="path-up"
            @click="move(step, -1)"
          >
            ↑
          </UiButton>
          <UiButton
            variant="quiet"
            :disabled="at === steps.length - 1"
            :aria-label="t('dojo.path.moveDown', { title: step.title })"
            data-part="path-down"
            @click="move(step, 1)"
          >
            ↓
          </UiButton>
          <UiButton
            variant="quiet"
            :aria-label="t('dojo.path.removeOf', { title: step.title })"
            data-part="path-remove"
            @click="remove(step)"
          >
            {{ t('dojo.path.remove') }}
          </UiButton>
        </div>
      </li>
    </ol>

    <template v-if="!readonly">
      <p
        v-if="full"
        class="cfg-muted"
        data-part="path-full"
      >
        {{ t('dojo.path.articlesReasons.TOO_LONG', { max: n(MAX_PATH_ARTICLES) }) }}
      </p>
      <div
        v-else
        class="steps__picker"
      >
        <!-- Enter looks for articles: it never saves the form this field is in. -->
        <UiInput
          v-if="available.length > 0"
          ref="search"
          v-model="query"
          type="search"
          :label="t('dojo.path.search')"
          :hint="t('dojo.path.searchHint')"
          data-part="path-search"
          @keydown.enter.prevent
        />
        <p
          v-if="candidates.length === 0"
          class="cfg-muted"
          role="status"
        >
          {{ available.length === 0 ? t('dojo.path.nothingToAdd', { product: productName }) : t('dojo.path.noCandidates') }}
        </p>
        <ul
          v-else
          class="steps__list"
          role="list"
          :aria-label="t('dojo.path.candidates')"
        >
          <li
            v-for="article in candidates"
            :key="article.id"
            class="steps__row"
            :data-article="article.id"
            data-part="path-candidate"
          >
            <div class="steps__what">
              <span
                class="steps__title"
                data-part="path-candidate-title"
              >{{ article.title }}</span>
              <UiStateTag
                v-if="article.status !== 'PUBLISHED'"
                :state="ARTICLE_STATE_MARK[article.status]"
                :label="t(`dojo.articles.status.${article.status}`)"
              />
            </div>
            <UiButton
              class="steps__actions"
              variant="secondary"
              :aria-label="t('dojo.path.addOf', { title: article.title })"
              data-part="path-add"
              @click="add(article)"
            >
              {{ t('dojo.path.add') }}
            </UiButton>
          </li>
        </ul>
        <p
          v-if="more > 0"
          class="cfg-muted"
          data-part="path-candidates-more"
        >
          {{ t('dojo.path.moreCandidates', { count: n(more) }, more) }}
        </p>
      </div>
    </template>
  </div>
</template>

<style scoped>
.steps,
.steps__picker {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  min-width: 0;
}

.steps p {
  margin: 0;
}

.steps__label {
  font-size: var(--text-sm);
  font-weight: 700;
}

.steps__list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.steps__row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
  align-items: center;
  min-height: var(--tap);
  padding-block: var(--space-1);
}

.steps__row + .steps__row {
  border-block-start: 1px solid var(--color-line);
}

.steps__at {
  min-width: 1.5rem;
  color: var(--color-ink-muted);
  font-variant-numeric: tabular-nums;
}

.steps__what {
  display: flex;
  flex: 1 1 12rem;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
  align-items: center;
  min-width: 0;
}

.steps__title {
  min-width: 0;
  overflow-wrap: anywhere;
}

.steps__link {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap);
}

.steps__unseen {
  display: inline-flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-2);
  align-items: center;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.steps__actions {
  display: flex;
  margin-inline-start: auto;
}
</style>
