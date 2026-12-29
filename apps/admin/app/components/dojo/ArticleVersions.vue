<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import type { ArticleVersionList, PublishedArticle } from '@tasuke/sdk';
import { videoLanguages } from '../../utils/video-languages';
import type { ArticleActions } from '../../utils/articles';
import { formatDateTime } from '../../utils/format';
import { problemCode, problemMessageKey } from '../../utils/problem';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiNotice from '../ui/UiNotice.vue';
import ArticleBody from './ArticleBody.vue';
import ArticleVideo from './ArticleVideo.vue';

/** ADR-0170 §1: every version of the article that was published, the last one first, each open to read as the customers saw it. `current` is the one they read now, if any, and `translated` those of the other languages (ADR-0172 §4); `languages`: the article has more than one, so each says which it is of. */
const props = defineProps<{ articleId: string; productId: string; current: number | undefined; translated?: readonly number[]; languages?: boolean; actions: Pick<ArticleActions, 'versions' | 'version'> }>();
const { t, te, locale } = useI18n();

type VersionItem = ArticleVersionList['items'][number];
const versions = shallowRef<VersionItem[]>([]);
const failure = ref<string>();
const said = (code: string): string => t(problemMessageKey(code, (key) => te(key)));
watch(
  () => [props.articleId, props.current, String(props.translated ?? [])],
  async () => {
    failure.value = undefined;
    try {
      versions.value = await props.actions.versions(props.articleId);
    } catch (error) {
      failure.value = problemCode(error);
    }
  },
  { immediate: true },
);
const when = ({ publishedAt, publishedBy }: Pick<PublishedArticle, 'publishedAt' | 'publishedBy'>): string => {
  const date = formatDateTime(publishedAt, locale.value);
  return publishedBy === null ? date : t('dojo.articles.updatedBy', { date, name: publishedBy.displayName });
};

/** The version open to read; what answers after another was opened is dropped. */
const reading = ref<number>();
const read = shallowRef<PublishedArticle>();
const readFailure = ref<string>();
async function open(number: number): Promise<void> {
  reading.value = number;
  read.value = undefined;
  readFailure.value = undefined;
  try {
    const version = await props.actions.version(props.articleId, number);
    if (reading.value === number) read.value = version;
  } catch (error) {
    if (reading.value === number) readFailure.value = problemCode(error);
  }
}
const title = computed(() => t('dojo.article.versions.version', { number: reading.value ?? 0 }));
</script>

<template>
  <section
    v-if="versions.length > 0 || failure"
    class="cfg-card versions"
    data-part="article-versions"
  >
    <h2>{{ t('dojo.article.versions.title') }}</h2>
    <UiNotice
      v-if="failure"
      tone="error"
      compact
    >
      {{ said(failure) }}
    </UiNotice>
    <ol
      v-else
      class="versions__list"
    >
      <li
        v-for="version in versions"
        :key="version.number"
        data-part="article-version"
      >
        <UiButton
          variant="link"
          :aria-label="t('dojo.article.versions.read', { number: version.number })"
          @click="open(version.number)"
        >
          {{ t('dojo.article.versions.version', { number: version.number }) }}
        </UiButton>
        <span
          v-if="version.number === current || translated?.includes(version.number)"
          class="cfg-tag"
          data-part="article-version-current"
        >{{ t('dojo.article.versions.current') }}</span>
        <span
          v-if="languages"
          class="versions__language"
          data-part="article-version-language"
        >{{ t(`dojo.articles.language.${version.language}`) }}</span>
        <span class="versions__when">{{ when(version) }}</span>
      </li>
    </ol>
    <UiDialog
      :open="reading !== undefined"
      :title="title"
      @close="reading = undefined"
    >
      <UiNotice
        v-if="readFailure"
        tone="error"
      >
        {{ said(readFailure) }}
      </UiNotice>
      <p
        v-else-if="read === undefined"
        class="cfg-muted"
      >
        {{ t('dojo.article.versions.loading') }}
      </p>
      <div
        v-else
        class="versions__read"
        data-part="article-version-read"
      >
        <p class="cfg-muted">
          {{ when(read) }}
        </p>
        <h3 :lang="read.content.language">
          {{ read.content.title }}
        </h3>
        <ArticleBody
          :content="read.content"
          :product-id="productId"
          :level="4"
        >
          <ArticleVideo
            v-if="read.content.video"
            :key="read.content.video.id"
            :product-id="productId"
            :video="read.content.video"
            :title="read.content.title"
            :languages="videoLanguages(read.content.video, read.content)"
          />
        </ArticleBody>
      </div>
      <template #footer>
        <UiButton
          variant="secondary"
          data-part="article-version-close"
          @click="reading = undefined"
        >
          {{ t('common.close') }}
        </UiButton>
      </template>
    </UiDialog>
  </section>
</template>

<style scoped>
.versions {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.versions h2 {
  margin: 0;
  font-size: var(--text-md);
}

.versions__list {
  display: grid;
  gap: var(--space-2);
  max-height: 20rem;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}

.versions__language {
  margin-inline-start: var(--space-2);
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.versions__when {
  display: block;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
  overflow-wrap: anywhere;
}

.versions__read {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
}

.versions__read h3,
.versions__read p {
  margin: 0;
  overflow-wrap: anywhere;
}
</style>
