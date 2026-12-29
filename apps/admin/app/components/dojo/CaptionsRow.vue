<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useTemplateRef, watch } from 'vue';
import type { ComponentPublicInstance } from 'vue';
import type { ArticleCaptionsHead, ArticleLanguage, CaptionCue, ShownArticleVideo } from '@tasuke/sdk';
import { useCaptionGeneration } from '../../composables/useCaptionGeneration';
import { MAX_CAPTIONS_TEXT, MAX_CAPTION_CUES, MAX_CAPTION_CUE_TEXT, captionsProblem, readCaptionsFile } from '../../utils/article-captions';
import type { ArticleActions, ArticleRefusal } from '../../utils/articles';
import { problemCode, problemMessageKey } from '../../utils/problem';
import { pushToast } from '../../utils/toasts';
import UiButton from '../ui/UiButton.vue';
import CaptionsDialog from './CaptionsDialog.vue';
import VideoRow from './VideoRow.vue';

/**
 * ADR-0179 §5: the subtitles of the video of an article in one language, under it: a file that is uploaded, reviewed beside the video and taken out. What is kept never changes, so each
 * correction is other subtitles, that the draft names from then on (`change`). Ones of another video are told as such: the customers do not see them.
 *
 * §7: where the installation has a service that writes them (`generator`), it does so from the video where this language is spoken, when somebody asks and never by itself. What it wrote waits
 * here until a person reviews it, and only then goes to the draft.
 */
const props = defineProps<{
  productId: string;
  video: ShownArticleVideo;
  /** Of the article, in this language. */
  title: string;
  language: ArticleLanguage;
  captions: ArticleCaptionsHead | null;
  /** The video where this language is spoken: that of the article, or its sound in a translation, which may have none. */
  heard?: string | undefined;
  generator?: boolean;
  actions: Pick<ArticleActions, 'addCaptions' | 'readCaptions' | 'captionGeneration' | 'generateCaptions' | 'discardCaptionGeneration'>;
  /** Why the API does not take the ones there are. */
  error?: string | undefined;
}>();
const emit = defineEmits<{ change: [captions: ArticleCaptionsHead | null] }>();
const { t, te, n } = useI18n();

const root = useTemplateRef<ComponentPublicInstance>('root');
const current = computed(() => (props.captions?.videoId === props.video.id ? props.captions : undefined));
const busy = ref<'sending' | 'opening' | 'asking'>();
const failure = ref<string>();
/** The ones that were just taken out: they may be put back. */
const removed = shallowRef<ArticleCaptionsHead>();
/** What the ones being reviewed say. */
const reviewing = shallowRef<readonly CaptionCue[]>();

const { generation, generate, discard } = useCaptionGeneration(
  { productId: props.productId, heard: () => (props.generator && current.value === undefined ? props.heard : undefined), language: () => props.language },
  props.actions,
);
/** The ones the service wrote, which nobody has reviewed. */
const waiting = computed(() => generation.value?.captions ?? undefined);
const notWritten = computed(() => (generation.value?.status === 'FAILED' ? t(`dojo.article.captions.failures.${generation.value.reason ?? 'FAILED'}`) : undefined));
async function ask(change: typeof generate): Promise<void> {
  if (busy.value !== undefined) return;
  const row = root.value?.$el as HTMLElement | undefined;
  const had = row?.contains(document.activeElement) === true;
  busy.value = 'asking';
  failure.value = undefined;
  const outcome = await change();
  busy.value = undefined;
  if (outcome?.ok === false) failure.value = said(outcome);
  await nextTick();
  if (had && document.activeElement === document.body) row?.focus(); // a button loses it while it is busy
}

function said({ code, reason }: ArticleRefusal): string {
  const key = `dojo.article.captions.reasons.${reason ?? ''}`;
  return reason !== undefined && te(key) ? t(key, { lines: MAX_CAPTION_CUES, characters: MAX_CAPTION_CUE_TEXT, total: n(MAX_CAPTIONS_TEXT) }) : t(problemMessageKey(code, (name) => te(name)));
}
/** They are in the draft: what the service wrote has nothing left to wait for. */
function put(captions: ArticleCaptionsHead, done: 'added' | 'corrected'): void {
  if (generation.value !== undefined) void discard();
  removed.value = undefined;
  emit('change', captions);
  pushToast({ kind: 'success', message: t(`dojo.article.captions.${done}`) });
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
  put({ id: outcome.id, videoId: outcome.videoId, lines: outcome.lines }, done);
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
  const captions = current.value ?? waiting.value;
  if (captions === undefined || busy.value !== undefined) return;
  busy.value = 'opening';
  failure.value = undefined;
  try {
    reviewing.value = await props.actions.readCaptions(props.productId, props.video.id, captions.id);
  } catch (error) {
    failure.value = said({ code: problemCode(error) });
  }
  busy.value = undefined;
}
/** `null`: nothing was corrected. The ones that waited go to the draft all the same: somebody read them. */
async function use(cues: readonly CaptionCue[] | null): Promise<void> {
  if (cues !== null) {
    if (await keep(cues, current.value === undefined ? 'added' : 'corrected')) reviewing.value = undefined;
    return;
  }
  if (current.value === undefined && waiting.value !== undefined) put(waiting.value, 'added');
  close();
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
    <p
      v-else-if="waiting || generation?.status === 'WRITING'"
      role="status"
    >
      {{ t(waiting ? 'dojo.article.captions.ready' : 'dojo.article.captions.writing') }}
    </p>
    <p v-else-if="notWritten === undefined">
      {{ t(captions ? 'dojo.article.captions.otherVideo' : generator && heard ? 'dojo.article.captions.hintOrGenerate' : 'dojo.article.captions.hint') }}
    </p>
    <p
      v-if="removed"
      role="status"
    >
      {{ t('dojo.article.captions.removed') }}
    </p>
    <p
      v-if="(failure && !reviewing) || error || notWritten"
      role="alert"
      data-part="captions-failure"
    >
      {{ failure ?? error ?? notWritten }}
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
      <template v-else-if="waiting">
        <UiButton
          :busy="busy === 'opening'"
          data-part="captions-review"
          @click="review"
        >
          {{ t('dojo.article.captions.review') }}
        </UiButton>
        <UiButton
          variant="quiet"
          :busy="busy === 'asking'"
          data-part="captions-discard-written"
          @click="ask(discard)"
        >
          {{ t('dojo.article.captions.discard') }}
        </UiButton>
      </template>
      <UiButton
        v-else-if="generation?.status === 'WRITING'"
        variant="secondary"
        :busy="busy === 'asking'"
        data-part="captions-cancel-writing"
        @click="ask(discard)"
      >
        {{ t('common.cancel') }}
      </UiButton>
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
        <UiButton
          v-if="generator && heard"
          variant="secondary"
          :busy="busy === 'asking'"
          data-part="captions-generate"
          @click="ask(generate)"
        >
          {{ t('dojo.article.captions.generate') }}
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
        :video="heard === undefined ? video : { ...video, id: heard }"
        :title="title"
        :language="language"
        :automatic="current === undefined"
        :lines="reviewing"
        :busy="busy === 'sending'"
        :failure="failure"
        @use="use"
        @close="close"
      />
    </template>
  </VideoRow>
</template>
