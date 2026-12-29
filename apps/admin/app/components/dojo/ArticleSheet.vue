<script setup lang="ts">
/**
 * DESIGN.md, «An editor of Dojo»: the paper an article is written and read on, and the one look of its words: a paragraph, a heading, a list, a table and a callout measure the same while
 * they are written and while they are read. The paper is the editor's own (`.rich__sheet`) or a `.paper` of whoever only reads.
 */
</script>

<template>
  <div class="sheet">
    <slot />
  </div>
</template>

<style scoped>
.sheet {
  min-width: 0;
}

.sheet :deep(.rich__sheet),
.sheet :deep(.paper) {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-2);
  align-content: start;
  inline-size: 100%;
  max-inline-size: 47.5rem;
  min-width: 0;
  margin-inline: auto;
  padding: var(--sheet-block) var(--sheet-inline);
  background: var(--color-surface);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-raised);

  --sheet-block: var(--space-6);
  --sheet-inline: clamp(var(--space-4), 7cqi, 3.5rem);
  --field-inset: calc(var(--space-1) + 1px); /* the padding and the line of a `SheetField` */
}

/* ADR-0181: the video of an article goes between its summary and its text, from edge to edge of the paper; so does the card it is changed in, with what the video has under it. */
.sheet :deep(.paper__video),
.sheet :deep(.paper__place > .card:not(.card--strip)) {
  inline-size: auto;
  max-inline-size: none;
  margin-inline: calc(-1 * var(--sheet-inline));
}

.sheet :deep(.paper__place > .card) {
  margin-block-end: var(--space-3);
  border-radius: 0;
  box-shadow: none;
}

.sheet :deep(.paper__place > .card:not(.card--strip)) {
  border-block-end: 1px solid var(--color-line);
}

.sheet :deep(.paper__place > .card--strip) {
  border-radius: var(--radius-md);
}

/* The title and the line under it take the room of the fields they are written in, so nothing moves from one view to the other. */
.sheet :deep(.paper .paper__title) {
  min-height: var(--tap);
  margin: 0;
  padding-block: var(--field-inset);
  font-family: var(--font-title);
  font-size: var(--text-xl);
  font-weight: 800;
  line-height: var(--leading-tight);
  text-wrap: wrap;
  overflow-wrap: anywhere;
}

.sheet :deep(.article__summary) {
  min-height: calc(var(--tap) + var(--space-2) + 1px);
  margin-block-end: var(--space-1);
  padding-block: var(--field-inset) calc(var(--field-inset) + var(--space-2));
  line-height: var(--leading-body);
  border-block-end: 1px solid var(--color-line);
}

.sheet :deep(.paper__line) {
  inline-size: 100%;
  margin: 0 0 var(--space-2);
  border: 0;
  border-block-start: 1px solid var(--color-line);
}

.sheet :deep(.article) {
  gap: var(--space-3);
  max-inline-size: none;
  line-height: 1.6;
}

.sheet :deep(.rich__field),
.sheet :deep(.rich__placeholder),
.sheet :deep(.markdown) {
  max-inline-size: none;
  font-size: var(--text-md);
  line-height: 1.6;
}

.sheet :deep(.rich__field > * + *),
.sheet :deep(.markdown > * + *) {
  margin-block-start: var(--space-3);
}

.sheet :deep(.markdown) {
  display: block;
}

.sheet :deep(.article-table .markdown) {
  font-size: inherit;
}

.sheet :deep(.rich__field :is(h1, h2, h3)),
.sheet :deep(.markdown .markdown__heading) {
  font-family: var(--font-title);
  font-size: var(--text-lg);
  font-weight: 800;
  line-height: var(--leading-tight);
}

.sheet :deep(.rich__field .rich__image),
.sheet :deep(.article .markdown__image) {
  max-inline-size: 100%;
  max-block-size: 24rem;
}
</style>
