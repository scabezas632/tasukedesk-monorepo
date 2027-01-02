<script setup lang="ts">
import { parseMessageMarkdown } from '@tasuke/sdk';
import type { MarkdownBlock, MarkdownInline, MarkdownList } from '@tasuke/sdk';
import { Fragment, computed, h, reactive, shallowRef } from 'vue';
import type { Component, VNode, VNodeArrayChildren } from 'vue';
import { downloadAttachment } from '../../utils/attachments';
import { problemMessageKey } from '../../utils/problem';
import { MESSAGE_LINK_REL, linkedParts, outboundHref, webAddressOf } from '../../utils/outbound-links';
import { isAllowedLink } from '../../utils/rich-text';
import UnscannableDownloadDialog from './UnscannableDownloadDialog.vue';

/**
 * A body written in the closed markdown subset (ADR-0087 §8): parsed with the SDK's parser and drawn as Vue nodes, one per element of the subset, so no HTML
 * is ever interpreted. Headings are real headings, below the ticket's own outline (`#` is an `h4`; `headingLevel` where the text sits in another); lists, quotes and code are the elements a screen reader
 * expects; a link shows its words and opens in a new tab with no way back to the panel, through `/redirect` when it leads to another site (ADR-0108 §2), and a bare
 * web address of the text is such a link too (never inside another link, nor in code). An inline image takes its address from `imageSource`, an inline file is
 * a download chip through `fileHref`; without one (a file the message does not carry, or a signature image where the product is not known) the image shows its alt in
 * words and the file its name. A body that does not parse (it never should: the API refuses one) is shown as its plain text.
 */
const props = defineProps<{
  body?: string;
  /** The text already read, in place of `body` (the blocks of an article between its tables). */
  blocks?: readonly MarkdownBlock[];
  /** The preview address of an inline image of this body; `undefined` shows its words instead. */
  imageSource: (attachmentId: string) => string | undefined;
  /** The download address of an inline file; `undefined` shows its name, not a link. */
  fileHref?: (attachmentId: string) => string | undefined;
  /** True for an inline file the antivirus could not look into: it is asked about before its download (ADR-0195 §1). */
  fileUnscannable?: (attachmentId: string) => boolean;
  /** What draws an inline image in place of a plain one, given what that one would have (the images of an article, which may move). */
  image?: Component;
  /** In a signature an image is a logo or a badge: kept to the height of a few lines. */
  compact?: boolean;
  /** The heading `#` becomes: an `h4` unless the text sits in another outline (an article of Dojo). */
  headingLevel?: 2 | 3 | 4;
}>();
const { t, te } = useI18n();

const blocks = computed((): readonly MarkdownBlock[] | undefined => {
  if (props.blocks !== undefined) return props.blocks;
  const parsed = parseMessageMarkdown(props.body ?? '');
  return parsed.ok ? parsed.document.blocks : undefined;
});

const broken = reactive(new Set<string>());
const failures = reactive(new Map<string, string>());

/** The file whose download waits for the reader's answer; its name stays while the question closes. */
const asking = shallowRef({ open: false, href: '', attachmentId: '', name: '' });
const answered = (): void => void (asking.value = { ...asking.value, open: false });
function confirmed(): void {
  const { href, attachmentId, name } = asking.value;
  answered();
  void download(href, attachmentId, name);
}

async function download(href: string, attachmentId: string, name: string): Promise<void> {
  failures.delete(attachmentId);
  const outcome = await downloadAttachment(href, name);
  if (!outcome.ok) failures.set(attachmentId, t(problemMessageKey(outcome.code, (key) => te(key))));
}

const MARK_TAGS = { strong: 'strong', emphasis: 'em', underline: 'u', strike: 's' } as const;

const imageLabel = (alt: string): VNode => h('span', { class: 'markdown__image-label', 'data-part': 'inline-image-label' }, t('tickets.markdown.image', { alt }));

/** ADR-0108 §2: words with their bare web addresses as links, each one as written and without the punctuation that follows it. */
function words(value: string, key: number): VNode | string {
  const parts = linkedParts(value, window.location.origin);
  if (parts.every((part) => part.kind === 'text')) return value;
  return h(
    Fragment,
    { key },
    parts.map((part, index) => (part.kind === 'text' ? part.text : h('a', { key: index, href: part.href, target: '_blank', rel: MESSAGE_LINK_REL, 'data-part': 'message-link' }, part.text))),
  );
}

/** A link of the subset: a web address leaves through the redirect page (a page of the panel directly), a mailto opens the mail program as before, anything else is its words. */
function link(written: string, children: VNodeArrayChildren, key: number): VNode {
  const href = written.trim();
  // The parser takes only https and mailto; a link is drawn only for those, whatever reached this component.
  if (!isAllowedLink(href)) return h('span', { key }, children);
  const address = webAddressOf(href);
  if (address !== undefined) return h('a', { key, href: outboundHref(address, window.location.origin), target: '_blank', rel: MESSAGE_LINK_REL }, children);
  return /^mailto:/i.test(href) ? h('a', { key, href, target: '_blank', rel: 'noopener noreferrer' }, children) : h('span', { key }, children);
}

/** `insideLink`: the words of a link are never links of their own. */
function inline(node: MarkdownInline, key: number, insideLink: boolean): VNode | string {
  switch (node.type) {
    case 'text':
      return insideLink ? node.value : words(node.value, key);
    case 'break':
      return h('br', { key });
    case 'code':
      return h('code', { key, class: 'markdown__code' }, node.value);
    case 'link':
      return link(node.href, inlines(node.children, true), key);
    case 'image': {
      const source = props.imageSource(node.attachmentId);
      if (source === undefined || broken.has(node.attachmentId)) return imageLabel(node.alt);
      return h(props.image ?? 'img', {
        key: `${key}:${node.attachmentId}`, // another image in its place starts anew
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
          : props.fileUnscannable?.(node.attachmentId) === true
            ? h(
                'button', // not a link: one could be opened in another tab, past the question
                {
                  type: 'button',
                  class: 'markdown__file',
                  'aria-haspopup': 'dialog',
                  'data-part': 'inline-file',
                  onClick: () => (asking.value = { open: true, href, attachmentId: node.attachmentId, name: node.name }),
                },
                node.name,
              )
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
      return h(MARK_TAGS[node.type], { key }, inlines(node.children, insideLink));
  }
}

const inlines = (nodes: readonly MarkdownInline[], insideLink = false): VNodeArrayChildren => nodes.map((node, key) => inline(node, key, insideLink));

const list = (node: MarkdownList, key: number): VNode =>
  h(
    node.ordered ? 'ol' : 'ul',
    { key, ...(node.ordered && node.start !== 1 ? { start: node.start } : {}) },
    node.items.map((item, index) => h('li', { key: index }, [...inlines(item.children), ...(item.list === null ? [] : [list(item.list, -1)])])),
  );

const headingTag = (level: 1 | 2 | 3): string => `h${(props.headingLevel ?? 4) + level - 1}`;

function block(node: MarkdownBlock, key: number): VNode {
  switch (node.type) {
    case 'paragraph':
      return h('p', { key }, inlines(node.children));
    case 'heading':
      return h(headingTag(node.level), { key, class: 'markdown__heading' }, inlines(node.children));
    case 'list':
      return list(node, key);
    case 'quote':
      return h('blockquote', { key }, node.children.map(block));
    case 'codeBlock':
      return h('pre', { key, class: 'markdown__pre' }, [h('code', node.value)]);
  }
}

const Body = (): VNode | VNode[] => (blocks.value === undefined ? h('p', { class: 'markdown__plain' }, [words(props.body ?? '', 0)]) : blocks.value.map(block));
</script>

<template>
  <div
    class="markdown"
    data-part="markdown"
  >
    <Body />
    <UnscannableDownloadDialog
      v-if="fileUnscannable !== undefined"
      :open="asking.open"
      :name="asking.name"
      @close="answered"
      @download="confirmed"
    />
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

/* The file that is asked about before its download: a button with the look of the links beside it. */
.markdown :deep(button.markdown__file) {
  font-family: inherit;
  color: var(--color-action-text);
  text-align: start;
  text-decoration: underline;
  text-underline-offset: 0.2em;
  background: none;
  cursor: pointer;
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
