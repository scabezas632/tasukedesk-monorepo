<script setup lang="ts">
import { computed, ref } from 'vue';
import { ARTICLE_CALLOUT_KINDS, MAX_ARTICLE_TABLE_COLUMNS } from '@tasuke/sdk';
import type { ArticleCalloutKind } from '@tasuke/sdk';
import type { Editor, JSONContent } from '@tiptap/core';
import { articleCallout, articleExtensions, canWidenArticleTable, changeArticleTable, inArticleTable, insertArticleTable, toggleArticleCallout } from '../../utils/article-extensions';
import type { ArticleTableAction } from '../../utils/article-extensions';
import { CALLOUT_ICON } from '../../utils/article-marks';
import { articleMarkdown, pastedHtmlForArticle } from '../../utils/article-text';
import { ARTICLE_IMAGE_TYPES, MAX_ARTICLE_TEXT, articleImageUrl } from '../../utils/articles';
import type { ArticleActions } from '../../utils/articles';
import { problemMessageKey } from '../../utils/problem';
import type { RichTextState, UploadedFile } from '../../utils/rich-text';
import type { RichTextDialect, RichTextTool } from '../../utils/rich-text-dialect';
import RichTextEditor from '../editor/RichTextEditor.vue';
import UiNotice from '../ui/UiNotice.vue';
import type { IconName } from '../ui/icons';

/**
 * ADR-0170 §1: the field where the text of an article is written: the panel's visual editor with tables, callouts and images of the product. An image goes up as it is put in the text, and
 * its words are asked for right there; one the API refuses is said under the field, and nothing of the text is lost.
 */
const props = defineProps<{
  productId: string;
  labelledby: string;
  describedby?: string | undefined;
  invalid?: boolean;
  /** What the field starts with, read once when it is made. */
  content: JSONContent;
  actions: Pick<ArticleActions, 'uploadImage'>;
}>();
const emit = defineEmits<{ change: [state: RichTextState] }>();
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

const dialect: RichTextDialect = {
  extensions: (options) => articleExtensions(options, (kind) => t(`dojo.article.callout.${kind}`)),
  write: articleMarkdown,
  pastedHtml: pastedHtmlForArticle,
  tools: (editor) => ({ primary: [tableTool(editor)], extra: ARTICLE_CALLOUT_KINDS.map((kind) => calloutTool(editor, kind)) }),
  imageTypes: ARTICLE_IMAGE_TYPES,
  overLimit: (max) => t('dojo.article.textOver', { max }),
  remoteImagesDropped: (count) => t('dojo.article.remoteImages', { count }, count),
};
const imageSource = (imageId: string): string => articleImageUrl(props.productId, imageId);
const uploading = computed(() => (uploads.value === 0 ? '' : t('dojo.article.uploading', { count: n(uploads.value) }, uploads.value)));
</script>

<template>
  <div class="text">
    <RichTextEditor
      :labelledby="labelledby"
      :describedby="describedby"
      :invalid="invalid"
      :max="MAX_ARTICLE_TEXT"
      :content="content"
      :dialect="dialect"
      :image-source="imageSource"
      :known-attachment="() => true"
      :upload="upload"
      @change="emit('change', $event)"
    />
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
      data-part="article-image-error"
    >
      {{ failure }}
    </UiNotice>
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

/* An article is longer than a message: its field takes most of the screen and then scrolls, with its bar in sight. An image shows whole. */
.text :deep(.rich__field) {
  min-height: 14rem;
  max-height: 65dvh;
}

.text :deep(.rich__image) {
  max-inline-size: 100%;
  max-block-size: 24rem;
}

.text :deep(.selectedCell) {
  background: var(--color-selected);
}
</style>
