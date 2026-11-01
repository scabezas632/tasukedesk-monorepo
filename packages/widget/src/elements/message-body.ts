import { html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { attachmentReferencesOf, parseMessageMarkdown } from '@tasuke/sdk';
import type { CustomerTicketViewMessagesItem, MarkdownBlock, MarkdownDocument, MarkdownInline, MarkdownList } from '@tasuke/sdk';

/** What a drawn body needs from its letter: the files of that message only, never another's. */
export interface BodyFiles {
  /** The address of an inline image whose bytes are already here; `undefined` draws its words instead. */
  readonly imageSource: (attachmentId: string) => string | undefined;
  /** True for a file of the message the customer may download; a reference to any other file shows its name as words. */
  readonly canDownload: (attachmentId: string) => boolean;
  readonly download: (attachmentId: string) => void;
  /** The words of a failed download of that file, if one failed. */
  readonly failure: (attachmentId: string) => string | undefined;
  /** The words of an image that is not drawn, such as «[imagen: alt]». */
  readonly imageLabel: (alt: string) => string;
}

/** ADR-0087 §2: a link opens only for `https` and `mailto`. The parser already refuses the rest; the drawing does not trust that. */
export const isAllowedLink = (href: string): boolean => /^(?:https:\/\/[^\s]+|mailto:[^\s]+)$/i.test(href.trim());

const documents = new WeakMap<CustomerTicketViewMessagesItem, MarkdownDocument | null>();

/**
 * The markdown of an agent's MARKDOWN reply, parsed once per message the API answered; `undefined` for a PLAIN message, and for a markdown that does not
 * parse (the API refuses one, so it never should): that letter shows its plain `body`, as before Phase 8d.
 */
export function markdownOf(message: CustomerTicketViewMessagesItem): MarkdownDocument | undefined {
  if (message.bodyFormat !== 'MARKDOWN' || message.markdown === undefined) return undefined;
  let parsed = documents.get(message);
  if (parsed === undefined) {
    const result = parseMessageMarkdown(message.markdown);
    parsed = result.ok ? result.document : null;
    documents.set(message, parsed);
  }
  return parsed ?? undefined;
}

/** The ids of the files a drawn body shows inline: images and named files. */
export function inlineIdsOf(document: MarkdownDocument | undefined): ReadonlySet<string> {
  if (document === undefined) return new Set();
  const { images, files } = attachmentReferencesOf(document);
  return new Set([...images, ...files]);
}

/** The ids of the inline images of a drawn body. */
export const inlineImageIdsOf = (document: MarkdownDocument): readonly string[] => attachmentReferencesOf(document).images;

/**
 * A body in the closed subset of ADR-0087, drawn with Lit templates only: every text is bound as text, so no HTML of the message is ever interpreted. Headings
 * sit below the letter's own `h3` (`#` is an `h4`, as in the panel); a link shows its words and opens in a new tab with no way back to the page.
 */
export function renderMarkdown(document: MarkdownDocument, files: BodyFiles): TemplateResult {
  return html`${document.blocks.map((node) => block(node, files))}`;
}

function block(node: MarkdownBlock, files: BodyFiles): TemplateResult {
  switch (node.type) {
    case 'paragraph':
      return html`<p>${inlines(node.children, files)}</p>`;
    case 'heading':
      if (node.level === 1) return html`<h4>${inlines(node.children, files)}</h4>`;
      if (node.level === 2) return html`<h5>${inlines(node.children, files)}</h5>`;
      return html`<h6>${inlines(node.children, files)}</h6>`;
    case 'list':
      return list(node, files);
    case 'quote':
      return html`<blockquote>${node.children.map((child) => block(child, files))}</blockquote>`;
    case 'codeBlock':
      return html`<pre><code>${node.value}</code></pre>`;
  }
}

function list(node: MarkdownList, files: BodyFiles): TemplateResult {
  const items = node.items.map((item) => html`<li>${inlines(item.children, files)}${item.list === null ? nothing : list(item.list, files)}</li>`);
  return node.ordered ? html`<ol start=${node.start === 1 ? nothing : node.start}>${items}</ol>` : html`<ul>${items}</ul>`;
}

const inlines = (nodes: readonly MarkdownInline[], files: BodyFiles): Array<TemplateResult | string> => nodes.map((node) => inline(node, files));

function inline(node: MarkdownInline, files: BodyFiles): TemplateResult | string {
  switch (node.type) {
    case 'text':
      return node.value;
    case 'break':
      return html`<br />`;
    case 'code':
      return html`<code>${node.value}</code>`;
    case 'strong':
      return html`<strong>${inlines(node.children, files)}</strong>`;
    case 'emphasis':
      return html`<em>${inlines(node.children, files)}</em>`;
    case 'underline':
      return html`<u>${inlines(node.children, files)}</u>`;
    case 'strike':
      return html`<s>${inlines(node.children, files)}</s>`;
    case 'link':
      return isAllowedLink(node.href)
        ? html`<a part="link" href=${node.href} target="_blank" rel="noopener noreferrer">${inlines(node.children, files)}</a>`
        : html`<span>${inlines(node.children, files)}</span>`;
    case 'image': {
      const source = files.imageSource(node.attachmentId);
      return source === undefined
        ? html`<span class="image-label" part="inline-image-label">${files.imageLabel(node.alt)}</span>`
        : html`<img class="inline-image" part="inline-image" src=${source} alt=${node.alt} />`;
    }
    case 'file': {
      if (!files.canDownload(node.attachmentId)) return html`<span class="inline-file absent" part="inline-file">${node.name}</span>`;
      const failure = files.failure(node.attachmentId);
      return html`<button type="button" class="inline-file" part="inline-file" @click=${() => files.download(node.attachmentId)}>${node.name}</button>${
        failure === undefined ? nothing : html` <span class="field-error" part="file-error" role="alert">${failure}</span>`
      }`;
    }
  }
}
