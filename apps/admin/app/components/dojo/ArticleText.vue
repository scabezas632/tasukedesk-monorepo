<script setup lang="ts">
import { computed, ref, shallowReactive, useTemplateRef, watch } from 'vue';
import { ARTICLE_CALLOUT_KINDS, MAX_ARTICLE_TABLE_COLUMNS } from '@tasuke/sdk';
import type { ArticleCalloutKind } from '@tasuke/sdk';
import type { Editor, JSONContent } from '@tiptap/core';
import {
  articleCallout,
  articleExtensions,
  articleVideos,
  canWidenArticleTable,
  changeArticleTable,
  hasVideoPlace,
  holdVideoPlace,
  inArticleTable,
  insertArticleTable,
  insertArticleVideo,
  releaseVideoPlace,
  toggleArticleCallout,
} from '../../utils/article-extensions';
import type { ArticleTableAction, VideoInText } from '../../utils/article-extensions';
import { CALLOUT_ICON } from '../../utils/article-marks';
import { articleMarkdown, pastedHtmlForArticle } from '../../utils/article-text';
import { MAX_ARTICLE_VIDEOS, isVideoFile } from '../../utils/article-videos';
import { ARTICLE_IMAGE_TYPES, MAX_ARTICLE_TEXT, articleImageUrl } from '../../utils/articles';
import type { ArticleActions } from '../../utils/articles';
import { problemMessageKey } from '../../utils/problem';
import type { RichTextState, UploadedFile } from '../../utils/rich-text';
import type { RichTextDialect, RichTextTool } from '../../utils/rich-text-dialect';
import RichTextEditor from '../editor/RichTextEditor.vue';
import UiNotice from '../ui/UiNotice.vue';
import type { IconName } from '../ui/icons';
import ArticleVideoBlock from './ArticleVideoBlock.vue';

/**
 * ADR-0170 §1: the field where the text of an article is written: the panel's visual editor with tables, callouts, images and videos of the product. An image goes up as it is put in the
 * text, and its words are asked for right there; one the API refuses is said under the field, and nothing of the text is lost.
 *
 * The field is a sheet: what goes above the text (`heading`) and under it (`foot`) is on it too.
 *
 * A video takes minutes to get here, so the field only hands over its file (`video`) and keeps its place in the text, which a line shows; whoever brings it puts it there (`insertVideo`), or
 * gives it up (`videoPending` ends). One at a time, and only where the installation keeps them (`videos`).
 */
const props = defineProps<{
  productId: string;
  labelledby: string;
  describedby?: string | undefined;
  invalid?: boolean;
  /** What the field starts with, read once when it is made. */
  content: JSONContent;
  actions: Pick<ArticleActions, 'uploadImage'>;
  videos?: boolean;
  /** A video is on its way. */
  videoPending?: boolean;
}>();
const emit = defineEmits<{ change: [state: RichTextState]; video: [file: File] }>();
const { t, te, n } = useI18n();

const uploads = ref(0);
const failure = ref<string>();
async function upload(file: File): Promise<UploadedFile | undefined> {
  failure.value = undefined;
  uploads.value += 1;
  const outcome = await props.actions.uploadImage(props.productId, file).finally(() => (uploads.value -= 1));
  if (outcome.ok) return { id: outcome.id, name: file.name, contentType: file.type };
  failure.value = t(problemMessageKey(outcome.code, (key) => te(key)));
  return undefined;
}

const field = useTemplateRef<{ editor: Editor | undefined }>('field');
const picker = useTemplateRef<HTMLInputElement>('picker');
/** The videos of the text, each drawn in the element the editor gives it. */
const drawn = shallowReactive(new Map<HTMLElement, { readonly key: number; readonly video: VideoInText }>());
let elements = 0;
function drawVideo(element: HTMLElement, video: VideoInText | undefined): void {
  if (video === undefined) drawn.delete(element);
  else drawn.set(element, { key: drawn.get(element)?.key ?? (elements += 1), video });
}
function noVideo(editor: Editor): string | undefined {
  if (props.videoPending || hasVideoPlace(editor)) return t('dojo.article.video.one');
  return articleVideos(editor) < MAX_ARTICLE_VIDEOS ? undefined : t('dojo.article.video.most', { max: MAX_ARTICLE_VIDEOS });
}
function bring(file: File, at?: number): void {
  const editor = field.value?.editor;
  if (editor === undefined) return;
  failure.value = noVideo(editor);
  if (failure.value !== undefined) return;
  holdVideoPlace(editor, at);
  emit('video', file);
}
function choose(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = ''; // the same file again is a choice too
  if (file === undefined) return;
  bring(file);
  field.value?.editor?.commands.focus(undefined, { scrollIntoView: false }); // its tool, which had the focus, waits until this one gets here
}
watch(
  () => props.videoPending,
  () => {
    const editor = field.value?.editor;
    if (!props.videoPending && editor !== undefined && hasVideoPlace(editor)) releaseVideoPlace(editor);
  },
);
function insertVideo(video: { readonly videoId: string; readonly title: string }): boolean {
  const editor = field.value?.editor;
  if (editor === undefined) return false;
  insertArticleVideo(editor, video);
  return true;
}
defineExpose({ insertVideo });
function videoTool(editor: Editor | undefined): RichTextTool {
  const note = editor === undefined ? undefined : noVideo(editor);
  return { key: 'video', label: t('dojo.article.video.tool'), icon: 'video', disabled: note !== undefined, ...(note === undefined ? {} : { note }), run: () => picker.value?.click() };
}

const TABLE_ICON: Readonly<Record<ArticleTableAction, IconName>> = { rowAfter: 'plus', columnAfter: 'plus', deleteRow: 'minus', deleteColumn: 'minus', deleteTable: 'trash' };
function tableTool(editor: Editor | undefined): RichTextTool {
  if (editor === undefined || !inArticleTable(editor))
    return { key: 'table', label: t('dojo.article.table.insert'), icon: 'table', disabled: false, run: () => void (editor !== undefined && insertArticleTable(editor)) };
  const widest = !canWidenArticleTable(editor);
  const menu = (Object.keys(TABLE_ICON) as ArticleTableAction[]).map((action): RichTextTool => {
    const refused = action === 'columnAfter' && widest;
    return {
      key: action,
      label: t(`dojo.article.table.${action}`),
      icon: TABLE_ICON[action],
      disabled: refused,
      ...(refused ? { note: t('dojo.article.table.widest', { max: MAX_ARTICLE_TABLE_COLUMNS }) } : {}),
      run: () => changeArticleTable(editor, action),
    };
  });
  return { key: 'table', label: t('dojo.article.table.change'), icon: 'table', disabled: false, run: () => undefined, menu };
}
const calloutTool = (editor: Editor | undefined, kind: ArticleCalloutKind): RichTextTool => ({
  key: `callout-${kind.toLowerCase()}`,
  label: t(`dojo.article.calloutTool.${kind}`),
  icon: CALLOUT_ICON[kind],
  pressed: editor !== undefined && articleCallout(editor) === kind,
  disabled: editor !== undefined && inArticleTable(editor),
  run: () => void (editor !== undefined && toggleArticleCallout(editor, kind)),
});

/** The kinds of callout under one tool of the sheet's bar. */
const calloutMenu = (editor: Editor | undefined): RichTextTool => ({ key: 'callout', label: t('dojo.article.calloutMenu'), icon: 'lightbulb', disabled: false, run: () => undefined, menu: ARTICLE_CALLOUT_KINDS.map((kind) => calloutTool(editor, kind)) });

const dialect: RichTextDialect = {
  extensions: (options) => articleExtensions(options, { calloutLabel: (kind) => t(`dojo.article.callout.${kind}`), videoPlace: t('dojo.article.video.place'), drawVideo }),
  write: articleMarkdown,
  pastedHtml: pastedHtmlForArticle,
  tools: (editor) => ({ primary: [tableTool(editor), ...(props.videos ? [videoTool(editor)] : [])], extra: ARTICLE_CALLOUT_KINDS.map((kind) => calloutTool(editor, kind)) }),
  sheetTools: (editor) => [...(props.videos ? [videoTool(editor)] : []), tableTool(editor), calloutMenu(editor)],
  imageTypes: ARTICLE_IMAGE_TYPES,
  takeFile: (file, at) => {
    const taken = props.videos && isVideoFile(file);
    if (taken) bring(file, at);
    return taken;
  },
  overLimit: (max) => t('dojo.article.textOver', { max }),
  remoteImagesDropped: (count) => t('dojo.article.remoteImages', { count }, count),
};
const imageSource = (imageId: string): string => articleImageUrl(props.productId, imageId);
const uploading = computed(() => (uploads.value === 0 ? '' : t('dojo.article.uploading', { count: n(uploads.value) }, uploads.value)));
</script>

<template>
  <div class="text">
    <RichTextEditor
      ref="field"
      :labelledby="labelledby"
      :describedby="describedby"
      :invalid="invalid"
      :max="MAX_ARTICLE_TEXT"
      :content="content"
      :dialect="dialect"
      :image-source="imageSource"
      :known-attachment="() => true"
      :upload="upload"
      layout="sheet"
      :placeholder="t('dojo.article.textPlaceholder')"
      @change="emit('change', $event)"
    >
      <template #heading>
        <slot name="heading" />
      </template>
      <template #foot>
        <p
          class="text__uploading"
          role="status"
          data-part="article-image-uploading"
        >
          {{ uploading }}
        </p>
        <UiNotice
          v-if="failure"
          tone="error"
          compact
          data-part="article-file-error"
        >
          {{ failure }}
        </UiNotice>
        <slot name="foot" />
      </template>
    </RichTextEditor>
    <Teleport
      v-for="[element, { key, video }] in drawn"
      :key="key"
      :to="element"
    >
      <ArticleVideoBlock
        :product-id="productId"
        :video="video"
      />
    </Teleport>
    <input
      v-if="videos"
      ref="picker"
      type="file"
      accept="video/*,.mkv"
      hidden
      data-part="article-video-input"
      @change="choose"
    >
  </div>
</template>

<style scoped>
.text {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-1);
  min-width: 0;
}

.text__uploading {
  margin: 0;
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

.text__uploading:empty {
  display: none;
}

.text :deep(.selectedCell) {
  background: var(--color-selected);
}

/* Where the video on its way will go: a line with its word, that moves nothing of what is written but itself. */
.text :deep(.article-video-place) {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  margin: 0;
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

.text :deep(.article-video-place)::before,
.text :deep(.article-video-place)::after {
  flex: 1;
  content: '';
  border-block-start: 2px dashed var(--color-line-strong);
}
</style>
