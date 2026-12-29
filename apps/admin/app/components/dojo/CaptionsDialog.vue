<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue';
import { toWebVtt } from '@tasuke/sdk';
import type { ArticleLanguage, CaptionCue, ShownArticleVideo } from '@tasuke/sdk';
import { MAX_CAPTION_CUE_TEXT } from '../../utils/article-captions';
import type { VideoLanguages } from '../../utils/video-languages';
import { formatVideoLength } from '../../utils/article-videos';
import { saveBlob } from '../../utils/attachments';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';
import ArticleVideo from './ArticleVideo.vue';

/**
 * ADR-0179 §5: the subtitles of a video in one language, line by line beside it: pressing a second takes the video there, and what is corrected is read over the video at once. The text is
 * changed, never the times; a line left without text is not shown. It keeps nothing by itself: `use` says the lines, or `null` when none was corrected, and closing it with some
 * corrected asks first. `video`: the one where they are heard. `automatic`: a service wrote them and nobody has read them yet (§7).
 */
const props = defineProps<{
  productId: string;
  video: ShownArticleVideo;
  title: string;
  language: ArticleLanguage;
  lines: readonly CaptionCue[];
  automatic?: boolean;
  busy: boolean;
  /** Why these lines were not taken. */
  failure?: string | undefined;
}>();
const emit = defineEmits<{ use: [lines: CaptionCue[] | null]; close: [] }>();
const { t } = useI18n();

const written = ref(props.lines.map((line) => ({ ...line })));
const changed = computed(() => written.value.some(({ text }, at) => text !== props.lines[at]?.text));
/** They are the only ones the video has here, read by whoever reads this language. */
const languages = computed((): VideoLanguages => ({ original: props.language, audios: [], captions: [{ language: props.language, id: 'written' }], reads: props.language }));

const player = useTemplateRef<{ correct: (line: number, text: string) => void; seek: (ms: number) => Promise<void> }>('player');
function write(at: number, text: string): void {
  const line = written.value[at];
  if (line === undefined) return;
  line.text = text;
  player.value?.correct(at, text);
}

const now = ref<number>();
/** The line that is read now. */
const current = computed(() => (now.value === undefined ? -1 : written.value.findIndex(({ start, end }) => start <= (now.value ?? 0) && (now.value ?? 0) < end)));
const list = useTemplateRef<HTMLOListElement>('list');
/** The list follows the video, unless the agent is on a line of it. */
watch(current, async (at) => {
  await nextTick();
  if (at >= 0 && list.value?.contains(document.activeElement) !== true) list.value?.children[at]?.scrollIntoView({ block: 'nearest' });
});

const leaving = ref(false);
/** Escape on the question goes back to the lines: only its button loses them. */
function close(): void {
  if (props.busy) return;
  if (changed.value) leaving.value = !leaving.value;
  else emit('close');
}
const use = (): void => emit('use', changed.value ? written.value.map((line) => ({ ...line })) : null);
const download = (): void => saveBlob(new Blob([toWebVtt(written.value.filter(({ text }) => text.trim() !== ''))], { type: 'text/vtt' }), `${t('dojo.article.captions.dialog.fileName')}-${props.language}.vtt`);
const clock = (ms: number): string => formatVideoLength(Math.floor(ms / 1000));
</script>

<template>
  <UiDialog
    open
    sheet
    class="captions"
    :title="t('dojo.article.captions.title', { language: t(`dojo.languages.name.${language}`) })"
    data-part="captions-dialog"
    @close="close"
  >
    <div class="captions__work">
      <div class="captions__video">
        <ArticleVideo
          ref="player"
          class="captions__film"
          :product-id="productId"
          :video="video"
          :title="title"
          :languages="languages"
          :lines="written"
          @time="now = $event"
        />
        <UiNotice
          v-if="automatic"
          class="captions__automatic"
          tone="info"
          compact
          silent
          data-part="captions-automatic"
        >
          {{ t('dojo.article.captions.dialog.automatic') }}
        </UiNotice>
      </div>
      <ol
        ref="list"
        class="captions__lines"
      >
        <li
          v-for="(line, at) in written"
          :key="at"
          class="captions__line"
          :class="{ 'captions__line--now': at === current }"
          :aria-current="at === current ? 'true' : undefined"
          data-part="captions-line"
        >
          <button
            class="captions__at"
            type="button"
            :aria-label="t('dojo.article.captions.dialog.at', { time: clock(line.start) })"
            data-part="captions-at"
            @click="player?.seek(line.start)"
          >
            {{ clock(line.start) }}
          </button>
          <UiInput
            class="captions__text"
            multiline
            hide-label
            :rows="1"
            :label="t('dojo.article.captions.dialog.line', { time: clock(line.start) })"
            :model-value="line.text"
            :maxlength="MAX_CAPTION_CUE_TEXT"
            :hint="line.text.trim() === '' ? t('dojo.article.captions.dialog.empty') : undefined"
            :control-attrs="{ lang: language }"
            @update:model-value="write(at, $event)"
          />
        </li>
      </ol>
    </div>
    <template #footer>
      <UiNotice
        v-if="failure"
        class="captions__failure"
        tone="error"
        compact
        data-part="captions-refused"
      >
        {{ failure }}
      </UiNotice>
      <template v-if="leaving">
        <p
          class="captions__asks"
          role="alert"
        >
          {{ t('dojo.article.captions.dialog.unsaved') }}
        </p>
        <UiButton
          variant="secondary"
          data-part="captions-stay"
          @click="leaving = false"
        >
          {{ t('dojo.article.captions.dialog.stay') }}
        </UiButton>
        <UiButton
          data-part="captions-discard"
          @click="emit('close')"
        >
          {{ t('dojo.article.captions.dialog.discard') }}
        </UiButton>
      </template>
      <template v-else>
        <UiButton
          class="captions__download"
          variant="quiet"
          data-part="captions-download"
          @click="download"
        >
          {{ t('dojo.article.captions.dialog.download') }}
        </UiButton>
        <UiButton
          variant="secondary"
          data-part="captions-cancel"
          :disabled="busy"
          @click="close"
        >
          {{ t('common.cancel') }}
        </UiButton>
        <UiButton
          :busy="busy"
          data-part="captions-use"
          @click="use"
        >
          {{ t('dojo.article.captions.dialog.use') }}
        </UiButton>
      </template>
    </template>
  </UiDialog>
</template>

<style scoped>
.captions__work {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-4);
}

/* The video stays in sight while the lines go by; what is said of them goes with the lines where there is little room. */
.captions__video {
  display: contents;
}

.captions__film {
  position: sticky;
  inset-block-start: 0;
  z-index: 1;
  padding-block: var(--space-3);
  background: var(--color-surface);
}

.captions__automatic {
  order: -1;
  margin-block-start: var(--space-3);
}

.captions__lines {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-1);
  margin: 0;
  padding: 0 0 var(--space-3);
  list-style: none;
}

.captions__line {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: var(--space-2);
  align-items: start;
  padding: var(--space-1);
  border-radius: var(--radius-md);
  scroll-margin-block: calc(56.25vw + var(--space-6)) var(--space-3);
}

.captions__line--now {
  background: var(--color-selected);
}

.captions__at {
  min-inline-size: 4rem;
  min-block-size: var(--tap);
  padding: 0 var(--space-2);
  font: inherit;
  font-size: var(--text-sm);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--color-action-text);
  background: none;
  border: 0;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.captions__at:hover {
  text-decoration: underline;
}

.captions__text :deep(.field__control) {
  field-sizing: content;
  resize: none;
}

.captions__asks {
  flex: 1 1 14rem;
  align-self: center;
  margin: 0;
  font-weight: 600;
}

.captions__failure {
  flex: 1 1 100%;
}

.captions__download {
  margin-inline-end: auto;
}

@media (min-width: 48rem) {
  .captions {
    width: min(75rem, calc(100vw - 2rem));
  }
}

@media (min-width: 64rem) {
  .captions__work {
    grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr);
    gap: var(--space-5);
  }

  .captions__video {
    position: sticky;
    inset-block-start: 0;
    display: block;
    align-self: start;
    padding-block: var(--space-3);
  }

  .captions__film {
    position: static;
    padding-block: 0;
  }

  .captions__lines {
    padding-block-start: var(--space-3);
  }

  .captions__line {
    scroll-margin-block: var(--space-3);
  }
}
</style>
