<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Article, ArticleLanguage } from '@tasuke/sdk';
import ConfigPage from '../../../components/config/ConfigPage.vue';
import UnsavedChangesDialog from '../../../components/config/UnsavedChangesDialog.vue';
import ArticleBody from '../../../components/dojo/ArticleBody.vue';
import ArticleEditor from '../../../components/dojo/ArticleEditor.vue';
import ArticleFacts from '../../../components/dojo/ArticleFacts.vue';
import ArticleSheet from '../../../components/dojo/ArticleSheet.vue';
import ArticleVideo from '../../../components/dojo/ArticleVideo.vue';
import EditorFrame from '../../../components/dojo/EditorFrame.vue';
import LanguageTabs from '../../../components/dojo/LanguageTabs.vue';
import { useUnsavedChanges } from '../../../composables/useUnsavedChanges';
import { articleAccessAllows } from '../../../utils/article-access';
import { videoLanguages } from '../../../utils/video-languages';
import { articleActions, translationOf, writtenContent } from '../../../utils/articles';
import { memberOfProduct } from '../../../utils/navigation';
import { problemCode } from '../../../utils/problem';

const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
definePageMeta({ validate: (route) => typeof route.params.id === 'string' && UUID.test(route.params.id) });

/** ADR-0170 §1, §9: one article: its editor for whoever writes in its product, and what the customers see for whoever only reads. What the agent may do is of the article's product, not of the one in use. */
const { t } = useI18n();
const route = useRoute();
const api = useApi();
const { me, agent } = useWorkspace();
const { catalog, productId: inUse, products, videos, captionGenerator } = useDojo();
const actions = articleActions((url, options) => api(url, options as Parameters<typeof api>[1]));

const articleId = computed(() => String(route.params.id));
const article = useAsyncData(() => `dojo-article-${articleId.value}`, () => actions.read(articleId.value), { watch: [articleId] });
/** The article on screen is the one the address names: a page reused from one to the next shows nothing of the first while the second loads. */
const shown = computed(() => (article.data.value?.id.toLowerCase() === articleId.value.toLowerCase() ? article.data.value : undefined));
const productId = computed(() => shown.value?.productId);
const product = computed(() => products.value.find((candidate) => candidate.id === productId.value));
const topics = useDojoTopics(productId);
/** The product is named only when it is not the one in use. */
const context = computed(() => (product.value === undefined || product.value.id === inUse.value ? undefined : product.value.name));
const content = computed(() => (shown.value === undefined ? undefined : writtenContent(shown.value)));
const title = computed(() => content.value?.title ?? t('dojo.articles.columns.article'));
useHead({ title: () => title.value });
/** ADR-0172 §3: whoever only reads goes from one language to the other as the customers do, once both are published. */
const chosen = ref<ArticleLanguage>();
const reading = computed(() => {
  const original = content.value;
  const translated = chosen.value === undefined ? undefined : translationOf(shown.value, chosen.value)?.published?.content;
  if (original === undefined || translated === undefined || chosen.value === undefined) return original;
  return { ...original, ...translated, language: chosen.value };
});
/** Its video has the sound and the subtitles of the languages that are published too, as for a customer (ADR-0179 §6). */
const languages = computed(() => {
  const original = content.value;
  const other = shown.value?.translations.find(({ published }) => published !== null);
  return original && videoLanguages(original.video, original, other?.published ? { language: other.language, ...other.published.content } : undefined, reading.value?.language);
});
const readsBoth = computed(() => shown.value?.translations.some(({ published }) => published !== null) === true);

const failure = computed<unknown>(() => me.error.value ?? catalog.error.value ?? article.error.value ?? topics.error.value);
const state = computed(() => {
  if (failure.value !== undefined && failure.value !== null) return 'error';
  if (catalog.data.value === undefined || catalog.data.value === null || shown.value === undefined) return 'loading';
  if (product.value === undefined) return 'noProduct';
  return topics.data.value === undefined || topics.data.value === null ? 'loading' : 'ready';
});
const retry = (): Promise<unknown> => Promise.all([me.refresh(), catalog.refresh(), article.refresh(), topics.refresh()]);

const writes = computed(() => articleAccessAllows(product.value?.access, 'AUTHOR'));
const changed = (next: Article): void => void (article.data.value = next);
const dirty = ref(false);
const unsaved = useUnsavedChanges(dirty, (to, from) => to.params.id !== from.params.id);
</script>

<template>
  <ConfigPage
    framed
    :title="title"
    :product-name="product?.name ?? ''"
    :breadcrumb="{ label: t('dojo.articles.title'), to: '/dojo' }"
    :state="state"
    :code="state === 'error' ? problemCode(failure) : undefined"
    @retry="retry"
  >
    <template v-if="shown && product && content && reading">
      <ArticleEditor
        v-if="writes"
        :key="shown.id"
        :article="shown"
        :product-id="product.id"
        :product-name="product.name"
        :access="product.access"
        :topics="topics.data.value ?? []"
        :agent-id="agent?.id"
        :contacts="agent !== undefined && memberOfProduct(agent, product.id)"
        :videos="videos"
        :caption-generator="captionGenerator"
        :actions="actions"
        :context="context"
        @dirty="dirty = $event"
        @changed="changed"
      />
      <EditorFrame v-else>
        <template #lead>
          <NuxtLink
            class="reading__back"
            data-part="back"
            to="/dojo"
          >
            {{ t('dojo.articles.title') }}
          </NuxtLink>
          <span
            v-if="context"
            class="reading__context"
            data-part="context"
          >{{ context }}</span>
        </template>
        <LanguageTabs
          v-if="readsBoth"
          :model-value="reading.language"
          :original="content.language"
          @update:model-value="chosen = $event"
        />
        <ArticleSheet>
          <div class="paper">
            <h1
              class="paper__title"
              :lang="reading.language"
            >
              {{ reading.title }}
            </h1>
            <ArticleBody
              :content="reading"
              :product-id="shown.productId"
            >
              <ArticleVideo
                v-if="reading.video"
                :key="reading.video.id"
                class="paper__video"
                :product-id="shown.productId"
                :video="reading.video"
                :title="reading.title"
                :languages="languages"
              />
            </ArticleBody>
          </div>
        </ArticleSheet>
        <template #side>
          <ArticleFacts
            :article="shown"
            :access="product.access"
            :topics="topics.data.value ?? []"
            content
          />
        </template>
      </EditorFrame>
    </template>
    <UnsavedChangesDialog
      :open="unsaved.asking.value"
      @stay="unsaved.stay"
      @leave="unsaved.leave"
    />
  </ConfigPage>
</template>

<style scoped>
.reading__back {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap);
  font-weight: 700;
  text-decoration: underline;
  text-underline-offset: 0.2em;
}

.reading__context {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
