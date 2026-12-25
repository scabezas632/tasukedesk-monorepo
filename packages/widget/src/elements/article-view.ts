import type { ArticleBlock, ArticleCallout, ArticleCalloutKind, ArticleTable, ArticleVideoLength, OfferedArticle } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import type { ArticleReader, OpenArticle } from './article-reader.js';
import { articleVideoStyles, renderArticleVideo } from './article-video.js';
import type { MessageKey } from '../i18n/messages.js';
import { bulb, chevron, info, warning } from './icons.js';
import { inlines, renderMarkdown } from './message-body.js';
import type { BodyFiles } from './message-body.js';
import { renderState } from './state-view.js';
import type { StateView } from './state-view.js';
import type { TasukeElement } from './tasuke-element.js';

export const articleStyles = css`
  ${articleVideoStyles}
  .card.articles {
    display: grid;
    gap: var(--_space-1);
    padding: var(--_space-4) var(--_space-2) var(--_space-2);
  }
  .articles h3 {
    padding-inline: var(--_space-2);
    font-size: 0.875rem;
  }
  .articles :is(ul, ol) {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .articles li + li {
    border-top: 1px solid var(--_line);
  }
  .article-button {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    column-gap: var(--_space-2);
    width: 100%;
    min-height: var(--_tap);
    padding: var(--_space-2);
    border: 0;
    border-radius: var(--_radius-sm);
    background: none;
    text-align: start;
    cursor: pointer;
  }
  .article-button:hover {
    background: var(--_hover);
  }
  .article-title {
    color: var(--_accent);
    font-weight: 700;
    overflow-wrap: anywhere;
  }
  .article-button[aria-disabled='true'] {
    background: none;
    cursor: progress;
  }
  .article-button[aria-disabled='true'] .article-title {
    color: var(--_muted);
  }
  /* Two lines say what an article is about; the rest is read inside. */
  .article-summary {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    grid-column: 1;
    overflow: hidden;
    color: var(--_muted);
    font-size: 0.8125rem;
    overflow-wrap: anywhere;
  }
  .articles-note {
    padding: var(--_space-1) var(--_space-2);
    color: var(--_muted);
    font-size: 0.8125rem;
  }
  /* Beside the title, the summary and what may be said under them. */
  .article-button > svg {
    grid-column: 2;
    grid-row: 1 / span 3;
    color: var(--_edge);
  }
  .article-view {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: var(--_space-4);
    padding: var(--_space-4);
  }
  .article-view > .quiet {
    align-self: start;
    margin-inline-start: calc(-1 * var(--_space-2));
  }
  .article-view > .card {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--_space-4);
    padding: var(--_space-4);
  }
  .article-view h2 {
    font-size: 1.1875rem;
    overflow-wrap: anywhere;
  }
  .article-body {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--_space-3);
    max-width: 70ch;
    overflow-wrap: anywhere;
  }
  .article-body .plain {
    white-space: pre-wrap;
  }
  /* An image explains a step: as wide as the article, never taller than a panel shows. */
  .article-body .inline-image {
    display: block;
    max-block-size: 24rem;
  }
  /* A table wider than the panel moves inside its own frame, by keyboard too. */
  .article-table {
    overflow-x: auto;
    border: 1px solid var(--_line);
    border-radius: var(--_radius-sm);
  }
  .article-table table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.875rem;
    overflow-wrap: break-word; /* a column is as wide as its longest word: the frame moves, words are not cut */
  }
  .article-table th,
  .article-table td {
    min-width: 6rem;
    padding: var(--_space-2) var(--_space-3);
    text-align: start;
    vertical-align: top;
  }
  .article-table th {
    background: var(--_sunken);
    font-weight: 700;
  }
  .article-table tbody tr {
    border-top: 1px solid var(--_line);
  }
  .article-callout {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--_space-1);
    padding: var(--_space-3);
    border-radius: var(--_radius-control);
    background: var(--_sunken);
  }
  .callout-mark {
    display: flex;
    align-items: center;
    gap: var(--_space-2);
    font-size: 0.875rem;
    font-weight: 700;
  }
  .callout-mark svg {
    flex: none;
    width: 1.125rem;
    height: 1.125rem;
  }
  .question {
    margin-top: auto;
  }
  .question h3 {
    font-size: 0.875rem;
  }
  .question-actions {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(8rem, 100%), 1fr));
    gap: var(--_space-2);
  }
`;

/** What pressing an article does, and the row pressed; nothing while `locked` (the request is being sent). */
export interface ArticleListOptions<T extends OfferedArticle> {
  readonly locked?: boolean;
  readonly open: (article: T, row: Element) => void;
  /** Said of an article under its summary. */
  readonly mark?: (article: T) => TemplateResult | typeof nothing;
  /** Drawn before its title, in a list whose order matters. */
  readonly step?: (article: T, index: number) => TemplateResult;
  /** What comes after them, in the same list. */
  readonly last?: TemplateResult | typeof nothing;
}

/** Articles to choose from: the title is what is pressed, one or two lines say what each is about. Part `article-button`. */
export function renderArticleList<T extends OfferedArticle>(items: readonly T[], { locked = false, open, mark, step, last = nothing }: ArticleListOptions<T>): TemplateResult {
  const rows = items.map(
      (article, index) =>
        html`<li>
          <button
            type="button"
            class="article-button"
            part="article-button"
            data-article=${article.id}
            lang=${article.language}
            aria-disabled=${locked ? 'true' : 'false'}
            @click=${(event: Event) => (locked ? undefined : open(article, event.currentTarget as Element))}
          >
            ${step?.(article, index) ?? nothing} <span class="article-title">${article.title}</span> <span class="article-summary">${article.summary}</span> ${mark?.(article) ?? nothing}${chevron('')}
          </button>
        </li>`,
  );
  return step === undefined ? html`<ul>${rows}${last}</ul>` : html`<ol>${rows}${last}</ol>`;
}

/**
 * The articles offered for the request. Under them, who sees what is opened (ADR-0170 §10), said before anything is. Parts `articles`, `article-button` and
 * `articles-note`.
 */
export function renderArticles(element: TasukeElement, items: readonly OfferedArticle[], options: ArticleListOptions<OfferedArticle>): TemplateResult {
  return html`<section class="card articles" part="articles" aria-labelledby="articles-title">
    <h3 id="articles-title">${element.t('articles.title')}</h3>
    ${renderArticleList(items, options)}
    <p class="articles-note" part="articles-note">${element.t('articles.note')}</p>
  </section>`;
}

/** What the reader of an article does next. */
export interface ArticleActions {
  /** «Sí» or «No, continuar». */
  readonly answer: (resolved: boolean) => void;
  /** Back to the form without an answer. */
  readonly back: () => void;
}

/**
 * The open article, in place of the form, and at the end «¿Resolvió tu consulta?». Neither answer weighs more than the other. In the launcher's panel its header has the way
 * back, so the article has none of its own. Parts: `article-back`, those of `renderArticleCard`, `article-question`, `article-resolved`, `article-continue`.
 */
export function renderArticle(element: TasukeElement, reader: ArticleReader, inPanel: boolean, actions: ArticleActions): TemplateResult | typeof nothing {
  const article = reader.open;
  if (article === undefined) return nothing;
  return html`<div class="article-view">
    ${inPanel ? nothing : html`<button type="button" class="quiet" part="article-back" @click=${actions.back}>${element.t('articles.back')}</button>`}
    ${renderArticleCard(element, reader, article)}
    ${article.body.kind === 'ready'
      ? html`<section class="card question" part="article-question" aria-labelledby="question-title">
          <h3 id="question-title">${element.t('articles.question')}</h3>
          <div class="question-actions">
            <button type="button" class="secondary" part="article-resolved" @click=${() => actions.answer(true)}>${element.t('articles.yes')}</button>
            <button type="button" class="secondary" part="article-continue" @click=${() => actions.answer(false)}>${element.t('articles.no')}</button>
          </div>
        </section>`
      : nothing}
  </div>`;
}

/** An article: its title, once known, and its words, or why they are not here. Parts `article`, `article-body`, `article-table`, `article-callout` and those of its videos (`article-video.ts`). */
export function renderArticleCard(element: TasukeElement, reader: ArticleReader, { title, language, body }: OpenArticle): TemplateResult {
  const named = title !== undefined;
  return html`<article class="card" part="article" lang=${language ?? nothing} aria-labelledby=${named ? 'article-title' : nothing} aria-label=${named ? nothing : element.t('articles.view')}>
    ${named ? html`<h2 id="article-title" tabindex="-1">${title}</h2>` : nothing}
    ${body.kind === 'ready'
      ? html`<div class="article-body markdown" part="article-body">
          ${body.document === undefined ? html`<p class="plain">${body.text}</p>` : body.document.blocks.map((block) => renderBlock(element, reader, block, body.videos))}
        </div>`
      : html`<div lang=${element.language}>${renderState(element, body.kind === 'loading' ? body : errorOf(body.reason, reader))}</div>`}
  </article>`;
}

/** An article that is not there would not be there again. */
const errorOf = (reason: MessageKey, reader: ArticleReader): StateView =>
  reason === 'errors.ARTICLE_NOT_FOUND' ? { kind: 'error', textKey: reason, pose: 'searching' } : { kind: 'error', textKey: reason, retry: () => reader.retry() };

/** An article names images only, never files (`FILE_NOT_ALLOWED`). */
const filesOf = (element: TasukeElement, reader: ArticleReader): BodyFiles => ({
  imageSource: (imageId) => reader.images.get(imageId),
  canDownload: () => false,
  download: () => undefined,
  failure: () => undefined,
  imageLabel: (alt) => element.t('thread.image', { alt }),
});

function renderBlock(element: TasukeElement, reader: ArticleReader, block: ArticleBlock, lengths: readonly ArticleVideoLength[]): TemplateResult | typeof nothing {
  const files = filesOf(element, reader);
  if (block.type === 'video') {
    const video = reader.videos.get(block);
    return video === undefined ? nothing : renderArticleVideo(element, block.title, video, lengths.find(({ id }) => id === block.videoId)?.duration);
  }
  if (block.type === 'table') return renderTable(element, block, files);
  if (block.type === 'callout') return renderCallout(element, block, files);
  return renderMarkdown({ blocks: [block] }, files, 3);
}

function renderTable(element: TasukeElement, table: ArticleTable, files: BodyFiles): TemplateResult {
  return html`<div class="article-table" part="article-table" role="group" tabindex="0" lang=${element.language} aria-label=${element.t('articles.table')}>
    <table>
      <thead>
        <tr>
          ${table.header.map((cell) => html`<th scope="col">${inlines(cell, files)}</th>`)}
        </tr>
      </thead>
      <tbody>
        ${table.rows.map((row) => html`<tr>${row.map((cell) => html`<td>${inlines(cell, files)}</td>`)}</tr>`)}
      </tbody>
    </table>
  </div>`;
}

const CALLOUT_ICON: Readonly<Record<ArticleCalloutKind, (className: string) => TemplateResult>> = { NOTE: info, TIP: bulb, WARNING: warning };

function renderCallout(element: TasukeElement, callout: ArticleCallout, files: BodyFiles): TemplateResult {
  return html`<div class="article-callout" part="article-callout" role="note">
    <p class="callout-mark" lang=${element.language}>${CALLOUT_ICON[callout.kind]('')}<span>${element.t(`articles.callout.${callout.kind}`)}</span></p>
    ${renderMarkdown({ blocks: callout.children }, files, 3)}
  </div>`;
}
