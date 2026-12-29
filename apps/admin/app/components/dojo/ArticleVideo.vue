<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, triggerRef, useTemplateRef, watch } from 'vue';
import { ArticleVideoPlayer, articleVideoLabel } from '@tasuke/sdk';
import type { ArticleCaptions, ArticleLanguage, ArticleVideo, ArticleVideoChoice, CaptionCue, ShownArticleVideo } from '@tasuke/sdk';
import { formatVideoLength } from '../../utils/article-videos';
import { articleCaptionsUrl, articleImageUrl, articleVideoUrl } from '../../utils/articles';
import { problemCode, problemMessageKey } from '../../utils/problem';
import type { VideoLanguages } from '../../utils/video-languages';
import UiIcon from '../ui/UiIcon.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * ADR-0179 §2: the video of an article as its customers watch it: its cover with the button that plays it, from edge to edge of what holds it. It is asked for only when it is pressed; then
 * the controls are the browser's, and the shared player of the SDK picks the quality. `title`: of the article, which is what the video is called.
 *
 * `languages` (§6): the sounds and the subtitles it has, and who reads them. `lines`: what those of the language being read say, for whoever is correcting them (§5): they are on from the start, they are not asked
 * for, and `correct` changes one while it is watched. `time` says where the video is, in milliseconds, and `seek` takes it there.
 */
const props = defineProps<{ productId: string; video: ShownArticleVideo; title: string; languages?: VideoLanguages; lines?: readonly CaptionCue[] }>();
const emit = defineEmits<{ time: [ms: number] }>();
const { t, te } = useI18n();
const api = useApi();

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
    changed: () => triggerRef(player),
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
  const video = root.value?.querySelector('video');
  if (video) video.currentTime = ms / 1000;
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
const qualities = computed(() => {
  const { choice, playing, versions } = player.value;
  const automatic = choice === 'AUTO' && playing !== undefined ? t('dojo.article.video.autoNow', { quality: articleVideoLabel(playing) }) : t('dojo.article.video.auto');
  return [{ value: 'AUTO', label: automatic }, ...versions.map((version) => ({ value: version.quality, label: articleVideoLabel(version) }))];
});
const named = (language: ArticleLanguage) => ({ value: language, label: t(`dojo.articles.language.${language}`) });
const audios = computed(() => player.value.audios.map(named));
const subtitles = computed(() => [{ value: '', label: t('dojo.article.captions.off') }, ...(props.languages?.captions ?? []).map(({ language }) => named(language))]);
/** What there is to choose; whoever corrects the lines has nothing to. */
const chooses = computed(() => {
  const any = props.lines === undefined;
  return { audio: any && audios.value.length > 1, subtitles: any && subtitles.value.length > 1, quality: any && player.value.versions.length > 1 };
});
</script>

<template>
  <div
    ref="root"
    class="video"
    data-part="article-video"
  >
    <div class="video__frame">
      <video
        v-if="player.state === 'READY'"
        :key="tracks"
        :ref="attach"
        class="video__player"
        controls
        playsinline
        tabindex="0"
        :poster="cover"
        :aria-label="title"
        data-part="article-video-player"
        @timeupdate="emit('time', ($event.target as HTMLVideoElement).currentTime * 1000)"
      />
      <button
        v-else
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
    <div
      v-if="player.state === 'READY' && (chooses.audio || chooses.subtitles || chooses.quality)"
      class="video__foot"
    >
      <p
        v-if="player.audioFailure !== undefined"
        class="video__missing"
        role="alert"
        data-part="article-video-audio-error"
      >
        {{ t('dojo.article.audio.failed') }}
      </p>
      <UiSelect
        v-if="chooses.audio"
        compact
        :label="t('dojo.article.audio.label')"
        :model-value="player.audio ?? ''"
        :options="audios"
        data-part="article-video-audio"
        @update:model-value="player.chooseAudio($event as ArticleLanguage)"
      />
      <p
        v-if="player.captions.failure !== undefined"
        class="video__missing"
        role="alert"
        data-part="article-video-subtitles-error"
      >
        {{ t('dojo.article.captions.failed') }}
      </p>
      <UiSelect
        v-if="chooses.subtitles"
        compact
        :label="t('dojo.article.captions.label')"
        :model-value="player.captions.language ?? ''"
        :options="subtitles"
        data-part="article-video-subtitles"
        @update:model-value="player.captions.choose(($event || undefined) as ArticleLanguage | undefined)"
      />
      <UiSelect
        v-if="chooses.quality"
        compact
        :label="t('dojo.article.video.quality')"
        :model-value="player.choice"
        :options="qualities"
        data-part="article-video-quality"
        @update:model-value="player.choose($event as ArticleVideoChoice)"
      />
    </div>
  </div>
</template>

<style scoped>
.video {
  container-type: inline-size;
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

.video__player,
.video__play {
  position: absolute;
  inset: 0;
  display: block;
  inline-size: 100%;
  block-size: 100%;
}

.video__player,
.video__cover {
  object-fit: contain;
}

/* On a phone, as large as the rest of the small text: the browser would write them by the height of the video. */
@container (width < 30em) {
  .video__player:not(:fullscreen)::cue {
    font-size: min(0.8125rem, 6cqi);
  }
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

.video__foot {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-4);
  align-items: center;
  justify-content: flex-end;
  padding: var(--space-2) var(--space-3) 0;
}

.video__missing {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-error-line);
}
</style>
