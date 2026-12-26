import { ARTICLE_LANGUAGES } from '@tasuke/sdk';
import type { ArticleBlock, ArticleCallout, ArticleCalloutKind, ArticleTable, ArticleVideoLength, OfferedArticle } from '@tasuke/sdk';
import { css, html, nothing, svg } from 'lit';
import type { TemplateResult } from 'lit';
import type { ArticleReader, OpenArticle } from './article-reader.js';
import { articleVideoStyles, renderArticleVideo } from './article-video.js';
import type { MessageKey } from '../i18n/messages.js';
import type { MarkdownInline } from '@tasuke/sdk';
import { book, bulb, chevron, down, info, pencil, up, warning } from './icons.js';
import { inlines, renderMarkdown } from './message-body.js';
import type { BodyFiles } from './message-body.js';
import { askAgain, renderState } from './state-view.js';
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
  .articles ul {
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
  /* Over «Enviar»: one closed row, and in its place the titles. */
  .card.articles.suggested {
    justify-self: stretch;
    gap: 0;
    padding: 0;
    overflow: hidden;
    text-align: start;
  }
  .articles-toggle {
    display: flex;
    align-items: center;
    gap: var(--_space-3);
    width: 100%;
    min-height: calc(var(--_tap) + var(--_space-1));
    padding: var(--_space-2) var(--_space-4);
    border: 0;
    background: none;
    font-weight: 700;
    text-align: start;
    cursor: pointer;
  }
  .articles-toggle:hover,
  .suggested .article-button:hover {
    background: var(--_hover);
  }
  .articles-toggle > span {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .articles-toggle > svg {
    flex: none;
    color: var(--_muted);
  }
  .articles-toggle > .book {
    color: var(--_accent);
  }
  /* The list never leaves the form without room: past about 40 % of the panel it scrolls inside. */
  .suggested-list {
    max-block-size: min(40dvh, calc(var(--_panel-height, 40rem) * 0.4));
    overflow-y: auto;
    overscroll-behavior: contain;
    border-top: 1px solid var(--_line);
  }
  .suggested .article-button {
    padding-inline: var(--_space-4);
    border-radius: 0;
  }
  .suggested .article-button:focus-visible,
  .articles-toggle:focus-visible {
    outline-offset: -3px;
  }
  :is(.suggested, .also) .article-summary {
    display: none;
  }
  .suggested .articles-note {
    padding: var(--_space-2) var(--_space-4);
    border-top: 1px solid var(--_line);
  }
  /* The open article over the request: what was written, the article on a sheet, and the question. */
  .article-view.over-form {
    gap: 0;
    padding: 0;
  }
  .still-here {
    display: flex;
    align-items: center;
    gap: var(--_space-2);
    min-height: var(--_tap);
    min-width: 0;
    padding: var(--_space-2) var(--_space-4);
    border: 0;
    background: var(--_ground);
    color: var(--_muted);
    font-size: 0.8125rem;
    text-align: start;
    cursor: pointer;
  }
  .still-here:hover {
    color: var(--_ink);
  }
  .still-here > svg {
    flex: none;
    width: 1rem;
    height: 1rem;
  }
  .still-here > .still-here-text {
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .article-view.over-form > .card {
    flex: 1;
    align-content: start;
    border-radius: var(--_radius-card) var(--_radius-card) 0 0;
    box-shadow: var(--_elevation-raised);
  }
  .article-view.over-form > .question {
    display: grid;
    gap: var(--_space-2);
    padding: var(--_space-3) var(--_space-4) var(--_space-4);
    background: var(--_ground);
    box-shadow: 0 -1px 0 var(--_line);
  }
  .over-form .question-actions {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  /* In the launcher the question stays in sight, under the article's end and never over it; what the keyboard reaches is scrolled clear of it. */
  :host([layout='panel']) .article-view.over-form > .question {
    position: sticky;
    bottom: 0;
    z-index: 1;
  }
  :host([layout='panel']) .over-form .article-body :is(a, button, select, [tabindex]) {
    scroll-margin-block-end: 8rem;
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
  .article-languages {
    display: flex;
    flex-wrap: wrap;
    gap: var(--_space-2);
  }
  .article-language {
    display: inline-flex;
    align-items: center;
    gap: var(--_space-2);
    min-height: var(--_tap);
    padding: var(--_space-2) var(--_space-3);
    border: 1px solid var(--_line);
    border-radius: var(--_radius-control);
    background: var(--_card);
    color: var(--_muted);
    font-size: 0.875rem;
    font-weight: 600;
    cursor: pointer;
  }
  .article-language:hover {
    background: var(--_hover);
  }
  .article-language[aria-pressed='true'] {
    border-color: var(--_accent);
    background: var(--_status-tint);
    color: var(--_ink);
    font-weight: 700;
  }
  /* A thin edge keeps the white of a flag apart from a light card. */
  .article-language svg {
    flex: none;
    width: 1.25rem;
    height: 0.875rem;
    border-radius: 2px;
    box-shadow: 0 0 0 1px var(--_line);
  }
  .language-mark {
    justify-self: start;
    color: var(--_muted);
    font-size: 0.8125rem;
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
    container-type: inline-size;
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
  /* Where there is little width a table is read by row: the first cell heads a block, and each other column is «name … value» under it. */
  @container (width < 30rem) {
    .article-table :is(table, tbody, tr, td) {
      display: block;
    }
    .article-table thead {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
    .article-table tbody tr {
      padding: var(--_space-2) var(--_space-3);
    }
    .article-table tbody tr:first-child {
      border-top: 0;
    }
    .article-table td {
      min-width: 0;
      padding: var(--_space-1) 0;
      overflow-wrap: anywhere;
    }
    .article-table td:first-child {
      font-weight: 700;
    }
    .article-table td:not(:first-child) {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      column-gap: var(--_space-3);
    }
    .article-table td:not(:first-child)::before {
      content: attr(data-label);
      content: attr(data-label) / ''; /* the header already names the cell to assistive technology */
      color: var(--_muted);
    }
    .article-table td:not(:first-child) > .cell-value {
      margin-inline-start: auto;
      font-weight: 700;
      text-align: end;
    }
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
}

/** Articles to choose from: the title is what is pressed, one or two lines say what each is about. Part `article-button`. */
export function renderArticleList<T extends OfferedArticle>(items: readonly T[], { locked = false, open, mark }: ArticleListOptions<T>): TemplateResult {
  const rows = items.map(
      (article) =>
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
            <span class="article-title">${article.title}</span> <span class="article-summary">${article.summary}</span> ${mark?.(article) ?? nothing}${chevron('')}
          </button>
        </li>`,
  );
  return html`<ul>${rows}</ul>`;
}

const marked = <T extends OfferedArticle>(element: TasukeElement, options: ArticleListOptions<T>): ArticleListOptions<T> => ({ ...options, mark: ({ language }) => renderLanguageMark(element, language) });

/** How many articles may help, as the row that offers them says it. */
export const articlesFoundText = (element: TasukeElement, count: number): string =>
  count === 1 ? element.t('articles.foundOne') : element.t('articles.foundMany', { count: String(count) });

/** The list offered for the request, and whether the customer opened it. */
export interface SuggestedListOptions extends ArticleListOptions<OfferedArticle> {
  readonly expanded: boolean;
  readonly toggle: () => void;
}

/**
 * The articles offered for the request, in one row that opens their titles in its place. Under them, who sees what is opened (ADR-0170 §10), said before anything is.
 * Parts `articles`, `articles-toggle`, `article-button` and `articles-note`.
 */
export function renderArticles(element: TasukeElement, items: readonly OfferedArticle[], { expanded, toggle, ...options }: SuggestedListOptions): TemplateResult {
  return html`<div class="card articles suggested" part="articles">
    <button type="button" class="articles-toggle" part="articles-toggle" aria-expanded=${expanded ? 'true' : 'false'} aria-controls=${expanded ? 'articles-list' : nothing} @click=${toggle}>
      ${book('book')}<span>${articlesFoundText(element, items.length)}</span>${expanded ? down('') : up('')}
    </button>
    ${expanded
      ? html`<div class="suggested-list" id="articles-list">
          ${renderArticleList(items, marked(element, options))}
          <p class="articles-note" part="articles-note">${element.t('articles.note')}</p>
        </div>`
      : nothing}
  </div>`;
}

/** The other articles offered, after one solved the request. Parts `articles` and `article-button`. */
export function renderOtherArticles(element: TasukeElement, items: readonly OfferedArticle[], options: ArticleListOptions<OfferedArticle>): TemplateResult {
  return html`<section class="card articles also" part="articles" aria-labelledby="articles-title">
    <h3 id="articles-title">${element.t('articles.more')}</h3>
    ${renderArticleList(items, marked(element, options))}
  </section>`;
}

/** What the reader of an article does next. */
export interface ArticleActions {
  /** «Sí» or «No, continuar». */
  readonly answer: (resolved: boolean) => void;
  /** Back to the form without an answer. */
  readonly back: () => void;
}

/** The first line of what the customer wrote, only to be drawn: it is not kept, logged nor put in an event. */
const firstLine = (written: string): string => written.trim().split('\n', 1)[0]?.trim() ?? '';

/**
 * The open article, over the form: a line saying that what was written (`written`) is still there, which goes back without an answer, the article on a sheet, and
 * «¿Resolvió tu consulta?», where neither answer weighs more than the other. Parts: `article-back`, those of `renderArticleCard`, `article-question`,
 * `article-resolved`, `article-continue`.
 */
export function renderArticle(element: TasukeElement, reader: ArticleReader, written: string, actions: ArticleActions): TemplateResult | typeof nothing {
  const article = reader.open;
  if (article === undefined) return nothing;
  const line = firstLine(written);
  return html`<div class="article-view over-form">
    <button type="button" class="still-here" part="article-back" @click=${actions.back}>
      ${pencil('')}<span class="still-here-text">${line === '' ? element.t('articles.stillHere') : element.t('articles.stillHereWith', { text: line })}</span>
      <span class="visually-hidden">${element.t('articles.back')}</span>
    </button>
    ${renderArticleCard(element, reader, article)}
    ${article.body.kind === 'ready'
      ? html`<section class="question" part="article-question" aria-labelledby="question-title">
          <h3 id="question-title">${element.t('articles.question')}</h3>
          <div class="question-actions">
            <button type="button" class="secondary" part="article-resolved" @click=${() => actions.answer(true)}>${element.t('articles.yes')}</button>
            <button type="button" class="secondary" part="article-continue" @click=${() => actions.answer(false)}>${element.t('articles.no')}</button>
          </div>
        </section>`
      : nothing}
  </div>`;
}

/** An article: its title, once known, its versions or its mark, and its words, or why they are not here. Parts `article`, `article-languages`, `article-language`, `article-language-error`, `article-language-mark`, `article-body`, `article-table`, `article-callout` and those of its videos (`article-video.ts`). */
export function renderArticleCard(element: TasukeElement, reader: ArticleReader, { title, language, languages, body }: OpenArticle): TemplateResult {
  const named = title !== undefined;
  return html`<article class="card" part="article" lang=${language ?? nothing} aria-labelledby=${named ? 'article-title' : nothing} aria-label=${named ? nothing : element.t('articles.view')}>
    ${named ? html`<h2 id="article-title" tabindex="-1">${title}</h2>` : nothing}
    ${body.kind === 'ready' ? renderLanguages(element, reader, language, languages) : nothing}
    ${body.kind === 'ready'
      ? html`<div class="article-body markdown" part="article-body">
          ${body.document === undefined ? html`<p class="plain">${body.text}</p>` : body.document.blocks.map((block) => renderBlock(element, reader, block, body.videos))}
        </div>`
      : html`<div lang=${element.language}>${renderState(element, body.kind === 'loading' ? body : errorOf(element, body.reason, reader))}</div>`}
  </article>`;
}

/** «En español» or «En inglés» of what comes in another language than the one the customer reads (ADR-0172 §2). Part `article-language-mark`. */
export function renderLanguageMark(element: TasukeElement, language: string | undefined): TemplateResult | typeof nothing {
  if (language === undefined || language === element.readingLanguage) return nothing;
  return html`<span class="language-mark" part="article-language-mark" lang=${element.language}>${element.t(language === 'en' ? 'articles.inEnglish' : 'articles.inSpanish')}</span>`;
}

/**
 * The versions of the open article (ADR-0172 §3), each with its flag, which is decoration, and its own name; with only one, the mark. Parts `article-languages`,
 * `article-language` and `article-language-error`.
 */
function renderLanguages(element: TasukeElement, reader: ArticleReader, shown: string | undefined, languages: OpenArticle['languages']): TemplateResult | typeof nothing {
  if (languages === undefined || languages.length < 2) return renderLanguageMark(element, shown);
  const { switching, languageError } = reader;
  return html`<div class="article-languages" part="article-languages" role="group" lang=${element.language} aria-label=${element.t('articles.languages')} aria-busy=${switching === undefined ? nothing : 'true'}>
      ${ARTICLE_LANGUAGES.filter(({ language }) => languages.includes(language)).map(
        ({ language, name, flag }) =>
          html`<button type="button" class="article-language" part="article-language" lang=${language} aria-pressed=${language === shown ? 'true' : 'false'} @click=${() => reader.choose(language)}>
            <svg viewBox="0 0 20 14" aria-hidden="true">${flag.map(({ x, y, width, height, fill }) => svg`<rect x=${x} y=${y} width=${width} height=${height} fill=${fill} />`)}</svg>${name}
          </button>`,
      )}
    </div>
    ${languageError === undefined ? nothing : html`<p class="field-error" part="article-language-error" role="alert" lang=${element.language}>${element.t(languageError)}</p>`}`;
}

/** An article that is not there would not be there again. */
const errorOf = (element: TasukeElement, reason: MessageKey, reader: ArticleReader): StateView =>
  reason === 'errors.ARTICLE_NOT_FOUND'
    ? { kind: 'error', textKey: reason, pose: 'searching' }
    : { kind: 'error', textKey: reason, retry: () => void askAgain(element, '#article-title', () => reader.retry()) };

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

const plainOf = (nodes: readonly MarkdownInline[]): string =>
  nodes.map((node) => ('value' in node ? node.value : 'children' in node ? plainOf(node.children) : 'alt' in node ? node.alt : ' ')).join('');

/** The roles are written out: read by row, its boxes stop being those of a table, and browsers would forget that it is one. */
function renderTable(element: TasukeElement, table: ArticleTable, files: BodyFiles): TemplateResult {
  const names = table.header.map(plainOf);
  return html`<div class="article-table" part="article-table" role="group" tabindex="0" lang=${element.language} aria-label=${element.t('articles.table')}>
    <table role="table">
      <thead role="rowgroup">
        <tr role="row">
          ${table.header.map((cell) => html`<th scope="col" role="columnheader">${inlines(cell, files)}</th>`)}
        </tr>
      </thead>
      <tbody role="rowgroup">
        ${table.rows.map((row) => html`<tr role="row">${row.map((cell, column) => html`<td role="cell" data-label=${names[column] ?? ''}><span class="cell-value">${inlines(cell, files)}</span></td>`)}</tr>`)}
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
