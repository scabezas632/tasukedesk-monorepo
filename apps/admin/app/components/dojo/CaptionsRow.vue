<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useTemplateRef, watch } from 'vue';
import type { ComponentPublicInstance } from 'vue';
import type { ArticleCaptionsHead, ArticleLanguage, CaptionCue, ShownArticleVideo } from '@tasuke/sdk';
import { MAX_CAPTION_CUES, MAX_CAPTION_CUE_TEXT, captionsProblem, readCaptionsFile } from '../../utils/article-captions';
import type { ArticleActions, ArticleRefusal } from '../../utils/articles';
import { problemCode, problemMessageKey } from '../../utils/problem';
import { pushToast } from '../../utils/toasts';
import UiButton from '../ui/UiButton.vue';
import CaptionsDialog from './CaptionsDialog.vue';
import VideoRow from './VideoRow.vue';

/**
 * ADR-0179 §5: the subtitles of the video of an article in one language, under it: a file that is uploaded, reviewed beside the video and taken out. What is kept never changes, so each
 * correction is other subtitles, that the draft names from then on (`change`). Ones of another video are told as such: the customers do not see them.
 */
const props = defineProps<{
  productId: string;
  video: ShownArticleVideo;
  /** Of the article, in this language. */
  title: string;
  language: ArticleLanguage;
  captions: ArticleCaptionsHead | null;
  actions: Pick<ArticleActions, 'addCaptions' | 'readCaptions'>;
  /** Why the API does not take the ones there are. */
  error?: string | undefined;
}>();
const emit = defineEmits<{ change: [captions: ArticleCaptionsHead | null] }>();
const { t, te } = useI18n();

const current = computed(() => (props.captions?.videoId === props.video.id ? props.captions : undefined));
const busy = ref<'sending' | 'opening'>();
const failure = ref<string>();
/** The ones that were just taken out: they may be put back. */
const removed = shallowRef<ArticleCaptionsHead>();
/** What the ones being reviewed say. */
const reviewing = shallowRef<readonly CaptionCue[]>();

function said({ code, reason }: ArticleRefusal): string {
  const key = `dojo.article.captions.reasons.${reason ?? ''}`;
  return reason !== undefined && te(key) ? t(key, { lines: MAX_CAPTION_CUES, characters: MAX_CAPTION_CUE_TEXT }) : t(problemMessageKey(code, (name) => te(name)));
}
/** Keeps these lines and puts them in the draft; whether it did. */
async function keep(cues: readonly CaptionCue[], done: 'added' | 'corrected'): Promise<boolean> {
  busy.value = 'sending';
  failure.value = undefined;
  const reason = captionsProblem(cues);
  const { id: videoId } = props.video;
  const outcome = reason === undefined ? await props.actions.addCaptions(props.productId, videoId, cues) : { ok: false as const, code: 'INVALID_ARTICLE_CAPTIONS', reason };
  busy.value = undefined;
  if (!outcome.ok) {
    failure.value = said(outcome);
    return false;
  }
  removed.value = undefined;
  emit('change', { id: outcome.id, videoId: outcome.videoId, lines: outcome.lines });
  pushToast({ kind: 'success', message: t(`dojo.article.captions.${done}`) });
  return true;
}

const picker = useTemplateRef<HTMLInputElement>('picker');
async function choose(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file === undefined || busy.value !== undefined) return;
  busy.value = 'sending';
  const cues = await readCaptionsFile(file);
  input.value = ''; // the same file again is a choice too, once it is corrected
  await keep(cues, 'added');
}
async function review(): Promise<void> {
  if (current.value === undefined || busy.value !== undefined) return;
  busy.value = 'opening';
  failure.value = undefined;
  try {
    reviewing.value = await props.actions.readCaptions(props.productId, props.video.id, current.value.id);
  } catch (error) {
    failure.value = said({ code: problemCode(error) });
  }
  busy.value = undefined;
}
async function use(cues: readonly CaptionCue[]): Promise<void> {
  if (await keep(cues, 'corrected')) reviewing.value = undefined;
}
function close(): void {
  reviewing.value = undefined;
  failure.value = undefined;
}
function change(captions: ArticleCaptionsHead | null): void {
  removed.value = captions === null ? current.value : undefined;
  failure.value = undefined;
  emit('change', captions);
}

/** The button that opened the dialog has the focus again when it closes. */
const root = useTemplateRef<ComponentPublicInstance>('root');
watch(reviewing, async (now) => {
  if (now !== undefined) return;
  await nextTick();
  (root.value?.$el as HTMLElement | undefined)?.querySelector<HTMLElement>('[data-part="captions-review"]')?.focus();
});
</script>

<template>
  <VideoRow
    ref="root"
    icon="captions"
    :title="t('dojo.article.captions.title', { language: t(`dojo.languages.name.${language}`) })"
    :language="language"
    :invalid="error !== undefined"
    data-part="captions-row"
  >
    <p v-if="current">
      {{ t('dojo.article.captions.lines', { count: current.lines }, current.lines) }}
    </p>
    <p v-else>
      {{ t(captions ? 'dojo.article.captions.otherVideo' : 'dojo.article.captions.hint') }}
    </p>
    <p
      v-if="removed"
      role="status"
    >
      {{ t('dojo.article.captions.removed') }}
    </p>
    <p
      v-if="(failure && !reviewing) || error"
      role="alert"
      data-part="captions-failure"
    >
      {{ failure ?? error }}
    </p>
    <template #actions>
      <template v-if="current">
        <UiButton
          variant="secondary"
          :busy="busy === 'opening'"
          data-part="captions-review"
          @click="review"
        >
          {{ t('dojo.article.captions.review') }}
        </UiButton>
        <UiButton
          variant="quiet"
          data-part="captions-remove"
          @click="change(null)"
        >
          {{ t('dojo.article.captions.remove') }}
        </UiButton>
      </template>
      <template v-else>
        <UiButton
          v-if="removed"
          variant="quiet"
          data-part="captions-restore"
          @click="change(removed)"
        >
          {{ t('dojo.article.captions.restore') }}
        </UiButton>
        <UiButton
          variant="secondary"
          :busy="busy === 'sending'"
          data-part="captions-choose"
          @click="picker?.click()"
        >
          {{ t('dojo.article.captions.choose') }}
        </UiButton>
      </template>
      <input
        ref="picker"
        type="file"
        accept=".vtt,.srt,text/vtt,application/x-subrip"
        hidden
        data-part="captions-input"
        @change="choose"
      >
      <CaptionsDialog
        v-if="reviewing"
        :product-id="productId"
        :video="video"
        :title="title"
        :language="language"
        :lines="reviewing"
        :busy="busy === 'sending'"
        :failure="failure"
        @use="use"
        @close="close"
      />
    </template>
  </VideoRow>
</template>
