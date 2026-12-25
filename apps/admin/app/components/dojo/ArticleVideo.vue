<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, shallowRef, triggerRef, useTemplateRef } from 'vue';
import { ArticleVideoPlayer, articleVideoLabel } from '@tasuke/sdk';
import type { ArticleVideo, ArticleVideoChoice } from '@tasuke/sdk';
import { formatVideoLength } from '../../utils/article-videos';
import { articleVideoUrl } from '../../utils/articles';
import { problemCode, problemMessageKey } from '../../utils/problem';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * ADR-0170 §1: a video of an article, as its customers watch it. It is asked for only when it is pressed; then the controls are the browser's, and the shared player of the SDK picks the
 * quality. `untitled` leaves its title to the page, which has it beside.
 */
const props = defineProps<{ productId: string; videoId: string; title: string; duration?: number | undefined; untitled?: boolean }>();
const { t, te } = useI18n();
const api = useApi();

const player = shallowRef(new ArticleVideoPlayer({ load: () => api<ArticleVideo>(articleVideoUrl(props.productId, props.videoId)), changed: () => triggerRef(player) }));
/** One function, the same in every drawing: Vue calls it again with each. */
const attach = (element: unknown): void => player.value.attach((element as HTMLVideoElement | null) ?? undefined);
onBeforeUnmount(() => player.value.stop());

const root = useTemplateRef<HTMLElement>('root');
/** The button goes when the video comes: the focus it had goes to the video, unless the agent took it elsewhere. */
async function watchIt(): Promise<void> {
  await player.value.start();
  if (player.value.state !== 'READY') return;
  const { activeElement } = document;
  await nextTick();
  if (activeElement === document.body || root.value?.contains(activeElement) === true) root.value?.querySelector('video')?.focus();
}

const action = computed(() => {
  if (player.value.state === 'LOADING') return t('dojo.article.video.loading');
  if (player.value.state === 'FAILED') return t('dojo.article.video.retry');
  return props.duration === undefined ? t('dojo.article.video.play') : t('dojo.article.video.playFor', { length: formatVideoLength(props.duration) });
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
</script>

<template>
  <div
    ref="root"
    class="video"
    data-part="article-video"
  >
    <template v-if="player.state === 'READY'">
      <video
        :ref="attach"
        class="video__player"
        controls
        playsinline
        tabindex="0"
        :width="player.playing?.width"
        :height="player.playing?.height"
        :aria-label="title"
        data-part="article-video-player"
      />
      <div
        v-if="!untitled || player.versions.length > 1"
        class="video__foot"
      >
        <span
          v-if="!untitled"
          class="video__title"
        >{{ title }}</span>
        <UiSelect
          v-if="player.versions.length > 1"
          class="video__quality"
          compact
          :label="t('dojo.article.video.quality')"
          :model-value="player.choice"
          :options="qualities"
          data-part="article-video-quality"
          @update:model-value="player.choose($event as ArticleVideoChoice)"
        />
      </div>
    </template>
    <div
      v-else
      class="video__closed"
      :class="{ 'video__closed--boxed': !untitled }"
    >
      <span
        v-if="!untitled"
        class="video__title"
      >{{ title }}</span>
      <UiButton
        variant="secondary"
        :busy="player.state === 'LOADING'"
        data-part="article-video-play"
        @click="watchIt"
      >
        <UiIcon
          name="play"
          :size="18"
        />
        {{ action }}
      </UiButton>
      <UiNotice
        v-if="failure"
        tone="error"
        compact
        data-part="article-video-error"
      >
        {{ failure }}
      </UiNotice>
    </div>
  </div>
</template>

<style scoped>
.video,
.video__closed {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-2);
  min-width: 0;
}

.video__closed {
  justify-items: start;
}

/* Beside its title, the page has a box of its own for it. */
.video__closed--boxed {
  padding: var(--space-3) var(--space-4);
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.video__title {
  font-weight: 700;
  overflow-wrap: anywhere;
}

/* As wide as the text, never taller than a screen shows: one filmed upright is centred on the sunken ground. */
.video__player {
  display: block;
  inline-size: 100%;
  block-size: auto;
  max-block-size: 30rem;
  background: var(--color-surface-sunken);
  border-radius: var(--radius-md);
}

.video__foot {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-4);
  align-items: center;
  justify-content: space-between;
}

.video__quality {
  margin-inline-start: auto;
}
</style>
