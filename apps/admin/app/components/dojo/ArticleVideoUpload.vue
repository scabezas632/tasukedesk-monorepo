<script setup lang="ts">
import { computed, onMounted, useTemplateRef } from 'vue';
import { LONG_ARTICLE_VIDEO_SECONDS, MAX_ARTICLE_VIDEO_TITLE, canRetryVideo, formatVideoLength } from '../../utils/article-videos';
import type { ArticleVideoState } from '../../utils/article-videos';
import { problemMessageKey } from '../../utils/problem';
import UiButton from '../ui/UiButton.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';

/** ADR-0170 §1: the video on its way to the text, under the field: how far it is, its title, and why it did not get there. It asks for nothing: the agent goes on writing. */
const props = defineProps<{ state: ArticleVideoState }>();
const title = defineModel<string>('title', { required: true });
defineEmits<{ cancel: []; retry: [] }>();
const { t, te } = useI18n();

const failure = computed(() => (props.state.failure === undefined ? undefined : t(problemMessageKey(props.state.failure, (key) => te(key)))));
const retriable = computed(() => canRetryVideo(props.state));
/** The agent chose a file in a dialog: what became of it comes into view, above the bar of the page. */
const root = useTemplateRef<HTMLElement>('root');
onMounted(() => root.value?.scrollIntoView({ block: 'nearest' }));
const long = computed(() => (failure.value === undefined && (props.state.duration ?? 0) > LONG_ARTICLE_VIDEO_SECONDS ? formatVideoLength(props.state.duration ?? 0) : undefined));
</script>

<template>
  <section
    ref="root"
    class="upload"
    :aria-label="t('dojo.article.video.tool')"
    data-part="article-video-upload"
  >
    <UiNotice
      v-if="failure"
      tone="error"
      compact
    >
      {{ failure }}
    </UiNotice>
    <div
      v-else
      class="upload__progress"
    >
      <p class="upload__step">
        <span role="status">{{ t(`dojo.article.video.step.${state.step}`) }}</span>
        <!-- Not in the live region: it would be read out at every point. -->
        <span
          v-if="state.step !== 'OPENING'"
          data-part="article-video-progress"
        >{{ t('config.satisfactionReport.percent', { value: Math.floor(state.progress * 100) }) }}</span>
      </p>
      <progress
        :value="state.step === 'OPENING' ? undefined : state.progress"
        max="1"
        :aria-label="t(`dojo.article.video.step.${state.step}`)"
      />
    </div>
    <div class="upload__foot">
      <UiInput
        v-if="failure === undefined || retriable"
        v-model="title"
        class="upload__title"
        :label="t('dojo.article.video.title')"
        :maxlength="MAX_ARTICLE_VIDEO_TITLE"
        data-part="article-video-name"
      />
      <UiButton
        v-if="retriable"
        variant="secondary"
        data-part="article-video-retry"
        @click="$emit('retry')"
      >
        {{ t('dojo.article.video.retry') }}
      </UiButton>
      <UiButton
        variant="quiet"
        data-part="article-video-cancel"
        @click="$emit('cancel')"
      >
        {{ failure === undefined ? t('dojo.article.video.cancel') : t('dojo.article.video.dismiss') }}
      </UiButton>
    </div>
    <p
      v-if="long"
      class="cfg-muted"
    >
      {{ t('dojo.article.video.long', { length: long }) }}
    </p>
    <p
      v-if="failure === undefined"
      class="cfg-muted"
    >
      {{ t('dojo.article.video.keepOpen') }}
    </p>
  </section>
</template>

<style scoped>
.upload {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  padding: var(--space-3) var(--space-4);
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
  scroll-margin-block-end: 6rem;
}

.upload p {
  margin: 0;
}

.upload__progress {
  display: grid;
  gap: var(--space-1);
}

.upload__progress progress {
  inline-size: 100%;
}

.upload__step {
  display: flex;
  gap: var(--space-3);
  justify-content: space-between;
  font-weight: 600;
}

.upload__foot {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-3);
  align-items: end;
}

.upload__title {
  flex: 1 1 14rem;
  min-width: 0;
}
</style>
