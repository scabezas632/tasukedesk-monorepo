<script setup lang="ts">
import type { ArticleContent } from '@tasuke/sdk';
import MessageMarkdown from '../tickets/MessageMarkdown.vue';

/** ADR-0170 §1: an article as it is read: its summary, then its text. The title is the caller's, which knows the outline it sits in; `level` is the one the headings of the text start at. */
withDefaults(defineProps<{ content: ArticleContent; level?: 2 | 3 | 4 }>(), { level: 2 });
const noImage = (): undefined => undefined;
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
    <MessageMarkdown
      :body="content.text"
      :image-source="noImage"
      :heading-level="level"
    />
  </article>
</template>

<style scoped>
.article {
  display: grid;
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
</style>
