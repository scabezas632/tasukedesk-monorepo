import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { attachmentReferencesOf, isAllowedHref, parseMessageMarkdown } from '@tasuke/sdk';
import type { CustomerTicketViewMessagesItem, MarkdownBlock, MarkdownDocument, MarkdownInline, MarkdownList } from '@tasuke/sdk';

/** What a body of the markdown subset looks like, in a letter and in an article: its container has the class `markdown` and lays its blocks out. */
export const markdownStyles = css`
  .markdown p,
  .markdown li,
  .markdown h3,
  .markdown h4,
  .markdown h5,
  .markdown h6 {
    margin: 0;
    white-space: pre-wrap;
  }
  .markdown h3,
  .markdown h4,
  .markdown h5,
  .markdown h6 {
    font-family: var(--_font-heading);
    font-size: 1rem;
    font-weight: 700;
    line-height: 1.3;
  }
  .markdown ul,
  .markdown ol {
    margin: 0;
    padding-inline-start: var(--_space-5);
  }
  .markdown blockquote {
    display: grid;
    gap: var(--_space-2);
    margin: 0;
    padding-inline-start: var(--_space-3);
    border-inline-start: 3px solid var(--_line);
    color: var(--_muted);
  }
  .markdown code,
  .markdown pre {
    font-family: monospace;
    font-size: 0.875em;
    background: var(--_sunken);
    border-radius: var(--_radius-sm);
  }
  .markdown code {
    padding: 0 var(--_space-1);
  }
  .markdown pre {
    margin: 0;
    padding: var(--_space-2) var(--_space-3);
    overflow-x: auto;
    white-space: pre;
  }
  .markdown pre code {
    padding: 0;
    background: none;
  }
  .markdown a {
    color: var(--_accent);
    text-underline-offset: 2px;
  }
  /* An image in the flow of the words: no wider than the letter. */
  .inline-image {
    display: inline-block;
    max-inline-size: 100%;
    height: auto;
    vertical-align: middle;
    border-radius: var(--_radius-sm);
  }
`;

/** What a drawn body needs from its letter: the files of that message only, never another's. */
export interface BodyFiles {
  /** The address of an inline image whose bytes are already here; `undefined` draws its words instead. */
  readonly imageSource: (attachmentId: string) => string | undefined;
  /** For an image that moves (ADR-0179 §9): the button that pauses it, and its first frame while it is paused. */
  readonly motionOf?: (attachmentId: string) => { readonly still: string | undefined; readonly button: TemplateResult } | undefined;
  /** True for a file of the message the customer may download; a reference to any other file shows its name as words. */
  readonly canDownload: (attachmentId: string) => boolean;
  readonly download: (attachmentId: string) => void;
  /** The words of a failed download of that file, if one failed. */
  readonly failure: (attachmentId: string) => string | undefined;
  /** The words of an image that is not drawn, such as «[imagen: alt]». */
  readonly imageLabel: (alt: string) => string;
}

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
 * sit below the letter's own `h3` (`#` is an `h4`, as in the panel), below the `h2` of an article (`top` 3), or where `top` says of each; a link shows its words and
 * opens in a new tab with no way back to the page.
 */
export function renderMarkdown(document: MarkdownDocument, files: BodyFiles, top: HeadingLevel | ShownHeadings = 4): TemplateResult {
  return html`${document.blocks.map((node) => block(node, files, top))}`;
}

/** The level a `#` is drawn at. */
export type HeadingLevel = 3 | 4;

/** Where one heading is drawn, what it says, and its name when something leads to it. */
export interface ShownHeading {
  readonly level: 3 | 4 | 5;
  readonly text: string;
  readonly id?: string;
}

export type ShownHeadings = ReadonlyMap<MarkdownBlock, ShownHeading>;

function block(node: MarkdownBlock, files: BodyFiles, top: HeadingLevel | ShownHeadings): TemplateResult {
  switch (node.type) {
    case 'paragraph':
      return html`<p>${inlines(node.children, files)}</p>`;
    case 'heading':
      return typeof top === 'number' ? heading(top + node.level - 1, inlines(node.children, files)) : heading(top.get(node)?.level ?? 3, inlines(node.children, files), top.get(node)?.id);
    case 'list':
      return list(node, files);
    case 'quote':
      return html`<blockquote>${node.children.map((child) => block(child, files, top))}</blockquote>`;
    case 'codeBlock':
      return html`<pre><code>${node.value}</code></pre>`;
  }
}

function heading(level: number, content: Array<TemplateResult | string>, id?: string): TemplateResult {
  if (level === 3) return id === undefined ? html`<h3>${content}</h3>` : html`<h3 id=${id} tabindex="-1">${content}</h3>`;
  if (level === 4) return html`<h4>${content}</h4>`;
  if (level === 5) return html`<h5>${content}</h5>`;
  return html`<h6>${content}</h6>`;
}

function list(node: MarkdownList, files: BodyFiles): TemplateResult {
  const items = node.items.map((item) => html`<li>${inlines(item.children, files)}${item.list === null ? nothing : list(item.list, files)}</li>`);
  return node.ordered ? html`<ol start=${node.start === 1 ? nothing : node.start}>${items}</ol>` : html`<ul>${items}</ul>`;
}

export const inlines = (nodes: readonly MarkdownInline[], files: BodyFiles): Array<TemplateResult | string> => nodes.map((node) => inline(node, files));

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
      return isAllowedHref(node.href)
        ? html`<a part="link" href=${node.href} target="_blank" rel="noopener noreferrer">${inlines(node.children, files)}</a>`
        : html`<span>${inlines(node.children, files)}</span>`;
    case 'image': {
      const source = files.imageSource(node.attachmentId);
      if (source === undefined) return html`<span class="image-label" part="inline-image-label">${files.imageLabel(node.alt)}</span>`;
      const image = html`<img class="inline-image" part="inline-image" src=${source} alt=${node.alt} />`;
      const motion = files.motionOf?.(node.attachmentId);
      if (motion === undefined) return image;
      return html`<span class="moving-image">${image}${motion.still === undefined ? nothing : html`<img class="still-image" part="inline-image" src=${motion.still} alt=${node.alt} />`}${motion.button}</span>`;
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
