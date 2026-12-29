<script setup lang="ts">
import { computed } from 'vue';
import { parseArticleMarkdown } from '@tasuke/sdk';
import type { ArticleCallout, ArticleContent, ArticleTable, MarkdownBlock } from '@tasuke/sdk';
import { CALLOUT_ICON } from '../../utils/article-marks';
import { articleImageUrl } from '../../utils/articles';
import MessageMarkdown from '../tickets/MessageMarkdown.vue';
import UiIcon from '../ui/UiIcon.vue';
import ArticleImage from './ArticleImage.vue';

/**
 * ADR-0170 §1: an article as it is read: its summary, its video (the slot, ADR-0181), then its text with its tables, callouts and images. The title is the caller's, which knows the outline it sits in; `level` is
 * the one the headings of the text start at. The words are drawn as those of a message are, so no HTML is ever read.
 */
const props = withDefaults(defineProps<{ content: Pick<ArticleContent, 'summary' | 'text' | 'language'>; productId: string; level?: 2 | 3 | 4 }>(), { level: 2 });
const { t } = useI18n();

type Part = { readonly type: 'text'; readonly blocks: readonly MarkdownBlock[] } | ArticleTable | ArticleCallout;
/** The text in its order, the blocks of a message that follow each other together; nothing when it does not parse, which the API never lets in. */
const parts = computed((): Part[] | undefined => {
  const parsed = parseArticleMarkdown(props.content.text);
  if (!parsed.ok) return undefined;
  const all: Part[] = [];
  for (const block of parsed.document.blocks) {
    const last = all[all.length - 1];
    if (block.type === 'table' || block.type === 'callout') all.push(block);
    else if (last?.type === 'text') all[all.length - 1] = { type: 'text', blocks: [...last.blocks, block] };
    else all.push({ type: 'text', blocks: [block] });
  }
  return all;
});
const imageSource = (imageId: string): string => articleImageUrl(props.productId, imageId);
</script>

<template>
  <article
    class="article"
    :lang="content.language"
    data-part="article-body"
  >
    <p
      v-if="content.summary"
      class="article__summary"
      data-part="article-summary"
    >
      {{ content.summary }}
    </p>
    <slot />
    <MessageMarkdown
      v-if="parts === undefined"
      :body="content.text"
      :image-source="imageSource"
      :image="ArticleImage"
      :heading-level="level"
    />
    <template
      v-for="(part, index) in parts ?? []"
      :key="index"
    >
      <MessageMarkdown
        v-if="part.type === 'text'"
        :blocks="part.blocks"
        :image-source="imageSource"
        :image="ArticleImage"
        :heading-level="level"
      />
      <div
        v-else-if="part.type === 'table'"
        class="article-table"
        role="group"
        tabindex="0"
        :aria-label="t('dojo.article.table.insert')"
        data-part="article-table"
      >
        <table>
          <thead>
            <tr class="article-table__header">
              <th
                v-for="(cell, column) in part.header"
                :key="column"
                scope="col"
              >
                <MessageMarkdown
                  :blocks="[{ type: 'paragraph', children: cell }]"
                  :image-source="imageSource"
                  :image="ArticleImage"
                />
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="(row, line) in part.rows"
              :key="line"
            >
              <td
                v-for="(cell, column) in row"
                :key="column"
              >
                <MessageMarkdown
                  :blocks="[{ type: 'paragraph', children: cell }]"
                  :image-source="imageSource"
                  :image="ArticleImage"
                />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div
        v-else
        class="article-callout"
        :class="`article-callout--${part.kind.toLowerCase()}`"
        role="note"
        data-part="article-callout"
      >
        <p class="article-callout__mark">
          <UiIcon
            :name="CALLOUT_ICON[part.kind]"
            :size="18"
          />
          <span>{{ t(`dojo.article.callout.${part.kind}`) }}</span>
        </p>
        <MessageMarkdown
          :blocks="part.children"
          :image-source="imageSource"
          :image="ArticleImage"
          :heading-level="level"
        />
      </div>
    </template>
  </article>
</template>

<style scoped>
.article {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-4);
  min-width: 0;
  max-inline-size: 70ch;
}

.article__summary {
  margin: 0;
  font-size: var(--text-md);
  color: var(--color-ink-muted);
  overflow-wrap: anywhere;
}

/* An image of an article explains a step: as wide as the column, never taller than a screen shows. */
.article :deep(.markdown__image) {
  max-inline-size: 100%;
  max-block-size: 32rem;
}
</style>
