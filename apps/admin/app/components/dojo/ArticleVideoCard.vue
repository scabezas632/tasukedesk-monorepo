<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useTemplateRef, watch } from 'vue';
import type { ArticleLanguage, ShownArticleVideo } from '@tasuke/sdk';
import { LONG_ARTICLE_VIDEO_SECONDS, canRetryVideo, formatVideoLength } from '../../utils/article-videos';
import type { ArticleVideoState } from '../../utils/article-videos';
import { problemMessageKey } from '../../utils/problem';
import type { VideoLanguages } from '../../utils/video-languages';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiNotice from '../ui/UiNotice.vue';
import ArticleVideo from './ArticleVideo.vue';

/**
 * ADR-0179 §4: the one video of an article, over its text, on the sheet where the customers see it: a strip to add it, how far it is while it gets here, and then the video itself, to replace it or take it
 * out. It changes nothing by itself: it says what the agent wants, and its editor holds the draft.
 *
 * `state`: one on its way, which is shown over the one the article has (`video`) until it gets here. `keeps`: this installation keeps videos. `locked`: it is seen from another language than the
 * one of the article (`language`), which is where it is changed. `removed`: one was just taken out, and may be put back.
 *
 * What the video has in each language goes in the slot, under it (`languages` is what it is previewed with). It is of this very video: what is lost with another one (`loses`) is told before it is
 * replaced.
 */
const props = defineProps<{
  productId: string;
  video: ShownArticleVideo | null;
  /** Of the article. */
  title: string;
  state?: ArticleVideoState | undefined;
  fileName: string;
  keeps: boolean;
  language: ArticleLanguage;
  locked?: boolean;
  removed?: boolean;
  languages?: VideoLanguages | undefined;
  /** What was made for the video there is, in words. */
  loses?: string | undefined;
  /** Why the API does not take the one there is. */
  error?: string | undefined;
}>();
const emit = defineEmits<{ choose: [file: File]; cancel: []; retry: []; remove: []; restore: [] }>();
const { t, te } = useI18n();

const failure = computed(() => (props.state?.failure === undefined ? undefined : t(problemMessageKey(props.state.failure, (key) => te(key)))));
const retriable = computed(() => props.state !== undefined && canRetryVideo(props.state));
const long = computed(() => (failure.value === undefined && (props.state?.duration ?? 0) > LONG_ARTICLE_VIDEO_SECONDS ? formatVideoLength(props.state?.duration ?? 0) : undefined));
const languageName = computed(() => t(`dojo.languages.name.${props.language}`));

const takes = computed(() => props.keeps && !props.locked && props.state === undefined);
/** The file that takes the place of the video once the agent says so. */
const replacing = shallowRef<File>();
function take(file: File): void {
  if (props.video !== null && props.loses !== undefined) replacing.value = file;
  else emit('choose', file);
}
function replace(): void {
  const file = replacing.value;
  replacing.value = undefined;
  if (file !== undefined) emit('choose', file);
}

const picker = useTemplateRef<HTMLInputElement>('picker');
function choose(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = ''; // the same file again is a choice too
  if (file !== undefined) take(file);
}

const root = useTemplateRef<HTMLElement>('root');
const dragging = ref(false);
/** A file is never left to the browser, which would open it in place of the page, even where none is taken. */
function over(event: DragEvent): void {
  if (event.dataTransfer?.types.includes('Files') !== true) return;
  event.preventDefault();
  dragging.value = takes.value;
}
function left(event: DragEvent): void {
  if (root.value?.contains(event.relatedTarget as Node | null) !== true) dragging.value = false;
}
function drop(event: DragEvent): void {
  if (event.dataTransfer?.types.includes('Files') !== true) return;
  event.preventDefault();
  dragging.value = false;
  const file = event.dataTransfer.files[0];
  if (takes.value && file !== undefined) take(file);
}

/** The button that was pressed goes with what it was about: the card keeps the focus it had. */
watch(
  () => [props.state?.step, props.video?.id, props.removed, props.locked],
  async () => {
    const had = root.value?.contains(document.activeElement) === true;
    await nextTick();
    if (had && document.activeElement === document.body) root.value?.focus();
  },
);
/** One may be dropped on the text, far below. */
watch(
  () => props.state !== undefined,
  async (now) => {
    if (!now) return;
    await nextTick();
    root.value?.scrollIntoView({ block: 'nearest' });
  },
);
</script>

<template>
  <section
    ref="root"
    class="card"
    :class="{ 'card--strip': !state && !video, 'card--over': dragging }"
    tabindex="-1"
    :aria-label="t('dojo.article.video.label')"
    :data-invalid="error ? 'true' : undefined"
    data-part="article-video-card"
    @dragover="over"
    @dragleave="left"
    @drop="drop"
  >
    <template v-if="state">
      <div
        class="card__stage"
        :class="{ 'card__stage--failed': failure }"
      >
        <template v-if="failure">
          <UiIcon
            class="card__failed"
            name="octagon-x"
            :size="28"
          />
          <p
            class="card__step"
            role="alert"
          >
            {{ failure }}
          </p>
        </template>
        <template v-else>
          <p
            class="card__step"
            role="status"
          >
            {{ t(`dojo.article.video.step.${state.step}`) }}
          </p>
          <progress
            class="card__progress"
            :value="state.step === 'OPENING' ? undefined : state.progress"
            max="1"
            :aria-label="t(`dojo.article.video.step.${state.step}`)"
          />
          <!-- Not in the live region: it would be read out at every point. -->
          <p
            v-if="state.step !== 'OPENING'"
            class="card__part"
            data-part="article-video-progress"
          >
            {{ t('dojo.article.video.part', { part: state.step === 'CONVERTING' ? 1 : 2, percent: t('config.satisfactionReport.percent', { value: Math.floor(state.progress * 100) }) }) }}
          </p>
        </template>
      </div>
      <div class="card__foot">
        <div class="card__words">
          <strong class="card__title">{{ fileName }}</strong>
          <p v-if="failure === undefined">
            {{ t('dojo.article.video.keepOpen') }}
          </p>
          <p v-else-if="video">
            {{ t('dojo.article.video.stays') }}
          </p>
          <p v-if="long">
            {{ t('dojo.article.video.long', { length: long }) }}
          </p>
        </div>
        <div class="card__actions">
          <UiButton
            v-if="retriable"
            data-part="article-video-retry"
            @click="emit('retry')"
          >
            {{ t('dojo.article.video.retry') }}
          </UiButton>
          <UiButton
            :variant="failure === undefined ? 'secondary' : 'quiet'"
            data-part="article-video-cancel"
            @click="emit('cancel')"
          >
            {{ failure === undefined ? t('dojo.article.video.cancel') : t('dojo.article.video.dismiss') }}
          </UiButton>
        </div>
      </div>
    </template>

    <template v-else-if="video">
      <ArticleVideo
        :key="video.id"
        :product-id="productId"
        :video="video"
        :title="title"
        :languages="languages"
      />
      <div class="card__foot">
        <div class="card__words">
          <strong class="card__title">{{ dragging ? t('dojo.article.video.drop') : locked ? t('dojo.article.video.same', { language: languageName }) : t('dojo.article.video.label') }}</strong>
          <p>{{ locked ? t('dojo.article.video.sameHint', { language: languageName }) : t('dojo.article.video.lasts', { length: formatVideoLength(video.duration) }) }}</p>
        </div>
        <div
          v-if="!locked"
          class="card__actions"
        >
          <UiButton
            v-if="keeps"
            variant="secondary"
            data-part="article-video-choose"
            @click="picker?.click()"
          >
            {{ t('dojo.article.video.replace') }}
          </UiButton>
          <UiButton
            variant="quiet"
            data-part="article-video-remove"
            @click="emit('remove')"
          >
            {{ t('dojo.article.video.remove') }}
          </UiButton>
        </div>
      </div>
      <slot />
    </template>

    <div
      v-else
      class="card__foot"
    >
      <span class="card__mark"><UiIcon
        name="video"
        :size="22"
      /></span>
      <div class="card__words">
        <strong class="card__title">{{ dragging ? t('dojo.article.video.drop') : t('dojo.article.video.add') }}</strong>
        <p>
          {{ dragging ? t('dojo.article.video.dropHint') : t('dojo.article.video.addHint') }}
        </p>
        <p
          v-if="removed"
          role="status"
        >
          {{ t('dojo.article.video.removed') }}
        </p>
      </div>
      <div class="card__actions">
        <UiButton
          v-if="removed"
          variant="quiet"
          data-part="article-video-restore"
          @click="emit('restore')"
        >
          {{ t('dojo.article.video.restore') }}
        </UiButton>
        <UiButton
          variant="secondary"
          data-part="article-video-choose"
          @click="picker?.click()"
        >
          {{ t('dojo.article.video.choose') }}
        </UiButton>
      </div>
    </div>

    <UiNotice
      v-if="error"
      class="card__error"
      tone="error"
      compact
      data-part="article-video-refused"
    >
      {{ error }}
    </UiNotice>
    <input
      v-if="takes"
      ref="picker"
      type="file"
      accept="video/*,.mkv"
      hidden
      data-part="article-video-input"
      @change="choose"
    >
    <ConfigDialog
      v-if="loses"
      :open="replacing !== undefined"
      :title="t('dojo.article.video.replacing.title')"
      :submit-label="t('dojo.article.video.replacing.submit')"
      @submit="replace"
      @close="replacing = undefined"
    >
      <p data-part="article-video-loses">
        {{ t('dojo.article.video.replacing.text', { things: loses }) }}
      </p>
    </ConfigDialog>
  </section>
</template>

<style scoped>
/* On the sheet of the article, which says how wide it is there (`ArticleSheet`). */
.card {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  inline-size: 100%;
  max-inline-size: 47.5rem;
  min-width: 0;
  margin-inline: auto;
  overflow: hidden;
  background: var(--color-surface);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-raised);
}

.card:focus:not(:focus-visible) {
  outline: none;
}

.card--strip {
  border: 1px dashed var(--color-line-strong);
  box-shadow: none;
}

.card--over {
  background: var(--color-selected);
  border-color: var(--color-action-text);
}

.card p {
  margin: 0;
}

/* The place of the video, while it is not here. */
.card__stage {
  display: grid;
  gap: var(--space-3);
  place-content: center;
  justify-items: center;
  aspect-ratio: 16 / 9;
  inline-size: 100%;
  max-block-size: 30rem;
  padding: var(--space-4);
  text-align: center;
  background: var(--color-selected);
}

.card__stage--failed {
  background: var(--color-error-bg);
}

.card__failed {
  color: var(--color-error-line);
}

.card__step {
  max-inline-size: 26rem;
  font-size: var(--text-md);
  font-weight: 700;
  overflow-wrap: anywhere;
}

.card__progress {
  inline-size: min(20rem, 70cqi);
}

.card__part {
  font-size: var(--text-sm);
  font-variant-numeric: tabular-nums;
  color: var(--color-ink-muted);
}

.card__foot {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: center;
  padding: var(--space-3) var(--space-4);
}

.card__mark {
  display: grid;
  flex: none;
  place-items: center;
  inline-size: var(--tap);
  block-size: var(--tap);
  color: var(--color-action-text);
  background: var(--color-selected);
  border-radius: var(--radius-md);
}

.card--over .card__mark {
  color: var(--color-action-ink);
  background: var(--color-action);
}

.card__words {
  flex: 1 1 12rem;
  display: grid;
  gap: var(--space-1);
  min-width: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.card__title {
  font-size: var(--text-md);
  color: var(--color-ink);
  overflow-wrap: anywhere;
}

.card__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}

.card__error {
  margin: 0 var(--space-4) var(--space-3);
}
</style>
