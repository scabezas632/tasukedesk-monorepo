<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, triggerRef, useTemplateRef, watch } from 'vue';
import { ArticleVideoPlayer } from '@tasuke/sdk';
import type { ArticleCaptions, ArticleLanguage, ArticleVideo, CaptionCue, ShownArticleVideo } from '@tasuke/sdk';
import { formatVideoLength } from '../../utils/article-videos';
import { articleCaptionsUrl, articleImageUrl, articleVideoUrl } from '../../utils/articles';
import { problemCode, problemMessageKey } from '../../utils/problem';
import type { VideoLanguages } from '../../utils/video-languages';
import UiIcon from '../ui/UiIcon.vue';
import UiNotice from '../ui/UiNotice.vue';
import ArticleVideoControls from './ArticleVideoControls.vue';

/**
 * ADR-0179 §2: the video of an article as its customers watch it: its cover with the button that plays it, from edge to edge of what holds it. It is asked for only when it is pressed; then
 * it has the controls of the academy (`ArticleVideoControls`), and the shared player of the SDK picks the quality. `title`: of the article, which is what the video is called.
 *
 * `languages` (§6): the sounds and the subtitles it has, and who reads them. `lines`: what those of the language being read say, for whoever is correcting them (§5): they are on from the start, they are not asked
 * for, and `correct` changes one while it is watched. `time` says where the video is, in milliseconds, and `seek` takes it there.
 */
const props = defineProps<{ productId: string; video: ShownArticleVideo; title: string; languages?: VideoLanguages; lines?: readonly CaptionCue[] }>();
const emit = defineEmits<{ time: [ms: number] }>();
const { t, te } = useI18n();
const api = useApi();

/** How many times the player changed: it is always the same object. */
const drawn = ref(0);
const reads = computed((): ArticleLanguage => props.languages?.reads ?? 'es');
const player = shallowRef<ArticleVideoPlayer>(
  new ArticleVideoPlayer({
    load: (audioId) => api<ArticleVideo>(articleVideoUrl(props.productId, audioId ?? props.video.id)),
    languages: {
      reads: () => reads.value,
      original: () => props.languages?.original ?? reads.value,
      audios: () => props.languages?.audios ?? [],
      captions: () => props.languages?.captions ?? [],
      loadCaptions: (id) => (props.lines === undefined ? api<ArticleCaptions>(articleCaptionsUrl(props.productId, props.video.id, id)) : Promise.resolve({ cues: [...props.lines] })),
    },
    changed: () => {
      drawn.value += 1;
      triggerRef(player);
    },
  }),
);
if (props.lines !== undefined) player.value.captions.choose(reads.value);
/** One function, the same in every drawing: Vue calls it again with each. */
const attach = (element: unknown): void => player.value.attach((element as HTMLVideoElement | null) ?? undefined);
onBeforeUnmount(() => player.value.stop());
/** A `<video>` keeps the tracks it was given: with other subtitles there is another, which goes on where this one was. */
const tracks = computed(() => (props.languages?.captions ?? []).map(({ id }) => id).join());
watch([reads, () => props.languages?.audios.map(({ id }) => id).join()], () => player.value.suit());

const coverGone = ref(false);
watch(
  () => props.video.coverId,
  () => (coverGone.value = false),
);
const cover = computed(() => (props.video.coverId === null || coverGone.value ? undefined : articleImageUrl(props.productId, props.video.coverId)));

const root = useTemplateRef<HTMLElement>('root');
/** The button goes when the video comes: the focus it had goes to the video, unless the agent took it elsewhere. */
async function watchIt(): Promise<void> {
  await player.value.start();
  if (player.value.state !== 'READY') return;
  const { activeElement } = document;
  await nextTick();
  if (activeElement === document.body || root.value?.contains(activeElement) === true) root.value?.querySelector('video')?.focus();
}

const correct = (line: number, text: string): void => player.value.captions.correct(reads.value, line, text);
async function seek(ms: number): Promise<void> {
  if (player.value.state !== 'READY') await watchIt();
  player.value.seek(ms / 1000);
}
defineExpose({ correct, seek });

const length = computed(() => formatVideoLength(props.video.duration));
/** What its button says instead of how long the video is. */
const word = computed(() => {
  if (player.value.state === 'LOADING') return t('dojo.article.video.loading');
  return player.value.state === 'FAILED' ? t('dojo.article.video.retry') : undefined;
});
const failure = computed(() => {
  if (player.value.state !== 'FAILED') return undefined;
  const code = problemCode(player.value.failure);
  return code === 'UNKNOWN' ? t('dojo.article.video.failed') : t(problemMessageKey(code, (key) => te(key)));
});
</script>

<template>
  <div
    ref="root"
    class="video"
    data-part="article-video"
  >
    <ArticleVideoControls
      v-if="player.state === 'READY'"
      :player="player"
      :drawn="drawn"
      :plain="lines !== undefined"
    >
      <video
        :key="tracks"
        :ref="attach"
        playsinline
        tabindex="0"
        :poster="cover"
        :aria-label="title"
        data-part="article-video-player"
        @click="player.controls.pressed()"
        @timeupdate="emit('time', ($event.target as HTMLVideoElement).currentTime * 1000)"
      />
    </ArticleVideoControls>
    <div
      v-else
      class="video__frame"
    >
      <button
        class="video__play"
        type="button"
        :aria-label="word ?? t('dojo.article.video.play', { length })"
        :aria-busy="player.state === 'LOADING' ? 'true' : undefined"
        data-part="article-video-play"
        @click="watchIt"
      >
        <img
          v-if="cover"
          class="video__cover"
          :src="cover"
          alt=""
          @error="coverGone = true"
        >
        <span class="video__mark"><UiIcon
          name="play"
          :size="28"
        /></span>
        <span class="video__word">{{ word ?? length }}</span>
      </button>
    </div>
    <UiNotice
      v-if="failure"
      class="video__failure"
      tone="error"
      compact
      data-part="article-video-error"
    >
      {{ failure }}
    </UiNotice>
    <p
      v-if="player.state === 'READY' && player.audioFailure !== undefined"
      class="video__missing"
      role="alert"
      data-part="article-video-audio-error"
    >
      {{ t('dojo.article.audio.failed') }}
    </p>
    <p
      v-if="player.state === 'READY' && player.captions.failure !== undefined"
      class="video__missing"
      role="alert"
      data-part="article-video-subtitles-error"
    >
      {{ t('dojo.article.captions.failed') }}
    </p>
  </div>
</template>

<style scoped>
.video {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
}

/* Its place is kept from the first paint: neither its cover nor the video move what is under it. One filmed upright is centred on the ground. */
.video__frame {
  position: relative;
  aspect-ratio: 16 / 9;
  inline-size: 100%;
  max-block-size: 30rem;
  overflow: hidden;
  background: var(--color-selected);
}

.video__play {
  position: absolute;
  inset: 0;
  display: block;
  inline-size: 100%;
  block-size: 100%;
}

.video__cover {
  object-fit: contain;
}

.video__play {
  display: grid;
  place-items: center;
  padding: 0;
  font: inherit;
  color: var(--color-ink);
  background: none;
  border: 0;
  cursor: pointer;
}

.video__play:focus-visible {
  outline-offset: calc(-1 * var(--space-1));
}

.video__play[aria-busy='true'] {
  cursor: progress;
}

.video__cover {
  position: absolute;
  inset: 0;
  inline-size: 100%;
  block-size: 100%;
}

.video__mark {
  position: relative;
  display: grid;
  place-items: center;
  inline-size: 4rem;
  block-size: 4rem;
  color: var(--color-action-ink);
  background: var(--color-action);
  border: 3px solid var(--color-surface);
  border-radius: 50%;
}

.video__play:hover .video__mark {
  background: var(--color-action-hover);
}

.video__word {
  position: absolute;
  inset-block-end: var(--space-3);
  inset-inline-end: var(--space-3);
  padding: var(--space-1) var(--space-2);
  font-size: var(--text-sm);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  background: var(--color-surface);
  border-radius: var(--radius-sm);
}

.video__failure {
  margin: var(--space-3) var(--space-3) 0;
}

.video__missing {
  padding-inline: var(--space-3);
  margin: var(--space-2) 0 0;
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-error-line);
}
</style>
