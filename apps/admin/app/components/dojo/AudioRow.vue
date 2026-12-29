<script setup lang="ts">
import { computed, shallowRef, useTemplateRef, watch } from 'vue';
import type { ArticleAudioHead, ArticleLanguage, ShownArticleVideo } from '@tasuke/sdk';
import { canRetryVideo } from '../../utils/article-videos';
import type { ArticleVideoState } from '../../utils/article-videos';
import { problemMessageKey } from '../../utils/problem';
import UiButton from '../ui/UiButton.vue';
import VideoRow from './VideoRow.vue';

/**
 * ADR-0179 §6: the sound of the video of an article in the language of a translation, under it: only the sound is uploaded, and the video goes on being one. It changes nothing by itself: its
 * editor holds the draft and the one on its way (`state`). One of another video is told as such: the customers do not hear it.
 */
const props = defineProps<{
  video: ShownArticleVideo;
  language: ArticleLanguage;
  /** The one the video itself is heard in. */
  original: ArticleLanguage;
  audio: ArticleAudioHead | null;
  state?: ArticleVideoState | undefined;
  fileName: string;
  /** This installation keeps videos. */
  keeps: boolean;
  /** Why the API does not take the one there is. */
  error?: string | undefined;
}>();
const emit = defineEmits<{ choose: [file: File]; cancel: []; retry: []; change: [audio: ArticleAudioHead | null] }>();
const { t, te } = useI18n();

const current = computed(() => (props.audio?.videoId === props.video.id ? props.audio : undefined));
/** The one that was just taken out: it may be put back. */
const removed = shallowRef<ArticleAudioHead>();
watch(
  () => [props.video.id, props.state !== undefined],
  () => (removed.value = undefined),
);
function change(audio: ArticleAudioHead | null): void {
  removed.value = audio === null ? current.value : undefined;
  emit('change', audio);
}

const failure = computed(() => {
  if (props.state?.failure === undefined) return undefined;
  const { failure: code, over } = props.state;
  return over === undefined ? t(problemMessageKey(code, (key) => te(key))) : t('dojo.article.audio.tooLong', { count: over }, over);
});
const retriable = computed(() => props.state !== undefined && canRetryVideo(props.state));

const picker = useTemplateRef<HTMLInputElement>('picker');
function choose(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = ''; // the same file again is a choice too
  if (file !== undefined) emit('choose', file);
}
</script>

<template>
  <VideoRow
    icon="sound"
    :title="t('dojo.article.audio.title', { language: t(`dojo.languages.name.${language}`) })"
    :language="language"
    :invalid="error !== undefined"
    data-part="audio-row"
  >
    <template v-if="state && failure === undefined">
      <p role="status">
        {{ t(`dojo.article.audio.step.${state.step}`) }}
      </p>
      <progress
        class="progress"
        :value="state.step === 'OPENING' ? undefined : state.progress"
        max="1"
        :aria-label="t(`dojo.article.audio.step.${state.step}`)"
      />
      <!-- Not in the live region: it would be read out at every point. -->
      <p
        v-if="state.step !== 'OPENING'"
        class="part"
        data-part="audio-progress"
      >
        {{ t('dojo.article.video.part', { part: state.step === 'CONVERTING' ? 1 : 2, percent: t('config.satisfactionReport.percent', { value: Math.floor(state.progress * 100) }) }) }}
      </p>
      <p class="file">
        {{ fileName }}
      </p>
      <p>{{ t('dojo.article.audio.keepOpen') }}</p>
    </template>
    <template v-else>
      <p v-if="current">
        {{ t(state ? 'dojo.article.audio.stays' : 'dojo.article.audio.there', { language: t(`dojo.languages.name.${language}`) }) }}
      </p>
      <p v-else>
        {{ audio ? t('dojo.article.audio.otherVideo') : t('dojo.article.audio.missing', { language: t(`dojo.languages.name.${original}`) }) }}
      </p>
      <p
        v-if="removed"
        role="status"
      >
        {{ t('dojo.article.audio.removed') }}
      </p>
      <p
        v-if="failure ?? error"
        role="alert"
        data-part="audio-failure"
      >
        {{ failure ?? error }}
      </p>
    </template>
    <template #actions>
      <template v-if="state">
        <UiButton
          v-if="retriable"
          variant="secondary"
          data-part="audio-retry"
          @click="emit('retry')"
        >
          {{ t('dojo.article.video.retry') }}
        </UiButton>
        <UiButton
          v-else-if="failure !== undefined"
          variant="secondary"
          data-part="audio-choose"
          @click="picker?.click()"
        >
          {{ t('dojo.article.audio.choose') }}
        </UiButton>
        <UiButton
          :variant="failure === undefined ? 'secondary' : 'quiet'"
          data-part="audio-cancel"
          @click="emit('cancel')"
        >
          {{ failure === undefined ? t('dojo.article.video.cancel') : t('dojo.article.video.dismiss') }}
        </UiButton>
      </template>
      <template v-else>
        <UiButton
          v-if="removed"
          variant="quiet"
          data-part="audio-restore"
          @click="change(removed)"
        >
          {{ t('dojo.article.audio.restore') }}
        </UiButton>
        <UiButton
          v-if="keeps"
          variant="secondary"
          data-part="audio-choose"
          @click="picker?.click()"
        >
          {{ t(current ? 'dojo.article.audio.replace' : 'dojo.article.audio.choose') }}
        </UiButton>
        <UiButton
          v-if="current"
          variant="quiet"
          data-part="audio-remove"
          @click="change(null)"
        >
          {{ t('dojo.article.audio.remove') }}
        </UiButton>
      </template>
      <input
        ref="picker"
        type="file"
        accept="audio/*,video/*,.mkv"
        hidden
        data-part="audio-input"
        @change="choose"
      >
    </template>
  </VideoRow>
</template>

<style scoped>
.progress {
  inline-size: min(20rem, 100%);
}

.part {
  font-variant-numeric: tabular-nums;
}

.file {
  font-weight: 600;
  color: var(--color-ink);
  overflow-wrap: anywhere;
}
</style>
