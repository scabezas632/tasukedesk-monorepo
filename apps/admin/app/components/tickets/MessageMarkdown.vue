<script setup lang="ts">
import { parseMessageMarkdown } from '@tasuke/sdk';
import type { MarkdownBlock, MarkdownInline, MarkdownList } from '@tasuke/sdk';
import { computed, h, reactive } from 'vue';
import type { VNode, VNodeArrayChildren } from 'vue';
import { downloadAttachment } from '../../utils/attachments';
import { problemMessageKey } from '../../utils/problem';
import { isAllowedLink } from '../../utils/rich-text';

/**
 * A body written in the closed markdown subset (ADR-0087 §8): parsed with the SDK's parser and drawn as Vue nodes, one per element of the subset, so no HTML
 * is ever interpreted. Headings are real headings, below the ticket's own outline (`#` is an `h4`); lists, quotes and code are the elements a screen reader
 * expects; a link shows its words and opens in a new tab with no way back to the panel. An inline image takes its address from `imageSource`, an inline file is
 * a download chip through `fileHref`; without one (a file the message does not carry, or a signature image where the product is not known) the image shows its alt in
 * words and the file its name. A body that does not parse (it never should: the API refuses one) is shown as its plain text.
 */
const props = defineProps<{
  body: string;
  /** The preview address of an inline image of this body; `undefined` shows its words instead. */
  imageSource: (attachmentId: string) => string | undefined;
  /** The download address of an inline file; `undefined` shows its name, not a link. */
  fileHref?: (attachmentId: string) => string | undefined;
  /** In a signature an image is a logo or a badge: kept to the height of a few lines. */
  compact?: boolean;
}>();
const { t, te } = useI18n();

const document = computed(() => {
  const parsed = parseMessageMarkdown(props.body);
  return parsed.ok ? parsed.document : undefined;
});

const broken = reactive(new Set<string>());
const failures = reactive(new Map<string, string>());

async function download(href: string, attachmentId: string, name: string): Promise<void> {
  failures.delete(attachmentId);
  const outcome = await downloadAttachment(href, name);
  if (!outcome.ok) failures.set(attachmentId, t(problemMessageKey(outcome.code, (key) => te(key))));
}

const MARK_TAGS = { strong: 'strong', emphasis: 'em', underline: 'u', strike: 's' } as const;

const imageLabel = (alt: string): VNode => h('span', { class: 'markdown__image-label', 'data-part': 'inline-image-label' }, t('tickets.markdown.image', { alt }));

function inline(node: MarkdownInline, key: number): VNode | string {
  switch (node.type) {
    case 'text':
      return node.value;
    case 'break':
      return h('br', { key });
    case 'code':
      return h('code', { key, class: 'markdown__code' }, node.value);
    case 'link':
      // The parser takes only https and mailto; a link is drawn only for those, whatever reached this component.
      return isAllowedLink(node.href) ? h('a', { key, href: node.href, target: '_blank', rel: 'noopener noreferrer' }, inlines(node.children)) : h('span', { key }, inlines(node.children));
    case 'image': {
      const source = props.imageSource(node.attachmentId);
      if (source === undefined || broken.has(node.attachmentId)) return imageLabel(node.alt);
      return h('img', {
        key,
        class: ['markdown__image', { 'markdown__image--compact': props.compact === true }],
        src: source,
        alt: node.alt,
        loading: 'lazy',
        'data-part': 'inline-image',
        onError: () => broken.add(node.attachmentId),
      });
    }
    case 'file': {
      const href = props.fileHref?.(node.attachmentId);
      const failure = failures.get(node.attachmentId);
      const chip =
        href === undefined
          ? h('span', { class: 'markdown__file markdown__file--absent', 'data-part': 'inline-file' }, node.name)
          : h(
              'a',
              {
                class: 'markdown__file',
                href,
                download: node.name,
                'data-part': 'inline-file',
                onClick: (event: MouseEvent) => {
                  event.preventDefault();
                  void download(href, node.attachmentId, node.name);
                },
              },
              node.name,
            );
      return failure === undefined ? h('span', { key }, [chip]) : h('span', { key }, [chip, ' ', h('span', { class: 'markdown__error', role: 'alert' }, failure)]);
    }
    default:
      return h(MARK_TAGS[node.type], { key }, inlines(node.children));
  }
}

const inlines = (nodes: readonly MarkdownInline[]): VNodeArrayChildren => nodes.map(inline);

const list = (node: MarkdownList, key: number): VNode =>
  h(
    node.ordered ? 'ol' : 'ul',
    { key, ...(node.ordered && node.start !== 1 ? { start: node.start } : {}) },
    node.items.map((item, index) => h('li', { key: index }, [...inlines(item.children), ...(item.list === null ? [] : [list(item.list, -1)])])),
  );

const HEADINGS = { 1: 'h4', 2: 'h5', 3: 'h6' } as const;

function block(node: MarkdownBlock, key: number): VNode {
  switch (node.type) {
    case 'paragraph':
      return h('p', { key }, inlines(node.children));
    case 'heading':
      return h(HEADINGS[node.level], { key, class: 'markdown__heading' }, inlines(node.children));
    case 'list':
      return list(node, key);
    case 'quote':
      return h('blockquote', { key }, node.children.map(block));
    case 'codeBlock':
      return h('pre', { key, class: 'markdown__pre' }, [h('code', node.value)]);
  }
}

const Body = (): VNode | VNode[] => (document.value === undefined ? h('p', { class: 'markdown__plain' }, props.body) : document.value.blocks.map(block));
</script>

<template>
  <div
    class="markdown"
    data-part="markdown"
  >
    <Body />
  </div>
</template>

<style scoped>
/* The parts of a message as the subset writes them: paragraphs and lists at the column's measure, headings a step above the text, no wider than the thread. */
.markdown {
  display: grid;
  gap: var(--space-2);
  overflow-wrap: anywhere;
  max-inline-size: 70ch;
}

.markdown :deep(p),
.markdown :deep(li),
.markdown :deep(.markdown__heading) {
  margin: 0;
  white-space: pre-wrap;
}

.markdown :deep(.markdown__heading) {
  font-size: var(--text-md);
  font-weight: 700;
}

.markdown :deep(ul),
.markdown :deep(ol) {
  margin: 0;
  padding-inline-start: var(--space-5);
}

.markdown :deep(blockquote) {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding-inline-start: var(--space-3);
  border-inline-start: 3px solid var(--color-line-strong);
  color: var(--color-ink-muted);
}

.markdown :deep(.markdown__code),
.markdown :deep(.markdown__pre) {
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  background: var(--color-surface-sunken);
  border-radius: var(--radius-sm);
}

.markdown :deep(.markdown__code) {
  padding: 0 var(--space-1);
}

.markdown :deep(.markdown__pre) {
  margin: 0;
  padding: var(--space-2) var(--space-3);
  overflow-x: auto;
  white-space: pre;
}

/* An image in the flow of the words, as in a customer's e-mail: no wider than the column, no taller than a screenshot needs. */
.markdown :deep(.markdown__image) {
  display: inline-block;
  max-inline-size: min(100%, 32rem);
  max-block-size: 20rem;
  vertical-align: middle;
  border-radius: var(--radius-sm);
}

.markdown :deep(.markdown__image--compact) {
  max-block-size: 4rem;
}

.markdown :deep(.markdown__image-label) {
  color: var(--color-ink-muted);
}

/* An inline file: the chip of the message's files, small, in the line. */
.markdown :deep(.markdown__file) {
  display: inline-block;
  padding: 0 var(--space-2);
  font-size: var(--text-sm);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.markdown :deep(.markdown__file--absent) {
  color: var(--color-ink-muted);
  border-style: dashed;
}

.markdown :deep(.markdown__error) {
  font-size: var(--text-xs);
  font-weight: 600;
}
</style>
